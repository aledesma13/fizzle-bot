// Pruebas unitarias: no usan red, ni WhatsApp, ni FFmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DisconnectReason } from '@whiskeysockets/baileys';
import { loadConfig } from '../src/config.js';
import { maskJid, silentLogger } from '../src/log.js';
import { SAFE_INPUT_ARGS } from '../src/ffmpeg.js';
import { UserError, checkVideo, effectiveFps, extractAudio, makeSticker, parseRate, parseWebp, stepsToSkip, QUALITY_LADDER } from '../src/media.js';
import { TEMP_PREFIX, classify, cleanLeftovers, createQueue, saveLimited, senderPhone } from '../src/bot.js';
import { backoffMs, markHealth, planAfterClose } from '../src/whatsapp.js';

const ENV = { ALLOWED_NUMBERS: '5491122334455' };

// ---------------------------------------------------------------- configuración
test('config: sin ALLOWED_NUMBERS el bot no arranca', () => {
  assert.throws(() => loadConfig({}), /ALLOWED_NUMBERS/);
  assert.throws(() => loadConfig({ ALLOWED_NUMBERS: ' , ' }), /ALLOWED_NUMBERS/);
});

test('config: valores por defecto y limpieza de números', () => {
  const c = loadConfig({ ALLOWED_NUMBERS: '+54 9 11 2233-4455' });
  assert.deepEqual([...c.allowedNumbers], ['5491122334455']);
  assert.equal(c.maxSeconds, 10);
  assert.equal(c.maxVideoBytes, 16 * 1024 * 1024);
  assert.equal(c.stickerFormat, 'wrapped');
  assert.equal(c.maxQueue, 3);
  assert.equal(c.ffmpegThreads, 2);
});

test('config: límites acotados y formato inválido rechazado', () => {
  assert.equal(loadConfig({ ...ENV, MAX_SECONDS: '999' }).maxSeconds, 30);
  assert.equal(loadConfig({ ...ENV, MAX_SECONDS: 'abc' }).maxSeconds, 10);
  assert.throws(() => loadConfig({ ...ENV, STICKER_FORMAT: 'otro' }), /STICKER_FORMAT/);
  assert.throws(() => loadConfig({ ALLOWED_NUMBERS: '123' }), /largo/);
  assert.equal(loadConfig({ ...ENV, FFMPEG_THREADS: '4' }).ffmpegThreads, 4);
  assert.equal(loadConfig({ ...ENV, FFMPEG_THREADS: '64' }).ffmpegThreads, 8);
});

// ---------------------------------------------------------------- logs
test('logs: los números se acortan', () => {
  assert.equal(maskJid('5491122334455@s.whatsapp.net'), '…4455');
  assert.equal(maskJid('5491122334455:12@s.whatsapp.net'), '…4455');
  assert.equal(maskJid(undefined), '?');
  const l = silentLogger();
  assert.equal(l.child().child(), l);
});

// ---------------------------------------------------------------- filtro de mensajes
const now = Date.UTC(2026, 11, 3);
const msg = (over = {}) => ({
  key: { id: 'A1', remoteJid: '5491122334455@s.whatsapp.net', fromMe: false, ...over.key },
  messageTimestamp: now / 1000 - 5,
  message: over.message ?? { videoMessage: { fileLength: 1000, seconds: 3 } },
  ...(over.messageTimestamp !== undefined ? { messageTimestamp: over.messageTimestamp } : {}),
});
const cfg = { maxMessageAgeSeconds: 300 };

test('filtro: acepta video en chat privado', () => {
  const r = classify(msg(), cfg, now);
  assert.equal(r.ok, true);
  assert.ok(r.video);
});

test('filtro: ignora grupos, estados, canales, mensajes propios y viejos', () => {
  for (const remoteJid of ['123@g.us', 'status@broadcast', '1@newsletter', '1@broadcast']) {
    assert.equal(classify(msg({ key: { remoteJid } }), cfg, now).ok, false, remoteJid);
  }
  assert.equal(classify(msg({ key: { fromMe: true } }), cfg, now).ok, false);
  assert.equal(classify(msg({ messageTimestamp: now / 1000 - 3600 }), cfg, now).ok, false);
  assert.equal(classify({ key: { id: 'x' } }, cfg, now).ok, false);
});

test('filtro: encuentra el video dentro de un mensaje temporal (ephemeral)', () => {
  const r = classify(msg({ message: { ephemeralMessage: { message: { videoMessage: { seconds: 2 } } } } }), cfg, now);
  assert.equal(r.ok, true);
  assert.equal(r.video.seconds, 2);
});

test('filtro: ignora la copia HD que WhatsApp manda como mensaje asociado', () => {
  const hd = msg({ message: {
    messageContextInfo: { messageAssociation: {} },
    associatedChildMessage: { message: { videoMessage: { seconds: 7, width: 720, height: 1280 } } },
  } });
  assert.equal(classify(hd, cfg, now).ok, false);
});

