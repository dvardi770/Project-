/**
 * Pulls the Nivoda feed into DiamondCache, then drops the API's cached search
 * results so new and withdrawn stones show up straight away. A run notes how
 * far it got after every page (AppState), so one cut short by a restart is
 * carried on by the next instead of starting over.
 */
import type { Prisma, PrismaClient } from '@jewelry/db';
import { ingestNivoda, type NivodaConfig, type NivodaProgressStore, type NivodaSyncResult } from '@jewelry/feeds';
import { bumpInventoryEpoch, type Cache } from '@jewelry/shared/cache';

export interface FeedSyncDeps {
  db: PrismaClient;
  cache: Cache;
  nivoda: NivodaConfig | null;
  log: Pick<Console, 'info' | 'warn' | 'error'>;
}

/** Where a Nivoda run notes how far it got. */
export const NIVODA_PROGRESS_KEY = 'feed-sync:nivoda';

export function progressStore(db: PrismaClient, key = NIVODA_PROGRESS_KEY): NivodaProgressStore {
  return {
    load: async () => (await db.appState.findUnique({ where: { key } }))?.value ?? null,
    save: async (progress) => {
      if (!progress) {
        await db.appState.deleteMany({ where: { key } });
        return;
      }
      const value = progress as unknown as Prisma.InputJsonValue;
      await db.appState.upsert({ where: { key }, create: { key, value }, update: { value } });
    },
  };
}

export async function runFeedSync(deps: FeedSyncDeps): Promise<NivodaSyncResult | null> {
  if (!deps.nivoda) {
    deps.log.info('[feed-sync] skipped: NIVODA_USERNAME / NIVODA_PASSWORD are not set');
    return null;
  }
  try {
    const result = await ingestNivoda(deps.db, { ...deps.nivoda, logger: deps.log, progress: progressStore(deps.db) });
    deps.log.info(
      `[feed-sync] nivoda: ${result.upserted} upserted, ${result.rejected} rejected, ${result.markedUnavailable} withdrawn`,
    );
    return result;
  } finally {
    // Even a run that failed part-way has changed rows.
    await bumpInventoryEpoch(deps.cache);
  }
}
