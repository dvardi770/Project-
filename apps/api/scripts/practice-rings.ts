/**
 * The practice shop's engagement rings: every head of the 3D engine on every band
 * (apps/ring-lab/configurator/engine/ring.mjs), each drawn live in the shop, so its photos, 360° and
 * 3D need nothing rendered or hosted. Each ring comes in four metals and in two-tone pairs (the head,
 * which holds the centre stone, in another metal than the band).
 *
 * Prices follow the owner's making price: the engine's grams of metal at sample metal prices, plus
 * the making markup, plus the accent diamonds. Weighed once with a 1 ct round centre stone in US 6;
 * an order's own making price is worked out again with its stone and size (services/manufacturing.ts).
 * Nothing here is a real price.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DiamondShape, MetalType, MountingStyle } from '@jewelry/db';
import { DEFAULT_BUILDER_DIR } from '../src/services/customDesign';
import { GRAMS_PER_OUNCE, STOCKED } from '../src/services/manufacturing';

/** The metals every practice ring comes in: [band, head]; head null when the ring is all one metal. */
export const RING_METALS: [MetalType, MetalType | null][] = [
  ['WHITE_GOLD_14K', null],
  ['YELLOW_GOLD_14K', null],
  ['ROSE_GOLD_14K', null],
  ['PLATINUM_950', null],
  // Two-tone: a white head makes the diamond look whiter on a yellow or rose band, and the other way round.
  ['YELLOW_GOLD_14K', 'WHITE_GOLD_14K'],
  ['ROSE_GOLD_14K', 'WHITE_GOLD_14K'],
  ['YELLOW_GOLD_14K', 'PLATINUM_950'],
  ['ROSE_GOLD_14K', 'PLATINUM_950'],
  ['WHITE_GOLD_14K', 'YELLOW_GOLD_14K'],
  ['WHITE_GOLD_14K', 'ROSE_GOLD_14K'],
  ['PLATINUM_950', 'YELLOW_GOLD_14K'],
  ['PLATINUM_950', 'ROSE_GOLD_14K'],
];

/** What rings are priced with: pure gold and platinum (USD per troy ounce), the making markup and accent diamonds a carat. */
export interface RingPrices { GOLD: number; PLATINUM: number; markupPercent: number; accentUsdPerCarat: number }

/** The practice store's sample prices. A showcase store uses the day's metal prices instead. */
export const SAMPLE_PRICES: Readonly<RingPrices> = { GOLD: 4000, PLATINUM: 1600, markupPercent: 30, accentUsdPerCarat: 900 };

/** Rings the practice shop had before every combination was added: their names and SKUs are kept. */
const FEATURED: Record<string, { id: string; name: string; description: string; style?: MountingStyle }> = {
  'four-prong/classic': { id: 'classic-solitaire', name: 'Classic Solitaire', description: 'Four slim prongs on a plain comfort-fit band.' },
  'four-prong/cathedral': { id: 'cathedral-solitaire', name: 'Cathedral Solitaire', description: 'Slim shoulders that arch up to the stone, with an open window on each side.' },
  'bezel/petite': { id: 'modern-bezel', name: 'Modern Bezel', description: 'A smooth rim of metal round the stone on a petite band.' },
  'six-prong/pave': { id: 'petite-pave', name: 'Petite Pavé', description: 'Six prongs and a row of small diamonds along the band.' },
  'halo/classic': { id: 'round-halo', name: 'Round Halo', description: 'A ring of small diamonds tight round the centre stone.' },
  'hidden-halo/pave': { id: 'hidden-halo-pave', name: 'Hidden Halo Pavé', description: 'Small diamonds tucked under the girdle and along the band.' },
  'three-stone/classic': { id: 'three-stone-trellis', name: 'Three Stone', description: 'A side stone either side of the centre, in one joined setting.' },
  'halo/u-pave': { id: 'vintage-milgrain', name: 'Vintage Milgrain', description: 'A halo and a beaded band in an heirloom style.', style: 'VINTAGE' },
};

