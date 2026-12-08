/**
 * The design library: ring and band CAD files (Rhino .3dm and STL, loose or in .zip archives) a
 * store uploads from the Designs page. Each file is checked before it is kept:
 *
 * 1. The same file again (the same bytes, whatever its name): recognised by its SHA-256, before
 *    it is even sent (the page asks with the hashes first), and nothing new is saved.
 * 2. Not a .3dm or STL file that can be read: recorded, not kept.
 * 3. Not a ring or a band (wrong size, no finger hole): recorded, not kept.
 * 4. The same design as a file already kept, in the same format (re-saved, renamed or copied to
 *    another folder, so the bytes differ): recorded as a duplicate of that file, not kept.
 * 5. The same design in the other format (the STL of a kept .3dm, or the other way round): kept
 *    with that design as OTHER_FORMAT. A .3dm is the design's main file, since it knows its stones.
 * 6. Uploaded as rings but reads as a band, or the other way round: kept, marked for a look.
 *
 * A .zip archive is unpacked and each .3dm and STL inside goes through the same checks, in a
 * folder named after the archive.
 */
import { createHash } from 'node:crypto';
import { Prisma, type CadFile, type CadFileStatus, type CadFormat, type CadKind, type PrismaClient } from '@jewelry/db';
import { readDesignFile, sameDesign, type CadFacts, type CadReading } from './cad';
import { storageKey, type CadStorage } from './cad-storage';
import { filesOnOrder } from './eternity';
import { unzip, ZipError } from './zip';

/** Larger files are refused (the largest MatrixGold rings are a few tens of MB). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export interface DesignDeps {
  db: PrismaClient;
  storage: CadStorage;
  read?: (bytes: Uint8Array, fileName: string) => Promise<CadReading>;
}

export interface UploadInput {
  bytes: Uint8Array;
  fileName: string;
  folder?: string | null;
  /** What the store says it is; null lets the reader decide. */
  chosenKind?: CadKind | null;
}

export type UploadOutcome = {
  id: string;
  name: string;
  status: CadFileStatus;
  kind: CadKind;
  reason: string;
  format: CadFormat;
  /** The same file was already in the library: nothing was saved. */
  alreadyHad?: boolean;
  /** DUPLICATE: the kept file it copies. OTHER_FORMAT: the design it was kept with. */
  duplicateOf?: string;
  /** A .3dm that became the main file of a design kept so far only as this STL. */
  joined?: string;
};

/** Files the library takes, and archives of them. */
export const DESIGN_FILE = /\.(3dm|stl)$/i;
export const ARCHIVE_FILE = /\.zip$/i;
export const formatOf = (fileName: string): CadFormat => (/\.stl$/i.test(fileName) ? 'STL' : 'RHINO');

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/**
 * "Rings/Solitaires/Oval 2ct.3dm" → name "Oval 2ct". Designers often name a design's two files
 * "Oval Ring 3DM.3dm" and "Oval Ring STL.stl": the format word at the end is dropped too, so both
 * carry the design's name.
 */
export function designName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const name = base.replace(/\.(3dm|stl)$/i, '').trim();
  return (name.replace(/[\s_-]+(3dm|stl)$/i, '').trim() || name).slice(0, 200) || 'Untitled';
}

/** A folder path as shown on the page: forward slashes, no leading or trailing slash. */
export function cleanFolder(folder: string | null | undefined): string | null {
  const parts = (folder ?? '').split(/[\\/]+/).map((p) => p.trim()).filter((p) => p && p !== '.' && p !== '..');
  return parts.length ? parts.join('/').slice(0, 500) : null;
}

const outcome = (f: Pick<CadFile, 'id' | 'name' | 'status' | 'kind' | 'kindReason' | 'format'>, extra: Partial<UploadOutcome> = {}): UploadOutcome => ({
  id: f.id,
  name: f.name,
  status: f.status,
  kind: f.kind,
  reason: f.kindReason,
  format: f.format,
  ...extra,
});

