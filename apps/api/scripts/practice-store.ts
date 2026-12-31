/**
 * Practice mode: a store with sample ring designs, sample diamonds and a starting markup, so a
 * jeweller can try the whole ring builder on their own website before offering it to anyone.
 *
 *   pnpm --filter @jewelry/api practice https://my-shop.com            set up (or refresh) the practice store
 *   pnpm --filter @jewelry/api practice https://my-shop.com --new-keys also issue fresh keys
 *   pnpm --filter @jewelry/api practice --reset                         remove the practice store and stones
 *
 * At start-up (infra/docker/start.sh) it runs as `practice --ensure` when PRACTICE_SITE is set: it
 * creates what is missing, weighs the rings again when the ring builder's designs changed (so their
 * prices follow them) and prints keys only the first time, so it can run on every restart.
 * There, the WooCommerce connection can come from PRACTICE_WOO_KEY, PRACTICE_WOO_SECRET,
 * PRACTICE_WOO_PRODUCT_ID and PRACTICE_WEBHOOK_SECRET (needs CREDENTIALS_ENCRYPTION_KEY).
 *
 * The sample diamonds sit in the shared diamond list, so practice mode belongs on a database of
 * its own: it refuses to run where any other store exists. Nothing here is a real stone or a real
 * price; certificates read "PRACTICE-…". They stand in until a diamond feed brings stones (Nivoda's
 * test account included): from then on they are put away, so the shop never mixes the two.
 *
 * Showcase mode (`practice --showcase`, run at start-up when SITE_STORE is set with SITE_DEMO=true) is the
 * same shop beside real stores, for the platform owner to show to stores: the store named SITE_STORE
 * (made the first time, called SITE_BRAND), the same rings priced from the day's metal prices with the
 * platform's making markup (MANUFACTURING_MARKUP_PERCENT, ACCENT_DIAMOND_USD_PER_CARAT), the same starting
 * markup, and no sample diamonds: its diamonds come from the feed, like every store's. It prints no keys;
 * the Workshop's Stores page gives them.
 */
import { randomBytes } from 'node:crypto';
import { prisma as sharedPrisma, Prisma, PrismaClient, type DiamondClarity, type DiamondColor, type DiamondShape } from '@jewelry/db';
import { createConnector, encryptJson, encryptSecret, parseEncryptionKey } from '@jewelry/platforms';
import { hashApiKey } from '../src/common/tenantAuth';
import { latestMetalPrices } from '../src/services/manufacturing';
import { DEFAULT_MANUFACTURING_MARKUP_PERCENT } from '../src/services/orderIntake';
import { loadRingEngine, measureRing, practiceRings, RING_METALS, SAMPLE_PRICES, weighingFingerprint, type PracticeRing, type RingPrices } from './practice-rings';

export const PRACTICE_SLUG = 'practice';
const STOCK_PREFIX = 'practice-';

const SHAPES_FOR_SETTINGS: DiamondShape[] = ['ROUND', 'OVAL', 'CUSHION', 'PRINCESS', 'EMERALD', 'PEAR', 'RADIANT', 'ASSCHER', 'MARQUISE', 'HEART'];
/**
 * The largest centre stone a practice ring takes: the diamond feed's largest (DEFAULT_NIVODA_RANGE).
 * The engine draws and weighs every head round any size; the setting's price stays the one weighed
 * with a 1 ct stone, while the making price is weighed with the chosen stone.
 */
const MAX_CENTRE_CARAT = '20.00';

// Markup to start from: the dashboard's default table, so it shows there and can be changed.
const MARKUP = [
  { min: null, max: 1, NATURAL: 50, LAB_GROWN: 100 },
  { min: 1, max: 2, NATURAL: 40, LAB_GROWN: 90 },
  { min: 2, max: null, NATURAL: 30, LAB_GROWN: 80 },
] as const;
const tierName = (min: number | null, max: number | null) =>
  min === null ? `under ${max} ct` : max === null ? `${min} ct and above` : `${min} to ${max} ct`;

