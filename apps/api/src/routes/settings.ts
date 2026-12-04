/**
 * GET /api/v1/settings — ring mountings for the builder.
 *
 * Returns the tenant's own settings plus the shared platform catalogue,
 * filtered by metal and by the centre-stone shapes each setting accepts.
 * Each metal variant is priced with the tenant's SETTING markup rules;
 * variants no rule covers are not for sale and are left out.
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { DiamondShape, MetalType, MountingStyle, type MarkupRule, type Prisma } from '@jewelry/db';
import { calculateRetailPrice } from '@jewelry/pricing';
import { z } from 'zod';
import type { LiveRing, RenderSet } from '@jewelry/shared/storefront';
import type { AppDeps } from '../common/context';
import { csvEnum, pagination, type Money } from '../common/query';
import { findManifest, renderSet, variantMedia } from '../services/renders';
import { isCadDesign } from '@jewelry/shared/library-design';
import { VIEWER_PATH } from './builder';
import { CAD_PATH } from './cad';
import { RENDERS_PATH } from './renders';

/** Catalogues are small; pricing and paging happen in memory over at most this many. */
const MAX_SETTINGS = 1000;

const querySchema = z.object({
  metal: csvEnum(MetalType),
  /** Settings that accept at least one of these centre-stone shapes. */
  shape: csvEnum(DiamondShape),
  style: csvEnum(MountingStyle),
  /** Settings whose centre-stone range includes this carat weight. */
  carat: z.coerce.number().positive().max(100).optional(),
  ...pagination,
});

type SettingQuery = z.infer<typeof querySchema>;

export interface SettingVariantDto {
  id: string;
  metal: MetalType;
  /** A two-tone ring's head metal; `metal` is then the band's. */
  headMetal: MetalType | null;
  metalWeightGrams: number | null;
  video360Url: string | null;
  imageUrls: string[];
  price: Money;
}

export interface SettingDto {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  style: MountingStyle;
  compatibleShapes: DiamondShape[];
  centerCarat: { min: number; max: number };
  ringSize: { min: number | null; max: number | null };
  bandWidthMm: number | null;
  leadTimeDays: number | null;
  video360Url: string | null;
  thumbnailUrl: string | null;
  sideStones: {
    position: string | null;
    shape: DiamondShape;
    origin: string;
    quantity: number;
    totalCarat: number;
    sizeMm: number | null;
    colorGrade: string | null;
    clarityGrade: string | null;
  }[];
  variants: SettingVariantDto[];
  /** Cheapest variant, for "from $…" labels. */
  priceFrom: Money;
  /** Rendered photos, 360° video and live 3D (apps/ring-lab), when the setting has them. */
  renders: RenderSet | null;
  /** Photos, 360° and 3D drawn live by the engine, when the setting has a design for it. */
  live: LiveRing | null;
}

/** The setting's engine design, when it is a plain object (anything else is ignored). */
const designOf = (v: Prisma.JsonValue | null): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const num = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

