/**
 * Nivoda → DiamondCache ingestion.
 *
 * Flow: authenticate (token cached ~6 h) → page through `diamonds_by_query`
 * with offset/limit → normalise each item → upsert a page per transaction →
 * once the whole feed has been read, flag stones that disappeared.
 *
 * Follows Nivoda's GraphQL API Installation & Setup Guide (v2.0, April 2026,
 * Nivoda Help Centre) and its published examples (bitbucket.org/nivoda/nivoda-api):
 * - the token is passed to `as(token: $token)` (guide §4.2; it is also sent as a
 *   Bearer header, as in the examples);
 * - at most 50 stones a request and 50,000 per search (§7.1): a carat range
 *   with more is split in two until each part fits;
 * - at least 30 seconds between requests (§7.2), kept by every client in the
 *   process together, so the feed sync and holds never crowd each other;
 * - holds use the stone's current offer id, not its diamond id (§6.2).
 * Neither source states the unit of the `price` field (the guide gives cents
 * for price *filters* only); see NivodaConfig.priceUnit.
 *
 * Natural and lab-grown stones are fetched as separate slices using the
 * `labgrown` filter, so origin never depends on a response field. Only stones
 * for sale now, within NivodaConfig.range, are fetched.
 */
import { randomUUID } from 'node:crypto';
import { Prisma, type Availability, type StoneOrigin } from '@jewelry/db';
import {
  markUnseenUnavailable,
  upsertDiamonds,
  type DiamondCacheDb,
} from '../normalizer/diamondCacheWriter';
import {
  certificateLookupUrl,
  normalizeClarity,
  normalizeColor,
  normalizeCutGrade,
  normalizeFluorescence,
  normalizeLab,
  normalizeShape,
  normalizeUrl,
  parseCertificateNumber,
  toPositiveDecimal,
} from '../normalizer/grading';
import type { NormalizedDiamond, RejectedRecord } from '../normalizer/types';

export const NIVODA_PRODUCTION_URL = 'https://integrations.nivoda.net/api/diamonds';

/** Nivoda rejects page sizes above 50. */
const MAX_PAGE_SIZE = 50;
/** One search returns at most this many stones, however it is paged (guide §7.1). */
export const NIVODA_MAX_RESULTS = 50_000;
/** Nivoda asks for at least 30 seconds between requests (guide §7.2). */
export const NIVODA_REQUEST_GAP_MS = 30_000;
/** Tokens last 6 hours; refresh an hour early. */
const TOKEN_TTL_MS = 5 * 60 * 60 * 1000;

/**
 * The stones the builder offers. Nivoda's whole inventory is far more than can be read at one
 * request every 30 seconds (about 6,000 stones an hour), so the feed is limited to stones a
 * ring builder sells. Values are Nivoda's filter values (guide §8.1).
 */
export interface NivodaRange {
  carats: CaratBand;
  /** Colour grades; null for any. */
  colors: string[] | null;
  /** Clarity grades; null for any. */
  clarities: string[] | null;
  /** Grading laboratories; null for any. */
  labs: string[] | null;
  /** Only stones with a photo. */
  withImage: boolean;
}

export const DEFAULT_NIVODA_RANGE: NivodaRange = {
  // Up to the largest centre stone a ring builder setting takes (the practice rings take 20 ct).
  carats: { from: 0.3, to: 20 },
  colors: ['D', 'E', 'F', 'G', 'H', 'I', 'J'],
  clarities: ['FL', 'IF', 'VVS1', 'VVS2', 'VS1', 'VS2', 'SI1', 'SI2'],
  labs: ['GIA', 'IGI'],
  withImage: true,
};

// ─── Configuration ───────────────────────────────────────────────────────────

export interface CaratBand {
  from: number;
  to: number;
}