// ── Sample diamonds: a spread of shapes, sizes and grades, priced like real wholesale ──
const SHAPE_MIX: [DiamondShape, number, number][] = [
  // shape, how many, length ÷ width
  ['ROUND', 14, 1], ['OVAL', 8, 1.38], ['CUSHION', 5, 1.05], ['PRINCESS', 4, 1], ['EMERALD', 5, 1.42],
  ['PEAR', 4, 1.55], ['RADIANT', 3, 1.25], ['MARQUISE', 2, 2], ['ASSCHER', 3, 1], ['HEART', 3, 1],
];
const CARATS = [0.5, 0.7, 0.9, 1.0, 1.01, 1.2, 1.5, 1.7, 2.0, 2.5, 3.0];
// Larger stones, after the others so their numbers stay the same: shape, carat, length ÷ width,
// colour, clarity, lab-grown. The ring builder takes stones up to MAX_CENTRE_CARAT.
const LARGE: [DiamondShape, number, number, DiamondColor, DiamondClarity, boolean][] = [
  ['ROUND', 4.02, 1, 'F', 'VS1', false], ['OVAL', 5.11, 1.4, 'G', 'VS2', true], ['CUSHION', 6.03, 1.06, 'H', 'VS2', false],
  ['EMERALD', 8.05, 1.42, 'G', 'VS1', true], ['PEAR', 10.2, 1.6, 'I', 'SI1', false], ['RADIANT', 15.01, 1.25, 'H', 'VS2', true],
];
const COLORS: DiamondColor[] = ['D', 'E', 'F', 'G', 'H', 'I', 'J'];
const CLARITIES: DiamondClarity[] = ['IF', 'VVS1', 'VVS2', 'VS1', 'VS2', 'SI1', 'SI2'];
// Natural wholesale per carat at G VS2, by size (USD), and how colour and clarity move it.
const PER_CARAT = [[0.5, 2600], [0.7, 3400], [0.9, 4300], [1.0, 6200], [1.5, 8600], [2.0, 12500], [3.0, 19000], [4.0, 24000], [5.0, 28000], [8.0, 34000], [10.0, 38000]];
const COLOR_FACTOR: Record<string, number> = { D: 1.45, E: 1.3, F: 1.18, G: 1, H: 0.88, I: 0.76, J: 0.66 };
const CLARITY_FACTOR: Record<string, number> = { IF: 1.45, VVS1: 1.3, VVS2: 1.2, VS1: 1.1, VS2: 1, SI1: 0.86, SI2: 0.74 };

function perCarat(carat: number): number {
  let best = PER_CARAT[0]![1]!;
  for (const [c, p] of PER_CARAT) if (carat >= c!) best = p!;
  return best;
}

export function practiceDiamonds(): Prisma.DiamondCacheCreateInput[] {
  const out: Prisma.DiamondCacheCreateInput[] = [];
  let n = 0;
  for (const [shape, count, ratio] of SHAPE_MIX) {
    for (let k = 0; k < count; k++, n++) {
      const carat = CARATS[(n * 7 + k * 3) % CARATS.length]!;
      out.push(sampleStone(n, shape, carat, ratio, COLORS[(n * 5 + 2) % COLORS.length]!, CLARITIES[(n * 3 + 1) % CLARITIES.length]!, n % 3 === 2));
    }
  }
  for (const [shape, carat, ratio, color, clarity, lab] of LARGE) out.push(sampleStone(n++, shape, carat, ratio, color, clarity, lab));
  return out;
}