/** Which of these hashes the store already has, with what became of each. */
export async function knownFiles(db: PrismaClient, tenantId: string, hashes: string[]) {
  const wanted = [...new Set(hashes.filter((h) => /^[0-9a-f]{64}$/.test(h)))].slice(0, 1000);
  if (!wanted.length) return {};
  const rows = await db.cadFile.findMany({
    where: { tenantId, sha256: { in: wanted } },
    select: { sha256: true, id: true, name: true, status: true, kind: true, kindReason: true, format: true },
  });
  return Object.fromEntries(rows.map((r) => [r.sha256, outcome(r, { alreadyHad: true })]));
}

/** Checks one file and keeps it when it is a new ring or band. */
export async function addDesign(deps: DesignDeps, tenantId: string, input: UploadInput): Promise<UploadOutcome> {
  const { db, storage } = deps;
  if (input.bytes.byteLength > MAX_FILE_BYTES) throw new Error('This file is larger than 200 MB.');
  const hash = sha256(input.bytes);
  const existing = await db.cadFile.findUnique({ where: { tenantId_sha256: { tenantId, sha256: hash } } });
  if (existing) return outcome(existing, { alreadyHad: true });

  const name = designName(input.fileName);
  const folder = cleanFolder(input.folder);
  const chosenKind = input.chosenKind ?? null;
  const format = formatOf(input.fileName);
  const base = { tenantId, name, folder, chosenKind, format, sha256: hash, sizeBytes: input.bytes.byteLength };

  let reading: CadReading | null = null;
  let unreadable = '';
  try {
    reading = await (deps.read ?? readDesignFile)(input.bytes, input.fileName);
  } catch (err) {
    const fallback = format === 'STL' ? 'This is not an STL file that can be read.' : 'This is not a Rhino file that can be read.';
    unreadable = err instanceof Error && err.message.length < 200 ? err.message : fallback;
  }

  const facts = reading?.facts ?? null;
  const indexed = facts && {
    facts: facts as unknown as Prisma.InputJsonValue,
    stoneCount: facts.stones,
    sizeMaxMm: new Prisma.Decimal(facts.sizeMm[2].toFixed(2)),
    volumeMm3: facts.metalVolumeMm3 === null ? null : new Prisma.Decimal(facts.metalVolumeMm3.toFixed(1)),
  };

  // Reading the file (the slow part) runs side by side with other uploads; deciding what it is
  // next to the library and saving it run one at a time per store, so two copies of a design
  // uploaded at the same moment cannot both be kept.
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cad-library:${tenantId}`}))`;
      const again = await tx.cadFile.findUnique({ where: { tenantId_sha256: { tenantId, sha256: hash } } });
      if (again) return outcome(again, { alreadyHad: true });
      const create = async (data: Omit<Prisma.CadFileUncheckedCreateInput, keyof typeof base>, extra: Partial<UploadOutcome> = {}) =>
        outcome(await tx.cadFile.create({ data: { ...base, ...data } }), extra);

      if (!reading || !facts || !indexed) return create({ kind: 'OTHER', kindReason: unreadable, status: 'UNREADABLE' });
      if (reading.kind === 'OTHER') return create({ kind: 'OTHER', kindReason: reading.reason, status: 'NOT_A_RING', ...indexed });

      const match = await findSameDesign(tx, tenantId, facts, format);
      if (match?.sameFormat) {
        return create(
          { kind: reading.kind, kindReason: reading.reason, status: 'DUPLICATE', duplicateOfId: match.file.id, ...indexed },
          { duplicateOf: match.file.name },
        );
      }

      const key = storageKey(tenantId, hash, format);
      await storage.put(key, input.bytes);
      const kept = { kind: reading.kind, kindReason: reading.reason, storageKey: key, ...indexed };
      const status: CadFileStatus = chosenKind && chosenKind !== reading.kind ? 'CHECK_KIND' : 'READY';
      if (!match) return create({ ...kept, status });

      // The same design in the other format. A .3dm becomes the design's main file (it knows the
      // stones); an STL is kept with the design it belongs to.
      if (format === 'RHINO' && match.file.format === 'STL') {
        const made = await create({ ...kept, status });
        await tx.cadFile.updateMany({ where: { tenantId, duplicateOfId: match.file.id, status: 'OTHER_FORMAT' }, data: { duplicateOfId: made.id } });
        await tx.cadFile.update({ where: { id: match.file.id }, data: { status: 'OTHER_FORMAT', duplicateOfId: made.id } });
        return { ...made, joined: match.file.name };
      }
      return create({ ...kept, status: 'OTHER_FORMAT', duplicateOfId: match.file.id }, { duplicateOf: match.file.name });
    },
    // Saving a large file to the bucket happens inside: allow for it.
    { timeout: 120_000, maxWait: 120_000 },
  );
}

