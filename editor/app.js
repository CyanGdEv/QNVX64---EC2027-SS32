import { VoxelModel, C } from '../core/voxel.js';
import { Project, makeSampleProject } from '../core/project.js';
import { STYLES } from '../core/track.js';
import { buildPacks, buildMcaddon, buildMcworld, assetName } from '../core/export.js';
import { Renderer, buildMesh, boxLines, M, pickVoxel } from './gl.js';

let project = makeSampleProject('bm');
const S = { tab: 'track', tool: 'place', brush: 1, color: C.RED, target: 'world', asset: 'drive_tire', anchor: null, hover: null, playing: true, msg: '', report: '' };
const dirty = { track: true, user: true, assets: true, grid: true, comp: true };
const meshes = { assets: {} };
let composite = null;
const history = [];

const $ = (s) => document.querySelector(s);
const renderer = new Renderer($('#gl'));
const gl = renderer.gl;

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c);
  return el;
}
const btn = (label, onclick, on) => h('button', { className: 'b' + (on ? ' on' : ''), onclick }, label);
const num = (value, onchange, step = 1) => h('input', { type: 'number', value, step, onchange: (e) => onchange(parseFloat(e.target.value) || 0) });

const editModel = () => (S.target === 'world' ? project.user : project.assets[S.target].model);
const R = () => project.res;

function markAll() { Object.assign(dirty, { track: true, user: true, assets: true, grid: true, comp: true }); }
let regenTimer;
function regenSoon() { clearTimeout(regenTimer); regenTimer = setTimeout(() => { project.regenerate(); dirty.track = dirty.comp = dirty.grid = true; updateHud(); }, 150); }

// ---------- meshes ----------
function refresh() {
  if (dirty.comp) { composite = project.compose(); dirty.comp = false; }
  if (dirty.track) { renderer.free(meshes.trackM); meshes.trackM = renderer.upload(buildMesh(project.trackLayer, project.palette)); dirty.track = false; }
  if (dirty.user) { renderer.free(meshes.userM); meshes.userM = renderer.upload(buildMesh(project.user, project.palette)); dirty.user = false; }
  if (dirty.assets) {
    for (const m of Object.values(meshes.assets)) renderer.free(m);
    meshes.assets = {};
    for (const [n, a] of Object.entries(project.assets)) meshes.assets[n] = renderer.upload(buildMesh(a.model, project.palette));
    dirty.assets = false;
  }
  if (dirty.grid) {
    renderer.free(meshes.grid);
    const r = R(), b = composite.bounds();
    const ext = S.target === 'world' ? Math.max(32, b ? Math.ceil(Math.max(b.max[0], b.max[2]) / r) + 8 : 0) : 4;
    const lo = S.target === 'world' ? 0 : -4;
    const v = [], g = [0.35, 0.45, 0.35];
    for (let i = lo; i <= ext; i++) {
      v.push(i * r, 0, lo * r, ...g, i * r, 0, ext * r, ...g, lo * r, 0, i * r, ...g, ext * r, 0, i * r, ...g);
    }
    v.push(0, 0, 0, 1, 0, 0, ext * r, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, ext * r, 0, 0, 1);
    meshes.grid = renderer.upload(new Float32Array(v));
    dirty.grid = false;
  }
}

function animAt(a, time) {
  const keys = [...a.keys].sort((p, q) => p.t - q.t);
  if (!keys.length) return { rot: [0, 0, 0], pos: [0, 0, 0] };
  const t = a.loop && a.length > 0 ? time % a.length : Math.min(time, a.length);
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
  const k0 = keys[i], k1 = keys[Math.min(i + 1, keys.length - 1)];
  const f = k1.t > k0.t ? Math.min(1, Math.max(0, (t - k0.t) / (k1.t - k0.t))) : 0;
  const mix = (p, q) => [0, 1, 2].map((j) => p[j] + (q[j] - p[j]) * f);
  return { rot: mix(k0.rot, k1.rot), pos: mix(k0.pos || [0, 0, 0], k1.pos || [0, 0, 0]) };
}

