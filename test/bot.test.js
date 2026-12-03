// El bot completo con una conexión falsa: quién recibe respuesta y que no queden archivos temporales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { TEMP_PREFIX, createBot } from '../src/bot.js';
import { loadConfig } from '../src/config.js';

const OWNER = '5491122334455';

function setup() {
  const replies = [];
  const reactions = [];
  const sock = {
    sendMessage: async (jid, content) => {
      if (content.react) { reactions.push(content.react.text); return undefined; }
      replies.push({ jid, text: content.text });
      return { key: { id: `R${replies.length}` } };
    },
    signalRepository: { lidMapping: { getPNForLID: async () => null } },
    updateMediaMessage: async () => { throw new Error('sin red'); },
  };
  const connection = { current: () => sock, remember: () => {} };
  const config = loadConfig({ ALLOWED_NUMBERS: OWNER });
  const tools = { ffmpeg: async () => { throw new Error('no debería llamarse'); }, ffprobe: async () => ({}) };
  return { replies, reactions, bot: createBot(config, tools, connection) };
}

let n = 0;
const message = (from, content) => ({
  key: { id: `M${++n}`, remoteJid: `${from}@s.whatsapp.net`, fromMe: false },
  messageTimestamp: Math.floor(Date.now() / 1000),
  message: content,
});
const tick = () => new Promise((r) => setTimeout(r, 20));
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith(TEMP_PREFIX));

test('bot: un número no autorizado no recibe ninguna respuesta', async () => {
  const { bot, replies } = setup();
  await bot.onMessage(message('5491100000000', { videoMessage: { fileLength: 1000 } }));
  await bot.onMessage(message('5491100000000', { conversation: 'hola' }));
  await bot.idle();
  assert.equal(replies.length, 0);
});

test('bot: al dueño que escribe texto le explica qué hacer', async () => {
  const { bot, replies } = setup();
  await bot.onMessage(message(OWNER, { conversation: 'hola' }));
  assert.match(replies[0].text, /Envíame un video/);
});

test('bot: rechaza por tamaño declarado antes de descargar', async () => {
  const { bot, replies } = setup();
  await bot.onMessage(message(OWNER, { videoMessage: { fileLength: 50 * 1024 * 1024 } }));
  assert.match(replies[0].text, /más de 16 MB/);
});

test('bot: un mensaje repetido se atiende una sola vez', async () => {
  const { bot, replies } = setup();
  const m = message(OWNER, { conversation: 'hola' });
  await bot.onMessage(m);
  await bot.onMessage(m);
  assert.equal(replies.length, 1);
});

test('bot: si la descarga falla responde un error genérico y no deja archivos', async () => {
  const before = leftovers().length;
  const { bot, replies, reactions } = setup();
  await bot.onMessage(message(OWNER, { videoMessage: { fileLength: 1000, url: 'https://127.0.0.1:1/x', mediaKey: Buffer.alloc(32) } }));
  await bot.idle();
  await tick();
  assert.match(replies.at(-1).text, /Algo falló/);
  assert.deepEqual(reactions, ['⏳', ''], 'pone y quita la reacción de espera');
  assert.equal(leftovers().length, before);
});
