/**
 * Configuración: todo sale de variables de entorno (o del archivo .env).
 * Si falta algo obligatorio, el bot no arranca: es más seguro fallar que quedar abierto a cualquiera.
 */
import path from 'node:path';

/** WhatsApp rechaza stickers animados más pesados que esto. */
export const MAX_STICKER_BYTES = 500 * 1024;

const STICKER_FORMATS = ['wrapped', 'simple'];
const STICKER_FITS = ['auto', 'fill', 'full'];
const flag = (raw, fallback) => {
  const v = String(raw ?? '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'si', 'sí'].includes(v)) return true;
  if (['0', 'false', 'no'].includes(v)) return false;
  return fallback;
};

/** Deja solo los dígitos de un número de teléfono. */
export const digitsOnly = (value) => String(value ?? '').replace(/\D/g, '');

function number(raw, fallback, min, max) {
  const value = raw === undefined || String(raw).trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} cwd Carpeta base para rutas relativas.
 */
export function loadConfig(env = process.env, cwd = process.cwd()) {
  const allowedNumbers = String(env.ALLOWED_NUMBERS ?? '')
    .split(',').map(digitsOnly).filter(Boolean);
  if (allowedNumbers.length === 0) {
    throw new Error('ALLOWED_NUMBERS está vacío. Pon tu número (código de país + número, solo dígitos) en el archivo .env.');
  }
  const bad = allowedNumbers.filter((n) => n.length < 8 || n.length > 15);
  if (bad.length) throw new Error(`ALLOWED_NUMBERS tiene números con un largo inválido (${bad.length}). Usa código de país + número.`);

  const stickerFormat = String(env.STICKER_FORMAT || 'wrapped').trim().toLowerCase();
  if (!STICKER_FORMATS.includes(stickerFormat)) {
    throw new Error(`STICKER_FORMAT debe ser uno de: ${STICKER_FORMATS.join(', ')}.`);
  }

  const stickerFit = String(env.STICKER_FIT || 'auto').trim().toLowerCase();
  if (!STICKER_FITS.includes(stickerFit)) throw new Error(`STICKER_FIT debe ser uno de: ${STICKER_FITS.join(', ')}.`);
  const packName = String(env.STICKER_PACK_NAME ?? 'FizzleBot').trim().slice(0, 64) || 'FizzleBot';

  return Object.freeze({
    allowedNumbers: Object.freeze(new Set(allowedNumbers)),
    maxSeconds: number(env.MAX_SECONDS, 10, 1, 30),
    maxVideoBytes: number(env.MAX_VIDEO_MB, 16, 1, 64) * 1024 * 1024,
    maxQueue: number(env.MAX_QUEUE, 3, 1, 10),
    ffmpegTimeoutMs: number(env.FFMPEG_TIMEOUT_SECONDS, 60, 10, 300) * 1000,
    ffmpegThreads: Math.round(number(env.FFMPEG_THREADS, 2, 1, 8)),
    maxMessageAgeSeconds: number(env.MAX_MESSAGE_AGE_SECONDS, 300, 30, 86_400),
    sessionDir: path.resolve(cwd, env.SESSION_DIR || 'session'),
    stickerFormat,
    stickerFit,
    packName,
    packPublisher: String(env.STICKER_PUBLISHER ?? '').trim().slice(0, 64),
    replyToMessage: flag(env.REPLY_TO_MESSAGE, false),
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    ffprobePath: env.FFPROBE_PATH || 'ffprobe',
    debug: flag(env.DEBUG, false),
    healthFile: String(env.HEALTH_FILE ?? '').trim() || null,
  });
}
