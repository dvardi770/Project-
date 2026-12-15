/**
 * Order history and the hand-off of a paid ring to the platform's foundry.
 */
import type { CastingOrderStatus, CastingStage, PrismaClient } from '@jewelry/db';
import { usSizeOfOrder } from '@jewelry/shared/ring-size';

export interface OrderRow {
  id: string;
  jobBagNumber: string;
  createdAt: Date;
  status: CastingOrderStatus;
  currentStage: CastingStage | null;
  externalOrderId: string;
  settingName: string;
  metal: string;
  stone: string;
  ringSize: string;
  engraving: string | null;
  total: string;
  currency: string;
  notes: string | null;
  vendorName: string | null;
  /** What the platform charges to make it (metal at the day's price + markup), when quoted. */
  making: { price: string; detail: string } | null;
  /** Finished steps out of all steps on the job bag's route. */
  progress: { done: number; total: number };
}

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** "14K White Gold"; a two-tone ring reads "14K Yellow Gold (14K White Gold head)". */
export const metalLabel = (metal: string, headMetal?: string | null): string => {
  const one = (m: string) => {
    const karat = m.match(/^(.*)_(\d+K)$/);
    return karat ? `${karat[2]} ${titleCase(karat[1]!)}` : titleCase(m);
  };
  return headMetal && headMetal !== metal ? `${one(metal)} (${one(headMetal)} head)` : one(metal);
};

export const stageLabel = (stage: string) => titleCase(stage);

/** "1.50 ct Oval, Lab-Grown, G VS1" from the stone attributes snapshotted on the order. */
function describeStone(snapshot: unknown): string {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  const carat = Number(s.carat);
  const parts = [
    Number.isFinite(carat) && carat > 0 ? `${carat.toFixed(2)} ct` : null,
    typeof s.shape === 'string' ? titleCase(s.shape) : null,
  ].filter(Boolean);
  const grades = [s.color, s.clarity].filter((g): g is string => typeof g === 'string').join(' ');
  return [parts.join(' ') || 'Centre stone', s.origin === 'LAB_GROWN' ? 'Lab-Grown' : s.origin === 'NATURAL' ? 'Natural' : null, grades || null]
    .filter(Boolean)
    .join(', ');
}

type Custom = { title?: string; kind?: string; specs?: Record<string, any> } | null; // eslint-disable-line @typescript-eslint/no-explicit-any
const asCustom = (d: unknown): Custom => (d && typeof d === 'object' ? (d as Custom) : null);
function customTitle(d: unknown): string {
  return asCustom(d)?.title ?? 'Custom design';
}
function customMetal(d: unknown): string {
  const s = asCustom(d)?.specs;
  if (!s) return 'As designed';
  if (s.metals) return (s.metals as { label: string }[]).map((m) => m.label).join(' + ');
  if (s.metal?.head && s.metal?.shank) return s.metal.head.label === s.metal.shank.label ? s.metal.shank.label : `${s.metal.shank.label} / ${s.metal.head.label}`;
  return 'As designed';
}
function customStones(d: unknown): string {
  const s = asCustom(d)?.specs;
  if (!s) return '—';
  if (s.centre) {
    const parts = [`${Number(s.centre.size).toFixed(2)} ct ${s.centre.label} ${s.centre.gem ?? ''}`.trim()];
    if (s.sides) parts.push(`2 ${s.sides.shape} sides`);
    if (s.accents?.count) parts.push(`${s.accents.count} accents`);
    return parts.join(', ');
  }
  return s.stones?.count ? `${s.stones.count} diamonds, ${Number(s.stones.carats).toFixed(2)} ct` : 'No stones';
}

/** The made-to-order quote kept on an order (apps/api/src/services/manufacturing.ts). */
interface MakingQuote {
  price: string;
  metalValue?: string;
  markupPercent: number;
  parts: { metal: string; grams: number; purity: number; usdPerOunce: number }[];
}
const asQuote = (q: unknown): MakingQuote | null =>
  q && typeof q === 'object' && typeof (q as MakingQuote).price === 'string' && Array.isArray((q as MakingQuote).parts) ? (q as MakingQuote) : null;

const KARATS: Record<number, string> = { 0.375: '9K ', 0.417: '10K ', 0.585: '14K ', 0.75: '18K ', 0.916: '22K ' };

/** "4.20 g of 14K gold at $2,431/oz, + 30%". */
function makingDetail(q: MakingQuote): string {
  const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const metals = q.parts
    .map((p) => `${p.grams.toFixed(2)} g of ${p.metal === 'GOLD' ? `${KARATS[p.purity] ?? ''}gold` : p.metal.toLowerCase()} at ${usd(p.usdPerOunce)}/oz`)
    .join(' and ');
  return `${metals}, + ${q.markupPercent}%`;
}

