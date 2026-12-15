/**
 * The Workshop: the platform owner's view of every piece stores send to the platform's foundry,
 * across all stores. It holds each piece's maker pack (the engine's model and measurements, for
 * the model maker) and the weight check: the grams the piece was priced at, against the model
 * maker's CAD and the finished casting.
 */
import type { CastingOrderStatus, CastingStage, MetalType, PrismaClient } from '@jewelry/db';
import { metalLabel } from './fulfillment';
import { usSizeOfOrder } from '@jewelry/shared/ring-size';
import { engineDesign, type MakerKind } from './maker';

export interface FoundryRow {
  id: string;
  jobBagNumber: string;
  createdAt: Date;
  status: CastingOrderStatus;
  currentStage: CastingStage | null;
  storeName: string;
  title: string;
  /** What kind of piece, for the weight report: "Halo ring", "Half Round band", or the setting's name. */
  style: string;
  metal: string;
  ringSize: string;
  engraving: string | null;
  /** Grams of metal the making price was worked out from (null when it was not priced by weight). */
  pricedGrams: number | null;
  makingPrice: string | null;
  cadGrams: number | null;
  castGrams: number | null;
  weighedAt: Date | null;
  /** The engine's design behind it (a maker pack can be made), or null. */
  engine: { kind: MakerKind; design: Record<string, unknown> } | null;
  /** The design library's own file for it (a library ring), or null. */
  cadFile: { id: string; name: string; format: string } | null;
}

