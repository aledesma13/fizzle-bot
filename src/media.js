/**
 * Video -> sticker animado (WebP 512×512, < 500 KB) + audio (Ogg/Opus mono) de la misma duración.
 *
 * Ideas tomadas de whatsapp-sound-sticker-bot (MIT, © 2026 Ismael Barrionuevo): codificar cada cuadro completo con
 * `libwebp` (no `libwebp_anim`, que deja bloques viejos en imágenes en movimiento), el filtro que centra el video
 * sobre un lienzo transparente, y que el audio dure exactamente lo mismo que la animación.
 * Idea tomada de whatsapp-figurinhas-com-som (MIT, © 2026 Gabriel Fonseca Silva): el audio debe empezar en el
 * instante 0 (`first_pts=0`); hay teléfonos que no lo reproducen si no.
 */
import fs from 'node:fs';
import { SAFE_INPUT_ARGS } from './ffmpeg.js';

export const STICKER_SIZE = 512;

/** Error con un mensaje pensado para mostrarse en el chat. */
export class UserError extends Error {}

/**
 * Del mejor al más liviano: [cuadros por segundo, calidad WebP 0-100, resolución de trabajo].
 * Primero baja la calidad y después los cuadros por segundo: en un sticker pequeño se nota más un movimiento
 * entrecortado que un poco de compresión. Los últimos escalones reducen la imagen y la vuelven a ampliar a 512:
 * se ve del mismo tamaño, más suave, y pesa mucho menos (idea de whatsapp-figurinhas-com-som).
 */
export const QUALITY_LADDER = Object.freeze([
  [15, 65, 512], [15, 50, 512], [15, 38, 512], [15, 28, 512], [12, 28, 512], [12, 20, 512],
  [10, 20, 512], [10, 14, 512], [10, 14, 384], [8, 10, 384], [8, 10, 320], [6, 8, 256],
]);

/** Segundos de más que se aceptan y se recortan (WhatsApp redondea la duración que muestra). */
export const TRIM_TOLERANCE_SECONDS = 1;

const fitInside = (size) => `scale=${size}:${size}:force_original_aspect_ratio=decrease`;
const fillSquare = (size) => `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size}`;

/**
 * Filtro de imagen. `fill`: recorta al centro para llenar el cuadrado (se ve como un sticker normal).
 * `full`: el video completo, con bordes transparentes si no es cuadrado.
 */