export async function listOrders(db: PrismaClient, tenantId: string, limit = 100): Promise<OrderRow[]> {
  const orders = await db.castingOrder.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      settingVariant: { select: { setting: { select: { name: true } } } },
      vendor: { select: { name: true } },
      routeSteps: { select: { status: true } },
    },
  });
  return orders.map((o) => ({
    id: o.id,
    jobBagNumber: o.jobBagNumber,
    createdAt: o.createdAt,
    status: o.status,
    currentStage: o.currentStage,
    externalOrderId: o.externalOrderId,
    // A design from the 3D builders has no catalogue setting: it is named and described by its design.
    settingName: o.settingVariant?.setting.name ?? customTitle(o.customDesign),
    metal: o.metal ? metalLabel(o.metal, o.headMetal) : customMetal(o.customDesign),
    stone: o.customDesign ? customStones(o.customDesign) : describeStone(o.centerStoneSnapshot),
    ringSize: String(usSizeOfOrder(Number(o.ringSize), asCustom(o.customDesign)?.kind)),
    engraving: o.engraving,
    total: o.retailTotal.toFixed(2),
    currency: o.currency,
    notes: o.notes,
    vendorName: o.vendor?.name ?? null,
    making: (() => {
      const q = asQuote(o.manufacturingQuote);
      return q ? { price: q.price, detail: makingDetail(q) } : null;
    })(),
    progress: {
      done: o.routeSteps.filter((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED').length,
      total: o.routeSteps.length,
    },
  }));
}

export type FulfillResult = { ok: true; jobBagNumber: string; vendorName: string; makingCharge: string | null } | { ok: false; message: string };

/**
 * "Fulfill Casting via Platform Foundry": release a confirmed order into
 * production at the platform's foundry.
 *
 * The order moves CONFIRMED → IN_PRODUCTION, is assigned to the foundry, and
 * the first stop on its route starts. Only a CONFIRMED order can be released:
 * the status is checked in the same statement that changes it, so a double
 * click, or two people clicking at once, releases it exactly once. Orders that
 * are ON_HOLD (underpaid, or the stone was no longer available) need a person
 * to resolve the note on them first.
 */
export async function fulfillViaFoundry(db: PrismaClient, tenantId: string, orderId: string, foundryName: string): Promise<FulfillResult> {
  return db.$transaction(async (tx) => {
    const order = await tx.castingOrder.findFirst({ where: { id: orderId, tenantId } });
    if (!order) return { ok: false, message: 'Order not found.' };
    if (order.status !== 'CONFIRMED') {
      return {
        ok: false,
        message:
          order.status === 'ON_HOLD'
            ? `${order.jobBagNumber} is on hold and cannot be sent yet. ${order.notes ?? ''}`.trim()
            : `${order.jobBagNumber} has already been sent to production.`,
      };
    }

    const vendor =
      (await tx.castingVendor.findUnique({ where: { name: foundryName } })) ??
      (await tx.castingVendor.create({ data: { name: foundryName } }));
    if (!vendor.isActive) return { ok: false, message: `${vendor.name} is not accepting orders at the moment.` };

    const now = new Date();
    const first = await tx.castingRouteStep.findFirst({ where: { orderId: order.id }, orderBy: { sequence: 'asc' } });
    const released = await tx.castingOrder.updateMany({
      where: { id: order.id, tenantId, status: 'CONFIRMED' },
      data: { status: 'IN_PRODUCTION', vendorId: vendor.id, currentStage: first?.stage ?? order.currentStage },
    });
    if (released.count === 0) return { ok: false, message: `${order.jobBagNumber} has already been sent to production.` };

    if (first && first.status === 'PENDING') {
      await tx.castingRouteStep.update({
        where: { id: first.id },
        data: { status: 'IN_PROGRESS', startedAt: now, vendorId: vendor.id },
      });
    }
    // Made by the platform: its making charge, at the price quoted when the order arrived. The
    // worker's platform-charges job bills it with the store's next invoice.
    const quote = asQuote(order.manufacturingQuote);
    let makingCharge: string | null = null;
    if (quote && Number(quote.price) > 0) {
      await tx.platformCharge.create({
        data: {
          tenantId,
          kind: 'MANUFACTURING',
          castingOrderId: order.id,
          description: `Made to order: ${order.jobBagNumber} (${makingDetail(quote)})`,
          basis: quote.metalValue ?? quote.price,
          ratePercent: quote.markupPercent,
          amount: quote.price,
          currency: 'USD',
        },
      });
      makingCharge = quote.price;
    }
    return { ok: true, jobBagNumber: order.jobBagNumber, vendorName: vendor.name, makingCharge };
  });
}
