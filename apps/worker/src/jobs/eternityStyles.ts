/**
 * Eternity builder styles (dashboard, Designs → Eternity builder): each style is one of the
 * store's eternity band files from the design library. This job converts each new style's file
 * once: one stone's section of the band (apps/ring-lab's eternityCore: eternity.json and
 * eternity.b64.txt, kept in CAD storage beside the file), from which the builder's engine makes
 * the band in any stone shape, stone size and ring size. The style is ready (and the builder lists
 * it) from then on.
 *
 * A file that is not a whole, even eternity band is marked with the reason in plain words; a
 * storage problem is tried again on the next run.
 */
import type { PrismaClient } from '@jewelry/db';
import type { ConvertedEternity } from '@jewelry/ring-lab/eternity';
import { convertedKey, type CadStorage } from '@jewelry/shared/cad-storage';

type Log = Pick<Console, 'info' | 'warn' | 'error'>;

export interface EternityStylesDeps {
  db: PrismaClient;
  /** Null when CAD storage is not configured: nothing can be prepared. */
  storage: CadStorage | null;
  convert: (bytes: Uint8Array, label: string) => Promise<ConvertedEternity>;
  log: Log;
  /** Styles prepared per run (each takes a few seconds). */
  batch?: number;
  now?: () => number;
}

export interface EternityStylesResult {
  prepared: number;
  failed: number;
  waiting: number;
}

export async function runEternityStyles(deps: EternityStylesDeps): Promise<EternityStylesResult> {
  const { db, log } = deps;
  const now = deps.now ?? Date.now;
  const result: EternityStylesResult = { prepared: 0, failed: 0, waiting: 0 };
  const waiting = await db.eternityStyle.findMany({
    where: { readyAt: null, error: null },
    include: { cad: { select: { storageKey: true, sha256: true } } },
    orderBy: { createdAt: 'asc' },
  });
  result.waiting = waiting.length;
  if (!waiting.length) return result;
  if (!deps.storage) {
    log.warn('[eternity-styles] CAD storage is not configured: eternity styles are waiting');
    return result;
  }
  for (const s of waiting.slice(0, deps.batch ?? 10)) {
    if (!s.cad.storageKey) {
      await db.eternityStyle.update({ where: { id: s.id }, data: { error: 'Its file is not kept in the design library.' } });
      result.failed++;
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await deps.storage.get(s.cad.storageKey);
    } catch (err) {
      log.warn(`[eternity-styles] ${s.name}: could not read its file, will try again (${(err as Error).message})`);
      continue;
    }
    let converted: ConvertedEternity;
    try {
      converted = await deps.convert(bytes, s.name);
    } catch (err) {
      const e = err as Error;
      // The converter's own reasons start with the label it was given.
      const reason = e.message.startsWith(`${s.name}: `) ? e.message.slice(s.name.length + 2) : e.message;
      const error = e.name === 'NotAnEternity'
        ? `Not an eternity band the builder can use: ${reason}`
        : `The 3D engine could not read it: ${reason}`;
      log.warn(`[eternity-styles] ${s.name}: ${error}`);
      await db.eternityStyle.update({ where: { id: s.id }, data: { error: error.slice(0, 400) } });
      result.failed++;
      continue;
    }
    try {
      const enc = new TextEncoder();
      await deps.storage.put(convertedKey(s.tenantId, s.cad.sha256, 'eternity.json'), enc.encode(JSON.stringify(converted.json)));
      await deps.storage.put(convertedKey(s.tenantId, s.cad.sha256, 'eternity.b64.txt'), enc.encode(converted.b64));
    } catch (err) {
      log.warn(`[eternity-styles] ${s.name}: could not save its 3D, will try again (${(err as Error).message})`);
      continue;
    }
    await db.eternityStyle.update({
      where: { id: s.id },
      data: { readyAt: new Date(now()), shape: converted.json.stone.cut, error: null },
    });
    result.prepared++;
    log.info(`[eternity-styles] ${s.name}: ready (${converted.json.n} ${converted.json.stone.cut} stones as designed)`);
  }
  if (result.prepared || result.failed) {
    log.info(`[eternity-styles] ${result.prepared} ready, ${result.failed} failed, ${result.waiting - result.prepared - result.failed} waiting`);
  }
  return result;
}