export function stickerFilter(fps, work = STICKER_SIZE, fit = 'fill') {
  const shape = fit === 'fill' ? fillSquare(work) : fitInside(work);
  const upscale = work < STICKER_SIZE ? `${fit === 'fill' ? `scale=${STICKER_SIZE}:${STICKER_SIZE}` : fitInside(STICKER_SIZE)},` : '';
  return `fps=${fps},${shape},${upscale}format=rgba,pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;
}

/**
 * Lee duración y pistas del archivo. Si FFprobe no lo entiende como MP4/MOV, no es un video válido.
 * @returns {Promise<{ duration: number | null, hasVideo: boolean, hasAudio: boolean }>}
 */
export async function probeVideo(tools, file) {
  let info;
  try {
    info = await tools.ffprobe([...SAFE_INPUT_ARGS, '-show_entries', 'format=duration:stream=codec_type,avg_frame_rate,width,height', file]);
  } catch {
    throw new UserError('No pude leer ese archivo como video. Envía un video MP4 normal.');
  }
  const duration = Number.parseFloat(info?.format?.duration);
  const streams = info?.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    hasVideo: Boolean(video),
    fps: parseRate(video?.avg_frame_rate),
    width: Number(video?.width) || null,
    height: Number(video?.height) || null,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}

/** Con un lado más del doble que el otro, recortar al cuadrado perdería más de la mitad de la imagen. */
export const AUTO_FULL_RATIO = 2;

/**
 * Encuadre final: `fill` o `full`. En `auto` decide por la forma del video (la proporción no depende
 * de si el video está girado, así que no hace falta leer la rotación). Función pura.
 */
export function resolveFit(fit, { width, height }) {
  if (fit !== 'auto') return fit;
  if (!width || !height) return 'fill';
  return Math.max(width, height) / Math.min(width, height) > AUTO_FULL_RATIO ? 'full' : 'fill';
}

/** "30000/1001" -> 29.97. Null si no se sabe. */
export function parseRate(rate) {
  const [num, den = 1] = String(rate ?? '').split('/').map(Number);
  const value = num / den;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Reglas de negocio sobre el video ya analizado. Función pura. */
export function checkVideo(info, { maxSeconds }) {
  if (!info.hasVideo) throw new UserError('Ese archivo no tiene imagen de video.');
  if (!info.hasAudio) throw new UserError('Ese video no tiene audio, así que no puede ser un sticker con sonido.');
  if (!info.duration) throw new UserError('No pude saber cuánto dura ese video. Prueba con otro.');
  if (info.duration > maxSeconds + TRIM_TOLERANCE_SECONDS) {
    throw new UserError(`El video dura ${info.duration.toFixed(1)} s y el máximo es ${maxSeconds} s. Recórtalo y vuelve a enviarlo.`);
  }
}

/**
 * Lector mínimo de WebP (RIFF): si es animado, tamaño del lienzo, cuadros y duración total.
 * Basado en src/media/webp.js de whatsapp-sound-sticker-bot (MIT, © 2026 Ismael Barrionuevo).
 */
export function parseWebp(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null;
  const info = { width: null, height: null, animated: false, frames: 0, durationMs: 0 };
  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const type = buffer.toString('ascii', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    const data = pos + 8;
    if (type === 'VP8X' && data + 10 <= buffer.length) {
      info.animated = Boolean(buffer[data] & 0x02);
      info.width = 1 + buffer.readUIntLE(data + 4, 3);
      info.height = 1 + buffer.readUIntLE(data + 7, 3);
    } else if (type === 'ANMF' && data + 15 <= buffer.length) {
      info.frames++;
      info.durationMs += buffer.readUIntLE(data + 12, 3);
    }
    pos = data + size + (size & 1);
  }
  return info;
}

/**
 * Cuántos escalones extra saltar tras un intento demasiado pesado: si pesó mucho más del límite,
 * los escalones siguientes casi seguro tampoco entran y probarlos es tiempo perdido. Función pura.
 */
export function stepsToSkip(bytes, maxBytes) {
  const ratio = bytes / maxBytes;
  return ratio > 3 ? 3 : ratio > 2 ? 2 : ratio > 1.4 ? 1 : 0;
}

/** Nunca más cuadros por segundo que el video original: repetir cuadros solo agrega peso. */
export const effectiveFps = (fps, sourceFps) => (sourceFps ? Math.max(1, Math.min(fps, Math.round(sourceFps))) : fps);

/**
 * Codifica el sticker bajando por la escalera hasta que pese menos de `maxBytes`.
 * @returns {Promise<{ fps: number, quality: number, work: number, bytes: number, durationMs: number, encodes: number }>}
 */
export async function makeSticker(tools, input, output, seconds, maxBytes, { sourceFps = null, fit = 'fill' } = {}) {
  let encodes = 0;
  // Los clips largos casi nunca entran con la máxima calidad: empezar un poco más abajo ahorra una codificación larga.
  for (let i = seconds > 7 ? 2 : 0; i < QUALITY_LADDER.length; i++) {
    const [ladderFps, quality, work] = QUALITY_LADDER[i];
    const fps = effectiveFps(ladderFps, sourceFps);
    encodes++;
    await tools.ffmpeg([
      '-t', seconds.toFixed(3), ...SAFE_INPUT_ARGS, '-i', input,
      '-an', '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(quality), '-compression_level', '4',
      '-vf', stickerFilter(fps, work, fit), '-loop', '0', output,
    ]);
    const buffer = fs.readFileSync(output);
    if (buffer.length <= maxBytes) {
      const webp = parseWebp(buffer);
      if (!webp?.animated || webp.frames < 1) throw new Error('el WebP generado no es animado');
      return { fps, quality, work, bytes: buffer.length, durationMs: webp.durationMs, encodes };
    }
    i += Math.max(0, Math.min(stepsToSkip(buffer.length, maxBytes), QUALITY_LADDER.length - 2 - i));
  }
  throw new UserError('No logré que el sticker pesara menos de 500 KB. Prueba con un video más corto.');
}

/**
 * Extrae el audio: Ogg/Opus mono 48 kHz, empezando en 0 y con exactamente `seconds` de duración
 * (rellena con silencio o recorta), para que no se desfase cuando el sticker se repite.
 * Un fundido muy corto al inicio y al final evita el "clic" cada vez que el sticker vuelve a empezar
 * (idea de whatsapp-figurinhas-com-som).
 */
export async function extractAudio(tools, input, output, seconds) {
  const s = seconds.toFixed(3);
  await tools.ffmpeg([
    ...SAFE_INPUT_ARGS, '-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1',
    '-af', `aresample=48000:async=1:first_pts=0,apad=whole_dur=${s},` +
      `afade=t=in:d=0.02,afade=t=out:st=${Math.max(0, seconds - 0.08).toFixed(3)}:d=0.08`, '-t', s,
    '-c:a', 'libopus', '-b:a', '48k', '-application', 'audio', '-map_metadata', '-1', '-f', 'ogg', output,
  ]);
  const size = fs.statSync(output).size;
  if (size === 0) throw new Error('el audio salió vacío');
  return size;
}

/** Video -> { webp, ogg, seconds }. Los archivos quedan en las rutas indicadas (dentro de la carpeta temporal). */
export async function convertVideo(tools, { input, webpPath, oggPath, maxSeconds, maxStickerBytes, fit: requestedFit = 'auto' }) {
  const info = await probeVideo(tools, input);
  checkVideo(info, { maxSeconds });
  const fit = resolveFit(requestedFit, info);
  const seconds = Math.min(info.duration, maxSeconds);
  const sticker = await makeSticker(tools, input, webpPath, seconds, maxStickerBytes, { sourceFps: info.fps, fit });
  const animationSeconds = sticker.durationMs > 0 ? sticker.durationMs / 1000 : seconds;
  await extractAudio(tools, input, oggPath, animationSeconds);
  return { ...sticker, fit, seconds: animationSeconds, trimmed: info.duration > maxSeconds };
}
