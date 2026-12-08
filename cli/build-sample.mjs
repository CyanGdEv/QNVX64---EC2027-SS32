// Builds the sample add-on (.mcaddon), sample world (.mcworld) and unpacked packs into ./dist
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeSampleProject } from '../core/project.js';
import { STYLES } from '../core/track.js';
import { buildPacks, buildMcaddon, buildMcworld } from '../core/export.js';

const out = new URL('../dist/', import.meta.url).pathname;
rmSync(out, { recursive: true, force: true });
const write = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); };
const slice = process.argv.includes('--2m') ? 2 : 1;

for (const style of Object.keys(STYLES)) {
  const packs = buildPacks(makeSampleProject(style), { slice });
  write(join(out, `Sample_${style}.mcaddon`), await buildMcaddon(packs));
  if (style === 'bm') {
    write(join(out, 'Sample_bm.mcworld'), await buildMcworld(packs));
    for (const [k, dir] of [['bp', packs.names.bp], ['rp', packs.names.rp]]) {
      for (const [f, d] of Object.entries(packs[k])) write(join(out, 'unpacked', dir, f), d);
    }
  }
  console.log(style.padEnd(11), JSON.stringify(packs.report));
}