/** What each head and band looks like, in plain words for the shop. */
const HEAD_TEXT: Record<string, string> = {
  halo: 'A ring of small diamonds tight round the centre stone',
  'six-prong': 'Six slim prongs hold the centre stone',
  compass: 'Four prongs set like the points of a compass',
  'four-prong': 'Four slim prongs hold the centre stone',
  'double-prong': 'Four pairs of prongs hold the centre stone',
  'claw-prong': 'Four pointed claw prongs hold the centre stone',
  'hidden-halo': 'Small diamonds tucked under the centre stone, seen from the side',
  'double-halo': 'Two rings of small diamonds round the centre stone',
  'secret-halo': 'Four prongs on a slim stem, with a small ring of diamonds round its foot on the band',
  bezel: 'A smooth rim of metal all round the centre stone, on a slim stem',
  'secret-bezel': 'Prongs on top and a thin rim of metal under the centre stone',
  tulip: 'Four prongs, each rising from an open petal; the petals cross low down like a tulip',
  'three-stone': 'A side stone either side of the centre, in one joined setting',
};
const BAND_TEXT: Record<string, string> = {
  pave: 'a band set with a row of small diamonds',
  'classic-round': 'a rounded plain band',
  tapered: 'a plain band that narrows towards the stone',
  petite: 'a slim plain band',
  'knife-edge': 'a plain band with a fine ridge along the top',
  classic: 'a plain comfort-fit band',
  bold: 'a wide plain band',
  'tapered-pave': 'a band that narrows towards the stone, set with small diamonds',
  'half-pave': 'a slim band with small diamonds across the top',
  'french-pave': 'a band of small diamonds in V-shaped cuts',
  'u-pave': 'a band of small diamonds in U-shaped cuts',
  cathedral: 'shoulders that arch up to the head',
  'cathedral-pave': 'arched shoulders set with small diamonds',
  'pave-edge': 'a band with a row of small diamonds along each edge',
  'knife-edge-pave': 'a ridged band with small diamonds on both sides',
  channel: 'a band of small diamonds set flush in a channel',
  'eight-stone': 'a band with eight diamonds set flush, spread evenly round it',
  'triple-pave': 'a wide band with three rows of small diamonds',
  twist: 'two strands twisted together',
  braided: 'three strands braided together',
  fluted: 'a band with fine grooves all round',
};

/* eslint-disable @typescript-eslint/no-explicit-any -- the engine is untyped JavaScript */
interface ShankSpec { label: string; w?: number[]; pave?: { d: number }; channel?: { d: number }; strands?: number; strand?: number; cathedral?: boolean }
export interface RingEngine {
  HEADS: Record<string, { label: string }>;
  SHANKS: Record<string, ShankSpec>;
  DEFAULT_RING: Record<string, unknown>;
  buildRing(o: Record<string, unknown>): { specs: any };
  gramsOf(volumeMm3: number, metal: string, karat: string): number;
  density(metal: string, karat: string): number;
}

export async function loadRingEngine(builderDir = DEFAULT_BUILDER_DIR): Promise<RingEngine> {
  const mod = (file: string) => import(pathToFileURL(join(builderDir, 'engine', file)).href);
  const [ring, materials] = await Promise.all([mod('ring.mjs'), mod('materials.mjs')]);
  return {
    HEADS: ring.HEADS,
    SHANKS: ring.SHANKS,
    DEFAULT_RING: ring.DEFAULT_RING,
    buildRing: ring.buildRing,
    gramsOf: materials.gramsOf,
    density: (metal, karat) => materials.METALS[metal].density[metal === 'platinum' ? 'pt' : karat],
  };
}

/**
 * A fingerprint of everything a practice ring's weights and prices come from: the engine files the
 * weighing runs (ring.mjs and materials.mjs, and what they import), this file (the rings, their
 * metals and the sample prices), practice-store.ts (what is written) and the stocked metals. Start-up weighs the rings again only when
 * it changes, so the drawing engines (stage, diamond, metal) can change without a weighing.
 */
