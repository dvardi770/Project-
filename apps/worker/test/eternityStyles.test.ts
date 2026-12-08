/**
 * The eternity-styles job: converting the eternity band files a store picked for the eternity
 * builder (with the ring lab's real converter). Skipped without TEST_DATABASE_URL. The bands are
 * made by the ring lab's test fixture, so no real design is needed.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, type Tenant } from '@jewelry/db';
import { convertEternity } from '@jewelry/ring-lab/eternity';
import { convertedKey, diskStorage, storageKey, type CadStorage } from '@jewelry/shared/cad-storage';
import { eternityBand, loadRhino } from '../../ring-lab/test/eternity-fixture.mjs';
import { runEternityStyles } from '../src/jobs/eternityStyles';

const url = process.env.TEST_DATABASE_URL;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const convert = (bytes: Uint8Array, label: string) => convertEternity(bytes, { label });

describe.skipIf(!url)('eternity-styles job', () => {
  let db: PrismaClient;
  let tenant: Tenant;
  let dir: string;
  let storage: CadStorage;

  beforeAll(async () => {
    await loadRhino();
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe('TRUNCATE "tenants" RESTART IDENTITY CASCADE');
    tenant = await db.tenant.create({ data: { name: 'Eternity Co', slug: 'eternity-co', platformType: 'CUSTOM' } });
    dir = await mkdtemp(join(tmpdir(), 'eternity-styles-'));
    storage = diskStorage(dir);
  });
  afterAll(async () => {
    await db?.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });

  /** A library file in storage (or not kept) and its style, waiting for its 3D. */
  async function waitingStyle(name: string, bytes: Uint8Array, kept = true) {
    const sha = createHash('sha256').update(bytes).digest('hex');
    const key = storageKey(tenant.id, sha);
    if (kept) await storage.put(key, bytes);
    const file = await db.cadFile.create({
      data: { tenantId: tenant.id, name, kind: 'BAND', kindReason: 'test', status: 'READY', sha256: sha, sizeBytes: bytes.length, storageKey: kept ? key : null },
    });
    const style = await db.eternityStyle.create({ data: { tenantId: tenant.id, cadId: file.id, name } });
    return { file, style };
  }

  it('converts waiting styles once and says in plain words why a file cannot be used', async () => {
    const good = await waitingStyle('Two-prong', eternityBand());
    const half = await waitingStyle('Too few', eternityBand({ n: 4 }));
    const junk = await waitingStyle('Junk', new TextEncoder().encode('not a rhino file'));
    const gone = await waitingStyle('Gone', eternityBand({ n: 12 }), false);

    const now = Date.UTC(2026, 11, 7, 12);
    expect(await runEternityStyles({ db, storage: null, convert, log: quiet })).toMatchObject({ prepared: 0, waiting: 4 });
    const first = await runEternityStyles({ db, storage, convert, log: quiet, now: () => now });
    expect(first).toEqual({ prepared: 1, failed: 3, waiting: 4 });

    // The good band's section is in storage, beside its file; the style is ready, with its shape.
    const json = JSON.parse(new TextDecoder().decode(await storage.get(convertedKey(tenant.id, good.file.sha256, 'eternity.json'))));
    expect(json).toMatchObject({ kind: 'eternity', n: 16, stone: { cut: 'round' } });
    expect((await storage.get(convertedKey(tenant.id, good.file.sha256, 'eternity.b64.txt'))).length).toBeGreaterThan(100);
    expect(await db.eternityStyle.findUniqueOrThrow({ where: { id: good.style.id } })).toMatchObject({ readyAt: new Date(now), shape: 'round', error: null });

    const error = async (id: string) => (await db.eternityStyle.findUniqueOrThrow({ where: { id } })).error;
    expect(await error(half.style.id)).toBe('Not an eternity band the builder can use: only 4 stones; an eternity band has stones all the way round.');
    expect(await error(junk.style.id)).toMatch(/^Not an eternity band the builder can use: not a Rhino file/);
    expect(await error(gone.style.id)).toBe('Its file is not kept in the design library.');

    // Nothing is converted twice.
    expect(await runEternityStyles({ db, storage, convert, log: quiet })).toEqual({ prepared: 0, failed: 0, waiting: 0 });
  });
});