function partMatrix(a, pos, time) {
  const r = R(), an = animAt(a, time), d = Math.PI / 180;
  let m = M.translate(pos[0] * r, pos[1] * r, pos[2] * r);
  m = M.mul(m, M.translate(...an.pos.map((v) => (v * r) / 16)));
  m = M.mul(m, M.rotZ(an.rot[2] * d));
  m = M.mul(m, M.rotY(an.rot[1] * d));
  m = M.mul(m, M.rotX(an.rot[0] * d));
  return M.mul(m, M.translate(-a.pivot[0], -a.pivot[1], -a.pivot[2]));
}

function drawLines(data) {
  const m = renderer.upload(data);
  renderer.draw(m, { mode: gl.LINES });
  renderer.free(m);
}

function frame(ts) {
  refresh();
  renderer.begin();
  renderer.draw(meshes.grid, { mode: gl.LINES });
  const time = S.playing ? ts / 1000 : 0;
  if (S.target === 'world') {
    renderer.draw(meshes.trackM);
    renderer.draw(meshes.userM);
    for (const p of project.allParts()) {
      const a = project.assets[p.asset];
      if (a) renderer.draw(meshes.assets[p.asset], { model: partMatrix(a, p.pos, time) });
    }
  } else {
    const a = project.assets[S.target];
    renderer.draw(meshes.assets[S.target]);
    const [px, py, pz] = a.pivot, s = 0.5;
    drawLines(boxLines([px - s, py - s, pz - s], [px + s, py + s, pz + s], [1, 0.2, 0.9]));
  }
  const c = cursorCells();
  if (c) drawLines(boxLines(c.min, c.max, [1, 1, 1]));
  requestAnimationFrame(frame);
}

// ---------- editing ----------
function cursorCells() {
  const hv = S.hover;
  if (!hv) return null;
  const base = S.tool === 'place' || S.tool === 'box' ? hv.prev : hv.hit || hv.prev;
  const b = S.brush, o = Math.floor(b / 2);
  const min = [base[0] - o, base[1], base[2] - o];
  return { min, max: [min[0] + b, min[1] + b, min[2] + b] };
}

function snapshot() {
  const m = editModel();
  history.push({ m, map: new Map(m.map) });
  if (history.length > 60) history.shift();
}
function undo() {
  const e = history.pop();
  if (!e) return;
  e.m.map = e.map;
  markAll(); updateHud();
}

function touched() { dirty.user = dirty.assets = dirty.comp = dirty.grid = true; updateHud(); }

function applyAt(hv, e) {
  const m = editModel();
  const tool = e.shiftKey && S.tool === 'place' ? 'erase' : S.tool;
  const world = S.target === 'world';
  if (tool === 'pick') { const v = hv.hit && (world ? composite : m).get(...hv.hit); if (v !== undefined) { S.color = v; renderPanel(); } return; }
  const c = cursorCells();
  if (!c) return;
  if (tool === 'box') {
    if (!S.anchor) { S.anchor = [...hv.prev]; S.msg = 'Box: click opposite corner'; updateHud(); return; }
    snapshot();
    const a = S.anchor, b = hv.prev;
    for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let z = Math.min(a[2], b[2]); z <= Math.max(a[2], b[2]); z++) m.set(x, y, z, S.color);
    S.anchor = null; S.msg = ''; touched();
    return;
  }
  snapshot();
  for (let x = c.min[0]; x < c.max[0]; x++) for (let y = c.min[1]; y < c.max[1]; y++) for (let z = c.min[2]; z < c.max[2]; z++) {
    if (tool === 'place') m.set(x, y, z, S.color);
    else if (tool === 'erase') {
      if (!m.delete(x, y, z) && world && project.trackLayer.has(x, y, z)) S.msg = 'Generated track voxels cannot be erased; use "Bake track" first.';
    } else if (tool === 'paint' && (world ? composite : m).has(x, y, z)) m.set(x, y, z, S.color);
  }
  touched();
}

