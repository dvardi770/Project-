/**
 * What the platform charges a jeweller to make a ring (when they send the order to the platform's
 * foundry): the pure metal in it at the day's price, plus the platform's markup, which covers the
 * work. Worked out when the order arrives and kept on the order, so later price moves do not
 * change it. Stones are not included: the centre stone is bought separately.
 *
 * Metal prices come from the worker's metal-prices job (MetalPrice, USD per troy ounce of pure
 * metal). Without a recent price there is no quote.
 */
import type { CastingOrder, MetalType, PrismaClient, SpotMetal } from '@jewelry/db';
import { buildRingSpecs } from './customDesign';

export const GRAMS_PER_OUNCE = 31.1034768;
/** Older prices are not used: a quote needs a price from the last few days. */
const PRICE_MAX_AGE_MS = 4 * 86_400_000;

/** A stocked metal: which pure metal it is mostly made of, how much, and how the engine draws it. */
export const STOCKED: Record<MetalType, { metal: SpotMetal; purity: number; engine?: { metal: string; karat: string } }> = {
  WHITE_GOLD_14K: { metal: 'GOLD', purity: 0.585, engine: { metal: 'white', karat: '14k' } },
  YELLOW_GOLD_14K: { metal: 'GOLD', purity: 0.585, engine: { metal: 'yellow', karat: '14k' } },
  ROSE_GOLD_14K: { metal: 'GOLD', purity: 0.585, engine: { metal: 'rose', karat: '14k' } },
  WHITE_GOLD_18K: { metal: 'GOLD', purity: 0.75, engine: { metal: 'white', karat: '18k' } },
  YELLOW_GOLD_18K: { metal: 'GOLD', purity: 0.75, engine: { metal: 'yellow', karat: '18k' } },
  ROSE_GOLD_18K: { metal: 'GOLD', purity: 0.75, engine: { metal: 'rose', karat: '18k' } },
  PLATINUM_950: { metal: 'PLATINUM', purity: 0.95, engine: { metal: 'platinum', karat: 'pt' } },
  PALLADIUM_950: { metal: 'PALLADIUM', purity: 0.95 },
  STERLING_SILVER: { metal: 'SILVER', purity: 0.925 },
};

/** The engine's metals (the 3D builders) and gold's fineness by karat. */
const ENGINE_METALS: Record<string, SpotMetal> = { white: 'GOLD', yellow: 'GOLD', rose: 'GOLD', red: 'GOLD', black: 'GOLD', platinum: 'PLATINUM' };
const KARAT_PURITY: Record<string, number> = { '9k': 0.375, '10k': 0.417, '14k': 0.585, '18k': 0.75, '22k': 0.916 };

/** Metal in a piece: grams of one alloy and the share of it that is pure metal. */
export interface MetalPart {
  metal: SpotMetal;
  grams: number;
  purity: number;
}

export interface ManufacturingQuote {
  /** What the jeweller pays the platform to make the piece. */
  price: string;
  currency: 'USD';
  /** The pure metal's value at the day's prices, and the markup on it. */
  metalValue: string;
  markupPercent: number;
  parts: (MetalPart & { usdPerOunce: number; pricedAt: string })[];
  quotedAt: string;
}

export type MetalPrices = Map<SpotMetal, { usdPerOunce: number; fetchedAt: Date }>;

/** The latest price of each metal from the last few days. */
export async function latestMetalPrices(db: PrismaClient, now = Date.now()): Promise<MetalPrices> {
  const rows = await db.metalPrice.findMany({
    where: { fetchedAt: { gte: new Date(now - PRICE_MAX_AGE_MS) } },
    orderBy: { fetchedAt: 'desc' },
  });
  const prices: MetalPrices = new Map();
  for (const r of rows) if (!prices.has(r.metal)) prices.set(r.metal, { usdPerOunce: r.usdPerOunce.toNumber(), fetchedAt: r.fetchedAt });
  return prices;
}

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** The quote for these parts, or null when a metal in them has no recent price. */
export function quote(parts: MetalPart[], prices: MetalPrices, markupPercent: number, now = new Date()): ManufacturingQuote | null {
  // Parts of the same alloy (a ring's head and band in one gold) are one line.
  const merged = new Map<string, MetalPart>();
  for (const p of parts) {
    if (!(p.grams > 0)) continue;
    const key = `${p.metal}|${p.purity}`;
    const seen = merged.get(key);
    merged.set(key, seen ? { ...seen, grams: Math.round((seen.grams + p.grams) * 100) / 100 } : { ...p });
  }
  const usable = [...merged.values()];
  if (!usable.length) return null;
  let value = 0;
  const priced: ManufacturingQuote['parts'] = [];
  for (const p of usable) {
    const price = prices.get(p.metal);
    if (!price) return null;
    value += p.grams * p.purity * (price.usdPerOunce / GRAMS_PER_OUNCE);
    priced.push({ ...p, usdPerOunce: price.usdPerOunce, pricedAt: price.fetchedAt.toISOString() });
  }
  return {
    price: money(value * (1 + markupPercent / 100)),
    currency: 'USD',
    metalValue: money(value),
    markupPercent,
    parts: priced,
    quotedAt: now.toISOString(),
  };
}