export async function weighingFingerprint(builderDir = DEFAULT_BUILDER_DIR): Promise<string> {
  const files = new Set<string>();
  const visit = async (file: string): Promise<void> => {
    if (files.has(file)) return;
    files.add(file);
    const text = await readFile(file, 'utf8');
    for (const [, rel] of text.matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g)) await visit(join(dirname(file), rel!));
  };
  await visit(join(builderDir, 'engine', 'ring.mjs'));
  await visit(join(builderDir, 'engine', 'materials.mjs'));
  const hash = createHash('sha256');
  const add = (name: string, bytes: Buffer) => hash.update(name).update('\0').update(bytes).update('\0');
  for (const file of [...files].sort()) add(relative(builderDir, file), await readFile(file));
  for (const own of ['./practice-rings.ts', './practice-store.ts', '../src/services/manufacturing.ts']) {
    add(own, await readFile(fileURLToPath(new URL(own, import.meta.url))));
  }
  return hash.digest('hex');
}

export interface PracticeRing {
  sku: string;
  cadId: string;
  name: string;
  description: string;
  style: MountingStyle;
  design: { head: string; shank: string };
  bandWidthMm: string;
}

const PAVE_BANDS = new Set(['pave', 'tapered-pave', 'half-pave', 'french-pave', 'u-pave', 'pave-edge', 'knife-edge-pave', 'triple-pave', 'eight-stone']);

function styleOf(head: string, shank: string): MountingStyle {
  if (head === 'halo' || head === 'double-halo') return 'HALO';
  if (head === 'hidden-halo' || head === 'secret-halo') return 'HIDDEN_HALO';
  if (head === 'bezel' || head === 'secret-bezel') return 'BEZEL';
  if (head === 'three-stone') return 'THREE_STONE';
  if (shank === 'cathedral' || shank === 'cathedral-pave') return 'CATHEDRAL';
  if (shank === 'channel') return 'CHANNEL';
  if (PAVE_BANDS.has(shank)) return 'PAVE';
  return 'SOLITAIRE';
}

/** Every head on every band, the featured rings first. `featuredOnly`: just those (quicker, for tests). */
export function practiceRings(engine: Pick<RingEngine, 'HEADS' | 'SHANKS'>, featuredOnly = false): PracticeRing[] {
  const rings: PracticeRing[] = [];
  for (const head of Object.keys(engine.HEADS)) {
    for (const shank of Object.keys(engine.SHANKS)) {
      const featured = FEATURED[`${head}/${shank}`];
      if (featuredOnly && !featured) continue;
      const band = engine.SHANKS[shank]!;
      const width = band.w?.[0] ?? (band.strands ?? 2) * (band.strand ?? 0.7) * 1.2;
      const id = featured?.id ?? `${head}-${shank}`;
      rings.push({
        sku: `PRACTICE-${id.toUpperCase()}`,
        cadId: `practice/${id}`,
        name: featured?.name ?? `${engine.HEADS[head]!.label} · ${band.label}`,
        description: featured?.description ?? `${HEAD_TEXT[head] ?? engine.HEADS[head]!.label}, on ${BAND_TEXT[shank] ?? `a ${band.label.toLowerCase()} band`}.`,
        style: featured?.style ?? styleOf(head, shank),
        design: { head, shank },
        bandWidthMm: width.toFixed(2),
      });
    }
  }
  return rings.sort((a, b) => Number(!!FEATURED[`${b.design.head}/${b.design.shank}`]) - Number(!!FEATURED[`${a.design.head}/${a.design.shank}`]));
}

