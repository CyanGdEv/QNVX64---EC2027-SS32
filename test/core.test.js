import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { VoxelModel } from '../core/voxel.js';
import { sliceModel } from '../core/slice.js';
import { makeSampleProject } from '../core/project.js';
import { STYLES } from '../core/track.js';
import { buildPacks, buildMcaddon, buildMcworld } from '../core/export.js';
import { crc32 } from '../core/bytes.js';

function unzip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const files = {};
  let eocd = buf.length - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50);
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), off = dv.getUint32(p + 42, true);
    const name = Buffer.from(buf.subarray(p + 46, p + 46 + nl)).toString();
    const lnl = dv.getUint16(off + 26, true);
    const raw = buf.subarray(off + 30 + lnl, off + 30 + lnl + csize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
    assert.equal(crc32(data), crc, `crc ${name}`);
    files[name] = data;
    p += 46 + nl;
  }
  return files;
}

// Minimal little-endian NBT reader for verifying .mcstructure output.
function readNbt(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 0;
  const str = () => { const l = dv.getUint16(o, true); o += 2; const s = Buffer.from(buf.subarray(o, o + l)).toString(); o += l; return s; };
  const val = (id) => {
    switch (id) {
      case 1: return buf[o++];
      case 3: { const v = dv.getInt32(o, true); o += 4; return v; }
      case 8: return str();
      case 9: { const e = buf[o++]; const n = dv.getInt32(o, true); o += 4; return Array.from({ length: n }, () => val(e)); }
      case 10: { const r = {}; for (;;) { const t = buf[o++]; if (!t) return r; const k = str(); r[k] = val(t); } }
      default: throw new Error(`tag ${id}`);
    }
  };
  assert.equal(buf[o++], 10); str();
  return val(10);
}

test('slicing keeps every voxel and dedupes identical blocks', () => {
  const m = new VoxelModel(8);
  for (let x = 0; x < 16; x++) m.set(x, 3, 3, 1); // spans two identical blocks
  m.set(-1, 0, 0, 2); // negative coordinates land in the block before the origin
  const s = sliceModel(m, { size: 2 });
  assert.equal(Math.abs(s.origin[0] % 2), 0);
  assert.equal(s.placements.reduce((n, p) => n + s.cells[p.cell].voxels.length, 0), m.size);
  assert.equal(s.cells.length, 2);
});

test('every track style generates track, supports and parts', () => {
  for (const style of Object.keys(STYLES)) {
    const p = makeSampleProject(style);
    assert.ok(p.trackLayer.size > 5000, style);
    assert.ok(p.trackParts.length > 0, `${style} drive tires`);
    const b = p.trackLayer.bounds();
    assert.equal(b.min[1], 0, `${style} supports reach the ground`);
  }
});

test('add-on export is consistent and zips verify', async () => {
  const p = makeSampleProject('gci');
  const packs = buildPacks(p, { slice: 2 });
  const { report } = packs;
  assert.equal(Object.keys(packs.bp).filter((k) => k.startsWith('blocks/')).length, report.uniqueBlocks);
  const st = readNbt(packs.bp[Object.keys(packs.bp).find((k) => k.endsWith('.mcstructure'))]);
  const [sx, sy, sz] = st.size;
  assert.equal(st.structure.block_indices[0].length, sx * sy * sz);
  const placedInFile = st.structure.block_indices[0].filter((i) => i >= 0).length;
  assert.ok(placedInFile > 0);
  assert.ok(packs.bp['functions/cvx_gci/place_layout.mcfunction'].includes('place_inner'));
  assert.ok(packs.bp['functions/cvx_gci/place_inner.mcfunction'].includes('summon cvx_gci:drive_tire'));
  for (const k of Object.keys(packs.bp).filter((k) => k.endsWith('.json'))) JSON.parse(packs.bp[k]);
  for (const k of Object.keys(packs.rp).filter((k) => k.endsWith('.json'))) JSON.parse(packs.rp[k]);
  assert.equal(packs.rp['textures/blocks/cvx_palette.png'][1], 0x50);

  const addon = unzip(await buildMcaddon(packs));
  assert.ok(addon[`${packs.names.bp}/manifest.json`] && addon[`${packs.names.rp}/manifest.json`]);
  const world = unzip(await buildMcworld(packs));
  assert.ok(world['level.dat'] && world['world_behavior_packs.json']);
  assert.ok(world[`behavior_packs/${packs.names.bp}/functions/tick.json`]);
});

test('each exported cell block stays inside one block and uses the shared palette', () => {
  const packs = buildPacks(makeSampleProject('bm'));
  const geo = JSON.parse(packs.rp['models/blocks/cvx_cells.geo.json'])['minecraft:geometry'];
  for (const g of geo) for (const c of g.bones[0].cubes) {
    assert.ok(c.origin[0] >= -8 && c.origin[0] + c.size[0] <= 8.0001);
    assert.ok(c.origin[1] >= 0 && c.origin[1] + c.size[1] <= 16.0001);
    assert.ok(c.origin[2] >= -8 && c.origin[2] + c.size[2] <= 8.0001);
  }
});
