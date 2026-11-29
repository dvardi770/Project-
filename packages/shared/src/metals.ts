/**
 * The metals the shop sells settings in, and what making one costs: the pure metal in it at the
 * day's price, plus the platform's markup (which covers the work), plus accent diamonds when a
 * price per carat for them is set. Used for settings added to the shop from the design library,
 * whose cost follows the metal price (the worker reprices them after each metal price update).
 *
 * Densities are the usual figures for each alloy (g/cm³); they turn the metal volume read from the
 * CAD file into grams. Real castings vary by a few percent with the alloy's mix.
 */
export type ShopMetal =
  | 'WHITE_GOLD_14K'
  | 'YELLOW_GOLD_14K'
  | 'ROSE_GOLD_14K'
  | 'WHITE_GOLD_18K'
  | 'YELLOW_GOLD_18K'
  | 'ROSE_GOLD_18K'
  | 'PLATINUM_950';

export type PreciousMetal = 'GOLD' | 'PLATINUM';

export const GRAMS_PER_OUNCE = 31.1034768;

export const ALLOYS: Record<ShopMetal, { metal: PreciousMetal; purity: number; density: number }> = {
  WHITE_GOLD_14K: { metal: 'GOLD', purity: 0.585, density: 12.9 },
  YELLOW_GOLD_14K: { metal: 'GOLD', purity: 0.585, density: 13.1 },
  ROSE_GOLD_14K: { metal: 'GOLD', purity: 0.585, density: 13.0 },
  WHITE_GOLD_18K: { metal: 'GOLD', purity: 0.75, density: 15.6 },
  YELLOW_GOLD_18K: { metal: 'GOLD', purity: 0.75, density: 15.5 },
  ROSE_GOLD_18K: { metal: 'GOLD', purity: 0.75, density: 15.1 },
  PLATINUM_950: { metal: 'PLATINUM', purity: 0.95, density: 20.1 },
};

export const SHOP_METALS = Object.keys(ALLOYS) as ShopMetal[];

/** Grams of this alloy in `volumeMm3` cubic millimetres of metal. */
export const gramsOf = (volumeMm3: number, metal: ShopMetal) => Math.round((volumeMm3 / 1000) * ALLOYS[metal].density * 1000) / 1000;

export interface MakingCostInput {
  grams: number;
  metal: ShopMetal;
  /** The day's price of the pure metal, USD per troy ounce. */
  usdPerOunce: number;
  markupPercent: number;
  /** Accent diamonds in the setting, and what they cost a carat (none when no price is set). */
  accentCarats?: number | null;
  accentUsdPerCarat?: number | null;
}

/** What making the setting costs, in USD to the cent. */
export function makingCost(i: MakingCostInput): number {
  const metal = i.grams * ALLOYS[i.metal].purity * (i.usdPerOunce / GRAMS_PER_OUNCE);
  const accents = (i.accentCarats ?? 0) * (i.accentUsdPerCarat ?? 0);
  return Math.round((metal * (1 + i.markupPercent / 100) + accents) * 100) / 100;
}
