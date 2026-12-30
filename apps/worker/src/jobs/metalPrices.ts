/**
 * Daily metal prices (USD per troy ounce of pure gold, platinum, palladium and silver), which
 * made-to-order quotes are worked out from (apps/api/src/services/manufacturing.ts).
 *
 * Sources, chosen with METAL_PRICE_PROVIDER:
 *   metalpriceapi  api.metalpriceapi.com/v1/latest, one call for all four (METAL_PRICE_API_KEY)
 *   goldapi        www.goldapi.io/api/<XAU|XPT|XPD|XAG>/USD, one call each (METAL_PRICE_API_KEY)
 *   manual         METAL_PRICES_USD_PER_OUNCE, e.g. "GOLD=2400,PLATINUM=950"
 * The two services' responses were written from their published descriptions, not tried with a
 * real account. A price outside a plausible range is refused, so a unit mix-up never prices a ring.
 */
import type { PrismaClient, SpotMetal } from '@jewelry/db';

export type MetalPriceSource =
  | { provider: 'metalpriceapi' | 'goldapi'; apiKey: string }
  | { provider: 'manual'; prices: Partial<Record<SpotMetal, number>> };

export interface MetalPriceDeps {
  db: PrismaClient;
  source: MetalPriceSource | null;
  log: Pick<Console, 'info' | 'warn' | 'error'>;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * A price service is asked at most this often. The worker runs this job when it starts, and a
 * server that sleeps when idle (Render's free plan) starts many times a day: without this, each
 * start would use up one of the plan's monthly requests.
 */
export const MIN_ASK_INTERVAL_MS = 20 * 3_600_000;

const SYMBOL: Record<SpotMetal, string> = { GOLD: 'XAU', PLATINUM: 'XPT', PALLADIUM: 'XPD', SILVER: 'XAG' };
/** USD per troy ounce that a real price falls well within. */
export const PLAUSIBLE: Record<SpotMetal, [number, number]> = { GOLD: [500, 20_000], PLATINUM: [200, 10_000], PALLADIUM: [200, 10_000], SILVER: [3, 500] };
const METALS = Object.keys(SYMBOL) as SpotMetal[];

async function getJson(fetchImpl: typeof fetch, url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetchImpl(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20_000) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${new URL(url).host} responded with ${res.status}`);
  return body;
}

/** Prices from the configured source; metals it does not give are left out. */
async function fetchPrices(source: MetalPriceSource, fetchImpl: typeof fetch): Promise<Partial<Record<SpotMetal, number>>> {
  if (source.provider === 'manual') return source.prices;
  if (source.provider === 'metalpriceapi') {
    const q = new URLSearchParams({ api_key: source.apiKey, base: 'USD', currencies: METALS.map((m) => SYMBOL[m]).join(',') });
    const body = (await getJson(fetchImpl, `https://api.metalpriceapi.com/v1/latest?${q}`)) as { success?: boolean; rates?: Record<string, number> } | null;
    if (!body?.success || !body.rates) throw new Error('metalpriceapi gave no rates');
    const out: Partial<Record<SpotMetal, number>> = {};
    for (const m of METALS) {
      // "USDXAU" is dollars per ounce; "XAU" alone is ounces per dollar.
      const direct = body.rates[`USD${SYMBOL[m]}`] ?? NaN;
      const inverse = body.rates[SYMBOL[m]] ?? NaN;
      const price = direct > 0 ? direct : inverse > 0 ? 1 / inverse : NaN;
      if (Number.isFinite(price)) out[m] = price;
    }
    return out;
  }
  const out: Partial<Record<SpotMetal, number>> = {};
  for (const m of METALS) {
    const body = (await getJson(fetchImpl, `https://www.goldapi.io/api/${SYMBOL[m]}/USD`, { 'x-access-token': source.apiKey })) as { price?: number } | null;
    if (Number.isFinite(body?.price)) out[m] = body!.price!;
  }
  return out;
}

export async function runMetalPrices(deps: MetalPriceDeps): Promise<{ saved: SpotMetal[] }> {
  const { db, source, log } = deps;
  if (!source) {
    log.info('[metal-prices] no METAL_PRICE_PROVIDER: skipped (made-to-order quotes need prices)');
    return { saved: [] };
  }
  if (source.provider !== 'manual' && !source.apiKey) {
    log.warn(`[metal-prices] METAL_PRICE_API_KEY is not set: skipped (${source.provider} needs it; made-to-order quotes need prices)`);
    return { saved: [] };
  }
  if (source.provider !== 'manual') {
    const last = await db.metalPrice.findFirst({ where: { source: source.provider }, orderBy: { fetchedAt: 'desc' } });
    const age = (deps.now ?? Date.now)() - (last?.fetchedAt.getTime() ?? 0);
    if (last && age < MIN_ASK_INTERVAL_MS) {
      log.info(`[metal-prices] asked ${source.provider} ${Math.round(age / 3_600_000)} h ago: skipped`);
      return { saved: [] };
    }
  }
  const prices = await fetchPrices(source, deps.fetch ?? fetch);
  const saved: SpotMetal[] = [];
  for (const m of METALS) {
    const price = prices[m];
    if (price === undefined) continue;
    const [lo, hi] = PLAUSIBLE[m];
    if (!(price >= lo && price <= hi)) {
      log.warn(`[metal-prices] ${m} at ${price} USD/oz is outside ${lo}–${hi}: not saved`);
      continue;
    }
    await db.metalPrice.create({ data: { metal: m, usdPerOunce: price.toFixed(4), source: source.provider } });
    saved.push(m);
  }
  log.info(`[metal-prices] saved ${saved.join(', ') || 'nothing'}`);
  return { saved };
}
