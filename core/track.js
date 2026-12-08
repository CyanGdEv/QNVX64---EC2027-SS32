import { C, drawBox, drawLine, drawCylinderY, VoxelModel } from './voxel.js';

// Cross-section rects in metres relative to the track centreline: a = lateral, b = vertical.
// `every`/`thick` make a rect periodic along the path (ties, ladder rungs).
// `drop` = distance from rail line down to the underside of the track, where supports attach.
export const STYLES = {
  bm: {
    name: 'B&M',
    desc: 'Tubular spine, round rails, single tall column per support.',
    drop: 0.85,
    section: [
      { a: -0.6, b: 0, w: 0.2, h: 0.2, c: C.DARK },
      { a: 0.6, b: 0, w: 0.2, h: 0.2, c: C.DARK },
      { a: 0, b: -0.55, w: 0.5, h: 0.5, c: C.BLUE },
      { a: 0, b: -0.2, w: 1.4, h: 0.12, c: C.BLUE, every: 0.75, thick: 0.2 },
    ],
    support: { spacing: 8, color: C.BLUE },
  },
  intamin: {
    name: 'Intamin',
    desc: 'Box spine with thin rails, A-frame / inverted-V supports.',
    drop: 1.0,
    section: [
      { a: -0.7, b: 0, w: 0.15, h: 0.15, c: C.STEEL },
      { a: 0.7, b: 0, w: 0.15, h: 0.15, c: C.STEEL },
      { a: 0, b: -0.6, w: 0.8, h: 0.7, c: C.WHITE },
      { a: 0, b: -0.2, w: 1.6, h: 0.1, c: C.STEEL, every: 0.6, thick: 0.15 },
    ],
    support: { spacing: 8, color: C.WHITE },
  },
  gerstlauer: {
    name: 'Gerstlauer',
    desc: 'Slim single spine (Infinity style), twin columns with crossbeam and diagonals.',
    drop: 0.7,
    section: [
      { a: -0.5, b: 0, w: 0.15, h: 0.15, c: C.STEEL },
      { a: 0.5, b: 0, w: 0.15, h: 0.15, c: C.STEEL },
      { a: 0, b: -0.4, w: 0.35, h: 0.45, c: C.RED },
      { a: 0, b: -0.15, w: 1.2, h: 0.1, c: C.RED, every: 1.0, thick: 0.18 },
    ],
    support: { spacing: 7, color: C.STEEL },
  },
  gci: {
    name: 'Great Coasters International (GCI)',
    desc: 'Wooden ladder track on steel-capped ledgers, dense timber lattice bents.',
    drop: 0.7,
    section: [
      { a: -0.55, b: 0, w: 0.2, h: 0.12, c: C.STEEL },
      { a: 0.55, b: 0, w: 0.2, h: 0.12, c: C.STEEL },
      { a: -0.55, b: -0.2, w: 0.25, h: 0.3, c: C.WOOD },
      { a: 0.55, b: -0.2, w: 0.25, h: 0.3, c: C.WOOD },
      { a: 0, b: -0.3, w: 1.4, h: 0.15, c: C.DARKWOOD, every: 0.4, thick: 0.2 },
    ],
    support: { spacing: 3, color: C.WOOD },
  },
  rmc: {
    name: 'Rocky Mountain Construction (RMC)',
    desc: 'I-Box steel track on outsplayed timber bents with diagonal lattice.',
    drop: 0.85,
    section: [
      { a: -0.5, b: 0, w: 0.2, h: 0.14, c: C.STEEL },
      { a: 0.5, b: 0, w: 0.2, h: 0.14, c: C.STEEL },
      { a: 0, b: -0.12, w: 1.3, h: 0.12, c: C.DARK },
      { a: 0, b: -0.45, w: 0.22, h: 0.55, c: C.DARK },
      { a: 0, b: -0.75, w: 0.9, h: 0.1, c: C.DARK },
    ],
    support: { spacing: 4, color: C.DARKWOOD },
  },
};

