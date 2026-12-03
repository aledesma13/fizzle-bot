/**
 * Lógica del bot: decide qué mensajes atender, quién puede usarlo y procesa un video a la vez.
 *
 * Flujo de un video:
 *   filtro (privado, no viejo, no repetido) -> autorizado -> tamaño declarado -> cola
 *   -> carpeta temporal aleatoria -> descarga con límite real de bytes -> conversión -> envío -> borrar carpeta.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { downloadMediaMessage, jidDecode, normalizeMessageContent } from '@whiskeysockets/baileys';
import { MAX_STICKER_BYTES } from './config.js';
import { log, maskJid, silentLogger } from './log.js';
import { UserError, convertVideo } from './media.js';
import { sendSoundSticker } from './sound-sticker.js';
import { readChunks, readPackMeta, withPackMeta } from './exif.js';

/** Espacio que se reserva bajo el límite de 500 KB para los datos del paquete (EXIF). */
const EXIF_RESERVE_BYTES = 4096;

export const TEMP_PREFIX = 'sound-sticker-';
const SEEN_LIMIT = 500;

const isPrivateChat = (jid) => typeof jid === 'string' && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid'));

/** Segundos desde que se envió el mensaje (messageTimestamp puede ser número o Long). */
export function messageAgeSeconds(message, now = Date.now()) {
  const ts = Number(message.messageTimestamp ?? 0);
  return ts > 0 ? now / 1000 - ts : Infinity;
}

/**
 * Primer filtro, sin red. Función pura.
 * @returns {{ ok: true, video: any | null } | { ok: false, reason: string }}
 */
export function classify(message, { maxMessageAgeSeconds }, now = Date.now()) {
  if (!message?.key || !message.message) return { ok: false, reason: 'vacío' };
  if (message.key.fromMe) return { ok: false, reason: 'propio' };
  if (!isPrivateChat(message.key.remoteJid)) return { ok: false, reason: 'no es un chat privado' };
  if (messageAgeSeconds(message, now) > maxMessageAgeSeconds) return { ok: false, reason: 'viejo' };
  // Un video enviado en HD llega dos veces: el normal y, segundos después, la copia HD como mensaje asociado.
  // Se atiende solo el primero (el sticker se reduce a 512 px de todas formas).
  if (message.message.associatedChildMessage) return { ok: false, reason: 'copia HD de otro mensaje' };
  const content = normalizeMessageContent(message.message);
  if (content?.protocolMessage || content?.reactionMessage) return { ok: false, reason: 'protocolo' };
  return { ok: true, video: content?.videoMessage ?? null };
}

/**
 * Estructura de un mensaje para diagnóstico: tipos y campos, sin contenido, enlaces ni claves.
 * Solo se usa con DEBUG=true.
 */
export function describeMessage(message) {
  const keys = (obj) => (obj && typeof obj === 'object' ? Object.keys(obj).filter((k) => obj[k] != null) : []);
  const content = normalizeMessageContent(message.message);
  const video = content?.videoMessage;
  const parts = [
    `id=…${String(message.key?.id ?? '').slice(-6)}`,
    `tipos=[${keys(message.message).join(',')}]`,
    `normalizado=[${keys(content).join(',')}]`,
  ];
  if (video) {
    parts.push(`video: ${video.seconds ?? '?'}s ${Number(video.fileLength ?? 0)}B ${video.width ?? '?'}x${video.height ?? '?'}`,
      `campos=[${keys(video).filter((k) => !/url|path|key|sha|thumbnail|sidecar/i.test(k)).join(',')}]`);
    if (video.contextInfo) parts.push(`contextInfo=[${keys(video.contextInfo).join(',')}]`);
  }
  const mci = message.message?.messageContextInfo ?? content?.messageContextInfo;
  if (mci) parts.push(`messageContextInfo=[${keys(mci).join(",")}]`);
  return parts.join(' | ');
}