function sampleStone(
  n: number,
  shape: DiamondShape,
  carat: number,
  ratio: number,
  color: DiamondColor,
  clarity: DiamondClarity,
  lab: boolean,
): Prisma.DiamondCacheCreateInput {
  const fancyDiscount = shape === 'ROUND' ? 1 : 0.78;
  const naturalPrice = carat * perCarat(carat) * COLOR_FACTOR[color]! * CLARITY_FACTOR[clarity]! * fancyDiscount;
  const wholesale = Math.round((lab ? naturalPrice * 0.12 + 120 * carat : naturalPrice) / 5) * 5;
  // Face-up size from weight: a round of 1 ct is about 6.4 mm across.
  const width = (6.4 * Math.cbrt(carat)) / Math.sqrt(ratio) * (shape === 'ROUND' ? 1 : 0.97);
  const length = width * ratio;
  return {
    source: 'NIVODA',
    sourceStockId: `${STOCK_PREFIX}${String(n + 1).padStart(3, '0')}`,
    supplierName: 'Practice stones',
    lab: lab ? 'IGI' : 'GIA',
    certificateNumber: `PRACTICE-${String(n + 1).padStart(4, '0')}`,
    origin: lab ? 'LAB_GROWN' : 'NATURAL',
    shape,
    carat: carat.toFixed(2),
    color,
    clarity,
    cut: shape === 'ROUND' ? (n % 2 ? 'EXCELLENT' : 'IDEAL') : null,
    polish: 'EXCELLENT',
    symmetry: n % 4 === 3 ? 'VERY_GOOD' : 'EXCELLENT',
    fluorescence: n % 5 === 4 ? 'FAINT' : 'NONE',
    lengthMm: length.toFixed(2),
    widthMm: width.toFixed(2),
    depthMm: (width * 0.62).toFixed(2),
    lwRatio: ratio.toFixed(2),
    depthPercent: shape === 'ROUND' ? '61.8' : '64.0',
    tablePercent: shape === 'ROUND' ? '57.0' : '62.0',
    wholesalePrice: wholesale.toFixed(2),
    pricePerCarat: (wholesale / carat).toFixed(2),
    locationCountry: 'US',
    deliveryDays: 3 + (n % 5),
    raw: { practice: true },
  };
}

interface Options {
  site?: string;
  ensure?: boolean;
  newKeys?: boolean;
  reset?: boolean;
  woo?: { consumerKey: string; consumerSecret: string; placeholderProductId: number; webhookSecret?: string };
  /** 'featured': only the eight featured rings (quicker, for tests). Default: every head on every band. */
  rings?: 'all' | 'featured';
}

const log = (...lines: string[]) => console.log(lines.join('\n'));

/** The site's host name and its www/bare twin. */
export function siteHosts(site: string): { url: string; hosts: string[] } {
  const url = new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`);
  const host = url.hostname.toLowerCase();
  const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
  return { url: `${url.protocol}//${url.host}`, hosts: host.includes('.') && !/^\d+(\.\d+){3}$/.test(host) ? [host, twin] : [host] };
}