export interface NivodaConfig {
  username: string;
  password: string;
  /** Defaults to the production endpoint. */
  endpoint?: string;
  /** 1–50, default 50. */
  pageSize?: number;
  /** Which inventories to pull. Default: both. */
  origins?: StoneOrigin[];
  /** The stones to fetch. Default: DEFAULT_NIVODA_RANGE. */
  range?: Partial<NivodaRange>;
  /**
   * Fetch these carat bands (sent as the `sizes` filter) instead of the range's carats. A run
   * limited this way never withdraws stones. Default: the range's carats, split as needed.
   */
  caratBands?: CaratBand[];
  /** Least time between requests, in ms. Default 30 s, as Nivoda asks. */
  requestGapMs?: number;
  /**
   * Unit of `price` in responses. Assumed to be USD cents; Nivoda's examples do
   * not say. Confirm against one known stone and set 'dollars' if needed.
   */
  priceUnit?: 'cents' | 'dollars';
  /** Extra attempts for network errors, HTTP 429 and 5xx. Default 4. */
  maxRetries?: number;
  /** Per-request timeout. Default 30 s. */
  requestTimeoutMs?: number;
  /** Stop a slice after this many pages (smoke tests). Default: no limit. */
  maxPagesPerSlice?: number;
  /** Skip the check that prices are in a believable range for the configured priceUnit. */
  skipPriceCheck?: boolean;
  /**
   * Where a run notes how far it got after every page, so that a run cut short (a restart, a deploy,
   * a server put to sleep) is carried on by the next one instead of starting over. Default: none.
   */
  progress?: NivodaProgressStore;
  /** Injectable for tests. Defaults to global fetch. */
  fetch?: typeof fetch;
  /** Injectable for tests. Defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
}

/**
 * How far a run got. A whole run takes days at one request every 30 seconds, so it is noted after
 * every page and a run cut short is carried on from there (NivodaConfig.progress).
 */
export interface NivodaSyncProgress {
  /** What the run reads (filters, origins, page size): only a run over the same stones carries it on. */
  run: string;
  syncRunId: string;
  /** When the run started (ISO 8601): at its end, stones not seen since then are withdrawn. */
  startedAt: string;
  /** The origin being read, and its carat bands still to read: the first is being read. */
  origin: StoneOrigin;
  bands: CaratBand[];
  /** Stones already read in the first band. */
  offset: number;
  fetched: number;
  upserted: number;
  rejected: number;
  truncated: boolean;
}

export interface NivodaProgressStore {
  /** The progress last saved, or null. Checked before use: anything else starts a new run. */
  load(): Promise<unknown>;
  /** Null: the run finished (or there is nothing to carry on). */
  save(progress: NivodaSyncProgress | null): Promise<void>;
}

/**
 * A run cut short is carried on for a week after it started. After that a new run starts, so no
 * stone stays listed on the strength of a sighting older than that.
 */
export const NIVODA_RESUME_MAX_AGE_MS = 7 * 86_400_000;

/** The saved progress, if it belongs to this run and is sound; otherwise null (start a new run). */
export function usableProgress(raw: unknown, run: string, origins: readonly StoneOrigin[], now = Date.now()): NivodaSyncProgress | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<NivodaSyncProgress>;
  const started = Date.parse(String(p.startedAt));
  const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  const sound =
    p.run === run &&
    typeof p.syncRunId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.syncRunId) &&
    Number.isFinite(started) && now >= started && now - started < NIVODA_RESUME_MAX_AGE_MS &&
    origins.includes(p.origin as StoneOrigin) &&
    Array.isArray(p.bands) &&
    p.bands.every((b) => !!b && typeof b === 'object' && Number.isFinite(b.from) && Number.isFinite(b.to) && b.from >= 0 && b.from <= b.to) &&
    count(p.offset) && count(p.fetched) && count(p.upserted) && count(p.rejected) && typeof p.truncated === 'boolean';
  return sound ? (p as NivodaSyncProgress) : null;
}

// ─── Upstream shapes (only the fields this module reads) ─────────────────────

export interface NivodaCertificate {
  id?: string | null;
  lab?: string | null;
  shape?: string | null;
  certNumber?: string | null;
  carats?: number | string | null;
  color?: string | null;
  clarity?: string | null;
  cut?: string | null;
  polish?: string | null;
  symmetry?: string | null;
  floInt?: string | null;
  floCol?: string | null;
  length?: number | string | null;
  width?: number | string | null;
  depth?: number | string | null;
  depthPercentage?: number | string | null;
  table?: number | string | null;
  girdle?: string | null;
}

export interface NivodaDiamond {
  id: string;
  video?: string | null;
  image?: string | null;
  availability?: string | null;
  supplierStockId?: string | null;
  certificate?: NivodaCertificate | null;
}

