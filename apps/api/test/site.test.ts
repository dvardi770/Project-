/**
 * The store's own website (routes/site.ts): its pages, the bag's checkout for the practice store,
 * Stripe Checkout and its webhook. Skipped unless TEST_DATABASE_URL points at a migrated,
 * disposable database (see api.test.ts).
 */
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@jewelry/db';
import { DASHBOARD_ADDRESS_KEY } from '@jewelry/shared/dashboard-address';
import { practice, practiceDiamonds, showcase } from '../scripts/practice-store';
import { signBundleToken, verifyBundleToken } from '../src/common/bundleToken';
import { MemoryCache } from '../src/common/cache';
import { loadConfig } from '../src/config/env';
import { buildServer } from '../src/server';
import { GRAMS_PER_OUNCE } from '../src/services/manufacturing';
import { verifyStripeSignature } from '../src/services/stripe';

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'site-test-secret-site-test-secret-1234';
const STRIPE_KEY = 'sk_test_stand_in';
const STRIPE_WEBHOOK = 'whsec_stand_in';
const base = { NODE_ENV: 'test', BUNDLE_SIGNING_SECRET: SECRET, RATE_LIMIT_PER_MINUTE: '100000', CHECKOUT_RATE_LIMIT_PER_MINUTE: '100000' };

