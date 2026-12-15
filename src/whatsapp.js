/**
 * Conexión con WhatsApp (Baileys) que se mantiene viva:
 * - Muestra el QR en la terminal para vincular el número la primera vez.
 * - Reconecta sola con espera creciente (1 s, 2 s, 4 s… hasta 60 s), para siempre.
 * - Se detiene solo si reconectar no puede arreglarlo (sesión cerrada desde el teléfono, sesión abierta en otro lado).
 * - Pregunta a WhatsApp Web su versión actual: con una versión vieja WhatsApp responde error 405
 *   (idea de whatsapp-figurinhas-com-som, MIT, © 2026 Gabriel Fonseca Silva).
 * - Guarda en memoria (no en disco) los últimos mensajes enviados: WhatsApp a veces pide reenviarlos.
 * - Opcional: mantiene un archivo que existe solo mientras está conectado (para el healthcheck de Docker).
 */
import fs from 'node:fs';
import qrcode from 'qrcode-terminal';
import makeWASocket, {
  DEFAULT_CONNECTION_CONFIG, DisconnectReason, fetchLatestWaWebVersion, makeCacheableSignalKeyStore, useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { log, silentLogger } from './log.js';

const MAX_BACKOFF_MS = 60_000;
const VERSION_TIMEOUT_MS = 8_000;
const SENT_CACHE_SIZE = 50;

/** Espera exponencial con ±20 % de azar. Función pura dado `random`. */
export function backoffMs(attempt, random = Math.random) {
  const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 16));
  return Math.round(base * (0.8 + random() * 0.4));
}

/** Qué hacer cuando se cierra la conexión. Función pura. */
export function planAfterClose(statusCode) {
  switch (statusCode) {
    case DisconnectReason.loggedOut:
      return { action: 'stop', reason: 'la sesión se cerró desde el teléfono. Borra la carpeta de sesión y vuelve a vincular.' };
    case DisconnectReason.connectionReplaced:
      return { action: 'stop', reason: 'la sesión se abrió en otro lugar (¿el bot está corriendo dos veces?).' };
    case DisconnectReason.forbidden:
      return { action: 'stop', reason: 'WhatsApp rechazó la cuenta (puede estar restringida).' };
    case DisconnectReason.restartRequired:
      return { action: 'now', reason: 'reinicio pedido por WhatsApp (normal justo después de vincular)' };
    case 405:
      return { action: 'refresh-version', reason: 'WhatsApp rechazó la versión del cliente (405)' };
    default:
      return { action: 'retry', reason: statusCode ? `código ${statusCode}` : 'error de red' };
  }
}

async function currentVersion() {
  try {
    const answer = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(VERSION_TIMEOUT_MS) });
    if (!answer.error && Array.isArray(answer.version)) return answer.version;
  } catch { /* sin respuesta: se usa la incluida en Baileys */ }
  return DEFAULT_CONNECTION_CONFIG.version;
}

/**
 * @param {{ sessionDir: string, onMessage: (message: any) => void }} options
 * @returns {{ current: () => any, remember: (id: string, content: any) => void, stop: () => void }}
 */
/**
 * Marca de salud: el archivo existe solo mientras hay conexión con WhatsApp. Sin `file`, no hace nada.
 * Nunca lanza: un fallo aquí no debe tumbar la conexión.
 */
export function markHealth(file, connected) {
  if (!file) return;
  try {
    if (connected) fs.writeFileSync(file, `${new Date().toISOString()}\n`, { mode: 0o600 });
    else fs.rmSync(file, { force: true });
  } catch (error) {
    log.warn(`No pude actualizar el archivo de salud (${error.code ?? error.message}).`);
  }
}

export function connect({ sessionDir, onMessage, healthFile = null }) {
  fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  markHealth(healthFile, false);
  const logger = silentLogger();
  const sent = new Map();
  let socket = null;
  let attempt = 0;
  let stopped = false;
  let version = null;

  const remember = (id, content) => {
    sent.set(id, content);
    if (sent.size > SENT_CACHE_SIZE) sent.delete(sent.keys().next().value);
  };

  async function start() {
    if (stopped) return;
    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
    version ??= await currentVersion();
    const sock = makeWASocket({
      version,
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
      logger,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async (key) => sent.get(key.id),
    });
    socket = sock;

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (sock !== socket) return; // evento de un socket viejo
      if (qr) {
        log.info('Escanea este QR desde WhatsApp > Dispositivos vinculados > Vincular un dispositivo:');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') {
        attempt = 0;
        markHealth(healthFile, true);
        log.info('Conectado a WhatsApp.');
      }
      if (connection === 'close') {
        markHealth(healthFile, false);
        const plan = planAfterClose(lastDisconnect?.error?.output?.statusCode);
        if (plan.action === 'stop') {
          stopped = true;
          log.error(`Conexión detenida: ${plan.reason}`);
          process.exitCode = 1;
          return;
        }
        if (plan.action === 'refresh-version') version = null;
        const wait = plan.action === 'now' ? 0 : backoffMs(attempt++);
        log.warn(`Conexión cerrada (${plan.reason}). Reintento en ${Math.round(wait / 1000)} s.`);
        setTimeout(() => start().catch(retryLater), wait);
      }
    });
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return; // solo mensajes nuevos, no el historial
      for (const message of messages) onMessage(message);
    });
  }

  function retryLater(error) {
    const wait = backoffMs(attempt++);
    log.warn(`No pude conectar (${error?.message ?? error}). Reintento en ${Math.round(wait / 1000)} s.`);
    setTimeout(() => start().catch(retryLater), wait);
  }

  start().catch(retryLater);
  return {
    /** El socket vivo en este momento (puede cambiar tras una reconexión). */
    current: () => socket,
    remember,
    stop: () => {
      stopped = true;
      markHealth(healthFile, false);
      socket?.end?.(undefined);
    },
  };
}