const canvas = $('#gl');
let drag = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, moved: false, btn: e.button, shift: e.shiftKey }; });
canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect();
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) {
      const cam = renderer.cam;
      if (drag.btn === 2 || drag.btn === 1 || drag.shift) {
        const k = cam.dist * 0.0015;
        cam.target[0] += (-Math.cos(cam.yaw) * dx) * k * -1; cam.target[2] += (Math.sin(cam.yaw) * dx) * k * 1;
        cam.target[1] += dy * k;
      } else { cam.yaw -= dx * 0.008; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + dy * 0.008)); }
      drag.x = e.clientX; drag.y = e.clientY;
      return;
    }
  }
  const pm = S.target === 'world' ? composite : project.assets[S.target].model;
  S.hover = pickVoxel(pm, renderer.ray(e.clientX - rect.left, e.clientY - rect.top));
  updateHud();
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && !drag.moved && drag.btn === 0 && S.hover) applyAt(S.hover, e);
  drag = null;
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); renderer.cam.dist = Math.max(4, Math.min(1500, renderer.cam.dist * Math.pow(1.0015, e.deltaY))); }, { passive: false });
window.addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); return; }
  const tools = { 1: 'place', 2: 'erase', 3: 'paint', 4: 'pick', 5: 'box' };
  if (tools[e.key]) { S.tool = tools[e.key]; S.anchor = null; renderPanel(); }
});

function updateHud() {
  const r = R(), hv = S.hover;
  const pos = hv ? `cursor ${hv.prev.map((v) => (v / r).toFixed(1)).join(', ')} m  ` : '';
  const len = project.trackLength ? `track ${project.trackLength.toFixed(1)} m  ` : '';
  $('#hud').textContent = `${pos}${len}voxels ${composite ? composite.size : 0}  ${S.msg}`;
}

function fitCamera() {
  const b = (composite || project.compose()).bounds();
  if (!b) return;
  const c = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
  renderer.cam.target = c;
  renderer.cam.dist = Math.max(30, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 1.1);
}

// ---------- panels ----------
const TABS = [['build', 'Build'], ['track', 'Track'], ['texture', 'Texture'], ['animate', 'Animate'], ['export', 'Export']];
function renderTabs() {
  const t = $('#tabs'); t.replaceChildren();
  for (const [id, label] of TABS) t.append(h('button', { className: S.tab === id ? 'on' : '', onclick: () => { S.tab = id; if (id === 'texture') S.tool = 'paint'; renderTabs(); renderPanel(); } }, label));
}

function paletteView(editable) {
  const wrap = h('div', {});
  const row = h('div', { className: 'row' });
  project.palette.forEach((hex, i) => row.append(h('span', { className: 'sw' + (S.color === i ? ' on' : ''), style: `background:${hex}`, title: `#${i} ${hex}`, onclick: () => { S.color = i; renderPanel(); } })));
  wrap.append(row);
  if (editable) {
    wrap.append(h('div', { className: 'row' },
      h('span', {}, `Colour #${S.color}`),
      h('input', { type: 'color', value: project.palette[S.color], oninput: (e) => { project.palette[S.color] = e.target.value; markAll(); renderPaletteSw(); } }),
      btn('+ New colour', () => { if (project.palette.length >= 256) return; project.palette.push('#ffffff'); S.color = project.palette.length - 1; markAll(); renderPanel(); })));
    wrap.append(h('div', { className: 'muted' }, 'Changing a swatch recolours every voxel using it and the exported texture. Palette is exported as the add-on texture (max 256).'));
  }
  return wrap;
}
function renderPaletteSw() { document.querySelectorAll('.sw').forEach((el, i) => { if (project.palette[i]) el.style.background = project.palette[i]; }); }

function targetSelect() {
  return h('select', { onchange: (e) => { S.target = e.target.value; if (S.target !== 'world') S.asset = S.target; history.length = 0; dirty.grid = true; fitIfAsset(); renderPanel(); } },
    h('option', { value: 'world', selected: S.target === 'world' }, 'World'),
    ...Object.keys(project.assets).map((n) => h('option', { value: n, selected: S.target === n }, `Asset: ${n}`)));
}
function fitIfAsset() { if (S.target !== 'world') { const a = project.assets[S.target]; renderer.cam.target = [...a.pivot]; renderer.cam.dist = 40; } else fitCamera(); }

