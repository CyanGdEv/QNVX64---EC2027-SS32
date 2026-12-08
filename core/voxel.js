// Sparse voxel model. Voxel (x,y,z) occupies [x,x+1) in voxel units; `res` voxels = 1 block (1 m).
export const DEFAULT_PALETTE = [
  '#f2f2f2', '#8c9196', '#3b3f45', '#c8281e', '#1f5fbf', '#f1c40f', '#e67e22', '#2e8b57',
  '#a9774a', '#6b4a2b', '#161616', '#9a9a96', '#b87333', '#242424', '#3d6b3d', '#5c6066',
];
export const C = {
  WHITE: 0, STEEL: 1, DARK: 2, RED: 3, BLUE: 4, YELLOW: 5, ORANGE: 6, GREEN: 7,
  WOOD: 8, DARKWOOD: 9, BLACK: 10, CONCRETE: 11, COPPER: 12, TIRE: 13, FENCE: 14, GRATING: 15,
};

export const RESOLUTIONS = [4, 8, 16]; // voxels per block; must divide 16 (one block = 16 model px)

export class VoxelModel {
  constructor(res = 8) {
    this.res = res;
    this.map = new Map();
  }
  static key(x, y, z) { return `${x},${y},${z}`; }
  set(x, y, z, c) { this.map.set(VoxelModel.key(x, y, z), [x, y, z, c]); }
  get(x, y, z) { const v = this.map.get(VoxelModel.key(x, y, z)); return v ? v[3] : undefined; }
  has(x, y, z) { return this.map.has(VoxelModel.key(x, y, z)); }
  delete(x, y, z) { return this.map.delete(VoxelModel.key(x, y, z)); }
  get size() { return this.map.size; }
  [Symbol.iterator]() { return this.map.values(); }
  clear() { this.map.clear(); }
  bounds() {
    if (!this.map.size) return null;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const v of this.map.values()) {
      for (let i = 0; i < 3; i++) { if (v[i] < min[i]) min[i] = v[i]; if (v[i] > max[i]) max[i] = v[i]; }
    }
    return { min, max };
  }
  merge(other) { for (const v of other) this.set(v[0], v[1], v[2], v[3]); return this; }
  toJSON() { return { res: this.res, voxels: [...this.map.values()].flat() }; }
  static fromJSON(j) {
    const m = new VoxelModel(j.res);
    for (let i = 0; i < j.voxels.length; i += 4) m.set(j.voxels[i], j.voxels[i + 1], j.voxels[i + 2], j.voxels[i + 3]);
    return m;
  }
}

export function hexToRgb(h) {
  const n = parseInt(h.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---- drawing helpers (all take METRES; res converts to voxels) ----
export function drawBox(model, min, max, color) {
  const R = model.res;
  const lo = min.map((v) => Math.round(v * R));
  const hi = max.map((v, i) => Math.max(lo[i] + 1, Math.round(v * R)));
  for (let x = lo[0]; x < hi[0]; x++) for (let y = lo[1]; y < hi[1]; y++) for (let z = lo[2]; z < hi[2]; z++) model.set(x, y, z, color);
}

export function drawLine(model, a, b, thickness, color) {
  const R = model.res;
  const t = Math.max(1, Math.round(thickness * R));
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * R;
  const n = Math.max(1, Math.ceil(len * 2));
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const c = [0, 1, 2].map((k) => Math.round((a[k] + (b[k] - a[k]) * f) * R - t / 2));
    for (let x = 0; x < t; x++) for (let y = 0; y < t; y++) for (let z = 0; z < t; z++) model.set(c[0] + x, c[1] + y, c[2] + z, color);
  }
}

// Vertical cylinder centred on (cx,cz) metres, from y0 to y1 metres.
export function drawCylinderY(model, cx, cz, radius, y0, y1, color) {
  const R = model.res;
  const r = radius * R;
  const x0 = Math.floor(cx * R - r), x1 = Math.ceil(cx * R + r);
  const z0 = Math.floor(cz * R - r), z1 = Math.ceil(cz * R + r);
  for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) {
    if (Math.hypot(x + 0.5 - cx * R, z + 0.5 - cz * R) <= r) {
      for (let y = Math.round(y0 * R); y < Math.max(Math.round(y0 * R) + 1, Math.round(y1 * R)); y++) model.set(x, y, z, color);
    }
  }
}
