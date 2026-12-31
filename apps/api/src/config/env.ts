import { publicAddress } from '@jewelry/shared/dashboard-address';
import { FeedSource } from '@jewelry/db';
import { parseEncryptionKey } from '@jewelry/platforms';
import { z } from 'zod';
import { DEFAULT_BUILDER_DIR } from '../services/customDesign';
import { DEFAULT_SITE_DIR } from '../services/stripe';

const csv = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  REDIS_URL: z.string().url().optional(),
  BUNDLE_SIGNING_SECRET: z.string().min(32, 'must be at least 32 characters'),
  BUNDLE_TTL_SECONDS: z.coerce.number().int().min(60).default(1800),
  SEARCH_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).default(60),
  PLATFORM_FEEDS: z.string().default('NIVODA'),
  CORS_DEV_ORIGINS: z.string().optional(),
  CREDENTIALS_ENCRYPTION_KEY: z.string().optional(),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(240),
  CHECKOUT_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(30),
  SHOPIFY_APP_SECRET: z.string().min(1).optional(),
  WIDGET_SCRIPT_URL: z.string().url().optional(),
  WIDGET_BUNDLE_PATH: z.string().optional(),
  RENDERS_DIR: z.string().optional(),
  RENDERS_PUBLIC_URL: z.string().url().optional(),
  BUILDER_DIR: z.string().optional(),
  // The store's own website (apps/site), served at /: which store it sells for, and its name.
  SITE_STORE: z.string().optional(),
  SITE_BRAND: z.string().default('Meloré'),
  SITE_DIR: z.string().optional(),
  // A demo shop (the platform owner's showcase on the live server): everything works up to the bag,
  // and nothing is sold, even where STRIPE_SECRET_KEY is set for billing.
  SITE_DEMO: z.enum(['true', 'false', '']).optional(),
  // The merchant dashboard's address ("https://…", or a bare host name as Render gives it).
  MERCHANT_URL: z.string().optional(),
  // Stripe Checkout for the site; without it a practice store takes practice orders (no payment).
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  // Countries rings are shipped to (Stripe asks for the address), e.g. "US,CA,GB".
  SHIP_TO_COUNTRIES: z.string().default('US'),
  PRACTICE_SITE: z.string().optional(),
  // The platform's fee on each ring-builder sale, in percent (a store may have its own).
  TRANSACTION_FEE_PERCENT: z.coerce.number().min(0).max(100).default(3),
  // Made-to-order quotes: the metal's value at the day's price plus this markup, in percent.
  MANUFACTURING_MARKUP_PERCENT: z.coerce.number().min(0).max(1000).default(30),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  redisUrl?: string;
  bundleSigningSecret: string;
  bundleTtlSeconds: number;
  searchCacheTtlSeconds: number;
  /** Feeds every tenant can search through the platform's own account. */
  platformFeeds: FeedSource[];
  /** Exact origins (scheme://host[:port]) allowed in addition to tenant domains. */
  corsDevOrigins: string[];
  /** Key for storefront credentials stored in the database. Without it checkout and webhooks are disabled. */
  credentialsKey: Buffer | null;
  /** Requests per minute per API key and client address. */
  rateLimitPerMinute: number;
  /** Tighter limit for the endpoints that create bundles and checkouts. */
  checkoutRateLimitPerMinute: number;
  /** Client secret of the Shopify app; signs App Proxy requests. Per-store secrets are also accepted. */
  shopifyAppSecret?: string;
  /** Public URL of the widget script (a CDN). Default: served by this API at /widget/jewelry-configurator.js. */
  widgetScriptUrl?: string;
  /** Where the built widget script is on disk. Default: apps/widget/dist/jewelry-configurator.js. */
  widgetBundlePath?: string;
  /** Folder of render collections made by apps/ring-lab (served at /renders/ unless rendersPublicUrl is set). */
  rendersDir?: string;
  /** Public URL of the same folder on a CDN. Default: this API's own /renders/. */
  rendersPublicUrl?: string;
  /** The 3D ring and band builders (apps/ring-lab/configurator): served at /builder/, and their engine prices custom designs. */
  builderDir: string;
  /** The platform's fee on each ring-builder sale, in percent, unless a store has its own. */
  transactionFeePercent: number;
  /** Markup on the metal's value in made-to-order quotes, in percent. */
  manufacturingMarkupPercent: number;
  /** The store's own website, or null when this server shows none. */
  site: {
    store: string;
    brand: string;
    dir: string;
    merchantUrl: string | null;
    stripe: { secretKey: string; webhookSecret: string | null } | null;
    shipTo: string[];
    /** A demo shop: it takes no orders (and so no payments). */
    demo: boolean;
  } | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${problems}`);
  }
  const e = parsed.data;
  const feeds = csv(e.PLATFORM_FEEDS).map((f) => f.toUpperCase());
  const unknown = feeds.filter((f) => !(f in FeedSource));
  if (unknown.length) throw new Error(`Invalid environment: PLATFORM_FEEDS has unknown feed ${unknown.join(', ')}`);

  let credentialsKey: Buffer | null = null;
  if (e.CREDENTIALS_ENCRYPTION_KEY) {
    try {
      credentialsKey = parseEncryptionKey(e.CREDENTIALS_ENCRYPTION_KEY);
    } catch (err) {
      throw new Error(`Invalid environment: CREDENTIALS_ENCRYPTION_KEY: ${(err as Error).message}`);
    }
  }

  return {
    nodeEnv: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    redisUrl: e.REDIS_URL,
    bundleSigningSecret: e.BUNDLE_SIGNING_SECRET,
    bundleTtlSeconds: e.BUNDLE_TTL_SECONDS,
    searchCacheTtlSeconds: e.SEARCH_CACHE_TTL_SECONDS,
    platformFeeds: feeds as FeedSource[],
    corsDevOrigins: csv(e.CORS_DEV_ORIGINS),
    credentialsKey,
    rateLimitPerMinute: e.RATE_LIMIT_PER_MINUTE,
    checkoutRateLimitPerMinute: e.CHECKOUT_RATE_LIMIT_PER_MINUTE,
    shopifyAppSecret: e.SHOPIFY_APP_SECRET,
    widgetScriptUrl: e.WIDGET_SCRIPT_URL,
    widgetBundlePath: e.WIDGET_BUNDLE_PATH,
    rendersDir: e.RENDERS_DIR,
    rendersPublicUrl: e.RENDERS_PUBLIC_URL?.replace(/\/+$/, ''),
    builderDir: e.BUILDER_DIR ?? DEFAULT_BUILDER_DIR,
    transactionFeePercent: e.TRANSACTION_FEE_PERCENT,
    manufacturingMarkupPercent: e.MANUFACTURING_MARKUP_PERCENT,
    site: (() => {
      // A practice server sells for its practice store unless told otherwise.
      const store = e.SITE_STORE ?? (e.PRACTICE_SITE ? 'practice' : undefined);
      if (!store) return null;
      return {
        store,
        brand: e.SITE_BRAND,
        dir: e.SITE_DIR ?? DEFAULT_SITE_DIR,
        // A web address only: Render's internal name for the dashboard (no dot) is not one, and then the
        // Merchant link uses the address the dashboard noted in the database.
        merchantUrl: publicAddress(e.MERCHANT_URL),
        // A demo shop never takes payments, though the server may hold a Stripe key for billing.
        stripe: e.STRIPE_SECRET_KEY && e.SITE_DEMO !== 'true' ? { secretKey: e.STRIPE_SECRET_KEY, webhookSecret: e.STRIPE_WEBHOOK_SECRET ?? null } : null,
        shipTo: csv(e.SHIP_TO_COUNTRIES).map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)),
        demo: e.SITE_DEMO === 'true',
      };
    })(),
  };
}
