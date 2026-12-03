/**
 * End-to-end tests against a real Postgres (and Redis when available).
 * Skipped unless TEST_DATABASE_URL points at a migrated, disposable database:
 *
 *   DATABASE_URL=$TEST_DATABASE_URL pnpm --filter @jewelry/db migrate:deploy
 *   TEST_DATABASE_URL=… [TEST_REDIS_URL=…] pnpm test
 */
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, type Prisma } from '@jewelry/db';
import { encryptJson, encryptSecret, parseEncryptionKey } from '@jewelry/platforms';
import { verifyBundleToken } from '../src/common/bundleToken';
import { MemoryCache, RedisCache } from '../src/common/cache';
import { hashApiKey } from '../src/common/tenantAuth';
import { loadConfig } from '../src/config/env';
import { shopifyProxySignature, verifyShopifyProxy } from '../src/routes/shopifyProxy';
import { buildServer } from '../src/server';

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'test-secret-test-secret-test-secret-1234';
const ORIGIN = 'https://shop.example.com';
const PK = 'pk_test_publishable';
const SK = 'sk_test_secret';
const ENC_KEY = 'ab'.repeat(32);
const WEBHOOK_SECRET = 'shpss_test_webhook_secret';

describe.skipIf(!url)('storefront API', () => {
  let db: PrismaClient;
  let app: FastifyInstance;
  let tenantId: string;
  const ids = { ovalVariant: '', roundVariant: '', unpricedVariant: '' };
  const stone: Record<string, string> = {};
  /** Requests the API made to the storefront platform. */
  const platformCalls: { url: string; headers: Record<string, string>; body: any }[] = [];
  let draftSeq = 0;
  const bundlePath = join(mkdtempSync(join(tmpdir(), 'widget-')), 'jewelry-configurator.js');
  // A render collection as apps/ring-lab writes it, with one rendered variant.
  const rendersDir = mkdtempSync(join(tmpdir(), 'renders-'));
  const spin = Buffer.from(Array.from({ length: 64 }, (_, i) => i));

  const get = (path: string, headers: Record<string, string> = { 'x-api-key': PK, origin: ORIGIN }) =>
    app.inject({ method: 'GET', url: path, headers });
  const post = (body: unknown, headers: Record<string, string> = { 'x-api-key': PK, origin: ORIGIN }) =>
    app.inject({ method: 'POST', url: '/api/v1/bundle', headers, payload: body as object });

  function diamond(n: number, over: Partial<Prisma.DiamondCacheCreateInput>): Prisma.DiamondCacheCreateInput {
    return {
      source: 'NIVODA',
      sourceStockId: `s-${n}`,
      origin: 'NATURAL',
      shape: 'ROUND',
      carat: '1.00',
      color: 'G',
      clarity: 'VS1',
      cut: 'EXCELLENT',
      lab: 'GIA',
      certificateNumber: `10000${n}`,
      wholesalePrice: '1000.00',
      pricePerCarat: '1000.00',
      supplierName: 'Secret Supplier Ltd',
      ...over,
    };
  }

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    await db.$executeRawUnsafe(
      'TRUNCATE "tenants", "diamond_cache", "virtual_settings", "casting_vendors", "custom_merchant_stock" RESTART IDENTITY CASCADE',
    );

    const tenant = await db.tenant.create({
      data: {
        name: 'Example Jewelers',
        slug: 'example',
        platformType: 'SHOPIFY',
        subscriptionStatus: 'ACTIVE',
        platformStoreId: 'example.myshopify.com',
        platformCredentialsEnc: encryptJson(
          { shopDomain: 'example.myshopify.com', accessToken: 'shpat_test' },
          parseEncryptionKey(ENC_KEY),
        ),
        platformWebhookSecretEnc: encryptSecret(WEBHOOK_SECRET, parseEncryptionKey(ENC_KEY)),
        domains: { create: { hostname: 'shop.example.com', isPrimary: true } },
        apiKeys: {
          create: [
            { type: 'PUBLISHABLE', prefix: 'pk_test', keyHash: hashApiKey(PK) },
            { type: 'SECRET', prefix: 'sk_test', keyHash: hashApiKey(SK) },
            { type: 'SECRET', prefix: 'sk_dead', keyHash: hashApiKey('sk_revoked'), revokedAt: new Date() },
          ],
        },
        markupRules: {
          create: [
            // natural: 50 % under 1 ct, 40 % + $100 from 1 ct, rounded to $10
            { name: 'nat <1', origin: 'NATURAL', caratMax: '1', markupPercent: '50' },
            { name: 'nat 1+', origin: 'NATURAL', caratMin: '1', markupPercent: '40', fixedAddition: '100', rounding: 'NEAREST_10' },
            // lab-grown: doubled, but only up to $5,000 cost
            { name: 'lab', origin: 'LAB_GROWN', costMax: '5000', markupPercent: '100', rounding: 'ENDING_99' },
            { name: 'settings', target: 'SETTING', costMax: '2000', markupPercent: '150' },
            { name: 'own stones', target: 'MERCHANT_STONE', markupPercent: '25' },
          ],
        },
      },
    });
    tenantId = tenant.id;

    const other = await db.tenant.create({
      data: {
        name: 'Paused Jewelers',
        slug: 'paused',
        platformType: 'WIX',
        subscriptionStatus: 'CANCELED',
        apiKeys: { create: { type: 'SECRET', prefix: 'sk_paused', keyHash: hashApiKey('sk_paused') } },
      },
    });

    const stones: [string, Prisma.DiamondCacheCreateInput][] = [
      ['small', diamond(1, { carat: '0.90', wholesalePrice: '1000.00' })], // 1500.00
      ['one', diamond(2, { carat: '1.00', wholesalePrice: '1003.00' })], // 1504.2 → 1500
      ['big', diamond(3, { carat: '2.00', wholesalePrice: '9000.00', shape: 'OVAL', clarity: 'VVS2' })], // 12700
      ['lab', diamond(4, { origin: 'LAB_GROWN', carat: '1.50', wholesalePrice: '800.40', shape: 'OVAL', cut: 'IDEAL' })], // 1600.99
      ['labDear', diamond(5, { origin: 'LAB_GROWN', carat: '5.00', wholesalePrice: '6000.00' })], // no rule
      ['sold', diamond(6, { availability: 'SOLD' })],
      ['rapnet', diamond(7, { source: 'RAPNET' })], // tenant has no RapNet access
    ];
    for (const [name, data] of stones) stone[name] = (await db.diamondCache.create({ data })).id;

    const own = (sku: string, over: Partial<Prisma.CustomMerchantStockUncheckedCreateInput>) =>
      db.customMerchantStock.create({
        data: { tenantId, stockType: 'STONE', sku, origin: 'NATURAL', shape: 'OVAL', carat: '1.20', color: 'F', clarity: 'VS2', ...over },
      });
    stone.ownFixed = (await own('OWN-1', { retailPrice: '4321.00', costPrice: '1.00' })).id; // explicit price wins
    stone.ownMarkup = (await own('OWN-2', { costPrice: '2000.00', shape: 'ROUND', quantity: 2 })).id; // 2500.00
    await own('OWN-3', { shape: 'ROUND' }); // no price at all → hidden
    await own('OWN-4', { retailPrice: '999.00', quantity: 0 }); // out of stock → hidden
    await db.customMerchantStock.create({
      data: { tenantId: other.id, stockType: 'STONE', sku: 'THEIRS', origin: 'NATURAL', shape: 'OVAL', carat: '1.00', retailPrice: '50.00' },
    });

    const solitaire = await db.virtualSetting.create({
      data: {
        sku: 'SOL-1',
        name: 'Classic Solitaire',
        style: 'SOLITAIRE',
        compatibleShapes: ['ROUND', 'OVAL'],
        centerCaratMin: '0.50',
        centerCaratMax: '3.00',
        cadId: 'CAD-1',
        minRingSize: '4',
        maxRingSize: '9',
        design: { head: 'four-prong', shank: 'classic', shape: 'oval', carat: 1 },
        variants: {
          create: [
            { metal: 'WHITE_GOLD_14K', castingCost: '400.00' }, // 1000
            { metal: 'PLATINUM_950', castingCost: '800.00' }, // 2000
            { metal: 'YELLOW_GOLD_18K', castingCost: '2500.00' }, // above costMax → not for sale
          ],
        },
        sideStones: { create: { shape: 'ROUND', quantity: 12, totalCarat: '0.240' } },
      },
      include: { variants: true },
    });
    ids.ovalVariant = solitaire.variants.find((v) => v.metal === 'WHITE_GOLD_14K')!.id;
    ids.unpricedVariant = solitaire.variants.find((v) => v.metal === 'YELLOW_GOLD_18K')!.id;

    const halo = await db.virtualSetting.create({
      data: {
        tenantId,
        sku: 'HALO-1',
        name: 'Round Halo',
        style: 'HALO',
        compatibleShapes: ['ROUND'],
        centerCaratMin: '0.95',
        centerCaratMax: '1.20',
        cadId: 'CAD-2',
        renderKey: 'sample/round-halo',
        variants: { create: { metal: 'PLATINUM_950', castingCost: '600.00' } }, // 1500
      },
      include: { variants: true },
    });
    ids.roundVariant = halo.variants[0]!.id;

    await db.virtualSetting.create({
      data: {
        tenantId: other.id, // another tenant's private design
        sku: 'PRIVATE-1',
        name: 'Private Design',
        style: 'BEZEL',
        compatibleShapes: ['ROUND'],
        centerCaratMin: '0.50',
        centerCaratMax: '3.00',
        cadId: 'CAD-3',
        variants: { create: { metal: 'PLATINUM_950', castingCost: '500.00' } },
      },
    });

    writeFileSync(bundlePath, 'console.log("widget");');
    const variantDir = join(rendersDir, 'sample', 'media', 'round-halo', 'white-round-white');
    mkdirSync(variantDir, { recursive: true });
    writeFileSync(join(variantDir, 'spin.mp4'), spin);
    writeFileSync(join(variantDir, 'threequarter-half.webp'), 'webp');
    writeFileSync(join(rendersDir, 'sample', 'viewer.html'), '<title>3D</title><p>viewer</p>');
    mkdirSync(join(rendersDir, 'sample', 'engine'), { recursive: true });
    writeFileSync(join(rendersDir, 'sample', 'engine', 'stage.mjs'), 'export const stage = 1;');
    writeFileSync(join(rendersDir, 'sample', '.secret.json'), '{}');
    writeFileSync(
      join(rendersDir, 'sample', 'media', 'manifest.json'),
      JSON.stringify({
        version: 1, imageSize: 1000, halfSize: 500,
        views: [{ id: 'front', label: 'Front' }, { id: 'threequarter', label: 'Angled' }],
        metals: { white: { label: '18k white gold', swatch: '#eee' }, yellow: { label: '18k yellow gold', swatch: '#eb5' } },
        colours: { white: { label: 'White', swatch: '#fff' } },
        shapes: { round: { label: 'Round' } },
        combos: [{
          id: 'round-halo', head: 0, shank: 0, headLabel: 'Halo', shankLabel: 'Band', designedShape: 'round',
          variants: { 'white.round.white': { metal: 'white', shape: 'round', colour: 'white', dir: 'round-halo/white-round-white', views: ['front', 'threequarter'], video: 'spin.mp4' } },
        }],
      }),
    );
    const redisUrl = process.env.TEST_REDIS_URL;
    const cache = redisUrl ? new RedisCache(redisUrl) : new MemoryCache();
    app = await buildServer({
      db,
      cache,
      logger: false,
      config: loadConfig({
        NODE_ENV: 'test',
        BUNDLE_SIGNING_SECRET: SECRET,
        PLATFORM_FEEDS: 'NIVODA',
        SEARCH_CACHE_TTL_SECONDS: '30',
        CREDENTIALS_ENCRYPTION_KEY: ENC_KEY,
        RATE_LIMIT_PER_MINUTE: '100000',
        CHECKOUT_RATE_LIMIT_PER_MINUTE: '100000',
        SHOPIFY_APP_SECRET: 'app-level-secret',
        WIDGET_BUNDLE_PATH: bundlePath,
        RENDERS_DIR: rendersDir,
      }),
      // Stand-in for the Shopify Admin API.
      fetch: (async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        platformCalls.push({ url, headers: init.headers as Record<string, string>, body });
        const n = ++draftSeq;
        const q: string = body.query;
        const data = q.includes('draftOrderCreate')
          ? {
              draftOrderCreate: {
                draftOrder: { id: `gid://shopify/DraftOrder/${n}`, invoiceUrl: `https://example.myshopify.com/invoices/${n}` },
                userErrors: [],
              },
            }
          : q.includes('productSet')
            ? {
                productSet: {
                  product: { id: `gid://shopify/Product/${n}`, variants: { nodes: [{ id: `gid://shopify/ProductVariant/${9000 + n}` }] } },
                  userErrors: [],
                },
              }
            : q.includes('publishablePublish')
              ? { publishablePublish: { userErrors: [] } }
              : { publications: { nodes: [{ id: 'gid://shopify/Publication/1', name: 'Online Store' }, { id: 'gid://shopify/Publication/2', name: 'POS' }] } };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }) as typeof fetch,
    });
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  describe('auth and CORS', () => {
    it('rejects missing, unknown and revoked keys', async () => {
      expect((await get('/api/v1/diamonds', {})).statusCode).toBe(401);
      expect((await get('/api/v1/diamonds', { 'x-api-key': 'nope' })).statusCode).toBe(401);
      expect((await get('/api/v1/diamonds', { 'x-api-key': 'sk_revoked' })).statusCode).toBe(401);
    });

    it('binds publishable keys to the tenant’s domains; secret keys work server-side', async () => {
      expect((await get('/api/v1/diamonds', { 'x-api-key': PK })).statusCode).toBe(403);
      expect((await get('/api/v1/diamonds', { 'x-api-key': PK, origin: 'https://evil.example' })).statusCode).toBe(403);
      expect((await get('/api/v1/diamonds', { 'x-api-key': SK })).statusCode).toBe(200);
      expect((await get('/api/v1/diamonds', { authorization: `Bearer ${SK}` })).statusCode).toBe(200);
    });

    it('blocks tenants without an active subscription', async () => {
      const res = await get('/api/v1/diamonds', { 'x-api-key': 'sk_paused' });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('subscription_inactive');
    });

    it('answers preflight only for registered storefront origins', async () => {
      const preflight = (origin: string) =>
        app.inject({
          method: 'OPTIONS',
          url: '/api/v1/diamonds',
          headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-api-key' },
        });
      const ok = await preflight(ORIGIN);
      expect(ok.statusCode).toBe(204);
      expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
      expect(ok.headers['access-control-allow-headers']).toContain('x-api-key');
      expect((await preflight('https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
      expect((await get('/api/v1/diamonds')).headers['access-control-allow-origin']).toBe(ORIGIN);
    });
  });

  describe('GET /api/v1/diamonds', () => {
    const prices = (res: { json: () => { data: { id: string; price: { amount: string } }[] } }) =>
      res.json().data.map((d) => [Object.keys(stone).find((k) => stone[k] === d.id), d.price.amount]);

    it('returns only sellable stones, priced by the markup matrix, cheapest first', async () => {
      const res = await get('/api/v1/diamonds?inventory=feed');
      expect(res.statusCode).toBe(200);
      expect(res.json().total).toBe(4);
      // "one" and "small" tie at 1500.00 and fall back to id order
      expect(prices(res).slice(2)).toEqual([
        ['lab', '1600.99'],
        ['big', '12700.00'],
      ]);
      expect(new Map(prices(res) as [string, string][]).get('small')).toBe('1500.00');
      expect(new Map(prices(res) as [string, string][]).get('one')).toBe('1500.00');
    });

    it('never leaks wholesale data', async () => {
      const body = (await get('/api/v1/diamonds')).body;
      expect(body).not.toMatch(/wholesale|supplier|Secret Supplier|rapDiscount|"raw"/i);
    });

    it('filters on retail price, not wholesale', async () => {
      // wholesale 800.40 would fail a 1600 floor; retail 1600.99 passes
      const res = await get('/api/v1/diamonds?priceMin=1600&priceMax=2000');
      expect(prices(res)).toEqual([['lab', '1600.99']]);
      expect(res.json().total).toBe(1);
    });

    it('filters by shape, origin, carat, cut and clarity', async () => {
      expect(prices(await get('/api/v1/diamonds?shape=oval,pear&inventory=FEED'))).toEqual([
        ['lab', '1600.99'],
        ['big', '12700.00'],
      ]);
      expect((await get('/api/v1/diamonds?origin=lab_grown')).json().total).toBe(1);
      expect((await get('/api/v1/diamonds?caratMin=1&caratMax=1.5&inventory=FEED')).json().total).toBe(2);
      expect(prices(await get('/api/v1/diamonds?cut=IDEAL'))).toEqual([['lab', '1600.99']]);
      expect(prices(await get('/api/v1/diamonds?clarity=VVS1&clarity=VVS2'))).toEqual([['big', '12700.00']]);
    });

    it('sorts and paginates', async () => {
      const first = await get('/api/v1/diamonds?sort=price_desc&limit=1&inventory=FEED');
      expect(prices(first)).toEqual([['big', '12700.00']]);
      expect(first.json()).toMatchObject({ page: 1, limit: 1, total: 4, hasMore: true });
      const last = await get('/api/v1/diamonds?sort=carat_desc&limit=3&page=2&inventory=FEED');
      expect(prices(last)).toEqual([['small', '1500.00']]);
      expect(last.json().hasMore).toBe(false);
    });

    it('serves repeats from cache', async () => {
      const path = '/api/v1/diamonds?shape=OVAL&sort=carat_asc';
      const miss = await get(path);
      const hit = await get('/api/v1/diamonds?sort=carat_asc&shape=oval');
      expect(miss.headers['x-cache']).toBe('MISS');
      expect(hit.headers['x-cache']).toBe('HIT');
      expect(hit.json()).toEqual(miss.json());
    });

    it('merges the jeweler’s own stones into the same list', async () => {
      const res = await get('/api/v1/diamonds');
      expect(res.json().total).toBe(6);
      expect(prices(res)).toEqual([
        expect.anything(),
        expect.anything(),
        ['lab', '1600.99'],
        ['ownMarkup', '2500.00'], // cost 2000 + 25 %
        ['ownFixed', '4321.00'], // explicit retail price
        ['big', '12700.00'],
      ]);
      const own = res.json().data.filter((d: { inventory: string }) => d.inventory === 'MERCHANT');
      expect(own).toHaveLength(2);
      expect(prices(await get('/api/v1/diamonds?inventory=merchant&shape=OVAL'))).toEqual([['ownFixed', '4321.00']]);
      expect(prices(await get('/api/v1/diamonds?priceMin=2400&priceMax=5000'))).toEqual([
        ['ownMarkup', '2500.00'],
        ['ownFixed', '4321.00'],
      ]);
    });

    it('rejects bad input with 400', async () => {
      for (const q of ['shape=BANANA', 'caratMin=abc', 'limit=1000', 'caratMin=2&caratMax=1', 'sort=random']) {
        const res = await get(`/api/v1/diamonds?${q}`);
        expect(res.statusCode, q).toBe(400);
      }
    });
  });

  describe('GET /api/v1/settings', () => {
    it('lists own and platform settings with priced variants only', async () => {
      const res = await get('/api/v1/settings');
      expect(res.statusCode).toBe(200);
      const data = res.json().data as { name: string; variants: { metal: string; price: { amount: string } }[]; priceFrom: { amount: string } }[];
      expect(data.map((s) => s.name)).toEqual(['Classic Solitaire', 'Round Halo']);
      expect(data[0]!.variants.map((v) => [v.metal, v.price.amount])).toEqual([
        ['WHITE_GOLD_14K', '1000.00'],
        ['PLATINUM_950', '2000.00'],
      ]);
      expect(data[0]!.priceFrom.amount).toBe('1000.00');
      expect(res.body).not.toMatch(/castingCost|cadId|Private Design/);
    });

    it('filters by metal, compatible shape, style and carat', async () => {
      const names = async (q: string) =>
        ((await get(`/api/v1/settings?${q}`)).json().data as { name: string }[]).map((s) => s.name);
      expect(await names('metal=white_gold_14k')).toEqual(['Classic Solitaire']);
      expect(await names('metal=PLATINUM_950')).toEqual(['Classic Solitaire', 'Round Halo']);
      expect(await names('shape=OVAL')).toEqual(['Classic Solitaire']);
      expect(await names('shape=OVAL,ROUND&style=HALO')).toEqual(['Round Halo']);
      expect(await names('carat=2')).toEqual(['Classic Solitaire']);
      expect(await names('metal=YELLOW_GOLD_18K')).toEqual([]); // only an unpriced variant
      expect(await names('shape=HEART')).toEqual([]);

      const platinum = (await get('/api/v1/settings?metal=PLATINUM_950')).json().data[0];
      expect(platinum.variants).toHaveLength(1);
    });

    it('links rendered photos, video and 3D, and fills variants that have no photos of their own', async () => {
      const [solitaire, halo] = (await get('/api/v1/settings')).json().data;
      expect(solitaire.renders).toBeNull();
      // A setting with an engine design is drawn live, by the viewer on this API.
      expect(solitaire.live.viewerUrl).toMatch(/^http:\/\/localhost(:\d+)?\/builder\/viewer\.html$/);
      expect(solitaire.live.design).toEqual({ head: 'four-prong', shank: 'classic', shape: 'oval', carat: 1 });
      expect(halo.live).toBeNull();
      expect(halo.renders.combo).toBe('round-halo');
      expect(halo.renders.baseUrl).toMatch(/^http:\/\/localhost(:\d+)?\/renders\/sample$/);
      expect(halo.renders.viewerUrl).toBe(`${halo.renders.baseUrl}/viewer.html`);
      // Platinum is not rendered separately; it looks like white metal, so the white renders are used.
      const media = `${halo.renders.baseUrl}/media/round-halo/white-round-white`;
      expect(halo.variants[0].imageUrls).toEqual([`${media}/threequarter-half.webp`, `${media}/front-half.webp`]);
      expect(halo.variants[0].video360Url).toBe(`${media}/spin.mp4`);
      expect(halo.thumbnailUrl).toBe(`${media}/threequarter-half.webp`);
    });
  });

  describe('GET /renders/*', () => {
    it('serves render files publicly, with byte ranges for video', async () => {
      const manifest = await app.inject({ url: '/renders/sample/media/manifest.json' });
      expect(manifest.statusCode).toBe(200);
      expect(manifest.headers['content-type']).toMatch(/application\/json/);
      expect(manifest.headers['cross-origin-resource-policy']).toBe('cross-origin');

      const part = await app.inject({ url: '/renders/sample/media/round-halo/white-round-white/spin.mp4', headers: { range: 'bytes=2-5' } });
      expect(part.statusCode).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 2-5/${spin.length}`);
      expect([...part.rawPayload]).toEqual([2, 3, 4, 5]);
      const whole = await app.inject({ url: '/renders/sample/media/round-halo/white-round-white/spin.mp4' });
      expect(whole.statusCode).toBe(200);
      expect(whole.headers['content-type']).toBe('video/mp4');
      expect(whole.rawPayload.equals(spin)).toBe(true);
      const tail = await app.inject({ url: '/renders/sample/media/round-halo/white-round-white/spin.mp4', headers: { range: 'bytes=-4' } });
      expect([...tail.rawPayload]).toEqual([60, 61, 62, 63]);
      expect((await app.inject({ url: '/renders/sample/media/round-halo/white-round-white/spin.mp4', headers: { range: 'bytes=100-' } })).statusCode).toBe(416);
    });

    it('wraps the 3D viewer page in a document and serves its engine as JavaScript', async () => {
      const page = await app.inject({ url: '/renders/sample/viewer.html' });
      expect(page.statusCode).toBe(200);
      expect(page.body).toMatch(/^<!doctype html>.*<body><title>3D<\/title>/s);
      const engine = await app.inject({ url: '/renders/sample/engine/stage.mjs' });
      expect(engine.statusCode).toBe(200);
      expect(engine.headers['content-type']).toMatch(/^text\/javascript/);
    });

    it('serves nothing outside the folder, hidden or of unknown type', async () => {
      for (const path of ['/renders/../package.json', '/renders/%2e%2e/%2e%2e/package.json', '/renders/sample/.secret.json', '/renders/sample/media', '/renders/sample/nope.webp']) {
        expect((await app.inject({ url: path })).statusCode, path).toBe(404);
      }
    });
  });

  describe('POST /api/v1/bundle', () => {
    it('builds one signed line item from a setting and a diamond', async () => {
      const res = await post({
        settingVariantId: ids.ovalVariant,
        diamondId: stone.lab,
        ringSize: 6.5,
        engraving: 'Forever ♥',
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.lineItem).toMatchObject({
        title: 'Classic Solitaire in 14K White Gold with 1.50ct Oval Diamond',
        sku: 'SOL-1-WHITE_GOLD_14K',
        quantity: 1,
        price: { amount: '2600.99', currency: 'USD' },
      });
      expect(body.lineItem.properties).toMatchObject({
        Metal: '14K White Gold',
        'Ring size': '6.5',
        Diamond: '1.50ct Oval Lab-Grown G VS1 Ideal',
        Certificate: 'GIA 100004',
        Engraving: 'Forever ♥',
        _bundle_id: body.bundleId,
      });
      expect(body.components.map((c: { price: { amount: string } }) => c.price.amount)).toEqual(['1000.00', '1600.99']);

      const claims = verifyBundleToken(body.token, SECRET);
      expect(claims).toMatchObject({
        tenantId,
        settingVariantId: ids.ovalVariant,
        stoneSource: 'FEED',
        stoneId: stone.lab,
        total: '2600.99',
        ringSize: '6.5',
      });
      expect(verifyBundleToken(body.token, 'x'.repeat(40))).toBeNull();
      // flip a character inside the signature (the last one only carries padding bits)
      const [payloadPart, sig] = body.token.split('.') as [string, string];
      const forged = `${payloadPart}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
      expect(verifyBundleToken(forged, SECRET)).toBeNull();
      expect(verifyBundleToken(body.token, SECRET, Date.now() + 3 * 3600 * 1000)).toBeNull();
    });

    it.each([
      ['unknown diamond', () => ({ diamondId: randomUUID() }), 404, 'diamond_not_found'],
      ['diamond from a feed the tenant cannot access', () => ({ diamondId: stone.rapnet }), 404, 'diamond_not_found'],
      ['diamond no rule prices', () => ({ diamondId: stone.labDear }), 404, 'diamond_not_found'],
      ['sold diamond', () => ({ diamondId: stone.sold }), 409, 'diamond_unavailable'],
      ['variant no rule prices', () => ({ settingVariantId: ids.unpricedVariant }), 404, 'setting_not_found'],
      ['wrong shape', () => ({ settingVariantId: ids.roundVariant, diamondId: stone.lab }), 422, 'incompatible_shape'],
      ['carat out of range', () => ({ settingVariantId: ids.roundVariant, diamondId: stone.small }), 422, 'incompatible_carat'],
      ['ring size not offered', () => ({ ringSize: 12 }), 422, 'ring_size_unavailable'],
    ])('rejects: %s', async (_name, override, status, code) => {
      const res = await post({ settingVariantId: ids.ovalVariant, diamondId: stone.one, ringSize: 6, ...override() });
      expect(res.statusCode).toBe(status);
      expect(res.json().error.code).toBe(code);
    });

    it('validates the body', async () => {
      expect((await post({ settingVariantId: 'x', diamondId: stone.one, ringSize: 6 })).statusCode).toBe(400);
      expect((await post({ settingVariantId: ids.ovalVariant, diamondId: stone.one })).statusCode).toBe(400);
      const res = await post({ settingVariantId: ids.ovalVariant, diamondId: stone.one, ringSize: 6, engraving: '<script>' + 'x'.repeat(40) });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('checkout and order webhook', () => {
    const quote = async (body: object) => (await post({ ringSize: 6, ...body })).json();
    const checkout = (token: string) =>
      app.inject({ method: 'POST', url: '/api/v1/checkout', headers: { 'x-api-key': PK, origin: ORIGIN }, payload: { token } });
    const webhook = (payload: object, opts: { secret?: string; topic?: string } = {}) => {
      const raw = JSON.stringify(payload);
      const hmac = createHmac('sha256', opts.secret ?? WEBHOOK_SECRET).update(raw).digest('base64');
      return app.inject({
        method: 'POST',
        url: `/webhooks/shopify/${tenantId}`,
        headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': hmac, 'x-shopify-topic': opts.topic ?? 'orders/paid' },
        payload: raw,
      });
    };
    const order = (id: number, bundleId: string, price: string) => ({
      id,
      name: `#${id}`,
      currency: 'USD',
      customer: { id: 77 },
      line_items: [
        { id: id * 10, price, quantity: 1, properties: [{ name: 'Metal', value: 'x' }, { name: '_bundle_id', value: bundleId }] },
        { id: id * 10 + 1, price: '20.00', quantity: 1, properties: [] }, // an unrelated product
      ],
    });

    it('creates a draft order with the server price and is idempotent', async () => {
      const q = await quote({ settingVariantId: ids.ovalVariant, diamondId: stone.lab, engraving: 'A+B' });
      const res = await checkout(q.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ bundleId: q.bundleId, checkoutUrl: expect.stringContaining('/invoices/') });

      const call = platformCalls.at(-1)!;
      expect(call.url).toMatch(/^https:\/\/example\.myshopify\.com\/admin\/api\/[\d-]+\/graphql\.json$/);
      expect(call.headers['x-shopify-access-token']).toBe('shpat_test');
      const line = call.body.variables.input.lineItems[0];
      expect(line).toMatchObject({ originalUnitPrice: '2600.99', quantity: 1, sku: 'SOL-1-WHITE_GOLD_14K' });
      expect(line.customAttributes).toContainEqual({ key: '_bundle_id', value: q.bundleId });
      expect(line.customAttributes).toContainEqual({ key: 'Engraving', value: 'A+B' });

      const calls = platformCalls.length;
      expect((await checkout(q.token)).json().checkoutUrl).toBe(res.json().checkoutUrl);
      expect(platformCalls.length).toBe(calls); // no second draft order

      const session = await db.checkoutSession.findUniqueOrThrow({ where: { id: q.bundleId } });
      expect(session).toMatchObject({ status: 'OPEN', stoneSource: 'FEED', stoneId: stone.lab });
      expect(session.total.toFixed(2)).toBe('2600.99');
    });

    it('rejects forged or foreign tokens', async () => {
      const q = await quote({ settingVariantId: ids.ovalVariant, diamondId: stone.one });
      expect((await checkout(q.token.slice(0, -2) + 'xx')).statusCode).toBe(400);
      expect((await checkout('garbage')).statusCode).toBe(400);
    });

    it('turns a paid order into one confirmed job bag and holds the diamond', async () => {
      const session = await db.checkoutSession.findFirstOrThrow({ where: { stoneId: stone.lab } });
      const res = await webhook(order(5001, session.id, '2600.99'));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ handled: true, duplicates: 0 });
      expect(res.json().castingOrders[0]).toMatch(/^JB-\d{6}-[0-9A-Z]{6}$/);

      const job = await db.castingOrder.findUniqueOrThrow({
        where: { checkoutSessionId: session.id },
        include: { routeSteps: { orderBy: { sequence: 'asc' } } },
      });
      expect(job).toMatchObject({
        status: 'CONFIRMED',
        externalOrderId: '5001',
        externalLineItemId: '50010',
        customerReference: '77',
        metal: 'WHITE_GOLD_14K',
        cadId: 'CAD-1',
        engraving: 'A+B',
        centerDiamondId: stone.lab,
        currentStage: 'CAD_PREP',
      });
      expect([job.castingCost.toFixed(2), job.stoneCost.toFixed(2), job.retailTotal.toFixed(2)]).toEqual(['400.00', '800.40', '2600.99']);
      expect(job.routeSteps.map((s) => s.stage)).toEqual([
        'CAD_PREP', 'WAX_PRINT', 'CASTING', 'CLEANUP', 'STONE_PROCUREMENT', 'STONE_SETTING', 'POLISHING', 'ENGRAVING', 'QUALITY_CONTROL', 'PACKAGING',
      ]);
      expect((job.centerStoneSnapshot as { certificateNumber: string }).certificateNumber).toBe('100004');
      expect((await db.diamondCache.findUniqueOrThrow({ where: { id: stone.lab } })).availability).toBe('ON_HOLD');
      expect((await db.checkoutSession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe('ORDERED');

      // redelivery, and the same bundle arriving under a second order id
      expect((await webhook(order(5001, session.id, '2600.99'))).json()).toMatchObject({ castingOrders: [], duplicates: 1 });
      expect((await webhook(order(5002, session.id, '2600.99'))).json()).toMatchObject({ castingOrders: [], duplicates: 1 });
      expect(await db.castingOrder.count({ where: { checkoutSessionId: session.id } })).toBe(1);
      // the held stone has left search and cannot be bundled again
      expect((await get('/api/v1/diamonds?inventory=feed')).json().total).toBe(3);
      expect((await post({ settingVariantId: ids.ovalVariant, diamondId: stone.lab, ringSize: 6 })).statusCode).toBe(409);
    });

    it('puts an underpaid order on hold and decrements merchant stock', async () => {
      const q = await quote({ settingVariantId: ids.roundVariant, diamondId: stone.ownMarkup, inventory: 'MERCHANT' });
      expect(q.lineItem.price.amount).toBe('4000.00'); // 1500 setting + 2500 stone
      expect((await checkout(q.token)).statusCode).toBe(200);

      const res = await webhook(order(5003, q.bundleId, '10.00'));
      expect(res.statusCode).toBe(200);
      const job = await db.castingOrder.findUniqueOrThrow({ where: { checkoutSessionId: q.bundleId }, include: { routeSteps: true } });
      expect(job.status).toBe('ON_HOLD');
      expect(job.notes).toMatch(/Paid 10\.00 but the bundle was quoted at 4000\.00/);
      expect(job.centerMerchantStockId).toBe(stone.ownMarkup);
      expect(job.routeSteps.map((s) => s.stage)).not.toContain('STONE_PROCUREMENT');
      expect((await db.customMerchantStock.findUniqueOrThrow({ where: { id: stone.ownMarkup } })).quantity).toBe(1);
    });

    it('prepares a native-cart item and matches its order by variant id', async () => {
      const q = await quote({ settingVariantId: ids.ovalVariant, diamondId: stone.big });
      const cartItem = (token: string) =>
        app.inject({ method: 'POST', url: '/api/v1/cart-item', headers: { 'x-api-key': PK, origin: ORIGIN }, payload: { token } });
      const before = platformCalls.length;
      const res = await cartItem(q.token);
      expect(res.statusCode).toBe(200);
      const item = res.json();
      expect(item).toMatchObject({ bundleId: q.bundleId, platform: 'SHOPIFY', quantity: 1 });
      expect(item.purchasableId).toMatch(/^9\d{3}$/);
      expect(item.properties).toMatchObject({ Metal: '14K White Gold', _bundle_id: q.bundleId });

      const [pubs, set, publish] = platformCalls.slice(before).map((c) => c.body);
      expect(pubs.query).toContain('publications');
      expect(set.variables.input).toMatchObject({ status: 'UNLISTED', variants: [{ price: '13700.00' }] });
      expect(publish.variables).toMatchObject({ input: [{ publicationId: 'gid://shopify/Publication/1' }] });

      const stored = await db.checkoutSession.findUniqueOrThrow({ where: { id: q.bundleId } });
      expect(stored.externalProductId).toMatch(/^gid:\/\/shopify\/Product\/\d+$/); // kept so the worker can delete it

      const calls = platformCalls.length;
      expect((await cartItem(q.token)).json().purchasableId).toBe(item.purchasableId); // retry makes no new product
      expect(platformCalls.length).toBe(calls);

      // the paid order carries no bundle property here; the variant id identifies it
      const paid = await webhook({
        id: 5100,
        currency: 'USD',
        line_items: [{ id: 51000, variant_id: Number(item.purchasableId), price: '13700.00', quantity: 1, properties: [] }],
      });
      expect(paid.json().castingOrders).toHaveLength(1);
      const job = await db.castingOrder.findUniqueOrThrow({ where: { checkoutSessionId: q.bundleId } });
      expect(job).toMatchObject({ status: 'CONFIRMED', centerDiamondId: stone.big });
    });

    it('prices a ring or band designed in the 3D builders on the server and makes it a job bag when paid', async () => {
      // @ts-expect-error plain JavaScript module without type declarations
      const ringEngine = await import('../../ring-lab/configurator/engine/ring.mjs');
      // @ts-expect-error plain JavaScript module without type declarations
      const pricing = await import('../../ring-lab/configurator/engine/pricing.mjs');
      const custom = (payload: object) =>
        app.inject({ method: 'POST', url: '/api/v1/custom/cart-item', headers: { 'x-api-key': PK, origin: ORIGIN }, payload });
      const design = { shape: 'oval', carat: 1.5, head: 'halo', shank: 'pave', headMetal: 'yellow', shankMetal: 'yellow', size: 6.5, price: 1, total: 1 };
      const expected = pricing.priceRing(ringEngine.buildRing(design).specs).total;

      const res = await custom({ kind: 'ring', design });
      expect(res.statusCode).toBe(200);
      const item = res.json();
      // The server's price from the builders' own price list; the browser's "price" is ignored.
      expect(item.price).toEqual({ amount: expected.toFixed(2), currency: 'USD' });
      expect(item.title).toMatch(/^Custom ring: 1\.50 ct Oval Halo in 14k Yellow gold/);
      expect(item.properties).toMatchObject({ Head: 'Halo', 'Ring size': 'US 6.5', _bundle_id: item.bundleId });
      expect(item.purchasableId).toMatch(/^9\d{3}$/);
      const session = await db.checkoutSession.findUniqueOrThrow({ where: { id: item.bundleId } });
      expect(session).toMatchObject({ settingVariantId: null, stoneId: null, status: 'OPEN' });
      expect((session.customDesign as { design: Record<string, unknown> }).design).not.toHaveProperty('price');

      // Something the builder would not make is refused, and nothing is created.
      const before = await db.checkoutSession.count();
      expect((await custom({ kind: 'ring', design: { shape: 'triangle' } })).statusCode).toBe(422);
      expect((await custom({ kind: 'band', design: { engraving: '<script>' } })).statusCode).toBe(422);
      expect(await db.checkoutSession.count()).toBe(before);

      const band = (await custom({ kind: 'band', design: { width: 4, metal: 'rose', engraving: 'Always' } })).json();
      expect(band.title).toMatch(/^Wedding band: 4\.0 mm .* in 14k Rose gold/);
      expect(band.properties).toMatchObject({ Engraving: 'Always', 'Ring size': 'EU 52' });

      const paid = await webhook({
        id: 7001, name: '#7001', currency: 'USD', customer: { id: 9 },
        line_items: [
          { id: 70010, variant_id: Number(item.purchasableId), price: item.price.amount, quantity: 1, properties: [] },
          { id: 70011, variant_id: Number(band.purchasableId), price: band.price.amount, quantity: 1, properties: [] },
        ],
      });
      expect(paid.json().castingOrders).toHaveLength(2);
      const ringJob = await db.castingOrder.findUniqueOrThrow({ where: { checkoutSessionId: item.bundleId }, include: { routeSteps: true } });
      expect(ringJob).toMatchObject({ status: 'CONFIRMED', settingVariantId: null, metal: 'YELLOW_GOLD_14K', cadId: null });
      expect(ringJob.retailTotal.toFixed(2)).toBe(expected.toFixed(2));
      expect(ringJob.routeSteps.map((s) => s.stage)).toContain('STONE_SETTING');
      const bandJob = await db.castingOrder.findUniqueOrThrow({ where: { checkoutSessionId: band.bundleId }, include: { routeSteps: true } });
      expect(bandJob).toMatchObject({ metal: 'ROSE_GOLD_14K', engraving: 'Always' });
      expect(bandJob.routeSteps.map((s) => s.stage)).toEqual(expect.arrayContaining(['ENGRAVING']));
      expect(bandJob.routeSteps.map((s) => s.stage)).not.toContain('STONE_PROCUREMENT');
      await db.castingOrder.deleteMany({ where: { checkoutSessionId: { in: [item.bundleId, band.bundleId] } } });
    });

    it('serves the 3D builders and the viewer, and only them', async () => {
      const page = await app.inject({ method: 'GET', url: '/builder/ring-builder.html' });
      expect(page.statusCode).toBe(200);
      expect(page.body).toMatch(/^<!doctype html>/);
      const ring = await app.inject({ method: 'GET', url: '/builder/engine/ring.mjs' });
      expect(ring.headers['content-type']).toMatch(/javascript/);
      // Checked on every visit, so a deploy reaches everyone at once; unchanged files are a 304.
      expect(ring.headers['cache-control']).toBe('no-cache');
      expect(page.headers['cache-control']).toBe('no-cache');
      const again = await app.inject({ method: 'GET', url: '/builder/engine/ring.mjs', headers: { 'if-none-match': String(ring.headers.etag) } });
      expect(again.statusCode).toBe(304);
      // The viewer draws settings with a live design: their photos, 360° and 3D.
      expect((await app.inject({ method: 'GET', url: '/builder/viewer.html' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/builder/README.md' })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/builder/engine/..%2Fring-builder.html' })).statusCode).toBe(404);
    });

    it('rejects bad signatures and ignores unpaid or unrelated orders', async () => {
      expect((await webhook(order(6001, randomUUID(), '1.00'), { secret: 'wrong' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: `/webhooks/shopify/${randomUUID()}`, payload: '{}' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: `/webhooks/wix/${tenantId}`, payload: 'x' })).statusCode).toBe(401); // wrong platform for this tenant
      const unpaid = await webhook(order(6002, randomUUID(), '1.00'), { topic: 'orders/create' });
      expect(unpaid.json()).toEqual({ received: true, handled: false });
      const unrelated = await webhook(order(6003, randomUUID(), '1.00'));
      expect(unrelated.json()).toMatchObject({ handled: true, castingOrders: [] });
      expect(await db.castingOrder.count()).toBe(3);
    });

    it("answers WooCommerce's unsigned ping for a new webhook, and nothing else unsigned", async () => {
      const woo = await db.tenant.create({ data: { name: 'Woo Jewelers', slug: 'woo-ping', platformType: 'WOOCOMMERCE' } });
      const ping = (id: string, payload: string) =>
        app.inject({ method: 'POST', url: `/webhooks/woocommerce/${id}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload });
      const ok = await ping(woo.id, 'webhook_id=42');
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ received: true, handled: false });
      expect((await ping(woo.id, '{"id":1,"status":"processing"}')).statusCode).toBe(401); // an order must be signed
      expect((await ping(randomUUID(), 'webhook_id=42')).statusCode).toBe(401); // no such store
      expect((await ping(tenantId, 'webhook_id=42')).statusCode).toBe(401); // a Shopify store
      await db.tenant.delete({ where: { id: woo.id } });
    });
  });

  describe('Shopify App Proxy', () => {
    const SHOP = 'example.myshopify.com';
    /** Build a URL the way Shopify's proxy would: original params plus its own, signed. */
    const proxied = (path: string, params: Record<string, string> = {}, opts: { secret?: string; shop?: string; age?: number } = {}) => {
      const query: Record<string, string> = {
        ...params,
        shop: opts.shop ?? SHOP,
        path_prefix: '/apps/ring-builder',
        timestamp: String(Math.floor(Date.now() / 1000) - (opts.age ?? 0)),
        logged_in_customer_id: '',
      };
      query.signature = shopifyProxySignature(query, opts.secret ?? 'app-level-secret');
      return `/shopify/proxy${path}?${new URLSearchParams(query)}`;
    };

    it('signs the way Shopify documents: sorted key=value pairs, no separator', () => {
      const query = { shop: 'x.myshopify.com', path_prefix: '/apps/a', timestamp: '1700000000', extra: ['1', '2'] };
      const expected = createHmac('sha256', 's')
        .update('extra=1,2path_prefix=/apps/ashop=x.myshopify.comtimestamp=1700000000')
        .digest('hex');
      expect(shopifyProxySignature({ ...query, signature: 'ignored' }, 's')).toBe(expected);
    });

    it('matches the official library for every query the widget sends', () => {
      // @shopify/shopify-api sorts by key (stringifyQueryForAppProxy); we sort the pairs.
      // The two orders agree for all parameter names this API uses.
      const official = (query: Record<string, string>, secret: string) =>
        createHmac('sha256', secret)
          .update(
            Object.entries(query)
              .sort(([a], [b]) => a.localeCompare(b))
              .reduce((acc, [k, v]) => `${acc}${k}=${v}`, ''),
          )
          .digest('hex');
      const params = {
        shape: 'ROUND,OVAL', origin: 'NATURAL', caratMin: '0.5', caratMax: '3', priceMin: '100', priceMax: '9000',
        cut: 'IDEAL', clarity: 'VS1,VS2', color: 'D,E', lab: 'GIA', inventory: 'FEED', sort: 'price_asc', page: '2', limit: '24',
        metal: 'PLATINUM_950', style: 'HALO', carat: '1.2',
        shop: 'x.myshopify.com', path_prefix: '/apps/ring-builder', timestamp: '1700000000', logged_in_customer_id: '',
      };
      expect(shopifyProxySignature(params, 's3cret')).toBe(official(params, 's3cret'));
    });

    it('accepts a signature made with either sort order when the two differ', () => {
      // "sort2" sorts before "sort" as a pair ("2" is below "=") but after it as a key.
      const query = { sort: 'a', sort2: 'b', shop: 'x.myshopify.com', timestamp: String(Math.floor(Date.now() / 1000)) };
      const sign = (message: string) => createHmac('sha256', 's').update(message).digest('hex');
      const byPair = sign(`shop=x.myshopify.comsort2=bsort=atimestamp=${query.timestamp}`);
      const byKey = sign(`shop=x.myshopify.comsort=asort2=btimestamp=${query.timestamp}`);
      expect(byPair).not.toBe(byKey);
      expect(verifyShopifyProxy({ ...query, signature: byPair }, ['s'])).toBe(true);
      expect(verifyShopifyProxy({ ...query, signature: byKey }, ['s'])).toBe(true);
      expect(verifyShopifyProxy({ ...query, signature: sign('something else') }, ['s'])).toBe(false);
    });

    it('returns Liquid that places the widget in the theme, with no iframe and no API key', async () => {
      const res = await app.inject({ url: proxied('') });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/^application\/liquid/);
      expect(res.body).toContain('<jewelry-configurator');
      expect(res.body).toContain('api-base="/apps/ring-builder"');
      expect(res.body).toContain('platform="shopify"');
      expect(res.body).toMatch(/<script src="http:\/\/localhost(:80)?\/widget\/jewelry-configurator\.js" defer><\/script>/);
      expect(res.body).toContain('{{ request.locale.iso_code | escape }}');
      expect(res.body).not.toMatch(/iframe|api-key|pk_|sk_/);
    });

    it('accepts the app secret or the store’s own stored secret, and nothing else', async () => {
      expect((await app.inject({ url: proxied('', {}, { secret: WEBHOOK_SECRET }) })).statusCode).toBe(200);
      expect((await app.inject({ url: proxied('', {}, { secret: 'wrong' }) })).statusCode).toBe(401);
      expect((await app.inject({ url: proxied('', {}, { age: 3600 }) })).statusCode).toBe(401);
      expect((await app.inject({ url: '/shopify/proxy?shop=example.myshopify.com' })).statusCode).toBe(401);
      expect((await app.inject({ url: proxied('', {}, { shop: 'evil.example.com' }) })).statusCode).toBe(401);
      // a parameter changed after signing
      expect((await app.inject({ url: proxied('').replace('ring-builder', 'other') })).statusCode).toBe(401);
    });

    it('shows a plain message for a store that is not onboarded', async () => {
      const res = await app.inject({ url: proxied('', {}, { shop: 'stranger.myshopify.com' }) });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('not available for this store');
      expect(res.body).not.toContain('jewelry-configurator');
    });

    it('serves the storefront API through the proxy without an API key', async () => {
      const settings = await app.inject({ url: proxied('/api/v1/settings', { metal: 'PLATINUM_950' }) });
      expect(settings.statusCode).toBe(200);
      expect((settings.json().data as { name: string }[]).map((s) => s.name)).toEqual(['Classic Solitaire', 'Round Halo']);

      const diamonds = await app.inject({ url: proxied('/api/v1/diamonds', { shape: 'OVAL', inventory: 'MERCHANT' }) });
      expect(diamonds.statusCode).toBe(200);
      expect(diamonds.json().data).toHaveLength(1);

      const bundle = await app.inject({
        method: 'POST',
        url: proxied('/api/v1/bundle'),
        payload: { settingVariantId: ids.ovalVariant, diamondId: stone.small, ringSize: 6 },
      });
      expect(bundle.statusCode).toBe(200);
      expect(bundle.json().lineItem.price.amount).toBe('2500.00');

      expect((await app.inject({ url: proxied('/api/v1/settings', {}, { secret: 'wrong' }) })).statusCode).toBe(401);
      const stranger = await app.inject({ url: proxied('/api/v1/settings', {}, { shop: 'stranger.myshopify.com' }) });
      expect(stranger.statusCode).toBe(403);
      expect(stranger.json().error.code).toBe('store_not_connected');
      // the unsigned API still requires a key
      expect((await app.inject({ url: '/api/v1/settings' })).statusCode).toBe(401);
    });

    it('serves the widget script with caching headers', async () => {
      const res = await app.inject({ url: '/widget/jewelry-configurator.js' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/javascript/);
      expect(res.body).toBe('console.log("widget");');
      const again = await app.inject({ url: '/widget/jewelry-configurator.js', headers: { 'if-none-match': String(res.headers.etag) } });
      expect(again.statusCode).toBe(304);
    });
  });

  describe('rate limiting', () => {
    it('returns 429 past the per-minute limit', async () => {
      const limited = await buildServer({
        db,
        cache: new MemoryCache(),
        logger: false,
        config: loadConfig({ NODE_ENV: 'test', BUNDLE_SIGNING_SECRET: SECRET, RATE_LIMIT_PER_MINUTE: '3' }),
      });
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        codes.push((await limited.inject({ url: '/api/v1/settings', headers: { 'x-api-key': SK } })).statusCode);
      }
      // unauthenticated guesses are throttled as well
      const guesses: number[] = [];
      for (let i = 0; i < 5; i++) {
        guesses.push((await limited.inject({ url: '/api/v1/settings', headers: { 'x-api-key': 'guess' } })).statusCode);
      }
      await limited.close();
      expect(codes).toEqual([200, 200, 200, 429, 429]);
      expect(guesses).toEqual([401, 401, 401, 429, 429]);
    });
  });
});
