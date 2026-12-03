/**
 * Ejecución restringida de FFmpeg / FFprobe.
 *
 * Protecciones:
 * - `execFile` con argumentos en un arreglo: nunca pasa por una consola, así que no hay inyección de comandos.
 * - Las rutas de entrada son siempre nuestras (archivos temporales con nombre aleatorio), nunca texto del usuario.
 * - `-f mov`: solo se acepta el formato MP4/MOV (el que usa WhatsApp). Un archivo disfrazado (p. ej. una lista HLS
 *   o un "concat") no se interpreta como tal.
 * - `-protocol_whitelist file`: FFmpeg no puede abrir URLs ni otros protocolos desde el archivo de entrada.
 * - Tiempo máximo por proceso, y SIGKILL si lo supera. Hilos limitados.
 *
 * Estructura basada en src/media/ffmpeg.js de whatsapp-sound-sticker-bot (MIT, © 2026 Ismael Barrionuevo).
 */
import { execFile } from 'node:child_process';

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

/** Opciones que se ponen delante de cada `-i` con un archivo recibido. */
export const SAFE_INPUT_ARGS = Object.freeze(['-f', 'mov', '-protocol_whitelist', 'file']);

export function createFfmpeg({ ffmpegPath, ffprobePath, timeoutMs, threads = 2 }) {
  const run = (bin, args, encoding = 'utf8') => new Promise((resolve, reject) => {
    execFile(bin, args, {
      timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding,
    }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = String(stderr ?? '').slice(-2000);
        error.timedOut = Boolean(error.killed);
        reject(error);
      } else {
        resolve({ stdout, stderr: String(stderr ?? '') });
      }
    });
  });

  return {
    /** Corre FFmpeg en silencio y sobrescribiendo salidas. */
    ffmpeg: (args) => run(ffmpegPath, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', String(threads), ...args]),

    /** Corre FFprobe y devuelve su JSON. */
    ffprobe: async (args) => {
      const { stdout } = await run(ffprobePath, ['-v', 'error', ...args, '-of', 'json']);
      return JSON.parse(stdout);
    },

    /** Falla al arrancar, con un mensaje claro, si falta FFmpeg o los codificadores necesarios. */
    assertReady: async () => {
      let version;
      try {
        version = (await run(ffmpegPath, ['-hide_banner', '-version'])).stdout.split('\n')[0];
        await run(ffprobePath, ['-hide_banner', '-version']);
      } catch {
        throw new Error('No encuentro FFmpeg/FFprobe. Instálalos o indica su ruta con FFMPEG_PATH y FFPROBE_PATH.');
      }
      const { stdout } = await run(ffmpegPath, ['-hide_banner', '-encoders']);
      const missing = ['libwebp', 'libopus'].filter((name) => !new RegExp(`\\s${name}\\s`).test(stdout));
      if (missing.length) throw new Error(`Tu FFmpeg no tiene: ${missing.join(', ')}. Instala una versión completa.`);
      return version;
    },
  };
}
