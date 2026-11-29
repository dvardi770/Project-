/**
 * Reads ring CAD files (Rhino / MatrixGold .3dm), splits each ring into its head and shank, and
 * writes compact mesh data for the 3D viewer.
 *
 *   node src/convert.mjs <config.json> <out-dir>
 *
 * config.json lists the rings:
 *   [{ "file": "rings/oval.3dm", "label": "3 oval ring", "head": "Three-stone oval", "shank": "Plain band" }]
 *
 * Output (in <out-dir>): rings.json (parts, stones, placements), rings.b64.txt (vertex data,
 * base64 because the artifact host serves no binary types), index.html (the 3D viewer) and
 * gallery.html (the render studio page, which shows what renderMedia.mjs makes).
 *
 * Two things are worked out here once, so the viewer does not have to (see convertCore.mjs):
 * - Ambient occlusion for every metal vertex: how much of the surroundings nearby metal and
 *   stones hide from it. Crevices under a halo or between prongs come out darker, as in a photo.
 * - Each stone cut's flat facets (the planes of its convex hull). The viewer traces light
 *   against these planes, which is exact for convex cuts and cheaper than searching triangles.
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertRings } from './convertCore.mjs';

const [configPath, outDir] = process.argv.slice(2);
if (!configPath || !outDir) {
  console.error('usage: node src/convert.mjs <config.json> <out-dir>');
  process.exit(1);
}
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const entries = config.map((entry) => ({ ...entry, bytes: new Uint8Array(readFileSync(resolve(dirname(configPath), entry.file))) }));
const { json, b64, bytes } = await convertRings(entries, { log: console.log });

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/rings.json`, JSON.stringify(json));
writeFileSync(`${outDir}/rings.b64.txt`, b64);
for (const page of ['index.html', 'gallery.html']) copyFileSync(fileURLToPath(new URL(`../viewer/${page}`, import.meta.url)), `${outDir}/${page}`);
console.log(`wrote ${outDir} (${(bytes / 1e6).toFixed(2)} MB of mesh data)`);
