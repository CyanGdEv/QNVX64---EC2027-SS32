import { hexToRgb } from './voxel.js';
import { sliceModel, mergeRuns } from './slice.js';
import { zip, encodePng, writeNbt, T, utf8 } from './bytes.js';

const MIN_ENGINE = [1, 21, 0];
const json = (o) => JSON.stringify(o);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'project';

// Deterministic v4-style UUID so re-exports keep the same pack identity.
function uuid(seed) {
  const h = [0x811c9dc5, 0x01000193, 0xdeadbeef, 0x12345678].map((x, k) => {
    let a = x >>> 0;
    for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ (seed.charCodeAt(i) + k), 0x01000193) >>> 0;
    return a.toString(16).padStart(8, '0');
  }).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function paletteTexture(palette) {
  if (palette.length > 256) throw new Error('Palette is limited to 256 colours');
  const px = new Uint8Array(16 * 16 * 4);
  palette.forEach((hex, i) => { const [r, g, b] = hexToRgb(hex); px.set([r, g, b, 255], i * 4); });
  return encodePng(16, 16, px);
}

const faceUv = (c) => {
  const f = { uv: [c % 16, Math.floor(c / 16)], uv_size: [1, 1] };
  return { north: f, south: f, east: f, west: f, up: f, down: f };
};

function geoCubes(voxels, s, shift) {
  return mergeRuns(voxels).map((r) => ({
    origin: [shift[0] + r.x * s, shift[1] + r.y * s, shift[2] + r.z * s],
    size: [r.w * s, s, s],
    uv: faceUv(r.c),
  }));
}

export function assetName(n) { return slug(n); }

/**
 * Builds the behaviour pack + resource pack file sets for a project.
 * Returns { bp, rp, ids, report } where bp/rp map relative paths to bytes/strings.
 */