export interface FilesInput extends UploadInput {
  /** Called for each design file inside an archive, before it is checked. */
  onEntry?: (path: string) => void;
}

/**
 * Checks a design file, or each design file in a .zip archive (which goes into a folder named
 * after it). `ignored` counts files in an archive that are not .3dm or STL.
 */
export async function addFiles(deps: DesignDeps, tenantId: string, input: FilesInput): Promise<{ results: UploadOutcome[]; ignored: number; error?: string }> {
  if (!ARCHIVE_FILE.test(input.fileName)) return { results: [await addDesign(deps, tenantId, input)], ignored: 0 };
  let unpacked;
  try {
    unpacked = unzip(input.bytes, (path) => DESIGN_FILE.test(path));
  } catch (err) {
    if (err instanceof ZipError) return { results: [], ignored: 0, error: err.message };
    throw err;
  }
  const archive = (input.fileName.split(/[\\/]/).pop() ?? input.fileName).replace(ARCHIVE_FILE, '').trim() || 'Archive';
  // Archives usually hold one folder named like the archive itself: that level is not repeated.
  const top = unpacked.entries[0]?.path.split('/')[0] ?? '';
  const wrapped = !!top && top.toLowerCase() === archive.toLowerCase() && unpacked.entries.every((e) => e.path.startsWith(`${top}/`));
  const results: UploadOutcome[] = [];
  for (const entry of unpacked.entries) {
    input.onEntry?.(entry.path);
    const inner = (wrapped ? entry.path.slice(top.length + 1) : entry.path).split('/');
    const fileName = inner.pop()!;
    results.push(
      await addDesign(deps, tenantId, {
        bytes: entry.bytes,
        fileName,
        folder: [input.folder ?? '', archive, ...inner].join('/'),
        chosenKind: input.chosenKind,
      }),
    );
  }
  return { results, ignored: unpacked.skipped };
}

/**
 * A kept file with the same design, if there is one: first one in the same format (a duplicate),
 * else a design's main file in the other format.
 */
async function findSameDesign(db: Prisma.TransactionClient, tenantId: string, facts: CadFacts, format: CadFormat) {
  const size = facts.sizeMm[2];
  const volume = facts.metalVolumeMm3;
  // By size, or by the amount of metal (which does not change when a file is saved tilted).
  const near: Prisma.CadFileWhereInput[] = [
    { sizeMaxMm: { gte: new Prisma.Decimal((size - 0.3).toFixed(2)), lte: new Prisma.Decimal((size + 0.3).toFixed(2)) } },
  ];
  if (volume) near.push({ volumeMm3: { gte: new Prisma.Decimal((volume * 0.985).toFixed(1)), lte: new Prisma.Decimal((volume * 1.015).toFixed(1)) } });
  const candidates = await db.cadFile.findMany({
    where: {
      tenantId,
      status: { in: ['READY', 'CHECK_KIND', 'OTHER_FORMAT'] },
      OR: near,
    },
    select: { id: true, name: true, facts: true, format: true, status: true },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });
  const same = (c: (typeof candidates)[number]) => !!c.facts && sameDesign(c.facts as unknown as CadFacts, facts);
  const twin = candidates.find((c) => c.format === format && same(c));
  if (twin) return { file: twin, sameFormat: true };
  const other = candidates.find((c) => c.format !== format && c.status !== 'OTHER_FORMAT' && same(c));
  return other ? { file: other, sameFormat: false } : null;
}

