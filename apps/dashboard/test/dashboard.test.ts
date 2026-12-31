/**
 * Billing, markup matrix and fulfilment logic against a real Postgres, with the
 * billing providers replaced by a recording stand-in. Skipped unless
 * TEST_DATABASE_URL is set (see apps/api/test/api.test.ts).
 */
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, type Tenant } from '@jewelry/db';
import { calculateRetailPrice } from '@jewelry/pricing';
import { encryptJson, parseEncryptionKey } from '@jewelry/platforms';
import {
  handleShopifyBillingWebhook,
  handleStripeWebhook,
  mapShopifyStatus,
  mapStripeStatus,
  openBillingPortal,
  startSubscription,
  syncShopifySubscription,
  verifyStripeSignature,
  type BillingConfig,
  type BillingDeps,
} from '../src/lib/billing';
import { fulfillViaFoundry, listOrders, metalLabel } from '../src/lib/fulfillment';
import { foundryOrder, listFoundryOrders, recordWeights, weightReport } from '../src/lib/foundry';
import { engineDesign, makerSheet, makerStl } from '../src/lib/maker';
import { billingConfig, dashboardUrl, foundryKey, foundryKeyState } from '../src/lib/env';
import { noteDashboardAddress } from '../src/lib/address';
import { DASHBOARD_ADDRESS_KEY } from '@jewelry/shared/dashboard-address';
import { DEFAULT_MATRIX, previewPrice, rulesToMatrix, saveMatrix } from '../src/lib/markup';
import { addAddress, addStore, isPracticeServer, knownAddresses, listStores, replaceKey, storeById } from '../src/lib/stores';
import { hostOf, parseNewStore, siteHosts, slugFor } from '../src/lib/stores-shared';
import { API_ADDRESS_KEY } from '@jewelry/shared/dashboard-address';
import { hashApiKey } from '@jewelry/shared/api-key';

const url = process.env.TEST_DATABASE_URL;
const KEY = parseEncryptionKey('ef'.repeat(32));
const WHSEC = 'whsec_test_secret';
const APP_SECRET = 'shopify-app-secret';

describe('Workshop key', () => {
  it('is switched on only by a FOUNDRY_KEY of 24 characters or more', () => {
    const before = process.env.FOUNDRY_KEY;
    try {
      delete process.env.FOUNDRY_KEY;
      expect([foundryKeyState(), foundryKey()]).toEqual(['unset', null]);
      process.env.FOUNDRY_KEY = 'my-short-password';
      expect([foundryKeyState(), foundryKey()]).toEqual(['too-short', null]);
      process.env.FOUNDRY_KEY = '  blue-anchor-velvet-sunrise-42  ';
      expect([foundryKeyState(), foundryKey()]).toEqual(['set', 'blue-anchor-velvet-sunrise-42']);
    } finally {
      if (before === undefined) delete process.env.FOUNDRY_KEY;
      else process.env.FOUNDRY_KEY = before;
    }
  });
});

describe('Add a store form', () => {
  it('reads each kind of shop, in plain words', () => {
    expect(parseNewStore({ name: '  Smith   Jewelers ', platform: 'WOOCOMMERCE', address: 'https://www.SmithJewelers.com/shop', fee: '' })).toEqual({
      ok: true,
      store: { name: 'Smith Jewelers', platform: 'WOOCOMMERCE', storeId: 'https://www.smithjewelers.com', hosts: ['smithjewelers.com', 'www.smithjewelers.com'], feePercent: null },
    });
    expect(parseNewStore({ name: 'Ring Co', platform: 'SHOPIFY', address: 'ring-co', fee: '2,5 %' })).toEqual({
      ok: true,
      store: { name: 'Ring Co', platform: 'SHOPIFY', storeId: 'ring-co.myshopify.com', hosts: [], feePercent: 2.5 },
    });
    expect(parseNewStore({ name: 'Ring Co', platform: 'SHOPIFY', address: 'https://ring-co.myshopify.com/admin', fee: '0' })).toMatchObject({
      ok: true,
      store: { storeId: 'ring-co.myshopify.com', feePercent: 0 },
    });
    expect(parseNewStore({ name: 'Wix Gems', platform: 'WIX', address: 'gems.co.uk', fee: '' })).toMatchObject({
      ok: true,
      store: { storeId: null, hosts: ['gems.co.uk'] },
    });
    expect(parseNewStore({ name: 'Own Site', platform: 'CUSTOM', address: 'shop.own-site.com', fee: '' })).toMatchObject({
      ok: true,
      store: { storeId: 'https://shop.own-site.com', hosts: ['shop.own-site.com'] },
    });
  });

  it('says what is wrong', () => {
    const error = (form: Parameters<typeof parseNewStore>[0]) => {
      const r = parseNewStore(form);
      return r.ok ? null : r.error;
    };
    expect(error({ name: ' ', platform: 'WIX', address: 'a.com' })).toBe('Write the store’s name.');
    expect(error({ name: 'A store', platform: 'ETSY', address: 'a.com' })).toBe('Choose where their shop runs.');
    expect(error({ name: 'A store', platform: 'SHOPIFY', address: 'smithjewelers.com' })).toMatch(/ends in \.myshopify\.com/);
    expect(error({ name: 'A store', platform: 'CUSTOM', address: 'not a website' })).toBe('Write their website address, like smithjewelers.com.');
    expect(error({ name: 'A store', platform: 'CUSTOM', address: 'localhost' })).toBe('Write their website address, like smithjewelers.com.');
    expect(error({ name: 'A store', platform: 'CUSTOM', address: 'a.com', fee: '120' })).toMatch(/percentage/);
    expect(error({ name: 'A store', platform: 'CUSTOM', address: 'a.com', fee: 'three' })).toMatch(/percentage/);
  });

  it('makes short names and both spellings of a website', () => {
    expect(slugFor('Smith & Sons Jewelers')).toBe('smith-sons-jewelers');
    expect(slugFor('Bijoux Élégance')).toBe('bijoux-elegance');
    expect(slugFor('!!!')).toBe('store');
    expect(hostOf('HTTPS://Shop.Example.com:8443/x')).toBe('shop.example.com');
    expect(hostOf('nothing')).toBeNull();
    expect(siteHosts('example.com')).toEqual(['example.com', 'www.example.com']);
    expect(siteHosts('www.example.co.uk')).toEqual(['example.co.uk', 'www.example.co.uk']);
    expect(siteHosts('shop.example.com')).toEqual(['shop.example.com']);
  });
});