export function buildPacks(project, { slice = 1, tile = 32 } = {}) {
  const ns = slug(project.ns);
  const res = project.res;
  const s = 16 / res;
  const model = project.compose();
  const sliced = sliceModel(model, { size: slice });
  const bpName = `${slug(project.name)}_BP`, rpName = `${slug(project.name)}_RP`;
  const ids = { bp: uuid(`${ns}-bp`), bpModule: uuid(`${ns}-bp-mod`), rp: uuid(`${ns}-rp`), rpModule: uuid(`${ns}-rp-mod`) };
  const bp = {}, rp = {};
  const blockId = (c) => `${ns}:c${c}`;

  // --- resource pack ---
  const tex = paletteTexture(project.palette);
  rp['textures/blocks/cvx_palette.png'] = tex;
  rp['textures/entity/cvx_palette.png'] = tex;
  rp['textures/terrain_texture.json'] = json({ resource_pack_name: ns, texture_name: 'atlas.terrain', texture_data: { cvx_palette: { textures: 'textures/blocks/cvx_palette' } } });
  const blocksJson = { format_version: [1, 1, 0] };
  const geos = [];
  for (const cell of sliced.cells) {
    const id = blockId(cell.id);
    blocksJson[id] = { sound: 'metal' };
    geos.push({
      description: { identifier: `geometry.${ns}_c${cell.id}`, texture_width: 16, texture_height: 16 },
      bones: [{ name: 'cell', pivot: [0, 0, 0], cubes: geoCubes(cell.voxels, s, [-8, 0, -8]) }],
    });
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const v of cell.voxels) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], v[i]); hi[i] = Math.max(hi[i], v[i] + 1); }
    const box = { origin: [-8 + lo[0] * s, lo[1] * s, -8 + lo[2] * s], size: [(hi[0] - lo[0]) * s, (hi[1] - lo[1]) * s, (hi[2] - lo[2]) * s] };
    bp[`blocks/c${cell.id}.json`] = json({
      format_version: '1.21.0',
      'minecraft:block': {
        description: { identifier: id, menu_category: { category: 'none' } },
        components: {
          'minecraft:geometry': `geometry.${ns}_c${cell.id}`,
          'minecraft:material_instances': { '*': { texture: 'cvx_palette', render_method: 'alpha_test' } },
          'minecraft:collision_box': box,
          'minecraft:selection_box': box,
          'minecraft:light_dampening': 0,
          'minecraft:destructible_by_mining': { seconds_to_destroy: 1 },
        },
      },
    });
  }
  rp['blocks.json'] = json(blocksJson);
  rp['models/blocks/cvx_cells.geo.json'] = json({ format_version: '1.12.0', 'minecraft:geometry': geos });

  // --- animated parts as entities ---
  const lang = [];
  const used = new Set(project.allParts().map((p) => p.asset));
  for (const [name, a] of Object.entries(project.assets)) {
    if (!used.has(name)) continue;
    const an = assetName(name);
    const vox = [...a.model];
    const pv = a.pivot;
    const bnd = a.model.bounds() || { min: [0, 0, 0], max: [0, 0, 0] };
    const extent = Math.max(...bnd.max.map((v, i) => Math.abs(v - pv[i])), ...bnd.min.map((v, i) => Math.abs(v - pv[i]))) * s * 2 / 16 + 1;
    rp[`models/entity/${an}.geo.json`] = json({
      format_version: '1.12.0',
      'minecraft:geometry': [{
        description: { identifier: `geometry.${ns}_${an}`, texture_width: 16, texture_height: 16, visible_bounds_width: Math.ceil(extent * 2), visible_bounds_height: Math.ceil(extent * 2), visible_bounds_offset: [0, 0, 0] },
        bones: [{ name: 'main', pivot: [0, 0, 0], cubes: geoCubes(vox, s, [-pv[0] * s, -pv[1] * s, -pv[2] * s]) }],
      }],
    });
    const keys = [...a.keys].sort((x, y) => x.t - y.t);
    const rot = {}, pos = {};
    for (const k of keys) { rot[String(k.t)] = k.rot; pos[String(k.t)] = k.pos || [0, 0, 0]; }
    rp[`animations/${an}.animation.json`] = json({
      format_version: '1.8.0',
      animations: { [`animation.${ns}.${an}`]: { loop: !!a.loop, animation_length: a.length, bones: { main: { rotation: rot, position: pos } } } },
    });
    rp[`entity/${an}.entity.json`] = json({
      format_version: '1.10.0',
      'minecraft:client_entity': {
        description: {
          identifier: `${ns}:${an}`, materials: { default: 'entity_alphatest' }, textures: { default: 'textures/entity/cvx_palette' },
          geometry: { default: `geometry.${ns}_${an}` }, animations: { anim: `animation.${ns}.${an}` }, scripts: { animate: ['anim'] },
          render_controllers: ['controller.render.default'],
        },
      },
    });
    bp[`entities/${an}.json`] = json({
      format_version: '1.20.80',
      'minecraft:entity': {
        description: { identifier: `${ns}:${an}`, is_spawnable: false, is_summonable: true, is_experimental: false },
        components: {
          'minecraft:type_family': { family: [ns, 'part'] },
          'minecraft:collision_box': { width: 0.1, height: 0.1 },
          'minecraft:physics': { has_gravity: false, has_collision: false },
          'minecraft:pushable': { is_pushable: false, is_pushable_by_piston: false },
          'minecraft:health': { value: 1, max: 1 },
          'minecraft:damage_sensor': { triggers: { cause: 'all', deals_damage: 'no' } },
          'minecraft:persistent': {},
        },
      },
    });
    lang.push(`entity.${ns}:${an}.name=${name}`);
  }
  rp['texts/en_US.lang'] = lang.join('\n') + '\n';
  rp['texts/languages.json'] = json(['en_US']);

  // --- structures: 1 m cells tiled into <=tile^3 .mcstructure files ---
  const [dx, dy, dz] = sliced.dims;
  const tiles = new Map();
  for (const p of sliced.placements) {
    const k = [p.x, p.y, p.z].map((v) => Math.floor(v / tile)).join(',');
    (tiles.get(k) || tiles.set(k, []).get(k)).push(p);
  }
  const place = [];
  for (const [k, list] of tiles) {
    const [tx, ty, tz] = k.split(',').map(Number);
    const sz = [Math.min(tile, dx - tx * tile), Math.min(tile, dy - ty * tile), Math.min(tile, dz - tz * tile)];
    const palette = [], pIdx = new Map();
    const indices = new Array(sz[0] * sz[1] * sz[2]).fill(-1);
    for (const p of list) {
      let i = pIdx.get(p.cell);
      if (i === undefined) { i = palette.length; pIdx.set(p.cell, i); palette.push(T.comp({ name: T.str(blockId(p.cell)), states: T.comp({}), version: T.int(18153475) })); }
      indices[((p.x - tx * tile) * sz[1] + (p.y - ty * tile)) * sz[2] + (p.z - tz * tile)] = i;
    }
    const nbt = T.comp({
      format_version: T.int(1),
      size: T.list(3, sz.map(T.int)),
      structure: T.comp({
        block_indices: T.list(9, [T.list(3, indices.map(T.int)), T.list(3, indices.map(() => T.int(-1)))]),
        entities: T.list(10, []),
        palette: T.comp({ default: T.comp({ block_palette: T.list(10, palette), block_position_data: T.comp({}) }) }),
      }),
      structure_world_origin: T.list(3, [T.int(0), T.int(0), T.int(0)]),
    });
    const sname = `layout_${tx}_${ty}_${tz}`;
    bp[`structures/${ns}/${sname}.mcstructure`] = writeNbt(nbt);
    place.push(`structure load ${ns}:${sname} ~${tx * tile} ~${ty * tile} ~${tz * tile}`);
  }
  const f = (n) => Number(n.toFixed(3));
  for (const p of project.allParts()) {
    place.push(`summon ${ns}:${assetName(p.asset)} ~${f(p.pos[0] - sliced.origin[0])} ~${f(p.pos[1] - sliced.origin[1])} ~${f(p.pos[2] - sliced.origin[2])}`);
  }
  bp[`functions/${ns}/place_inner.mcfunction`] = place.join('\n') + '\n';
  bp[`functions/${ns}/place_layout.mcfunction`] = `# Run: /function ${ns}/place_layout  (builds the layout with its minimum corner at your block position)\nexecute align xyz run function ${ns}/place_inner\n`;
  bp[`functions/${ns}/remove_parts.mcfunction`] = [...used].map((n) => `kill @e[type=${ns}:${assetName(n)}]`).join('\n') + '\n';

  bp['manifest.json'] = json({
    format_version: 2,
    header: { name: `${project.name} (Behavior)`, description: 'Voxel coaster layout blocks, structures and parts', uuid: ids.bp, version: [1, 0, 0], min_engine_version: MIN_ENGINE },
    modules: [{ type: 'data', uuid: ids.bpModule, version: [1, 0, 0] }],
    dependencies: [{ uuid: ids.rp, version: [1, 0, 0] }],
  });
  rp['manifest.json'] = json({
    format_version: 2,
    header: { name: `${project.name} (Resources)`, description: 'Voxel coaster textures and models', uuid: ids.rp, version: [1, 0, 0], min_engine_version: MIN_ENGINE },
    modules: [{ type: 'resources', uuid: ids.rpModule, version: [1, 0, 0] }],
  });

  const report = {
    voxels: model.size, uniqueBlocks: sliced.cells.length, placedBlocks: sliced.placements.length, pieces: sliced.pieces,
    slice: `${slice}M`, dimensions: sliced.dims, parts: project.allParts().length, structures: tiles.size, ns,
  };
  return { bp, rp, ids, names: { bp: bpName, rp: rpName }, report, ns, origin: sliced.origin };
}