/** Número de teléfono (solo dígitos) de quien escribe en un chat privado, o null si no se puede saber. */
export async function senderPhone(message, lidToPhone) {
  const candidates = [message.key.remoteJidAlt, message.key.remoteJid].filter(Boolean);
  for (const jid of candidates) {
    if (jid.endsWith('@s.whatsapp.net')) return jidDecode(jid)?.user ?? null;
  }
  const lid = candidates.find((jid) => jid.endsWith('@lid'));
  if (lid && lidToPhone) {
    const pn = await lidToPhone(lid).catch(() => null);
    if (pn) return jidDecode(pn)?.user ?? null;
  }
  return null;
}

/**
 * Encuadre pedido en el pie del video: "completo" -> full, "llenar"/"recortar" -> fill. Si no dice nada,
 * se usa el de la configuración. Función pura.
 */
export function fitFromCaption(caption, fallback) {
  const words = String(caption ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^a-z]+/);
  if (words.some((w) => ['completo', 'full', 'entero'].includes(w))) return 'full';
  if (words.some((w) => ['llenar', 'recortar', 'fill', 'cuadrado'].includes(w))) return 'fill';
  return fallback;
}

/** Cola de un trabajo a la vez con un máximo de pendientes. */
export function createQueue(maxPending) {
  let tail = Promise.resolve();
  let pending = 0;
  return {
    get size() { return pending; },
    /** @returns {boolean} false si la cola está llena (el trabajo no se agrega). */
    push(job) {
      if (pending >= maxPending) return false;
      pending++;
      tail = tail.then(job).catch(() => {}).finally(() => { pending--; });
      return true;
    },
    idle: () => tail,
  };
}

/** Borra carpetas temporales que hayan quedado de una ejecución anterior que se cortó. */
export function cleanLeftovers(tmpDir = os.tmpdir()) {
  let removed = 0;
  for (const name of fs.readdirSync(tmpDir)) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    fs.rmSync(path.join(tmpDir, name), { recursive: true, force: true });
    removed++;
  }
  return removed;
}

/** Copia el stream a `file` cortando si pasa de `maxBytes`. */
export async function saveLimited(stream, file, maxBytes) {
  let total = 0;
  const limiter = new Transform({
    transform(chunk, _enc, done) {
      total += chunk.length;
      if (total > maxBytes) done(new UserError(`El video pesa más de ${Math.round(maxBytes / 1048576)} MB.`));
      else done(null, chunk);
    },
  });
  await pipeline(stream, limiter, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }));
  return total;
}

/**
 * @param {ReturnType<import('./config.js').loadConfig>} config
 * @param {{ ffmpeg: Function, ffprobe: Function }} tools
 * @param {{ current: () => any, remember: Function }} connection
 */