describe.skipIf(!url)('dashboard', () => {
  let db: PrismaClient;
  let stripeTenant: Tenant;
  let shopifyTenant: Tenant;
  let variantId: string;

  /** Requests made to Stripe / Shopify, and the scripted replies. */
  const calls: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  let reply: (url: string, body: string) => unknown = () => ({});
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = String(init?.body ?? '');
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body });
    const result = reply(String(input), body);
    const status = (result as { __status?: number }).__status ?? 200;
    return new Response(JSON.stringify(result), { status });
  }) as typeof fetch;

  const config: BillingConfig = {
    dashboardUrl: 'https://dash.example.com',
    planName: 'Jewelry Builder',
    priceUsd: '99.00',
    stripeSecretKey: 'sk_test_stripe',
    stripePriceId: 'price_monthly',
    stripeWebhookSecret: WHSEC,
    stripeApiBase: 'https://api.stripe.test',
    shopifyAppSecret: APP_SECRET,
    shopifyTestCharges: true,
    feePercent: 3,
    usageCapUsd: '2000.00',
    credentialsKey: KEY,
  };
  const deps = (): BillingDeps => ({ db, config, fetch: fakeFetch });
  const fresh = (t: Tenant) => db.tenant.findUniqueOrThrow({ where: { id: t.id } });

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    await db.$executeRawUnsafe(
      'TRUNCATE "tenants", "diamond_cache", "virtual_settings", "casting_vendors", "custom_merchant_stock" RESTART IDENTITY CASCADE',
    );
    stripeTenant = await db.tenant.create({
      data: { name: 'Woo Jeweler', slug: 'woo-jeweler', platformType: 'WOOCOMMERCE', subscriptionStatus: 'TRIALING' },
    });
    shopifyTenant = await db.tenant.create({
      data: {
        name: 'Shopify Jeweler',
        slug: 'shopify-jeweler',
        platformType: 'SHOPIFY',
        platformStoreId: 'jeweler.myshopify.com',
        subscriptionStatus: 'TRIALING',
        platformCredentialsEnc: encryptJson({ shopDomain: 'jeweler.myshopify.com', accessToken: 'shpat_x' }, KEY),
      },
    });
    const setting = await db.virtualSetting.create({
      data: {
        sku: 'D-1',
        name: 'Dashboard Solitaire',
        style: 'SOLITAIRE',
        compatibleShapes: ['ROUND'],
        centerCaratMin: '0.5',
        centerCaratMax: '3',
        cadId: 'CAD-D',
        variants: { create: { metal: 'WHITE_GOLD_14K', castingCost: '400' } },
      },
      include: { variants: true },
    });
    variantId = setting.variants[0]!.id;
  });

  beforeEach(() => {
    calls.length = 0;
    reply = () => ({});
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  // ── Stripe ──────────────────────────────────────────────────────────────────

  it('notes its public address for the website’s Merchant link: its own setting, else the host’s', async () => {
    await db.appState.deleteMany({ where: { key: DASHBOARD_ADDRESS_KEY } });
    expect(await noteDashboardAddress(db, {})).toBeNull();
    expect(await db.appState.findUnique({ where: { key: DASHBOARD_ADDRESS_KEY } })).toBeNull();
    expect(await noteDashboardAddress(db, { RENDER_EXTERNAL_HOSTNAME: 'ring-builder-dashboard-ab12.onrender.com' })).toBe(
      'https://ring-builder-dashboard-ab12.onrender.com',
    );
    expect(await noteDashboardAddress(db, { DASHBOARD_URL: 'https://admin.my-shop.com/', RENDER_EXTERNAL_HOSTNAME: 'x.onrender.com' })).toBe('https://admin.my-shop.com');
    expect((await db.appState.findUniqueOrThrow({ where: { key: DASHBOARD_ADDRESS_KEY } })).value).toEqual({ url: 'https://admin.my-shop.com' });
  });

  it('finds its own address for Billing without DASHBOARD_URL, as Render gives it, and takes a blank plan price as the default', () => {
    const keys = ['DASHBOARD_URL', 'RENDER_EXTERNAL_URL', 'RENDER_EXTERNAL_HOSTNAME', 'BILLING_PRICE_USD'] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      for (const k of keys) delete process.env[k];
      expect(() => dashboardUrl()).toThrow('DASHBOARD_URL is not set');
      process.env.RENDER_EXTERNAL_URL = 'https://ring-builder-live-dashboard.onrender.com';
      expect(dashboardUrl()).toBe('https://ring-builder-live-dashboard.onrender.com');
      process.env.DASHBOARD_URL = 'https://admin.my-shop.com/';
      expect(dashboardUrl()).toBe('https://admin.my-shop.com');
      process.env.BILLING_PRICE_USD = '';
      expect(billingConfig()).toMatchObject({ dashboardUrl: 'https://admin.my-shop.com', priceUsd: '99.00' });
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  describe('Stripe subscriptions', () => {
    const sign = (body: string, secret = WHSEC, at = Math.floor(Date.now() / 1000)) =>
      `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`;
    const event = (type: string, object: Record<string, unknown>) => JSON.stringify({ id: 'evt_1', type, data: { object } });
    const subscription = (over: Record<string, unknown> = {}) => ({
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      items: { data: [{ current_period_end: 1800000000 }] },
      metadata: { tenant_id: stripeTenant.id },
      ...over,
    });

    it('starts Checkout in subscription mode, tied to the tenant', async () => {
      reply = () => ({ url: 'https://checkout.stripe.test/c/pay_1' });
      expect(await startSubscription(deps(), stripeTenant.id)).toBe('https://checkout.stripe.test/c/pay_1');

      const call = calls[0]!;
      expect(call.url).toBe('https://api.stripe.test/v1/checkout/sessions');
      expect(call.headers.authorization).toBe('Bearer sk_test_stripe');
      expect(call.headers['content-type']).toBe('application/x-www-form-urlencoded');
      expect(Object.fromEntries(new URLSearchParams(call.body))).toEqual({
        mode: 'subscription',
        'line_items[0][price]': 'price_monthly',
        'line_items[0][quantity]': '1',
        success_url: 'https://dash.example.com/billing?checkout=success',
        cancel_url: 'https://dash.example.com/billing?checkout=canceled',
        client_reference_id: stripeTenant.id,
        'subscription_data[metadata][tenant_id]': stripeTenant.id,
      });
    });

    it('verifies webhook signatures the way Stripe signs them', () => {
      const body = '{"a":1}';
      expect(verifyStripeSignature(body, sign(body), WHSEC)).toBe(true);
      expect(verifyStripeSignature(body + ' ', sign(body), WHSEC)).toBe(false); // body changed
      expect(verifyStripeSignature(body, sign(body, 'other'), WHSEC)).toBe(false);
      expect(verifyStripeSignature(body, sign(body, WHSEC, Math.floor(Date.now() / 1000) - 3600), WHSEC)).toBe(false); // replayed
      expect(verifyStripeSignature(body, null, WHSEC)).toBe(false);
      expect(verifyStripeSignature(body, 't=abc,v1=zz', WHSEC)).toBe(false);
      // during secret rotation Stripe sends two v1 values; either may match
      const at = Math.floor(Date.now() / 1000);
      const good = createHmac('sha256', WHSEC).update(`${at}.${body}`).digest('hex');
      expect(verifyStripeSignature(body, `t=${at},v1=${'0'.repeat(64)},v1=${good}`, WHSEC)).toBe(true);
    });

    it('activates the tenant when checkout completes, using Stripe’s current record', async () => {
      reply = (u) => (u.endsWith('/v1/subscriptions/sub_1') ? subscription() : {});
      const body = event('checkout.session.completed', {
        mode: 'subscription',
        subscription: 'sub_1',
        customer: 'cus_1',
        client_reference_id: stripeTenant.id,
      });
      expect(await handleStripeWebhook(deps(), body, sign(body))).toEqual({ status: 200, handled: true, tenantId: stripeTenant.id });
      expect(calls[0]).toMatchObject({ method: 'GET', url: 'https://api.stripe.test/v1/subscriptions/sub_1' });

      const t = await fresh(stripeTenant);
      expect(t).toMatchObject({ subscriptionStatus: 'ACTIVE', billingCustomerId: 'cus_1', billingSubscriptionId: 'sub_1' });
      expect(t.currentPeriodEndsAt).toEqual(new Date(1800000000 * 1000));
    });

    it('follows the subscription through failed payment, recovery and cancellation', async () => {
      const send = async (type: string, current: Record<string, unknown>, object: Record<string, unknown> = { id: 'sub_1' }) => {
        reply = () => subscription(current);
        const body = event(type, object);
        const outcome = await handleStripeWebhook(deps(), body, sign(body));
        return [outcome.status, (await fresh(stripeTenant)).subscriptionStatus];
      };
      expect(await send('invoice.payment_failed', { status: 'past_due' }, { subscription: 'sub_1' })).toEqual([200, 'PAST_DUE']);
      // the event says "active" in its payload, but only Stripe's record is believed
      expect(await send('customer.subscription.updated', { status: 'past_due' }, { id: 'sub_1', status: 'active' })).toEqual([200, 'PAST_DUE']);
      expect(await send('customer.subscription.updated', { status: 'active' })).toEqual([200, 'ACTIVE']);
      expect(await send('customer.subscription.paused', { status: 'paused' })).toEqual([200, 'PAUSED']);
      // older API versions carry the period end on the subscription itself
      expect(await send('customer.subscription.resumed', { status: 'active', items: undefined, current_period_end: 1900000000 })).toEqual([200, 'ACTIVE']);
      expect((await fresh(stripeTenant)).currentPeriodEndsAt).toEqual(new Date(1900000000 * 1000));
      expect(await send('customer.subscription.deleted', { status: 'canceled' })).toEqual([200, 'CANCELED']);
    });

    it('does not let an old cancelled subscription undo its replacement', async () => {
      await db.tenant.update({ where: { id: stripeTenant.id }, data: { subscriptionStatus: 'ACTIVE', billingSubscriptionId: 'sub_2' } });
      reply = () => ({ id: 'sub_1', customer: 'cus_1', status: 'canceled', metadata: { tenant_id: stripeTenant.id } });
      const body = event('customer.subscription.deleted', { id: 'sub_1' });
      expect((await handleStripeWebhook(deps(), body, sign(body))).status).toBe(200);
      expect(await fresh(stripeTenant)).toMatchObject({ subscriptionStatus: 'ACTIVE', billingSubscriptionId: 'sub_2' });
    });

    it('rejects forged events and ignores ones that are not ours', async () => {
      const body = event('customer.subscription.updated', { id: 'sub_2' });
      expect(await handleStripeWebhook(deps(), body, sign(body, 'wrong'))).toEqual({ status: 401, error: 'Invalid signature' });
      expect(calls).toHaveLength(0);

      const other = event('payment_intent.succeeded', { id: 'pi_1' });
      expect(await handleStripeWebhook(deps(), other, sign(other))).toEqual({ status: 200, handled: false });

      reply = () => ({ id: 'sub_9', customer: 'cus_9', status: 'active', metadata: {} });
      const stranger = event('customer.subscription.updated', { id: 'sub_9' });
      expect(await handleStripeWebhook(deps(), stranger, sign(stranger))).toEqual({ status: 200, handled: false });

      const unconfigured = { ...deps(), config: { ...config, stripeWebhookSecret: undefined } };
      expect((await handleStripeWebhook(unconfigured, body, sign(body))).status).toBe(503);
    });

    it('sends an existing subscriber to the billing portal instead of a second checkout', async () => {
      reply = () => ({ url: 'https://billing.stripe.test/p/session_1' });
      expect(await startSubscription(deps(), stripeTenant.id)).toBe('https://billing.stripe.test/p/session_1');
      expect(calls[0]!.url).toBe('https://api.stripe.test/v1/billing_portal/sessions');
      expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
        customer: 'cus_1',
        return_url: 'https://dash.example.com/billing',
      });
      await expect(openBillingPortal(deps(), shopifyTenant)).rejects.toThrow(/Shopify admin/);
    });

    it('surfaces Stripe’s own error message', async () => {
      await db.tenant.update({ where: { id: stripeTenant.id }, data: { subscriptionStatus: 'CANCELED' } });
      reply = () => ({ __status: 400, error: { message: 'No such price: price_monthly' } });
      await expect(startSubscription(deps(), stripeTenant.id)).rejects.toThrow('No such price: price_monthly');
      await expect(startSubscription({ ...deps(), config: { ...config, stripeSecretKey: undefined } }, stripeTenant.id)).rejects.toThrow(/not set up/);
    });

    it('maps every Stripe status', () => {
      expect(['trialing', 'active', 'past_due', 'unpaid', 'paused', 'canceled', 'incomplete_expired', 'incomplete'].map(mapStripeStatus)).toEqual([
        'TRIALING', 'ACTIVE', 'PAST_DUE', 'PAST_DUE', 'PAUSED', 'CANCELED', 'CANCELED', null,
      ]);
    });
  });

  // ── Shopify ─────────────────────────────────────────────────────────────────

  describe('Shopify Billing API', () => {
    const active = (subs: unknown[]) => ({ data: { currentAppInstallation: { activeSubscriptions: subs } } });
    const hmac = (body: string, secret = APP_SECRET) => createHmac('sha256', secret).update(body).digest('base64');

    it('creates a 30-day recurring charge and returns Shopify’s approval page', async () => {
      reply = () => ({
        data: { appSubscriptionCreate: { appSubscription: { id: 'gid://shopify/AppSubscription/1', status: 'PENDING' }, confirmationUrl: 'https://jeweler.myshopify.com/admin/charges/confirm', userErrors: [] } },
      });
      expect(await startSubscription(deps(), shopifyTenant.id)).toBe('https://jeweler.myshopify.com/admin/charges/confirm');

      const call = calls[0]!;
      expect(call.url).toMatch(/^https:\/\/jeweler\.myshopify\.com\/admin\/api\/[\d-]+\/graphql\.json$/);
      expect(call.headers['x-shopify-access-token']).toBe('shpat_x');
      const { query, variables } = JSON.parse(call.body);
      expect(query).toContain('appSubscriptionCreate');
      expect(variables).toEqual({
        name: 'Jewelry Builder',
        returnUrl: 'https://dash.example.com/api/billing/shopify/return',
        test: true,
        lineItems: [
          { plan: { appRecurringPricingDetails: { price: { amount: '99.00', currencyCode: 'USD' }, interval: 'EVERY_30_DAYS' } } },
          // The fee on each sale and made-to-order work go on a usage line, capped each month.
          { plan: { appUsagePricingDetails: { terms: expect.stringMatching(/^3% of each sale made through the ring builder/), cappedAmount: { amount: '2000.00', currencyCode: 'USD' } } } },
        ],
      });
    });

    it('reports Shopify user errors and a store that is not connected', async () => {
      reply = () => ({ data: { appSubscriptionCreate: { confirmationUrl: null, userErrors: [{ field: null, message: 'Shop is not eligible' }] } } });
      await expect(startSubscription(deps(), shopifyTenant.id)).rejects.toThrow('Shop is not eligible');
      await expect(startSubscription({ ...deps(), config: { ...config, credentialsKey: null } }, shopifyTenant.id)).rejects.toThrow(/not connected/);
    });

    it('records the subscription once Shopify says it is active', async () => {
      reply = () => active([]);
      expect(await syncShopifySubscription(deps(), shopifyTenant)).toBe('TRIALING'); // not approved: trial untouched

      reply = () => active([{
        id: 'gid://shopify/AppSubscription/1', status: 'ACTIVE', currentPeriodEnd: '2026-12-13T00:00:00Z',
        lineItems: [
          { id: 'gid://shopify/AppSubscriptionLineItem/1', plan: { pricingDetails: { __typename: 'AppRecurringPricing' } } },
          { id: 'gid://shopify/AppSubscriptionLineItem/2', plan: { pricingDetails: { __typename: 'AppUsagePricing' } } },
        ],
      }]);
      expect(await syncShopifySubscription(deps(), shopifyTenant)).toBe('ACTIVE');
      const t = await fresh(shopifyTenant);
      // The usage line is where the worker charges fees and made-to-order work.
      expect(t).toMatchObject({ subscriptionStatus: 'ACTIVE', billingSubscriptionId: 'gid://shopify/AppSubscription/1', shopifyUsageLineItemId: 'gid://shopify/AppSubscriptionLineItem/2' });
      expect(t.currentPeriodEndsAt).toEqual(new Date('2026-12-13T00:00:00Z'));
    });

    it('handles the app_subscriptions/update webhook', async () => {
      const body = JSON.stringify({ app_subscription: { admin_graphql_api_id: 'gid://shopify/AppSubscription/1', status: 'CANCELLED' } });
      const headers = { hmac: hmac(body), shop: 'jeweler.myshopify.com' };

      expect(await handleShopifyBillingWebhook(deps(), body, { ...headers, hmac: hmac(body, 'wrong') })).toEqual({ status: 401, error: 'Invalid signature' });
      expect(await handleShopifyBillingWebhook(deps(), body, { hmac: hmac(body), shop: 'evil.example.com' })).toEqual({ status: 200, handled: false });

      // Shopify's live answer wins over the webhook body
      reply = () => active([]);
      expect(await handleShopifyBillingWebhook(deps(), body, headers)).toEqual({ status: 200, handled: true, tenantId: shopifyTenant.id });
      expect((await fresh(shopifyTenant)).subscriptionStatus).toBe('CANCELED');

      // app uninstalled: the token is dead, so the webhook's own status is used
      await db.tenant.update({ where: { id: shopifyTenant.id }, data: { subscriptionStatus: 'ACTIVE' } });
      reply = () => ({ __status: 401, errors: 'Invalid API key or access token' });
      const frozen = JSON.stringify({ app_subscription: { status: 'FROZEN' } });
      expect((await handleShopifyBillingWebhook(deps(), frozen, { hmac: hmac(frozen), shop: 'jeweler.myshopify.com' })).status).toBe(200);
      expect((await fresh(shopifyTenant)).subscriptionStatus).toBe('PAST_DUE');
    });

    it('maps every Shopify status', () => {
      expect(['ACTIVE', 'FROZEN', 'CANCELLED', 'DECLINED', 'EXPIRED', 'PENDING'].map(mapShopifyStatus)).toEqual([
        'ACTIVE', 'PAST_DUE', 'CANCELED', 'CANCELED', 'CANCELED', null,
      ]);
    });
  });

  // ── Markup matrix ───────────────────────────────────────────────────────────

  describe('markup matrix', () => {
    const rules = () => db.markupRule.findMany({ where: { tenantId: stripeTenant.id }, orderBy: { createdAt: 'asc' } });
    const price = async (cost: number, carat: number, origin: 'NATURAL' | 'LAB_GROWN') =>
      calculateRetailPrice({ wholesalePrice: cost, carat, origin }, await rules())?.retailPrice.toFixed(2) ?? null;

    it('shows suggested values until something is saved', async () => {
      expect(rulesToMatrix(await rules())).toEqual({ matrix: DEFAULT_MATRIX, saved: false, otherRules: 0 });
      expect(await price(1000, 1.2, 'NATURAL')).toBeNull(); // nothing for sale yet
    });

    it('saves tiers as rules the pricing engine uses, and reads them back unchanged', async () => {
      const matrix = {
        breaks: [1, 2],
        rows: [
          { NATURAL: { percent: 50, fixed: 0 }, LAB_GROWN: { percent: 120, fixed: 25 } },
          { NATURAL: { percent: 40, fixed: 100 }, LAB_GROWN: { percent: 100, fixed: 0 } },
          { NATURAL: { percent: 30, fixed: 0 }, LAB_GROWN: { percent: 80, fixed: 0 } },
        ],
        rounding: 'NEAREST_10' as const,
        settingPercent: 150,
      };
      await saveMatrix(db, stripeTenant.id, matrix);
      expect(await rules()).toHaveLength(7); // 3 tiers × 2 origins + settings
      expect(rulesToMatrix(await rules())).toEqual({ matrix, saved: true, otherRules: 0 });

      expect(await price(1000, 0.99, 'NATURAL')).toBe('1500.00');
      expect(await price(1000, 1.0, 'NATURAL')).toBe('1500.00'); // 1400 + 100; the tier starts at exactly 1 ct
      expect(await price(1000, 2.5, 'NATURAL')).toBe('1300.00');
      expect(await price(1004, 0.5, 'LAB_GROWN')).toBe('2230.00'); // 2208.80 + 25, to the nearest 10
      // the on-screen example agrees with the engine
      expect(previewPrice(1004, matrix.rows[0]!.LAB_GROWN, 'NEAREST_10').toFixed(2)).toBe(await price(1004, 0.5, 'LAB_GROWN'));
      const settingRule = (await rules()).find((r) => r.target === 'SETTING')!;
      expect(settingRule.markupPercent.toNumber()).toBe(150);
    });

    it('updates unchanged tiers in place and removes tiers that were deleted', async () => {
      const before = await rules();
      const keepId = before.find((r) => r.origin === 'NATURAL' && r.caratMin === null)!.id;
      await saveMatrix(db, stripeTenant.id, {
        breaks: [1],
        rows: [
          { NATURAL: { percent: 55, fixed: 0 }, LAB_GROWN: { percent: 120, fixed: 25 } },
          { NATURAL: { percent: 35, fixed: 0 }, LAB_GROWN: { percent: 90, fixed: 0 } },
        ],
        rounding: 'NONE',
        settingPercent: null,
      });
      const after = await rules();
      expect(after).toHaveLength(4);
      expect(after.find((r) => r.id === keepId)?.markupPercent.toNumber()).toBe(55); // same row, new value
      expect(after.some((r) => r.target === 'SETTING')).toBe(false);
      expect(await price(1000, 5, 'NATURAL')).toBe('1350.00');
    });

    it('leaves hand-made rules alone and reports them', async () => {
      const custom = await db.markupRule.create({
        data: { tenantId: stripeTenant.id, name: 'RapNet premium', feedSource: 'RAPNET', priority: 10, markupPercent: '70' },
      });
      await saveMatrix(db, stripeTenant.id, DEFAULT_MATRIX);
      expect(await db.markupRule.findUnique({ where: { id: custom.id } })).not.toBeNull();
      expect(rulesToMatrix(await rules())).toMatchObject({ saved: true, otherRules: 1 });
      // another tenant's rules are never touched
      expect(await db.markupRule.count({ where: { tenantId: shopifyTenant.id } })).toBe(0);
    });

    it.each([
      ['tiers out of order', { breaks: [2, 1] }],
      ['a repeated tier', { breaks: [1, 1] }],
      ['a negative markup', { rows: [{ NATURAL: { percent: -5, fixed: 0 }, LAB_GROWN: { percent: 1, fixed: 0 } }], breaks: [] }],
      ['rows that do not match tiers', { breaks: [] }],
      ['an unknown rounding', { rounding: 'UP' }],
      ['not a matrix at all', null],
    ])('rejects %s and changes nothing', async (_name, patch) => {
      const before = JSON.stringify(await rules());
      const input = patch === null ? 'nonsense' : { ...DEFAULT_MATRIX, ...patch };
      await expect(saveMatrix(db, stripeTenant.id, input)).rejects.toThrow();
      expect(JSON.stringify(await rules())).toBe(before);
    });
  });

  // ── Fulfilment ──────────────────────────────────────────────────────────────

  describe('fulfilment', () => {
    const order = (n: number, tenantId: string, status: 'CONFIRMED' | 'ON_HOLD' = 'CONFIRMED') =>
      db.castingOrder.create({
        data: {
          tenantId,
          jobBagNumber: `JB-DASH-${n}`,
          status,
          currentStage: 'CAD_PREP',
          externalOrderId: `100${n}`,
          settingVariantId: variantId,
          metal: 'WHITE_GOLD_14K',
          cadId: 'CAD-D',
          ringSize: '6.5',
          engraving: n === 1 ? 'Always' : null,
          notes: status === 'ON_HOLD' ? 'Paid 10.00 but the bundle was quoted at 4000.00.' : null,
          centerStoneSnapshot: { inventory: 'FEED', carat: '1.5', shape: 'OVAL', origin: 'LAB_GROWN', color: 'G', clarity: 'VS1', wholesalePrice: '800.40' },
          castingCost: '400',
          stoneCost: '800.40',
          retailTotal: '2600.99',
          routeSteps: { create: [{ sequence: 1, stage: 'CAD_PREP' }, { sequence: 2, stage: 'WAX_PRINT' }, { sequence: 3, stage: 'CASTING' }] },
        },
      });

    it('lists a tenant’s orders, newest first, without cost data', async () => {
      await order(1, stripeTenant.id);
      await order(2, stripeTenant.id, 'ON_HOLD');
      await order(3, shopifyTenant.id);
      const rows = await listOrders(db, stripeTenant.id);
      expect(rows.map((r) => r.jobBagNumber)).toEqual(['JB-DASH-2', 'JB-DASH-1']);
      expect(rows[1]).toMatchObject({
        settingName: 'Dashboard Solitaire',
        metal: '14K White Gold',
        stone: '1.50 ct Oval, Lab-Grown, G VS1',
        ringSize: '6.5',
        engraving: 'Always',
        total: '2600.99',
        status: 'CONFIRMED',
        progress: { done: 0, total: 3 },
      });
      expect(JSON.stringify(rows)).not.toMatch(/800\.40|castingCost|stoneCost|wholesale/);
    });

    it('sends a confirmed order to the foundry exactly once', async () => {
      const [target] = await db.castingOrder.findMany({ where: { jobBagNumber: 'JB-DASH-1' } });
      // two clicks at the same moment
      const results = await Promise.all([
        fulfillViaFoundry(db, stripeTenant.id, target!.id, 'Platform Foundry'),
        fulfillViaFoundry(db, stripeTenant.id, target!.id, 'Platform Foundry'),
      ].map((p) => p.catch((e: Error) => ({ ok: false as const, message: e.message }))));
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      // No made-to-order quote on this order: nothing to charge for making it.
      expect(results.find((r) => r.ok)).toEqual({ ok: true, jobBagNumber: 'JB-DASH-1', vendorName: 'Platform Foundry', makingCharge: null });
      expect(await db.platformCharge.count({ where: { castingOrderId: target!.id } })).toBe(0);

      const after = await db.castingOrder.findUniqueOrThrow({
        where: { id: target!.id },
        include: { vendor: true, routeSteps: { orderBy: { sequence: 'asc' } } },
      });
      expect(after).toMatchObject({ status: 'IN_PRODUCTION', currentStage: 'CAD_PREP' });
      expect(after.vendor?.name).toBe('Platform Foundry');
      expect(after.routeSteps.map((s) => s.status)).toEqual(['IN_PROGRESS', 'PENDING', 'PENDING']);
      expect(after.routeSteps[0]!.startedAt).not.toBeNull();
      expect(await db.castingVendor.count({ where: { name: 'Platform Foundry' } })).toBe(1);

      const again = await fulfillViaFoundry(db, stripeTenant.id, target!.id, 'Platform Foundry');
      expect(again).toEqual({ ok: false, message: 'JB-DASH-1 has already been sent to production.' });
    });

    it('shows what it costs to have us make an order, and charges it when the order is sent to us', async () => {
      const made = await order(7, stripeTenant.id);
      const quote = {
        price: '330.38', currency: 'USD', metalValue: '254.14', markupPercent: 30, quotedAt: '2026-11-29T00:00:00.000Z',
        parts: [{ metal: 'GOLD', grams: 5.63, purity: 0.585, usdPerOunce: 2400, pricedAt: '2026-11-29T00:00:00.000Z' }],
      };
      await db.castingOrder.update({ where: { id: made.id }, data: { manufacturingQuote: quote } });
      const row = (await listOrders(db, stripeTenant.id)).find((r) => r.id === made.id)!;
      expect(row.making).toEqual({ price: '330.38', detail: '5.63 g of 14K gold at $2,400/oz, + 30%' });

      const result = await fulfillViaFoundry(db, stripeTenant.id, made.id, 'Platform Foundry');
      expect(result).toEqual({ ok: true, jobBagNumber: 'JB-DASH-7', vendorName: 'Platform Foundry', makingCharge: '330.38' });
      const charges = await db.platformCharge.findMany({ where: { castingOrderId: made.id } });
      expect(charges).toHaveLength(1);
      expect(charges[0]).toMatchObject({ kind: 'MANUFACTURING', status: 'PENDING', currency: 'USD', tenantId: stripeTenant.id });
      expect(charges[0]!.amount.toFixed(2)).toBe('330.38');
      expect(charges[0]!.basis.toFixed(2)).toBe('254.14');
    });

    it('refuses held orders and other tenants’ orders', async () => {
      const held = await db.castingOrder.findFirstOrThrow({ where: { jobBagNumber: 'JB-DASH-2' } });
      const result = await fulfillViaFoundry(db, stripeTenant.id, held.id, 'Platform Foundry');
      expect(result.ok).toBe(false);
      expect((result as { message: string }).message).toMatch(/on hold.*Paid 10\.00/);
      expect((await db.castingOrder.findUniqueOrThrow({ where: { id: held.id } })).status).toBe('ON_HOLD');

      const theirs = await db.castingOrder.findFirstOrThrow({ where: { jobBagNumber: 'JB-DASH-3' } });
      expect(await fulfillViaFoundry(db, stripeTenant.id, theirs.id, 'Platform Foundry')).toEqual({ ok: false, message: 'Order not found.' });
      expect((await db.castingOrder.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe('CONFIRMED');
    });

    it('does not send work to a foundry that is switched off', async () => {
      await db.castingVendor.update({ where: { name: 'Platform Foundry' }, data: { isActive: false } });
      const theirs = await db.castingOrder.findFirstOrThrow({ where: { jobBagNumber: 'JB-DASH-3' } });
      const result = await fulfillViaFoundry(db, shopifyTenant.id, theirs.id, 'Platform Foundry');
      expect(result).toEqual({ ok: false, message: 'Platform Foundry is not accepting orders at the moment.' });
      await db.castingVendor.update({ where: { name: 'Platform Foundry' }, data: { isActive: true } });
    });
  });

  // ── Workshop (the platform owner's foundry pages) ───────────────────────────

  describe('Workshop', () => {
    const quote = (grams: number) => ({
      price: '200.00', currency: 'USD', metalValue: '150.00', markupPercent: 30, quotedAt: '2026-12-01T00:00:00.000Z',
      parts: [{ metal: 'GOLD', grams, purity: 0.585, usdPerOunce: 2400, pricedAt: '2026-12-01T00:00:00.000Z' }],
    });
    const ringDesign = { head: 'halo', shank: 'pave', shape: 'round', carat: 1, size: 6, headMetal: 'white', shankMetal: 'white', karat: '14k' };
    let customId: string;
    let catalogueId: string;

    beforeAll(async () => {
      const foundry = await db.castingVendor.findUniqueOrThrow({ where: { name: 'Platform Foundry' } });
      const other = await db.castingVendor.create({ data: { name: 'Another Caster' } });
      const designed = await db.virtualSetting.create({
        data: {
          sku: 'D-2', name: 'Designed Solitaire', style: 'SOLITAIRE', compatibleShapes: ['ROUND', 'OVAL'],
          centerCaratMin: '0.5', centerCaratMax: '3', cadId: 'ENGINE-D2',
          design: { head: 'four-prong', shank: 'classic' },
          variants: { create: { metal: 'YELLOW_GOLD_18K', castingCost: '0' } },
        },
        include: { variants: true },
      });
      const base = {
        status: 'IN_PRODUCTION' as const, currentStage: 'CAD_PREP' as const, ringSize: '6', castingCost: '0', stoneCost: '0', retailTotal: '3000',
        centerStoneSnapshot: { inventory: 'FEED', carat: '1.2', shape: 'OVAL', wholesalePrice: '900.00' },
      };
      const custom = await db.castingOrder.create({
        data: {
          ...base, tenantId: shopifyTenant.id, jobBagNumber: 'JB-WS-1', externalOrderId: '2001', vendorId: foundry.id,
          customDesign: { kind: 'ring', design: ringDesign, title: 'Custom ring', specs: { head: 'halo', metal: { head: { label: '14k White gold' }, shank: { label: '14k White gold' } } } },
          manufacturingQuote: quote(2.5),
        },
      });
      const catalogue = await db.castingOrder.create({
        data: {
          ...base, tenantId: stripeTenant.id, jobBagNumber: 'JB-WS-2', externalOrderId: '2002', vendorId: foundry.id,
          settingVariantId: designed.variants[0]!.id, metal: 'YELLOW_GOLD_18K', cadId: 'ENGINE-D2', manufacturingQuote: quote(3),
        },
      });
      await db.castingOrder.create({
        data: { ...base, tenantId: stripeTenant.id, jobBagNumber: 'JB-WS-3', externalOrderId: '2003', vendorId: other.id, settingVariantId: variantId, metal: 'WHITE_GOLD_14K', cadId: 'CAD-D' },
      });
      customId = custom.id;
      catalogueId = catalogue.id;
    });

    it('lists every store’s pieces sent to the platform foundry, and only those', async () => {
      const rows = await listFoundryOrders(db, 'Platform Foundry');
      expect(rows.map((r) => r.jobBagNumber).sort()).toEqual(['JB-DASH-1', 'JB-DASH-7', 'JB-WS-1', 'JB-WS-2']);
      const custom = rows.find((r) => r.id === customId)!;
      expect(custom).toMatchObject({ storeName: 'Shopify Jeweler', style: 'Halo ring', metal: '14k White gold', pricedGrams: 2.5, makingPrice: '200.00' });
      expect(custom.engine).toEqual({ kind: 'ring', design: ringDesign });
      expect(rows.find((r) => r.jobBagNumber === 'JB-DASH-1')!.engine).toBeNull();
      expect(JSON.stringify(rows)).not.toMatch(/900\.00|wholesale|castingCost|stoneCost/);
      expect(await foundryOrder(db, 'Another Caster', customId)).toBeNull();
    });

    it('rebuilds a catalogue design with the order’s own stone, metal and size', async () => {
      const row = (await foundryOrder(db, 'Platform Foundry', catalogueId))!;
      expect(row.engine).toEqual({
        kind: 'ring',
        design: { head: 'four-prong', shank: 'classic', shape: 'oval', carat: 1.2, size: 6, headMetal: 'yellow', shankMetal: 'yellow', karat: '18k' },
      });
      // A library ring (made from its own CAD file) has no engine design.
      expect(engineDesign({ customDesign: null, ringSize: 6, centerStoneSnapshot: {}, metal: 'WHITE_GOLD_14K', settingDesign: { cad: { version: 1 } } })).toBeNull();
      // Two-tone: the head in its own metal, the gold's karat for the ring (platinum takes none).
      const twoTone = (metal: 'YELLOW_GOLD_14K' | 'PLATINUM_950', headMetal: 'WHITE_GOLD_14K' | 'PLATINUM_950' | 'ROSE_GOLD_14K') =>
        engineDesign({ customDesign: null, ringSize: 6, centerStoneSnapshot: {}, metal, headMetal, settingDesign: { head: 'halo', shank: 'twist' } })?.design;
      expect(twoTone('YELLOW_GOLD_14K', 'WHITE_GOLD_14K')).toMatchObject({ headMetal: 'white', shankMetal: 'yellow', karat: '14k' });
      expect(twoTone('YELLOW_GOLD_14K', 'PLATINUM_950')).toMatchObject({ headMetal: 'platinum', shankMetal: 'yellow', karat: '14k' });
      expect(twoTone('PLATINUM_950', 'ROSE_GOLD_14K')).toMatchObject({ headMetal: 'rose', shankMetal: 'platinum', karat: '14k' });
      expect(metalLabel('YELLOW_GOLD_14K', 'PLATINUM_950')).toBe('14K Yellow Gold (Platinum 950 head)');
      expect(metalLabel('YELLOW_GOLD_14K', null)).toBe('14K Yellow Gold');
    });

    it('makes the maker pack: a measurement sheet and the model as STL', async () => {
      const sheet = await makerSheet('ring', ringDesign);
      expect(sheet.title).toBe('Halo ring, Pavé band');
      expect(sheet.sections.map((s) => s.title)).toEqual(['Measurements', 'Stones', expect.stringMatching(/^Metal/)]);
      expect(sheet.sections[0]!.rows[0]).toEqual(['Ring size', 'US 6 (inside 16.51 mm across)']);
      expect(sheet.grams).toBeGreaterThan(1.5);
      expect(sheet.grams).toBeLessThan(4);
      for (const part of ['metal', 'stones'] as const) {
        const stl = await makerStl('ring', ringDesign, part, 'JB-WS-1');
        const triangles = new DataView(stl.buffer, stl.byteOffset).getUint32(80, true);
        expect(triangles).toBeGreaterThan(100);
        expect(stl.length).toBe(84 + triangles * 50);
        expect(new TextDecoder().decode(stl.subarray(0, 16))).toBe(`JB-WS-1 ${part}`.padEnd(16, '\0'));
      }
    }, 30_000);

    it('records the CAD and cast weights and reports how far they are from the price', async () => {
      expect(weightReport(await listFoundryOrders(db, 'Platform Foundry'))).toEqual([]);
      expect(await recordWeights(db, 'Platform Foundry', customId, { cadGrams: 3, castGrams: null })).toEqual({ ok: true });
      expect(await recordWeights(db, 'Platform Foundry', catalogueId, { cadGrams: 2.85, castGrams: 3.3 })).toEqual({ ok: true });
      expect(await recordWeights(db, 'Platform Foundry', customId, { cadGrams: -1, castGrams: null })).toMatchObject({ ok: false });
      const theirs = await db.castingOrder.findFirstOrThrow({ where: { jobBagNumber: 'JB-WS-3' } });
      expect(await recordWeights(db, 'Platform Foundry', theirs.id, { cadGrams: 3, castGrams: 3 })).toEqual({ ok: false, message: 'Order not found.' });

      const rows = await listFoundryOrders(db, 'Platform Foundry');
      expect(rows.find((r) => r.id === customId)).toMatchObject({ cadGrams: 3, castGrams: null });
      expect(rows.find((r) => r.id === customId)!.weighedAt).toBeInstanceOf(Date);
      const report = weightReport(rows);
      expect(report.map((l) => l.label)).toEqual(['All pieces', 'Designed Solitaire', 'Halo ring']);
      // CAD: +20% and −5% → +7.5% on average; cast: +10% (one piece).
      expect(report[0]!.cad!.count).toBe(2);
      expect(report[0]!.cad!.percent).toBeCloseTo(7.5, 6);
      expect(report[0]!.cast).toEqual({ count: 1, percent: expect.closeTo(10, 6) });
      expect(report[2]).toEqual({ label: 'Halo ring', cad: { count: 1, percent: expect.closeTo(20, 6) }, cast: null });

      // Clearing both weights clears when it was weighed.
      await recordWeights(db, 'Platform Foundry', customId, { cadGrams: null, castGrams: null });
      expect((await foundryOrder(db, 'Platform Foundry', customId))!.weighedAt).toBeNull();
    });
  });
  describe('stores (the Workshop)', () => {
    const parsed = (form: Parameters<typeof parseNewStore>[0]) => {
      const r = parseNewStore(form);
      if (!r.ok) throw new Error(r.error);
      return r.store;
    };

    it('adds a store with its web addresses, a sign-in key and a website key', async () => {
      const result = await addStore(db, parsed({ name: 'Smith Jewelers', platform: 'WOOCOMMERCE', address: 'smithjewelers.com', fee: '2.5' }));
      if (!result.ok) throw new Error(result.error);
      expect(result.signInKey).toMatch(/^sk_live_/);
      expect(result.websiteKey).toMatch(/^pk_live_/);
      expect(result.store.hosts).toEqual(['smithjewelers.com', 'www.smithjewelers.com']);

      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: result.store.id }, include: { domains: true, apiKeys: true } });
      expect(tenant).toMatchObject({ slug: 'smith-jewelers', platformType: 'WOOCOMMERCE', platformStoreId: 'https://smithjewelers.com', subscriptionStatus: 'TRIALING' });
      expect(Number(tenant.transactionFeePercent)).toBe(2.5);
      expect(tenant.domains.find((d) => d.isPrimary)?.hostname).toBe('smithjewelers.com');
      // Only hashes are kept, and each key is of its kind.
      const byHash = (key: string) => tenant.apiKeys.find((k) => k.keyHash === hashApiKey(key));
      expect(byHash(result.signInKey)).toMatchObject({ type: 'SECRET', label: 'Sign-in key', prefix: result.signInKey.slice(0, 12) });
      expect(byHash(result.websiteKey!)).toMatchObject({ type: 'PUBLISHABLE', label: 'Website key' });
      expect(JSON.stringify(tenant.apiKeys)).not.toContain(result.signInKey);
    });

    it('gives Shopify stores only a sign-in key, and refuses a shop or address already added', async () => {
      const shopify = await addStore(db, parsed({ name: 'Ring Co', platform: 'SHOPIFY', address: 'ring-co' }));
      if (!shopify.ok) throw new Error(shopify.error);
      expect(shopify.websiteKey).toBeNull();
      expect(await db.tenantDomain.count({ where: { tenantId: shopify.store.id } })).toBe(0);

      expect(await addStore(db, parsed({ name: 'Ring Co again', platform: 'SHOPIFY', address: 'ring-co.myshopify.com' }))).toEqual({
        ok: false,
        error: 'That shop is already added, as Ring Co.',
      });
      expect(await addStore(db, parsed({ name: 'Copycat', platform: 'CUSTOM', address: 'www.smithjewelers.com' }))).toEqual({
        ok: false,
        error: 'smithjewelers.com already belongs to Smith Jewelers.',
      });
      // The same name again gets its own short name.
      const twin = await addStore(db, parsed({ name: 'Smith Jewelers', platform: 'WIX', address: 'smith-wix.com' }));
      if (!twin.ok) throw new Error(twin.error);
      expect((await db.tenant.findUniqueOrThrow({ where: { id: twin.store.id } })).slug).toBe('smith-jewelers-2');
    });

    it('replaces a lost key: the old one stops working', async () => {
      const store = (await listStores(db)).find((s) => s.name === 'Smith Jewelers' && s.platform === 'WOOCOMMERCE')!;
      const old = store.keys.find((k) => k.type === 'SECRET')!;
      const made = await replaceKey(db, store.id, 'SECRET');
      if (!made.ok) throw new Error(made.error);
      const keys = await db.apiKey.findMany({ where: { tenantId: store.id, type: 'SECRET' } });
      expect(keys).toHaveLength(2);
      expect(keys.find((k) => k.id === old.id)!.revokedAt).toBeInstanceOf(Date);
      expect(keys.find((k) => k.keyHash === hashApiKey(made.key))!.revokedAt).toBeNull();
      // Website keys are replaced the same way; Shopify stores have none.
      expect(await replaceKey(db, store.id, 'PUBLISHABLE')).toMatchObject({ ok: true });
      const ringCo = (await listStores(db)).find((s) => s.name === 'Ring Co')!;
      expect(await replaceKey(db, ringCo.id, 'PUBLISHABLE')).toMatchObject({ ok: false });
    });

    it('adds another web address, once', async () => {
      const store = (await listStores(db)).find((s) => s.name === 'Smith Jewelers' && s.platform === 'WOOCOMMERCE')!;
      expect(await addAddress(db, store.id, 'https://shop.smithjewelers.com')).toEqual({ ok: true, added: ['shop.smithjewelers.com'] });
      expect(await addAddress(db, store.id, 'shop.smithjewelers.com')).toEqual({ ok: false, error: 'That address is already on the list.' });
      expect(await addAddress(db, store.id, 'smith-wix.com')).toEqual({ ok: false, error: 'smith-wix.com already belongs to Smith Jewelers.' });
      expect(await addAddress(db, store.id, 'nope')).toMatchObject({ ok: false });
      expect((await storeById(db, store.id))!.hosts).toEqual(['smithjewelers.com', 'shop.smithjewelers.com', 'www.smithjewelers.com']);
    });

    it('lists real stores only, and knows where the ring builders server is', async () => {
      const names = (await listStores(db)).map((s) => s.name);
      expect(names).toEqual(expect.arrayContaining(['Smith Jewelers', 'Ring Co', 'Woo Jeweler']));
      expect(await knownAddresses(db, { RENDER_EXTERNAL_HOSTNAME: 'dash-x.onrender.com' }, 'http://localhost:3100')).toEqual({
        dashboard: 'https://dash-x.onrender.com',
        api: null,
      });
      await db.appState.upsert({ where: { key: API_ADDRESS_KEY }, create: { key: API_ADDRESS_KEY, value: { url: 'https://api-x.onrender.com' } }, update: { value: { url: 'https://api-x.onrender.com' } } });
      expect(await knownAddresses(db, {}, 'http://localhost:3100')).toEqual({ dashboard: 'http://localhost:3100', api: 'https://api-x.onrender.com' });
      await db.appState.delete({ where: { key: API_ADDRESS_KEY } });
    });

    it('refuses on the practice server, where the practice shop cannot run beside a real store', async () => {
      expect(await isPracticeServer(db)).toBe(false);
      const practice = await db.tenant.create({ data: { name: 'Practice Store', slug: 'practice', platformType: 'WOOCOMMERCE' } });
      try {
        expect(await isPracticeServer(db)).toBe(true);
        expect(await addStore(db, parsed({ name: 'Real One', platform: 'CUSTOM', address: 'real-one.com' }))).toMatchObject({
          ok: false,
          error: expect.stringMatching(/^This is the practice server/),
        });
        expect((await listStores(db)).map((s) => s.name)).not.toContain('Practice Store');
        expect(await replaceKey(db, practice.id, 'SECRET')).toEqual({ ok: false, error: 'Store not found.' });
      } finally {
        await db.tenant.delete({ where: { id: practice.id } });
      }
    });
  });
});