function panelBuild() {
  return [
    h('h3', {}, 'Editing'), h('div', { className: 'row' }, targetSelect(), btn('Undo', undo)),
    h('h3', {}, 'Tool (keys 1-5)'),
    h('div', { className: 'row' }, ...[['place', 'Place'], ['erase', 'Erase'], ['paint', 'Paint'], ['pick', 'Pick'], ['box', 'Box fill']].map(([id, l]) => btn(l, () => { S.tool = id; S.anchor = null; renderPanel(); }, S.tool === id))),
    h('label', {}, 'Brush size ', h('select', { onchange: (e) => { S.brush = +e.target.value; } }, ...[1, 2, 3, 4, 6, 8].map((n) => h('option', { value: n, selected: S.brush === n }, n)))),
    h('div', { className: 'muted' }, `1 block = ${R()} voxels. Click to use the tool, drag to orbit, right-drag / shift-drag to pan, wheel to zoom, shift+click erases.`),
    h('h3', {}, 'Colour'), paletteView(false),
    h('h3', {}, 'World'),
    h('div', { className: 'row' }, btn('Bake track into voxels', () => { project.bakeTrack(); markAll(); renderPanel(); }), btn('Clear hand-built', () => { snapshot(); project.user.clear(); markAll(); })),
    h('div', { className: 'muted' }, 'Hand-built voxels sit on top of the generated track and are exported with it, exactly as seen here.'),
  ];
}

function rangeEditor(title, list, withSide) {
  const box = h('div', {}, h('h3', {}, title));
  list.forEach((it, i) => box.append(h('div', { className: 'row' },
    withSide ? h('select', { onchange: (e) => { it.side = e.target.value; regenSoon(); } }, ...['left', 'right'].map((s) => h('option', { value: s, selected: it.side === s }, s))) : null,
    'from', num(it.from, (v) => { it.from = v; regenSoon(); }), 'to', num(it.to, (v) => { it.to = v; regenSoon(); }), 'm',
    btn('x', () => { list.splice(i, 1); regenSoon(); renderPanel(); }))));
  box.append(btn('+ Add', () => { list.push(withSide ? { side: 'left', from: 0, to: 10 } : { from: 0, to: 10 }); regenSoon(); renderPanel(); }));
  return box;
}

function panelTrack() {
  const t = project.track;
  const pts = h('table', {}, h('tr', {}, ...['x', 'y', 'z', 'bank°', ''].map((x) => h('td', { className: 'muted' }, x))));
  t.points.forEach((p, i) => pts.append(h('tr', {}, ...['x', 'y', 'z', 'bank'].map((k) => h('td', {}, num(p[k] || 0, (v) => { p[k] = v; regenSoon(); }, k === 'bank' ? 5 : 1))), h('td', {}, btn('x', () => { t.points.splice(i, 1); regenSoon(); renderPanel(); })))));
  return [
    h('h3', {}, 'Track manufacturer'),
    h('select', { onchange: (e) => { t.style = e.target.value; regenSoon(); renderPanel(); } }, ...Object.entries(STYLES).map(([k, v]) => h('option', { value: k, selected: t.style === k }, v.name))),
    h('div', { className: 'muted' }, STYLES[t.style].desc, ` Supports every ${STYLES[t.style].support.spacing} m.`),
    h('label', {}, h('input', { type: 'checkbox', checked: t.closed, onchange: (e) => { t.closed = e.target.checked; regenSoon(); } }), ' Closed circuit'),
    h('label', {}, h('input', { type: 'checkbox', checked: t.supports, onchange: (e) => { t.supports = e.target.checked; regenSoon(); } }), ' Supports'),
    h('label', {}, h('input', { type: 'checkbox', checked: t.fences, onchange: (e) => { t.fences = e.target.checked; regenSoon(); } }), ' Perimeter fences (low sections)'),
    h('h3', {}, 'Control points (metres, y = height above ground)'), pts,
    h('div', { className: 'row' },
      btn('+ Point', () => { const l = t.points[t.points.length - 1] || { x: 0, y: 3, z: 0 }; t.points.push({ x: l.x + 6, y: l.y, z: l.z + 6, bank: 0 }); regenSoon(); renderPanel(); }),
      btn('+ At cursor', () => { if (!S.hover) return; const p = S.hover.prev.map((v) => Math.round((v / R()) * 2) / 2); t.points.push({ x: p[0], y: Math.max(1, p[1] || 3), z: p[2], bank: 0 }); regenSoon(); renderPanel(); })),
    rangeEditor('Catwalks (distance along track)', t.catwalks, true),
    rangeEditor('Launch sections (LSM fins)', t.launches, false),
    rangeEditor('Drive tires (animated tire pairs)', t.driveTires, false),
    h('div', { className: 'muted' }, 'Drive tires are animated entities in the add-on and are skipped on steep sections.'),
  ];
}

