// Ajustes para que el sticker parezca normal: datos del paquete, encuadre y diagnóstico.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proto } from '@whiskeysockets/baileys';
import { loadConfig } from '../src/config.js';
import { buildExif, packId, readChunks, readPackMeta, withPackMeta } from '../src/exif.js';
import { parseWebp, resolveFit, stickerFilter } from '../src/media.js';
import { fitFromCaption } from '../src/bot.js';
import { describeRaw, installStickerInspector, rawFields } from '../src/inspect.js';
import { SOUND_MARK, buildMark, installEncoder } from '../src/sound-sticker.js';

function animatedWebp() {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.write(type, 0, 'ascii'); head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x02 | 0x10; vp8x.writeUIntLE(511, 4, 3); vp8x.writeUIntLE(511, 7, 3);
  const anmf = Buffer.alloc(17); anmf.writeUIntLE(100, 12, 3);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', vp8x), chunk('ANIM', Buffer.alloc(6)), chunk('ANMF', anmf), chunk('ANMF', anmf)]);
  const riff = Buffer.alloc(8); riff.write('RIFF', 0, 'ascii'); riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

test('config: por defecto FizzleBot, sin citar y encuadre automático', () => {
  const c = loadConfig({ ALLOWED_NUMBERS: '18095550100' });
  assert.equal(c.packName, 'FizzleBot');
  assert.equal(c.replyToMessage, false);
  assert.equal(c.stickerFit, 'auto');
  const custom = loadConfig({ ALLOWED_NUMBERS: '18095550100', STICKER_PACK_NAME: 'Otro', REPLY_TO_MESSAGE: 'true', STICKER_FIT: 'full' });
  assert.deepEqual([custom.packName, custom.replyToMessage, custom.stickerFit], ['Otro', true, 'full']);
  assert.throws(() => loadConfig({ ALLOWED_NUMBERS: '18095550100', STICKER_FIT: 'raro' }), /STICKER_FIT/);
});

test('exif: el WebP lleva el nombre del paquete y sigue siendo animado', () => {
  const original = animatedWebp();
  const out = withPackMeta(original, { name: 'FizzleBot' });
  const meta = readPackMeta(out);
  assert.equal(meta['sticker-pack-name'], 'FizzleBot');
  assert.equal(meta['sticker-pack-id'], packId('FizzleBot', ''));
  assert.deepEqual(meta.emojis, ['🔊']);
  assert.equal('sticker-pack-publisher' in meta, false);
  const vp8x = readChunks(out).find((c) => c.fourcc === 'VP8X').data;
  assert.equal(vp8x[0] & 0x08, 0x08, 'marca de EXIF activada');
  assert.equal(vp8x[0] & 0x02, 0x02, 'sigue marcado como animado');
  assert.equal(parseWebp(out).frames, 2);
  assert.equal(out.readUInt32LE(4), out.length - 8, 'tamaño RIFF correcto');
  assert.ok(out.length - original.length < 300, 'el EXIF pesa poco');
});

test('exif: reemplaza un EXIF anterior en vez de duplicarlo', () => {
  const twice = withPackMeta(withPackMeta(animatedWebp(), { name: 'A' }), { name: 'FizzleBot', publisher: 'Yo' });
  assert.equal(readChunks(twice).filter((c) => c.fourcc === 'EXIF').length, 1);
  assert.equal(readPackMeta(twice)['sticker-pack-publisher'], 'Yo');
  assert.equal(buildExif({ name: 'FizzleBot' }).readUInt16BE(10), 0x5741);
});

test('encuadre: "fill" recorta al cuadrado, "full" deja bordes transparentes', () => {
  assert.match(stickerFilter(15, 512, 'fill'), /force_original_aspect_ratio=increase,crop=512:512/);
  assert.match(stickerFilter(15, 512, 'full'), /force_original_aspect_ratio=decrease/);
  assert.match(stickerFilter(10, 384, 'fill'), /crop=384:384,scale=512:512,/);
});

test('diagnóstico: detecta un sticker con sonido y muestra su estructura sin enlaces', () => {
  const sticker = { url: 'https://mmg.whatsapp.net/x', mimetype: 'image/webp', isAnimated: true, fileSha256: Buffer.alloc(32, 1) };
  const audio = { url: 'https://mmg.whatsapp.net/a', mimetype: 'audio/ogg; codecs=opus', seconds: 2 };
  installEncoder();
  const encoded = proto.Message.encode({ stickerMessage: sticker, [SOUND_MARK]: buildMark('wrapped', sticker, audio) }).finish();

  const seen = [];
  installStickerInspector(proto, (tree) => seen.push(tree));
  proto.Message.decode(proto.Message.encode({ conversation: 'hola' }).finish());
  assert.equal(seen.length, 0, 'los mensajes normales no se registran');
  proto.Message.decode(encoded);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /#134 mensaje/);
  assert.match(seen[0], /texto = "image\/webp"/);
  assert.doesNotMatch(seen[0], /mmg\.whatsapp/);
  assert.equal(rawFields(Buffer.from('no es protobuf')), null);
  assert.match(describeRaw(Buffer.from([0x08, 0x96, 0x01])), /#1 = 150/);
});

test('encuadre automático: recorta salvo videos muy alargados', () => {
  assert.equal(resolveFit('auto', { width: 720, height: 1280 }), 'fill', 'vertical de celular');
  assert.equal(resolveFit('auto', { width: 1920, height: 1080 }), 'fill', 'horizontal 16:9');
  assert.equal(resolveFit('auto', { width: 832, height: 384 }), 'full', 'panorámico');
  assert.equal(resolveFit('auto', { width: 400, height: 1000 }), 'full', 'muy alto');
  assert.equal(resolveFit('auto', { width: null, height: null }), 'fill');
  assert.equal(resolveFit('full', { width: 500, height: 500 }), 'full', 'la configuración fija manda');
});

test('encuadre elegido en el texto del video', () => {
  assert.equal(fitFromCaption('lo quiero COMPLETO', 'auto'), 'full');
  assert.equal(fitFromCaption('Llénalo', 'auto'), 'auto', 'solo palabras exactas');
  assert.equal(fitFromCaption('llenar por favor', 'auto'), 'fill');
  assert.equal(fitFromCaption('recortar', 'full'), 'fill');
  assert.equal(fitFromCaption('jaja mira esto', 'auto'), 'auto');
  assert.equal(fitFromCaption(undefined, 'auto'), 'auto');
});
