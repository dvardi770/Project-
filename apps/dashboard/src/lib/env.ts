import { parseEncryptionKey } from '@jewelry/platforms';
import type { BillingConfig } from './billing';
import type { ShopPricing } from './shop';

/** Read at request time, never at build time, so `next build` needs no secrets. */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export function sessionSecret(): string {
  const secret = required('SESSION_SECRET');
  if (secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  return secret;
}

export function dashboardUrl(): string {
  return required('DASHBOARD_URL').replace(/\/+$/, '');
}

export function foundryName(): string {
  return process.env.PLATFORM_FOUNDRY_NAME?.trim() || 'Platform Foundry';
}

/**
 * The platform owner's key for the Workshop (the foundry's own pages: every store's orders sent
 * to the platform's foundry, maker packs, weights). Unset, or shorter than 24 characters: the
 * Workshop is switched off (stores still sign in as usual).
 */
let warnedShortKey = false;
export function foundryKey(): string | null {
  const key = process.env.FOUNDRY_KEY?.trim();
  if (!key) return null;
  if (key.length < 24) {
    if (!warnedShortKey) console.error('FOUNDRY_KEY must be at least 24 characters: the Workshop is switched off');
    warnedShortKey = true;
    return null;
  }
  return key;
}

function percent(name: string, fallback: number): number {
  const value = process.env[name] === undefined || process.env[name] === '' ? fallback : Number(process.env[name]);
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error(`${name} must be a percentage such as 3`);
  return value;
}

function amount(name: string, fallback: string): string {
  const value = process.env[name] || fallback;
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error(`${name} must be an amount such as 2000.00`);
  return value;
}

export function billingConfig(): BillingConfig {
  const price = process.env.BILLING_PRICE_USD ?? '99.00';
  if (!/^\d+(\.\d{1,2})?$/.test(price)) throw new Error('BILLING_PRICE_USD must be an amount such as 99.00');
  return {
    dashboardUrl: dashboardUrl(),
    planName: process.env.BILLING_PLAN_NAME?.trim() || 'Jewelry Builder',
    priceUsd: price,
    stripeSecretKey: process.env.STRIPE_SECRET_KEY || undefined,
    stripePriceId: process.env.STRIPE_PRICE_ID || undefined,
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || undefined,
    // Only for pointing at a local Stripe stand-in during tests.
    stripeApiBase: process.env.STRIPE_API_BASE || 'https://api.stripe.com',
    shopifyAppSecret: process.env.SHOPIFY_APP_SECRET || undefined,
    shopifyTestCharges: process.env.SHOPIFY_BILLING_TEST === 'true',
    feePercent: percent('TRANSACTION_FEE_PERCENT', 3),
    usageCapUsd: amount('SHOPIFY_USAGE_CAP_USD', '2000.00'),
    credentialsKey: process.env.CREDENTIALS_ENCRYPTION_KEY
      ? parseEncryptionKey(process.env.CREDENTIALS_ENCRYPTION_KEY)
      : null,
  };
}

/**
 * How rings added to the shop from the design library are priced: the metal at the day's price plus
 * MANUFACTURING_MARKUP_PERCENT (keep it the same as the API's), plus accent diamonds at
 * ACCENT_DIAMOND_USD_PER_CARAT when set (otherwise they are not in the price).
 */
export function shopPricing(): ShopPricing {
  const accent = process.env.ACCENT_DIAMOND_USD_PER_CARAT;
  const accentUsdPerCarat = accent ? Number(accent) : null;
  if (accentUsdPerCarat !== null && !(accentUsdPerCarat >= 0)) throw new Error('ACCENT_DIAMOND_USD_PER_CARAT must be an amount such as 600');
  const markup = process.env.MANUFACTURING_MARKUP_PERCENT === undefined || process.env.MANUFACTURING_MARKUP_PERCENT === '' ? 30 : Number(process.env.MANUFACTURING_MARKUP_PERCENT);
  if (!(markup >= 0 && markup <= 1000)) throw new Error('MANUFACTURING_MARKUP_PERCENT must be a percentage such as 30');
  return { markupPercent: markup, accentUsdPerCarat };
}
