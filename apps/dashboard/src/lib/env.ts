import { parseEncryptionKey } from '@jewelry/platforms';
import type { BillingConfig } from './billing';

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
