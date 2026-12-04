/**
 * Rings added to the shop from the design library: the catalogue shows them once their 3D is ready,
 * drawn from their own converted CAD file (served at /builder/cad/…), and never says which library
 * file they came from. Skipped unless TEST_DATABASE_URL points at a migrated, disposable database.
 */
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@jewelry/db';
import { convertedKey, diskStorage, type CadStorage } from '@jewelry/shared/cad-storage';
import { practice } from '../scripts/practice-store';
import { MemoryCache } from '../src/common/cache';
import { loadConfig } from '../src/config/env';
import { buildServer } from '../src/server';

const url = process.env.TEST_DATABASE_URL;
const base = { NODE_ENV: 'test', BUNDLE_SIGNING_SECRET: 'library-test-secret-library-test-secret', RATE_LIMIT_PER_MINUTE: '100000', SEARCH_CACHE_TTL_SECONDS: '0' };
const SHA = 'ab'.repeat(32);

describe.skipIf(!url)('library rings in the shop', () => {
  let db: PrismaClient;
  let app: FastifyInstance;
  let dir: string;
  let storage: CadStorage;
  let tenantId = '';
  let settingId = '';
  let cadFileId = '';

  const settings = async () => (await app.inject({ method: 'GET', url: '/site/api/v1/settings?limit=100' })).json() as { data: { id: string; name: string; live: { design: Record<string, unknown> } | null }[] };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe('TRUNCATE "tenants", "diamond_cache", "virtual_settings", "casting_vendors", "custom_merchant_stock" RESTART IDENTITY CASCADE');
    const log = console.log;
    console.log = () => {};
    try {
      await practice({ site: 'https://my-shop.example.com', rings: 'featured' }, db);
    } finally {
      console.log = log;
    }
    tenantId = (await db.tenant.findUniqueOrThrow({ where: { slug: 'practice' } })).id;
    dir = await mkdtemp(join(tmpdir(), 'library-api-'));
    storage = diskStorage(dir);
    app = await buildServer({ db, cache: new MemoryCache(), logger: false, cadStorage: storage, config: loadConfig({ ...base, PRACTICE_SITE: 'https://my-shop.example.com' }) });

    const file = await db.cadFile.create({
      data: { tenantId, name: 'OVAL HALO RING 3DM', kind: 'RING', kindReason: 'test', status: 'READY', sha256: SHA, sizeBytes: 10, storageKey: `cad/${tenantId}/${SHA}.3dm` },
    });
    cadFileId = file.id;
    settingId = (
      await db.virtualSetting.create({
        data: {
          tenantId, sku: 'M-OVAL-HALO-RING-ABC123', name: 'Oval Halo Ring', style: 'HALO', compatibleShapes: ['OVAL'], centerCaratMin: 1, centerCaratMax: 1.5,
          cadId: file.id, design: { cad: { version: null } },
          variants: { create: [{ metal: 'WHITE_GOLD_14K', castingCost: 400, metalWeightGrams: 4.2 }] },
        },
      })
    ).id;
    await storage.put(convertedKey(tenantId, SHA, 'rings.json'), new TextEncoder().encode('{"format":2,"rings":[]}'));
    await storage.put(convertedKey(tenantId, SHA, 'rings.b64.txt'), new TextEncoder().encode('AAAA'));
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps a ring out of the shop until its 3D is ready, or when it could not be made', async () => {
    expect((await settings()).data.map((s) => s.name)).not.toContain('Oval Halo Ring');
    await db.virtualSetting.update({ where: { id: settingId }, data: { design: { cad: { version: null, error: 'no metal' } } } });
    expect((await settings()).data.map((s) => s.name)).not.toContain('Oval Halo Ring');
  });

  it('shows a ready ring drawn from its own CAD, without saying which file it came from', async () => {
    await db.virtualSetting.update({ where: { id: settingId }, data: { design: { cad: { version: 1764000000000 } } } });
    const res = await app.inject({ method: 'GET', url: '/site/api/v1/settings?limit=100' });
    const ring = (res.json() as Awaited<ReturnType<typeof settings>>).data.find((s) => s.name === 'Oval Halo Ring');
    expect(ring?.live?.design).toEqual({ cadUrl: `http://localhost/builder/cad/${settingId}/1764000000000/` });
    expect(res.body).not.toContain(cadFileId);
    expect(res.body).not.toContain(SHA);
    expect(res.body).not.toContain('castingCost');
  });

  it('serves its 3D files at that address, and nothing else', async () => {
    const at = `/builder/cad/${settingId}/1764000000000`;
    const json = await app.inject({ method: 'GET', url: `${at}/rings.json` });
    expect(json.statusCode).toBe(200);
    expect(json.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(json.json()).toEqual({ format: 2, rings: [] });
    expect((await app.inject({ method: 'GET', url: `${at}/rings.b64.txt` })).body).toBe('AAAA');
    expect((await app.inject({ method: 'GET', url: `${at}/fit.json` })).json()).toEqual({});
    // Another version, another file, or a ring taken out of the shop: not found.
    expect((await app.inject({ method: 'GET', url: `/builder/cad/${settingId}/1/rings.json` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `${at}/${SHA}.3dm` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `${at}/..%2Frings.json` })).statusCode).toBe(404);
    await db.virtualSetting.update({ where: { id: settingId }, data: { isActive: false } });
    expect((await app.inject({ method: 'GET', url: `${at}/rings.json` })).statusCode).toBe(404);
    expect((await settings()).data.map((s) => s.name)).not.toContain('Oval Halo Ring');
  });
});
