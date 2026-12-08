// Slices a voxel model onto the Minecraft block grid (1 m blocks; `size` 1 or 2 aligns pieces to a 1 m / 2 m grid).
// Every block becomes a "cell" (deduplicated by content) so neighbouring blocks line up seamlessly.
export function sliceModel(model, { size = 1 } = {}) {
  const R = model.res;
  const b = model.bounds();
  if (!b) return { origin: [0, 0, 0], dims: [0, 0, 0], res: R, size, cells: [], placements: [], pieces: 0 };
  const origin = b.min.map((v) => Math.floor(Math.floor(v / R) / size) * size);
  const dims = b.max.map((v, i) => Math.floor(v / R) - origin[i] + 1);
  const blocks = new Map();
  for (const [x, y, z, c] of model) {
    const bx = Math.floor(x / R), by = Math.floor(y / R), bz = Math.floor(z / R);
    const k = `${bx},${by},${bz}`;
    let e = blocks.get(k);
    if (!e) blocks.set(k, (e = { b: [bx - origin[0], by - origin[1], bz - origin[2]], v: [] }));
    e.v.push([x - bx * R, y - by * R, z - bz * R, c]);
  }
  const cellIds = new Map();
  const cells = [];
  const placements = [];
  const pieces = new Set();
  for (const e of blocks.values()) {
    e.v.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    const sig = e.v.map((v) => v.join(',')).join(';');
    let id = cellIds.get(sig);
    if (id === undefined) { id = cells.length; cellIds.set(sig, id); cells.push({ id, voxels: e.v }); }
    placements.push({ x: e.b[0], y: e.b[1], z: e.b[2], cell: id });
    pieces.add(e.b.map((v) => Math.floor(v / size)).join(','));
  }
  return { origin, dims, res: R, size, cells, placements, pieces: pieces.size };
}

// Greedy run-merge along X so cells use fewer cubes.
export function mergeRuns(voxels) {
  const rows = new Map();
  for (const [x, y, z, c] of voxels) {
    const k = `${y},${z},${c}`;
    (rows.get(k) || rows.set(k, []).get(k)).push(x);
  }
  const out = [];
  for (const [k, xs] of rows) {
    const [y, z, c] = k.split(',').map(Number);
    xs.sort((a, b) => a - b);
    let s = xs[0], p = xs[0];
    for (let i = 1; i <= xs.length; i++) {
      if (xs[i] === p + 1) { p = xs[i]; continue; }
      out.push({ x: s, y, z, w: p - s + 1, c });
      s = p = xs[i];
    }
  }
  return out;
}
