/**
 * The eternity builder's styles: the list a store's builder shows (with its publishable key, or on
 * the store's own website), each style's files, and eternity bands priced on the server and ordered
 * through the website. Every store has the engine's own styles; a store's uploaded style is the ring
 * lab's test fixture, converted with the real converter.
 * Skipped unless TEST_DATABASE_URL points at a migrated, disposable database.
 */
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@jewelry/db';
import { convertEternity } from '../../ring-lab/src/eternityCore.mjs';
import { convertedKey, diskStorage, type CadStorage } from '@jewelry/shared/cad-storage';
import { eternityBand, loadRhino } from '../../ring-lab/test/eternity-fixture.mjs';
import { practice } from '../scripts/practice-store';
import { MemoryCache } from '../src/common/cache';
import { hashApiKey } from '../src/common/tenantAuth';
import { loadConfig } from '../src/config/env';
import { buildServer } from '../src/server';
import { DEFAULT_BUILDER_DIR, InvalidDesign, priceDesign } from '../src/services/customDesign';
import { BUILT_IN_ETERNITY_STYLES, eternityStyleLoader } from '../src/services/eternityStyles';

const url = process.env.TEST_DATABASE_URL;

describe('the engine’s own eternity styles', () => {
  it('are the ones the engine makes', async () => {
    const engine = (await import(pathToFileURL(join(DEFAULT_BUILDER_DIR, 'engine/eternityStyles.mjs')).href)) as { BUILT_IN_ETERNITY: { id: string; name: string; shape: string }[] };
    const strip = ({ id, name, shape }: { id: string; name: string; shape: string | null }) => ({ id, name, shape });
    expect(BUILT_IN_ETERNITY_STYLES.map(strip)).toEqual(engine.BUILT_IN_ETERNITY.map(strip));
  });
});

const base = { NODE_ENV: 'test', BUNDLE_SIGNING_SECRET: 'eternity-test-secret-eternity-test-secret', RATE_LIMIT_PER_MINUTE: '100000', SEARCH_CACHE_TTL_SECONDS: '0' };
const SHA = 'cd'.repeat(32);
const READY = new Date(1765100000000);