export const STATUS_LABEL: Record<CadFileStatus, string> = {
  READY: 'In the library',
  CHECK_KIND: 'Check: ring or band?',
  DUPLICATE: 'Same design as another file',
  NOT_A_RING: 'Not a ring or band',
  UNREADABLE: 'Could not be read',
  OTHER_FORMAT: 'Another format of a design',
};

export const FORMAT_LABEL: Record<CadFormat, string> = { RHINO: '.3dm', STL: 'STL' };

export const KIND_LABEL: Record<CadKind, string> = { RING: 'Ring', BAND: 'Band', OTHER: 'Other' };

export interface LibrarySummary {
  rings: number;
  bands: number;
  check: number;
  skipped: number;
  /** STL or .3dm files kept with a design in the other format. */
  otherFormats: number;
  bytes: number;
}

export async function librarySummary(db: PrismaClient, tenantId: string): Promise<LibrarySummary> {
  const groups = await db.cadFile.groupBy({
    by: ['status', 'kind'],
    where: { tenantId },
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });
  const s: LibrarySummary = { rings: 0, bands: 0, check: 0, skipped: 0, otherFormats: 0, bytes: 0 };
  for (const g of groups) {
    const n = g._count._all;
    if (g.status === 'READY') {
      if (g.kind === 'RING') s.rings += n;
      else s.bands += n;
    } else if (g.status === 'CHECK_KIND') s.check += n;
    else if (g.status === 'OTHER_FORMAT') s.otherFormats += n;
    else s.skipped += n;
    if (g.status === 'READY' || g.status === 'CHECK_KIND' || g.status === 'OTHER_FORMAT') s.bytes += g._sum.sizeBytes ?? 0;
  }
  return s;
}

export type LibraryView = 'rings' | 'bands' | 'check' | 'skipped';

export async function listDesigns(db: PrismaClient, tenantId: string, view: LibraryView, take = 300) {
  const where: Prisma.CadFileWhereInput =
    view === 'rings'
      ? { status: 'READY', kind: 'RING' }
      : view === 'bands'
        ? { status: 'READY', kind: 'BAND' }
        : view === 'check'
          ? { status: 'CHECK_KIND' }
          : { status: { in: ['DUPLICATE', 'NOT_A_RING', 'UNREADABLE'] } };
  return db.cadFile.findMany({
    where: { tenantId, ...where },
    orderBy: [{ createdAt: 'desc' }, { name: 'asc' }],
    take,
    include: {
      duplicateOf: { select: { name: true, folder: true } },
      // The design's files in the other format.
      duplicates: { where: { status: 'OTHER_FORMAT' }, select: { id: true, name: true, format: true }, orderBy: { createdAt: 'asc' } },
    },
  });
}

/** Settles a "ring or band?" file as the kind the store says. */
export async function settleKind(db: PrismaClient, tenantId: string, id: string, kind: 'RING' | 'BAND'): Promise<boolean> {
  const { count } = await db.cadFile.updateMany({
    where: { id, tenantId, status: 'CHECK_KIND' },
    data: { kind, chosenKind: kind, status: 'READY', kindReason: 'set by hand' },
  });
  return count === 1;
}

/**
 * Takes a file out of the library (and out of storage), with the design's files in other formats.
 * A band that an eternity band on order is made from stays (false): the Workshop makes the order's
 * model from its eternity style (lib/eternity.ts).
 */
export async function removeDesign(deps: Pick<DesignDeps, 'db' | 'storage'>, tenantId: string, id: string): Promise<boolean> {
  const row = await deps.db.cadFile.findFirst({ where: { id, tenantId } });
  if (!row) return false;
  if ((await filesOnOrder(deps.db, tenantId, [row.id])).size) return false;
  const companions = await deps.db.cadFile.findMany({ where: { tenantId, duplicateOfId: row.id, status: 'OTHER_FORMAT' } });
  await deps.db.cadFile.deleteMany({ where: { id: { in: [row.id, ...companions.map((c) => c.id)] } } });
  for (const r of [row, ...companions]) if (r.storageKey) await deps.storage.remove(r.storageKey);
  return true;
}
