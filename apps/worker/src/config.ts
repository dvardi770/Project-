import type { SpotMetal } from '@jewelry/db';
import { parseEncryptionKey } from '@jewelry/platforms';
import { z } from 'zod';
import type { MetalPriceSource } from './jobs/metalPrices';

const schema = z.object({
  REDIS_URL: z.string().url().optional(),
  CREDENTIALS_ENCRYPTION_KEY: z.string().optional(),
  NIVODA_USERNAME: z.string().optional(),
  NIVODA_PASSWORD: z.string().optional(),
  NIVODA_ENDPOINT: z.string().url().optional(),
  NIVODA_PRICE_UNIT: z.enum(['cents', 'dollars']).default('cents'),
  NIVODA_AUTO_HOLD: z.enum(['true', 'false']).default('false'),
  // Nivoda asks for at least 30 seconds between requests; lower it only if Nivoda agrees.
  NIVODA_REQUEST_GAP_SECONDS: z.coerce.number().min(0).default(30),
  SUPPLIER_HOLD_INTERVAL_MINUTES: z.coerce.number().int().min(1).default(5),
  FEED_SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(360),
  CLEANUP_INTERVAL_MINUTES: z.coerce.number().int().min(1).default(60),
  // Platform charges (fees on sales, made-to-order work): billed through Shopify or Stripe.
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_API_BASE: z.string().url().default('https://api.stripe.com'),
  CHARGES_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(60),
  // Daily metal prices for made-to-order quotes: metalpriceapi | goldapi | manual.
  METAL_PRICE_PROVIDER: z.enum(['metalpriceapi', 'goldapi', 'manual']).optional(),
  METAL_PRICE_API_KEY: z.string().optional(),
  // For "manual": "GOLD=2400,PLATINUM=950,PALLADIUM=1000,SILVER=30" (USD per troy ounce).
  METAL_PRICES_USD_PER_OUNCE: z.string().optional(),
  METAL_PRICE_INTERVAL_MINUTES: z.coerce.number().int().min(60).default(1440),
  // Rings added to the shop from the design library: their 3D is prepared, and their price follows
  // the metal price (keep these the same as the dashboard's).
  CAD_SHOP_INTERVAL_MINUTES: z.coerce.number().int().min(1).default(1),
  MANUFACTURING_MARKUP_PERCENT: z.coerce.number().min(0).max(1000).default(30),
  ACCENT_DIAMOND_USD_PER_CARAT: z.coerce.number().min(0).optional(),
});

export interface WorkerConfig {
  redisUrl?: string;
  credentialsKey: Buffer | null;
  /** Null when no Nivoda account is configured; the feed sync is then skipped. */
  nivoda: {
    username: string;
    password: string;
    endpoint?: string;
    priceUnit: 'cents' | 'dollars';
    requestGapMs: number;
  } | null;
  /** Reserve ordered Nivoda stones with Nivoda automatically. Off unless NIVODA_AUTO_HOLD=true. */
  nivodaAutoHold: boolean;
  supplierHoldIntervalMs: number;
  feedSyncIntervalMs: number;
  cleanupIntervalMs: number;
  stripe: { secretKey: string; apiBase: string } | null;
  chargesIntervalMs: number;
  /** Null when no source is configured; made-to-order quotes then wait for prices. */
  metalPrices: MetalPriceSource | null;
  metalPriceIntervalMs: number;
  cadShopIntervalMs: number;
  shopPricing: { markupPercent: number; accentUsdPerCarat: number | null };
}

/** "GOLD=2400,PLATINUM=950" → { GOLD: 2400, PLATINUM: 950 }. */
function manualPrices(text: string): Partial<Record<SpotMetal, number>> {
  const out: Partial<Record<SpotMetal, number>> = {};
  for (const part of text.split(',')) {
    const [k, v] = part.split('=').map((x) => x.trim());
    const metal = k?.toUpperCase();
    if (metal && ['GOLD', 'PLATINUM', 'PALLADIUM', 'SILVER'].includes(metal) && Number(v) > 0) out[metal as SpotMetal] = Number(v);
  }
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  // A setting left empty (as in .env.example, or left blank on a host) counts as not set.
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const e = parsed.data;
  return {
    redisUrl: e.REDIS_URL,
    credentialsKey: e.CREDENTIALS_ENCRYPTION_KEY ? parseEncryptionKey(e.CREDENTIALS_ENCRYPTION_KEY) : null,
    nivoda:
      e.NIVODA_USERNAME && e.NIVODA_PASSWORD
        ? {
            username: e.NIVODA_USERNAME,
            password: e.NIVODA_PASSWORD,
            endpoint: e.NIVODA_ENDPOINT,
            priceUnit: e.NIVODA_PRICE_UNIT,
            requestGapMs: e.NIVODA_REQUEST_GAP_SECONDS * 1000,
          }
        : null,
    nivodaAutoHold: e.NIVODA_AUTO_HOLD === 'true',
    supplierHoldIntervalMs: e.SUPPLIER_HOLD_INTERVAL_MINUTES * 60_000,
    feedSyncIntervalMs: e.FEED_SYNC_INTERVAL_MINUTES * 60_000,
    cleanupIntervalMs: e.CLEANUP_INTERVAL_MINUTES * 60_000,
    stripe: e.STRIPE_SECRET_KEY ? { secretKey: e.STRIPE_SECRET_KEY, apiBase: e.STRIPE_API_BASE.replace(/\/+$/, '') } : null,
    chargesIntervalMs: e.CHARGES_INTERVAL_MINUTES * 60_000,
    metalPrices: (() => {
      if (!e.METAL_PRICE_PROVIDER) return null;
      if (e.METAL_PRICE_PROVIDER === 'manual') return { provider: 'manual' as const, prices: manualPrices(e.METAL_PRICES_USD_PER_OUNCE ?? '') };
      if (!e.METAL_PRICE_API_KEY) throw new Error(`Invalid environment: METAL_PRICE_API_KEY is needed for ${e.METAL_PRICE_PROVIDER}`);
      return { provider: e.METAL_PRICE_PROVIDER, apiKey: e.METAL_PRICE_API_KEY };
    })(),
    metalPriceIntervalMs: e.METAL_PRICE_INTERVAL_MINUTES * 60_000,
    cadShopIntervalMs: e.CAD_SHOP_INTERVAL_MINUTES * 60_000,
    shopPricing: { markupPercent: e.MANUFACTURING_MARKUP_PERCENT, accentUsdPerCarat: e.ACCENT_DIAMOND_USD_PER_CARAT ?? null },
  };
}