export interface SideStoneRow { position: string; shape: DiamondShape; quantity: number; totalCarat: string; sizeMm: string }
export interface RingVariantRow { metal: MetalType; headMetal: MetalType | null; castingCost: string; metalWeightGrams: string }
export interface RingMeasure { sideStones: SideStoneRow[]; variants: RingVariantRow[] }

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
/** Diameter of a round diamond of this weight: a 1 ct round is about 6.4 mm across. */
const roundMm = (carat: number) => 6.4 * Math.cbrt(carat);

/**
 * Weighs a ring with the engine (1 ct round, US 6) and prices it in every metal (`prices`: the sample
 * prices unless given). Accent stones are split between the head and the band by weighing the head on
 * a plain band too (`plainHead`, cached).
 */
export function measureRing(engine: RingEngine, ring: PracticeRing, plainHead: Map<string, any>, prices: Readonly<RingPrices> = SAMPLE_PRICES): RingMeasure {
  const build = (shank: string) =>
    engine.buildRing({ ...engine.DEFAULT_RING, head: ring.design.head, shank, shape: 'round', carat: 1, size: 6, headMetal: 'white', shankMetal: 'white', karat: '14k' }).specs;
  const specs = build(ring.design.shank);
  if (!plainHead.has(ring.design.head)) plainHead.set(ring.design.head, ring.design.shank === 'classic' ? specs : build('classic'));
  const plain = plainHead.get(ring.design.head);

  // Metal volume of the head and the band (mm³), from their grams in 14k white gold.
  const white = engine.density('white', '14k');
  const headMm3 = (specs.metal.head.grams / white) * 1000;
  const bandMm3 = (specs.metal.shank.grams / white) * 1000;

  const sideStones: SideStoneRow[] = [];
  const headCount = Number(plain.accents.count) || 0, headCarats = Number(plain.accents.carats) || 0;
  if (headCount > 0) {
    const head = ring.design.head;
    const position = head === 'three-stone' ? 'sides' : head === 'double-halo' ? 'double halo' : head.includes('hidden') || head === 'secret-halo' ? 'hidden halo' : head === 'halo' ? 'halo' : 'head';
    const size = specs.sides?.width ?? roundMm(headCarats / headCount);
    const shape = String(specs.sides?.shape ?? 'round').toUpperCase() as DiamondShape;
    sideStones.push({ position, shape, quantity: headCount, totalCarat: headCarats.toFixed(3), sizeMm: Number(size).toFixed(2) });
  }
  const bandCount = (Number(specs.accents.count) || 0) - headCount;
  const bandCarats = round((Number(specs.accents.carats) || 0) - headCarats, 3);
  if (bandCount > 0 && bandCarats > 0) {
    const shank = engine.SHANKS[ring.design.shank]!;
    const size = shank.pave?.d ?? shank.channel?.d ?? roundMm(bandCarats / bandCount);
    sideStones.push({ position: 'band', shape: shank.channel ? 'PRINCESS' : 'ROUND', quantity: bandCount, totalCarat: bandCarats.toFixed(3), sizeMm: size.toFixed(2) });
  }
  const accentCarats = Number(specs.accents.carats) || 0;

  const variants = RING_METALS.map(([metal, headMetal]): RingVariantRow => {
    const part = (mm3: number, m: MetalType) => {
      const s = STOCKED[m];
      const grams = engine.gramsOf(mm3, s.engine!.metal, s.engine!.karat);
      return { grams, value: grams * s.purity * (prices[s.metal as 'GOLD' | 'PLATINUM'] / GRAMS_PER_OUNCE) };
    };
    const h = part(headMm3, headMetal ?? metal), b = part(bandMm3, metal);
    const cost = (h.value + b.value) * (1 + prices.markupPercent / 100) + accentCarats * prices.accentUsdPerCarat;
    return {
      metal,
      headMetal,
      // Rounded up to $5, as a price list would be.
      castingCost: (Math.ceil(cost / 5) * 5).toFixed(2),
      metalWeightGrams: (h.grams + b.grams).toFixed(3),
    };
  });
  return { sideStones, variants };
}
