/**
 * The cad-shop job: preparing the 3D of rings added to the shop from the design library (with the
 * ring lab's real converter) and keeping their price on the metal price. Skipped without
 * TEST_DATABASE_URL. The .3dm is made by the dashboard's test fixtures, so no real design is needed.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, type Tenant } from '@jewelry/db';
import { convertRings } from '@jewelry/ring-lab/convert';
import { convertedKey, diskStorage, storageKey, type CadStorage } from '@jewelry/shared/cad-storage';
import { makingCost } from '@jewelry/shared/metals';
import { loadRhino, ring } from '../../dashboard/test/cad-fixtures';
import { runCadShop } from '../src/jobs/cadShop';

const url = process.env.TEST_DATABASE_URL;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

describe.skipIf(!url)('cad-shop job', () => {
  let db: PrismaClient;
  let tenant: Tenant;
  let dir: string;
  let storage: CadStorage;

  beforeAll(async () => {
    await loadRhino();
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe('TRUNCATE "tenants", "virtual_settings", "metal_prices" RESTART IDENTITY CASCADE');
    tenant = await db.tenant.create({ data: { name: 'Library Co', slug: 'library-co', platformType: 'CUSTOM' } });
    dir = await mkdtemp(join(tmpdir(), 'cad-shop-'));
    storage = diskStorage(dir);
  });
  afterAll(async () => {
    await db?.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });

  /** A library file in storage and its shop setting, waiting for its 3D. */
  async function waitingRing(name: string, bytes: Uint8Array | null, grams = 5) {
    const data = bytes ?? new TextEncoder().encode(name);
    const sha = createHash('sha256').update(data).digest('hex');
    const key = storageKey(tenant.id, sha);
    if (bytes) await storage.put(key, bytes);
    const file = await db.cadFile.create({
      data: { tenantId: tenant.id, name, kind: 'RING', kindReason: 'test', status: 'READY', sha256: sha, sizeBytes: data.length, storageKey: key },
    });
    const setting = await db.virtualSetting.create({
      data: {
        tenantId: tenant.id, sku: `T-${name}`, name, style: 'SOLITAIRE', compatibleShapes: ['ROUND'], centerCaratMin: 0.8, centerCaratMax: 1.2,
        cadId: file.id, design: { cad: { version: null } },
        variants: { create: [{ metal: 'WHITE_GOLD_14K', castingCost: 1, metalWeightGrams: grams }] },
        sideStones: { create: [{ position: 'accents', shape: 'ROUND', quantity: 10, totalCarat: 0.2 }] },
      },
    });
    return { file, setting };
  }

  it('prepares the 3D of waiting rings, marks what cannot be read, and prices them from the metal', async () => {
    const good = await waitingRing('Good', ring(6.5));
    const broken = await waitingRing('Broken', new TextEncoder().encode('not a rhino file'));
    await db.metalPrice.create({ data: { metal: 'GOLD', usdPerOunce: 2400, source: 'test' } });

    const pricing = { markupPercent: 30, accentUsdPerCarat: 500 };
    const now = Date.now();
    const first = await runCadShop({ db, storage, convert: convertRings, pricing, log: quiet, now: () => now });
    expect(first).toMatchObject({ prepared: 1, failed: 1, waiting: 2 });

    // The good ring's 3D is in storage, beside its file; the setting is ready.
    const json = JSON.parse(new TextDecoder().decode(await storage.get(convertedKey(tenant.id, good.file.sha256, 'rings.json'))));
    expect(json.rings).toHaveLength(1);
    expect(json.rings[0].items.some((i: { role?: string }) => i.role === 'centre')).toBe(true);
    expect((await storage.get(convertedKey(tenant.id, good.file.sha256, 'rings.b64.txt'))).length).toBeGreaterThan(1000);
    expect((await db.virtualSetting.findUniqueOrThrow({ where: { id: good.setting.id } })).design).toEqual({ cad: { version: now } });
    const failed = (await db.virtualSetting.findUniqueOrThrow({ where: { id: broken.setting.id } })).design as { cad: { error?: string } };
    expect(failed.cad.error).toMatch(/^The 3D engine could not read it/);

    // Prices: the 14K variant at the day's gold price, plus accents at $500 a carat; the other gold
    // metals are added from the same metal volume. No platinum price yet, so no platinum.
    const variants = await db.virtualSettingVariant.findMany({ where: { settingId: good.setting.id }, orderBy: { metal: 'asc' } });
    expect(variants.map((v) => v.metal).sort()).toEqual(['ROSE_GOLD_14K', 'ROSE_GOLD_18K', 'WHITE_GOLD_14K', 'WHITE_GOLD_18K', 'YELLOW_GOLD_14K', 'YELLOW_GOLD_18K']);
    const w14 = variants.find((v) => v.metal === 'WHITE_GOLD_14K')!;
    expect(w14.castingCost.toNumber()).toBe(makingCost({ grams: 5, metal: 'WHITE_GOLD_14K', usdPerOunce: 2400, markupPercent: 30, accentCarats: 0.2, accentUsdPerCarat: 500 }));
    expect(variants.find((v) => v.metal === 'WHITE_GOLD_18K')!.metalWeightGrams!.toNumber()).toBeCloseTo((5 / 12.9) * 15.6, 2);

    // Gold goes up and platinum arrives: prices follow, platinum is added. Nothing is converted again.
    await db.metalPrice.createMany({ data: [{ metal: 'GOLD', usdPerOunce: 2500, source: 'test' }, { metal: 'PLATINUM', usdPerOunce: 950, source: 'test' }] });
    const second = await runCadShop({ db, storage, convert: () => Promise.reject(new Error('not again')), pricing, log: quiet, now: () => now + 1000 });
    expect(second).toMatchObject({ prepared: 0, failed: 0, variantsAdded: 2, repriced: 12 });
    const after = await db.virtualSettingVariant.findFirstOrThrow({ where: { settingId: good.setting.id, metal: 'WHITE_GOLD_14K' } });
    expect(after.castingCost.toNumber()).toBe(makingCost({ grams: 5, metal: 'WHITE_GOLD_14K', usdPerOunce: 2500, markupPercent: 30, accentCarats: 0.2, accentUsdPerCarat: 500 }));
  });

  it('waits while CAD storage is not set up, or its file cannot be read', async () => {
    await db.virtualSetting.deleteMany();
    const waiting = await waitingRing('Later', ring(7));
    expect(await runCadShop({ db, storage: null, convert: convertRings, pricing: { markupPercent: 30, accentUsdPerCarat: null }, log: quiet })).toMatchObject({ prepared: 0, waiting: 1 });
    const flaky: CadStorage = { ...storage, get: () => Promise.reject(new Error('timeout')) };
    expect(await runCadShop({ db, storage: flaky, convert: convertRings, pricing: { markupPercent: 30, accentUsdPerCarat: null }, log: quiet })).toMatchObject({ prepared: 0, failed: 0 });
    expect((await db.virtualSetting.findUniqueOrThrow({ where: { id: waiting.setting.id } })).design).toEqual({ cad: { version: null } });
  });
});
