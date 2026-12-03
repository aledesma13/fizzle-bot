// Pruebas de integración con FFmpeg real. Se omiten si FFmpeg no está instalado.
// Generan videos de prueba con los generadores internos de FFmpeg (no hace falta ningún archivo).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFfmpeg } from '../src/ffmpeg.js';
import { MAX_STICKER_BYTES } from '../src/config.js';
import { UserError, convertVideo, parseWebp, probeVideo } from '../src/media.js';
import { readPackMeta, withPackMeta } from '../src/exif.js';

const tools = createFfmpeg({
  ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg', ffprobePath: process.env.FFPROBE_PATH || 'ffprobe', timeoutMs: 120_000,
});
let available = true;
try { await tools.assertReady(); } catch { available = false; }
const skip = available ? false : 'FFmpeg no está instalado';

let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-int-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Crea un MP4 de prueba: movimiento + (opcional) tono de 440 Hz que empieza `audioDelay` s tarde. */
async function makeVideo(name, { seconds, audio = true, audioDelay = 0 }) {
  const file = path.join(dir, name);
  const args = ['-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=30:duration=${seconds}`];
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p');
  if (audio) args.push('-c:a', 'aac', ...(audioDelay ? ['-af', `adelay=${audioDelay * 1000}`] : []), '-shortest');
  args.push(file);
  await tools.ffmpeg(args);
  return file;
}

const convert = (input, maxSeconds = 10) => convertVideo(tools, {
  input, webpPath: path.join(dir, `${path.basename(input)}.webp`), oggPath: path.join(dir, `${path.basename(input)}.ogg`),
  maxSeconds, maxStickerBytes: MAX_STICKER_BYTES,
});

test('video con audio -> WebP animado 512×512 < 500 KB y Opus de la misma duración', { skip, timeout: 120_000 }, async () => {
  const input = await makeVideo('ok.mp4', { seconds: 4 });
  const r = await convert(input);
  const webp = parseWebp(fs.readFileSync(`${input}.webp`));
  assert.equal(webp.animated, true);
  assert.equal(webp.width, 512);
  assert.equal(webp.height, 512);
  assert.ok(r.bytes <= MAX_STICKER_BYTES);
  const audio = await tools.ffprobe(['-show_entries', 'stream=codec_name,channels,sample_rate,start_time:format=duration', `${input}.ogg`]);
  assert.equal(audio.streams[0].codec_name, 'opus');
  assert.equal(audio.streams[0].channels, 1);
  assert.ok(Math.abs(Number(audio.format.duration) - r.seconds) < 0.1, 'audio y animación duran lo mismo');
  assert.ok(Math.abs(Number(audio.streams[0].start_time)) < 0.02, 'el audio empieza en 0');
});

test('sticker real de FFmpeg + datos del paquete FizzleBot', { skip, timeout: 120_000 }, async () => {
  const input = await makeVideo('pack.mp4', { seconds: 2 });
  await convert(input);
  const out = withPackMeta(fs.readFileSync(`${input}.webp`), { name: 'FizzleBot' });
  assert.equal(readPackMeta(out)['sticker-pack-name'], 'FizzleBot');
  const before = parseWebp(fs.readFileSync(`${input}.webp`));
  const after = parseWebp(out);
  assert.deepEqual([after.frames, after.durationMs, after.width, after.animated], [before.frames, before.durationMs, 512, true]);
});

test('encuadre automático con videos reales de FFmpeg', { skip, timeout: 120_000 }, async () => {
  const pano = path.join(dir, 'pano.mp4');
  await tools.ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1000x400:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', pano]);
  assert.equal((await convertVideo(tools, { input: pano, webpPath: `${pano}.webp`, oggPath: `${pano}.ogg`, maxSeconds: 10, maxStickerBytes: MAX_STICKER_BYTES, fit: 'auto' })).fit, 'full');
  const vertical = await makeVideo('vert.mp4', { seconds: 2 });
  assert.equal((await convertVideo(tools, { input: vertical, webpPath: `${vertical}.webp`, oggPath: `${vertical}.ogg`, maxSeconds: 10, maxStickerBytes: MAX_STICKER_BYTES, fit: 'auto' })).fit, 'fill');
});

test('video de 10 s con mucho movimiento entra en 500 KB', { skip, timeout: 300_000 }, async () => {
  const r = await convert(await makeVideo('largo-ok.mp4', { seconds: 10 }));
  assert.ok(r.bytes <= MAX_STICKER_BYTES);
});

test('audio que empieza tarde: igual empieza en 0 en el sticker', { skip, timeout: 120_000 }, async () => {
  const input = await makeVideo('delay.mp4', { seconds: 3, audioDelay: 0.7 });
  await convert(input);
  const audio = await tools.ffprobe(['-show_entries', 'stream=start_time', `${input}.ogg`]);
  assert.ok(Math.abs(Number(audio.streams[0].start_time)) < 0.02);
});

test('video sin audio -> error claro', { skip, timeout: 60_000 }, async () => {
  await assert.rejects(convert(await makeVideo('mudo.mp4', { seconds: 2, audio: false })), /no tiene audio/);
});

test('video que se pasa por menos de 1 s -> se recorta a 10 s', { skip, timeout: 300_000 }, async () => {
  const r = await convert(await makeVideo('casi.mp4', { seconds: 10.6 }));
  assert.equal(r.trimmed, true);
  assert.ok(r.seconds <= 10.05 && r.seconds > 9.5, `duró ${r.seconds}`);
});

test('video de 10 fps: el sticker no inventa cuadros', { skip, timeout: 120_000 }, async () => {
  const file = path.join(dir, 'lento.mp4');
  await tools.ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=480x480:rate=10:duration=3', '-f', 'lavfi', '-i', 'sine=duration=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  const r = await convert(file);
  assert.equal(r.fps, 10);
});

test('video demasiado largo -> error claro', { skip, timeout: 60_000 }, async () => {
  await assert.rejects(convert(await makeVideo('largo.mp4', { seconds: 15 })), /máximo es 10/);
});

test('archivo que no es video -> error claro', { skip }, async () => {
  const file = path.join(dir, 'falso.mp4');
  fs.writeFileSync(file, 'esto no es un video');
  await assert.rejects(probeVideo(tools, file), UserError);
});

test('lista HLS disfrazada de .mp4: FFmpeg no la sigue', { skip }, async () => {
  const file = path.join(dir, 'trampa.mp4');
  fs.writeFileSync(file, '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:1.0,\nhttp://127.0.0.1:9/secreto\n#EXT-X-ENDLIST\n');
  await assert.rejects(probeVideo(tools, file), UserError);
});