export interface NivodaItem {
  /** Offer id — changes between sessions, so it is not used as a key. */
  id: string;
  price?: number | string | null;
  discount?: number | string | null;
  diamond?: NivodaDiamond | null;
}

interface GraphQLResponse<T> {
  data?: T | null;
  errors?: { message: string }[];
}

interface DiamondsPage {
  diamonds_by_query: { total_count: number; items: NivodaItem[] };
}

/** Result of asking Nivoda to reserve a stone. */
export interface NivodaHold {
  /** Nivoda's hold id; null when no hold was made. */
  id: string | null;
  /** True when Nivoda refused the hold (the stone is no longer free). */
  denied: boolean;
  /** When the hold lapses, as Nivoda reports it. */
  until: string | null;
}

export class NivodaApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly graphqlErrors?: { message: string }[],
  ) {
    super(message);
    this.name = 'NivodaApiError';
  }

  get isAuthError(): boolean {
    if (this.status === 401 || this.status === 403) return true;
    return (this.graphqlErrors ?? []).some((e) =>
      /unauthori[sz]ed|unauthenticated|not authenticated|token|jwt|expired/i.test(e.message),
    );
  }
}

// ─── Normalisation ───────────────────────────────────────────────────────────

const AVAILABILITY: Record<string, Availability> = {
  AVAILABLE: 'AVAILABLE',
  HOLD: 'ON_HOLD',
  ON_HOLD: 'ON_HOLD',
  MEMO: 'ON_HOLD',
  SOLD: 'SOLD',
};

function mapAvailability(raw: string | null | undefined): Availability {
  if (!raw) return 'AVAILABLE';
  return AVAILABILITY[raw.trim().toUpperCase().replace(/\s+/g, '_')] ?? 'UNAVAILABLE';
}

/**
 * Turn one `diamonds_by_query` item into a NormalizedDiamond.
 * Throws with a human-readable reason when the item cannot be sold
 * (no certificate block, no carat weight, no price).
 */
export function normalizeNivodaItem(
  item: NivodaItem,
  origin: StoneOrigin,
  priceUnit: 'cents' | 'dollars' = 'cents',
): NormalizedDiamond {
  const diamond = item.diamond;
  if (!diamond?.id) throw new Error('item has no diamond id');
  const cert = diamond.certificate;
  if (!cert) throw new Error('diamond has no certificate block');

  const carat = toPositiveDecimal(cert.carats, 3);
  if (!carat) throw new Error(`invalid carat weight: ${String(cert.carats)}`);

  const rawPrice = toPositiveDecimal(item.price, 4);
  if (!rawPrice) throw new Error(`invalid price: ${String(item.price)}`);
  const wholesalePrice = (priceUnit === 'cents' ? rawPrice.div(100) : rawPrice).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP,
  );

  const lab = normalizeLab(cert.lab);
  const certificateNumber = parseCertificateNumber(cert.certNumber);
  const length = toPositiveDecimal(cert.length, 2);
  const width = toPositiveDecimal(cert.width, 2);
  const discount = item.discount === null || item.discount === undefined ? null : Number(item.discount);

  return {
    source: 'NIVODA',
    sourceStockId: diamond.id,
    supplierName: null,

    lab,
    certificateNumber,
    certificateUrl: certificateLookupUrl(lab, certificateNumber),

    origin,
    shape: normalizeShape(cert.shape),
    carat,
    color: normalizeColor(cert.color),
    clarity: normalizeClarity(cert.clarity),
    cut: normalizeCutGrade(cert.cut),
    polish: normalizeCutGrade(cert.polish),
    symmetry: normalizeCutGrade(cert.symmetry),
    fluorescence: normalizeFluorescence(cert.floInt),

    fancyColor: null,
    fancyIntensity: null,
    fancyOvertone: null,

    lengthMm: length,
    widthMm: width,
    depthMm: toPositiveDecimal(cert.depth, 2),
    lwRatio: length && width ? length.div(width).toDecimalPlaces(2) : null,
    depthPercent: toPositiveDecimal(cert.depthPercentage, 2),
    tablePercent: toPositiveDecimal(cert.table, 2),
    girdle: cert.girdle?.trim() || null,
    culet: null,

    wholesalePrice,
    pricePerCarat: wholesalePrice.div(carat).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    currency: 'USD',
    rapDiscountPct:
      discount !== null && Number.isFinite(discount)
        ? new Prisma.Decimal(discount).toDecimalPlaces(2)
        : null,

    imageUrl: normalizeUrl(diamond.image),
    videoUrl: normalizeUrl(diamond.video),
    locationCountry: null,
    deliveryDays: null,
    availability: mapAvailability(diamond.availability),

    raw: item as unknown as Prisma.InputJsonValue,
  };
}