export function createBot(config, tools, connection) {
  const queue = createQueue(config.maxQueue);
  const seen = new Set();

  const reply = async (message, text) => {
    try {
      const sock = connection.current();
      const sent = await sock.sendMessage(message.key.remoteJid, { text }, { quoted: message });
      if (sent?.key?.id) connection.remember(sent.key.id, sent.message);
    } catch (error) {
      log.warn(`No pude responder: ${error.message}`);
    }
  };

  /** Reacción en el video recibido: ⏳ mientras se procesa, vacía para quitarla. Si falla, no importa. */
  const react = (message, emoji) =>
    connection.current()?.sendMessage(message.key.remoteJid, { react: { text: emoji, key: message.key } }).catch(() => {});

  async function processVideo(message) {
    const started = Date.now();
    await react(message, '⏳');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
    const input = path.join(dir, 'input.mp4');
    const webpPath = path.join(dir, 'sticker.webp');
    const oggPath = path.join(dir, 'audio.ogg');
    try {
      const sock = connection.current();
      const stream = await downloadMediaMessage(message, 'stream', {}, { logger: silentLogger(), reuploadRequest: sock.updateMediaMessage });
      await saveLimited(stream, input, config.maxVideoBytes);

      const result = await convertVideo(tools, {
        input, webpPath, oggPath, maxSeconds: config.maxSeconds, maxStickerBytes: MAX_STICKER_BYTES - EXIF_RESERVE_BYTES,
        fit: fitFromCaption(normalizeMessageContent(message.message)?.videoMessage?.caption, config.stickerFit),
      });
      const webp = withPackMeta(fs.readFileSync(webpPath), { name: config.packName, publisher: config.packPublisher });
      const sent = await sendSoundSticker(connection.current(), message.key.remoteJid, {
        webp, ogg: fs.readFileSync(oggPath),
        seconds: result.seconds, format: config.stickerFormat, quoted: config.replyToMessage ? message : undefined,
      });
      connection.remember(sent.id, sent.content);
      log.info(`Sticker enviado (${result.seconds.toFixed(1)} s${result.trimmed ? ', recortado' : ''}, ` +
        `${result.fit}, ${Math.round(result.bytes / 1024)} KB, ${result.fps} fps q${result.quality}` +
        `${result.work < 512 ? ` res${result.work}` : ''}, ${result.encodes} codificación(es)) ` +
        `en ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    } catch (error) {
      if (error instanceof UserError) {
        log.info(`Video rechazado: ${error.message}`);
        await reply(message, error.message);
      } else {
        log.error(`Falló el procesamiento: ${error.message}${error.timedOut ? ' (FFmpeg superó el tiempo máximo)' : ''}`);
        if (config.debug && error.stderr) log.debug(error.stderr);
        await reply(message, 'Algo falló al crear el sticker. Inténtalo de nuevo en un momento.');
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      await react(message, '');
    }
  }

  /** Diagnóstico: bloques del WebP y datos del paquete de un sticker recibido (solo DEBUG). */
  async function inspectSticker(message) {
    try {
      const sock = connection.current();
      const webp = await downloadMediaMessage(message, 'buffer', {}, { logger: silentLogger(), reuploadRequest: sock.updateMediaMessage });
      const chunks = readChunks(webp).map((c) => `${c.fourcc}(${c.data.length})`);
      const summary = [...new Set(chunks.map((c) => c.split('(')[0]))]
        .map((type) => `${type}×${chunks.filter((c) => c.startsWith(type + '(')).length}`).join(' ');
      log.debug(`WebP recibido: ${Math.round(webp.length / 1024)} KB | bloques: ${summary} | paquete: ${JSON.stringify(readPackMeta(webp))}`);
    } catch (error) {
      log.debug(`No pude analizar el sticker: ${error.message}`);
    }
  }

  async function handle(message) {
    const result = classify(message, config);
    if (!result.ok) return;
    if (seen.has(message.key.id)) return;
    seen.add(message.key.id);
    if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value);

    const lidToPhone = (lid) => connection.current()?.signalRepository?.lidMapping?.getPNForLID(lid);
    const phone = await senderPhone(message, lidToPhone);
    if (!phone || !config.allowedNumbers.has(phone)) {
      log.info(`Mensaje ignorado de un número no autorizado (${maskJid(phone ?? message.key.remoteJid)}).`);
      return; // no se responde: el bot no revela que existe
    }
    log.debug(`Mensaje autorizado: ${describeMessage(message)}`);

    const sticker = normalizeMessageContent(message.message)?.stickerMessage;
    if (sticker && config.debug) {
      await inspectSticker(message);
      return;
    }
    if (!result.video) {
      await reply(message, 'Envíame un video (con sonido) y te devuelvo un sticker animado con ese sonido.');
      return;
    }
    const declared = Number(result.video.fileLength ?? 0);
    if (declared > config.maxVideoBytes) {
      await reply(message, `El video pesa más de ${Math.round(config.maxVideoBytes / 1048576)} MB.`);
      return;
    }
    if (!queue.push(() => processVideo(message))) {
      await reply(message, 'Estoy ocupado con otros videos. Envíalo de nuevo en un rato.');
      return;
    }
    log.info(`Video recibido de ${maskJid(phone)} (en cola: ${queue.size}).`);
  }

  return {
    onMessage: (message) => handle(message).catch((error) => log.error(`Error con un mensaje: ${error.message}`)),
    idle: () => queue.idle(),
  };
}