test('filtro: texto de un chat privado pasa sin video', () => {
  const r = classify(msg({ message: { conversation: 'hola' } }), cfg, now);
  assert.equal(r.ok, true);
  assert.equal(r.video, null);
});

// ---------------------------------------------------------------- autorización
test('autorización: número desde el JID, desde el JID alternativo y desde un LID', async () => {
  assert.equal(await senderPhone(msg()), '5491122334455');
  assert.equal(await senderPhone(msg({ key: { remoteJid: '999@lid', remoteJidAlt: '5491100000000@s.whatsapp.net' } })), '5491100000000');
  const lookup = async (lid) => (lid === '999@lid' ? '5491122334455@s.whatsapp.net' : null);
  assert.equal(await senderPhone(msg({ key: { remoteJid: '999@lid' } }), lookup), '5491122334455');
  assert.equal(await senderPhone(msg({ key: { remoteJid: '888@lid' } }), lookup), null);
  assert.equal(await senderPhone(msg({ key: { remoteJid: '888@lid' } }), async () => { throw new Error('x'); }), null);
});

// ---------------------------------------------------------------- cola
test('cola: un trabajo a la vez, en orden, y rechaza cuando está llena', async () => {
  const q = createQueue(2);
  const order = [];
  let running = 0;
  let maxRunning = 0;
  const job = (n) => async () => {
    running++; maxRunning = Math.max(maxRunning, running);
    await new Promise((r) => setTimeout(r, 10));
    order.push(n); running--;
  };
  assert.equal(q.push(job(1)), true);
  assert.equal(q.push(job(2)), true);
  assert.equal(q.push(job(3)), false);
  await q.idle();
  assert.deepEqual(order, [1, 2]);
  assert.equal(maxRunning, 1);
  assert.equal(q.size, 0);
  assert.equal(q.push(async () => { throw new Error('falla'); }), true);
  await q.idle();
  assert.equal(q.size, 0, 'un trabajo que falla no bloquea la cola');
});

