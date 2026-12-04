/**
 * Rings added to the shop from the design library (dashboard, Designs → To the shop):
 *
 * 1. Prepares their 3D: the ring's .3dm is converted for the 3D engine (apps/ring-lab's converter:
 *    rings.json and rings.b64.txt, kept in CAD storage beside the file) and the setting is marked
 *    ready, which is when the shop starts showing it. A file that cannot be converted is marked
 *    with the reason; a storage problem is tried again on the next run.
 * 2. Keeps their price on the metal price: each variant's making cost is worked out again from
 *    its metal weight and the latest gold and platinum prices (and accent diamonds, when a price per
 *    carat is set), and metals whose price arrived later are added.
 */
import { Prisma, type PrismaClient } from '@jewelry/db';
import type { CadStorage } from '@jewelry/shared/cad-storage';
import { convertedKey } from '@jewelry/shared/cad-storage';
import { isCadDesign, type CadDesign } from '@jewelry/shared/library-design';
import { ALLOYS, SHOP_METALS, makingCost, type PreciousMetal, type ShopMetal } from '@jewelry/shared/metals';
import type { Converted, ConvertEntry } from '@jewelry/ring-lab/convert';

type Log = Pick<Console, 'info' | 'warn' | 'error'>;

export interface CadShopDeps {
  db: PrismaClient;
  /** Null when CAD storage is not configured: nothing can be prepared. */
  storage: CadStorage | null;
  convert: (entries: ConvertEntry[]) => Promise<Converted>;
  pricing: { markupPercent: number; accentUsdPerCarat: number | null };
  log: Log;
  /** Rings prepared per run (each takes a few seconds). */
  batch?: number;
  now?: () => number;
}

export interface CadShopResult {
  prepared: number;
  failed: number;
  waiting: number;
  repriced: number;
  variantsAdded: number;
}

const PRICE_MAX_AGE_MS = 4 * 86_400_000;

export async function runCadShop(deps: CadShopDeps): Promise<CadShopResult> {
  const { db, log } = deps;
  const now = deps.now ?? Date.now;
  const result: CadShopResult = { prepared: 0, failed: 0, waiting: 0, repriced: 0, variantsAdded: 0 };

  const settings = (
    await db.virtualSetting.findMany({
      where: { tenantId: { not: null }, isActive: true, NOT: { cadId: '' } },
      select: { id: true, tenantId: true, cadId: true, name: true, design: true },
      orderBy: { createdAt: 'asc' },
    })
  ).filter((s): s is typeof s & { design: CadDesign; tenantId: string } => isCadDesign(s.design) && s.tenantId !== null);

  // 1. Prepare the 3D of rings that are waiting for it.
  const waiting = settings.filter((s) => s.design.cad.version === null && !s.design.cad.error);
  result.waiting = waiting.length;
  if (waiting.length && !deps.storage) log.warn('[cad-shop] CAD storage is not configured: rings added to the shop are waiting');
  for (const s of deps.storage ? waiting.slice(0, deps.batch ?? 10) : []) {
    const file = await db.cadFile.findFirst({ where: { id: s.cadId, tenantId: s.tenantId } });
    if (!file?.storageKey) {
      await mark(db, s.id, { version: null, error: 'Its file is no longer in the library.' });
      result.failed++;
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await deps.storage!.get(file.storageKey);
    } catch (err) {
      log.warn(`[cad-shop] ${s.name}: could not read its file, will try again (${(err as Error).message})`);
      continue;
    }
    let converted: Converted;
    try {
      converted = await deps.convert([{ bytes, label: s.name, head: s.name, shank: s.name }]);
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      log.warn(`[cad-shop] ${s.name}: ${message}`);
      await mark(db, s.id, { version: null, error: `The 3D engine could not read it: ${message}` });
      result.failed++;
      continue;
    }
    try {
      const enc = new TextEncoder();
      await deps.storage!.put(convertedKey(s.tenantId, file.sha256, 'rings.json'), enc.encode(JSON.stringify(converted.json)));
      await deps.storage!.put(convertedKey(s.tenantId, file.sha256, 'rings.b64.txt'), enc.encode(converted.b64));
    } catch (err) {
      log.warn(`[cad-shop] ${s.name}: could not save its 3D, will try again (${(err as Error).message})`);
      continue;
    }
    await mark(db, s.id, { version: now() });
    result.prepared++;
    log.info(`[cad-shop] ${s.name}: 3D ready (${(converted.bytes / 1e6).toFixed(2)} MB)`);
  }

  // 2. Prices follow the metal price.
  const rows = await db.metalPrice.findMany({
    where: { metal: { in: ['GOLD', 'PLATINUM'] }, fetchedAt: { gte: new Date(now() - PRICE_MAX_AGE_MS) } },
    orderBy: { fetchedAt: 'desc' },
  });
  const prices: Partial<Record<PreciousMetal, number>> = {};
  for (const r of rows) prices[r.metal as PreciousMetal] ??= r.usdPerOunce.toNumber();
  if (!Object.keys(prices).length || !settings.length) return result;

  const full = await db.virtualSetting.findMany({
    where: { id: { in: settings.map((s) => s.id) } },
    include: { variants: true, sideStones: { where: { position: 'accents' } } },
  });
  for (const s of full) {
    const accentCarats = s.sideStones.reduce((n, st) => n + st.totalCarat.toNumber(), 0);
    // Single-metal variants (a library ring has no two-tone ones).
    const single = s.variants.filter((v) => !v.headMetal);
    const known = new Map(single.map((v) => [v.metal as string, v]));
    // Grams per cm³ of metal: any variant's weight gives the volume for the others.
    const any = single.find((v) => v.metalWeightGrams && v.metal in ALLOYS);
    const volumeCm3 = any ? any.metalWeightGrams!.toNumber() / ALLOYS[any.metal as ShopMetal].density : null;
    for (const metal of SHOP_METALS) {
      const usdPerOunce = prices[ALLOYS[metal].metal];
      if (!usdPerOunce) continue;
      const variant = known.get(metal);
      const grams = variant?.metalWeightGrams?.toNumber() ?? (volumeCm3 ? Math.round(volumeCm3 * ALLOYS[metal].density * 1000) / 1000 : null);
      if (!grams) continue;
      const cost = makingCost({ grams, metal, usdPerOunce, markupPercent: deps.pricing.markupPercent, accentCarats, accentUsdPerCarat: deps.pricing.accentUsdPerCarat });
      if (!variant) {
        await db.virtualSettingVariant.create({
          data: { settingId: s.id, metal, castingCost: new Prisma.Decimal(cost.toFixed(2)), metalWeightGrams: new Prisma.Decimal(grams.toFixed(3)) },
        });
        result.variantsAdded++;
      } else if (Math.abs(variant.castingCost.toNumber() - cost) >= 0.01) {
        await db.virtualSettingVariant.update({ where: { id: variant.id }, data: { castingCost: new Prisma.Decimal(cost.toFixed(2)) } });
        result.repriced++;
      }
    }
  }
  if (result.prepared || result.failed || result.repriced || result.variantsAdded) {
    log.info(`[cad-shop] ${result.prepared} prepared, ${result.failed} failed, ${result.waiting - result.prepared - result.failed} waiting, ${result.repriced} repriced, ${result.variantsAdded} metals added`);
  }
  return result;
}

async function mark(db: PrismaClient, settingId: string, cad: CadDesign['cad']): Promise<void> {
  await db.virtualSetting.update({ where: { id: settingId }, data: { design: { cad } as unknown as Prisma.InputJsonValue } });
}
