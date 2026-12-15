/**
 * Wedding and eternity bands are made to the inside circumference in mm (the EU size) of the US
 * quarter size the shopper chose. This reads a circumference back as that US size, the same way
 * as the builders' engine (`euToUs` in apps/ring-lab/configurator/engine/materials.mjs).
 */
export function usSizeOfCircumference(mm: number): number {
  return Math.round(((mm / Math.PI - 11.63) / 0.8128) * 4) / 4;
}

/** The US size of an order's ring size: rings keep the US size, bands and eternity bands the circumference. */
export function usSizeOfOrder(ringSize: number, kind: string | null | undefined): number {
  return kind === 'band' || kind === 'eternity' ? usSizeOfCircumference(ringSize) : ringSize;
}