const stripeHeader = (body: string, secret = STRIPE_WEBHOOK, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

describe('Stripe webhook signatures', () => {
  const body = Buffer.from('{"id":"evt_1"}');
  it('accepts a fresh signature over the exact body and nothing else', () => {
    expect(verifyStripeSignature(body, stripeHeader(body.toString()), STRIPE_WEBHOOK)).toBe(true);
    expect(verifyStripeSignature(Buffer.from('{"id":"evt_2"}'), stripeHeader(body.toString()), STRIPE_WEBHOOK)).toBe(false);
    expect(verifyStripeSignature(body, stripeHeader(body.toString(), 'whsec_other'), STRIPE_WEBHOOK)).toBe(false);
    expect(verifyStripeSignature(body, stripeHeader(body.toString(), STRIPE_WEBHOOK, Math.floor(Date.now() / 1000) - 600), STRIPE_WEBHOOK)).toBe(false);
    expect(verifyStripeSignature(body, undefined, STRIPE_WEBHOOK)).toBe(false);
  });
});

describe('a demo shop', () => {
  it('takes no payments, even on a server with a Stripe key for billing', () => {
    const env = { NODE_ENV: 'test', BUNDLE_SIGNING_SECRET: SECRET, SITE_STORE: 'melore', STRIPE_SECRET_KEY: STRIPE_KEY };
    expect(loadConfig({ ...env, SITE_DEMO: 'true' }).site).toMatchObject({ store: 'melore', demo: true, stripe: null });
    expect(loadConfig(env).site).toMatchObject({ demo: false, stripe: { secretKey: STRIPE_KEY } });
  });
});

describe.skipIf(!url)("the store's own website", () => {
  let db: PrismaClient;
  let practiceSite: FastifyInstance;
  let stripeSite: FastifyInstance;
  let tenantId = '';
  const stripeCalls: { url: string; auth: string; form: URLSearchParams }[] = [];
  let variantId = '';
  let diamondIds: string[] = [];

  const api = (app: FastifyInstance, method: 'GET' | 'POST', path: string, payload?: object) =>
    app.inject({ method, url: `/site/api/v1${path}`, payload });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.$executeRawUnsafe(
      'TRUNCATE "tenants", "diamond_cache", "virtual_settings", "casting_vendors", "custom_merchant_stock" RESTART IDENTITY CASCADE',
    );
    const log = console.log;
    console.log = () => {};
    try {
      // The eight featured rings: weighing all 273 would slow every test run.
      await practice({ site: 'https://my-shop.example.com', rings: 'featured' }, db);
    } finally {
      console.log = log;
    }
    tenantId = (await db.tenant.findUniqueOrThrow({ where: { slug: 'practice' } })).id;

    practiceSite = await buildServer({ db, cache: new MemoryCache(), logger: false, config: loadConfig({ ...base, PRACTICE_SITE: 'https://my-shop.example.com' }) });
    stripeSite = await buildServer({
      db,
      cache: new MemoryCache(),
      logger: false,
      config: loadConfig({ ...base, SITE_STORE: 'practice', STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET: STRIPE_WEBHOOK, SHIP_TO_COUNTRIES: 'US,CA', MERCHANT_URL: 'dash.example.com' }),
      // Stand-in for Stripe's API.
      fetch: (async (u: string, init: RequestInit) => {
        stripeCalls.push({ url: u, auth: String((init.headers as Record<string, string>).authorization), form: new URLSearchParams(String(init.body)) });
        const n = stripeCalls.length;
        return new Response(JSON.stringify({ id: `cs_test_${n}`, url: `https://checkout.stripe.com/c/pay/cs_test_${n}` }), { status: 200 });
      }) as typeof fetch,
    });
  }, 60_000);

  afterAll(async () => {
    await practiceSite?.close();
    await stripeSite?.close();
    await db?.$disconnect();
  });

  /**
   * A ring from the shop: a setting and a diamond, priced by the server into a signed quote. Each
   * gets its own diamond: an ordered one is held for its order.
   */
  async function shopRing() {
    if (!variantId) {
      const settings = (await api(practiceSite, 'GET', '/settings')).json().data;
      variantId = settings[0].variants.find((v: { metal: string; headMetal: string | null }) => v.metal === 'WHITE_GOLD_14K' && !v.headMetal).id;
      diamondIds = (await api(practiceSite, 'GET', '/diamonds?limit=10')).json().data.map((d: { id: string }) => d.id);
    }
    const res = await api(practiceSite, 'POST', '/bundle', { settingVariantId: variantId, diamondId: diamondIds.shift(), ringSize: 6 });
    expect(res.statusCode).toBe(200);
    return res.json() as { token: string; lineItem: { title: string; price: { amount: string } } };
  }

  it('serves the pages under the brand, with the shop and both builders', async () => {
    const home = await practiceSite.inject({ method: 'GET', url: '/' });
    expect(home.statusCode).toBe(200);
    expect(home.headers['content-type']).toMatch(/text\/html/);
    expect(home.body).toContain('<title>Meloré · Fine jewellery, made to your design</title>');
    expect(home.body).toMatch(/window\.SITE = \{"brand":"Meloré".*"payments":"practice"/);
    expect(home.body).not.toMatch(/\{\{\w+\}\}/);
    const shop = (await practiceSite.inject({ method: 'GET', url: '/shop' })).body;
    expect(shop).toContain('<jewelry-configurator api-base="/site" platform="site"');
    expect(shop).toContain('<body data-page="shop">');
    expect((await practiceSite.inject({ method: 'GET', url: '/ring-builder' })).body).toContain('src="/builder/ring-builder.html?embed"');
    expect((await practiceSite.inject({ method: 'GET', url: '/band-builder' })).body).toContain('src="/builder/band-builder.html?embed"');
    expect((await practiceSite.inject({ method: 'GET', url: '/order/ML-ABCDEFGH' })).statusCode).toBe(200);

    const css = await practiceSite.inject({ method: 'GET', url: '/site/assets/site.css' });
    expect(css.statusCode).toBe(200);
    expect(css.headers['content-type']).toMatch(/text\/css/);
    expect((await practiceSite.inject({ method: 'GET', url: '/site/assets/melore-logo.png' })).headers['content-type']).toBe('image/png');
    expect((await practiceSite.inject({ method: 'GET', url: '/site/assets/..%2Flayout.html' })).statusCode).toBe(404);
    // The Merchant link goes to the dashboard once its address is set.
    expect((await stripeSite.inject({ method: 'GET', url: '/merchant' })).headers.location).toBe('https://dash.example.com');
  });

  it('links Merchant to the dashboard at the address it noted, never at Render’s internal name', async () => {
    await db.appState.deleteMany({ where: { key: DASHBOARD_ADDRESS_KEY } });
    expect((await practiceSite.inject({ method: 'GET', url: '/' })).body).toContain('<a href="/merchant" data-nav="merchant"');
    const early = await practiceSite.inject({ method: 'GET', url: '/merchant' });
    expect([early.statusCode, early.headers.location]).toEqual([200, undefined]);
    expect(early.body).toMatch(/dashboard has not started yet/);

    // The dashboard notes its public address when it starts.
    await db.appState.create({ data: { key: DASHBOARD_ADDRESS_KEY, value: { url: 'https://ring-builder-dashboard-ab12.onrender.com' } } });
    expect((await practiceSite.inject({ method: 'GET', url: '/merchant' })).headers.location).toBe('https://ring-builder-dashboard-ab12.onrender.com');

    // Render's Blueprint once set MERCHANT_URL to the dashboard's internal name, which no browser can open.
    const internal = await buildServer({
      db,
      cache: new MemoryCache(),
      logger: false,
      config: loadConfig({ ...base, PRACTICE_SITE: 'https://my-shop.example.com', MERCHANT_URL: 'ring-builder-dashboard-ab12' }),
    });
    try {
      expect((await internal.inject({ method: 'GET', url: '/' })).body).toContain('<a href="/merchant" data-nav="merchant"');
      expect((await internal.inject({ method: 'GET', url: '/merchant' })).headers.location).toBe('https://ring-builder-dashboard-ab12.onrender.com');
    } finally {
      await internal.close();
    }
    // A web address in MERCHANT_URL is linked as it is.
    expect((await stripeSite.inject({ method: 'GET', url: '/' })).body).toContain('<a href="https://dash.example.com" data-nav="merchant"');
  });

  it('runs the storefront API for its store without a key, and shows no wholesale figures', async () => {
    const res = await api(practiceSite, 'GET', '/settings');
    expect(res.statusCode).toBe(200);
    expect(res.json().data.length).toBe(8);
    expect(res.body).not.toMatch(/wholesale|castingCost|cadId|supplier/i);
  });

  it('draws the practice rings live from their designs, with the engine on this server', async () => {
    const settings = (await api(practiceSite, 'GET', '/settings')).json().data as { name: string; renders: unknown; live: { viewerUrl: string; design: Record<string, unknown> } | null }[];
    for (const s of settings) {
      expect(s.renders, s.name).toBeNull();
      expect(s.live?.viewerUrl, s.name).toMatch(/^http:\/\/[^/]+\/builder\/viewer\.html$/);
      expect(s.live?.design, s.name).toMatchObject({ head: expect.any(String), shank: expect.any(String), shape: 'round', carat: 1 });
    }
    expect(settings.find((s) => s.name === 'Three Stone')?.live?.design).toMatchObject({ head: 'three-stone', shank: 'classic' });
    const viewer = await practiceSite.inject({ method: 'GET', url: '/builder/viewer.html?studio' });
    expect(viewer.statusCode).toBe(200);
    expect(viewer.body).toContain("type: 'studio:render'");
    expect((await practiceSite.inject({ method: 'GET', url: '/builder/engine/stage.mjs' })).statusCode).toBe(200);
    // The home page's photos are drawn the same way.
    const home = (await practiceSite.inject({ method: 'GET', url: '/' })).body;
    expect(home).toContain('data-studio=');
    expect(home).not.toMatch(/netlify|data-render/i);
  });

  it('prices a design from the 3D builders without creating anything', async () => {
    const before = await db.checkoutSession.count();
    const ring = await api(practiceSite, 'POST', '/custom/quote', { kind: 'ring', design: { shape: 'oval', carat: 1.5 } });
    expect(ring.statusCode).toBe(200);
    expect(ring.json()).toMatchObject({ kind: 'ring', title: expect.stringContaining('1.50 ct Oval'), price: { currency: 'USD' } });
    expect(Number(ring.json().price.amount)).toBeGreaterThan(0);
    const band = await api(practiceSite, 'POST', '/custom/quote', { kind: 'band', design: { width: 4, size: 54 } });
    expect(band.json().properties['Ring size']).toBe('US 6.75');
    expect((await api(practiceSite, 'POST', '/custom/quote', { kind: 'ring', design: { engraving: '<script>' } })).statusCode).toBeLessThan(500);
    expect((await api(practiceSite, 'POST', '/custom/quote', { kind: 'brooch', design: {} })).statusCode).toBe(400);
    expect(await db.checkoutSession.count()).toBe(before);
  });

  it('places a practice order for the whole bag, priced again, and shows it on the order page', async () => {
    const shop = await shopRing();
    const res = await api(practiceSite, 'POST', '/bag/checkout', {
      items: [
        { type: 'bundle', token: shop.token },
        { type: 'custom', kind: 'ring', design: { shape: 'round', carat: 1 } },
        { type: 'custom', kind: 'band', design: { width: 5, size: 60, engraving: 'Always' } },
      ],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ mode: 'practice', currency: 'USD' });
    expect(body.ref).toMatch(/^ML-[0-9A-Z]{8}$/);
    expect(body.orderUrl).toBe(`/order/${body.ref}`);

    const orders = await db.castingOrder.findMany({ where: { tenantId, externalOrderId: body.ref }, orderBy: { createdAt: 'asc' } });
    expect(orders).toHaveLength(3);
    expect(orders.filter((o) => o.customDesign)).toHaveLength(2);
    const sum = orders.reduce((s, o) => s + Number(o.retailTotal), 0);
    expect(sum.toFixed(2)).toBe(body.total);

    const page = (await api(practiceSite, 'GET', `/orders/${body.ref}`)).json();
    expect(page).toMatchObject({ status: 'placed', practice: true, total: body.total });
    expect(page.items.map((i: { kind: string }) => i.kind)).toEqual(['ring', 'ring', 'band']);
    expect(page.items[0].title).toContain(shop.lineItem.title.split(' in ')[0]);
    expect(page.items[2]).toMatchObject({ ringSize: 'US 9.25', engraving: 'Always', jobBagNumber: orders[2]!.jobBagNumber });
    expect(page.items[1].ringSize).toBe('US 6');
  });

  it('re-prices a quote that expired in the bag, and refuses one it did not sign', async () => {
    const shop = await shopRing();
    const claims = verifyBundleToken(shop.token, SECRET)!;
    // An old quote at a price the store no longer charges.
    const stale = signBundleToken({ ...claims, total: '1.00', settingPrice: '0.50', stonePrice: '0.50', expiresAt: Math.floor(Date.now() / 1000) - 86_400 }, SECRET);
    const res = await api(practiceSite, 'POST', '/bag/checkout', { items: [{ type: 'bundle', token: stale }] });
    expect(res.statusCode).toBe(200);
    expect(res.json().total).toBe(Number(shop.lineItem.price.amount).toFixed(2));

    const forged = signBundleToken({ ...claims, total: '1.00' }, 'another-secret-another-secret-123456');
    const bad = await api(practiceSite, 'POST', '/bag/checkout', { items: [{ type: 'custom', kind: 'ring', design: {} }, { type: 'bundle', token: forged }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({ code: 'invalid_item', details: { item: 1 } });
  });

  it('sends the bag to Stripe Checkout and orders it when Stripe says it was paid', async () => {
    const shop = await shopRing();
    const res = await stripeSite.inject({
      method: 'POST',
      url: '/site/api/v1/bag/checkout',
      headers: { host: 'shop.example.com', 'x-forwarded-proto': 'https' },
      payload: { items: [{ type: 'bundle', token: shop.token }, { type: 'custom', kind: 'band', design: {} }] },
    });
    expect(res.statusCode).toBe(200);
    const { ref, checkoutUrl, total } = res.json();
    expect(checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    const call = stripeCalls.at(-1)!;
    expect(call.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(call.auth).toBe(`Bearer ${STRIPE_KEY}`);
    const f = call.form;
    expect(f.get('mode')).toBe('payment');
    expect(f.get('client_reference_id')).toBe(ref);
    expect(f.get('metadata[store]')).toBe(tenantId);
    expect(f.get('success_url')).toMatch(new RegExp(`/order/${ref}\\?paid=1$`));
    expect(f.get('shipping_address_collection[allowed_countries][1]')).toBe('CA');
    expect(f.get('line_items[0][price_data][unit_amount]')).toBe(String(Math.round(Number(shop.lineItem.price.amount) * 100)));
    const bundles = f.get('metadata[bundles]')!.split(',');
    expect(bundles).toHaveLength(2);

    // Nothing is ordered before payment.
    expect((await api(stripeSite, 'GET', `/orders/${ref}`)).json()).toEqual({ ref, status: 'pending' });

    const event = (type: string, paid: string, amount = Math.round(Number(total) * 100)) =>
      JSON.stringify({
        id: 'evt_1',
        type,
        data: { object: { id: 'cs_test_1', payment_status: paid, amount_total: amount, currency: 'usd', client_reference_id: ref, metadata: { store: tenantId, bundles: bundles.join(',') } } },
      });
    const hook = (body: string, signature = stripeHeader(body)) =>
      stripeSite.inject({ method: 'POST', url: '/webhooks/stripe/site', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, payload: body });

    const paid = event('checkout.session.completed', 'paid');
    expect((await hook(paid, stripeHeader(paid, 'whsec_wrong'))).statusCode).toBe(401);
    expect((await hook(event('checkout.session.completed', 'unpaid'))).json()).toMatchObject({ handled: false });

    const done = await hook(paid);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ received: true, handled: true });
    expect(done.json().castingOrders).toHaveLength(2);
    const page = (await api(stripeSite, 'GET', `/orders/${ref}`)).json();
    expect(page).toMatchObject({ status: 'placed', practice: false, total });
    expect(page.items[0].jobBagNumber).toBeUndefined();

    // Stripe sends events again; the order is made once.
    const again = await hook(paid);
    expect(again.json().castingOrders).toHaveLength(0);
    expect(await db.castingOrder.count({ where: { externalOrderId: ref } })).toBe(2);
  });

  it("records the platform's fee and the making price on each order, once", async () => {
    // The practice store pays no fee; a store with 3% does.
    await db.tenant.update({ where: { id: tenantId }, data: { transactionFeePercent: 3 } });
    await db.metalPrice.deleteMany();
    await db.metalPrice.create({ data: { metal: 'GOLD', usdPerOunce: '2400', source: 'manual' } });
    try {
      const shop = await shopRing();
      const res = await api(practiceSite, 'POST', '/bag/checkout', {
        items: [
          { type: 'bundle', token: shop.token },
          { type: 'custom', kind: 'ring', design: { shape: 'oval', carat: 1, headMetal: 'yellow', shankMetal: 'yellow', karat: '18k' } },
          { type: 'custom', kind: 'band', design: { width: 4, size: 56 } },
        ],
      });
      expect(res.statusCode).toBe(200);
      const orders = await db.castingOrder.findMany({ where: { externalOrderId: res.json().ref }, include: { platformCharges: true }, orderBy: { createdAt: 'asc' } });
      expect(orders).toHaveLength(3);
      for (const o of orders) {
        // 3% of what the shopper paid, recorded with the job bag.
        expect(o.platformCharges).toHaveLength(1);
        const fee = o.platformCharges[0]!;
        expect(fee).toMatchObject({ kind: 'TRANSACTION_FEE', status: 'PENDING', currency: 'USD' });
        expect(fee.amount.toFixed(2)).toBe(o.retailTotal.mul(0.03).toDecimalPlaces(2).toFixed(2));
        expect(fee.basis.toFixed(2)).toBe(o.retailTotal.toFixed(2));
        // What we would charge to make it: its gold at $2,400/oz, plus 30%.
        const q = o.manufacturingQuote as { price: string; metalValue: string; markupPercent: number; parts: { metal: string; grams: number; purity: number; usdPerOunce: number }[] };
        expect(q.markupPercent).toBe(30);
        expect(q.parts.length).toBeGreaterThan(0);
        expect(q.parts.every((p) => p.metal === 'GOLD' && p.usdPerOunce === 2400 && p.grams > 1 && p.grams < 15)).toBe(true);
        const value = q.parts.reduce((s, p) => s + p.grams * p.purity * (2400 / 31.1034768), 0);
        expect(Number(q.metalValue)).toBeCloseTo(value, 1);
        expect(Number(q.price)).toBeCloseTo(value * 1.3, 1);
      }
      // The 18k custom ring is priced at 75% gold; the 14k band at 58.5%.
      const purities = orders.map((o) => (o.manufacturingQuote as { parts: { purity: number }[] }).parts[0]!.purity);
      expect(purities).toContain(0.75);
      expect(purities).toContain(0.585);

      // A store's own rate wins over the platform's.
      await db.tenant.update({ where: { id: tenantId }, data: { transactionFeePercent: 5 } });
      const custom = await api(practiceSite, 'POST', '/bag/checkout', { items: [{ type: 'custom', kind: 'ring', design: {} }] });
      const order = await db.castingOrder.findFirstOrThrow({ where: { externalOrderId: custom.json().ref }, include: { platformCharges: true } });
      expect(order.platformCharges[0]!.ratePercent.toNumber()).toBe(5);
      expect(order.platformCharges[0]!.amount.toFixed(2)).toBe(order.retailTotal.mul(0.05).toDecimalPlaces(2).toFixed(2));

      // Without a recent metal price there is no quote, and the order still goes through.
      await db.metalPrice.deleteMany();
      const noPrice = await api(practiceSite, 'POST', '/bag/checkout', { items: [{ type: 'custom', kind: 'band', design: {} }] });
      const unpriced = await db.castingOrder.findFirstOrThrow({ where: { externalOrderId: noPrice.json().ref } });
      expect(unpriced.manufacturingQuote).toBeNull();
    } finally {
      await db.tenant.update({ where: { id: tenantId }, data: { transactionFeePercent: 0 } });
      await db.metalPrice.deleteMany();
    }
  });

  it('sells each practice ring in four metals and eight two-tone pairs, weighed by the engine', async () => {
    type V = { id: string; metal: string; headMetal: string | null; metalWeightGrams: number };
    const settings = (await api(practiceSite, 'GET', '/settings')).json().data as { name: string; variants: V[] }[];
    for (const s of settings) {
      expect(s.variants, s.name).toHaveLength(12);
      expect(s.variants.filter((v) => v.headMetal), s.name).toHaveLength(8);
      for (const v of s.variants) expect(v.metalWeightGrams, s.name).toBeGreaterThan(1);
    }
    const solitaire = settings.find((s) => s.name === 'Classic Solitaire')!.variants;
    const one = (metal: string, headMetal: string | null = null) => solitaire.find((v) => v.metal === metal && v.headMetal === headMetal)!;
    // The same ring weighs more in a heavier metal: platinum, or a platinum head on a gold band.
    expect(one('PLATINUM_950').metalWeightGrams).toBeGreaterThan(one('WHITE_GOLD_14K').metalWeightGrams * 1.5);
    expect(one('YELLOW_GOLD_14K', 'PLATINUM_950').metalWeightGrams).toBeGreaterThan(one('YELLOW_GOLD_14K').metalWeightGrams);

    // A two-tone ring in the bag: both metals in its title, SKU and details, and on the order; the
    // making price weighs the head and the band each in its own metal.
    await db.metalPrice.deleteMany();
    await db.metalPrice.createMany({ data: [{ metal: 'GOLD', usdPerOunce: '2400', source: 'manual' }, { metal: 'PLATINUM', usdPerOunce: '1000', source: 'manual' }] });
    try {
      const stone = (await api(practiceSite, 'GET', '/diamonds?limit=10&page=4')).json().data[0].id as string;
      const bundle = await api(practiceSite, 'POST', '/bundle', { settingVariantId: one('YELLOW_GOLD_14K', 'PLATINUM_950').id, diamondId: stone, ringSize: 6 });
      expect(bundle.statusCode).toBe(200);
      const { token, lineItem } = bundle.json() as { token: string; lineItem: { title: string; sku: string; properties: Record<string, string> } };
      expect(lineItem.title).toMatch(/^Classic Solitaire in 14K Yellow Gold \(Platinum 950 head\) with /);
      expect(lineItem.sku).toMatch(/-YELLOW_GOLD_14K-HEAD-PLATINUM_950$/);
      expect(lineItem.properties.Metal).toBe('14K Yellow Gold (Platinum 950 head)');

      const res = await api(practiceSite, 'POST', '/bag/checkout', { items: [{ type: 'bundle', token }] });
      expect(res.statusCode).toBe(200);
      const order = await db.castingOrder.findFirstOrThrow({ where: { externalOrderId: res.json().ref } });
      expect({ metal: order.metal, headMetal: order.headMetal }).toEqual({ metal: 'YELLOW_GOLD_14K', headMetal: 'PLATINUM_950' });
      const q = order.manufacturingQuote as { parts: { metal: string; grams: number; purity: number }[] };
      expect(q.parts.map((p) => `${p.metal} ${p.purity}`).sort()).toEqual(['GOLD 0.585', 'PLATINUM 0.95']);
      // The head is the smaller part of the ring.
      expect(q.parts.find((p) => p.metal === 'PLATINUM')!.grams).toBeLessThan(q.parts.find((p) => p.metal === 'GOLD')!.grams);
      const page = (await api(practiceSite, 'GET', `/orders/${res.json().ref}`)).json() as { items: { title: string }[] };
      expect(page.items[0]!.title).toContain('14K Yellow Gold (Platinum 950 head)');
    } finally {
      await db.metalPrice.deleteMany();
    }
  });

  it('weighs the rings again at start-up only when their designs changed, putting right a changed price', async () => {
    const where = { setting: { tenantId, sku: 'PRACTICE-CLASSIC-SOLITAIRE' }, metal: 'WHITE_GOLD_14K' as const, headMetal: null };
    const before = await db.virtualSettingVariant.findFirstOrThrow({ where });
    const other = await db.virtualSettingVariant.findFirstOrThrow({ where: { ...where, metal: 'PLATINUM_950' } });
    const rose = await db.virtualSettingVariant.findFirstOrThrow({ where: { ...where, metal: 'ROSE_GOLD_14K' } });
    const cost = async (id: string) => (await db.virtualSettingVariant.findUniqueOrThrow({ where: { id } })).castingCost.toFixed(2);
    const remembered = await db.appState.findUniqueOrThrow({ where: { key: 'practice-rings' } });
    const site = { site: 'https://my-shop.example.com', ensure: true, rings: 'featured' as const };
    const log = console.log;
    const lines: string[] = [];
    console.log = (...a: unknown[]) => void lines.push(a.join(' '));
    try {
      // The same designs as last time: nothing is weighed, so a restart is quick.
      await db.virtualSettingVariant.update({ where: { id: before.id }, data: { castingCost: '1.00' } });
      await practice(site, db);
      expect(lines.join('\n')).toMatch(/0 weighed, the rest unchanged/);
      expect(await cost(before.id)).toBe('1.00');
      // A ring missing a metal is weighed and put right, whatever the designs.
      await db.virtualSettingVariant.update({ where: { id: rose.id }, data: { isActive: false } });
      await practice(site, db);
      expect(lines.join('\n')).toMatch(/1 weighed, the rest unchanged/);
      expect((await db.virtualSettingVariant.findUniqueOrThrow({ where: { id: rose.id } })).isActive).toBe(true);
      expect(await cost(before.id)).toBe(before.castingCost.toFixed(2));

      // New designs: every ring is weighed again; a price that was already right is not written again.
      await db.virtualSettingVariant.update({ where: { id: before.id }, data: { castingCost: '1.00' } });
      await db.appState.update({ where: { key: 'practice-rings' }, data: { value: { fingerprint: 'older designs' } } });
      lines.length = 0;
      await practice(site, db);
      expect(lines.join('\n')).toMatch(/Weighing \d+ practice rings/);
      expect(await cost(before.id)).toBe(before.castingCost.toFixed(2));
      expect((await db.virtualSettingVariant.findUniqueOrThrow({ where: { id: other.id } })).updatedAt).toEqual(other.updatedAt);
      // ...and the designs are remembered for the next start.
      expect((await db.appState.findUniqueOrThrow({ where: { key: 'practice-rings' } })).value).toEqual(remembered.value);
    } finally {
      console.log = log;
    }
  });

  it('starts beside diamonds from a feed, putting the sample diamonds away, and refuses beside a real store', async () => {
    const site = { site: 'https://my-shop.example.com', ensure: true, rings: 'featured' as const };
    const sample = { sourceStockId: { startsWith: 'practice-' }, availability: 'AVAILABLE' as const };
    expect(await db.diamondCache.count({ where: sample })).toBeGreaterThan(0);
    // Nivoda's test account brought a stone in.
    const feed = await db.diamondCache.create({
      data: { source: 'NIVODA', sourceStockId: 'nv-test-1', origin: 'NATURAL', shape: 'ROUND', carat: '1', wholesalePrice: '5000', pricePerCarat: '5000' },
    });
    const log = console.log;
    console.log = () => {};
    try {
      await practice(site, db);
      expect(await db.diamondCache.count({ where: sample })).toBe(0);
      // Once the feed has no stones left, the sample diamonds come back.
      await db.diamondCache.update({ where: { id: feed.id }, data: { availability: 'UNAVAILABLE' } });
      await practice(site, db);
      expect(await db.diamondCache.count({ where: sample })).toBe(practiceDiamonds().length);
      // Beside a real store it refuses: its sample diamonds would show there too.
      const real = await db.tenant.create({ data: { name: 'Real', slug: 'real-store', platformType: 'WOOCOMMERCE', subscriptionStatus: 'ACTIVE' } });
      await expect(practice(site, db)).rejects.toThrow(/already holds real stores/);
      await db.tenant.delete({ where: { id: real.id } });
    } finally {
      console.log = log;
      await db.diamondCache.delete({ where: { id: feed.id } });
    }
  });

  it('charges no fee twice when Stripe sends the same payment again', async () => {
    await db.tenant.update({ where: { id: tenantId }, data: { transactionFeePercent: 3 } });
    try {
      const res = await stripeSite.inject({ method: 'POST', url: '/site/api/v1/bag/checkout', payload: { items: [{ type: 'custom', kind: 'band', design: {} }] } });
      const { ref, total } = res.json();
      const f = stripeCalls.at(-1)!.form;
      const body = JSON.stringify({
        type: 'checkout.session.completed',
        data: { object: { payment_status: 'paid', amount_total: Math.round(Number(total) * 100), currency: 'usd', client_reference_id: ref, metadata: { store: tenantId, bundles: f.get('metadata[bundles]') } } },
      });
      for (let i = 0; i < 2; i++) {
        await stripeSite.inject({ method: 'POST', url: '/webhooks/stripe/site', headers: { 'content-type': 'application/json', 'stripe-signature': stripeHeader(body) }, payload: body });
      }
      const fees = await db.platformCharge.findMany({ where: { castingOrder: { externalOrderId: ref } } });
      expect(fees).toHaveLength(1);
    } finally {
      await db.tenant.update({ where: { id: tenantId }, data: { transactionFeePercent: 0 } });
    }
  });

  it('takes no orders on a real store without Stripe', async () => {
    await db.tenant.create({ data: { name: 'Atelier', slug: 'atelier', platformType: 'WOOCOMMERCE', platformStoreId: 'https://atelier.example.com', subscriptionStatus: 'ACTIVE' } });
    const app = await buildServer({ db, cache: new MemoryCache(), logger: false, config: loadConfig({ ...base, SITE_STORE: 'atelier' }) });
    try {
      expect((await app.inject({ method: 'GET', url: '/cart' })).body).toContain('"payments":"none"');
      const before = await db.checkoutSession.count();
      const res = await app.inject({ method: 'POST', url: '/site/api/v1/bag/checkout', payload: { items: [{ type: 'custom', kind: 'ring', design: {} }] } });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('payments_not_configured');
      expect(await db.checkoutSession.count()).toBe(before);
    } finally {
      await app.close();
    }
  });

  it("makes the owner's demo shop beside real stores, priced from the day's metal prices, and sells nothing", async () => {
    const opts = { slug: 'melore', name: 'Meloré', markupPercent: 45, accentUsdPerCarat: 100, rings: 'featured' as const };
    const halo = { setting: { sku: 'PRACTICE-ROUND-HALO' }, metal: 'WHITE_GOLD_14K' as const, headMetal: null };
    const samples = await db.diamondCache.count({ where: { sourceStockId: { startsWith: 'practice-' } } });
    const lines: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void lines.push(a.join(' '));
    await db.metalPrice.deleteMany();
    await db.metalPrice.createMany({ data: [{ metal: 'GOLD', usdPerOunce: '3541.48', source: 'manual' }, { metal: 'PLATINUM', usdPerOunce: '1384.70', source: 'manual' }] });
    try {
      await expect(showcase({ ...opts, slug: 'practice' }, db)).rejects.toThrow(/name of its own/);
      await showcase(opts, db);
      const store = await db.tenant.findUniqueOrThrow({ where: { slug: 'melore' } });
      expect(store).toMatchObject({ name: 'Meloré', platformType: 'CUSTOM', subscriptionStatus: 'ACTIVE' });
      expect(Number(store.transactionFeePercent)).toBe(0);
      // The practice store's starting markup; no keys printed (the Workshop gives them); no sample diamonds.
      expect(await db.markupRule.count({ where: { tenantId: store.id } })).toBe(7);
      expect(await db.apiKey.count({ where: { tenantId: store.id } })).toBe(0);
      expect(lines.join('\n')).not.toMatch(/_live_/);
      expect(await db.diamondCache.count({ where: { sourceStockId: { startsWith: 'practice-' } } })).toBe(samples);

      // A ring's price: its pure gold at the day's price, +45 %, and its accent diamonds at $100 a carat, up to $5.
      const variant = () => db.virtualSettingVariant.findFirstOrThrow({ where: { ...halo, setting: { ...halo.setting, tenantId: store.id } }, include: { setting: { include: { sideStones: true } } } });
      const v = await variant();
      const carats = v.setting.sideStones.reduce((sum, st) => sum + Number(st.totalCarat), 0);
      expect(carats).toBeGreaterThan(0);
      const exact = Number(v.metalWeightGrams) * 0.585 * (3541 / GRAMS_PER_OUNCE) * 1.45 + carats * 100;
      expect(Number(v.castingCost)).toBeGreaterThanOrEqual(exact - 0.5);
      expect(Number(v.castingCost)).toBeLessThan(exact + 5.5);
      // The practice store's own ring keeps its sample prices.
      const practiceRing = await db.virtualSettingVariant.findFirstOrThrow({ where: { ...halo, setting: { ...halo.setting, tenantId } } });
      expect(practiceRing.castingCost.toFixed(2)).not.toBe(v.castingCost.toFixed(2));

      // The same prices at the next start: nothing is weighed. A new gold price: weighed and priced again.
      lines.length = 0;
      await showcase(opts, db);
      expect(lines.join('\n')).toMatch(/0 weighed, the rest unchanged/);
      await db.metalPrice.create({ data: { metal: 'GOLD', usdPerOunce: '3900', source: 'manual' } });
      lines.length = 0;
      await showcase(opts, db);
      expect(lines.join('\n')).toMatch(/Weighing \d+ practice rings/);
      expect(Number((await variant()).castingCost)).toBeGreaterThan(Number(v.castingCost));

      // The demo shop: its rings and builders, and no orders, even with a Stripe key for billing.
      const app = await buildServer({ db, cache: new MemoryCache(), logger: false, config: loadConfig({ ...base, SITE_STORE: 'melore', SITE_DEMO: 'true', STRIPE_SECRET_KEY: STRIPE_KEY }) });
      try {
        expect((await app.inject({ method: 'GET', url: '/cart' })).body).toContain('"payments":"demo"');
        expect((await api(app, 'GET', '/settings')).json().data.length).toBeGreaterThan(0);
        const before = await db.checkoutSession.count();
        const calls = stripeCalls.length;
        const res = await api(app, 'POST', '/bag/checkout', { items: [{ type: 'custom', kind: 'band', design: {} }] });
        expect(res.statusCode).toBe(409);
        expect(res.json().error.code).toBe('demo_shop');
        expect(await db.checkoutSession.count()).toBe(before);
        expect(stripeCalls.length).toBe(calls);
      } finally {
        await app.close();
      }
    } finally {
      console.log = log;
      await db.metalPrice.deleteMany();
    }
  });
});