// ─── Client ──────────────────────────────────────────────────────────────────

const ITEM_SELECTION = `
  total_count
  items {
    id
    price
    discount
    diamond {
      id
      video
      image
      availability
      supplierStockId
      certificate {
        id lab shape certNumber carats color clarity cut polish symmetry
        floInt floCol length width depth depthPercentage table girdle
      }
    }
  }`;

export interface NivodaSlice {
  origin: StoneOrigin;
  caratBand?: CaratBand;
}

export interface NivodaPage {
  slice: NivodaSlice;
  offset: number;
  totalCount: number;
  items: NivodaItem[];
}

/** Enum values and ids go into queries as literals, so only plain ones are accepted. */
const ENUM_VALUE = /^[A-Z][A-Z0-9_]*$/;
const NIVODA_ID = /^[A-Za-z0-9-]{8,64}$/;

/** When the next request may start. Shared by every client in the process (one Nivoda account). */
let nextRequestAt = 0;

export class NivodaClient {
  private readonly endpoint: string;
  private readonly pageSize: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly gapMs: number;
  private readonly range: NivodaRange;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: NivodaConfig) {
    if (!config.username || !config.password) {
      throw new Error('Nivoda username and password are required');
    }
    this.endpoint = config.endpoint ?? NIVODA_PRODUCTION_URL;
    this.pageSize = Math.min(Math.max(Math.trunc(config.pageSize ?? MAX_PAGE_SIZE), 1), MAX_PAGE_SIZE);
    this.maxRetries = config.maxRetries ?? 4;
    this.timeoutMs = config.requestTimeoutMs ?? 30_000;
    this.gapMs = Math.max(0, config.requestGapMs ?? NIVODA_REQUEST_GAP_MS);
    this.range = { ...DEFAULT_NIVODA_RANGE, ...config.range };
    for (const list of [this.range.colors, this.range.clarities, this.range.labs]) {
      for (const v of list ?? []) if (!ENUM_VALUE.test(v)) throw new Error(`not a Nivoda filter value: ${v}`);
    }
    this.fetchImpl = config.fetch ?? fetch;
    this.sleep = config.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Stones per request. */
  get pageLimit(): number {
    return this.pageSize;
  }

  /** Least time between requests, in ms. */
  get requestGapMs(): number {
    return this.gapMs;
  }

  /** The range's carats: where a full run starts. */
  get caratRange(): CaratBand {
    return this.range.carats;
  }

  /** What a search reads (its filters and page size), as text. */
  get searchKey(): string {
    return JSON.stringify({ range: this.range, pageSize: this.pageSize });
  }

  /** Exchange username/password for a session token. */
  async authenticate(): Promise<string> {
    // Values are embedded as GraphQL string literals; JSON.stringify produces
    // a valid, fully escaped literal, so credentials cannot alter the query.
    const query = `{
      authenticate {
        username_and_password(
          username: ${JSON.stringify(this.config.username)},
          password: ${JSON.stringify(this.config.password)}
        ) { token }
      }
    }`;
    const data = await this.post<{ authenticate: { username_and_password: { token: string } } }>(query);
    const token = data.authenticate?.username_and_password?.token;
    if (!token) throw new NivodaApiError('Nivoda authentication returned no token');
    this.token = { value: token, expiresAt: Date.now() + TOKEN_TTL_MS };
    return token;
  }

  private async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    return this.authenticate();
  }

  /**
   * Run `fields` inside `as(token: $token)`, the account's view of the API (guide §4.2).
   * Re-authenticates once if the token was rejected.
   */
  private async asAccount<T>(operation: 'query' | 'mutation', fields: string): Promise<T> {
    const query = `${operation} ($token: String!) {
      as(token: $token) {${fields}
      }
    }`;
    for (let attempt = 0; ; attempt++) {
      const token = await this.getToken();
      try {
        const data = await this.post<{ as: T | null }>(query, token);
        if (!data.as) throw new NivodaApiError('Nivoda returned nothing for this account');
        return data.as;
      } catch (err) {
        if (attempt === 0 && err instanceof NivodaApiError && err.isAuthError) {
          this.token = null;
          continue;
        }
        throw err;
      }
    }
  }

  /** Fetch one page. */
  async fetchPage(slice: NivodaSlice, offset: number): Promise<NivodaPage> {
    const data = await this.asAccount<DiamondsPage>('query', this.buildQuery(slice, offset));
    const result = data.diamonds_by_query;
    if (!result) throw new NivodaApiError('Nivoda response is missing diamonds_by_query');
    return {
      slice,
      offset,
      totalCount: Number(result.total_count) || 0,
      items: result.items ?? [],
    };
  }

  /**
   * Count the stones in a slice (`diamonds_by_query_count`, guide §6.1). Null when Nivoda
   * gives no number.
   */
  async countStones(slice: NivodaSlice): Promise<number | null> {
    const data = await this.asAccount<{ diamonds_by_query_count: unknown }>('query', `
        diamonds_by_query_count(query: { ${this.filters(slice)} })`);
    const n = Number(data.diamonds_by_query_count);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  /**
   * Walk a slice page by page until it is exhausted, or Nivoda's 50,000 stones a search.
   * Starts after `first` when the first page has already been fetched, at `startAt` when a run is
   * carried on part-way through the slice.
   *
   * A short page is the last one. `total_count` ends the walk only when it is more than one
   * page: Nivoda's test server answered exactly one page's worth (50) for every search, which
   * may be the count of the page rather than of the search, so a full page is always followed.
   */
  async *paginate(slice: NivodaSlice, first?: NivodaPage, startAt = 0): AsyncGenerator<NivodaPage> {
    const maxPages = this.config.maxPagesPerSlice ?? Number.POSITIVE_INFINITY;
    let offset = startAt;
    for (let page = 0; page < maxPages; page++) {
      const result = page === 0 && first ? first : await this.fetchPage(slice, offset);
      if (result.items.length === 0) return;
      yield result;
      offset += result.items.length;
      if (offset >= NIVODA_MAX_RESULTS || result.items.length < this.pageSize) return;
      if (result.totalCount > this.pageSize && offset >= result.totalCount) return;
    }
  }

  /** The search: one origin and carat band, within the range, for sale now. */
  private filters(slice: NivodaSlice): string {
    const { colors, clarities, labs, withImage } = this.range;
    const band = slice.caratBand ?? this.range.carats;
    const filters = [
      `labgrown: ${slice.origin === 'LAB_GROWN'}`,
      `sizes: { from: ${Number(band.from)}, to: ${Number(band.to)} }`,
      // Only stones that can be bought now (guide §8.3).
      'availability: AVAILABLE',
      'hide_memo: true',
    ];
    if (colors?.length) filters.push(`color: [${colors.join(', ')}]`);
    if (clarities?.length) filters.push(`clarity: [${clarities.join(', ')}]`);
    if (labs?.length) filters.push(`certificate_lab: [${labs.join(', ')}]`);
    if (withImage) filters.push('has_image: true');
    return filters.join(', ');
  }

  private buildQuery(slice: NivodaSlice, offset: number): string {
    // A fixed sort keeps offsets meaningful from one page to the next.
    return `
        diamonds_by_query(
          query: { ${this.filters(slice)} },
          offset: ${offset},
          limit: ${this.pageSize},
          order: { type: price, direction: ASC }
        ) {${ITEM_SELECTION}
        }`;
  }

  /**
   * Ask Nivoda to hold a stone. `diamondId` is the diamond's id from the feed
   * (DiamondCache.sourceStockId). A hold reserves the stone; it does not buy it.
   * Nivoda holds a stone by its offer id, which changes over time, so the stone's
   * current offer is looked up first; a stone that is gone or not for sale is
   * reported as declined.
   */
  async createHold(diamondId: string): Promise<NivodaHold> {
    if (!NIVODA_ID.test(diamondId)) throw new NivodaApiError(`not a Nivoda diamond id: ${diamondId}`);
    const found = await this.asAccount<{
      get_diamond_by_id: { id: string | null; diamond?: { availability?: string | null } | null } | null;
    }>('query', `
        get_diamond_by_id(diamond_id: ${JSON.stringify(diamondId)}) { id diamond { availability } }`);
    const offer = found.get_diamond_by_id;
    if (!offer?.id || mapAvailability(offer.diamond?.availability) !== 'AVAILABLE') {
      return { id: null, denied: true, until: null };
    }
    if (!NIVODA_ID.test(offer.id)) throw new NivodaApiError(`not a Nivoda offer id: ${offer.id}`);
    const data = await this.asAccount<{
      create_hold: { id: string; denied: boolean | null; until: string | number | null } | null;
    }>('mutation', `
        create_hold(ProductId: ${JSON.stringify(offer.id)}, ProductType: Diamond) { id denied until }`);
    const hold = data.create_hold;
    if (!hold?.id) throw new NivodaApiError('Nivoda did not return a hold');
    return { id: String(hold.id), denied: hold.denied === true, until: hold.until == null ? null : String(hold.until) };
  }

  /** Wait until the next request may start, keeping Nivoda's gap between requests. */
  private async pace(): Promise<void> {
    if (this.gapMs === 0) return;
    const now = Date.now();
    const at = Math.max(now, nextRequestAt);
    nextRequestAt = at + this.gapMs;
    if (at > now) await this.sleep(at - now);
  }

  /** POST a query with timeout, and retry with backoff on transient failures. */
  private async post<T>(query: string, token?: string): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(1000 * 2 ** (attempt - 1), 30_000));
      await this.pace();
      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(token ? { query, variables: { token } } : { query }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        lastError = new NivodaApiError(`Nivoda request failed: ${(err as Error).message}`);
        continue; // network error or timeout
      }

      if (response.status === 429 || response.status >= 500) {
        lastError = new NivodaApiError(`Nivoda responded with HTTP ${response.status}`, response.status);
        continue;
      }

      let body: GraphQLResponse<T>;
      try {
        body = (await response.json()) as GraphQLResponse<T>;
      } catch {
        throw new NivodaApiError(`Nivoda returned a non-JSON response (HTTP ${response.status})`, response.status);
      }
      if (body.errors?.length) {
        throw new NivodaApiError(
          `Nivoda GraphQL error: ${body.errors.map((e) => e.message).join('; ')}`,
          response.status,
          body.errors,
        );
      }
      if (!response.ok || !body.data) {
        throw new NivodaApiError(`Nivoda responded with HTTP ${response.status}`, response.status);
      }
      return body.data;
    }
    throw lastError ?? new NivodaApiError('Nivoda request failed');
  }
}

