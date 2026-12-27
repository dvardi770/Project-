/**
 * From the design library to the shop. Each ring in the library gets a suggestion worked out from
 * the file itself, so adding it takes no typing: a clean name, its style (from its folder or name),
 * the diamond it was designed for (the centre stone's cut and size, or a carat weight written in
 * the file name), and its metal weight in each alloy, priced at the day's metal price.
 *
 * Adding a ring creates a shop setting (VirtualSetting, linked by cadId) with one variant per metal.
 * Its 3D is prepared by the worker (cad-shop job: the .3dm converted for the 3D engine); until then
 * the setting is waiting and the shop does not show it. Taking a ring out of the shop switches its
 * setting off (orders may point at it, so it is never deleted).
 *
 * What a ring needs to go in the ring builder: a .3dm with a seat for a centre diamond, metal on
 * MatrixGold's "Metal" layers (what the 3D engine reads) and saved render meshes (for its weight).
 * Bands, signets and STL-only designs have no diamond to choose; they stay in the library.
 */
import { randomBytes } from 'node:crypto';
import { Prisma, type CadFile, type DiamondShape, type MountingStyle, type PrismaClient } from '@jewelry/db';
import { isCadDesign, type CadDesign } from '@jewelry/shared/library-design';
import { ALLOYS, SHOP_METALS, gramsOf, makingCost, type PreciousMetal, type ShopMetal } from '@jewelry/shared/metals';
import { caratsOf, cutOfName, type CadFacts, type DiamondCut } from './cad';

export interface ShopSuggestion {
  name: string;
  style: MountingStyle;
  shape: DiamondShape;
  caratMin: number;
  caratMax: number;
  /** The carat weight came from the file name ("1CT") rather than the seat's size. */
  caratFromName: boolean;
  /** Why it looks like a one-off made for one customer (not ticked for the shop), or null. */
  oneOff: string | null;
  grams: Record<ShopMetal, number>;
  accentCarats: number;
  accentStones: number;
  accentSizeMm: number | null;
}

export type ShopFit = { ok: true; suggestion: ShopSuggestion } | { ok: false; reason: string };

type LibraryFile = Pick<CadFile, 'name' | 'folder' | 'kind' | 'status' | 'format' | 'facts'>;

// Words designers add to file names that are not part of a ring's name.
const NOISE = /\b(3dm|stl|final(ize|ized)?|rev(ised)?|corrected|urgent|file|copy|new|v\d+)\b|\(\s*(rev|\d+)\s*\)/gi;
const ONE_OFF = /\b(names?|initials?|letters?|monogram|custom|championship|personali[sz]ed|numbers?)\b/i;

