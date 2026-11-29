/**
 * Bills the platform's charges beyond the monthly subscription (PlatformCharge): the fee on each
 * ring-builder sale, and made-to-order work sent to the platform's foundry.
 *
 *   Shopify stores   a usage charge on the store's Shopify bill (appUsageRecordCreate on the usage
 *                    line of its app subscription; Shopify keeps them under the line's monthly cap)
 *   everyone else    a Stripe invoice item on the store's customer, which Stripe adds to the next
 *                    subscription invoice
 *
 * Each charge is sent with its own id as the idempotency key, so a retry never bills twice. A
 * store that cannot be billed yet (no subscription, usage billing not approved) is tried again
 * later; other errors are retried a few times, then the charge is marked FAILED with the reason.
 */
import type { PlatformCharge, PrismaClient, Tenant } from '@jewelry/db';
import { ShopifyConnector, decryptJson, type HttpOptions, type ShopifyCredentials } from '@jewelry/platforms';

const BATCH = 200;
export const MAX_ATTEMPTS = 5;

export interface PlatformChargesDeps {
  db: PrismaClient;
  credentialsKey: Buffer | null;
  stripe: { secretKey: string; apiBase?: string } | null;
  log: Pick<Console, 'info' | 'warn' | 'error'>;
  http?: HttpOptions;
  now?: () => Date;
}

/** The store cannot be billed yet; try again later without counting it as a failure. */
class NotYet extends Error {}

const cents = (amount: { toNumber(): number }) => Math.round(amount.toNumber() * 100);

async function billStripe(deps: PlatformChargesDeps, charge: PlatformCharge, tenant: Tenant): Promise<string> {
  if (!deps.stripe) throw new NotYet('Stripe is not configured on this server (STRIPE_SECRET_KEY).');
  if (!tenant.billingCustomerId) throw new NotYet('The store has not subscribed yet, so there is no Stripe customer to bill.');
  const body = new URLSearchParams({
    customer: tenant.billingCustomerId,
    amount: String(cents(charge.amount)),
    currency: charge.currency.toLowerCase(),
    description: charge.description,
    'metadata[platform_charge_id]': charge.id,
    'metadata[tenant_id]': tenant.id,
    'metadata[kind]': charge.kind,
  });
  const res = await (deps.http?.fetch ?? fetch)(`${deps.stripe.apiBase ?? 'https://api.stripe.com'}/v1/invoiceitems`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${deps.stripe.secretKey}`,
      'content-type': 'application/x-www-form-urlencoded',
      'idempotency-key': `platform-charge-${charge.id}`,
    },
    body: body.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string } } | null;
  if (!res.ok || !json?.id) throw new Error(`Stripe: ${json?.error?.message ?? res.status}`);
  return json.id;
}

const USAGE_CHARGE = `
  mutation UsageCharge($id: ID!, $price: MoneyInput!, $description: String!, $key: String) {
    appUsageRecordCreate(subscriptionLineItemId: $id, price: $price, description: $description, idempotencyKey: $key) {
      appUsageRecord { id }
      userErrors { field message }
    }
  }`;

async function billShopify(deps: PlatformChargesDeps, charge: PlatformCharge, tenant: Tenant): Promise<string> {
  if (!tenant.shopifyUsageLineItemId) throw new NotYet('The store has not approved usage billing in Shopify yet.');
  if (charge.currency !== 'USD') throw new Error(`Shopify usage charges are in USD; this charge is in ${charge.currency}.`);
  if (!deps.credentialsKey || !tenant.platformCredentialsEnc) throw new NotYet('The store is not connected to Shopify.');
  const credentials = decryptJson<ShopifyCredentials>(tenant.platformCredentialsEnc, deps.credentialsKey);
  const data = await new ShopifyConnector(credentials, deps.http).graphql<{
    appUsageRecordCreate: { appUsageRecord: { id: string } | null; userErrors: { message: string }[] };
  }>(USAGE_CHARGE, {
    id: tenant.shopifyUsageLineItemId,
    price: { amount: charge.amount.toFixed(2), currencyCode: 'USD' },
    description: charge.description.slice(0, 250),
    key: charge.id,
  });
  const { appUsageRecord, userErrors } = data.appUsageRecordCreate;
  if (userErrors.length || !appUsageRecord) throw new Error(`Shopify: ${userErrors.map((e) => e.message).join('; ') || 'no usage record'}`);
  return appUsageRecord.id;
}

export async function runPlatformCharges(deps: PlatformChargesDeps): Promise<{ billed: number; waiting: number; failed: number }> {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());
  const pending = await db.platformCharge.findMany({
    where: { status: 'PENDING', amount: { gt: 0 } },
    include: { tenant: true },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });
  let billed = 0, waiting = 0, failed = 0;
  for (const { tenant, ...charge } of pending) {
    const provider = tenant.platformType === 'SHOPIFY' ? 'SHOPIFY' : 'STRIPE';
    try {
      const externalId = provider === 'SHOPIFY' ? await billShopify(deps, charge, tenant) : await billStripe(deps, charge, tenant);
      await db.platformCharge.update({
        where: { id: charge.id },
        data: { status: 'BILLED', provider, externalId, billedAt: now(), attempts: { increment: 1 }, lastError: null },
      });
      billed++;
    } catch (err) {
      const message = (err as Error).message;
      if (err instanceof NotYet) {
        await db.platformCharge.update({ where: { id: charge.id }, data: { lastError: message } });
        waiting++;
        continue;
      }
      const attempts = charge.attempts + 1;
      await db.platformCharge.update({
        where: { id: charge.id },
        data: { attempts, lastError: message, ...(attempts >= MAX_ATTEMPTS ? { status: 'FAILED' as const } : {}) },
      });
      if (attempts >= MAX_ATTEMPTS) failed++;
      log.warn(`[platform-charges] ${charge.id} (${tenant.slug}): ${message}`);
    }
  }
  log.info(`[platform-charges] billed ${billed}, waiting ${waiting}, failed ${failed}`);
  return { billed, waiting, failed };
}