/** `prisma`: the database to use (tests pass their own). */
export async function practice(opts: Options, prisma: PrismaClient = sharedPrisma): Promise<void> {
  const others = await prisma.tenant.count({ where: { slug: { not: PRACTICE_SLUG } } });
  if (others > 0) {
    throw new Error(
      'This database already holds real stores. Practice mode adds sample diamonds that every store would see, ' +
        'so it only runs on a database of its own. Create a separate database for practising.',
    );
  }

  if (opts.reset) {
    await prisma.tenant.deleteMany({ where: { slug: PRACTICE_SLUG } });
    const { count } = await prisma.diamondCache.deleteMany({ where: { sourceStockId: { startsWith: STOCK_PREFIX } } });
    log('Practice store removed, and ' + count + ' sample diamonds.');
    return;
  }
  if (!opts.site) throw new Error('usage: practice <your website, e.g. https://my-shop.com> [--new-keys] | --reset');
  const { url, hosts } = siteHosts(opts.site);

  // The store.
  let tenant = await prisma.tenant.findUnique({ where: { slug: PRACTICE_SLUG } });
  if (!tenant) {
    tenant = await prisma.tenant.create({
      // Practice orders carry no platform fee.
      data: { name: 'Practice Store', slug: PRACTICE_SLUG, platformType: 'WOOCOMMERCE', platformStoreId: url, subscriptionStatus: 'ACTIVE', transactionFeePercent: 0 },
    });
  } else if (tenant.platformStoreId !== url) {
    tenant = await prisma.tenant.update({ where: { id: tenant.id }, data: { platformStoreId: url } });
  }
  if (tenant.transactionFeePercent === null) tenant = await prisma.tenant.update({ where: { id: tenant.id }, data: { transactionFeePercent: 0 } });
  const tenantId = tenant.id;

  // The website it may be used from.
  for (const hostname of hosts) {
    const existing = await prisma.tenantDomain.findUnique({ where: { hostname } });
    if (!existing) await prisma.tenantDomain.create({ data: { tenantId, hostname, isPrimary: hostname === hosts[0] } });
  }

  await startingMarkup(prisma, tenantId);

  // Engagement rings: every head of the 3D engine on every band, drawn live (photos, 360° and 3D).
  const rings = await stockRings(prisma, tenantId, { featuredOnly: opts.rings === 'featured', prices: SAMPLE_PRICES, weighedKey: WEIGHED_KEY });

  // Sample diamonds (refreshed to the list above; any held or sold in practice are made available again),
  // until a diamond feed brings stones: then they are put away.
  const feedStones = await prisma.diamondCache.count({
    where: { NOT: { sourceStockId: { startsWith: STOCK_PREFIX } }, availability: { not: 'UNAVAILABLE' } },
  });
  if (feedStones > 0) {
    await prisma.diamondCache.updateMany({
      where: { sourceStockId: { startsWith: STOCK_PREFIX }, availability: 'AVAILABLE' },
      data: { availability: 'UNAVAILABLE' },
    });
  } else {
    for (const stone of practiceDiamonds()) {
      const { source, sourceStockId, ...rest } = stone;
      await prisma.diamondCache.upsert({
        where: { source_sourceStockId: { source: source as 'NIVODA', sourceStockId } },
        create: stone,
        update: { ...rest, availability: 'AVAILABLE', lastSyncedAt: new Date() },
      });
    }
  }

  // The WooCommerce connection, when given.
  if (opts.woo) {
    if (!process.env.CREDENTIALS_ENCRYPTION_KEY) throw new Error('CREDENTIALS_ENCRYPTION_KEY is not set, so the WooCommerce keys cannot be stored');
    const key = parseEncryptionKey(process.env.CREDENTIALS_ENCRYPTION_KEY);
    const credentials = { siteUrl: url, consumerKey: opts.woo.consumerKey, consumerSecret: opts.woo.consumerSecret, placeholderProductId: opts.woo.placeholderProductId };
    createConnector('WOOCOMMERCE', credentials); // checks the shape (https, product id); makes no request
    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        platformCredentialsEnc: encryptJson(credentials, key),
        ...(opts.woo.webhookSecret ? { platformWebhookSecretEnc: encryptSecret(opts.woo.webhookSecret, key) } : {}),
      },
    });
  }

  // Keys: the first time (or when asked), one for the website and one for the dashboard.
  const keyCount = await prisma.apiKey.count({ where: { tenantId, revokedAt: null } });
  let printed: { publishable: string; secret: string } | null = null;
  if (keyCount === 0 || opts.newKeys) {
    const make = async (type: 'PUBLISHABLE' | 'SECRET') => {
      const key = `${type === 'SECRET' ? 'sk' : 'pk'}_live_${randomBytes(24).toString('base64url')}`;
      await prisma.apiKey.create({ data: { tenantId, type, prefix: key.slice(0, 12), keyHash: hashApiKey(key) } });
      return key;
    };
    printed = { publishable: await make('PUBLISHABLE'), secret: await make('SECRET') };
  }

  const stones = await prisma.diamondCache.count({ where: { sourceStockId: { startsWith: STOCK_PREFIX }, availability: 'AVAILABLE' } });
  log(
    '',
    `Practice store ready for ${url} (also works from ${hosts.slice(1).join(', ') || 'no other address'}).`,
    `  ${rings} engagement rings in 14K white, yellow and rose gold and platinum, and ${RING_METALS.filter(([, h]) => h).length} two-tone pairs; ` +
      (feedStones > 0
        ? `${feedStones} ${feedStones === 1 ? 'diamond' : 'diamonds'} from the diamond feed (the sample diamonds are put away).`
        : `${stones} sample diamonds.`),
    '  Markup to start from: natural diamonds +50/40/30 %, lab-grown +100/90/80 % by size, settings +100 %.',
    '  Your website: open this server\'s own address. Its shop and both 3D builders sell for this store.',
    `  WooCommerce (only for the WordPress plugin): ${tenant.platformCredentialsEnc || opts.woo ? 'connected' : 'not connected'}.`,
    `  Order webhook address for WooCommerce: <this server>/webhooks/woocommerce/${tenantId}`,
  );
  if (printed) {
    log(
      '',
      'Keys (shown once, keep them somewhere safe):',
      `  For the WordPress plugin:   ${printed.publishable}`,
      `  To sign in to the dashboard: ${printed.secret}`,
    );
  } else if (!opts.ensure) {
    log('', 'Keys were issued before. Run again with --new-keys for fresh ones.');
  }
}