const prefix = (dir, files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [`${dir}/${k}`, v]));

export async function buildMcaddon(packs) {
  return zip({ ...prefix(packs.names.bp, packs.bp), ...prefix(packs.names.rp, packs.rp) });
}

// Ready-to-open flat world (creative, cheats on) with both packs applied and the layout auto-placed on first join.
export async function buildMcworld(packs, { baseY = -60, x = 6, z = 6 } = {}) {
  const ns = packs.ns;
  const bp = { ...packs.bp };
  bp[`functions/${ns}/autoplace_run.mcfunction`] = `tag @s add ${ns}_seen\nexecute positioned ${x} ${baseY} ${z} run function ${ns}/place_inner\n`;
  bp[`functions/${ns}/autoplace.mcfunction`] = `execute as @a[tag=!${ns}_seen] run function ${ns}/autoplace_run\n`;
  bp['functions/tick.json'] = json({ values: [`${ns}/autoplace`] });
  const flat = JSON.stringify({
    biome_id: 1,
    block_layers: [{ block_name: 'minecraft:bedrock', count: 1 }, { block_name: 'minecraft:dirt', count: 2 }, { block_name: 'minecraft:grass_block', count: 1 }],
    encoding_version: 6, structure_options: null, world_version: 'version.post_1_18',
  });
  const level = T.comp({
    LevelName: T.str('Voxel Coaster Sample'), Generator: T.int(2), FlatWorldLayers: T.str(flat),
    GameType: T.int(1), Difficulty: T.int(0), commandsEnabled: T.byte(1), cheatsEnabled: T.byte(1),
    StorageVersion: T.int(10), NetworkVersion: T.int(0), lastOpenedWithVersion: T.list(3, [1, 21, 0, 0, 0].map(T.int)),
    SpawnX: T.int(0), SpawnY: T.int(baseY + 1), SpawnZ: T.int(0), RandomSeed: T.long(1),
    spawnMobs: T.byte(0), doDaylightCycle: T.byte(0), Time: T.long(1000), hasBeenLoadedInCreative: T.byte(1),
    ForceGameType: T.byte(0), eduOffer: T.int(0), NetherScale: T.int(8), showcoordinates: T.byte(1),
  });
  const body = writeNbt(level);
  const head = new DataView(new ArrayBuffer(8));
  head.setInt32(0, 10, true); head.setInt32(4, body.length, true);
  const levelDat = new Uint8Array(8 + body.length);
  levelDat.set(new Uint8Array(head.buffer)); levelDat.set(body, 8);
  return zip({
    'levelname.txt': 'Voxel Coaster Sample',
    'level.dat': levelDat,
    'world_behavior_packs.json': json([{ pack_id: packs.ids.bp, version: [1, 0, 0] }]),
    'world_resource_packs.json': json([{ pack_id: packs.ids.rp, version: [1, 0, 0] }]),
    ...prefix(`behavior_packs/${packs.names.bp}`, bp),
    ...prefix(`resource_packs/${packs.names.rp}`, packs.rp),
  });
}

export { utf8 };