/** Engine parts ({ metal: 'white', grams }) at a karat, as metal parts. */
function engineParts(list: { metal: string; grams: number }[], karat: string): MetalPart[] {
  return list.flatMap((p) => {
    const metal = ENGINE_METALS[p.metal];
    if (!metal || !(p.grams > 0)) return [];
    return [{ metal, grams: p.grams, purity: metal === 'PLATINUM' ? 0.95 : (KARAT_PURITY[karat] ?? 0.585) }];
  });
}

/**
 * The metal in an order's piece: a design from the 3D builders (its own grams), a catalogue
 * setting's variant (the engine's weight for a setting drawn from a design, else its recorded
 * weight), or nothing when the weight is not known.
 */
export async function metalParts(
  db: PrismaClient,
  order: Pick<CastingOrder, 'customDesign' | 'settingVariantId' | 'centerStoneSnapshot' | 'ringSize'>,
  builderDir: string,
): Promise<MetalPart[]> {
  const custom = order.customDesign as { kind?: string; design?: { karat?: string }; specs?: Record<string, unknown> } | null;
  if (custom?.specs) {
    const karat = String(custom.design?.karat ?? '14k');
    // Bands and eternity bands: grams per metal, as the engine weighed them (an eternity band's
    // as cast, before the setter's posts are cut down).
    if (custom.kind === 'band' || custom.kind === 'eternity') {
      const metals = (custom.specs as { metals?: { metal: string; grams: number }[] }).metals ?? [];
      return engineParts(metals, String((custom.specs as { karat?: string }).karat ?? karat));
    }
    const metal = (custom.specs as { metal?: { head?: { metal: string; grams: number }; shank?: { metal: string; grams: number } } }).metal;
    return engineParts([metal?.head, metal?.shank].filter((p): p is { metal: string; grams: number } => !!p), karat);
  }
  if (!order.settingVariantId) return [];
  const variant = await db.virtualSettingVariant.findUnique({ where: { id: order.settingVariantId }, include: { setting: true } });
  if (!variant) return [];
  const stocked = STOCKED[variant.metal];
  const design = variant.setting.design as Record<string, unknown> | null;
  const head = STOCKED[variant.headMetal ?? variant.metal];
  if (!design || typeof design !== 'object' || 'cad' in design || !stocked.engine || !head.engine) {
    // A ring from the design library: its recorded weight, from its CAD file (all in one metal).
    return variant.metalWeightGrams ? [{ metal: stocked.metal, grams: variant.metalWeightGrams.toNumber(), purity: stocked.purity }] : [];
  }
  // A setting drawn from a design: the engine weighs it with the order's stone, metal and size (its
  // recorded weight is for a 1 ct round in US 6), the head and the band each in its own metal.
  const stone = order.centerStoneSnapshot as { shape?: string; carat?: unknown } | null;
  const shape = typeof stone?.shape === 'string' ? stone.shape.toLowerCase() : undefined;
  const carat = Number(stone?.carat);
  const weigh = (karat: string) =>
    buildRingSpecs(builderDir, {
      ...design,
      ...(shape ? { shape } : {}),
      ...(carat > 0 ? { carat } : {}),
      ...(Number(order.ringSize) > 0 ? { size: Number(order.ringSize) } : {}),
      headMetal: head.engine!.metal,
      shankMetal: stocked.engine!.metal,
      karat,
    });
  // The engine takes one karat for a ring: gold head and band of different karats are weighed apart.
  const karatOf = (e: { karat: string }) => (e.karat === 'pt' ? null : e.karat);
  const bandKarat = karatOf(stocked.engine) ?? karatOf(head.engine) ?? '14k';
  const headKarat = karatOf(head.engine) ?? bandKarat;
  try {
    const specs = await weigh(bandKarat);
    const headSpecs = headKarat === bandKarat ? specs : await weigh(headKarat);
    const shankGrams = Number(specs?.metal?.shank?.grams);
    const headGrams = Number(headSpecs?.metal?.head?.grams);
    if (!(shankGrams > 0) && !(headGrams > 0)) return [];
    const parts: MetalPart[] = [];
    if (headGrams > 0) parts.push({ metal: head.metal, grams: headGrams, purity: head.purity });
    if (shankGrams > 0) parts.push({ metal: stocked.metal, grams: shankGrams, purity: stocked.purity });
    return parts;
  } catch {
    // A shape the design cannot hold, say: the workshop prices it by hand.
    return [];
  }
}