/** A starting markup (only if there is none: changes made in the dashboard are kept). */
async function startingMarkup(prisma: PrismaClient, tenantId: string): Promise<void> {
  if ((await prisma.markupRule.count({ where: { tenantId } })) > 0) return;
  for (const tier of MARKUP) {
    for (const origin of ['NATURAL', 'LAB_GROWN'] as const) {
      await prisma.markupRule.create({
        data: {
          tenantId, target: 'FEED_DIAMOND', origin, caratMin: tier.min, caratMax: tier.max, priority: 0,
          name: `${origin === 'NATURAL' ? 'Natural' : 'Lab-grown'}, ${tierName(tier.min, tier.max)}`,
          markupPercent: new Prisma.Decimal(tier[origin]),
        },
      });
    }
  }
  await prisma.markupRule.create({ data: { tenantId, target: 'SETTING', name: 'Ring settings', markupPercent: new Prisma.Decimal(100) } });
}

export interface ShowcaseOptions {
  /** The store's short name (SITE_STORE) and, when it is made, its name (SITE_BRAND). */
  slug: string;
  name: string;
  /** The platform's making markup and accent diamonds a carat (MANUFACTURING_MARKUP_PERCENT, ACCENT_DIAMOND_USD_PER_CARAT). */
  markupPercent: number;
  accentUsdPerCarat: number | null;
  rings?: 'all' | 'featured';
}

/**
 * The showcase store (see the top of this file): made the first time, then kept in step at every start.
 * Its rings are priced from the day's gold and platinum prices; without a price from the last few days
 * (a new database, before the worker's first metal-prices run) the sample prices stand in, and the rings
 * are priced again at the next start that has them.
 */
export async function showcase(opts: ShowcaseOptions, prisma: PrismaClient = sharedPrisma): Promise<void> {
  if (opts.slug === PRACTICE_SLUG) throw new Error('The showcase store needs a name of its own: "practice" is the practice store\'s.');
  if (!/^[a-z0-9-]{1,60}$/.test(opts.slug)) throw new Error(`SITE_STORE "${opts.slug}" is not a store's short name (small letters, digits and dashes).`);
  let tenant = await prisma.tenant.findUnique({ where: { slug: opts.slug } });
  if (!tenant) {
    // The owner's own shop: no plan to pay and no fee on its sales (a demo shop makes none).
    tenant = await prisma.tenant.create({
      data: { name: opts.name, slug: opts.slug, platformType: 'CUSTOM', subscriptionStatus: 'ACTIVE', transactionFeePercent: 0 },
    });
  }
  await startingMarkup(prisma, tenant.id);

  const metal = await latestMetalPrices(prisma);
  const gold = metal.get('GOLD'), platinum = metal.get('PLATINUM');
  const prices: RingPrices = {
    GOLD: gold ? Math.round(gold.usdPerOunce) : SAMPLE_PRICES.GOLD,
    PLATINUM: platinum ? Math.round(platinum.usdPerOunce) : SAMPLE_PRICES.PLATINUM,
    markupPercent: opts.markupPercent,
    accentUsdPerCarat: opts.accentUsdPerCarat ?? 0,
  };
  if (!gold || !platinum) console.log('[showcase] no gold or platinum price from the last few days yet: sample prices stand in until the next start.');
  const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
  console.log(`[showcase] pricing with gold ${usd(prices.GOLD)} and platinum ${usd(prices.PLATINUM)} an ounce, making +${prices.markupPercent} %, accent diamonds ${usd(prices.accentUsdPerCarat)} a carat.`);
  const rings = await stockRings(prisma, tenant.id, {
    featuredOnly: opts.rings === 'featured',
    prices,
    weighedKey: `showcase-rings:${tenant.id}`,
    // Weighed again when the prices change as well as the designs: only what changed is written.
    fingerprintOf: (designs) => `${designs}|${prices.GOLD}|${prices.PLATINUM}|${prices.markupPercent}|${prices.accentUsdPerCarat}`,
  });
  log(
    `[showcase] ${tenant.name} ready (store "${tenant.slug}"): ${rings} engagement rings; its diamonds come from the diamond feed.`,
    '[showcase] Its keys, to sign in to its dashboard: the Workshop\'s Stores page.',
  );
}