describe.skipIf(!url)('eternity builder styles', () => {
  let db: PrismaClient;
  let app: FastifyInstance;
  let dir: string;
  let storage: CadStorage;
  let tenantId = '';
  let styleId = '';
  let cadId = '';

  beforeAll(async () => {
    await loadRhino();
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
    dir = await mkdtemp(join(tmpdir(), 'eternity-api-'));
    storage = diskStorage(dir);
    app = await buildServer({ db, cache: new MemoryCache(), logger: false, cadStorage: storage, config: loadConfig({ ...base, PRACTICE_SITE: 'https://my-shop.example.com' }) });

    const converted = await convertEternity(eternityBand(), { label: 'Two-prong' });
    await storage.put(convertedKey(tenantId, SHA, 'eternity.json'), new TextEncoder().encode(JSON.stringify(converted.json)));
    await storage.put(convertedKey(tenantId, SHA, 'eternity.b64.txt'), new TextEncoder().encode(converted.b64));
    const file = await db.cadFile.create({
      data: { tenantId, name: 'ROUND ETERNITY 3DM', kind: 'BAND', kindReason: 'test', status: 'READY', sha256: SHA, sizeBytes: 10, storageKey: `cad/${tenantId}/${SHA}.3dm` },
    });
    cadId = file.id;
    styleId = (await db.eternityStyle.create({ data: { tenantId, cadId, name: 'House two-prong', shape: 'round', readyAt: READY } })).id;
    // One waiting and one switched off: neither is offered.
    const other = await db.cadFile.create({ data: { tenantId, name: 'Other', kind: 'BAND', kindReason: 'test', status: 'READY', sha256: 'ef'.repeat(32), sizeBytes: 10 } });
    await db.eternityStyle.create({ data: { tenantId, cadId: other.id, name: 'Waiting' } });
    await db.apiKey.create({ data: { tenantId, type: 'PUBLISHABLE', prefix: 'pk_test_ete', keyHash: hashApiKey('pk_test_eternity') } });
    await db.apiKey.create({ data: { tenantId, type: 'SECRET', prefix: 'sk_test_ete', keyHash: hashApiKey('sk_test_eternity') } });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });

  // The engine's own styles first, then the store's own.
  const own = { id: '', name: 'House two-prong', shape: 'round', url: '' };
  const listing = { styles: [...BUILT_IN_ETERNITY_STYLES, own] };
  beforeAll(() => {
    own.id = styleId;
    own.url = `/builder/eternity/${styleId}/${READY.getTime()}/`;
  });

  it('lists the engine’s styles and the store’s ready ones, by publishable key or on the store website', async () => {
    const byKey = await app.inject({ method: 'GET', url: '/builder/eternity/styles?key=pk_test_eternity' });
    expect(byKey.statusCode).toBe(200);
    expect(byKey.json()).toEqual(listing);
    expect(byKey.body).not.toContain(cadId);
    expect(byKey.body).not.toContain(SHA);
    expect((await app.inject({ method: 'GET', url: '/site/api/v1/eternity-styles' })).json()).toEqual(listing);

    expect((await app.inject({ method: 'GET', url: '/builder/eternity/styles' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/builder/eternity/styles?key=pk_wrong' })).statusCode).toBe(401);
    // A secret key never belongs in an address.
    expect((await app.inject({ method: 'GET', url: '/builder/eternity/styles?key=sk_test_eternity' })).statusCode).toBe(401);
  });

  it('serves a style’s files at its address, and nothing else', async () => {
    const at = `/builder/eternity/${styleId}/${READY.getTime()}`;
    const json = await app.inject({ method: 'GET', url: `${at}/eternity.json` });
    expect(json.statusCode).toBe(200);
    expect(json.headers['cache-control']).toContain('immutable');
    expect(json.json()).toMatchObject({ kind: 'eternity', n: 16 });
    expect((await app.inject({ method: 'GET', url: `${at}/eternity.b64.txt` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `${at}/rings.json` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/builder/eternity/${styleId}/123/eternity.json` })).statusCode).toBe(404);
    // The builder page itself is served beside the other builders.
    expect((await app.inject({ method: 'GET', url: '/builder/eternity-builder.html' })).statusCode).toBe(200);
  });

  it('prices a band from the store’s style on the server, and only from its own styles', async () => {
    const load = eternityStyleLoader(db, storage);
    const opts = { eternityStyle: (id: string) => load(tenantId, id) };
    const p = await priceDesign(DEFAULT_BUILDER_DIR, 'eternity', { style: styleId, shape: 'oval', stoneSize: 3.5, orientation: 'east-west', metal: 'yellow', karat: '18k', size: 54, price: 1 }, opts);
    expect(p.total).toBeGreaterThan(0);
    expect(p.design).toEqual({ style: styleId, shape: 'oval', stoneSize: 3.5, orientation: 'east-west', metal: 'yellow', karat: '18k', size: 54, stoneColour: 'diamond' });
    expect(p.properties).toMatchObject({ Style: 'House two-prong', Direction: 'Along the band', Metal: '18k Yellow gold', 'Ring size': 'US 6.75' });
    expect(p.metal).toBe('YELLOW_GOLD_18K');
    expect(JSON.stringify(p)).not.toContain(cadId);

    const otherStore = await db.tenant.create({ data: { name: 'Other', slug: 'other-store', platformType: 'CUSTOM' } });
    await expect(priceDesign(DEFAULT_BUILDER_DIR, 'eternity', { style: styleId }, { eternityStyle: (id) => load(otherStore.id, id) })).rejects.toThrow(InvalidDesign);
    await expect(priceDesign(DEFAULT_BUILDER_DIR, 'eternity', { style: 'nonsense' }, opts)).rejects.toThrow(InvalidDesign);
  });

  it('prices the engine’s own styles for every store, with no file anywhere', async () => {
    const design = { style: 'shared-prong', shape: 'cushion', stoneSize: 4.5, metal: 'yellow', karat: '18k', size: 54 };
    // No style loader at all: nothing is read from the library.
    const p = await priceDesign(DEFAULT_BUILDER_DIR, 'eternity', design);
    expect(p.total).toBeGreaterThan(0);
    expect(p.design).toEqual({ ...design, orientation: 'north-south', stoneColour: 'diamond' });
    expect(p.properties).toMatchObject({ Style: 'Shared prong', Metal: '18k Yellow gold', 'Ring size': 'US 6.75' });
    expect(p.title).toMatch(/^Eternity band: Shared prong, \d+ cushion stones in 18k Yellow gold$/);
    // Every built-in style builds in another shape too.
    for (const s of BUILT_IN_ETERNITY_STYLES) {
      const q = await priceDesign(DEFAULT_BUILDER_DIR, 'eternity', { style: s.id, shape: 'pear', stoneSize: 4 });
      expect(q.properties).toMatchObject({ Style: s.name });
    }
  });

  it('takes an eternity band through the store website’s bag to a workshop order', async () => {
    await db.metalPrice.deleteMany();
    await db.metalPrice.create({ data: { metal: 'GOLD', usdPerOunce: '2400', source: 'manual' } });
    const design = { style: 'classic-two-prong', shape: 'round', stoneSize: 3.8, size: 52 };
    const quote = await app.inject({ method: 'POST', url: '/site/api/v1/custom/quote', payload: { kind: 'eternity', design } });
    expect(quote.statusCode).toBe(200);
    const q = quote.json();
    expect(q.title).toMatch(/^Eternity band: Classic two-prong, 16 round stones in 14k White gold$/);

    const res = await app.inject({ method: 'POST', url: '/site/api/v1/bag/checkout', payload: { items: [{ type: 'custom', kind: 'eternity', design }] } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(q.price.amount);
    const order = await db.castingOrder.findFirstOrThrow({ where: { tenantId, customDesign: { path: ['kind'], equals: 'eternity' } } });
    expect(order.ringSize.toString()).toBe('52');
    // The making price weighs the band as cast (14k gold, its grams as the engine weighed them).
    const made = order.manufacturingQuote as { parts: { metal: string; grams: number; purity: number }[] };
    const grams = (order.customDesign as { specs: { metals: { grams: number }[] } }).specs.metals[0]!.grams;
    expect(made.parts).toEqual([expect.objectContaining({ metal: 'GOLD', purity: 0.585 })]);
    expect(made.parts[0]!.grams).toBeCloseTo(grams, 2);
    expect(grams).toBeGreaterThan(1);
    const page = (await app.inject({ method: 'GET', url: `/site/api/v1/orders/${body.ref}` })).json();
    expect(page.items[0]).toMatchObject({ kind: 'eternity', ringSize: 'US 6' });

    // The store's own style is sold the same way, until it is taken out of the builder.
    const house = { ...design, style: styleId };
    expect((await app.inject({ method: 'POST', url: '/site/api/v1/custom/quote', payload: { kind: 'eternity', design: house } })).json().title).toMatch(/^Eternity band: House two-prong, /);
    await db.eternityStyle.update({ where: { id: styleId }, data: { isActive: false } });
    expect((await app.inject({ method: 'POST', url: '/site/api/v1/custom/quote', payload: { kind: 'eternity', design: house } })).statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: '/site/api/v1/eternity-styles' })).json()).toEqual({ styles: BUILT_IN_ETERNITY_STYLES });
  });
});