async function listSettings(
  deps: AppDeps,
  tenantId: string,
  query: SettingQuery,
  rules: MarkupRule[],
  /** Public URL of the render collections, or null when renders are not served. */
  rendersBase: string | null,
  /** The engine's viewer page on this API, for settings drawn live. */
  viewerUrl: string,
): Promise<SettingDto[]> {
  const variantFilter: Prisma.VirtualSettingVariantWhereInput = {
    isActive: true,
    ...(query.metal ? { metal: { in: query.metal } } : {}),
  };

  const settings = await deps.db.virtualSetting.findMany({
    where: {
      isActive: true,
      OR: [{ tenantId }, { tenantId: null }],
      variants: { some: variantFilter },
      ...(query.shape ? { compatibleShapes: { hasSome: query.shape } } : {}),
      ...(query.style ? { style: { in: query.style } } : {}),
      ...(query.carat !== undefined
        ? { centerCaratMin: { lte: query.carat }, centerCaratMax: { gte: query.carat } }
        : {}),
    },
    include: {
      variants: { where: variantFilter, orderBy: { castingCost: 'asc' } },
      sideStones: true,
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: MAX_SETTINGS,
  });

  const result: SettingDto[] = [];
  const origin = new URL(viewerUrl).origin;
  for (const s of settings) {
    // A ring from the design library: shown once its 3D is ready, drawn from its own CAD file.
    const cad = isCadDesign(s.design) ? s.design.cad : null;
    if (cad && (!cad.version || cad.error)) continue;
    const renders = s.renderKey && rendersBase ? renderSet(rendersBase, s.renderKey) : null;
    // Variants without photos of their own show the rendered ones.
    const manifest = renders ? await findManifest(deps.config, s.renderKey!.split('/')[0]!) : null;
    const variants: SettingVariantDto[] = [];
    for (const v of s.variants) {
      const priced = calculateRetailPrice(
        { wholesalePrice: v.castingCost, currency: v.currency, target: 'SETTING' },
        rules,
      );
      if (!priced) continue;
      // Rendered photos are single-metal; a two-tone ring is only drawn live.
      const rendered = manifest && renders && !v.headMetal ? variantMedia(manifest, renders, v.metal) : null;
      variants.push({
        id: v.id,
        metal: v.metal,
        headMetal: v.headMetal,
        metalWeightGrams: num(v.metalWeightGrams),
        video360Url: v.video360Url ?? s.video360Url ?? rendered?.video360Url ?? null,
        imageUrls: v.imageUrls.length ? v.imageUrls : (rendered?.imageUrls ?? []),
        price: { amount: priced.retailPrice.toFixed(2), currency: priced.currency },
      });
    }
    if (variants.length === 0) continue;
    variants.sort((a, b) => Number(a.price.amount) - Number(b.price.amount));

    result.push({
      id: s.id,
      sku: s.sku,
      name: s.name,
      description: s.description,
      style: s.style,
      compatibleShapes: s.compatibleShapes,
      centerCarat: { min: s.centerCaratMin.toNumber(), max: s.centerCaratMax.toNumber() },
      ringSize: { min: num(s.minRingSize), max: num(s.maxRingSize) },
      bandWidthMm: num(s.bandWidthMm),
      leadTimeDays: s.leadTimeDays,
      video360Url: s.video360Url,
      thumbnailUrl: s.thumbnailUrl ?? variants[0]!.imageUrls[0] ?? null,
      sideStones: s.sideStones.map((st) => ({
        position: st.position,
        shape: st.shape,
        origin: st.origin,
        quantity: st.quantity,
        totalCarat: st.totalCarat.toNumber(),
        sizeMm: num(st.sizeMm),
        colorGrade: st.colorGrade,
        clarityGrade: st.clarityGrade,
      })),
      variants,
      priceFrom: variants[0]!.price,
      renders,
      live: cad
        ? { viewerUrl, design: { cadUrl: `${origin}${CAD_PATH}/${s.id}/${cad.version}/` } }
        : designOf(s.design)
          ? { viewerUrl, design: designOf(s.design)! }
          : null,
    });
  }
  return result;
}

export async function settingRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  app.get('/settings', async (request, reply) => {
    const query = querySchema.parse(request.query);
    const { tenantId } = request.tenant;
    const matrix = await deps.markupMatrix(tenantId);
    const { rendersPublicUrl, rendersDir } = deps.config;
    const rendersBase = rendersPublicUrl ?? (rendersDir ? `${request.protocol}://${request.host}${RENDERS_PATH}` : null);
    const viewerUrl = `${request.protocol}://${request.host}${VIEWER_PATH}`;

    // The full filtered list is cached; pages are cut from it.
    const { page, limit, ...filters } = query;
    const digest = createHash('sha1')
      .update(JSON.stringify({ ...filters, metal: filters.metal?.slice().sort(), shape: filters.shape?.slice().sort(), style: filters.style?.slice().sort(), rendersBase, viewerUrl }))
      .digest('hex');
    const cacheKey = `settings:v3:${tenantId}:${matrix.version}:${digest}`;

    let all = await deps.cache.get<SettingDto[]>(cacheKey);
    reply.header('x-cache', all ? 'HIT' : 'MISS');
    if (!all) {
      all = await listSettings(deps, tenantId, query, matrix.rules, rendersBase, viewerUrl);
      await deps.cache.set(cacheKey, all, deps.config.searchCacheTtlSeconds);
    }

    const start = (page - 1) * limit;
    return {
      data: all.slice(start, start + limit),
      page,
      limit,
      total: all.length,
      hasMore: start + limit < all.length,
    };
  });
}