/**
 * Puts the practice rings in the shop, each in every metal of RING_METALS, priced from the engine's
 * grams (practice-rings.ts) at `prices`. When the ring builder's designs change (weighingFingerprint), every ring
 * is weighed again (about ten seconds on a fast computer, ten minutes on a tenth of a processor), so
 * start-up (`--ensure`) brings the weights, prices and side stones up to date; only what changed is
 * written. Otherwise a ring in the shop in all its metals keeps its weights and only its details are
 * checked, so a restart takes seconds; a ring that is missing, or missing a metal, is weighed. Practice
 * rings no longer in the list are taken out of the shop. Returns how many rings are in the shop.
 */
/** Where the fingerprint of the ring designs last weighed is kept (AppState). */
const WEIGHED_KEY = 'practice-rings';

async function stockRings(
  prisma: PrismaClient,
  tenantId: string,
  opts: { featuredOnly: boolean; prices: Readonly<RingPrices>; weighedKey: string; fingerprintOf?: (designs: string) => string },
): Promise<number> {
  const engine = await loadRingEngine();
  const rings = practiceRings(engine, opts.featuredOnly);
  const stocked = await prisma.virtualSetting.findMany({
    where: { tenantId, sku: { startsWith: 'PRACTICE-' } },
    include: { variants: true, sideStones: true },
  });
  const bySku = new Map(stocked.map((s) => [s.sku, s]));
  const plainHeads = new Map();
  const fields = (r: PracticeRing) => ({
    name: r.name, description: r.description, style: r.style, isActive: true, cadId: r.cadId,
    compatibleShapes: SHAPES_FOR_SETTINGS, centerCaratMin: '0.50', centerCaratMax: MAX_CENTRE_CARAT,
    minRingSize: '3', maxRingSize: '11', leadTimeDays: 21, bandWidthMm: r.bandWidthMm,
    // Drawn live in the shop; no rendered photos to host.
    design: { ...r.design, shape: 'round', carat: 1 }, renderKey: null,
  });
  // The database keeps an object's keys in its own order.
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v;
  const sameJson = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
  const stoneKey = (st: { position: string | null; shape: string; quantity: number; totalCarat: unknown; sizeMm: unknown }) =>
    [st.position, st.shape, st.quantity, Number(st.totalCarat).toFixed(3), st.sizeMm == null ? '' : Number(st.sizeMm).toFixed(2)].join('|');
  const designs = await weighingFingerprint();
  const fingerprint = opts.fingerprintOf ? opts.fingerprintOf(designs) : designs;
  const remembered = (await prisma.appState.findUnique({ where: { key: opts.weighedKey } }))?.value as { fingerprint?: unknown } | null | undefined;
  const sameDesigns = remembered?.fingerprint === fingerprint;
  console.log(sameDesigns
    ? `Checking ${rings.length} practice rings (their designs are the ones weighed last time)…`
    : `Weighing ${rings.length} practice rings with the 3D engine…`);
  const started = Date.now();
  let changed = 0;
  let weighed = 0;
  for (const r of rings) {
    const have = bySku.get(r.sku);
    const data = fields(r);
    const same = (s: NonNullable<typeof have>) => s.name === data.name && s.description === data.description && s.style === data.style && s.isActive &&
      s.cadId === data.cadId && s.bandWidthMm?.toFixed(2) === data.bandWidthMm && sameJson(s.design, data.design) &&
      s.compatibleShapes.join() === SHAPES_FOR_SETTINGS.join() && s.renderKey === null &&
      s.centerCaratMin.toFixed(2) === data.centerCaratMin && s.centerCaratMax.toFixed(2) === data.centerCaratMax;
    const allMetals = have && RING_METALS.every(([metal, headMetal]) => have.variants.some((x) => x.metal === metal && x.headMetal === headMetal && x.isActive));
    if (sameDesigns && have && allMetals) {
      // Weighed with these designs before: its weights, prices and side stones stand.
      if (!same(have)) {
        await prisma.virtualSetting.update({ where: { id: have.id }, data });
        changed++;
      }
      continue;
    }
    weighed++;
    const m = measureRing(engine, r, plainHeads, opts.prices);
    const stones = m.sideStones.map((st) => ({ ...st, colorGrade: 'G-H', clarityGrade: 'VS' }));
    if (!have) {
      await prisma.virtualSetting.create({ data: { tenantId, sku: r.sku, ...data, variants: { create: m.variants }, sideStones: { create: stones } } });
      changed++;
      continue;
    }
    let touched = !same(have);
    if (touched) await prisma.virtualSetting.update({ where: { id: have.id }, data });
    for (const v of m.variants) {
      const old = have.variants.find((x) => x.metal === v.metal && x.headMetal === v.headMetal);
      if (!old) {
        await prisma.virtualSettingVariant.create({ data: { settingId: have.id, ...v } });
        touched = true;
      } else if (!old.isActive || old.castingCost.toFixed(2) !== v.castingCost || old.metalWeightGrams?.toFixed(3) !== v.metalWeightGrams) {
        await prisma.virtualSettingVariant.update({ where: { id: old.id }, data: { castingCost: v.castingCost, metalWeightGrams: v.metalWeightGrams, isActive: true } });
        touched = true;
      }
    }
    if (have.sideStones.map(stoneKey).sort().join() !== stones.map(stoneKey).sort().join()) {
      await prisma.settingSideStone.deleteMany({ where: { settingId: have.id } });
      await prisma.settingSideStone.createMany({ data: stones.map((st) => ({ settingId: have.id, ...st })) });
      touched = true;
    }
    if (touched) changed++;
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  const brought = `${changed} ring${changed === 1 ? '' : 's'} added or brought up to date`;
  console.log(weighed === rings.length ? `  weighed in ${seconds} s; ${brought}.` : `  ${weighed} weighed, the rest unchanged, in ${seconds} s; ${brought}.`);
  if (!sameDesigns) {
    await prisma.appState.upsert({ where: { key: opts.weighedKey }, create: { key: opts.weighedKey, value: { fingerprint } }, update: { value: { fingerprint } } });
  }
  await prisma.virtualSetting.updateMany({
    where: { tenantId, sku: { startsWith: 'PRACTICE-', notIn: rings.map((r) => r.sku) }, isActive: true },
    data: { isActive: false },
  });
  return rings.length;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const env = process.env;
  if (args.includes('--showcase')) {
    if (!env.SITE_STORE) throw new Error('--showcase needs SITE_STORE (the store\'s short name)');
    const percent = (v: string | undefined, fallback: number | null) => (v && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback);
    await showcase({
      slug: env.SITE_STORE,
      name: env.SITE_BRAND || 'Meloré',
      markupPercent: percent(env.MANUFACTURING_MARKUP_PERCENT, DEFAULT_MANUFACTURING_MARKUP_PERCENT)!,
      accentUsdPerCarat: percent(env.ACCENT_DIAMOND_USD_PER_CARAT, null),
    });
    return;
  }
  const ensure = args.includes('--ensure');
  const site = args.find((a) => !a.startsWith('--')) ?? (ensure ? env.PRACTICE_SITE : undefined);
  const woo = ensure && env.PRACTICE_WOO_KEY && env.PRACTICE_WOO_SECRET && env.PRACTICE_WOO_PRODUCT_ID
    ? { consumerKey: env.PRACTICE_WOO_KEY, consumerSecret: env.PRACTICE_WOO_SECRET, placeholderProductId: Number(env.PRACTICE_WOO_PRODUCT_ID), webhookSecret: env.PRACTICE_WEBHOOK_SECRET }
    : undefined;
  await practice({ site, ensure, woo, newKeys: args.includes('--new-keys'), reset: args.includes('--reset') });
}

if (process.argv[1]?.endsWith('practice-store.ts')) {
  main()
    .catch((err) => {
      console.error(`Error: ${(err as Error).message}`);
      process.exitCode = 1;
    })
    .finally(() => sharedPrisma.$disconnect());
}