type Custom = { title?: string; kind?: string; design?: Record<string, unknown>; specs?: Record<string, any> } | null; // eslint-disable-line @typescript-eslint/no-explicit-any
const asCustom = (d: unknown): Custom => (d && typeof d === 'object' ? (d as Custom) : null);
const words = (s: unknown) =>
  String(s ?? '')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w, k) => (k === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');

function pricedGrams(quote: unknown): number | null {
  const parts = (quote as { parts?: { grams?: unknown }[] } | null)?.parts;
  if (!Array.isArray(parts) || !parts.length) return null;
  const grams = parts.reduce((sum, p) => sum + Number(p.grams), 0);
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

function customMetal(custom: Custom): string {
  const s = custom?.specs;
  if (s?.metals) return (s.metals as { label: string }[]).map((m) => m.label).join(' + ');
  if (s?.metal?.head && s?.metal?.shank) return s.metal.head.label === s.metal.shank.label ? s.metal.shank.label : `${s.metal.shank.label} / ${s.metal.head.label}`;
  return 'As designed';
}

const SELECT = {
  id: true,
  tenantId: true,
  jobBagNumber: true,
  createdAt: true,
  status: true,
  currentStage: true,
  customDesign: true,
  metal: true,
  headMetal: true,
  cadId: true,
  ringSize: true,
  engraving: true,
  centerStoneSnapshot: true,
  manufacturingQuote: true,
  cadGrams: true,
  castGrams: true,
  weighedAt: true,
  tenant: { select: { name: true } },
  settingVariant: { select: { setting: { select: { name: true, design: true } } } },
} as const;

type Selected = {
  id: string;
  tenantId: string;
  jobBagNumber: string;
  createdAt: Date;
  status: CastingOrderStatus;
  currentStage: CastingStage | null;
  customDesign: unknown;
  metal: MetalType | null;
  headMetal: MetalType | null;
  cadId: string | null;
  ringSize: { toString(): string };
  engraving: string | null;
  centerStoneSnapshot: unknown;
  manufacturingQuote: unknown;
  cadGrams: { toNumber(): number } | null;
  castGrams: { toNumber(): number } | null;
  weighedAt: Date | null;
  tenant: { name: string };
  settingVariant: { setting: { name: string; design: unknown } } | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function toRows(db: PrismaClient, orders: Selected[]): Promise<FoundryRow[]> {
  // A library ring's own CAD file (the order keeps its id), for the model maker to download.
  const cadIds = [...new Set(orders.map((o) => o.cadId).filter((id): id is string => !!id && UUID.test(id)))];
  const files = cadIds.length
    ? await db.cadFile.findMany({ where: { id: { in: cadIds }, storageKey: { not: null } }, select: { id: true, tenantId: true, name: true, format: true } })
    : [];
  return orders.map((o) => {
    const custom = asCustom(o.customDesign);
    const setting = o.settingVariant?.setting;
    const engine = engineDesign({ customDesign: o.customDesign, ringSize: o.ringSize, centerStoneSnapshot: o.centerStoneSnapshot, metal: o.metal, headMetal: o.headMetal, settingDesign: setting?.design ?? null });
    const style = custom
      ? custom.kind === 'eternity'
        ? `${(custom.specs?.style as { name?: string } | undefined)?.name ?? 'Eternity'} eternity band`
        : custom.kind === 'band'
        ? `${words(custom.specs?.profile ?? custom.design?.profile ?? 'wedding')} band`
        : `${words(custom.specs?.head ?? custom.design?.head ?? 'custom')} ring`
      : (setting?.name ?? 'Setting');
    const file = files.find((f) => f.id === o.cadId && f.tenantId === o.tenantId);
    const quote = o.manufacturingQuote as { price?: unknown } | null;
    return {
      id: o.id,
      jobBagNumber: o.jobBagNumber,
      createdAt: o.createdAt,
      status: o.status,
      currentStage: o.currentStage,
      storeName: o.tenant.name,
      title: setting?.name ?? custom?.title ?? 'Custom design',
      style,
      metal: o.metal ? metalLabel(o.metal, o.headMetal) : customMetal(custom),
      ringSize: String(usSizeOfOrder(Number(o.ringSize), custom?.kind)),
      engraving: o.engraving,
      pricedGrams: pricedGrams(o.manufacturingQuote),
      makingPrice: typeof quote?.price === 'string' ? quote.price : null,
      cadGrams: o.cadGrams?.toNumber() ?? null,
      castGrams: o.castGrams?.toNumber() ?? null,
      weighedAt: o.weighedAt,
      engine,
      cadFile: file ? { id: file.id, name: file.name, format: file.format } : null,
    };
  });
}

/** Every piece sent to the platform's foundry, newest first, from every store. */
export async function listFoundryOrders(db: PrismaClient, foundryName: string, limit = 200): Promise<FoundryRow[]> {
  const orders = await db.castingOrder.findMany({
    where: { vendor: { name: foundryName } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: SELECT,
  });
  return toRows(db, orders as Selected[]);
}

/** One piece sent to the platform's foundry, or null. */
export async function foundryOrder(db: PrismaClient, foundryName: string, id: string): Promise<FoundryRow | null> {
  if (!UUID.test(id)) return null;
  const order = await db.castingOrder.findFirst({ where: { id, vendor: { name: foundryName } }, select: SELECT });
  return order ? ((await toRows(db, [order as Selected]))[0] ?? null) : null;
}

/** The storage key of a library ring's own CAD file, for a foundry order. */
export async function foundryCadFile(db: PrismaClient, row: FoundryRow): Promise<{ name: string; format: string; storageKey: string } | null> {
  if (!row.cadFile) return null;
  const file = await db.cadFile.findUnique({ where: { id: row.cadFile.id }, select: { name: true, format: true, storageKey: true } });
  return file?.storageKey ? { name: file.name, format: file.format, storageKey: file.storageKey } : null;
}

export type WeightsResult = { ok: true } | { ok: false; message: string };

/**
 * Record what the model maker's CAD and the finished casting weigh (grams; either may be left
 * empty and filled in later). Only for pieces sent to the platform's foundry.
 */
export async function recordWeights(
  db: PrismaClient,
  foundryName: string,
  id: string,
  weights: { cadGrams: number | null; castGrams: number | null },
): Promise<WeightsResult> {
  for (const g of [weights.cadGrams, weights.castGrams]) {
    if (g !== null && !(Number.isFinite(g) && g > 0 && g < 1000)) return { ok: false, message: 'Weights are grams, more than 0 and less than 1,000.' };
  }
  if (!UUID.test(id)) return { ok: false, message: 'Order not found.' };
  const saved = await db.castingOrder.updateMany({
    where: { id, vendor: { name: foundryName } },
    data: {
      cadGrams: weights.cadGrams === null ? null : weights.cadGrams.toFixed(2),
      castGrams: weights.castGrams === null ? null : weights.castGrams.toFixed(2),
      weighedAt: weights.cadGrams === null && weights.castGrams === null ? null : new Date(),
    },
  });
  return saved.count ? { ok: true } : { ok: false, message: 'Order not found.' };
}

export interface WeightLine {
  /** "All pieces", or a style. */
  label: string;
  /** Pieces with a CAD weight, and the average of (CAD − priced) / priced, in percent. */
  cad: { count: number; percent: number } | null;
  /** Pieces with a cast weight, and the average of (cast − priced) / priced, in percent. */
  cast: { count: number; percent: number } | null;
}

/**
 * How far the weights the pieces were priced at are from what was made: overall, then by style.
 * A positive percent means the real piece is heavier than its price assumed.
 */
export function weightReport(rows: FoundryRow[]): WeightLine[] {
  const line = (label: string, list: FoundryRow[]): WeightLine => {
    const average = (key: 'cadGrams' | 'castGrams') => {
      const diffs = list.filter((r) => r.pricedGrams && r[key]).map((r) => ((r[key]! - r.pricedGrams!) / r.pricedGrams!) * 100);
      return diffs.length ? { count: diffs.length, percent: diffs.reduce((a, b) => a + b, 0) / diffs.length } : null;
    };
    return { label, cad: average('cadGrams'), cast: average('castGrams') };
  };
  const weighed = rows.filter((r) => r.pricedGrams && (r.cadGrams || r.castGrams));
  if (!weighed.length) return [];
  const styles = [...new Set(weighed.map((r) => r.style))].sort();
  return [line('All pieces', weighed), ...(styles.length > 1 ? styles.map((s) => line(s, weighed.filter((r) => r.style === s))) : [])];
}