export const defaultTrackSpec = () => ({
  style: 'bm',
  closed: true,
  points: [],
  supports: true,
  fences: true,
  catwalks: [],
  driveTires: [],
  launches: [],
});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [0, 1, 2].map((i) => 0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
}

// Returns samples evenly spaced by `ds` metres: {pos, t, n, u, s} (frame includes banking).
export function samplePath(points, { closed = true, ds = 0.0625 } = {}) {
  const P = points.map((p) => [p.x, p.y, p.z]);
  const B = points.map((p) => p.bank || 0);
  const N = P.length;
  if (N < 2) return [];
  const segs = closed ? N : N - 1;
  const at = (i) => (closed ? ((i % N) + N) % N : Math.min(N - 1, Math.max(0, i)));
  const dense = [];
  const SUB = 48;
  for (let i = 0; i < segs; i++) {
    for (let k = 0; k < SUB; k++) {
      const t = k / SUB;
      dense.push({ p: catmull(P[at(i - 1)], P[at(i)], P[at(i + 1)], P[at(i + 2)], t), bank: B[at(i)] + (B[at(i + 1)] - B[at(i)]) * t });
    }
  }
  const last = closed ? dense[0] : { p: P[N - 1], bank: B[N - 1] };
  dense.push(last);
  const out = [];
  let carry = 0, s = 0;
  for (let i = 0; i < dense.length - 1; i++) {
    const a = dense[i], b = dense[i + 1];
    const seg = len(sub(b.p, a.p));
    while (carry <= seg) {
      const f = seg ? carry / seg : 0;
      out.push({ pos: add(a.p, mul(sub(b.p, a.p), f)), bank: a.bank + (b.bank - a.bank) * f, s: s + carry });
      carry += ds;
    }
    carry -= seg;
    s += seg;
  }
  const total = s;
  const M = out.length;
  for (let i = 0; i < M; i++) {
    const prev = out[closed ? (i - 1 + M) % M : Math.max(0, i - 1)];
    const next = out[closed ? (i + 1) % M : Math.min(M - 1, i + 1)];
    const t = norm(sub(next.pos, prev.pos));
    let up = [0, 1, 0];
    if (Math.abs(t[1]) > 0.999) up = [1, 0, 0];
    let n = norm(cross(up, t));
    let u = cross(t, n);
    const th = (out[i].bank * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
    const n2 = add(mul(n, cs), mul(u, sn));
    const u2 = sub(mul(u, cs), mul(n, sn));
    out[i].t = t; out[i].n = n2; out[i].u = u2; out[i].total = total;
  }
  return out;
}

function stampRect(model, sm, r) {
  const R = model.res;
  const wv = Math.max(1, r.w * R), hv = Math.max(1, r.h * R);
  const base = sm.pos.map((v) => v * R);
  const ac = r.a * R, bc = r.b * R;
  for (let la = -wv / 2 + 0.25; la <= wv / 2 - 0.25 + 1e-9; la += 0.5) {
    for (let lb = -hv / 2 + 0.25; lb <= hv / 2 - 0.25 + 1e-9; lb += 0.5) {
      const o = ac + la, p = bc + lb;
      model.set(
        Math.floor(base[0] + sm.n[0] * o + sm.u[0] * p),
        Math.floor(base[1] + sm.n[1] * o + sm.u[1] * p),
        Math.floor(base[2] + sm.n[2] * o + sm.u[2] * p),
        r.c,
      );
    }
  }
}

const inRange = (s, rs) => rs.some((r) => s >= r.from && s <= r.to);

function horizontalFrame(sm) {
  const h = norm([sm.t[0], 0, sm.t[2]]);
  return { h, n: [h[2], 0, -h[0]] };
}

function buildSupport(model, style, sm) {
  const { h, n } = horizontalFrame(sm);
  const top = sm.pos[1] - STYLES[style].drop;
  if (top < 0.8) return;
  const col = STYLES[style].support.color;
  const P = (a, y) => [sm.pos[0] + n[0] * a, y, sm.pos[2] + n[2] * a];
  const along = (a, y, d) => [sm.pos[0] + n[0] * a + h[0] * d, y, sm.pos[2] + n[2] * a + h[2] * d];
  const footer = (a, w) => drawBox(model, along(a, 0, 0).map((v, i) => (i === 1 ? 0 : v - w / 2)), along(a, 0.2, 0).map((v, i) => (i === 1 ? 0.2 : v + w / 2)), C.CONCRETE);
  if (style === 'bm') {
    drawLine(model, P(0, 0.2), P(0, top), 0.5, col);
    drawBox(model, [sm.pos[0] - 0.6, top - 0.15, sm.pos[2] - 0.6], [sm.pos[0] + 0.6, top, sm.pos[2] + 0.6], C.STEEL);
    footer(0, 1.4);
  } else if (style === 'intamin') {
    for (const sg of [-1, 1]) {
      drawLine(model, P(sg * 1.6, 0.2), P(sg * 0.3, top), 0.35, col);
      footer(sg * 1.6, 0.7);
    }
    drawLine(model, P(-0.95, top * 0.5), P(0.95, top * 0.5), 0.2, C.STEEL);
    drawLine(model, P(-1.6, 0.2), P(0.3, top), 0.12, C.STEEL);
    drawLine(model, P(1.6, 0.2), P(-0.3, top), 0.12, C.STEEL);
  } else if (style === 'gerstlauer') {
    for (const sg of [-1, 1]) { drawLine(model, P(sg * 0.7, 0.2), P(sg * 0.7, top), 0.3, col); footer(sg * 0.7, 0.6); }
    drawLine(model, P(-0.8, top - 0.1), P(0.8, top - 0.1), 0.25, col);
    drawLine(model, P(-0.7, 0.2), P(0.7, top - 0.1), 0.1, C.STEEL);
    drawLine(model, P(0.7, 0.2), P(-0.7, top - 0.1), 0.1, C.STEEL);
  } else if (style === 'gci') {
    for (const sg of [-1, 1]) { drawLine(model, P(sg * 1.1, 0.15), P(sg * 1.1, top), 0.3, col); }
    for (let y = 2.5; y < top; y += 2.5) {
      drawLine(model, P(-1.1, y), P(1.1, y), 0.2, C.DARKWOOD);
      drawLine(model, P(-1.1, y - 2.5), P(1.1, y), 0.12, col);
      drawLine(model, P(1.1, y - 2.5), P(-1.1, y), 0.12, col);
    }
    drawLine(model, P(-1.1, top - 0.1), P(1.1, top - 0.1), 0.25, C.DARKWOOD);
    // longitudinal ledger tying this bent to the next
    drawLine(model, along(-1.1, top * 0.5, 0), along(-1.1, top * 0.5, STYLES.gci.support.spacing), 0.15, C.DARKWOOD);
    drawLine(model, along(1.1, top * 0.5, 0), along(1.1, top * 0.5, STYLES.gci.support.spacing), 0.15, C.DARKWOOD);
  } else if (style === 'rmc') {
    for (const sg of [-1, 1]) { drawLine(model, P(sg * 1.8, 0.2), P(sg * 0.9, top), 0.35, col); footer(sg * 1.8, 0.8); }
    for (let y = 0; y < top - 2; y += 2) {
      const f = (yy) => 1.8 - (0.9 * yy) / top;
      drawLine(model, P(-f(y), y), P(f(y + 2), y + 2), 0.14, C.STEEL);
      drawLine(model, P(f(y), y), P(-f(y + 2), y + 2), 0.14, C.STEEL);
    }
    drawLine(model, P(-1, top - 0.1), P(1, top - 0.1), 0.3, col);
    drawLine(model, P(0, top - 0.1), P(0, Math.max(0.2, top - 3)), 0.2, C.DARK);
  }
}

function buildCatwalk(model, sm, side, style, withPost) {
  const drop = STYLES[style].drop + 0.25;
  const a = side * 1.5;
  const edge = a + side * 0.42;
  stampRect(model, sm, { a, b: -drop, w: 0.9, h: 0.08, c: C.GRATING });
  stampRect(model, sm, { a: edge, b: -drop + 0.95, w: 0.06, h: 0.06, c: C.YELLOW });
  stampRect(model, sm, { a: edge, b: -drop + 0.5, w: 0.06, h: 0.06, c: C.YELLOW });
  if (withPost) stampRect(model, sm, { a: edge, b: -drop + 0.5, w: 0.08, h: 1.0, c: C.YELLOW });
}

// Generates the track + supports + extras into `model`. Returns animated part instances.
export function generateTrack(model, spec) {
  const parts = [];
  const style = STYLES[spec.style];
  if (!style) throw new Error(`Unknown track style ${spec.style}`);
  const R = model.res;
  const ds = 0.5 / R;
  const samples = samplePath(spec.points, { closed: spec.closed, ds });
  if (!samples.length) return { parts, length: 0 };

  let lastSupport = -Infinity, lastTire = -Infinity, lastFence = -Infinity, lastPost = -Infinity;
  for (const sm of samples) {
    const launch = inRange(sm.s, spec.launches || []);
    const drive = inRange(sm.s, spec.driveTires || []);
    for (const r of style.section) {
      if (r.every && sm.s % r.every > r.thick) continue;
      stampRect(model, sm, r);
    }
    if (launch) {
      // LSM fins either side of the spine plus a copper housing
      if (sm.s % 0.25 < 0.14) {
        stampRect(model, sm, { a: -0.28, b: -0.45, w: 0.1, h: 0.45, c: C.COPPER });
        stampRect(model, sm, { a: 0.28, b: -0.45, w: 0.1, h: 0.45, c: C.COPPER });
      }
      stampRect(model, sm, { a: 0, b: -0.12, w: 0.5, h: 0.08, c: C.ORANGE });
    }
    if (drive) {
      stampRect(model, sm, { a: 0, b: -0.35, w: 0.1, h: 0.4, c: C.STEEL }); // fin the tires pinch
      if (sm.s - lastTire >= 1 && Math.abs(sm.t[1]) < 0.15) {
        lastTire = sm.s;
        for (const sg of [-1, 1]) {
          const p = add(add(sm.pos, mul(sm.n, sg * 0.55)), mul(sm.u, -0.3));
          parts.push({ asset: 'drive_tire', pos: p });
        }
      }
    }
    if (spec.supports && sm.s - lastSupport >= style.support.spacing) {
      lastSupport = sm.s;
      buildSupport(model, spec.style, sm);
    }
    const post = sm.s - lastPost >= 1.5;
    for (const cw of spec.catwalks || []) {
      if (sm.s >= cw.from && sm.s <= cw.to) buildCatwalk(model, sm, cw.side === 'left' ? -1 : 1, spec.style, post);
    }
    if (post) lastPost = sm.s;
    if (spec.fences && sm.pos[1] < 5) {
      const { n } = horizontalFrame(sm);
      for (const sg of [-1, 1]) {
        const x = sm.pos[0] + n[0] * sg * 3.5, z = sm.pos[2] + n[2] * sg * 3.5;
        for (const y of [0.5, 1.1]) drawBox(model, [x - 0.04, y, z - 0.04], [x + 0.04, y + 0.07, z + 0.04], C.FENCE);
        if (sm.s - lastFence >= 2) drawBox(model, [x - 0.06, 0, z - 0.06], [x + 0.06, 1.3, z + 0.06], C.FENCE);
      }
      if (sm.s - lastFence >= 2) lastFence = sm.s;
    }
  }
  return { parts, length: samples[0].total, samples: samples.length };
}

// Built-in animated assets (editable in the app).
export function builtinAssets(res) {
  const tire = new VoxelModel(res);
  drawCylinderY(tire, 0, 0, 0.3, -0.15, 0.15, C.TIRE);
  drawCylinderY(tire, 0, 0, 0.08, -0.2, 0.2, C.STEEL);
  return {
    drive_tire: {
      model: tire, pivot: [0, 0, 0], length: 1, loop: true,
      keys: [{ t: 0, rot: [0, 0, 0], pos: [0, 0, 0] }, { t: 1, rot: [0, 360, 0], pos: [0, 0, 0] }],
    },
  };
}
