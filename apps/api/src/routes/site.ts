/**
 * The store's own website (apps/site), when SITE_STORE (or a practice server's PRACTICE_SITE)
 * names the store it sells for:
 *
 *   GET  /, /shop, /ring-builder, /band-builder, /eternity-builder, /cart, /order/:ref   the pages
 *   GET  /site/assets/*                                              its styles, script and logo
 *   *    /site/api/v1/…        the storefront API for that store (settings, diamonds, bundle quotes)
 *   GET  /site/api/v1/eternity-styles   the store's eternity builder styles
 *   POST /site/api/v1/custom/quote   price a design from the 3D builders (creates nothing)
 *   POST /site/api/v1/bag/checkout   the bag: everything re-priced, then paid with Stripe Checkout,
 *                                    or, for a practice store without Stripe, ordered at once
 *   GET  /site/api/v1/orders/:ref    what an order became (for its confirmation page)
 *   POST /webhooks/stripe/site       Stripe says a checkout was paid
 *
 * The pages talk to the API on the same address, so they carry no key: the store is fixed here.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Prisma } from '@jewelry/db';
import { DASHBOARD_ADDRESS_KEY, publicAddress } from '@jewelry/shared/dashboard-address';
import { usSizeOfCircumference } from '@jewelry/shared/ring-size';
import type { NormalizedOrder } from '@jewelry/platforms';
import { z } from 'zod';
import { verifyBundleToken } from '../common/bundleToken';
import { ttlMemo } from '../common/cache';
import type { AppDeps } from '../common/context';
import { HttpError, badRequest, conflict, forbidden, notFound, unauthorized, unprocessable } from '../common/errors';
import { assertSubscribed, toTenantContext } from '../common/tenantAuth';
import { metalLabel, resolveBundle } from '../services/bundle';
import { InvalidDesign, priceDesign } from '../services/customDesign';
import { eternityStyleList, eternityStyleLoader } from '../services/eternityStyles';
import { ingestPaidOrder } from '../services/orderIntake';
import { createStripeCheckout, verifyStripeSignature } from '../services/stripe';
import { cartRoutes } from './cart';
import { diamondRoutes } from './diamonds';
import { settingRoutes } from './settings';

const PAGES: Record<string, { file: string; title: string }> = {
  '/': { file: 'home.html', title: '' },
  '/shop': { file: 'shop.html', title: 'Shop' },
  '/ring-builder': { file: 'ring-builder.html', title: 'Design your ring' },
  '/band-builder': { file: 'band-builder.html', title: 'Wedding bands' },
  '/eternity-builder': { file: 'eternity-builder.html', title: 'Eternity bands' },
  '/cart': { file: 'cart.html', title: 'Your bag' },
  '/order': { file: 'order.html', title: 'Your order' },
};
const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const REF = /^ML-[0-9A-HJKMNP-TV-Z]{8}$/;
const CHECKOUT_SESSION_DAYS = 7;

const newRef = () => `ML-${[...randomBytes(8)].map((b) => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b % 32]).join('')}`;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** JSON that is safe inside a <script> element. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const checkoutBody = z.object({
  items: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('bundle'), token: z.string().min(1).max(4000) }),
        z.object({ type: z.literal('custom'), kind: z.enum(['ring', 'band', 'eternity']), design: z.record(z.string(), z.unknown()) }),
      ]),
    )
    .min(1)
    .max(10),
});
const quoteBody = z.object({ kind: z.enum(['ring', 'band', 'eternity']), design: z.record(z.string(), z.unknown()) });

export async function siteRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { db, config } = deps;
  const site = config.site;
  if (!site) return;
  const intakeOptions = { feePercent: config.transactionFeePercent, manufacturingMarkupPercent: config.manufacturingMarkupPercent, builderDir: config.builderDir };

  const findStoreBySlug = ttlMemo(30_000, (slug: string) =>
    db.tenant.findFirst({
      where: { slug, deletedAt: null },
      include: { feedConnections: { where: { isEnabled: true }, select: { source: true } } },
    }),
  );
  const findStore = () => findStoreBySlug(site.store);
  async function store() {
    const tenant = await findStore();
    if (!tenant) throw forbidden('store_not_found', 'This website is not connected to a store.');
    assertSubscribed(tenant);
    return tenant;
  }
  const origin = (request: FastifyRequest) => `${request.protocol}://${request.host}`;

  // ── Pages ──
  const files = new Map<string, { mtimeMs: number; text: string }>();
  async function text(file: string): Promise<string> {
    const path = join(site!.dir, file);
    const { mtimeMs } = await stat(path);
    const hit = files.get(path);
    if (hit && hit.mtimeMs === mtimeMs) return hit.text;
    const t = await readFile(path, 'utf8');
    files.set(path, { mtimeMs, text: t });
    return t;
  }
  async function page(reply: FastifyReply, key: string) {
    const { file, title } = PAGES[key]!;
    const tenant = await findStore();
    const settings = {
      brand: site!.brand,
      merchantUrl: site!.merchantUrl,
      // How the bag is paid: Stripe, or (a practice store without Stripe) a practice order; a demo shop takes no orders.
      payments: site!.demo ? 'demo' : site!.stripe ? 'stripe' : tenant?.slug === 'practice' ? 'practice' : 'none',
      currency: tenant?.defaultCurrency ?? 'USD',
    };
    const [layout, body] = await Promise.all([text('layout.html'), text(file)]);
    const html = layout
      .replace('{{body}}', () => body)
      .replaceAll('{{title}}', escapeHtml(title ? `${title} · ${site!.brand}` : `${site!.brand} · Fine jewellery, made to your design`))
      .replaceAll('{{brand}}', escapeHtml(site!.brand))
      .replaceAll('{{page}}', file.replace('.html', ''))
      .replaceAll('{{merchant}}', site!.merchantUrl ? escapeHtml(site!.merchantUrl) : '/merchant')
      .replace('{{settings}}', () => scriptJson(settings));
    return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(html);
  }
  for (const key of Object.keys(PAGES)) if (key !== '/order') app.get(key, (_req, reply) => page(reply, key));
  app.get('/order/:ref', (_req, reply) => page(reply, '/order'));
  // The Merchant link: MERCHANT_URL when it is a web address, else the address the dashboard noted in
  // the database when it started; with neither, it explains where the dashboard is.
  async function notedDashboard() {
    const row = await db.appState.findUnique({ where: { key: DASHBOARD_ADDRESS_KEY } });
    const noted = row?.value as { url?: unknown } | null | undefined;
    return publicAddress(typeof noted?.url === 'string' ? noted.url : null);
  }
  app.get('/merchant', async (_req, reply) => {
    const to = site.merchantUrl ?? (await notedDashboard());
    return to
      ? reply.redirect(to)
      : reply
          .type('text/plain; charset=utf-8')
          .send('The merchant dashboard has not started yet. Once it has, this link opens it; to link somewhere else, set MERCHANT_URL to the address.');
  });

  let assets: Set<string> | null = null;
  app.get('/site/assets/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    assets ??= new Set(await readdir(join(site.dir, 'assets')).catch(() => []));
    if (!assets.has(file) || !TYPES[extname(file)]) return reply.status(404).type('text/plain').send('Not found.');
    // Checked on every visit (an unchanged file is a short 304), so a deploy shows at once.
    const body = await readFile(join(site.dir, 'assets', file));
    const etag = `"${createHash('sha1').update(body).digest('hex')}"`;
    reply.header('cache-control', 'no-cache').header('etag', etag).header('x-content-type-options', 'nosniff');
    if (request.headers['if-none-match'] === etag) return reply.status(304).send();
    return reply.type(TYPES[extname(file)]!).send(body);
  });

  // ── The storefront API for this store ──
  await app.register(
    async (api) => {
      await api.register(rateLimit, {
        max: config.rateLimitPerMinute,
        timeWindow: '1 minute',
        nameSpace: 'ratelimit:site:',
        skipOnError: true,
        errorResponseBuilder: (_request, context) => new HttpError(429, 'rate_limited', `Too many requests. Retry in ${context.after}.`),
      });
      api.decorateRequest('tenant');
      api.addHook('preParsing', async (request) => {
        request.tenant = toTenantContext(await store(), 'PUBLISHABLE', config);
      });
      await api.register(diamondRoutes, deps);
      await api.register(settingRoutes, deps);
      await api.register(cartRoutes, deps);
      await api.register(siteShopRoutes);
    },
    { prefix: '/site/api/v1' },
  );

  async function siteShopRoutes(api: FastifyInstance) {
    const limited = { config: { rateLimit: { max: config.checkoutRateLimitPerMinute, timeWindow: '1 minute' } } };

    api.get('/eternity-styles', async (_request, reply) => {
      reply.header('cache-control', 'no-cache');
      return eternityStyleList(db, (await store()).id);
    });

    api.post('/custom/quote', limited, async (request) => {
      const { kind, design } = quoteBody.parse(request.body);
      const priced = await price(kind, design);
      return {
        kind,
        title: priced.title,
        price: { amount: priced.total.toFixed(2), currency: priced.currency },
        lines: priced.lines.map((l) => ({ label: l.label, amount: l.amount.toFixed(2) })),
        properties: priced.properties,
      };
    });

    api.post('/bag/checkout', limited, async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const { items } = checkoutBody.parse(request.body);
      const tenant = await store();
      // A demo shop sells nothing: an order would also take a real stone out of every store's list.
      if (site!.demo) throw conflict('demo_shop', 'This is a demo shop: orders are not taken here.');
      // Without Stripe only the practice store can place orders (as if paid; no money moves).
      if (!site!.stripe && tenant.slug !== 'practice') throw conflict('payments_not_configured', 'This shop cannot take payments yet.');
      const ref = newRef();

      // Everything is priced again now: the bag's prices are only what the shopper saw.
      const priced: { data: Prisma.CheckoutSessionUncheckedCreateInput; title: string }[] = [];
      for (const [index, item] of items.entries()) {
        const base = { id: randomUUID(), tenantId: tenant.id, platform: 'CUSTOM' as const, externalCheckoutId: `${ref}/${index + 1}`, expiresAt: new Date(Date.now() + CHECKOUT_SESSION_DAYS * 86_400_000) };
        if (item.type === 'custom') {
          const p = await price(item.kind, item.design, index);
          const amount = p.total.toFixed(2);
          priced.push({
            title: p.title,
            data: {
              ...base,
              customDesign: { kind: p.kind, design: p.design, specs: p.specs, lines: p.lines, title: p.title, metal: p.metal, hasStones: p.hasStones, hasCentre: p.hasCentre } as unknown as Prisma.InputJsonValue,
              ringSize: p.ringSize, engraving: p.engraving, settingPrice: amount, stonePrice: '0', total: amount, currency: p.currency,
            },
          });
          continue;
        }
        const claims = verifyBundleToken(item.token, config.bundleSigningSecret, Date.now(), { allowExpired: true });
        if (!claims || claims.tenantId !== tenant.id) throw badRequest('invalid_item', 'An item in the bag is no longer valid. Remove it and add it again.', { item: index });
        let bundle;
        try {
          bundle = await resolveBundle(deps, request.tenant, { settingVariantId: claims.settingVariantId, stoneSource: claims.stoneSource, stoneId: claims.stoneId, ringSize: claims.ringSize, engraving: claims.engraving });
        } catch (err) {
          if (err instanceof HttpError) throw new HttpError(err.statusCode, err.code, err.message, { item: index });
          throw err;
        }
        priced.push({
          title: bundle.title,
          data: {
            ...base,
            settingVariantId: bundle.variant.id, stoneSource: bundle.stone.source, stoneId: bundle.stone.id, ringSize: bundle.ringSize, engraving: bundle.engraving,
            settingPrice: bundle.settingPrice, stonePrice: bundle.stonePrice, total: bundle.total, currency: bundle.currency, stoneMarkupRuleId: bundle.stoneRuleId,
          },
        });
      }
      const currencies = new Set(priced.map((p) => String(p.data.currency)));
      if (currencies.size !== 1) throw unprocessable('currency_mismatch', 'The bag holds items priced in different currencies.');
      const currency = [...currencies][0]!;
      const total = priced.reduce((s, p) => s.plus(new Prisma.Decimal(p.data.total as Prisma.Decimal.Value)), new Prisma.Decimal(0));

      // Recorded before any payment can exist for them.
      await db.$transaction(priced.map((p) => db.checkoutSession.create({ data: p.data })));
      const lines = priced.map((p) => ({ title: p.title, amount: new Prisma.Decimal(p.data.total as Prisma.Decimal.Value).toFixed(2), currency }));

      if (site!.stripe) {
        const checkout = await createStripeCheckout(deps.fetch ?? fetch, site!.stripe.secretKey, {
          ref,
          storeId: tenant.id,
          bundleIds: priced.map((p) => p.data.id!),
          lines,
          successUrl: `${origin(request)}/order/${ref}?paid=1`,
          cancelUrl: `${origin(request)}/cart`,
          shipTo: site!.shipTo,
        }).catch((err) => {
          request.log.error({ err }, 'Stripe checkout failed');
          throw new HttpError(502, 'payment_unavailable', 'Payment could not be started. Please try again.');
        });
        return { mode: 'stripe', ref, checkoutUrl: checkout.url, total: total.toFixed(2), currency };
      }
      // A practice store without Stripe: the order is placed at once, as if paid. No money moves.
      await ingestPaidOrder(db, tenant.id, siteOrder(ref, currency, priced.map((p) => ({ bundleId: p.data.id!, unitPrice: new Prisma.Decimal(p.data.total as Prisma.Decimal.Value).toFixed(2), lineId: p.data.externalCheckoutId! }))), intakeOptions);
      return { mode: 'practice', ref, orderUrl: `/order/${ref}`, total: total.toFixed(2), currency };
    });

    api.get('/orders/:ref', async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const { ref } = request.params as { ref: string };
      if (!REF.test(ref)) throw notFound('order_not_found', 'Order not found.');
      const tenant = await store();
      const orders = await db.castingOrder.findMany({
        where: { tenantId: tenant.id, externalOrderId: ref },
        orderBy: { createdAt: 'asc' },
        include: { settingVariant: { include: { setting: true } } },
      });
      if (orders.length === 0) {
        const waiting = await db.checkoutSession.count({ where: { tenantId: tenant.id, externalCheckoutId: { startsWith: `${ref}/` } } });
        if (!waiting) throw notFound('order_not_found', 'Order not found.');
        return { ref, status: 'pending' };
      }
      const practice = tenant.slug === 'practice' && !site!.stripe;
      const items = orders.map((o) => {
        const custom = o.customDesign as { title?: string; kind?: string } | null;
        const snap = o.centerStoneSnapshot as { carat?: unknown; shape?: string } | null;
        const stone = snap?.carat ? `${Number(snap.carat).toFixed(2)} ct ${String(snap.shape ?? '').toLowerCase()}` : null;
        const kind = custom?.kind === 'band' || custom?.kind === 'eternity' ? custom.kind : 'ring';
        return {
          title: custom?.title ?? [o.settingVariant?.setting.name, o.metal ? metalLabel(o.metal, o.headMetal) : null, stone].filter(Boolean).join(' · '),
          kind,
          // The workshop's own number, shown only on a practice store, to find the order in the dashboard.
          ...(practice ? { jobBagNumber: o.jobBagNumber } : {}),
          total: o.retailTotal.toFixed(2),
          // Rings keep their US size; bands are made to a US size's inside circumference.
          ringSize: `US ${kind === 'ring' ? Number(o.ringSize) : usSizeOfCircumference(Number(o.ringSize))}`,
          engraving: o.engraving,
        };
      });
      const total = orders.reduce((s, o) => s.plus(o.retailTotal), new Prisma.Decimal(0));
      return { ref, status: 'placed', practice, currency: orders[0]!.currency, total: total.toFixed(2), items };
    });
  }

  const eternityStyle = eternityStyleLoader(db, deps.cadStorage);
  async function price(kind: 'ring' | 'band' | 'eternity', design: unknown, item?: number) {
    try {
      const tenantId = (await store()).id;
      const p = await priceDesign(config.builderDir, kind, design, { eternityStyle: (id) => eternityStyle(tenantId, id) });
      if (!(p.total > 0)) throw new InvalidDesign('it has no price');
      return p;
    } catch (err) {
      if (err instanceof InvalidDesign) throw unprocessable('invalid_design', `This design cannot be made: ${err.message}`, item === undefined ? undefined : { item });
      throw err;
    }
  }

  function siteOrder(ref: string, currency: string, lines: { bundleId: string; unitPrice: string; lineId: string }[], paid = true): NormalizedOrder {
    return {
      platform: 'CUSTOM',
      externalOrderId: ref,
      orderNumber: ref,
      externalCheckoutId: null,
      currency,
      paid,
      customerReference: null,
      lines: lines.map((l) => ({ externalLineItemId: l.lineId, purchasableId: null, unitPrice: l.unitPrice, quantity: 1, bundleId: l.bundleId })),
    };
  }

  // ── Stripe: the checkout was paid ──
  await app.register(async (hook) => {
    // The signature covers the exact bytes sent.
    hook.removeAllContentTypeParsers();
    hook.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
    hook.post('/webhooks/stripe/site', { bodyLimit: 1024 * 1024 }, async (request) => {
      const secret = site.stripe?.webhookSecret;
      if (!secret) throw new HttpError(503, 'webhooks_not_configured', 'Stripe webhooks are not configured on this server.');
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const header = request.headers['stripe-signature'];
      if (!verifyStripeSignature(raw, Array.isArray(header) ? header[0] : header, secret)) throw unauthorized('Invalid webhook signature.');

      const event = JSON.parse(raw.toString('utf8')) as {
        type?: string;
        data?: { object?: { id?: string; payment_status?: string; amount_total?: number; currency?: string; client_reference_id?: string; metadata?: { store?: string; bundles?: string } } };
      };
      const session = event.data?.object;
      if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type ?? '') || session?.payment_status !== 'paid') {
        return { received: true, handled: false };
      }
      const tenant = await store();
      const ref = session.client_reference_id ?? '';
      if (session.metadata?.store !== tenant.id || !REF.test(ref)) return { received: true, handled: false };
      const ids = (session.metadata.bundles ?? '').split(',').filter(Boolean);
      const sessions = await db.checkoutSession.findMany({ where: { tenantId: tenant.id, id: { in: ids } } });
      if (sessions.length === 0) return { received: true, handled: false };
      // Stripe charged the whole bag at once; each line counts as paid when the bag was paid in full.
      const due = sessions.reduce((s, x) => s.plus(x.total), new Prisma.Decimal(0));
      const paidInFull = new Prisma.Decimal(session.amount_total ?? 0).div(100).gte(due);
      const currency = (session.currency ?? sessions[0]!.currency).toUpperCase();
      const result = await ingestPaidOrder(
        db,
        tenant.id,
        siteOrder(ref, currency, sessions.map((x) => ({ bundleId: x.id, unitPrice: paidInFull ? x.total.toFixed(2) : '0', lineId: x.externalCheckoutId ?? x.id }))),
        intakeOptions,
      );
      return { received: true, handled: true, castingOrders: result.created.map((c) => c.jobBagNumber), duplicates: result.duplicates };
    });
  });
}
