import { VoxelModel, DEFAULT_PALETTE, RESOLUTIONS } from './voxel.js';
import { defaultTrackSpec, generateTrack, builtinAssets } from './track.js';

// A project = the whole editable world: hand-built voxels + generated track + animated parts.
export class Project {
  constructor({ name = 'My Coaster', ns = 'cvx', res = 8 } = {}) {
    if (!RESOLUTIONS.includes(res)) throw new Error(`res must be one of ${RESOLUTIONS}`);
    this.name = name;
    this.ns = ns;
    this.res = res;
    this.palette = [...DEFAULT_PALETTE];
    this.user = new VoxelModel(res);
    this.track = defaultTrackSpec();
    this.trackLayer = new VoxelModel(res);
    this.trackParts = [];
    this.assets = builtinAssets(res);
    this.parts = []; // manually placed animated instances {asset, pos:[x,y,z] metres}
  }

  regenerate() {
    this.trackLayer = new VoxelModel(this.res);
    this.trackParts = [];
    if (this.track.points.length >= 2) {
      const r = generateTrack(this.trackLayer, this.track);
      this.trackParts = r.parts;
      this.trackLength = r.length;
    }
    return this;
  }

  // What the game sees: track layer with hand-built voxels on top.
  compose() {
    const m = new VoxelModel(this.res);
    m.merge(this.trackLayer).merge(this.user);
    return m;
  }

  allParts() { return [...this.trackParts, ...this.parts]; }

  bakeTrack() { this.user.merge(this.trackLayer); this.trackLayer = new VoxelModel(this.res); this.parts.push(...this.trackParts); this.trackParts = []; this.track.points = []; }

  toJSON() {
    const assets = {};
    for (const [k, a] of Object.entries(this.assets)) assets[k] = { ...a, model: a.model.toJSON() };
    return { version: 1, name: this.name, ns: this.ns, res: this.res, palette: this.palette, user: this.user.toJSON(), track: this.track, assets, parts: this.parts };
  }

  static fromJSON(j) {
    const p = new Project({ name: j.name, ns: j.ns, res: j.res });
    p.palette = j.palette;
    p.user = VoxelModel.fromJSON(j.user);
    p.track = { ...defaultTrackSpec(), ...j.track };
    p.assets = {};
    for (const [k, a] of Object.entries(j.assets || {})) p.assets[k] = { ...a, model: VoxelModel.fromJSON(a.model) };
    p.parts = j.parts || [];
    return p.regenerate();
  }
}

// Small demo layout: closed B&M circuit with launch, drive tires, catwalk, fences and supports.
export function makeSampleProject(style = 'bm') {
  const p = new Project({ name: `Sample Coaster ${style}`, ns: `cvx_${style}`, res: 8 });
  p.track = {
    ...defaultTrackSpec(),
    style,
    points: [
      { x: 0, y: 3, z: -8 }, { x: 0, y: 3, z: 4 }, { x: 0, y: 3, z: 18 },
      { x: 3, y: 10, z: 30 }, { x: 12, y: 13, z: 36, bank: 35 }, { x: 22, y: 10, z: 32, bank: 20 },
      { x: 26, y: 5, z: 20 }, { x: 22, y: 3, z: 6 }, { x: 14, y: 3, z: -4 }, { x: 6, y: 3, z: -10 },
    ],
    catwalks: [{ side: 'left', from: 0, to: 16 }],
    launches: [{ from: 2, to: 9 }],
    driveTires: [{ from: 11, to: 15 }],
  };
  return p.regenerate();
}