// ─── Price-unit guard ────────────────────────────────────────────────────────

/**
 * Believable USD-per-carat range for the *cheapest* stones of an inventory
 * (pages arrive cheapest first). A priceUnit that is wrong by a factor of 100
 * lands far outside these, in either direction. The check is reliable on an
 * unrestricted listing; a slice limited to very large stones starts at higher
 * prices, where a cents/dollars mix-up is harder to tell apart.
 */
const CHEAPEST_PER_CARAT: Record<StoneOrigin, { min: number; max: number }> = {
  NATURAL: { min: 80, max: 10_000 },
  LAB_GROWN: { min: 5, max: 1_500 },
};

/**
 * Throws if the first page of a slice is priced implausibly for `priceUnit`.
 * Storing prices that are a hundred times out would misprice a merchant's
 * whole catalogue, so the sync stops before writing anything.
 */
export function assertPlausiblePrices(
  diamonds: readonly NormalizedDiamond[],
  origin: StoneOrigin,
  priceUnit: 'cents' | 'dollars',
): void {
  if (diamonds.length === 0) return;
  const perCarat = diamonds.map((d) => d.pricePerCarat.toNumber()).sort((a, b) => a - b);
  const median = perCarat[Math.floor(perCarat.length / 2)]!;
  const { min, max } = CHEAPEST_PER_CARAT[origin];
  if (median >= min && median <= max) return;
  const other = priceUnit === 'cents' ? 'dollars' : 'cents';
  throw new NivodaApiError(
    `Nivoda prices do not look like ${priceUnit}: the cheapest ${origin === 'LAB_GROWN' ? 'lab-grown' : 'natural'} stones ` +
      `work out at about $${median.toFixed(2)} per carat. Nothing was saved. ` +
      `If your account returns prices in ${other}, set priceUnit (NIVODA_PRICE_UNIT) to "${other}".`,
  );
}