/** "OVAL HALO RING 3DM FINALIZE (REV)" → "Oval Halo Ring". */
export function shopName(name: string): string {
  const cleaned = name
    .replace(NOISE, ' ')
    .replace(/\bsize\s*\d+(\.\d+)?\b/gi, ' ')
    .replace(/[_]+/g, ' ')
    // Brackets left empty once the noise is gone: "Solitaire (copy)" → "Solitaire".
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/[\s(-]+$/, '');
  const base = cleaned || name.trim();
  // Names typed in capitals read better in title case; mixed-case names are left as written.
  const shouting = base === base.toUpperCase() && /[A-Z]{3}/.test(base);
  return (shouting ? base.toLowerCase().replace(/(^|[\s(&/-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()) : base).slice(0, 120);
}

const STYLE_WORDS: [RegExp, MountingStyle][] = [
  [/hidden[\s-]*halo/i, 'HIDDEN_HALO'],
  [/halo/i, 'HALO'],
  [/three[\s-]*stone|3[\s-]*stones?\b|trilogy|\b3\s*(oval|round|pear|emerald)/i, 'THREE_STONE'],
  [/solitai?re|solitare/i, 'SOLITAIRE'],
  [/bezel/i, 'BEZEL'],
  [/pav[eé]/i, 'PAVE'],
  [/chann?el/i, 'CHANNEL'],
  [/tension/i, 'TENSION'],
  [/cathedral/i, 'CATHEDRAL'],
  [/vintage|milgr/i, 'VINTAGE'],
  [/split[\s-]*shank|side[\s-]*stones?|5[\s-]*stones?|five[\s-]*stone/i, 'SIDE_STONE'],
];

function styleOf(file: LibraryFile, facts: CadFacts): MountingStyle {
  // The folder first (the store sorted it), then the name, then the stones.
  for (const text of [file.folder ?? '', file.name]) {
    for (const [pattern, style] of STYLE_WORDS) if (pattern.test(text)) return style;
  }
  if (facts.stones <= 1) return 'SOLITAIRE';
  const [centre, a, b] = facts.stoneSizesMm;
  if (facts.stones === 3 && a !== undefined && b !== undefined && Math.abs(a - b) < 0.2 && centre! > a) return 'THREE_STONE';
  return 'SIDE_STONE';
}

const DB_SHAPE: Record<DiamondCut, DiamondShape> = {
  round: 'ROUND', oval: 'OVAL', cushion: 'CUSHION', emerald: 'EMERALD', princess: 'PRINCESS', pear: 'PEAR',
  marquise: 'MARQUISE', radiant: 'RADIANT', asscher: 'ASSCHER', heart: 'HEART',
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const toStep = (n: number, step: number) => Math.max(step, Math.round(n / step) * step);

/** Whether a library file can go in the shop's ring builder, and what it would go in as. */
export function shopFit(file: LibraryFile): ShopFit {
  const facts = file.facts as unknown as CadFacts | null;
  if (file.status === 'CHECK_KIND') return { ok: false, reason: 'first settle whether it is a ring or a band (Need a look)' };
  if (file.status !== 'READY') return { ok: false, reason: 'not in the library' };
  if (!facts) return { ok: false, reason: 'not read' };
  if (file.kind !== 'RING') return { ok: false, reason: 'a band: the shop has no page for ready-made bands yet' };
  if (file.format === 'STL') return { ok: false, reason: 'an STL has no seat for a diamond: add its .3dm' };
  if (!facts.centre) return { ok: false, reason: 'no seat for a centre diamond (a signet, or a setting saved without its stone)' };
  if (facts.layout !== 'matrixgold') return { ok: false, reason: 'its metal is not on MatrixGold’s Metal layers, which the 3D engine reads' };
  if (!facts.metalVolumeMm3) return { ok: false, reason: 'saved without render meshes, so its metal weight is unknown' };

  const { lengthMm, widthMm } = facts.centre;
  // The cut: the stone's block name, else the file name, else its outline.
  const cut: DiamondCut =
    facts.centre.shape ?? cutOfName(file.name) ?? (Math.abs(lengthMm - widthMm) / lengthMm < 0.06 ? 'round' : 'oval');
  const named = /(\d+(?:\.\d+)?)\s*ct\b/i.exec(file.name);
  const fromName = named ? Number(named[1]) : NaN;
  const caratFromName = fromName >= 0.1 && fromName <= 20;
  const carat = caratFromName ? fromName : caratsOf(cut, lengthMm, widthMm);
  const spread = caratFromName ? 0.15 : 0.2;

  const oneOffWord = ONE_OFF.exec(`${file.name} ${file.folder ?? ''}`);
  // Diamonds that size are rare in the feed: most likely a gemstone ring, or made for one stone.
  const oneOff = oneOffWord ? `“${oneOffWord[0]}” in its name` : carat > 6 ? `a ${carat.toFixed(1)} ct centre stone (a gemstone ring?)` : null;
  const grams = Object.fromEntries(SHOP_METALS.map((m) => [m, gramsOf(facts.metalVolumeMm3!, m)])) as Record<ShopMetal, number>;
  return {
    ok: true,
    suggestion: {
      name: shopName(file.name),
      style: styleOf(file, facts),
      shape: DB_SHAPE[cut],
      caratMin: round2(toStep(carat * (1 - spread), 0.05)),
      caratMax: round2(toStep(carat * (1 + spread), 0.05)),
      caratFromName,
      oneOff,
      grams,
      accentCarats: facts.accentCarats ?? 0,
      accentStones: Math.max(0, facts.stones - 1),
      accentSizeMm: facts.stoneSizesMm[1] ?? null,
    },
  };
}

export interface ShopPricing {
  markupPercent: number;
  /** What accent diamonds cost a carat; null leaves them out of the price. */
  accentUsdPerCarat: number | null;
}

/** The latest price of gold and platinum from the last few days (USD per troy ounce). */
export async function latestPrices(db: PrismaClient, now = Date.now()): Promise<Partial<Record<PreciousMetal, number>>> {
  const rows = await db.metalPrice.findMany({
    where: { metal: { in: ['GOLD', 'PLATINUM'] }, fetchedAt: { gte: new Date(now - 4 * 86_400_000) } },
    orderBy: { fetchedAt: 'desc' },
  });
  const prices: Partial<Record<PreciousMetal, number>> = {};
  for (const r of rows) prices[r.metal as PreciousMetal] ??= r.usdPerOunce.toNumber();
  return prices;
}

/** Each metal's weight and making cost for a suggestion; metals with no recent price are left out. */
export function variantsFor(s: ShopSuggestion, prices: Partial<Record<PreciousMetal, number>>, pricing: ShopPricing) {
  return SHOP_METALS.flatMap((metal) => {
    const usdPerOunce = prices[ALLOYS[metal].metal];
    if (!usdPerOunce) return [];
    const grams = s.grams[metal];
    const cost = makingCost({ grams, metal, usdPerOunce, markupPercent: pricing.markupPercent, accentCarats: s.accentCarats, accentUsdPerCarat: pricing.accentUsdPerCarat });
    return [{ metal, grams, cost }];
  });
}

export type ShopState =
  | { state: 'none' }
  | { state: 'preparing' }
  | { state: 'listed' }
  | { state: 'failed'; error: string }
  | { state: 'removed' };


/** Where each of these library files stands in the shop. */
export async function shopStates(db: PrismaClient, tenantId: string, fileIds: string[]): Promise<Map<string, ShopState>> {
  const settings = fileIds.length
    ? await db.virtualSetting.findMany({ where: { tenantId, cadId: { in: fileIds } }, select: { cadId: true, isActive: true, design: true } })
    : [];
  const states = new Map<string, ShopState>();
  for (const s of settings) {
    const cad = isCadDesign(s.design) ? s.design.cad : null;
    states.set(
      s.cadId,
      !s.isActive
        ? { state: 'removed' }
        : cad?.error
          ? { state: 'failed', error: cad.error }
          : cad?.version
            ? { state: 'listed' }
            : { state: 'preparing' },
    );
  }
  return states;
}

export class ShopError extends Error {}

export interface AddResult {
  added: string[];
  alreadyListed: number;
  skipped: { name: string; reason: string }[];
}

const skuFor = (name: string) =>
  `M-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'RING'}-${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * Adds these library rings to the shop as suggested (or puts back ones taken out). Rings that
 * cannot go in the ring builder are skipped with the reason.
 */
export async function addToShop(db: PrismaClient, tenantId: string, fileIds: string[], pricing: ShopPricing): Promise<AddResult> {
  const prices = await latestPrices(db);
  if (!prices.GOLD) throw new ShopError('There is no gold price from the last few days yet, so the rings cannot be priced. Set up daily metal prices (METAL_PRICE_PROVIDER) first.');
  const files = await db.cadFile.findMany({ where: { tenantId, id: { in: fileIds } } });
  const existing = new Map(
    (await db.virtualSetting.findMany({ where: { tenantId, cadId: { in: files.map((f) => f.id) } }, select: { id: true, cadId: true, isActive: true } })).map((s) => [s.cadId, s]),
  );
  const result: AddResult = { added: [], alreadyListed: 0, skipped: [] };
  for (const file of files) {
    const had = existing.get(file.id);
    if (had?.isActive) { result.alreadyListed++; continue; }
    if (had) {
      await db.virtualSetting.update({ where: { id: had.id }, data: { isActive: true } });
      result.added.push(file.name);
      continue;
    }
    const fit = shopFit(file);
    if (!fit.ok) { result.skipped.push({ name: file.name, reason: fit.reason }); continue; }
    const s = fit.suggestion;
    const variants = variantsFor(s, prices, pricing);
    const sideStones = s.accentStones > 0 && s.accentCarats > 0
      ? [{ position: 'accents', shape: 'ROUND' as const, quantity: s.accentStones, totalCarat: new Prisma.Decimal(s.accentCarats.toFixed(3)), sizeMm: s.accentSizeMm ? new Prisma.Decimal(s.accentSizeMm.toFixed(2)) : null }]
      : [];
    const design: CadDesign = { cad: { version: null } };
    for (let attempt = 0; ; attempt++) {
      try {
        await db.virtualSetting.create({
          data: {
            tenantId,
            sku: skuFor(s.name),
            name: s.name,
            style: s.style,
            compatibleShapes: [s.shape],
            centerCaratMin: new Prisma.Decimal(s.caratMin.toFixed(2)),
            centerCaratMax: new Prisma.Decimal(s.caratMax.toFixed(2)),
            cadId: file.id,
            design: design as unknown as Prisma.InputJsonValue,
            variants: {
              create: variants.map((v) => ({
                metal: v.metal,
                castingCost: new Prisma.Decimal(v.cost.toFixed(2)),
                metalWeightGrams: new Prisma.Decimal(v.grams.toFixed(3)),
              })),
            },
            sideStones: { create: sideStones },
          },
        });
        break;
      } catch (err) {
        // A SKU taken already (unlikely: random suffix): try another.
        if (attempt < 3 && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
        throw err;
      }
    }
    result.added.push(s.name);
  }
  return result;
}

/** Every library ring that fits the ring builder, is not in the shop, and does not look like a one-off. */
export async function suggestedForShop(db: PrismaClient, tenantId: string, limit = 1000): Promise<string[]> {
  const files = await db.cadFile.findMany({
    where: { tenantId, status: 'READY', kind: 'RING', format: 'RHINO' },
    select: { id: true, name: true, folder: true, kind: true, status: true, format: true, facts: true },
    orderBy: { createdAt: 'asc' },
  });
  const listed = new Set(
    (await db.virtualSetting.findMany({ where: { tenantId, cadId: { in: files.map((f) => f.id) } }, select: { cadId: true } })).map((s) => s.cadId),
  );
  return files
    .filter((f) => {
      if (listed.has(f.id)) return false;
      const fit = shopFit(f);
      return fit.ok && !fit.suggestion.oneOff;
    })
    .slice(0, limit)
    .map((f) => f.id);
}

/** Takes these rings out of the shop (their settings are switched off, never deleted). */
export async function removeFromShop(db: PrismaClient, tenantId: string, fileIds: string[]): Promise<number> {
  const { count } = await db.virtualSetting.updateMany({ where: { tenantId, cadId: { in: fileIds }, isActive: true }, data: { isActive: false } });
  return count;
}
