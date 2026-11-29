/**
 * Adds a folder of ring and band CAD files to a store's design library, with the same checks as
 * the Designs page (lib/designs.ts): the same file twice, the same design re-saved, not a ring.
 * For large collections, such as a Google Drive folder synced by Drive for desktop:
 *
 *   pnpm --filter @jewelry/dashboard designs:import --store <slug> <folder>
 *   pnpm --filter @jewelry/dashboard designs:import --store <slug> --kind RING <folder>
 *
 * Every .3dm and STL file under <folder> is added, and every .zip is unpacked and its design files
 * added; the sub-folder is kept as the design's folder. Without
 * --kind, files under a top folder named "Rings" are taken as rings and under "Bands" as bands, and
 * anything else is left to the reader. Needs DATABASE_URL and the same CAD_STORAGE settings as the
 * dashboard. Running it again is safe: files already in the library are recognised and skipped.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { prisma, type CadKind } from '@jewelry/db';
import { cadStorage } from '../src/lib/cad-storage';
import { addFiles, ARCHIVE_FILE, DESIGN_FILE, type UploadOutcome } from '../src/lib/designs';

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : undefined;
}

const store = option('store');
const kindOption = option('kind')?.toUpperCase();
const root = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--')).pop();
if (!store || !root || (kindOption && !['RING', 'BAND', 'AUTO'].includes(kindOption))) {
  console.error('usage: designs:import --store <slug> [--kind RING|BAND|AUTO] <folder>');
  process.exit(1);
}

async function* files(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    // Synced folders often hold links: follow them.
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && (await stat(path)).isDirectory());
    if (isDir) yield* files(path);
    else if (DESIGN_FILE.test(entry.name) || ARCHIVE_FILE.test(entry.name)) yield path;
  }
}

function kindFor(folder: string): CadKind | null {
  if (kindOption) return kindOption === 'AUTO' ? null : (kindOption as CadKind);
  const top = folder.split('/')[0]?.toLowerCase();
  return top === 'rings' ? 'RING' : top === 'bands' ? 'BAND' : null;
}

const tenant = await prisma.tenant.findUnique({ where: { slug: store } });
if (!tenant) {
  console.error(`No store with the slug "${store}".`);
  process.exit(1);
}
const deps = { db: prisma, storage: cadStorage() };
const tally: Record<string, number> = {};
const count = (key: string) => (tally[key] = (tally[key] ?? 0) + 1);
const started = Date.now();
let n = 0;

for await (const path of files(root)) {
  n++;
  const folder = relative(root, path).split(sep).slice(0, -1).join('/');
  const fileName = path.split(sep).pop()!;
  let added: Awaited<ReturnType<typeof addFiles>>;
  try {
    added = await addFiles(deps, tenant.id, { bytes: new Uint8Array(await readFile(path)), fileName, folder, chosenKind: kindFor(folder) });
  } catch (err) {
    count('failed');
    console.log(`✗ ${folder}/${fileName}: ${err instanceof Error ? err.message : err}`);
    continue;
  }
  if (added.error) {
    count('failed');
    console.log(`✗ ${folder}/${fileName}: ${added.error}`);
    continue;
  }
  if (ARCHIVE_FILE.test(fileName)) console.log(`${n}. ${folder ? `${folder}/` : ''}${fileName}: ${added.results.length} design files inside`);
  for (const result of added.results) {
    const label = `${result.format === 'STL' ? `${result.name} (STL)` : result.name}`;
    console.log(`${ARCHIVE_FILE.test(fileName) ? '   ' : `${n}. ${folder ? `${folder}/` : ''}`}${ARCHIVE_FILE.test(fileName) ? label : fileName}: ${describe(result)}`);
    count(result.alreadyHad ? 'already there' : result.status);
  }
}

function describe(result: UploadOutcome): string {
  if (result.alreadyHad) return 'already in the library';
  switch (result.status) {
    case 'READY':
      return `added as a ${result.kind.toLowerCase()} (${result.reason})${result.joined ? `, with its STL "${result.joined}"` : ''}`;
    case 'CHECK_KIND':
      return `added, but reads as a ${result.kind.toLowerCase()}: needs a look`;
    case 'OTHER_FORMAT':
      return `kept with "${result.duplicateOf}" as its ${result.format === 'STL' ? 'STL' : '.3dm'}`;
    case 'DUPLICATE':
      return `skipped: the same design as "${result.duplicateOf}"`;
    default:
      return `skipped: ${result.reason}`;
  }
}

console.log(`\n${n} files in ${((Date.now() - started) / 1000).toFixed(0)} s:`, tally);
await prisma.$disconnect();
