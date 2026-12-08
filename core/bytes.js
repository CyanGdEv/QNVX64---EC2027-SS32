const enc = new TextEncoder();
export const utf8 = (s) => enc.encode(s);

let table;
export function crc32(buf) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function concat(chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

async function deflateRaw(data) {
  const cs = new CompressionStream('deflate-raw');
  const w = cs.writable.getWriter();
  w.write(data); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

// Deflate-compressed ZIP writer. files: { 'path/in/zip': Uint8Array | string }
export async function zip(files) {
  const locals = [], central = [];
  let offset = 0;
  for (const [name, data0] of Object.entries(files)) {
    const raw = typeof data0 === 'string' ? utf8(data0) : data0;
    const nm = utf8(name);
    const crc = crc32(raw);
    const packed = raw.length > 64 ? await deflateRaw(raw) : raw;
    const method = packed === raw ? 0 : 8;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, 0x21, true); lh.setUint16(12, 0x21, true); // fixed DOS date 1980-01-01
    lh.setUint32(14, crc, true); lh.setUint32(18, packed.length, true); lh.setUint32(22, raw.length, true);
    lh.setUint16(26, nm.length, true);
    const local = concat([new Uint8Array(lh.buffer), nm, packed]);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
    ch.setUint16(12, 0x21, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, packed.length, true); ch.setUint32(24, raw.length, true);
    ch.setUint16(28, nm.length, true); ch.setUint32(42, offset, true);
    central.push(concat([new Uint8Array(ch.buffer), nm]));
    locals.push(local);
    offset += local.length;
  }
  const cd = concat(central);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, central.length, true); end.setUint16(10, central.length, true);
  end.setUint32(12, cd.length, true); end.setUint32(16, offset, true);
  return concat([...locals, cd, new Uint8Array(end.buffer)]);
}

function adler32(buf) {
  let a = 1, b = 0;
  for (let i = 0; i < buf.length; i++) { a = (a + buf[i]) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

// RGBA PNG with stored (uncompressed) deflate blocks – no dependencies, fine for tiny textures.
export function encodePng(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const blocks = [new Uint8Array([0x78, 0x01])];
  for (let i = 0; i < raw.length; i += 65535) {
    const chunk = raw.subarray(i, Math.min(raw.length, i + 65535));
    const h = new DataView(new ArrayBuffer(5));
    h.setUint8(0, i + 65535 >= raw.length ? 1 : 0); h.setUint16(1, chunk.length, true); h.setUint16(3, ~chunk.length & 0xffff, true);
    blocks.push(new Uint8Array(h.buffer), chunk);
  }
  const ad = new DataView(new ArrayBuffer(4)); ad.setUint32(0, adler32(raw));
  blocks.push(new Uint8Array(ad.buffer));
  const chunk = (type, data) => {
    const t = utf8(type);
    const head = new DataView(new ArrayBuffer(4)); head.setUint32(0, data.length);
    const crc = new DataView(new ArrayBuffer(4)); crc.setUint32(0, crc32(concat([t, data])));
    return concat([new Uint8Array(head.buffer), t, data, new Uint8Array(crc.buffer)]);
  };
  const ihdr = new DataView(new ArrayBuffer(13));
  ihdr.setUint32(0, width); ihdr.setUint32(4, height); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6);
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', new Uint8Array(ihdr.buffer)), chunk('IDAT', concat(blocks)), chunk('IEND', new Uint8Array(0))]);
}

// ---- little-endian NBT (Bedrock .mcstructure / level.dat) ----
export const T = {
  byte: (v) => ({ id: 1, v }),
  int: (v) => ({ id: 3, v }),
  long: (v) => ({ id: 4, v: BigInt(v) }),
  float: (v) => ({ id: 5, v }),
  str: (v) => ({ id: 8, v }),
  list: (elemId, v) => ({ id: 9, e: elemId, v }),
  comp: (v) => ({ id: 10, v }),
};

function payload(tag, out) {
  switch (tag.id) {
    case 1: out.push(new Uint8Array([tag.v & 255])); break;
    case 3: { const d = new DataView(new ArrayBuffer(4)); d.setInt32(0, tag.v, true); out.push(new Uint8Array(d.buffer)); break; }
    case 4: { const d = new DataView(new ArrayBuffer(8)); d.setBigInt64(0, tag.v, true); out.push(new Uint8Array(d.buffer)); break; }
    case 5: { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, tag.v, true); out.push(new Uint8Array(d.buffer)); break; }
    case 8: { const b = utf8(tag.v); const d = new DataView(new ArrayBuffer(2)); d.setUint16(0, b.length, true); out.push(new Uint8Array(d.buffer), b); break; }
    case 9: {
      const d = new DataView(new ArrayBuffer(5)); d.setUint8(0, tag.e); d.setInt32(1, tag.v.length, true); out.push(new Uint8Array(d.buffer));
      for (const t of tag.v) payload(t, out);
      break;
    }
    case 10:
      for (const [k, t] of Object.entries(tag.v)) { out.push(new Uint8Array([t.id])); payload(T.str(k), out); payload(t, out); }
      out.push(new Uint8Array([0]));
      break;
    default: throw new Error('bad tag');
  }
}

export function writeNbt(root, name = '') {
  const out = [new Uint8Array([10])];
  payload(T.str(name), out);
  payload(root, out);
  return concat(out);
}
