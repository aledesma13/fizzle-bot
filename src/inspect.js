/**
 * Diagnóstico (solo con DEBUG=true): muestra la estructura de los stickers que llegan, para compararla con
 * la de los nuestros. Baileys descarta los campos que no conoce (como el audio del sticker), así que se lee
 * el protobuf "crudo" antes de que se pierdan.
 *
 * Solo se muestran números de campo, tipos y tamaños. Los textos cortos se muestran salvo enlaces y rutas;
 * claves, hashes y demás bytes nunca. Idea tomada de src/protobuf.js de whatsapp-sound-sticker-bot
 * (MIT, © 2026 Ismael Barrionuevo).
 */

/** Campos de primer nivel de un protobuf, o null si no es un protobuf válido. */
export function rawFields(buf) {
  const fields = [];
  let pos = 0;
  const varint = () => {
    let result = 0; let shift = 0; let byte;
    do {
      if (pos >= buf.length || shift > 63) throw new Error('truncado');
      byte = buf[pos++];
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
    } while (byte & 0x80);
    return result;
  };
  try {
    while (pos < buf.length) {
      const tag = varint();
      const field = Math.floor(tag / 8);
      const wire = tag % 8;
      if (field === 0) return null;
      if (wire === 0) fields.push({ field, type: 'varint', value: varint() });
      else if (wire === 1 || wire === 5) { pos += wire === 1 ? 8 : 4; fields.push({ field, type: 'fixed' }); }
      else if (wire === 2) {
        const len = varint();
        if (pos + len > buf.length) return null;
        fields.push({ field, type: 'bytes', payload: buf.subarray(pos, pos + len) });
        pos += len;
      } else return null;
      if (pos > buf.length) return null;
    }
  } catch {
    return null;
  }
  return fields;
}

/** Árbol legible de un protobuf, hasta `maxDepth` niveles. */
export function describeRaw(buf, indent = '', maxDepth = 5) {
  const fields = rawFields(buf);
  if (!fields) return `${indent}(no es protobuf)`;
  const lines = [];
  for (const f of fields) {
    if (f.type === 'varint') { lines.push(`${indent}#${f.field} = ${f.value}`); continue; }
    if (f.type === 'fixed') { lines.push(`${indent}#${f.field} fijo`); continue; }
    const p = f.payload;
    const text = p.toString('utf8');
    if (p.length > 0 && p.length <= 60 && /^[\x20-\x7e]+$/.test(text)) {
      lines.push(`${indent}#${f.field} texto = ${/^https?:|^\/[a-z]\/|\/\//i.test(text) ? '<enlace oculto>' : JSON.stringify(text)}`);
      continue;
    }
    const nested = maxDepth > 0 && p.length > 1 ? rawFields(p) : null;
    if (nested && nested.length) {
      lines.push(`${indent}#${f.field} mensaje(${p.length}) {`, describeRaw(p, `${indent}  `, maxDepth - 1), `${indent}}`);
    } else {
      lines.push(`${indent}#${f.field} bytes(${p.length})`);
    }
  }
  return lines.join('\n');
}

const STICKER_FIELD = 26;
const SOUND_WRAPPER_FIELD = 134;

/**
 * Envuelve `proto.Message.decode` para avisar (vía `onSticker`) cuando llega un sticker, con su árbol crudo.
 * No cambia el resultado del decodificador.
 *
 * Un sticker con sonido es un mensaje dentro de otro. Desde Baileys 7.2 el decodificador entra también en el
 * de adentro, así que el mismo sticker pasaría dos veces: se avisa una sola, con el mensaje más externo.
 */
export function installStickerInspector(proto, onSticker) {
  const original = proto.Message.decode;
  let depth = 0;
  let found = []; // stickers vistos en los mensajes anidados del que se está decodificando
  proto.Message.decode = function decode(...args) {
    if (depth === 0) found = [];
    const before = found.length;
    let message;
    depth++;
    try {
      message = original.apply(proto.Message, args);
    } finally {
      depth--;
    }
    try {
      const [source, length] = args;
      let bytes;
      if (source instanceof Uint8Array) bytes = typeof length === 'number' ? source.subarray(0, length) : source;
      else if (source?.buf && typeof length === 'number') bytes = source.buf.subarray(source.pos - length, source.pos);
      if (bytes) {
        const top = rawFields(Buffer.from(bytes)) ?? [];
        const wrapped = top.some((f) => f.field === SOUND_WRAPPER_FIELD);
        if (wrapped || (message.stickerMessage && top.some((f) => f.field === STICKER_FIELD))) {
          found.splice(before, Infinity, Buffer.from(bytes)); // reemplaza a los de adentro
        }
      }
      if (depth === 0) for (const sticker of found) onSticker(describeRaw(sticker));
    } catch { /* el diagnóstico nunca debe romper la recepción */ }
    return message;
  };
}
