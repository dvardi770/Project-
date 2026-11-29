/**
 * The design library: ring and band CAD files a store uploads, one at a time, from the Designs
 * page. Each file is checked before it is kept:
 *
 * 1. The same file again (the same bytes, whatever its name): recognised by its SHA-256, before
 *    it is even sent (the page asks with the hashes first), and nothing new is saved.
 * 2. Not a Rhino file that can be read: recorded, not kept.
 * 3. Not a ring or a band (wrong size, no finger hole): recorded, not kept.
 * 4. The same design as a file already kept (re-saved, renamed or copied to another folder, so
 *    the bytes differ): recorded as a duplicate of that file, not kept.
 * 5. Uploaded as rings but reads as a band, or the other way round: kept, marked for a look.
 */
import { createHash } from 'node:crypto';
import { Prisma, type CadFile, type CadFileStatus, type CadKind, type PrismaClient } from '@jewelry/db';
import { readCad, sameDesign, type CadFacts, type CadReading } from './cad';
import { storageKey, type CadStorage } from './cad-storage';

/** Larger files are refused (the largest MatrixGold rings are a few tens of MB). */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export interface DesignDeps {
  db: PrismaClient;
  storage: CadStorage;
  read?: (bytes: Uint8Array) => Promise<CadReading>;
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
  /** The same file was already in the library: nothing was saved. */
  alreadyHad?: boolean;
  duplicateOf?: string;
};

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** "Rings/Solitaires/Oval 2ct.3dm" → name "Oval 2ct". */
export function designName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  return base.replace(/\.3dm$/i, '').trim().slice(0, 200) || 'Untitled';
}

/** A folder path as shown on the page: forward slashes, no leading or trailing slash. */
export function cleanFolder(folder: string | null | undefined): string | null {
  const parts = (folder ?? '').split(/[\\/]+/).map((p) => p.trim()).filter((p) => p && p !== '.' && p !== '..');
  return parts.length ? parts.join('/').slice(0, 500) : null;
}

const outcome = (f: Pick<CadFile, 'id' | 'name' | 'status' | 'kind' | 'kindReason'>, extra: Partial<UploadOutcome> = {}): UploadOutcome => ({
  id: f.id,
  name: f.name,
  status: f.status,
  kind: f.kind,
  reason: f.kindReason,
  ...extra,
});

/** Which of these hashes the store already has, with what became of each. */
export async function knownFiles(db: PrismaClient, tenantId: string, hashes: string[]) {
  const wanted = [...new Set(hashes.filter((h) => /^[0-9a-f]{64}$/.test(h)))].slice(0, 1000);
  if (!wanted.length) return {};
  const rows = await db.cadFile.findMany({
    where: { tenantId, sha256: { in: wanted } },
    select: { sha256: true, id: true, name: true, status: true, kind: true, kindReason: true },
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
  const base = { tenantId, name, folder, chosenKind, sha256: hash, sizeBytes: input.bytes.byteLength };

  let reading: CadReading | null = null;
  let unreadable = '';
  try {
    reading = await (deps.read ?? readCad)(input.bytes);
  } catch (err) {
    unreadable = err instanceof Error && err.message.length < 200 ? err.message : 'This is not a Rhino file that can be read.';
  }

  const create = async (data: Omit<Prisma.CadFileUncheckedCreateInput, keyof typeof base>, extra: Partial<UploadOutcome> = {}) => {
    try {
      return outcome(await db.cadFile.create({ data: { ...base, ...data } }), extra);
    } catch (err) {
      // The same file uploaded twice at once: the other upload won.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const row = await db.cadFile.findUniqueOrThrow({ where: { tenantId_sha256: { tenantId, sha256: hash } } });
        return outcome(row, { alreadyHad: true });
      }
      throw err;
    }
  };

  if (!reading) return create({ kind: 'OTHER', kindReason: unreadable, status: 'UNREADABLE' });
  const facts = reading.facts;
  const indexed = {
    facts: facts as unknown as Prisma.InputJsonValue,
    stoneCount: facts.stones,
    sizeMaxMm: new Prisma.Decimal(facts.sizeMm[2].toFixed(2)),
  };
  if (reading.kind === 'OTHER') return create({ kind: 'OTHER', kindReason: reading.reason, status: 'NOT_A_RING', ...indexed });

  const twin = await findSameDesign(db, tenantId, facts);
  if (twin) {
    return create(
      { kind: reading.kind, kindReason: reading.reason, status: 'DUPLICATE', duplicateOfId: twin.id, ...indexed },
      { duplicateOf: twin.name },
    );
  }

  const key = storageKey(tenantId, hash);
  await storage.put(key, input.bytes);
  const status: CadFileStatus = chosenKind && chosenKind !== reading.kind ? 'CHECK_KIND' : 'READY';
  // Two uploads of the same bytes at once both write the same key, so the file is there either way.
  return create({ kind: reading.kind, kindReason: reading.reason, status, storageKey: key, ...indexed });
}

/** A kept file with the same design, if there is one. */
async function findSameDesign(db: PrismaClient, tenantId: string, facts: CadFacts) {
  const size = facts.sizeMm[2];
  const candidates = await db.cadFile.findMany({
    where: {
      tenantId,
      status: { in: ['READY', 'CHECK_KIND'] },
      stoneCount: facts.stones,
      sizeMaxMm: { gte: new Prisma.Decimal((size - 0.3).toFixed(2)), lte: new Prisma.Decimal((size + 0.3).toFixed(2)) },
    },
    select: { id: true, name: true, facts: true },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  return candidates.find((c) => c.facts && sameDesign(c.facts as unknown as CadFacts, facts)) ?? null;
}

export const STATUS_LABEL: Record<CadFileStatus, string> = {
  READY: 'In the library',
  CHECK_KIND: 'Check: ring or band?',
  DUPLICATE: 'Same design as another file',
  NOT_A_RING: 'Not a ring or band',
  UNREADABLE: 'Could not be read',
};

export const KIND_LABEL: Record<CadKind, string> = { RING: 'Ring', BAND: 'Band', OTHER: 'Other' };

export interface LibrarySummary {
  rings: number;
  bands: number;
  check: number;
  skipped: number;
  bytes: number;
}

export async function librarySummary(db: PrismaClient, tenantId: string): Promise<LibrarySummary> {
  const groups = await db.cadFile.groupBy({
    by: ['status', 'kind'],
    where: { tenantId },
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });
  const s: LibrarySummary = { rings: 0, bands: 0, check: 0, skipped: 0, bytes: 0 };
  for (const g of groups) {
    const n = g._count._all;
    if (g.status === 'READY') {
      if (g.kind === 'RING') s.rings += n;
      else s.bands += n;
    } else if (g.status === 'CHECK_KIND') s.check += n;
    else s.skipped += n;
    if (g.status === 'READY' || g.status === 'CHECK_KIND') s.bytes += g._sum.sizeBytes ?? 0;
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
    include: { duplicateOf: { select: { name: true, folder: true } } },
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

/** Takes a file out of the library (and out of storage). */
export async function removeDesign(deps: Pick<DesignDeps, 'db' | 'storage'>, tenantId: string, id: string): Promise<boolean> {
  const row = await deps.db.cadFile.findFirst({ where: { id, tenantId } });
  if (!row) return false;
  await deps.db.cadFile.delete({ where: { id: row.id } });
  if (row.storageKey) await deps.storage.remove(row.storageKey);
  return true;
}
