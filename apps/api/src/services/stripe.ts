/**
 * Stripe Checkout for the store's own website (routes/site.ts): one hosted payment page for the
 * whole cart, and the signed webhook that says it was paid. Plain HTTPS calls, no SDK.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** apps/site in this repository (and in the Docker image). */
export const DEFAULT_SITE_DIR = fileURLToPath(new URL('../../../site', import.meta.url));

export interface StripeLine {
  title: string;
  /** Decimal string, e.g. "1234.50". */
  amount: string;
  currency: string;
}

/** Form encoding as Stripe's API expects it: nested keys in brackets. */
function form(params: Record<string, string | number>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

export async function createStripeCheckout(
  fetchImpl: typeof fetch,
  secretKey: string,
  input: { ref: string; storeId: string; bundleIds: string[]; lines: StripeLine[]; successUrl: string; cancelUrl: string; shipTo: string[] },
): Promise<{ id: string; url: string }> {
  const params: Record<string, string | number> = {
    mode: 'payment',
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.ref,
    'metadata[store]': input.storeId,
    'metadata[bundles]': input.bundleIds.join(','),
    'payment_intent_data[metadata][order]': input.ref,
  };
  // Where the ring is sent: Stripe asks for the address on its page.
  input.shipTo.forEach((c, i) => (params[`shipping_address_collection[allowed_countries][${i}]`] = c));
  input.lines.forEach((l, i) => {
    params[`line_items[${i}][quantity]`] = 1;
    params[`line_items[${i}][price_data][currency]`] = l.currency.toLowerCase();
    params[`line_items[${i}][price_data][unit_amount]`] = Math.round(Number(l.amount) * 100);
    params[`line_items[${i}][price_data][product_data][name]`] = l.title.slice(0, 250);
  });
  const res = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: form(params),
  });
  const body = (await res.json().catch(() => null)) as { id?: string; url?: string; error?: { message?: string } } | null;
  if (!res.ok || !body?.id || !body.url) throw new Error(`Stripe: ${body?.error?.message ?? res.status}`);
  return { id: body.id, url: body.url };
}

/**
 * Checks a Stripe-Signature header ("t=…,v1=…") against the raw body: HMAC-SHA256 of "t.body"
 * with the endpoint's signing secret, and a timestamp no more than five minutes old.
 */
export function verifyStripeSignature(rawBody: Buffer, header: string | undefined, secret: string, now = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${parts.t}.`).update(rawBody).digest('hex');
  const given = header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3));
  return given.some((g) => g.length === expected.length && timingSafeEqual(Buffer.from(g), Buffer.from(expected)));
}
