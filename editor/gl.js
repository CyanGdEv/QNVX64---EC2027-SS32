import { hexToRgb } from '../core/voxel.js';

const FACES = [
  { d: [1, 0, 0], s: 0.8, q: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { d: [-1, 0, 0], s: 0.7, q: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { d: [0, 1, 0], s: 1.0, q: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { d: [0, -1, 0], s: 0.5, q: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { d: [0, 0, 1], s: 0.9, q: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { d: [0, 0, -1], s: 0.65, q: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
];

// Interleaved xyzrgb triangles for visible faces only.
export function buildMesh(model, palette) {
  const rgb = palette.map((h) => hexToRgb(h).map((v) => v / 255));
  const out = [];
  for (const [x, y, z, c] of model) {
    const col = rgb[c] || [1, 0, 1];
    for (const f of FACES) {
      if (model.has(x + f.d[0], y + f.d[1], z + f.d[2])) continue;
      const cr = col[0] * f.s, cg = col[1] * f.s, cb = col[2] * f.s;
      for (const i of [0, 1, 2, 0, 2, 3]) out.push(x + f.q[i][0], y + f.q[i][1], z + f.q[i][2], cr, cg, cb);
    }
  }
  return new Float32Array(out);
}

export function boxLines(min, max, col) {
  const [a, b, c] = min, [d, e, f] = max;
  const v = [[a, b, c], [d, b, c], [d, e, c], [a, e, c], [a, b, f], [d, b, f], [d, e, f], [a, e, f]];
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  return new Float32Array(edges.flatMap(([i, j]) => [...v[i], ...col, ...v[j], ...col]));
}

export const M = {
  ident: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  },
  translate(x, y, z) { const m = M.ident(); m[12] = x; m[13] = y; m[14] = z; return m; },
  rotX(a) { const m = M.ident(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
  rotY(a) { const m = M.ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
  rotZ(a) { const m = M.ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
  perspective(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = (2 * f * n) / (n - f);
    return m;
  },
  lookAt(e, c, u) {
    const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    const nrm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
    const crs = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const z = nrm(sub(e, c)), x = nrm(crs(u, z)), y = crs(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  },
};

export class Renderer {
  constructor(canvas) {
    const gl = (this.gl = canvas.getContext('webgl', { antialias: true }));
    this.canvas = canvas;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = (this.prog = gl.createProgram());
    gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec3 aPos;attribute vec3 aCol;uniform mat4 uMVP;varying vec3 vCol;void main(){vCol=aCol;gl_Position=uMVP*vec4(aPos,1.0);}'));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, 'precision mediump float;varying vec3 vCol;uniform float uAlpha;void main(){gl_FragColor=vec4(vCol,uAlpha);}'));
    gl.linkProgram(p);
    this.loc = { pos: gl.getAttribLocation(p, 'aPos'), col: gl.getAttribLocation(p, 'aCol'), mvp: gl.getUniformLocation(p, 'uMVP'), alpha: gl.getUniformLocation(p, 'uAlpha') };
    this.cam = { yaw: 0.8, pitch: 0.55, dist: 120, target: [0, 20, 0], fov: 0.9 };
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  upload(data) {
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return { buf, count: data.length / 6 };
  }
  free(m) { if (m) this.gl.deleteBuffer(m.buf); }

  eye() {
    const { yaw, pitch, dist, target } = this.cam;
    return [target[0] + dist * Math.cos(pitch) * Math.sin(yaw), target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(pitch) * Math.cos(yaw)];
  }

  viewProj() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    const proj = M.perspective(this.cam.fov, w / h, 0.5, 5000);
    return M.mul(proj, M.lookAt(this.eye(), this.cam.target, [0, 1, 0]));
  }

  begin() {
    const { gl, canvas } = this;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.55, 0.75, 0.92, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.vp = this.viewProj();
  }

  draw(mesh, { mode = this.gl.TRIANGLES, model = null, alpha = 1 } = {}) {
    if (!mesh || !mesh.count) return;
    const { gl, loc } = this;
    gl.useProgram(this.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
    gl.enableVertexAttribArray(loc.pos);
    gl.vertexAttribPointer(loc.pos, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(loc.col);
    gl.vertexAttribPointer(loc.col, 3, gl.FLOAT, false, 24, 12);
    gl.uniformMatrix4fv(loc.mvp, false, model ? M.mul(this.vp, model) : this.vp);
    gl.uniform1f(loc.alpha, alpha);
    gl.drawArrays(mode, 0, mesh.count);
  }

  ray(mx, my) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const e = this.eye(), c = this.cam.target;
    const f = [c[0] - e[0], c[1] - e[1], c[2] - e[2]];
    const fl = Math.hypot(...f); f[0] /= fl; f[1] /= fl; f[2] /= fl;
    let r = [f[2], 0, -f[0]]; const rl = Math.hypot(...r) || 1; r = r.map((v) => v / rl);
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const t = Math.tan(this.cam.fov / 2);
    const nx = ((mx / w) * 2 - 1) * t * (w / h), ny = (1 - (my / h) * 2) * t;
    const d = [0, 1, 2].map((i) => f[i] + r[i] * nx + u[i] * ny);
    const dl = Math.hypot(...d);
    return { o: e, d: d.map((v) => v / dl) };
  }
}

// Voxel DDA through `model`; falls back to the y=0 ground plane. Returns {hit, prev}.
export function pickVoxel(model, ray) {
  const { o, d } = ray;
  const cell = o.map(Math.floor);
  const step = d.map((v) => (v > 0 ? 1 : -1));
  const tDelta = d.map((v) => (v === 0 ? Infinity : Math.abs(1 / v)));
  const tMax = d.map((v, i) => (v === 0 ? Infinity : (v > 0 ? cell[i] + 1 - o[i] : o[i] - cell[i]) * tDelta[i]));
  const tPlane = d[1] < 0 ? -o[1] / d[1] : Infinity;
  let prev = null, t = 0;
  for (let i = 0; i < 4000 && t < 3000; i++) {
    if (t > tPlane) break;
    if (model.has(cell[0], cell[1], cell[2])) return { hit: [...cell], prev: prev || [...cell] };
    prev = [...cell];
    const ax = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
    t = tMax[ax]; cell[ax] += step[ax]; tMax[ax] += tDelta[ax];
  }
  if (tPlane === Infinity) return null;
  const px = o[0] + d[0] * tPlane, pz = o[2] + d[2] * tPlane;
  return { hit: null, prev: [Math.floor(px), 0, Math.floor(pz)] };
}
