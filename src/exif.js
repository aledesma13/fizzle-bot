/**
 * Datos del paquete del sticker (lo que WhatsApp muestra al tocarlo: nombre del paquete y autor).
 *
 * Viajan dentro del propio WebP, en un bloque EXIF con una única etiqueta 0x5741 ("WA") que contiene un JSON:
 *   { "sticker-pack-id", "sticker-pack-name", "sticker-pack-publisher", "emojis" }
 *
 * Adaptado de src/webp.js de wa-sound-sticker (MIT, © 2026 Gymnastiar Al K, @alkhrzmy), reducido al caso
 * de este bot: WebP animado generado por FFmpeg.
 */
import { createHash } from 'node:crypto';

const VP8X_FLAG_EXIF = 0x08;

/** Lee los bloques ("chunks") de un archivo WebP. */
export function readChunks(webp) {
  if (webp.length < 12 || webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('no es un WebP');
  }
  const chunks = [];
  let pos = 12;
  while (pos + 8 <= webp.length) {
    const fourcc = webp.toString('ascii', pos, pos + 4);
    const size = webp.readUInt32LE(pos + 4);
    const end = pos + 8 + size;
    if (end > webp.length) throw new Error(`bloque ${fourcc} truncado`);
    chunks.push({ fourcc, data: webp.subarray(pos + 8, end) });
    pos = end + (size & 1);
  }
  return chunks;
}

function chunk(fourcc, data) {
  const out = Buffer.alloc(8 + data.length + (data.length & 1));
  out.write(fourcc, 0, 'ascii');
  out.writeUInt32LE(data.length, 4);
  data.copy(out, 8);
  return out;
}

/** Identificador estable del paquete: el mismo nombre y autor dan siempre el mismo id. */
export function packId(name, publisher) {
  const h = createHash('sha256').update(`sound-sticker-bot|${name}|${publisher}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Bloque EXIF: cabecera TIFF big-endian con una entrada 0x5741 (tipo UNDEFINED) que apunta al JSON. */
export function buildExif({ name, publisher = '', emojis = ['🔊'] }) {
  const meta = { 'sticker-pack-id': packId(name, publisher), 'sticker-pack-name': name };
  if (publisher) meta['sticker-pack-publisher'] = publisher;
  meta.emojis = emojis;
  const json = Buffer.from(JSON.stringify(meta), 'utf8');
  const header = Buffer.alloc(26);
  header.write('MM', 0, 'ascii');
  header.writeUInt16BE(0x2a, 2);
  header.writeUInt32BE(8, 4);        // el primer directorio empieza en el byte 8
  header.writeUInt16BE(1, 8);        // una sola entrada
  header.writeUInt16BE(0x5741, 10);  // etiqueta "WA"
  header.writeUInt16BE(7, 12);       // tipo UNDEFINED (bytes)
  header.writeUInt32BE(json.length, 14);
  header.writeUInt32BE(26, 18);      // el JSON empieza justo después de la cabecera
  header.writeUInt32BE(0, 22);       // no hay más directorios
  return Buffer.concat([header, json]);
}

/** Lee el JSON del paquete de un WebP, o null si no tiene. */
export function readPackMeta(webp) {
  const exif = readChunks(webp).find((c) => c.fourcc === 'EXIF')?.data;
  if (!exif) return null;
  const start = exif.indexOf('{');
  if (start < 0) return null;
  try { return JSON.parse(exif.subarray(start).toString('utf8').replace(/\0+$/, '')); } catch { return null; }
}

/** Devuelve el WebP con los datos del paquete (reemplaza un EXIF anterior si lo hubiera). */
export function withPackMeta(webp, meta) {
  const chunks = readChunks(webp);
  const vp8x = chunks.find((c) => c.fourcc === 'VP8X');
  if (!vp8x) throw new Error('el WebP no tiene cabecera extendida (VP8X)');
  const flags = Buffer.from(vp8x.data);
  flags[0] |= VP8X_FLAG_EXIF;
  const body = Buffer.concat([
    ...chunks.filter((c) => c.fourcc !== 'EXIF').map((c) => chunk(c.fourcc, c.fourcc === 'VP8X' ? flags : c.data)),
    chunk('EXIF', buildExif(meta)),
  ]);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 'ascii');
  return Buffer.concat([riff, body]);
}
