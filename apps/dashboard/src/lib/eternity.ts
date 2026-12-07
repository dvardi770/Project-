/**
 * From the design library to the eternity builder. A store's eternity band file (one size of stone
 * all the way round) becomes a style: the builder makes that band in any stone shape, stone size and
 * ring size. Adding a style records it (EternityStyle); the worker's eternity-styles job converts
 * the file once and the builder lists the style when that is done, or the style shows why the file
 * cannot be used.
 *
 * Taking a style out of the builder switches it off (orders may point at it, so it is not deleted);
 * using it again switches it back on. A file whose style is on an order stays in the library
 * (lib/designs.ts removeDesign): the Workshop makes the band's model from it. A style whose file could not be used is tried again when the
 * store presses the button again (for instance after replacing the file).
 */
import type { CadFile, PrismaClient } from '@jewelry/db';
import type { CadFacts } from './cad';
import { shopName } from './shop';

export type EternityState =
  | { state: 'none' }
  | { state: 'ready' | 'preparing' | 'off'; id: string; name: string }
  | { state: 'failed'; id: string; name: string; error: string };

export type EternityFit = { ok: true } | { ok: false; reason: string };

type LibraryFile = Pick<CadFile, 'kind' | 'status' | 'format' | 'storageKey' | 'facts'>;

/** Whether a library file can be an eternity builder style, and if not, why (plain words). */
export function eternityFit(file: LibraryFile): EternityFit {
  if (file.kind !== 'BAND') return { ok: false, reason: 'it is not a band' };
  if (file.status !== 'READY') return { ok: false, reason: 'it is not ready in the library' };
  if (file.format !== 'RHINO') return { ok: false, reason: 'an STL file does not say which parts are stones; add the .3dm' };
  if (!file.storageKey) return { ok: false, reason: 'the file itself was not kept' };
  const facts = file.facts as unknown as CadFacts | null;
  if (facts && facts.stones < 6) {
    return { ok: false, reason: facts.stones ? `only ${facts.stones} stones; an eternity band has them all the way round` : 'it has no stones' };
  }
  return { ok: true };
}

/** Where each of these files stands in the eternity builder. */
export async function eternityStates(db: PrismaClient, tenantId: string, fileIds: string[]): Promise<Map<string, EternityState>> {
  const rows = fileIds.length
    ? await db.eternityStyle.findMany({ where: { tenantId, cadId: { in: fileIds } }, select: { id: true, cadId: true, name: true, isActive: true, readyAt: true, error: true } })
    : [];
  const states = new Map<string, EternityState>();
  for (const s of rows) {
    const base = { id: s.id, name: s.name };
    states.set(
      s.cadId,
      !s.isActive
        ? { state: 'off', ...base }
        : s.error
          ? { state: 'failed', ...base, error: s.error }
          : s.readyAt
            ? { state: 'ready', ...base }
            : { state: 'preparing', ...base },
    );
  }
  return states;
}

/**
 * Which of these library files an eternity band on order is made from. Their styles (and so the
 * files) stay: the Workshop makes each band's model from its style.
 */
export async function filesOnOrder(db: PrismaClient, tenantId: string, fileIds: string[]): Promise<Set<string>> {
  if (!fileIds.length) return new Set();
  const rows = await db.$queryRaw<{ cadId: string }[]>`
    SELECT DISTINCT s."cadId"::text AS "cadId"
      FROM "eternity_styles" s
      JOIN "casting_orders" o
        ON o."tenantId" = s."tenantId"
       AND o."customDesign"->>'kind' = 'eternity'
       AND o."customDesign"->'design'->>'style' = s."id"::text
     WHERE s."tenantId" = ${tenantId}::uuid AND s."cadId" = ANY(${fileIds}::uuid[])`;
  return new Set(rows.map((r) => r.cadId));
}

export class EternityError extends Error {}

/**
 * Makes a library file an eternity builder style (or switches its style back on, or tries a file
 * that could not be used again). Returns the style's name.
 */
export async function useForEternity(db: PrismaClient, tenantId: string, fileId: string): Promise<string> {
  const file = await db.cadFile.findFirst({ where: { id: fileId, tenantId } });
  if (!file) throw new EternityError('That file is no longer in the library.');
  const fit = eternityFit(file);
  if (!fit.ok) throw new EternityError(`${file.name} cannot be an eternity style: ${fit.reason}.`);
  const existing = await db.eternityStyle.findUnique({ where: { tenantId_cadId: { tenantId, cadId: file.id } } });
  if (existing) {
    // Switched back on; a file that could not be used is converted again.
    await db.eternityStyle.update({
      where: { id: existing.id },
      data: { isActive: true, ...(existing.error ? { error: null, readyAt: null } : {}) },
    });
    return existing.name;
  }
  const last = await db.eternityStyle.aggregate({ where: { tenantId }, _max: { position: true } });
  const name = shopName(file.name);
  await db.eternityStyle.create({ data: { tenantId, cadId: file.id, name, position: (last._max.position ?? -1) + 1 } });
  return name;
}

/** Takes a style out of the eternity builder (it stays, switched off, for the orders made from it). */
export async function stopUsingForEternity(db: PrismaClient, tenantId: string, styleId: string): Promise<boolean> {
  const { count } = await db.eternityStyle.updateMany({ where: { id: styleId, tenantId }, data: { isActive: false } });
  return count > 0;
}

/** Renames a style (the name shoppers see in the builder). */
export async function renameEternityStyle(db: PrismaClient, tenantId: string, styleId: string, name: string): Promise<boolean> {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!clean) return false;
  const { count } = await db.eternityStyle.updateMany({ where: { id: styleId, tenantId }, data: { name: clean } });
  return count > 0;
}