// ─── Ingestion ───────────────────────────────────────────────────────────────

export interface NivodaSyncResult {
  syncRunId: string;
  startedAt: Date;
  finishedAt: Date;
  fetched: number;
  upserted: number;
  rejected: number;
  markedUnavailable: number;
  /** A few rejected records, for diagnostics. */
  rejectedSamples: RejectedRecord[];
}

/**
 * Pull the Nivoda feed into DiamondCache.
 *
 * If any page fails the error propagates and nothing is flagged unavailable,
 * so a broken run can never empty a merchant's catalogue; rows already
 * upserted stay and the next run picks up the rest: from where this one
 * stopped when `config.progress` is given, from the beginning otherwise.
 */
export async function ingestNivoda(db: DiamondCacheDb, config: NivodaConfig): Promise<NivodaSyncResult> {
  const log = config.logger ?? console;
  const client = new NivodaClient(config);
  const priceUnit = config.priceUnit ?? 'cents';
  const origins = config.origins?.length ? config.origins : (['NATURAL', 'LAB_GROWN'] as StoneOrigin[]);
  const labelOf = (origin: StoneOrigin) => (origin === 'LAB_GROWN' ? 'lab-grown' : 'natural');

  // A run cut short is carried on: same run id and start, so its end withdraws only what it never saw.
  const run = JSON.stringify({ search: client.searchKey, origins, caratBands: config.caratBands ?? null, maxPagesPerSlice: config.maxPagesPerSlice ?? null });
  const saved = config.progress
    ? usableProgress(
        await config.progress.load().catch((err: Error) => {
          log.warn(`[nivoda] could not read how far the last run got (${err.message}); starting from the beginning`);
          return null;
        }),
        run,
        origins,
      )
    : null;
  const syncRunId = saved?.syncRunId ?? randomUUID();
  const startedAt = saved ? new Date(saved.startedAt) : new Date();

  let fetched = saved?.fetched ?? 0;
  let upserted = saved?.upserted ?? 0;
  let rejected = saved?.rejected ?? 0;
  /** Some stones were left out (a band over 50,000 stones that cannot be split). */
  let truncated = saved?.truncated ?? false;
  const rejectedSamples: RejectedRecord[] = [];

  const save = async (at: Pick<NivodaSyncProgress, 'origin' | 'bands' | 'offset'> | null): Promise<void> => {
    if (!config.progress) return;
    const progress: NivodaSyncProgress | null = at && {
      run, syncRunId, startedAt: startedAt.toISOString(), origin: at.origin, bands: at.bands.map((b) => ({ from: b.from, to: b.to })),
      offset: at.offset, fetched, upserted, rejected, truncated,
    };
    try {
      await config.progress.save(progress);
    } catch (err) {
      log.warn(`[nivoda] could not note how far the run got (${(err as Error).message})`);
    }
  };

  if (saved) {
    const band = saved.bands[0];
    log.info(
      `[nivoda] carrying on the run started ${startedAt.toISOString()} (${fetched} fetched so far): ` +
        (band ? `${labelOf(saved.origin)} ${band.from}-${band.to} ct from stone ${saved.offset}` : `after the ${labelOf(saved.origin)} stones`),
    );
  }

  const normalize = (items: NivodaItem[], origin: StoneOrigin, keepRejects: boolean): NormalizedDiamond[] => {
    const diamonds: NormalizedDiamond[] = [];
    for (const item of items) {
      try {
        diamonds.push(normalizeNivodaItem(item, origin, priceUnit));
      } catch (err) {
        if (!keepRejects) continue;
        rejected++;
        if (rejectedSamples.length < 20) rejectedSamples.push({ reason: (err as Error).message, record: item });
      }
    }
    return diamonds;
  };

  for (const origin of saved ? origins.slice(origins.indexOf(saved.origin)) : origins) {
    const label = labelOf(origin);
    const resumed = saved?.origin === origin ? saved : null;
    // The bands still to read; the first is being read.
    const bands: CaratBand[] = resumed
      ? resumed.bands.map((b) => ({ from: b.from, to: b.to }))
      : config.caratBands?.length ? [...config.caratBands] : [client.caratRange];
    // The first page of an origin holds its cheapest stones: the prices are checked there
    // (a run carried on checked them before it saved anything).
    let checked = config.skipPriceCheck === true || resumed !== null;
    let resumeAt = resumed?.offset ?? 0;
    while (bands.length > 0) {
      const band = bands[0]!;
      const slice: NivodaSlice = { origin, caratBand: band };
      const startAt = resumeAt;
      resumeAt = 0;
      const first = await client.fetchPage(slice, startAt);
      const at = `${label} ${band.from}-${band.to} ct`;
      let total = first.totalCount;
      if (startAt === 0) {
        if (!checked) {
          assertPlausiblePrices(normalize(first.items, origin, false), origin, priceUnit);
          checked = true;
        }
        // A full first page with a total of one page may be counting the page: ask for the count.
        if (first.items.length === client.pageLimit && total <= client.pageLimit) {
          const counted = await client.countStones(slice).catch((err: Error) => {
            log.warn(`[nivoda] ${at}: could not count the stones (${err.message}); reading until a page comes back short`);
            return null;
          });
          if (counted !== null && counted > total) total = counted;
        }
        if (total > NIVODA_MAX_RESULTS) {
          const halves = splitBand(band);
          if (halves) {
            // One search returns at most 50,000 stones: ask for each half on its own.
            log.info(`[nivoda] ${at}: ${total} stones, more than one search returns; splitting`);
            bands.splice(0, 1, ...halves);
            continue;
          }
          truncated = true;
          log.warn(`[nivoda] ${at}: ${total} stones; only the cheapest ${NIVODA_MAX_RESULTS} can be fetched`);
        }
        const pages = Math.ceil(Math.min(total, NIVODA_MAX_RESULTS) / client.pageLimit);
        log.info(`[nivoda] ${at}: ${total} stones, ${pages} requests, about ${duration(pages * client.requestGapMs)}`);
      } else {
        const pages = Math.ceil(Math.max(0, Math.min(total, NIVODA_MAX_RESULTS) - startAt) / client.pageLimit);
        log.info(`[nivoda] ${at}: carrying on from stone ${startAt} of ${total}, about ${duration(pages * client.requestGapMs)}`);
      }

      let inBand = startAt;
      for await (const page of client.paginate(slice, first, startAt)) {
        const diamonds = normalize(page.items, origin, true);
        fetched += page.items.length;
        inBand += page.items.length;
        upserted += await upsertDiamonds(db, diamonds, syncRunId);
        await save({ origin, bands, offset: inBand });
      }
      // Stopped at the most one search returns without knowing there were no more: keep every stone.
      if (inBand >= NIVODA_MAX_RESULTS && total !== inBand) truncated = true;
      log.info(`[nivoda] ${at} done; ${inBand} stones in this part, ${fetched} fetched so far`);
      bands.shift();
      await save({ origin, bands, offset: 0 });
    }
  }

  // Only a complete run over the whole range proves a missing stone is really gone.
  const isFullRun =
    config.maxPagesPerSlice === undefined && origins.length === 2 && !config.caratBands?.length && !truncated;
  const markedUnavailable = isFullRun ? await markUnseenUnavailable(db, 'NIVODA', startedAt) : 0;
  await save(null);

  if (rejected > 0) log.warn(`[nivoda] rejected ${rejected} of ${fetched} items`);
  return {
    syncRunId,
    startedAt,
    finishedAt: new Date(),
    fetched,
    upserted,
    rejected,
    markedUnavailable,
    rejectedSamples,
  };
}

/**
 * Split a carat band in two at a hundredth of a carat, the precision weights are given in.
 * Null when it is too narrow to split.
 */
export function splitBand(band: CaratBand): [CaratBand, CaratBand] | null {
  if (band.to - band.from < 0.02) return null;
  const mid = Math.round(((band.from + band.to) / 2) * 100) / 100;
  return [
    { from: band.from, to: Math.round((mid - 0.001) * 1000) / 1000 },
    { from: mid, to: band.to },
  ];
}

/** "2 h 5 min", "40 min", "30 s". */
function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.round(ms / 1000)} s`;
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}
