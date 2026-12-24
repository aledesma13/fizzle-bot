/**
 * Envío del sticker con sonido.
 *
 * WhatsApp guarda el sonido como un AudioMessage DENTRO del StickerMessage (campo 26). Baileys lo trae de fábrica
 * desde la serie 7.2 (`audioStickerMessage`); este código es anterior y sigue enviando exactamente los mismos bytes
 * (D-017). Armamos esos bytes a mano y cambiamos `proto.Message.encode` para que, SOLO en
 * los mensajes que marcamos, los escriba. Todos los demás mensajes pasan intactos por el codificador original.
 *
 * Dos formatos (configurable con STICKER_FORMAT, se decide con la prueba en un teléfono real):
 *
 *   wrapped (por defecto)                       simple
 *   Message                                     Message
 *    └─ 134 FutureProofMessage                   └─ 26 StickerMessage
 *         └─ 1 Message                                └─ 26 AudioMessage
 *              └─ 26 StickerMessage
 *                   └─ 26 AudioMessage
 *
 * El formato viene de ingeniería inversa y WhatsApp puede cambiarlo sin aviso.
 *
 * Adaptado de src/sound-sticker.ts de whatsapp-figurinhas-com-som (MIT, © 2026 Gabriel Fonseca Silva);
 * el formato "simple" sigue src/sticker-audio-patch.js de whatsapp-sound-sticker-bot (MIT, © 2026 Ismael Barrionuevo).
 */
import { createCipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { generateWAMessageFromContent, getMediaKeys, prepareWAMessageMedia, proto } from '@whiskeysockets/baileys';

const FIELD_STICKER = 26;        // Message.stickerMessage
const FIELD_STICKER_AUDIO = 26;  // StickerMessage.audioMessage
const FIELD_WRAPPER = 134;       // Message.audioStickerMessage (FutureProofMessage)
const FIELD_FUTURE_PROOF = 1;    // FutureProofMessage.message
const SIDECAR_CHUNK = 64 * 1024;
const AUDIO_MIMETYPE = 'audio/ogg; codecs=opus';

/**
 * Marca del mensaje que debe salir con sonido: { field, bytes }. Es un Symbol enumerable para sobrevivir a las
 * copias `{ ...message }` que hace Baileys; protobufjs ignora las claves Symbol, así que nunca se envía.
 */
export const SOUND_MARK = Symbol.for('sound-sticker-bot.sound-mark');

function varint(value) {
  const bytes = [];
  do {
    let byte = value % 128;
    value = Math.floor(value / 128);
    if (value) byte |= 0x80;
    bytes.push(byte);
  } while (value);
  return Buffer.from(bytes);
}

/** Campo protobuf "length-delimited" (wire type 2). */
export const lengthField = (field, payload) => Buffer.concat([varint(field * 8 + 2), varint(payload.length), payload]);

/** Bytes del StickerMessage con el AudioMessage anexado en su campo 26. */
export function stickerWithAudioBytes(sticker, audio) {
  return Buffer.concat([
    proto.Message.StickerMessage.encode(sticker).finish(),
    lengthField(FIELD_STICKER_AUDIO, proto.Message.AudioMessage.encode(audio).finish()),
  ]);
}

/** Qué campo de Message escribir y con qué bytes, según el formato. */
export function buildMark(format, sticker, audio) {
  const stickerBytes = stickerWithAudioBytes(sticker, audio);
  if (format === 'simple') return { field: FIELD_STICKER, bytes: stickerBytes };
  return { field: FIELD_WRAPPER, bytes: lengthField(FIELD_FUTURE_PROOF, lengthField(FIELD_STICKER, stickerBytes)) };
}

let encoderInstalled = false;

/** Reemplaza `proto.Message.encode` una sola vez. Los mensajes sin marca usan el codificador original. */
export function installEncoder() {
  if (encoderInstalled) return;
  const original = proto.Message.encode;
  proto.Message.encode = function encode(message, writer) {
    const mark = message?.[SOUND_MARK];
    if (!mark) return original.call(proto.Message, message, writer);
    // stickerMessage queda en el objeto solo para que Baileys marque mediatype="sticker"; no se codifica dos veces.
    const { stickerMessage: _onlyForBaileys, ...rest } = message;
    const out = original.call(proto.Message, rest, writer);
    out.uint32(mark.field * 8 + 2).bytes(mark.bytes);
    return out;
  };
  encoderInstalled = true;
}

/**
 * streamingSidecar del audio: HMAC-SHA256 truncado a 10 bytes por cada bloque de 64 KiB del archivo cifrado.
 * Rehace el cifrado con la misma mediaKey del upload y compara el hash antes de confiar en el resultado.
 */
export async function createStreamingSidecar(audio, mediaKey, fileEncSha256) {
  const { iv, cipherKey, macKey } = await getMediaKeys(Buffer.from(mediaKey), 'audio');
  const cipher = createCipheriv('aes-256-cbc', cipherKey, iv);
  const encrypted = Buffer.concat([cipher.update(audio), cipher.final()]);
  const mac = createHmac('sha256', macKey).update(iv).update(encrypted).digest().subarray(0, 10);
  const hash = createHash('sha256').update(encrypted).update(mac).digest();
  const expected = Buffer.from(fileEncSha256);
  if (hash.length !== expected.length || !timingSafeEqual(hash, expected)) {
    throw new Error('el audio cifrado no coincide con el subido');
  }
  const parts = [];
  for (let start = 0; start < encrypted.length; start += SIDECAR_CHUNK) {
    const previous = start === 0 ? iv : encrypted.subarray(start - 16, start);
    const chunk = encrypted.subarray(start, start + SIDECAR_CHUNK);
    parts.push(createHmac('sha256', macKey).update(previous).update(chunk).digest().subarray(0, 10));
  }
  return Buffer.concat(parts);
}

/**
 * Sube el WebP y el audio, arma el mensaje marcado y lo envía.
 * @param {any} sock Socket de Baileys conectado.
 * @param {{ webp: Buffer, ogg: Buffer, seconds: number, format: 'wrapped' | 'simple', quoted?: any }} input
 */
export async function sendSoundSticker(sock, jid, { webp, ogg, seconds, format, quoted }) {
  if (!sock.user?.id) throw new Error('el socket todavía no está autenticado');
  installEncoder();
  const upload = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60_000 };

  const [visual, sound] = await Promise.all([
    prepareWAMessageMedia({ sticker: webp, isAnimated: true, width: 512, height: 512 }, upload),
    prepareWAMessageMedia({ audio: ogg, mimetype: AUDIO_MIMETYPE, seconds: 1 }, upload),
  ]);
  const audio = sound.audioMessage;
  if (!visual.stickerMessage || !audio?.mediaKey || !audio.fileEncSha256) throw new Error('falló la preparación de las medias');
  audio.seconds = Math.max(1, Math.ceil(seconds));
  audio.streamingSidecar = await createStreamingSidecar(ogg, audio.mediaKey, audio.fileEncSha256);

  const message = generateWAMessageFromContent(jid, visual, { userJid: sock.user.id, quoted });
  const content = message.message;
  if (!content?.stickerMessage || !message.key.id) throw new Error('falló el armado del mensaje');
  content.stickerMessage.isAnimated = true;
  content[SOUND_MARK] = buildMark(format, content.stickerMessage, audio);

  await sock.relayMessage(jid, content, { messageId: message.key.id });
  return { id: message.key.id, content };
}