// ---------------------------------------------------------------- archivos temporales
test('descarga: corta si pasa del límite real de bytes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-test-'));
  try {
    const ok = path.join(dir, 'ok.bin');
    assert.equal(await saveLimited(Readable.from([Buffer.alloc(500), Buffer.alloc(500)]), ok, 1000), 1000);
    const big = path.join(dir, 'big.bin');
    await assert.rejects(saveLimited(Readable.from([Buffer.alloc(800), Buffer.alloc(800)]), big, 1000), UserError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('limpieza: borra solo las carpetas del bot', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-clean-'));
  try {
    fs.mkdirSync(path.join(tmp, `${TEMP_PREFIX}abc`));
    fs.writeFileSync(path.join(tmp, `${TEMP_PREFIX}abc`, 'input.mp4'), 'x');
    fs.mkdirSync(path.join(tmp, 'otra-cosa'));
    assert.equal(cleanLeftovers(tmp), 1);
    assert.deepEqual(fs.readdirSync(tmp), ['otra-cosa']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- reglas del video
test('video: reglas de validación', () => {
  const base = { hasVideo: true, hasAudio: true, duration: 5 };
  assert.doesNotThrow(() => checkVideo(base, { maxSeconds: 10 }));
  assert.doesNotThrow(() => checkVideo({ ...base, duration: 10.9 }, { maxSeconds: 10 }), 'hasta 1 s de más se recorta');
  assert.throws(() => checkVideo({ ...base, duration: 11.2 }, { maxSeconds: 10 }), /máximo es 10/);
  assert.throws(() => checkVideo({ ...base, hasAudio: false }, { maxSeconds: 10 }), /no tiene audio/);
  assert.throws(() => checkVideo({ ...base, hasVideo: false }, { maxSeconds: 10 }), /imagen/);
  assert.throws(() => checkVideo({ ...base, duration: null }, { maxSeconds: 10 }), /cuánto dura/);
});

function fakeWebp({ frames, frameMs, animated = true }) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10);
  vp8x[0] = animated ? 0x02 : 0;
  vp8x.writeUIntLE(511, 4, 3);
  vp8x.writeUIntLE(511, 7, 3);
  const anmf = Buffer.alloc(16);
  anmf.writeUIntLE(frameMs, 12, 3);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', vp8x), ...Array.from({ length: frames }, () => chunk('ANMF', anmf))]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

test('webp: lee animación, tamaño, cuadros y duración', () => {
  const info = parseWebp(fakeWebp({ frames: 30, frameMs: 66 }));
  assert.deepEqual(info, { width: 512, height: 512, animated: true, frames: 30, durationMs: 1980 });
  assert.equal(parseWebp(Buffer.from('no es un webp')), null);
});

test('ffmpeg: toda entrada recibida pasa con formato MP4 forzado y solo protocolo "file"', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-args-'));
  const calls = [];
  // FFmpeg falso: escribe un WebP más pesado que el límite hasta el tercer intento.
  const tools = {
    ffmpeg: async (args) => {
      calls.push(args);
      const out = args[args.length - 1];
      if (out.endsWith('.webp')) fs.writeFileSync(out, Buffer.concat([fakeWebp({ frames: 10, frameMs: 100 }), Buffer.alloc(calls.length < 3 ? 600_000 : 0)]));
      else fs.writeFileSync(out, 'ogg');
    },
  };
  try {
    const r = await makeSticker(tools, 'in.mp4', path.join(dir, 's.webp'), 3, 500 * 1024);
    assert.equal(calls.length, 3, 'baja de calidad hasta que entra');
    assert.deepEqual([r.fps, r.quality, r.work], QUALITY_LADDER[2]);
    assert.equal(r.durationMs, 1000);
    await extractAudio(tools, 'in.mp4', path.join(dir, 'a.ogg'), 1);
    for (const args of calls) {
      const i = args.indexOf('-i');
      assert.deepEqual(args.slice(i - SAFE_INPUT_ARGS.length, i), [...SAFE_INPUT_ARGS]);
    }
    const audioArgs = calls.at(-1).join(' ');
    assert.match(audioArgs, /first_pts=0/);
    assert.match(audioArgs, /afade=t=out:st=0\.920/);
    assert.match(audioArgs, /libopus/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('webp: si ni la calidad más baja entra, error claro para el chat', async () => {
  const tools = { ffmpeg: async (args) => fs.writeFileSync(args.at(-1), Buffer.alloc(600_000)) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-big-'));
  try {
    await assert.rejects(makeSticker(tools, 'in.mp4', path.join(dir, 's.webp'), 2, 500 * 1024), UserError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('webp: salta escalones cuando el intento pesó mucho más del límite', () => {
  assert.equal(stepsToSkip(650, 500), 0);
  assert.equal(stepsToSkip(800, 500), 1);
  assert.equal(stepsToSkip(1200, 500), 2);
  assert.equal(stepsToSkip(1600, 500), 3);
});

test('webp: nunca más fps que el video original', () => {
  assert.equal(effectiveFps(15, 30), 15);
  assert.equal(effectiveFps(15, 10), 10);
  assert.equal(effectiveFps(15, 12.5), 13);
  assert.equal(effectiveFps(15, null), 15);
  assert.equal(parseRate('30000/1001').toFixed(2), '29.97');
  assert.equal(parseRate('0/0'), null);
  assert.equal(parseRate(undefined), null);
});

test('webp: con un intento muy pesado no prueba los escalones intermedios', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-skip-'));
  const calls = [];
  const tools = { ffmpeg: async (args) => {
    calls.push(args);
    fs.writeFileSync(args.at(-1), Buffer.concat([fakeWebp({ frames: 5, frameMs: 100 }), Buffer.alloc(calls.length === 1 ? 1_700_000 : 0)]));
  } };
  try {
    const r = await makeSticker(tools, 'in.mp4', path.join(dir, 's.webp'), 3, 500 * 1024, { sourceFps: 10 });
    assert.equal(r.encodes, 2);
    assert.deepEqual([r.quality, r.work], QUALITY_LADDER[4].slice(1), 'saltó 3 escalones');
    assert.equal(r.fps, 10, 'limitado a los fps del original');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('webp: el salto nunca se pasa del último escalón ni entra en bucle', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-end-'));
  let n = 0;
  const tools = { ffmpeg: async (args) => { n++; fs.writeFileSync(args.at(-1), Buffer.alloc(2_000_000)); } };
  try {
    await assert.rejects(makeSticker(tools, 'in.mp4', path.join(dir, 's.webp'), 3, 500 * 1024), UserError);
    assert.ok(n <= QUALITY_LADDER.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- conexión
test('salud: el archivo existe solo mientras hay conexión, y sin ruta no hace nada', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sst-health-'));
  const file = path.join(dir, 'conectado');
  try {
    markHealth(file, true);
    assert.ok(fs.existsSync(file));
    markHealth(file, false);
    assert.ok(!fs.existsSync(file));
    markHealth(file, false); // borrar dos veces no falla
    markHealth(null, true);  // sin ruta: no hace nada
    markHealth(path.join(dir, 'no', 'existe', 'x'), true); // carpeta inexistente: avisa pero no lanza
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('conexión: espera exponencial con tope', () => {
  assert.equal(backoffMs(0, () => 0.5), 1000);
  assert.equal(backoffMs(3, () => 0.5), 8000);
  assert.equal(backoffMs(30, () => 0.5), 60_000);
  assert.ok(backoffMs(30, () => 1) <= 72_000);
});

test('conexión: se detiene solo cuando reconectar no sirve', () => {
  assert.equal(planAfterClose(DisconnectReason.loggedOut).action, 'stop');
  assert.equal(planAfterClose(DisconnectReason.connectionReplaced).action, 'stop');
  assert.equal(planAfterClose(DisconnectReason.restartRequired).action, 'now');
  assert.equal(planAfterClose(405).action, 'refresh-version');
  assert.equal(planAfterClose(DisconnectReason.connectionLost).action, 'retry');
  assert.equal(planAfterClose(undefined).action, 'retry');
});