function panelTexture() {
  return [
    h('h3', {}, 'Texture / palette'), paletteView(true),
    h('h3', {}, 'Paint'),
    h('div', { className: 'row' }, ...[['paint', 'Paint voxel'], ['box', 'Box fill'], ['pick', 'Pick']].map(([id, l]) => btn(l, () => { S.tool = id; renderPanel(); }, S.tool === id))),
    h('label', {}, 'Editing ', targetSelect()),
    h('div', { className: 'muted' }, 'Paint recolours existing voxels (including generated track — the override is stored in your hand-built layer).'),
  ];
}

function panelAnimate() {
  const names = Object.keys(project.assets);
  const a = project.assets[S.asset] || project.assets[names[0]];
  if (a && !project.assets[S.asset]) S.asset = names[0];
  const out = [
    h('h3', {}, 'Animated assets'),
    h('div', { className: 'row' },
      h('select', { onchange: (e) => { S.asset = e.target.value; renderPanel(); } }, ...names.map((n) => h('option', { value: n, selected: n === S.asset }, n))),
      btn('+ New asset', newAsset),
      btn('Model it', () => { S.target = S.asset; history.length = 0; dirty.grid = true; fitIfAsset(); S.tab = 'build'; renderTabs(); renderPanel(); }),
      S.target !== 'world' ? btn('Back to world', () => { S.target = 'world'; dirty.grid = true; fitCamera(); renderPanel(); }) : null),
  ];
  if (!a) return out;
  out.push(
    h('div', { className: 'row' }, 'Pivot (voxels)', ...[0, 1, 2].map((i) => num(a.pivot[i], (v) => { a.pivot[i] = v; }, 0.5))),
    h('div', { className: 'row' }, 'Length (s)', num(a.length, (v) => { a.length = Math.max(0.05, v); }, 0.25),
      h('label', {}, h('input', { type: 'checkbox', checked: a.loop, onchange: (e) => { a.loop = e.target.checked; } }), ' loop'),
      h('label', {}, h('input', { type: 'checkbox', checked: S.playing, onchange: (e) => { S.playing = e.target.checked; } }), ' preview')),
    h('h3', {}, 'Keyframes (rotation °, position px)'));
  const tb = h('table', {}, h('tr', {}, ...['t', 'rx', 'ry', 'rz', 'px', 'py', 'pz', ''].map((x) => h('td', { className: 'muted' }, x))));
  a.keys.forEach((k, i) => {
    k.pos = k.pos || [0, 0, 0];
    tb.append(h('tr', {}, h('td', {}, num(k.t, (v) => { k.t = v; }, 0.25)),
      ...[0, 1, 2].map((j) => h('td', {}, num(k.rot[j], (v) => { k.rot[j] = v; }, 15))),
      ...[0, 1, 2].map((j) => h('td', {}, num(k.pos[j], (v) => { k.pos[j] = v; }))),
      h('td', {}, btn('x', () => { a.keys.splice(i, 1); renderPanel(); }))));
  });
  out.push(tb, btn('+ Keyframe', () => { const l = a.keys[a.keys.length - 1]; a.keys.push({ t: l ? l.t + 0.5 : 0, rot: l ? [...l.rot] : [0, 0, 0], pos: l ? [...l.pos] : [0, 0, 0] }); renderPanel(); }));
  out.push(h('h3', {}, 'Placed instances'),
    btn('Place at cursor', () => { if (!S.hover) { S.msg = 'Hover the world first'; return; } project.parts.push({ asset: S.asset, pos: S.hover.prev.map((v) => (v + 0.5) / R()) }); dirty.comp = true; renderPanel(); }));
  project.parts.forEach((p, i) => out.push(h('div', { className: 'row' }, p.asset, ...[0, 1, 2].map((j) => num(+p.pos[j].toFixed(2), (v) => { p.pos[j] = v; }, 0.25)), btn('x', () => { project.parts.splice(i, 1); renderPanel(); }))));
  out.push(h('div', { className: 'muted' }, `${project.trackParts.length} track-generated parts (drive tires) also exported. Animations run as entity animations in-game.`));
  return out;
}

