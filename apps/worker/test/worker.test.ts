/**
 * Worker jobs against a real Postgres. Skipped unless TEST_DATABASE_URL is set
 * (see apps/api/test/api.test.ts for how to prepare the database).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@jewelry/db';
import { encryptJson, parseEncryptionKey } from '@jewelry/platforms';
import { MemoryCache, inventoryEpoch } from '@jewelry/shared/cache';
import { loadConfig } from '../src/config';
import { runCartCleanup } from '../src/jobs/cartCleanup';
import { NIVODA_PROGRESS_KEY, runFeedSync } from '../src/jobs/feedSync';
import { runMetalPrices } from '../src/jobs/metalPrices';
import { MAX_ATTEMPTS, runPlatformCharges } from '../src/jobs/platformCharges';
import { runSupplierHolds } from '../src/jobs/supplierHolds';

const url = process.env.TEST_DATABASE_URL;
const KEY = parseEncryptionKey('cd'.repeat(32));
const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('worker settings', () => {
  it('reads the Nivoda account, keeps 30 seconds between requests by default and ignores empty settings', () => {
    expect(loadConfig({}).nivoda).toBeNull();
    const c = loadConfig({ NIVODA_USERNAME: 'u', NIVODA_PASSWORD: 'p', NIVODA_ENDPOINT: '', METAL_PRICE_PROVIDER: '' });
    expect(c.nivoda).toEqual({ username: 'u', password: 'p', endpoint: undefined, priceUnit: 'cents', requestGapMs: 30_000 });
    expect(c.metalPrices).toBeNull();
    expect(loadConfig({ NIVODA_USERNAME: 'u', NIVODA_PASSWORD: 'p', NIVODA_REQUEST_GAP_SECONDS: '0' }).nivoda?.requestGapMs).toBe(0);
    expect(() => loadConfig({ NIVODA_REQUEST_GAP_SECONDS: '-1' })).toThrow(/NIVODA_REQUEST_GAP_SECONDS/);
  });

  it('skips only the metal prices when the price service has no key yet, so the other jobs still run', async () => {
    const source = loadConfig({ METAL_PRICE_PROVIDER: 'metalpriceapi', METAL_PRICE_API_KEY: '' }).metalPrices;
    expect(source).toEqual({ provider: 'metalpriceapi', apiKey: '' });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const fetchSpy = vi.fn();
    const db = {} as unknown as PrismaClient;
    expect(await runMetalPrices({ db, source, log, fetch: fetchSpy })).toEqual({ saved: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('METAL_PRICE_API_KEY is not set'));
  });
});

describe.skipIf(!url)('worker jobs', () => {
  let db: PrismaClient;
  let tenantId: string;
  let variantId: string;

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    await db.$executeRawUnsafe(
      'TRUNCATE "tenants", "diamond_cache", "virtual_settings", "casting_vendors", "custom_merchant_stock" RESTART IDENTITY CASCADE',
    );
    const tenant = await db.tenant.create({
      data: {
        name: 'Worker Test',
        slug: 'worker-test',
        platformType: 'WOOCOMMERCE',
        subscriptionStatus: 'ACTIVE',
        platformCredentialsEnc: encryptJson(
          { siteUrl: 'https://shop.example.com', consumerKey: 'ck', consumerSecret: 'cs', placeholderProductId: 1 },
          KEY,
        ),
      },
    });
    tenantId = tenant.id;
    const setting = await db.virtualSetting.create({
      data: {
        sku: 'W-1',
        name: 'Worker Setting',
        style: 'SOLITAIRE',
        compatibleShapes: ['ROUND'],
        centerCaratMin: '0.5',
        centerCaratMax: '3',
        cadId: 'CAD-W',
        variants: { create: { metal: 'PLATINUM_950', castingCost: '500' } },
      },
      include: { variants: true },
    });
    variantId = setting.variants[0]!.id;
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const session = (over: { status?: 'OPEN' | 'ORDERED' | 'EXPIRED'; expiresAt?: Date; externalProductId?: string | null }) =>
    db.checkoutSession.create({
      data: {
        id: randomUUID(),
        tenantId,
        platform: 'WOOCOMMERCE',
        settingVariantId: variantId,
        stoneSource: 'FEED',
        stoneId: randomUUID(),
        ringSize: '6',
        settingPrice: '1000',
        stonePrice: '2000',
        total: '3000',
        currency: 'USD',
        expiresAt: new Date(Date.now() + 86_400_000),
        ...over,
      },
    });

  describe('cart cleanup', () => {
    it('expires stale sessions and deletes products that are no longer needed', async () => {
      const longAgo = new Date(Date.now() - 86_400_000);
      const live = await session({ externalProductId: '101' }); // still shoppable
      const stale = await session({ externalProductId: '102', expiresAt: longAgo });
      const ordered = await session({ externalProductId: '103', status: 'ORDERED' });
      const justOrdered = await session({ externalProductId: '104', status: 'ORDERED' });
      const failing = await session({ externalProductId: '105', expiresAt: longAgo });
      const gone = await session({ externalProductId: '106', expiresAt: longAgo }); // already deleted on the store
      const hosted = await session({ expiresAt: longAgo }); // hosted checkout: no product
      // "ordered" was paid two hours ago; "justOrdered" a moment ago
      await db.$executeRaw`UPDATE "checkout_sessions" SET "updatedAt" = now() - interval '2 hours' WHERE "id" = ${ordered.id}::uuid`;

      const deleted: string[] = [];
      const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const id = String(input).match(/products\/(\d+)\?force=true$/)?.[1];
        expect(init?.method).toBe('DELETE');
        if (id === '105') return json({ message: 'boom' }, 500);
        if (id === '106') return json({ code: 'woocommerce_rest_product_invalid_id' }, 404);
        deleted.push(id!);
        return json({ id: Number(id) });
      });

      const result = await runCartCleanup({ db, credentialsKey: KEY, log: quiet, http: { fetch: fetchMock as typeof fetch } });

      expect(result).toEqual({ expired: 4, productsDeleted: 3, productsFailed: 1 });
      expect(deleted.sort()).toEqual(['102', '103']);
      const state = async (id: string) => {
        const s = await db.checkoutSession.findUniqueOrThrow({ where: { id } });
        return [s.status, s.productDeletedAt !== null];
      };
      expect(await state(live.id)).toEqual(['OPEN', false]);
      expect(await state(stale.id)).toEqual(['EXPIRED', true]);
      expect(await state(ordered.id)).toEqual(['ORDERED', true]);
      expect(await state(justOrdered.id)).toEqual(['ORDERED', false]);
      expect(await state(failing.id)).toEqual(['EXPIRED', false]); // retried next run
      expect(await state(gone.id)).toEqual(['EXPIRED', true]);
      expect(await state(hosted.id)).toEqual(['EXPIRED', false]);

      // a second run only retries the failure
      fetchMock.mockClear();
      const again = await runCartCleanup({ db, credentialsKey: KEY, log: quiet, http: { fetch: fetchMock as typeof fetch } });
      expect(again).toEqual({ expired: 0, productsDeleted: 0, productsFailed: 1 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('still expires sessions when products cannot be removed', async () => {
      const stale = await session({ externalProductId: '201', expiresAt: new Date(Date.now() - 1000) });
      const result = await runCartCleanup({ db, credentialsKey: null, log: quiet });
      expect(result).toEqual({ expired: 1, productsDeleted: 0, productsFailed: 0 });
      expect((await db.checkoutSession.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe('EXPIRED');
    });
  });

  describe('feed sync', () => {
    const nivodaItem = (n: number, price: number) => ({
      id: `offer-${n}`,
      price,
      diamond: {
        id: `nv-${n}`,
        availability: 'AVAILABLE',
        image: `https://cdn.example.com/${n}.jpg`,
        certificate: { lab: 'GIA', shape: 'ROUND', certNumber: `GIA ${5000 + n}`, carats: 1 + n / 10, color: 'F', clarity: 'VS1', cut: 'EX' },
      },
    });
    const nivoda = (natural: unknown[], lab: unknown[]) =>
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const query = JSON.parse(String(init?.body)).query as string;
        if (query.includes('authenticate')) return json({ data: { authenticate: { username_and_password: { token: 't' } } } });
        const items = query.includes('labgrown: true') ? lab : natural;
        return json({ data: { as: { diamonds_by_query: { total_count: items.length, items } } } });
      });
    const run = (cache: MemoryCache, fetchMock: ReturnType<typeof nivoda>) =>
      runFeedSync({ db, cache, log: quiet, nivoda: { username: 'u', password: 'p', fetch: fetchMock as typeof fetch, sleep: async () => {} } });

    it('loads the feed, keeps ordered stones on hold, withdraws missing ones and drops cached searches', async () => {
      const cache = new MemoryCache();
      const first = await run(cache, nivoda([nivodaItem(1, 500000), nivodaItem(2, 600000)], [nivodaItem(3, 90000)]));
      expect(first).toMatchObject({ upserted: 3, rejected: 0, markedUnavailable: 0 });
      const epoch = await inventoryEpoch(cache);
      expect(epoch).not.toBe('0');

      const stone = await db.diamondCache.findUniqueOrThrow({ where: { source_sourceStockId: { source: 'NIVODA', sourceStockId: 'nv-1' } } });
      expect(stone).toMatchObject({ origin: 'NATURAL', certificateNumber: '5001', availability: 'AVAILABLE' });
      expect(stone.wholesalePrice.toFixed(2)).toBe('5000.00');

      // a customer orders nv-1
      await db.diamondCache.update({ where: { id: stone.id }, data: { availability: 'ON_HOLD' } });
      await db.castingOrder.create({
        data: {
          tenantId,
          jobBagNumber: 'JB-TEST-000001',
          status: 'CONFIRMED',
          externalOrderId: 'o-1',
          settingVariantId: variantId,
          metal: 'PLATINUM_950',
          cadId: 'CAD-W',
          ringSize: '6',
          centerDiamondId: stone.id,
          centerStoneSnapshot: {},
          castingCost: '500',
          stoneCost: '5000',
          retailTotal: '9000',
        },
      });

      // next sync: Nivoda still lists nv-1 as available, and nv-2 has gone
      const second = await run(cache, nivoda([nivodaItem(1, 510000)], [nivodaItem(3, 90000)]));
      expect(second).toMatchObject({ upserted: 2, markedUnavailable: 1 });
      const availability = async (id: string) =>
        (await db.diamondCache.findUniqueOrThrow({ where: { source_sourceStockId: { source: 'NIVODA', sourceStockId: id } } })).availability;
      expect(await availability('nv-1')).toBe('ON_HOLD');
      expect(await availability('nv-2')).toBe('UNAVAILABLE');
      expect(await availability('nv-3')).toBe('AVAILABLE');
      expect(await inventoryEpoch(cache)).not.toBe(epoch);
    });

    it('reserves confirmed Nivoda stones and puts refused ones on hold for review', async () => {
      const order = async (n: number, stockId: string, status: 'CONFIRMED' | 'ON_HOLD' = 'CONFIRMED') => {
        const d = await db.diamondCache.create({
          data: { source: 'NIVODA', sourceStockId: stockId, origin: 'NATURAL', shape: 'ROUND', carat: '1', wholesalePrice: '1000', pricePerCarat: '1000', availability: 'ON_HOLD' },
        });
        return db.castingOrder.create({
          data: {
            tenantId, jobBagNumber: `JB-HOLD-${n}`, status, externalOrderId: `h-${n}`, settingVariantId: variantId, metal: 'PLATINUM_950',
            cadId: 'CAD-W', ringSize: '6', centerDiamondId: d.id, centerStoneSnapshot: {}, castingCost: '500', stoneCost: '1000', retailTotal: '3000',
          },
        });
      };
      const ok = await order(1, 'aaaaaaaa-1111-4111-8111-111111111111');
      const refused = await order(2, 'bbbbbbbb-2222-4222-8222-222222222222');
      const flaky = await order(3, 'cccccccc-3333-4333-8333-333333333333');
      const review = await order(4, 'dddddddd-4444-4444-8444-444444444444', 'ON_HOLD');
      await db.castingOrder.updateMany({ where: { jobBagNumber: 'JB-TEST-000001' }, data: { supplierHoldAttemptedAt: new Date() } });

      // Nivoda holds a stone by its current offer id, looked up from the diamond id first.
      const asked: string[] = [];
      const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const query = JSON.parse(String(init?.body)).query as string;
        if (query.includes('authenticate')) return json({ data: { authenticate: { username_and_password: { token: 't' } } } });
        const lookup = query.match(/get_diamond_by_id\(diamond_id: "([^"]+)"\)/);
        if (lookup) return json({ data: { as: { get_diamond_by_id: { id: `offer-${lookup[1]}`, diamond: { availability: 'AVAILABLE' } } } } });
        const id = query.match(/ProductId: "offer-([^"]+)"/)![1]!;
        asked.push(id);
        if (id.startsWith('bbbb')) return json({ data: { as: { create_hold: { id: 'hold-b', denied: true, until: null } } } });
        if (id.startsWith('cccc')) return json({ errors: [{ message: 'Something went wrong' }] });
        return json({ data: { as: { create_hold: { id: 'hold-a', denied: false, until: '2026-12-01T00:00:00.000Z' } } } });
      });
      const deps = { db, log: quiet, nivoda: { username: 'u', password: 'p', fetch: fetchMock as typeof fetch, sleep: async () => {} } };

      expect(await runSupplierHolds({ ...deps, enabled: false })).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      expect(await runSupplierHolds({ ...deps, enabled: true })).toEqual({ held: 1, denied: 1, failed: 1 });
      expect(asked.sort()).toEqual(['aaaaaaaa-1111-4111-8111-111111111111', 'bbbbbbbb-2222-4222-8222-222222222222', 'cccccccc-3333-4333-8333-333333333333']);
      const get = (id: string) => db.castingOrder.findUniqueOrThrow({ where: { id } });
      expect(await get(ok.id)).toMatchObject({ status: 'CONFIRMED', supplierHoldId: 'hold-a', supplierHoldUntil: new Date('2026-12-01T00:00:00.000Z') });
      const r = await get(refused.id);
      expect(r).toMatchObject({ status: 'ON_HOLD', supplierHoldId: null });
      expect(r.notes).toMatch(/Nivoda declined/);
      expect((await get(flaky.id)).supplierHoldAttemptedAt).toBeNull(); // retried next run
      expect((await get(review.id)).supplierHoldAttemptedAt).toBeNull(); // waiting for a person, not touched

      asked.length = 0;
      expect(await runSupplierHolds({ ...deps, enabled: true })).toEqual({ held: 0, denied: 0, failed: 1 });
      expect(asked).toEqual(['cccccccc-3333-4333-8333-333333333333']);
    });

    it('does nothing without Nivoda credentials', async () => {
      expect(await runFeedSync({ db, cache: new MemoryCache(), log: quiet, nivoda: null })).toBeNull();
    });

    it('carries on a run cut short by a restart, and forgets it once finished', async () => {
      await db.appState.deleteMany();
      const asked: string[] = [];
      // Two natural stones and one lab-grown, a page each; the first run fails on the second page.
      const answer = (fail: boolean) =>
        vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
          const query = JSON.parse(String(init?.body)).query as string;
          if (query.includes('authenticate')) return json({ data: { authenticate: { username_and_password: { token: 't' } } } });
          if (query.includes('diamonds_by_query_count')) return json({ data: { as: { diamonds_by_query_count: 1 } } });
          const lab = query.includes('labgrown: true');
          const offset = Number(query.match(/offset: (\d+)/)![1]);
          asked.push(`${lab ? 'lab' : 'natural'}@${offset}`);
          if (!lab && offset === 1 && fail) return json({ errors: [{ message: 'Internal error' }] });
          const items = lab ? (offset === 0 ? [nivodaItem(23, 90000)] : []) : [nivodaItem(21 + offset, 500000)];
          return json({ data: { as: { diamonds_by_query: { total_count: lab ? 1 : 2, items } } } });
        });
      const sync = (fail: boolean) =>
        runFeedSync({ db, cache: new MemoryCache(), log: quiet, nivoda: { username: 'u', password: 'p', pageSize: 1, fetch: answer(fail) as typeof fetch, sleep: async () => {} } });

      await expect(sync(true)).rejects.toThrow(/Internal error/);
      const noted = await db.appState.findUniqueOrThrow({ where: { key: NIVODA_PROGRESS_KEY } });
      expect(noted.value).toMatchObject({ origin: 'NATURAL', offset: 1, fetched: 1 });

      asked.length = 0;
      const result = await sync(false);
      expect(asked).toEqual(['natural@1', 'lab@0', 'lab@1']);
      expect(result).toMatchObject({ fetched: 3, upserted: 3, syncRunId: (noted.value as { syncRunId: string }).syncRunId });
      expect(await db.appState.findUnique({ where: { key: NIVODA_PROGRESS_KEY } })).toBeNull();
    });
  });

  describe('metal prices', () => {
    const latest = async (metal: 'GOLD' | 'PLATINUM' | 'PALLADIUM' | 'SILVER') =>
      (await db.metalPrice.findFirst({ where: { metal }, orderBy: { fetchedAt: 'desc' } }))?.usdPerOunce.toNumber();

    it('saves the day\'s prices from metalpriceapi, per ounce', async () => {
      await db.metalPrice.deleteMany();
      const fetchMock = vi.fn(async (url: string) => {
        expect(url).toMatch(/^https:\/\/api\.metalpriceapi\.com\/v1\/latest\?api_key=key-1&base=USD&currencies=XAU%2CXPT%2CXPD%2CXAG$/);
        // USDXAU: dollars per ounce; XAG alone: ounces per dollar.
        return json({ success: true, base: 'USD', rates: { USDXAU: 2431.5, USDXPT: 980.25, USDXPD: 1012, XAG: 1 / 30.5 } });
      });
      const r = await runMetalPrices({ db, log: quiet, source: { provider: 'metalpriceapi', apiKey: 'key-1' }, fetch: fetchMock as unknown as typeof fetch });
      expect(r.saved).toEqual(['GOLD', 'PLATINUM', 'PALLADIUM', 'SILVER']);
      expect(await latest('GOLD')).toBe(2431.5);
      expect(await latest('SILVER')).toBeCloseTo(30.5, 3);
    });

    it('asks a price service at most every 20 hours, however often the worker starts', async () => {
      const fetchMock = vi.fn(async () => json({ success: true, base: 'USD', rates: { USDXAU: 2440, USDXPT: 990, USDXPD: 1000, USDXAG: 31 } }));
      const source = { provider: 'metalpriceapi' as const, apiKey: 'key-1' };
      expect(await runMetalPrices({ db, log: quiet, source, fetch: fetchMock as unknown as typeof fetch })).toEqual({ saved: [] });
      expect(fetchMock).not.toHaveBeenCalled();
      const later = Date.now() + 21 * 3_600_000;
      expect((await runMetalPrices({ db, log: quiet, source, fetch: fetchMock as unknown as typeof fetch, now: () => later })).saved).toHaveLength(4);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('asks goldapi for each metal with the key in its header', async () => {
      const asked: string[] = [];
      const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        asked.push(url);
        expect((init.headers as Record<string, string>)['x-access-token']).toBe('goldapi-key');
        return json({ price: url.includes('XAU') ? 2500 : url.includes('XAG') ? 31 : 1000 });
      });
      const r = await runMetalPrices({ db, log: quiet, source: { provider: 'goldapi', apiKey: 'goldapi-key' }, fetch: fetchMock as unknown as typeof fetch });
      expect(asked).toEqual(['XAU', 'XPT', 'XPD', 'XAG'].map((m) => `https://www.goldapi.io/api/${m}/USD`));
      expect(r.saved).toHaveLength(4);
      expect(await latest('GOLD')).toBe(2500);
    });

    it('refuses a price no metal has, so a unit mix-up never prices a ring', async () => {
      const warn = vi.fn();
      const r = await runMetalPrices({ db, log: { ...quiet, warn }, source: { provider: 'manual', prices: { GOLD: 78.1, PLATINUM: 990 } } });
      expect(r.saved).toEqual(['PLATINUM']);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/GOLD at 78.1/));
      expect(await latest('GOLD')).toBe(2500);
    });

    it('does nothing without a source', async () => {
      expect(await runMetalPrices({ db, log: quiet, source: null })).toEqual({ saved: [] });
    });
  });

  describe('platform charges', () => {
    const charge = (tenant: string, amount: string, kind: 'TRANSACTION_FEE' | 'MANUFACTURING' = 'TRANSACTION_FEE', currency = 'USD') =>
      db.platformCharge.create({ data: { tenantId: tenant, kind, description: `${kind} ${amount}`, basis: amount, ratePercent: 3, amount, currency } });

    it('adds each charge to the store\'s next Stripe invoice, once, and waits for stores without a subscription', async () => {
      await db.platformCharge.deleteMany();
      await db.tenant.update({ where: { id: tenantId }, data: { billingCustomerId: 'cus_123' } });
      const waitingStore = await db.tenant.create({ data: { name: 'Not Subscribed', slug: 'not-subscribed', platformType: 'WIX' } });
      const fee = await charge(tenantId, '37.50');
      const making = await charge(tenantId, '412.33', 'MANUFACTURING');
      const waiting = await charge(waitingStore.id, '9.00');
      const calls: { url: string; headers: Record<string, string>; form: URLSearchParams }[] = [];
      const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, headers: init.headers as Record<string, string>, form: new URLSearchParams(String(init.body)) });
        return json({ id: `ii_${calls.length}` });
      });
      const deps = { db, log: quiet, credentialsKey: KEY, stripe: { secretKey: 'sk_test', apiBase: 'https://api.stripe.test' }, http: { fetch: fetchMock as unknown as typeof fetch } };
      expect(await runPlatformCharges(deps)).toEqual({ billed: 2, waiting: 1, failed: 0 });

      expect(calls.map((c) => c.url)).toEqual(['https://api.stripe.test/v1/invoiceitems', 'https://api.stripe.test/v1/invoiceitems']);
      expect(calls[0]!.headers.authorization).toBe('Bearer sk_test');
      expect(calls[0]!.headers['idempotency-key']).toBe(`platform-charge-${fee.id}`);
      expect(Object.fromEntries(calls[0]!.form)).toMatchObject({ customer: 'cus_123', amount: '3750', currency: 'usd', 'metadata[platform_charge_id]': fee.id });
      expect(calls[1]!.form.get('amount')).toBe('41233');
      expect(await db.platformCharge.findUniqueOrThrow({ where: { id: making.id } })).toMatchObject({ status: 'BILLED', provider: 'STRIPE', externalId: 'ii_2' });
      const w = await db.platformCharge.findUniqueOrThrow({ where: { id: waiting.id } });
      expect(w).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect(w.lastError).toMatch(/not subscribed yet/);

      // Billed charges are never sent again.
      calls.length = 0;
      expect(await runPlatformCharges(deps)).toEqual({ billed: 0, waiting: 1, failed: 0 });
      expect(calls).toHaveLength(0);
    });

    it('charges Shopify stores through their subscription\'s usage line', async () => {
      await db.platformCharge.deleteMany();
      const shop = await db.tenant.create({
        data: {
          name: 'Shopify Store', slug: 'shopify-store', platformType: 'SHOPIFY', platformStoreId: 'ring-shop.myshopify.com', subscriptionStatus: 'ACTIVE',
          shopifyUsageLineItemId: 'gid://shopify/AppSubscriptionLineItem/77',
          platformCredentialsEnc: encryptJson({ shopDomain: 'ring-shop.myshopify.com', accessToken: 'shpat_x' }, KEY),
        },
      });
      const fee = await charge(shop.id, '12.30');
      const euros = await charge(shop.id, '5.00', 'TRANSACTION_FEE', 'EUR');
      let variables: Record<string, unknown> = {};
      const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toMatch(/^https:\/\/ring-shop\.myshopify\.com\/admin\/api\/[^/]+\/graphql\.json$/);
        const body = JSON.parse(String(init.body));
        expect(body.query).toMatch(/appUsageRecordCreate/);
        variables = body.variables;
        return json({ data: { appUsageRecordCreate: { appUsageRecord: { id: 'gid://shopify/AppUsageRecord/5' }, userErrors: [] } } });
      });
      const r = await runPlatformCharges({ db, log: quiet, credentialsKey: KEY, stripe: null, http: { fetch: fetchMock as unknown as typeof fetch } });
      expect(r.billed).toBe(1);
      expect(variables).toMatchObject({ id: 'gid://shopify/AppSubscriptionLineItem/77', price: { amount: '12.30', currencyCode: 'USD' }, key: fee.id });
      expect(await db.platformCharge.findUniqueOrThrow({ where: { id: fee.id } })).toMatchObject({ status: 'BILLED', provider: 'SHOPIFY', externalId: 'gid://shopify/AppUsageRecord/5' });
      // Shopify bills usage in the subscription's currency (USD).
      expect((await db.platformCharge.findUniqueOrThrow({ where: { id: euros.id } })).lastError).toMatch(/in USD/);
    });

    it('gives up on a charge after repeated errors, saying why', async () => {
      await db.platformCharge.deleteMany();
      const bad = await charge(tenantId, '3.00');
      const fetchMock = vi.fn(async () => json({ error: { message: 'No such customer' } }, 400));
      const deps = { db, log: quiet, credentialsKey: KEY, stripe: { secretKey: 'sk_test' }, http: { fetch: fetchMock as unknown as typeof fetch } };
      for (let i = 1; i < MAX_ATTEMPTS; i++) expect((await runPlatformCharges(deps)).failed).toBe(0);
      expect((await runPlatformCharges(deps)).failed).toBe(1);
      expect(await db.platformCharge.findUniqueOrThrow({ where: { id: bad.id } })).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS, lastError: 'Stripe: No such customer' });
    });
  });
});
