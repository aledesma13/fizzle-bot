// Pruebas del formato del sticker con sonido, usando el protobuf y el cifrado reales de Baileys
// con un "socket" falso (sin red ni WhatsApp).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proto } from '@whiskeysockets/baileys';
import { SOUND_MARK, buildMark, createStreamingSidecar, installEncoder, sendSoundSticker } from '../src/sound-sticker.js';

/** Campos de primer nivel de un protobuf: [[número, tipo, bytes|valor]]. */
function fields(buf) {
  const out = [];
  let pos = 0;
  const varint = () => {
    let result = 0; let shift = 0; let byte;
    do { byte = buf[pos++]; result += (byte & 0x7f) * 2 ** shift; shift += 7; } while (byte & 0x80);
    return result;
  };
  while (pos < buf.length) {
    const tag = varint(); const field = Math.floor(tag / 8); const wire = tag % 8;
    if (wire === 0) out.push([field, 0, varint()]);
    else if (wire === 2) { const len = varint(); out.push([field, 2, buf.subarray(pos, pos + len)]); pos += len; }
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error(`wire ${wire}`);
  }
  return out;
}
const field = (buf, n) => fields(buf).find(([f, w]) => f === n && w === 2)?.[2];

const sticker = { url: 'https://x/s', mimetype: 'image/webp', fileSha256: Buffer.alloc(32, 1), isAnimated: true };
const audio = { url: 'https://x/a', mimetype: 'audio/ogg; codecs=opus', seconds: 3, fileSha256: Buffer.alloc(32, 2) };

test('formato wrapped: Message 134 -> 1 -> 26 sticker -> 26 audio', () => {
  const { field: f, bytes } = buildMark('wrapped', sticker, audio);
  assert.equal(f, 134);
  const inner = field(bytes, 1);
  const stickerBytes = field(inner, 26);
  const decodedSticker = proto.Message.StickerMessage.decode(stickerBytes);
  assert.equal(decodedSticker.url, sticker.url);
  const decodedAudio = proto.Message.AudioMessage.decode(field(stickerBytes, 26));
  assert.equal(decodedAudio.url, audio.url);
  assert.equal(decodedAudio.seconds, 3);
});

test('formato simple: Message 26 sticker -> 26 audio', () => {
  const { field: f, bytes } = buildMark('simple', sticker, audio);
  assert.equal(f, 26);
  assert.equal(proto.Message.AudioMessage.decode(field(bytes, 26)).url, audio.url);
});

test('Baileys entiende nuestro sticker: el formato wrapped es su audioStickerMessage', () => {
  installEncoder();
  const encoded = proto.Message.encode({ stickerMessage: sticker, [SOUND_MARK]: buildMark('wrapped', sticker, audio) }).finish();
  const decoded = proto.Message.decode(encoded).audioStickerMessage?.message?.stickerMessage;
  assert.equal(decoded?.url, sticker.url);
  assert.equal(decoded?.audioMessage?.url, audio.url);
  assert.equal(decoded?.audioMessage?.seconds, 3);
});

test('codificador: solo cambia los mensajes marcados', () => {
  const plain = { conversation: 'hola' };
  const before = Buffer.from(proto.Message.encode(plain).finish());
  installEncoder();
  installEncoder(); // instalar dos veces no lo envuelve dos veces
  assert.deepEqual(Buffer.from(proto.Message.encode(plain).finish()), before);

  const marked = { stickerMessage: sticker, [SOUND_MARK]: buildMark('wrapped', sticker, audio) };
  const encoded = Buffer.from(proto.Message.encode(marked).finish());
  assert.equal(field(encoded, 26), undefined, 'el sticker no va suelto');
  assert.ok(field(encoded, 134), 'va dentro del envoltorio 134');

  const copy = { ...marked }; // Baileys copia mensajes así en algunos caminos
  assert.deepEqual(Buffer.from(proto.Message.encode(copy).finish()), encoded);

  // Copia para los otros dispositivos del bot: el mensaje anidado también sale con sonido.
  const dsm = Buffer.from(proto.Message.encode({ deviceSentMessage: { destinationJid: 'x@s.whatsapp.net', message: marked } }).finish());
  assert.ok(field(field(field(dsm, 31), 2), 134), 'deviceSentMessage conserva el envoltorio');
});

test('sidecar: rechaza un hash que no coincide', async () => {
  await assert.rejects(createStreamingSidecar(Buffer.alloc(100), Buffer.alloc(32, 7), Buffer.alloc(32)), /no coincide/);
});

test('envío completo con socket falso: sube 2 medias, sidecar válido y mensaje con sonido', async () => {
  const uploads = [];
  let relayed;
  const sock = {
    user: { id: '5491100000000:1@s.whatsapp.net' },
    waUploadToServer: async (_file, opts) => {
      uploads.push(opts.mediaType);
      return { mediaUrl: `https://mmg.whatsapp.net/${opts.mediaType}`, directPath: `/v/${opts.mediaType}` };
    },
    relayMessage: async (jid, content, opts) => { relayed = { jid, content, opts }; },
  };
  const ogg = Buffer.alloc(150 * 1024, 3); // > 2 bloques de 64 KiB
  const result = await sendSoundSticker(sock, '5491122334455@s.whatsapp.net', {
    webp: Buffer.from('RIFF....WEBP'), ogg, seconds: 2.4, format: 'wrapped',
  });

  assert.deepEqual(uploads.sort(), ['audio', 'sticker']);
  assert.equal(relayed.jid, '5491122334455@s.whatsapp.net');
  assert.equal(relayed.opts.messageId, result.id);
  assert.equal(result.content, relayed.content);
  assert.ok(relayed.content.stickerMessage, 'Baileys ve un sticker (mediatype=sticker)');

  const encoded = Buffer.from(proto.Message.encode(relayed.content).finish());
  const stickerBytes = field(field(field(encoded, 134), 1), 26);
  const s = proto.Message.StickerMessage.decode(stickerBytes);
  assert.equal(s.isAnimated, true);
  const a = proto.Message.AudioMessage.decode(field(stickerBytes, 26));
  assert.equal(a.seconds, 3);
  assert.equal(a.mimetype, 'audio/ogg; codecs=opus');
  assert.equal(a.streamingSidecar.length, 3 * 10, 'un HMAC de 10 bytes por bloque');
});