function newAsset() {
  const name = assetName(prompt('Asset name', 'spinner') || '');
  if (!name || project.assets[name]) return;
  const m = new VoxelModel(R());
  const n = R() / 2;
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) for (let z = 0; z < n; z++) m.set(x - n / 2, y - n / 2, z - n / 2, S.color);
  project.assets[name] = { model: m, pivot: [0, 0, 0], length: 2, loop: true, keys: [{ t: 0, rot: [0, 0, 0], pos: [0, 0, 0] }, { t: 2, rot: [0, 360, 0], pos: [0, 0, 0] }] };
  S.asset = name; dirty.assets = true; renderPanel();
}

function download(name, data, type = 'application/octet-stream') {
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}

function panelExport() {
  const rep = h('pre', {}, S.report || 'Nothing exported yet.');
  const run = async (kind) => {
    try {
      const packs = buildPacks(project, { slice: S.slice || 1 });
      S.report = JSON.stringify(packs.report, null, 1);
      if (kind === 'addon') download(`${packs.names.bp.replace('_BP', '')}.mcaddon`, await buildMcaddon(packs));
      else download(`${packs.names.bp.replace('_BP', '')}.mcworld`, await buildMcworld(packs));
    } catch (err) { S.report = String(err); }
    rep.textContent = S.report;
  };
  return [
    h('h3', {}, 'Project'),
    h('label', {}, 'Name ', h('input', { type: 'text', value: project.name, onchange: (e) => { project.name = e.target.value; } })),
    h('label', {}, 'Namespace ', h('input', { type: 'text', value: project.ns, onchange: (e) => { project.ns = e.target.value; } })),
    h('label', {}, 'Block slicing ', h('select', { onchange: (e) => { S.slice = +e.target.value; } }, h('option', { value: 1, selected: S.slice !== 2 }, '1 M blocks'), h('option', { value: 2, selected: S.slice === 2 }, '2 M pieces'))),
    h('h3', {}, 'Export to Minecraft Bedrock'),
    h('div', { className: 'row' }, btn('Download .mcaddon', () => run('addon')), btn('Download .mcworld', () => run('world'))),
    h('div', { className: 'muted' }, 'Add-on: import, enable both packs, then run /function ' + project.ns + '/place_layout where you want the layout. The .mcworld auto-places it on first join.'),
    rep,
    h('h3', {}, 'Project file'),
    h('div', { className: 'row' },
      btn('Save .json', () => download(`${project.name}.json`, JSON.stringify(project), 'application/json')),
      h('input', { type: 'file', accept: '.json', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; project = Project.fromJSON(JSON.parse(await f.text())); resetAll(); } })),
    h('div', { className: 'row' }, 'Load sample:', ...Object.entries(STYLES).map(([k, v]) => btn(v.name.split(' ')[0], () => { project = makeSampleProject(k); resetAll(); }))),
  ];
}

function renderPanel() {
  const p = $('#panel'); p.replaceChildren();
  const fn = { build: panelBuild, track: panelTrack, texture: panelTexture, animate: panelAnimate, export: panelExport }[S.tab];
  p.append(...fn());
  updateHud();
}

function resetAll() {
  S.target = 'world'; S.asset = Object.keys(project.assets)[0]; history.length = 0;
  markAll(); composite = project.compose(); fitCamera(); renderPanel();
}

renderTabs();
resetAll();
requestAnimationFrame(frame);
window.__kit = { S, get project() { return project; } };
