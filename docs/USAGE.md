# Voxel Coaster Kit

Procedural 3D roller-coaster track + voxel modelling kit for **Minecraft Bedrock**. Build a world in the editor, export it as a behaviour pack + resource pack (`.mcaddon`) or a ready-to-play `.mcworld`. No dependencies (Node 18+ / any WebGL browser).

## Quick start

```bash
npm run build-sample   # writes dist/ (all 5 styles); add -- --2m for 2 M piece alignment
npm test
npm run serve          # editor at http://localhost:8080/editor/ (localhost only)
```

Ready-made files in [`../samples/`](../samples/):

- `Sample_bm.mcworld` – flat creative world, both packs applied, the sample layout auto-places on first join.
- `Sample_bm.mcaddon` – behaviour + resource pack. Enable both, then run `/function cvx_bm/place_layout` where you want the layout.

The sample is a small closed B&M circuit with a launch section, animated drive tires, a catwalk, fences and supports.

## Editor

| Tab | What it does |
| --- | --- |
| Build | Voxel place / erase / paint / pick / box-fill, brush size, undo (Ctrl+Z), bake generated track into editable voxels |
| Track | Manufacturer (**B&M, Intamin, Gerstlauer, GCI, RMC**) each with its own track section and support configuration; control points with banking; catwalks, launch (LSM) sections, drive tires, fences, supports |
| Texture | Editable palette (up to 256 colours) used as the exported texture; paint voxels |
| Animate | Model custom assets, set pivot, length, loop and rotation/position keyframes; place instances in the world (live preview) |
| Export | `.mcaddon`, `.mcworld`, project `.json` save/load, 1 M or 2 M slicing |

Support styles: B&M single tube column · Intamin A-frame with bracing · Gerstlauer twin columns + crossbeam + diagonals · GCI dense timber lattice bents with ledgers · RMC outsplayed timber bents with steel lattice.

## How export works

1. World = generated track layer + hand-built voxels (what you see in the editor).
2. `core/slice.js` cuts it on the 1 m block grid (`res` voxels per block, default 8). Every block becomes a deduplicated custom block with its own geometry and a tight collision box, so neighbouring blocks join seamlessly. 2 M mode aligns pieces to a 2 m grid.
3. Blocks are placed through `.mcstructure` tiles (≤32³) so large environments load in a few commands; empty cells leave existing terrain untouched.
4. Animated assets (drive tires, your own) become entities with geometry + animation files and are summoned by the layout function.

## Notes / limits

- Targets Bedrock 1.21+ custom-block/entity formats. Output is validated structurally by the tests (JSON, NBT, zip) but has **not been loaded in a live Minecraft client**, and the editor UI has not been run in a browser – expect to tweak formats for specific game versions.
- Animated parts are entities (blocks cannot animate in Bedrock). Rotation axis conventions of Bedrock entity models may differ from the editor preview for non-symmetric assets.
- "Intamin" is the spelling used for the manufacturer requested as "Intimate".
