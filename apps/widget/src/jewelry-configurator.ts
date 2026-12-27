/**
 * <jewelry-configurator> — embeddable ring builder.
 *
 *   <script src="https://cdn.example.com/jewelry-configurator.js" defer></script>
 *   <jewelry-configurator api-base="https://api.example.com" api-key="pk_live_…"></jewelry-configurator>
 *
 * Everything renders inside a shadow root: the host store's CSS cannot reach
 * in, and these styles cannot leak out. Inherited properties (font, colour,
 * line height) do cross a shadow boundary, so the root wrapper resets them. Theming is
 * done on purpose through the --jc-* custom properties listed in styles.ts,
 * which a store can set from its own stylesheet.
 *
 * Attributes
 *   api-base     Origin of the storefront API, or the store's proxy path such as "/apps/ring-builder" (required)
 *   api-key      The store's publishable key (required unless api-base is a proxy path)
 *   platform     "shopify" | "woocommerce" | "auto" (default): which native cart to use;
 *                "site": the page keeps its own bag (the store's website, apps/site), see jc-site-cart
 *   cart-url     Where the bag is, for platform="site" (default /cart)
 *   locale       BCP 47 tag for number formatting (default: the page's language)
 *   go-to-cart   Present: redirect to the cart after adding instead of confirming in place
 *   layout       "card" (default): a framed box inside the store's page; "page": edge to edge, no frame
 *
 * Events (bubble out of the shadow root)
 *   jc-site-cart      { token, bundleId, title, price, imageUrl, properties }   platform="site": put it in the bag
 *   jc-added-to-cart  { bundleId, title, price, platform, cartUrl }
 *   jc-checkout       { bundleId, checkoutUrl }   fired just before redirecting
 *   jc-error          { code, message }
 */
import { LitElement, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { ApiError, ConfiguratorApi, type Diamond, type Money, type Setting, type SettingVariant } from './api';
import { addToShopifyCart, addToWooCommerceCart, detectPlatform, type StorefrontPlatform } from './cart';
import { illustrationDefs, ringIllustration, stoneIcon } from './illustrations';
import { loadRenderManifest, photoGallery, pickRendered, type RenderedRing } from './renders';
import { hasVideoEnding, isVideoFile, playerScale, playerSize, playerUrl } from './stoneVideo';
import { LIVE_SHAPES, liveMetal, liveShape, liveViewerUrl, studioFor, thumbnail, type Studio, type StudioShot, type StudioSpec } from './studio';
import type { RenderManifest } from '@jewelry/shared/storefront';
import { styles } from './styles';

/** A ring from the store's design library, drawn from its own CAD file (its stone sits in its own seat). */
const fromCad = (s: Setting) => typeof s.live?.design?.cadUrl === 'string';

// ─── Vocabulary ──────────────────────────────────────────────────────────────

const METALS = [
  'WHITE_GOLD_14K',
  'YELLOW_GOLD_14K',
  'ROSE_GOLD_14K',
  'WHITE_GOLD_18K',
  'YELLOW_GOLD_18K',
  'ROSE_GOLD_18K',
  'PLATINUM_950',
] as const;

const STYLES = ['SOLITAIRE', 'HALO', 'HIDDEN_HALO', 'PAVE', 'THREE_STONE', 'SIDE_STONE', 'BEZEL', 'CHANNEL', 'VINTAGE', 'CATHEDRAL'] as const;

/** Centre stone sizes a setting's page can show it with (carats), within the setting's range. */
const CARAT_CHOICES = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5];

/** The carat slider's stops: close together where most diamonds are, further apart for large ones. */
const CARAT_STOPS = [
  0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.2, 1.25, 1.3, 1.4, 1.5, 1.6, 1.7, 1.75, 1.8, 1.9, 2, 2.25, 2.5, 2.75,
  3, 3.25, 3.5, 3.75, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 9, 10, 11, 12, 13, 14, 15, 17.5, 20, 25, 30,
];

/** A setting's carat slider stops: the ends of its range [lo, hi], the stops between, and the sizes chosen. */
const caratStops = (lo: number, hi: number, chosen: readonly number[] = []) =>
  [...new Set([lo, hi, ...chosen, ...CARAT_STOPS])].filter((c) => c >= lo - 1e-9 && c <= hi + 1e-9).sort((a, b) => a - b);

/** Settings loaded at a time in the list; "Show more" loads the next lot. */
const SETTINGS_PAGE = 60;

/** Best to worst; the colour slider moves along this scale. */
const COLORS = ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'] as const;

/** Slider stops for retail price; the last stop means "no upper limit". */
const PRICE_STOPS = [0, 250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000, 50000, 75000, 100000];

const SORTS = [
  ['price_asc', 'Price: low to high'],
  ['price_desc', 'Price: high to low'],
  ['carat_desc', 'Carat: high to low'],
  ['carat_asc', 'Carat: low to high'],
] as const;

/** Each metal's light and dark tone, for its tile. */
const TONES: Record<string, [string, string]> = {
  WHITE_GOLD: ['#f4f4f2', '#c9cbcd'],
  YELLOW_GOLD: ['#f6e3a1', '#d4a938'],
  ROSE_GOLD: ['#f5d0c0', '#d8957c'],
  PLATINUM: ['#eef0f2', '#aeb4ba'],
  PALLADIUM: ['#eceef0', '#b9bec4'],
  STERLING: ['#f2f2f2', '#bdbdbd'],
};

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** WHITE_GOLD_14K → "14K White Gold", PLATINUM_950 → "Platinum 950". */
const metalLabel = (metal: string) => {
  const karat = metal.match(/^(.*)_(\d+K)$/);
  return karat ? `${karat[2]} ${titleCase(karat[1]!)}` : titleCase(metal);
};

/** A two-tone ring has its head (which holds the centre stone) in another metal than the band. */
const isTwoTone = (v: Pick<SettingVariant, 'metal' | 'headMetal'>) => !!v.headMetal && v.headMetal !== v.metal;

/** "14K White Gold", or "14K Yellow Gold band, 14K White Gold head" for a two-tone ring. */
const variantLabel = (v: Pick<SettingVariant, 'metal' | 'headMetal'>) =>
  isTwoTone(v) ? `${metalLabel(v.metal)} band, ${metalLabel(v.headMetal!)} head` : metalLabel(v.metal);

/** A variant's metals as one key: the band's, and "/" the head's when two-tone. */
const metalKey = (v: Pick<SettingVariant, 'metal' | 'headMetal'>) => (isTwoTone(v) ? `${v.metal}/${v.headMetal}` : v.metal);

const tones = (metal: string): [string, string] => TONES[Object.keys(TONES).find((k) => metal.startsWith(k)) ?? ''] ?? ['#eee', '#bbb'];

/**
 * A metal tile's face. Two-tone: split corner to corner by a slender line, the head's metal above
 * (as on the ring) and the band's below, each lit from its outer corner.
 */
const swatch = (v: Pick<SettingVariant, 'metal' | 'headMetal'>) => {
  const [light, dark] = tones(v.metal);
  if (!isTwoTone(v)) return `linear-gradient(135deg,${light},${dark})`;
  const [headLight, headDark] = tones(v.headMetal!);
  return `linear-gradient(135deg,${headLight} 0%,${headDark} 49.1%,#fff 49.1% 50.9%,${dark} 50.9%,${light} 100%)`;
};

/**
 * Only https URLs, or URLs on the storefront API's own origin (which serves rendered photos and
 * may be plain http during development), are ever placed in src/href: catalogue data is not
 * trusted markup.
 */
const trustedOrigins = new Set<string>();
const safeUrl = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (u.protocol === 'http:' && trustedOrigins.has(u.origin)) ? url : null;
  } catch {
    return null;
  }
};

/** The cut to draw in a setting's illustration before a diamond is chosen. */
const previewShape = (s: Setting) => (s.compatibleShapes.includes('ROUND') ? 'ROUND' : (s.compatibleShapes[0] ?? 'ROUND'));

/** The photo angles the engine draws, in gallery order. */
const LIVE_VIEWS = [
  ['face', 'Lying down'],
  ['threequarter', 'Angled'],
  ['front', 'Front'],
  ['side', 'Side'],
] as const;

/** Metal tiles in a fixed order: 14K white, yellow, rose, then 18K, then platinum and others. */
const metalRank = (metal: string) => {
  const i = (METALS as readonly string[]).indexOf(metal);
  return i < 0 ? METALS.length : i;
};
const variantRank = (v: Pick<SettingVariant, 'metal' | 'headMetal'>) => metalRank(v.metal) * 100 + (isTwoTone(v) ? metalRank(v.headMetal!) + 1 : 0);

/** One letter for a metal on a two-tone tile: W, Y, R (18W for 18K), PT. */
const toneCode = (metal: string) => {
  const gold = metal.match(/^([A-Z]+)_GOLD_(\d+)K$/);
  if (gold) return `${gold[2] === '14' ? '' : gold[2]}${gold[1]!.charAt(0)}`;
  return metal.startsWith('PLATINUM') ? 'PT' : metal.startsWith('PALLADIUM') ? 'PD' : metal.startsWith('STERLING') ? 'AG' : metal.slice(0, 2);
};

/** A short code for a metal tile: WHITE_GOLD_14K → 14KW, PLATINUM_950 → PLT. */
const metalCode = (metal: string) => {
  const karat = metal.match(/^([A-Z]+)_GOLD_(\d+K)$/);
  if (karat) return `${karat[2]}${karat[1]!.charAt(0)}`;
  return metal.startsWith('PLATINUM') ? 'PLT' : metal.startsWith('PALLADIUM') ? 'PD' : metal.startsWith('STERLING') ? 'AG' : metal.slice(0, 3);
};

type Step = 1 | 2 | 3;
type CartState =
  | { phase: 'idle' }
  | { phase: 'working'; message: string }
  | { phase: 'added'; cartUrl: string; title: string }
  | { phase: 'error'; message: string };

// ─── Component ───────────────────────────────────────────────────────────────

@customElement('jewelry-configurator')
export class JewelryConfigurator extends LitElement {
  @property({ attribute: 'api-base' }) apiBase = '';
  @property({ attribute: 'api-key' }) apiKey = '';
  @property() platform: 'auto' | 'shopify' | 'woocommerce' | 'site' = 'auto';
  @property({ attribute: 'cart-url' }) cartUrl = '/cart';
  @property() locale = '';
  @property({ type: Boolean, attribute: 'go-to-cart' }) goToCart = false;

  @state() private step: Step = 1;

  // Step 1
  @state() private settings: Setting[] = [];
  @state() private settingsLoading = false;
  @state() private settingsError = '';
  @state() private metalFilter = '';
  @state() private styleFilter = '';
  @state() private setting: Setting | null = null;
  @state() private variant: SettingVariant | null = null;
  /** The centre stone shape the settings are shown with ('' until one is chosen), as DiamondShape. */
  @state() private previewShape = '';
  /** The centre stone size (carats) the setting's page shows, 0 for its own (1 ct when it can). */
  @state() private previewCarat = 0;
  /** Set when the shopper picks a size: the diamond search then starts round it. */
  private caratChosen = false;
  @state() private settingsHasMore = false;
  @state() private settingsTotal = 0;
  private settingsPage = 1;
  /** Setting cards on or near the screen: only their photos are drawn, so a long list stays quick. */
  private readonly nearCards = new Set<string>();
  private cardObserver: IntersectionObserver | null = null;
  private readonly observedCards = new WeakSet<Element>();
  /** The setting whose page is open (photos, shapes, metals, price), or null for the list. */
  @state() private detail: Setting | null = null;
  @state() private detailView = 'face';

  // Step 2
  @state() private diamonds: Diamond[] = [];
  @state() private diamondsTotal = 0;
  @state() private diamondsCapped = false;
  @state() private diamondsHasMore = false;
  @state() private diamondsLoading = false;
  @state() private diamondsError = '';
  @state() private shapes: string[] = [];
  @state() private origin: '' | 'NATURAL' | 'LAB_GROWN' = '';
  @state() private carat: [number, number] = [0.3, 5];
  @state() private color: [number, number] = [0, COLORS.length - 1];
  @state() private price: [number, number] = [0, PRICE_STOPS.length];
  @state() private sort: string = 'price_asc';
  @state() private diamond: Diamond | null = null;
  /** The diamond whose own page is open in step 2: its video, photo and grading report. */
  @state() private stone: Diamond | null = null;
  @state() private stoneView = 'video';
  /** The width of the diamond page's photo frame, which another site's video player is scaled to. */
  @state() private stoneFrame = 0;
  private frameObserver: ResizeObserver | null = null;
  private observedFrame: Element | null = null;
  /** Links taken for video files by their address alone (no file ending) that would not play: shown as a player instead. */
  private readonly unplayable = new Set<string>();
  /** Filters start collapsed when the widget is narrow, so results are visible first. */
  @state() private filtersOpen = true;

  // Step 3
  @state() private ringSize = 6;
  @state() private engraving = '';
  @state() private show360 = false;
  /** Rendered photos for the chosen setting, and which view of them is showing. */
  @state() private renderManifest: RenderManifest | null = null;
  @state() private renderView = 'face';
  @state() private cart: CartState = { phase: 'idle' };
  /** The chosen diamond sold while the shopper was deciding. */
  @state() private diamondGone = false;

  private api: ConfiguratorApi | null = null;
  /** Draws the photos of settings that have a live design (Setting.live). */
  private studio: Studio | null = null;
  /** The live photos this render shows, most important first; the studio draws them in order. */
  private wanted: StudioShot[] = [];
  private readonly onStudioImage = () => this.requestUpdate();
  private settingsAbort: AbortController | null = null;
  private diamondsAbort: AbortController | null = null;
  private diamondsTimer: ReturnType<typeof setTimeout> | undefined;
  private diamondsPage = 1;

  /**
   * An absolute api-base is another origin and needs the store's key. A path
   * such as "/apps/ring-builder" is the store's own proxy, which signs requests.
   */
  private get configured(): boolean {
    if (!this.apiBase) return false;
    return this.apiBase.startsWith('/') && !this.apiBase.startsWith('//') ? true : !!this.apiKey;
  }

  // ─── Lifecycle ─────────────────────────────────────────────────────────────

  protected willUpdate(changed: PropertyValues<this>): void {
    if (changed.has('apiBase') || changed.has('apiKey')) {
      try {
        // A proxy path such as "/apps/ring-builder" is the page's own origin.
        trustedOrigins.add(new URL(this.apiBase, location.href).origin);
      } catch {
        // not a URL: the widget shows that it is not configured
      }
      this.api = this.configured ? new ConfiguratorApi(this.apiBase, this.apiKey) : null;
      if (this.api) void this.loadSettings();
    }
  }

  protected firstUpdated(): void {
    this.filtersOpen = this.getBoundingClientRect().width > 760;
  }

  protected updated(): void {
    this.studio?.want(this.wanted);
    this.observeCards();
    this.observeStoneFrame();
  }

  /** Keeps stoneFrame up to date while a diamond's page is open. */
  private observeStoneFrame(): void {
    const hero = this.stone ? this.renderRoot.querySelector('.stone-page .hero') : null;
    if (hero === this.observedFrame || typeof ResizeObserver === 'undefined') return;
    this.frameObserver?.disconnect();
    this.observedFrame = hero;
    if (!hero) return;
    this.frameObserver ??= new ResizeObserver((entries) => {
      const width = Math.round(entries[0]?.contentRect.width ?? 0);
      if (width > 0 && width !== this.stoneFrame) this.stoneFrame = width;
    });
    this.frameObserver.observe(hero);
  }

  /** Watches the setting cards that are new since the last render (see nearCards). */
  private observeCards(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    this.cardObserver ??= new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.id;
          if (!id) continue;
          if (e.isIntersecting && !this.nearCards.has(id)) (this.nearCards.add(id), (changed = true));
          else if (!e.isIntersecting && this.nearCards.delete(id)) changed = true;
        }
        if (changed) this.requestUpdate();
      },
      { rootMargin: '300px 0px' },
    );
    for (const card of this.renderRoot.querySelectorAll('.card[data-id]')) {
      if (this.observedCards.has(card)) continue;
      this.observedCards.add(card);
      this.cardObserver.observe(card);
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.studio?.removeEventListener('image', this.onStudioImage);
    this.studio?.removeEventListener('ready', this.onStudioImage);
    this.cardObserver?.disconnect();
    this.cardObserver = null;
    this.frameObserver?.disconnect();
    this.frameObserver = null;
    this.observedFrame = null;
    this.settingsAbort?.abort();
    this.diamondsAbort?.abort();
    clearTimeout(this.diamondsTimer);
  }

  // ─── Data ──────────────────────────────────────────────────────────────────

  /** The first lot of settings for the filters, or (more) the next lot after those shown. */
  private async loadSettings(more = false): Promise<void> {
    if (!this.api) return;
    this.settingsAbort?.abort();
    const abort = (this.settingsAbort = new AbortController());
    this.settingsLoading = true;
    this.settingsError = '';
    try {
      const pageNo = more ? this.settingsPage + 1 : 1;
      const page = await this.api.settings({ metal: this.metalFilter, style: this.styleFilter, limit: SETTINGS_PAGE, page: pageNo }, abort.signal);
      this.settingsPage = pageNo;
      this.settingsHasMore = page.hasMore;
      this.settingsTotal = page.total;
      if (more) {
        const known = new Set(this.settings.map((s) => s.id));
        this.settings = [...this.settings, ...page.data.filter((s) => !known.has(s.id))];
        this.connectStudio(page.data);
        return;
      }
      this.settings = page.data;
      this.connectStudio(page.data);
      // Keep the current choice only if it survived the new filter.
      const kept = this.setting && page.data.find((s) => s.id === this.setting!.id);
      if (kept) this.pickSetting(kept, this.variant ? metalKey(this.variant) : undefined);
      else {
        this.setting = null;
        this.variant = null;
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      this.settingsError = this.describe(err);
    } finally {
      if (this.settingsAbort === abort) this.settingsLoading = false;
    }
  }

  /** Starts the photo studio when a setting can be drawn live (its viewer is on the API). */
  private connectStudio(settings: Setting[]): void {
    if (this.studio) return;
    const viewerUrl = settings.map((s) => s.live && safeUrl(s.live.viewerUrl)).find(Boolean);
    if (!viewerUrl) return;
    this.studio = studioFor(viewerUrl);
    this.studio.addEventListener('image', this.onStudioImage);
    this.studio.addEventListener('ready', this.onStudioImage);
  }

  /** Whether the setting's photos, 360° and 3D are drawn live. */
  private isLive(s: Setting): boolean {
    return !!(s.live && this.studio && this.studio.state !== 'failed' && safeUrl(s.live.viewerUrl) === s.live.viewerUrl);
  }

  /** What the engine draws for a setting: in a variant's metals, with a centre stone shape (and size). */
  private liveSpec(s: Setting, v: Pick<SettingVariant, 'metal' | 'headMetal'>, shape: string | null, carat?: number): StudioSpec {
    const metal = liveMetal(v.metal);
    const head = isTwoTone(v) ? liveMetal(v.headMetal!) : metal;
    return { design: s.live!.design, metal, ...(head !== metal ? { headMetal: head } : {}), shape: liveShape(shape), carat: carat ?? null };
  }

  /** A live photo if it is drawn (null while it is not); asks the studio for it. */
  private livePhoto(spec: StudioSpec, view: string, samples = 10): string | null {
    const shot = { spec, view, samples };
    this.wanted.push(shot);
    return this.studio?.get(shot) ?? null;
  }

  /** Opens a setting's page: its photos, shapes, metals and price. */
  private openDetail(s: Setting): void {
    // In the metal its card showed.
    const shown = this.shownVariant(s);
    this.pickSetting(s, shown ? metalKey(shown) : undefined);
    this.detail = s;
    this.detailView = 'face';
    void this.updateComplete.then(() => {
      if (this.getBoundingClientRect().top < 0) this.scrollIntoView({ behavior: 'smooth', block: 'start' });
      this.renderRoot.querySelector<HTMLElement>('h2')?.focus();
    });
  }

  /** preferMetal: a variant's metalKey (the same metals, else the same band in one metal). */
  private pickSetting(setting: Setting, preferMetal?: string): void {
    const changed = this.setting?.id !== setting.id;
    this.setting = setting;
    this.variant =
      setting.variants.find((v) => metalKey(v) === preferMetal) ??
      setting.variants.find((v) => !isTwoTone(v) && v.metal === preferMetal?.split('/')[0]) ??
      setting.variants.find((v) => !isTwoTone(v)) ??
      setting.variants[0] ??
      null;
    if (!changed) return;

    // A new setting changes which stones fit: reset the stone and its filters.
    this.diamond = null;
    this.stone = null;
    this.shapes = [];
    const lo = Math.max(0.1, setting.centerCarat.min);
    const hi = Math.max(lo, setting.centerCarat.max);
    this.carat = [lo, hi];
    const min = setting.ringSize.min ?? 3;
    const max = setting.ringSize.max ?? 13;
    this.ringSize = Math.min(Math.max(6, min), max);
  }

  private pickDiamond(d: Diamond): void {
    this.diamond = d;
    this.diamondGone = false;
    // The setting is shown with this stone from now on.
    if (liveShape(d.shape)) this.previewShape = d.shape;
    this.previewCarat = d.carat;
  }

  /** Opens a diamond's own page: its video, photo and grading report, and the ring drawn with it. */
  private openStone(d: Diamond): void {
    this.stone = d;
    this.stoneView = safeUrl(d.videoUrl) ? 'video' : safeUrl(d.imageUrl) ? 'photo' : 'report';
    void this.updateComplete.then(() => {
      if (this.getBoundingClientRect().top < 0) this.scrollIntoView({ behavior: 'smooth', block: 'start' });
      this.renderRoot.querySelector<HTMLElement>('h2')?.focus();
    });
  }

  /** Back from a diamond's page to the list, with the focus on that diamond. */
  private closeStone(): void {
    const id = this.stone?.id ?? '';
    this.stone = null;
    void this.updateComplete.then(() => {
      const row = [...this.renderRoot.querySelectorAll<HTMLElement>('.stone')].find((el) => el.dataset.id === id);
      row?.querySelector<HTMLElement>('.stone-main')?.focus();
    });
  }

  /** Takes the diamond on show and moves on to the review. */
  private chooseStone(d: Diamond): void {
    this.pickDiamond(d);
    this.go(3);
  }

  /** The centre stone size a setting's page shows: the chosen one if the setting takes it, else 1 ct (or the nearest). */
  private shownCarat(s: Setting): number {
    const { min, max } = s.centerCarat;
    if (this.previewCarat >= min && this.previewCarat <= max) return this.previewCarat;
    return Math.min(Math.max(1, min), max);
  }

  /** Debounced: sliders fire continuously while dragged. */
  private queueDiamondSearch(): void {
    clearTimeout(this.diamondsTimer);
    this.diamondsLoading = true;
    this.diamondsTimer = setTimeout(() => void this.loadDiamonds(false), 250);
  }

  private async loadDiamonds(append: boolean): Promise<void> {
    if (!this.api || !this.setting) return;
    this.diamondsAbort?.abort();
    const abort = (this.diamondsAbort = new AbortController());
    this.diamondsLoading = true;
    this.diamondsError = '';
    this.diamondsPage = append ? this.diamondsPage + 1 : 1;

    const [colorLo, colorHi] = this.color;
    const allColors = colorLo === 0 && colorHi === COLORS.length - 1;
    const [priceLo, priceHi] = this.price;
    try {
      const page = await this.api.diamonds(
        {
          // Never ask for a shape the chosen setting cannot hold.
          shape: this.shapes.length ? this.shapes : this.setting.compatibleShapes,
          origin: this.origin,
          caratMin: this.carat[0],
          caratMax: this.carat[1],
          color: allColors ? undefined : COLORS.slice(colorLo, colorHi + 1),
          priceMin: priceLo > 0 ? PRICE_STOPS[priceLo] : undefined,
          priceMax: priceHi < PRICE_STOPS.length ? PRICE_STOPS[priceHi] : undefined,
          sort: this.sort,
          page: this.diamondsPage,
          limit: 24,
        },
        abort.signal,
      );
      this.diamonds = append ? [...this.diamonds, ...page.data] : page.data;
      this.diamondsTotal = page.total;
      this.diamondsCapped = page.totalCapped ?? false;
      this.diamondsHasMore = page.hasMore;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      this.diamondsError = this.describe(err);
    } finally {
      if (this.diamondsAbort === abort) this.diamondsLoading = false;
    }
  }

  private describe(err: unknown): string {
    const message = err instanceof Error ? err.message : 'Something went wrong.';
    const code = err instanceof ApiError ? err.code : 'error';
    this.dispatchEvent(new CustomEvent('jc-error', { detail: { code, message }, bubbles: true, composed: true }));
    return message;
  }

  // ─── Navigation ────────────────────────────────────────────────────────────

  private canEnter(step: Step): boolean {
    if (step === 1) return true;
    if (step === 2) return !!this.variant;
    return !!this.variant && !!this.diamond;
  }

  private go(step: Step): void {
    if (!this.canEnter(step)) return;
    // The shape chosen with the setting is where the diamond search starts.
    const shape = this.previewShape;
    if (step === 2 && this.step === 1 && shape && this.setting?.compatibleShapes.includes(shape) && this.shapes.join() !== shape) {
      this.shapes = [shape];
      this.diamonds = [];
    }
    // So is the size chosen on the setting's page: stones within about 15% of it.
    if (step === 2 && this.step === 1 && this.caratChosen && this.setting) {
      this.caratChosen = false;
      const c = this.shownCarat(this.setting);
      const lo = Math.max(0.1, this.setting.centerCarat.min);
      const hi = Math.max(lo, this.setting.centerCarat.max);
      // On the slider's stops: the nearest at or below 85% of it, and at or above 115%.
      const stops = caratStops(lo, hi);
      const range: [number, number] = [
        stops.filter((x) => x <= c * 0.85 + 1e-9).at(-1) ?? lo,
        stops.find((x) => x >= c * 1.15 - 1e-9) ?? hi,
      ];
      if (range.join() !== this.carat.join()) {
        this.carat = range;
        this.diamonds = [];
      }
    }
    this.step = step;
    this.stone = null;
    this.cart = { phase: 'idle' };
    this.show360 = false;
    this.renderView = 'face';
    const renders = this.setting?.renders;
    if (step === 3 && renders && safeUrl(renders.baseUrl)) {
      void loadRenderManifest(renders).then((m) => {
        if (this.setting?.renders === renders) this.renderManifest = m;
      });
    }
    if (step === 2 && this.diamonds.length === 0) void this.loadDiamonds(false);
    // Bring the top of the widget into view; it may sit far down a long page.
    void this.updateComplete.then(() => {
      const top = this.getBoundingClientRect().top;
      if (top < 0) this.scrollIntoView({ behavior: 'smooth', block: 'start' });
      this.renderRoot.querySelector<HTMLElement>('h2')?.focus();
    });
  }

  // ─── Cart ──────────────────────────────────────────────────────────────────

  private resolvePlatform(): StorefrontPlatform {
    if (this.platform === 'shopify') return 'SHOPIFY';
    if (this.platform === 'woocommerce') return 'WOOCOMMERCE';
    return detectPlatform();
  }

  private async addToCart(): Promise<void> {
    if (!this.api || !this.variant || !this.diamond || this.cart.phase === 'working') return;
    const api = this.api;
    this.cart = { phase: 'working', message: 'Confirming price and availability…' };

    try {
      // The server re-checks the stone, the fit and the price; its answer is the quote.
      const bundle = await api.bundle({
        settingVariantId: this.variant.id,
        diamondId: this.diamond.id,
        inventory: this.diamond.inventory,
        ringSize: this.ringSize,
        engraving: this.engraving.trim() || undefined,
      });

      if (this.platform === 'site') {
        // The page's own bag: it keeps the signed quote; the site's checkout prices it again.
        const spec = this.setting && this.isLive(this.setting) ? this.reviewSpec() : null;
        const photo = spec ? this.studio?.get({ spec, view: 'face', samples: 10 }) : null;
        const detail = {
          token: bundle.token,
          bundleId: bundle.bundleId,
          title: bundle.lineItem.title,
          price: bundle.lineItem.price,
          // A small copy of the live photo: the bag keeps it in the browser.
          imageUrl: (photo ? await thumbnail(photo) : null) ?? bundle.lineItem.imageUrl,
          properties: bundle.lineItem.properties,
        };
        this.dispatchEvent(new CustomEvent('jc-site-cart', { detail, bubbles: true, composed: true }));
        this.dispatchEvent(
          new CustomEvent('jc-added-to-cart', {
            detail: { bundleId: bundle.bundleId, title: bundle.lineItem.title, price: bundle.lineItem.price, platform: 'SITE', cartUrl: this.cartUrl },
            bubbles: true,
            composed: true,
          }),
        );
        if (this.goToCart) window.location.assign(this.cartUrl);
        else this.cart = { phase: 'added', cartUrl: this.cartUrl, title: bundle.lineItem.title };
        return;
      }

      const platform = this.resolvePlatform();
      if (platform !== 'UNKNOWN') {
        this.cart = { phase: 'working', message: 'Adding to your cart…' };
        try {
          const item = await api.cartItem(bundle.token);
          if (item.platform === platform) {
            const result =
              platform === 'SHOPIFY'
                ? await addToShopifyCart({ variantId: item.purchasableId, properties: item.properties })
                : await addToWooCommerceCart({ productId: item.purchasableId });
            this.dispatchEvent(
              new CustomEvent('jc-added-to-cart', {
                detail: { bundleId: bundle.bundleId, title: bundle.lineItem.title, price: bundle.lineItem.price, platform, cartUrl: result.cartUrl },
                bubbles: true,
                composed: true,
              }),
            );
            if (this.goToCart) window.location.assign(result.cartUrl);
            else this.cart = { phase: 'added', cartUrl: result.cartUrl, title: bundle.lineItem.title };
            return;
          }
        } catch (err) {
          // A stone that sold in the meantime is a real stop; anything else
          // about the native cart falls back to a hosted checkout below.
          if (err instanceof ApiError && !['native_cart_unsupported', 'platform_error'].includes(err.code)) throw err;
          console.warn('[jewelry-configurator] native cart unavailable, using checkout:', err);
        }
      }

      this.cart = { phase: 'working', message: 'Taking you to secure checkout…' };
      const checkout = await api.checkout(bundle.token);
      this.dispatchEvent(new CustomEvent('jc-checkout', { detail: checkout, bubbles: true, composed: true }));
      window.location.assign(checkout.checkoutUrl);
    } catch (err) {
      const message = this.describe(err);
      this.cart = { phase: 'error', message };
      if (err instanceof ApiError && err.code === 'diamond_unavailable') {
        // Take the sold stone out of the list so the shopper is not sent back to it.
        this.diamonds = this.diamonds.filter((d) => d.id !== this.diamond?.id);
        this.diamondGone = true;
      }
    }
  }

  /** The ring under review as the engine draws it: the chosen metal, with the chosen diamond. */
  private reviewSpec(): StudioSpec | null {
    if (!this.setting?.live || !this.variant || !this.diamond) return null;
    return this.liveSpec(this.setting, this.variant, this.diamond.shape, this.diamond.carat);
  }

  private replaceDiamond(): void {
    this.diamond = null;
    this.diamondGone = false;
    this.go(2);
  }

  private startOver(): void {
    this.diamond = null;
    this.detail = null;
    this.engraving = '';
    this.cart = { phase: 'idle' };
    this.diamonds = [];
    this.go(1);
  }

  // ─── Formatting ────────────────────────────────────────────────────────────

  private money(m: Money | { amount: number; currency: string }): string {
    const amount = Number(m.amount);
    try {
      return new Intl.NumberFormat(this.locale || document.documentElement.lang || undefined, {
        style: 'currency',
        currency: m.currency,
        maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      }).format(amount);
    } catch {
      return `${m.currency} ${amount.toFixed(2)}`;
    }
  }

  private get total(): Money | null {
    if (!this.variant || !this.diamond) return null;
    if (this.variant.price.currency !== this.diamond.price.currency) return null;
    return {
      amount: (Number(this.variant.price.amount) + Number(this.diamond.price.amount)).toFixed(2),
      currency: this.variant.price.currency,
    };
  }

  private diamondTitle(d: Diamond): string {
    return `${d.carat.toFixed(2)} ct ${titleCase(d.shape)}${d.origin === 'LAB_GROWN' ? ' · Lab-Grown' : ''}`;
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  protected render(): TemplateResult {
    this.wanted = [];
    if (!this.configured) {
      return html`<div class="root notice error" role="alert">
        The ring builder is not configured: set <code>api-base</code>, and <code>api-key</code> unless the API is reached through
        the store's own proxy path.
      </div>`;
    }
    return html`
      <div class="root jc">
        ${illustrationDefs()} ${this.renderStepper()}
        <div class="body">
          ${this.step === 1 ? this.renderSettings() : this.step === 2 ? this.renderDiamonds() : this.renderSummary()}
        </div>
        ${this.renderFooter()}
      </div>
    `;
  }

  private renderStepper(): TemplateResult {
    const steps: [Step, string, string][] = [
      [1, 'Setting', this.setting?.name ?? 'Choose a setting'],
      [2, 'Diamond', this.diamond ? this.diamondTitle(this.diamond) : 'Choose a diamond'],
      [3, 'Review', this.total ? this.money(this.total) : 'Your ring'],
    ];
    return html`
      <nav aria-label="Ring builder steps">
        <ol class="steps">
          ${steps.map(
            ([n, label, detail]) => html`
              <li>
                <button
                  type="button"
                  class=${this.step === n ? 'current' : n < this.step ? 'done' : ''}
                  aria-current=${this.step === n ? 'step' : nothing}
                  ?disabled=${!this.canEnter(n)}
                  @click=${() => this.go(n)}
                >
                  <span class="num" aria-hidden="true">${n < this.step ? '✓' : n}</span>
                  <span class="txt"><b>${label}</b><small>${detail}</small></span>
                </button>
              </li>
            `,
          )}
        </ol>
      </nav>
    `;
  }

  // ── Step 1 ──

  private renderSettings(): TemplateResult {
    if (this.detail) return this.renderSettingPage(this.detail);
    // With a shape chosen, only the settings that hold it.
    const shown = this.previewShape ? this.settings.filter((s) => s.compatibleShapes.includes(this.previewShape)) : this.settings;
    const offered = [...new Set(this.settings.flatMap((s) => s.compatibleShapes))].sort(
      (a, b) => (LIVE_SHAPES.indexOf(a) + 1 || 99) - (LIVE_SHAPES.indexOf(b) + 1 || 99),
    );
    return html`
      <header class="step-head">
        <span class="eyebrow">Step 1 of 3</span>
        <h2 tabindex="-1">Choose your setting</h2>
        <p class="lede">Every setting is made to order in the metal you choose. Pick a stone shape to see each ring with it.</p>
      </header>
      <div class="filters-row">
        <label class="field">
          <span>Metal</span>
          <select
            @change=${(e: Event) => {
              this.metalFilter = (e.target as HTMLSelectElement).value;
              void this.loadSettings();
            }}
          >
            <option value="" ?selected=${!this.metalFilter}>All metals</option>
            ${METALS.map((m) => html`<option value=${m} ?selected=${this.metalFilter === m}>${metalLabel(m)}</option>`)}
          </select>
        </label>
        <div class="chips" role="group" aria-label="Style">
          ${['', ...STYLES].map(
            (s) => html`
              <button
                type="button"
                class="chip"
                aria-pressed=${this.styleFilter === s}
                @click=${() => {
                  this.styleFilter = s;
                  void this.loadSettings();
                }}
              >
                ${s ? titleCase(s) : 'All styles'}
              </button>
            `,
          )}
        </div>
      </div>
      ${offered.length > 1
        ? html`<div class="shape-bar" role="group" aria-label="Centre stone shape">
            <span class="pick-label">Centre stone</span>
            <div class="chips">
              ${offered.map(
                (shape) => html`
                  <button
                    type="button"
                    class="chip shape"
                    aria-pressed=${this.previewShape === shape}
                    @click=${() => (this.previewShape = this.previewShape === shape ? '' : shape)}
                  >
                    ${stoneIcon(shape)}<span>${titleCase(shape)}</span>
                  </button>
                `,
              )}
            </div>
          </div>`
        : nothing}

      ${this.settingsError
        ? html`<div class="notice error" role="alert">
            ${this.settingsError} <button type="button" class="link" @click=${() => this.loadSettings()}>Try again</button>
          </div>`
        : nothing}

      <div class="grid" aria-busy=${this.settingsLoading}>
        ${this.settingsLoading && this.settings.length === 0
          ? Array.from({ length: 6 }, () => html`<div class="card skeleton" aria-hidden="true"></div>`)
          : repeat(shown, (s) => s.id, (s, i) => this.renderSettingCard(s, i))}
      </div>
      ${!this.settingsLoading && !this.settingsError && shown.length === 0
        ? html`<p class="empty">No settings match these filters.</p>`
        : nothing}
      ${this.settingsHasMore
        ? html`<div class="more-settings">
            <small class="muted">Showing ${this.settings.length} of ${this.settingsTotal} settings</small>
            <button type="button" class="btn ghost more" ?disabled=${this.settingsLoading} @click=${() => this.loadSettings(true)}>
              ${this.settingsLoading ? 'Loading…' : 'Show more settings'}
            </button>
          </div>`
        : nothing}
    `;
  }

  /** The metal a setting is shown in: the chosen one, the one being browsed, else white. */
  private shownVariant(s: Setting): SettingVariant | undefined {
    if (this.setting?.id === s.id && this.variant) return this.variant;
    // All in one metal unless the shopper chose a two-tone.
    const single = s.variants.filter((v) => !isTwoTone(v));
    return single.find((v) => v.metal === this.metalFilter) ?? single.find((v) => v.metal.startsWith('WHITE')) ?? single[0] ?? s.variants[0];
  }

  /** The shape a setting is shown with: the chosen shape when it holds it, else its own. */
  private shownShape(s: Setting): string {
    return this.previewShape && s.compatibleShapes.includes(this.previewShape) ? this.previewShape : previewShape(s);
  }

  private renderSettingCard(s: Setting, index: number): TemplateResult {
    const selected = this.setting?.id === s.id;
    const shown = this.shownVariant(s);
    const shape = this.shownShape(s);
    const metal = shown?.metal ?? 'WHITE_GOLD_14K';
    const spec = this.isLive(s) ? this.liveSpec(s, shown ?? { metal, headMetal: null }, shape) : null;
    // Drawn when on or near the screen (the first few before the cards are measured); kept once drawn.
    const near = this.nearCards.size ? this.nearCards.has(s.id) : index < 10;
    const live = spec ? (near ? this.livePhoto(spec, 'face', 8) : (this.studio?.get({ spec, view: 'face', samples: 8 }) ?? null)) : null;
    const image = this.isLive(s) ? live : (safeUrl(shown?.imageUrls[0]) ?? safeUrl(s.thumbnailUrl));
    return html`
      <article class="card ${selected ? 'selected' : ''}" data-id=${s.id}>
        <button type="button" class="card-main" aria-label="${s.name}, ${titleCase(s.style)}, from ${this.money(s.priceFrom)}" @click=${() => this.openDetail(s)}>
          <span class="thumb">
            ${image
              ? html`<img class=${live ? 'live' : ''} src=${image} alt="" loading="lazy" />`
              : ringIllustration({ style: s.style, metal, shape, carat: 1 })}
          </span>
          <span class="card-name">${s.name}</span>
          <span class="card-meta">${titleCase(s.style)}</span>
          <span class="card-price">${selected && this.variant ? this.money(this.variant.price) : html`From ${this.money(s.priceFrom)}`}</span>
        </button>
      </article>
    `;
  }

  /** A setting's own page: photos from every angle, 360° and 3D; its shapes and metals; its price. */
  private renderSettingPage(s: Setting): TemplateResult {
    const v = this.setting?.id === s.id && this.variant ? this.variant : (this.shownVariant(s) ?? null);
    const shape = this.shownShape(s);
    const shapes = this.isLive(s) ? s.compatibleShapes.filter((x) => liveShape(x)) : s.compatibleShapes;
    const metal = v?.metal ?? 'WHITE_GOLD_14K';
    const metals = v ?? { metal, headMetal: null };
    const carat = this.shownCarat(s);
    const carats = CARAT_CHOICES.filter((c) => c >= s.centerCarat.min && c <= s.centerCarat.max);
    const describe = `${s.name} in ${variantLabel(metals)} with a ${carat} ct ${titleCase(shape).toLowerCase()} centre stone`;
    const ill = ringIllustration({ style: s.style, metal, shape, carat: 1, label: `Illustration of the ${describe}` });
    const sizes = s.ringSize.min !== null && s.ringSize.max !== null ? `${s.ringSize.min}–${s.ringSize.max}` : null;
    const gallery = this.isLive(s)
      ? this.renderLiveGallery({
          live: s.live!,
          spec: this.liveSpec(s, metals, shape, fromCad(s) ? undefined : carat),
          name: s.name,
          describe,
          view: this.detailView,
          setView: (view) => (this.detailView = view),
          caption: fromCad(s)
            ? `Shown with a ${titleCase(shape).toLowerCase()} diamond in the size the ring was designed for. Your ring is made to order.`
            : `Shown with a ${carat} ct ${titleCase(shape).toLowerCase()} diamond. Your ring is made to order.`,
          illustration: ill,
        })
      : html`<div class="gallery">
          <div class="hero">${safeUrl(v?.imageUrls[0]) ? html`<img src=${safeUrl(v!.imageUrls[0])!} alt=${describe} />` : ill}</div>
        </div>`;

    return html`
      <button type="button" class="link back" @click=${() => (this.detail = null)}>← All settings</button>
      <div class="product">
        ${gallery}
        <div class="product-info">
          <header>
            <span class="eyebrow">${titleCase(s.style)} setting</span>
            <h2 tabindex="-1">${s.name}</h2>
            <p class="product-sub">${variantLabel(metals)}</p>
            ${s.description ? html`<p class="lede">${s.description}</p>` : nothing}
          </header>

          ${shapes.length
            ? html`<div class="pick">
                <span class="pick-label">Shape: <b>${titleCase(shape)}</b></span>
                <div class="shape-grid" role="group" aria-label="Centre stone shape">
                  ${shapes.map(
                    (x) => html`
                      <button type="button" class="shape-opt" aria-pressed=${x === shape} @click=${() => (this.previewShape = x)}>
                        <span class="ico">${stoneIcon(x)}</span><span>${titleCase(x)}</span>
                      </button>
                    `,
                  )}
                </div>
              </div>`
            : nothing}

          ${carats.length > 1 && this.isLive(s) && !fromCad(s)
            ? html`<div class="pick">
                <span class="pick-label">Centre stone size: <b>${carat} ct</b></span>
                <div class="shape-grid sizes" role="group" aria-label="Centre stone size">
                  ${carats.map(
                    (c) => html`
                      <button
                        type="button"
                        class="shape-opt"
                        aria-pressed=${c === carat}
                        @click=${() => {
                          this.previewCarat = c;
                          this.caratChosen = true;
                        }}
                      >
                        <span class="ico"><span class="size" style="--s:${Math.cbrt(c / carats.at(-1)!).toFixed(3)}">${stoneIcon(shape)}</span></span>
                        <span>${c} ct</span>
                      </button>
                    `,
                  )}
                </div>
              </div>`
            : nothing}

          ${this.renderMetalPick(s, v)}

          <div class="product-price">
            <span class="pick-label">Setting price</span>
            <b>${v ? this.money(v.price) : '—'}</b>
            <small class="muted">The centre diamond is chosen next.</small>
          </div>
          <button type="button" class="btn primary wide" ?disabled=${!v} @click=${() => this.go(2)}>
            Choose ${/^[aeiou]/i.test(shape) ? 'an' : 'a'} ${titleCase(shape).toLowerCase()} diamond
          </button>

          <dl class="specs">
            <div><dt>Centre stone</dt><dd>${s.centerCarat.min.toFixed(2)}–${s.centerCarat.max.toFixed(2)} ct</dd></div>
            ${s.sideStones.length
              ? html`<div>
                  <dt>Side diamonds</dt>
                  <dd>${s.sideStones.reduce((n, x) => n + x.quantity, 0)}, ${s.sideStones.reduce((n, x) => n + x.totalCarat, 0).toFixed(2)} ct total</dd>
                </div>`
              : nothing}
            ${s.bandWidthMm ? html`<div><dt>Band width</dt><dd>${s.bandWidthMm.toFixed(1)} mm</dd></div>` : nothing}
            ${sizes ? html`<div><dt>Ring sizes</dt><dd>${sizes}</dd></div>` : nothing}
            <div><dt>Engraving</dt><dd>Up to 40 characters</dd></div>
            ${s.leadTimeDays ? html`<div><dt>Made to order</dt><dd>About ${s.leadTimeDays} days</dd></div>` : nothing}
          </dl>
        </div>
      </div>
    `;
  }

  /** The setting's metals: one metal, then two-tone (the head in another metal), each as a tile. */
  private renderMetalPick(s: Setting, v: SettingVariant | null): TemplateResult {
    const sorted = [...s.variants].sort((a, b) => variantRank(a) - variantRank(b));
    const tile = (x: SettingVariant) => html`
      <button
        type="button"
        class="metal-opt ${isTwoTone(x) ? 'two' : ''}"
        style="background:${swatch(x)}"
        title=${variantLabel(x)}
        aria-label="${variantLabel(x)}, ${this.money(x.price)}"
        aria-pressed=${x.id === v?.id}
        @click=${() => this.pickSetting(s, metalKey(x))}
      >
        ${isTwoTone(x)
          ? html`<span class="h" aria-hidden="true">${toneCode(x.headMetal!)}</span><span class="b" aria-hidden="true">${toneCode(x.metal)}</span>`
          : metalCode(x.metal)}
      </button>
    `;
    const one = sorted.filter((x) => !isTwoTone(x));
    const two = sorted.filter(isTwoTone);
    return html`
      <div class="pick">
        <span class="pick-label">Metal: <b>${v ? variantLabel(v) : '—'}</b></span>
        <div class="metal-grid one" role="group" aria-label="Metal">${one.map(tile)}</div>
        ${two.length
          ? html`<span class="pick-label sub">Two-tone: head (upper half) and band</span>
              <div class="metal-grid two" role="group" aria-label="Two-tone metal">${two.map(tile)}</div>`
          : nothing}
      </div>
    `;
  }

  /**
   * Photos from every angle, the 360° and live 3D, all drawn by the engine for these choices. The
   * shown photo is drawn first, then the others; the illustration stands in until each is ready.
   */
  private renderLiveGallery(o: {
    live: NonNullable<Setting['live']>;
    spec: StudioSpec;
    name: string;
    describe: string;
    view: string;
    setView: (view: string) => void;
    caption: string;
    illustration: TemplateResult;
    extras?: TemplateResult | typeof nothing;
  }): TemplateResult {
    const viewerUrl = o.live.viewerUrl;
    const view = o.view === '360' || o.view === '3d' || LIVE_VIEWS.some(([id]) => id === o.view) ? o.view : 'face';
    // The photo on show first, then the lying-down one (also the 360°'s thumbnail), then the rest.
    const order = [view, ...LIVE_VIEWS.map(([id]) => id)].filter((x, i, a) => LIVE_VIEWS.some(([id]) => id === x) && a.indexOf(x) === i);
    const photos = new Map(order.map((id) => [id, this.livePhoto(o.spec, id)]));
    const pending = (label: string) => html`<span class="drawing" role="img" aria-label="Drawing the ${label.toLowerCase()} view">${o.illustration}<i class="spinner" aria-hidden="true"></i></span>`;
    let hero: TemplateResult;
    if (view === '3d') {
      hero = html`<iframe src=${liveViewerUrl(viewerUrl, o.spec, '3d')} title="Live 3D view of the ${o.describe}" allow="fullscreen" referrerpolicy="no-referrer"></iframe>`;
    } else if (view === '360') {
      hero = html`<iframe class="spin" src=${liveViewerUrl(viewerUrl, o.spec, '360')} title="360° view of the ${o.describe}" tabindex="-1" referrerpolicy="no-referrer"></iframe>`;
    } else {
      const label = LIVE_VIEWS.find(([id]) => id === view)![1];
      const url = photos.get(view);
      hero = url ? html`<img class="live" src=${url} alt="${o.describe}, ${label.toLowerCase()} view" decoding="async" />` : pending(label);
    }
    const thumb = (id: string, label: string, content: TemplateResult) => html`
      <button type="button" class="render-thumb" aria-pressed=${view === id} aria-label=${label} @click=${() => o.setView(id)}>${content}</button>
    `;
    const angled = photos.get('face');
    return html`
      <div class="gallery">
        <div class="hero rendered">${hero}</div>
        <div class="render-thumbs" role="group" aria-label="Views">
          ${LIVE_VIEWS.map(([id, label]) => {
            const url = photos.get(id);
            return thumb(id, `${label} view`, url ? html`<img src=${url} alt="" decoding="async" />` : html`<i class="spinner" aria-hidden="true"></i>`);
          })}
          ${thumb('360', '360° view', html`${angled ? html`<img src=${angled} alt="" decoding="async" />` : nothing}<span class="tag">360°</span>`)}
          ${thumb('3d', 'Live 3D', html`<span class="big">3D</span>`)}
        </div>
        <p class="caption">${o.caption}</p>
        ${o.extras ?? nothing}
      </div>
    `;
  }

  // ── Step 2 ──

  private renderDiamonds(): TemplateResult {
    if (this.stone) return this.renderStonePage(this.stone);
    const s = this.setting!;
    const caratLo = Math.max(0.1, s.centerCarat.min);
    const caratHi = Math.max(caratLo, s.centerCarat.max);
    const stops = caratStops(caratLo, caratHi, this.carat);
    const stopAt = (c: number) => Math.max(0, stops.findIndex((x) => Math.abs(x - c) < 1e-9));
    const priceLabel = (i: number) => (i >= PRICE_STOPS.length ? 'No limit' : this.money({ amount: PRICE_STOPS[i]!, currency: this.variant!.price.currency }));
    const count = this.diamondsCapped ? `${this.diamondsTotal.toLocaleString()}+` : this.diamondsTotal.toLocaleString();

    return html`
      <header class="step-head">
        <span class="eyebrow">Step 2 of 3</span>
        <h2 tabindex="-1">Choose your diamond</h2>
        <p class="lede">
          For your <b>${s.name}</b> in ${variantLabel(this.variant!)}.
          <button type="button" class="link" @click=${() => this.go(1)}>Change setting</button>
        </p>
      </header>
      <div class="split">
        <details
          class="filters"
          ?open=${this.filtersOpen}
          @toggle=${(e: Event) => (this.filtersOpen = (e.target as HTMLDetailsElement).open)}
        >
          <summary>Filters</summary>
          <div class="filters-inner">
            <fieldset>
              <legend>Shape</legend>
              <div class="chips">
                ${s.compatibleShapes.map(
                  (shape) => html`
                    <button
                      type="button"
                      class="chip shape"
                      aria-pressed=${this.shapes.includes(shape)}
                      @click=${() => {
                        this.shapes = this.shapes.includes(shape) ? this.shapes.filter((x) => x !== shape) : [...this.shapes, shape];
                        this.queueDiamondSearch();
                      }}
                    >
                      ${stoneIcon(shape)}<span>${titleCase(shape)}</span>
                    </button>
                  `,
                )}
              </div>
            </fieldset>

            <fieldset>
              <legend>Origin</legend>
              <div class="chips">
                ${([['', 'All'], ['NATURAL', 'Natural'], ['LAB_GROWN', 'Lab-Grown']] as const).map(
                  ([value, label]) => html`
                    <button
                      type="button"
                      class="chip"
                      aria-pressed=${this.origin === value}
                      @click=${() => {
                        this.origin = value;
                        this.queueDiamondSearch();
                      }}
                    >
                      ${label}
                    </button>
                  `,
                )}
              </div>
            </fieldset>

            ${this.renderRange({
              label: 'Carat',
              min: 0,
              max: stops.length - 1,
              step: 1,
              value: [stopAt(this.carat[0]), stopAt(this.carat[1])],
              format: (i) => `${stops[i]!.toFixed(2)} ct`,
              onChange: ([lo, hi]) => (this.carat = [stops[lo]!, stops[hi]!]),
            })}
            ${this.renderRange({
              label: 'Colour',
              min: 0,
              max: COLORS.length - 1,
              step: 1,
              value: this.color,
              format: (v) => COLORS[v] ?? '',
              onChange: (v) => (this.color = v),
            })}
            ${this.renderRange({
              label: 'Price',
              min: 0,
              max: PRICE_STOPS.length,
              step: 1,
              value: this.price,
              format: priceLabel,
              onChange: (v) => (this.price = v),
            })}
          </div>
        </details>

        <section class="results" aria-busy=${this.diamondsLoading}>
          <div class="results-head">
            <span aria-live="polite">${this.diamondsLoading && !this.diamonds.length ? 'Searching…' : `${count} diamonds`}</span>
            <label class="field inline">
              <span class="sr">Sort by</span>
              <select
                @change=${(e: Event) => {
                  this.sort = (e.target as HTMLSelectElement).value;
                  void this.loadDiamonds(false);
                }}
              >
                ${SORTS.map(([value, label]) => html`<option value=${value} ?selected=${this.sort === value}>${label}</option>`)}
              </select>
            </label>
          </div>

          ${this.diamondsError
            ? html`<div class="notice error" role="alert">
                ${this.diamondsError}
                <button type="button" class="link" @click=${() => this.loadDiamonds(false)}>Try again</button>
              </div>`
            : nothing}

          <ul class="stones ${this.diamondsLoading ? 'loading' : ''}">
            ${this.diamonds.map((d) => this.renderDiamondRow(d))}
          </ul>
          ${!this.diamondsLoading && !this.diamondsError && this.diamonds.length === 0
            ? html`<p class="empty">No diamonds match these filters. Try widening the carat, colour or price range.</p>`
            : nothing}
          ${this.diamondsHasMore
            ? html`<button type="button" class="btn ghost more" ?disabled=${this.diamondsLoading} @click=${() => this.loadDiamonds(true)}>
                ${this.diamondsLoading ? 'Loading…' : 'Show more diamonds'}
              </button>`
            : nothing}
        </section>
      </div>
    `;
  }

  private renderRange(o: {
    label: string;
    min: number;
    max: number;
    step: number;
    value: [number, number];
    format: (v: number) => string;
    onChange: (v: [number, number]) => void;
  }): TemplateResult {
    const [lo, hi] = o.value;
    const span = o.max - o.min || 1;
    const pct = (v: number) => ((v - o.min) / span) * 100;
    const set = (which: 0 | 1, raw: string) => {
      const v = Number(raw);
      // The two thumbs may meet but never cross.
      o.onChange(which === 0 ? [Math.min(v, hi), hi] : [lo, Math.max(v, lo)]);
      this.queueDiamondSearch();
    };
    return html`
      <fieldset class="range">
        <legend class="sr">${o.label}</legend>
        <div class="range-head" aria-hidden="true">
          <span>${o.label}</span>
          <output>${o.format(lo)} – ${o.format(hi)}</output>
        </div>
        <div class="track" style="--lo:${pct(lo)}%;--hi:${pct(hi)}%">
          <input
            type="range"
            aria-label="Minimum ${o.label.toLowerCase()}"
            aria-valuetext=${o.format(lo)}
            min=${o.min}
            max=${o.max}
            step=${o.step}
            .value=${String(lo)}
            @input=${(e: Event) => set(0, (e.target as HTMLInputElement).value)}
          />
          <input
            type="range"
            aria-label="Maximum ${o.label.toLowerCase()}"
            aria-valuetext=${o.format(hi)}
            min=${o.min}
            max=${o.max}
            step=${o.step}
            .value=${String(hi)}
            @input=${(e: Event) => set(1, (e.target as HTMLInputElement).value)}
          />
        </div>
      </fieldset>
    `;
  }

  private renderDiamondRow(d: Diamond): TemplateResult {
    const selected = this.diamond?.id === d.id;
    const image = safeUrl(d.imageUrl);
    const pills = [d.color, d.clarity, d.cut ? titleCase(d.cut) : null].filter(Boolean) as string[];
    const about = [
      d.lab !== 'NONE' ? `${d.lab} certified` : 'Uncertified',
      safeUrl(d.videoUrl) ? 'Video' : null,
      d.deliveryDays ? `Ships in ${d.deliveryDays} days` : null,
    ].filter(Boolean);
    return html`
      <li class="stone ${selected ? 'selected' : ''}" data-id=${d.id}>
        <button
          type="button"
          class="stone-main"
          aria-label="View ${this.diamondTitle(d)}, ${this.money(d.price)}${selected ? ', selected' : ''}"
          @click=${() => this.openStone(d)}
        >
          <span class="thumb small">${image ? html`<img src=${image} alt="" loading="lazy" />` : stoneIcon(d.shape)}</span>
          <span class="stone-info">
            <b>${this.diamondTitle(d)}</b>
            <span class="pills">
              ${pills.map((p) => html`<span class="pill">${p}</span>`)}
              ${d.origin === 'LAB_GROWN' ? html`<span class="pill tone">Lab-grown</span>` : nothing}
              ${d.inventory === 'MERCHANT' ? html`<span class="pill tone">In our showroom</span>` : nothing}
            </span>
            <small class="muted">${about.join(' · ')}</small>
          </span>
          <span class="stone-price">${this.money(d.price)}</span>
          <span class="btn ${selected ? 'chosen' : 'ghost'} small" aria-hidden="true">${selected ? 'Selected' : 'View'}</span>
        </button>
      </li>
    `;
  }

  /**
   * A diamond's own page, before it is chosen: its 360° video, photo and grading report, the ring
   * drawn with it, its price and the ring's total.
   */
  private renderStonePage(d: Diamond): TemplateResult {
    const s = this.setting!;
    const v = this.variant!;
    const name = `${d.carat.toFixed(2)} ct ${titleCase(d.shape).toLowerCase()} diamond`;
    const image = safeUrl(d.imageUrl);
    const video = safeUrl(d.videoUrl);
    const certified = d.lab !== 'NONE';
    const spec = this.isLive(s) ? this.liveSpec(s, v, d.shape, fromCad(s) ? undefined : d.carat) : null;
    const onRing = spec ? this.livePhoto(spec, 'face') : null;
    const views: [string, string][] = [
      ...(video ? [['video', '360° video'] as [string, string]] : []),
      ...(image ? [['photo', 'Photo'] as [string, string]] : []),
      ['report', certified ? 'Certificate' : 'Grading'],
      ...(spec ? [['ring', 'On your ring'] as [string, string]] : []),
    ];
    const view = views.some(([id]) => id === this.stoneView) ? this.stoneView : views[0]![0];
    const ill = ringIllustration({ style: s.style, metal: v.metal, shape: d.shape, carat: d.carat, label: `Illustration of the ${s.name} with this ${name}` });

    let hero: TemplateResult;
    let caption: TemplateResult | string;
    let player = false;
    if (view === 'video') {
      // A file plays here, muted so that phones start it too; another site's player is drawn at its
      // own size and scaled to the frame (see stoneVideo.ts), once the frame's width is known.
      const frame = this.stoneFrame;
      const size = playerSize(frame);
      player = !isVideoFile(video!) || this.unplayable.has(video!);
      hero = !player
        ? html`<video
            src=${video!}
            poster=${image ?? nothing}
            autoplay
            loop
            muted
            playsinline
            controls
            aria-label="360° video of the ${name}"
            @error=${hasVideoEnding(video!) ? nothing : () => (this.unplayable.add(video!), this.requestUpdate())}
          ></video>`
        : frame || typeof ResizeObserver === 'undefined'
          ? html`<iframe
              class="player"
              style=${frame ? `--v:${size}px;--k:${playerScale(frame, size).toFixed(4)}` : ''}
              src=${playerUrl(video!, size)}
              title="360° video of the ${name}"
              allow="autoplay; fullscreen"
              sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
              referrerpolicy="no-referrer"
            ></iframe>`
          : html`<i class="spinner" aria-hidden="true"></i>`;
      caption = html`This diamond's own 360° video.
        <a class="link" href=${video!} target="_blank" rel="noopener noreferrer">Open it in a new tab ↗</a>`;
    } else if (view === 'photo') {
      hero = html`<img src=${image!} alt="Photo of the ${name}" decoding="async" />`;
      caption = 'A photo of this diamond.';
    } else if (view === 'ring') {
      hero = onRing
        ? html`<img class="live" src=${onRing} alt="The ${s.name} in ${variantLabel(v)} with this ${name}" decoding="async" />`
        : html`<span class="drawing" role="img" aria-label="Drawing your ring with this diamond">${ill}<i class="spinner" aria-hidden="true"></i></span>`;
      caption = !spec!.shape
        ? `Shown with a round centre stone; your ${titleCase(d.shape).toLowerCase()} diamond is set in the same design.`
        : fromCad(s)
          ? `Your ${s.name}, drawn with a ${titleCase(d.shape).toLowerCase()} diamond in its own seat.`
          : `Your ${s.name} in ${variantLabel(v)}, drawn with this ${d.carat.toFixed(2)} ct diamond.`;
    } else {
      hero = this.renderReport(d);
      caption = safeUrl(d.certificateUrl)
        ? `The grades from the ${d.lab} report. The full report opens on ${d.lab}'s own site.`
        : certified
          ? `The grades from the ${d.lab} report.`
          : 'The grades the supplier gives.';
    }

    const docIcon = html`<svg class="ico-doc" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.5 2.5h7.5l4 4v14.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z" fill="#fff" stroke="currentColor" stroke-width="1.2" />
      <path d="M14 2.5V7h4M8.5 11h7M8.5 14h7M8.5 17h4.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
    </svg>`;
    const playIcon = html`<svg class="ico-doc" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" fill="#fff" stroke="currentColor" stroke-width="1.2" />
      <path d="M10 8.5v7l5.5-3.5z" fill="currentColor" />
    </svg>`;
    const thumbFor = (id: string): TemplateResult => {
      if (id === 'video') return html`${image ? html`<img src=${image} alt="" decoding="async" />` : playIcon}<span class="tag">Video</span>`;
      if (id === 'photo') return html`<img src=${image!} alt="" decoding="async" />`;
      if (id === 'ring') return onRing ? html`<img src=${onRing} alt="" decoding="async" /><span class="tag">On ring</span>` : html`<i class="spinner" aria-hidden="true"></i>`;
      return html`${docIcon}<span class="tag doc">${certified ? 'Certificate' : 'Grading'}</span>`;
    };
    const total = v.price.currency === d.price.currency
      ? { amount: (Number(v.price.amount) + Number(d.price.amount)).toFixed(2), currency: v.price.currency }
      : null;
    const m = d.measurements;
    const mm = m.lengthMm && m.widthMm ? `${m.lengthMm.toFixed(2)} × ${m.widthMm.toFixed(2)}${m.depthMm ? ` × ${m.depthMm.toFixed(2)}` : ''} mm` : null;
    const chosen = this.diamond?.id === d.id;

    return html`
      <button type="button" class="link back" @click=${() => this.closeStone()}>← All diamonds</button>
      <div class="product stone-page">
        <div class="gallery">
          <div class="hero rendered ${view === 'report' ? 'doc' : ''} ${player ? 'player' : ''}">${hero}</div>
          <div class="render-thumbs" role="group" aria-label="Views of this diamond">
            ${views.map(
              ([id, label]) => html`
                <button type="button" class="render-thumb" aria-pressed=${view === id} aria-label=${label} @click=${() => (this.stoneView = id)}>
                  ${thumbFor(id)}
                </button>
              `,
            )}
          </div>
          <p class="caption">${caption}</p>
        </div>
        <div class="product-info">
          <header>
            <span class="eyebrow">${d.origin === 'LAB_GROWN' ? 'Lab-grown diamond' : 'Natural diamond'}</span>
            <h2 tabindex="-1">${d.carat.toFixed(2)} ct ${titleCase(d.shape)}</h2>
            <p class="product-sub">
              ${[d.color && `${d.color} colour`, d.clarity && `${d.clarity} clarity`, d.cut && `${titleCase(d.cut)} cut`].filter(Boolean).join(' · ')}
            </p>
          </header>
          <div class="product-price">
            <span class="pick-label">Diamond price</span>
            <b>${this.money(d.price)}</b>
            ${total ? html`<small class="muted">With the ${s.name} in ${variantLabel(v)}: ${this.money(total)}</small>` : nothing}
          </div>
          <button type="button" class="btn primary wide" @click=${() => this.chooseStone(d)}>
            ${chosen ? 'Keep this diamond' : 'Choose this diamond'}
          </button>
          <dl class="specs">
            <div>
              <dt>Certificate</dt>
              <dd>
                ${certified ? `${d.lab}${d.certificateNumber ? ` ${d.certificateNumber}` : ''}` : 'None'}
                ${view !== 'report'
                  ? html` · <button type="button" class="link" @click=${() => (this.stoneView = 'report')}>${certified ? 'View' : 'Grades'}</button>`
                  : nothing}
              </dd>
            </div>
            ${mm ? html`<div><dt>Measurements</dt><dd>${mm}</dd></div>` : nothing}
            ${m.lwRatio && d.shape !== 'ROUND' ? html`<div><dt>Length to width</dt><dd>${m.lwRatio.toFixed(2)}</dd></div>` : nothing}
            <div><dt>Origin</dt><dd>${d.origin === 'LAB_GROWN' ? 'Lab-grown' : 'Natural'}</dd></div>
            ${d.inventory === 'MERCHANT' ? html`<div><dt>Where</dt><dd>In our showroom</dd></div>` : nothing}
            ${d.deliveryDays ? html`<div><dt>Ships in</dt><dd>${d.deliveryDays} days</dd></div>` : nothing}
          </dl>
        </div>
      </div>
    `;
  }

  /** The diamond's grades laid out as on its grading report, with the lab's own report a click away. */
  private renderReport(d: Diamond): TemplateResult {
    const certified = d.lab !== 'NONE';
    const report = safeUrl(d.certificateUrl);
    const m = d.measurements;
    const grade = (x: string | null) => (x ? titleCase(x) : null);
    const pct = (x: number | null | undefined) => (x == null ? null : `${Number(x.toFixed(1))}%`);
    const rows: [string, string | null][] = [
      ['Shape', titleCase(d.shape)],
      ['Carat weight', `${d.carat.toFixed(2)} ct`],
      ['Colour grade', d.color],
      ['Clarity grade', d.clarity],
      ['Cut grade', grade(d.cut)],
      ['Polish', grade(d.polish)],
      ['Symmetry', grade(d.symmetry)],
      ['Fluorescence', grade(d.fluorescence)],
      ['Measurements', m.lengthMm && m.widthMm ? `${m.lengthMm.toFixed(2)} × ${m.widthMm.toFixed(2)}${m.depthMm ? ` × ${m.depthMm.toFixed(2)}` : ''} mm` : null],
      ['Depth', pct(d.depthPercent)],
      ['Table', pct(d.tablePercent)],
      ['Origin', d.origin === 'LAB_GROWN' ? 'Laboratory-grown' : 'Natural'],
    ];
    return html`
      <div class="report">
        <header class="report-head">
          <span class="eyebrow">${certified ? `${d.lab} grading report` : 'Grading'}</span>
          <b>${certified ? (d.certificateNumber ? `Report no. ${d.certificateNumber}` : 'Report number not given') : 'Not graded by a laboratory'}</b>
        </header>
        <dl class="report-grid">
          ${rows.filter(([, value]) => value).map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}
        </dl>
        ${report
          ? html`<a class="btn ghost small" href=${report} target="_blank" rel="noopener noreferrer">See the full ${d.lab} report ↗</a>`
          : certified && d.certificateNumber
            ? html`<p class="muted">Ask us for a copy of the full report.</p>`
            : nothing}
      </div>
    `;
  }

  // ── Step 3 ──

  /**
   * Photos from every angle, a 360° turn and live 3D: rendered from the setting's design files when
   * the renders' manifest is there, otherwise from the setting's own photos and 360°.
   */
  private renderRenderedGallery(r: RenderedRing, name: string, metal: string, d: Diamond, extras: TemplateResult | typeof nothing): TemplateResult {
    const describe = `${name} in ${metalLabel(metal)}`;
    // "Front view" for the renderer's angles; "Photo 2" for a store's own photos.
    const named = (label: string) => (/^Photo \d+$/.test(label) ? label : `${label} view`);
    const view = this.renderView === '360' && r.spin ? '360' : this.renderView === '3d' && r.viewer ? '3d' : (r.photos.find((p) => p.id === this.renderView) ?? r.photos[0]!).id;
    const thumb = (id: string, label: string, content: TemplateResult) => html`
      <button type="button" class="render-thumb" aria-pressed=${view === id} aria-label=${label} @click=${() => (this.renderView = id)}>${content}</button>
    `;
    let hero: TemplateResult;
    if (view === '3d') {
      hero = html`<iframe src=${r.viewer!} title="Live 3D view of the ${name}" loading="lazy" allow="fullscreen" referrerpolicy="no-referrer"></iframe>`;
    } else if (view === '360') {
      const spin = r.spin!;
      hero = spin.video
        ? html`<video src=${spin.url} poster=${spin.poster ?? nothing} autoplay loop muted playsinline preload="auto" aria-label="360° view of the ${describe}"></video>`
        : html`<iframe src=${spin.url} title="360° view of the ${describe}" loading="lazy" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>`;
    } else {
      const shown = r.photos.find((p) => p.id === view)!;
      hero = html`<img
        src=${shown.src}
        srcset=${shown.srcset ?? nothing}
        sizes="(max-width: 700px) 100vw, 560px"
        alt="${describe}, ${named(shown.label).toLowerCase()}"
        decoding="async"
      />`;
    }
    const caption = !r.shown
      ? 'Your ring is made to order.'
      : r.shown.exact
        ? 'Rendered from the design files. Your ring is made to order.'
        : `Shown with a ${r.shown.label.toLowerCase()} centre stone; your ${titleCase(d.shape).toLowerCase()} diamond is set in the same design.`;
    return html`
      <div class="gallery">
        <div class="hero rendered">${hero}</div>
        <div class="render-thumbs" role="group" aria-label="Views">
          ${r.photos.map((p) => thumb(p.id, named(p.label), html`<img src=${p.thumb} alt="" decoding="async" />`))}
          ${r.spin ? thumb('360', r.spin.video ? '360° video' : '360° view', html`${r.spin.poster || r.photos[0] ? html`<img src=${r.spin.poster ?? r.photos[0]!.thumb} alt="" decoding="async" />` : nothing}<span class="tag">360°</span>`) : nothing}
          ${r.viewer ? thumb('3d', 'Live 3D', html`<span class="big">3D</span>`) : nothing}
        </div>
        <p class="caption">${caption}</p>
        ${extras}
      </div>
    `;
  }

  private renderSummary(): TemplateResult {
    const s = this.setting!;
    const v = this.variant!;
    const d = this.diamond!;
    const render = safeUrl(v.imageUrls[0]) ?? safeUrl(s.thumbnailUrl);
    const spin = safeUrl(v.video360Url ?? s.video360Url);
    const images = v.imageUrls.map((u) => safeUrl(u)).filter((u): u is string => !!u);
    const renders = s.renders && safeUrl(s.renders.baseUrl) ? s.renders : null;
    const live = this.isLive(s) ? this.reviewSpec() : null;
    const rendered = live
      ? null
      : ((renders && this.renderManifest ? pickRendered(this.renderManifest, renders, v.metal, d.shape, d.color) : null) ??
        photoGallery(images, spin, renders, renders ? safeUrl(renders.viewerUrl) : null, v.metal));
    const liveAngled = live ? this.livePhoto(live, 'face') : null;
    const stoneImage = safeUrl(d.imageUrl);
    const stoneVideo = safeUrl(d.videoUrl);
    const cert = safeUrl(d.certificateUrl);
    const stoneRow = stoneImage || stoneVideo
      ? html`<div class="gallery-row">
          ${stoneImage ? html`<span class="thumb small"><img src=${stoneImage} alt="${this.diamondTitle(d)}" loading="lazy" /></span>` : nothing}
          ${stoneVideo ? html`<a class="link" href=${stoneVideo} target="_blank" rel="noopener noreferrer">Diamond video ↗</a>` : nothing}
        </div>`
      : nothing;
    const min = s.ringSize.min ?? 3;
    const max = s.ringSize.max ?? 13;
    const sizes: number[] = [];
    // US sizes in quarter steps (6, 6.25, 6.5, 6.75…).
    for (let size = Math.ceil(min * 4) / 4; size <= max + 1e-9; size += 0.25) sizes.push(Math.round(size * 4) / 4);

    if (this.cart.phase === 'added') {
      return html`
        <div class="added" role="status">
          <span class="added-ill">
            ${liveAngled ?? render ? html`<img src=${(liveAngled ?? render)!} alt="" />` : ringIllustration({ style: s.style, metal: v.metal, shape: d.shape, carat: d.carat })}
            <span class="tick" aria-hidden="true">✓</span>
          </span>
          <h2 tabindex="-1">Added to your cart</h2>
          <p>${this.cart.title}</p>
          <div class="actions">
            <a class="btn" href=${this.cart.cartUrl}>View cart</a>
            <button type="button" class="btn ghost" @click=${() => this.startOver()}>Build another ring</button>
          </div>
        </div>
      `;
    }

    return html`
      <header class="step-head">
        <span class="eyebrow">Step 3 of 3</span>
        <h2 tabindex="-1">Review your ring</h2>
      </header>
      <div class="review">
        ${live
          ? this.renderLiveGallery({
              live: s.live!,
              spec: live,
              name: s.name,
              describe: `${s.name} in ${variantLabel(v)} with a ${this.diamondTitle(d)} diamond`,
              view: this.renderView,
              setView: (view) => (this.renderView = view),
              caption: live.shape && fromCad(s)
                ? `Drawn with a ${titleCase(d.shape).toLowerCase()} diamond in the ring's own seat; your ${d.carat.toFixed(2)} ct diamond is set there. Your ring is made to order.`
                : live.shape
                ? `Drawn with your ${d.carat.toFixed(2)} ct ${titleCase(d.shape).toLowerCase()} diamond. Your ring is made to order.`
                : `Shown with a round centre stone; your ${titleCase(d.shape).toLowerCase()} diamond is set in the same design.`,
              illustration: ringIllustration({ style: s.style, metal: v.metal, shape: d.shape, carat: d.carat }),
              extras: stoneRow,
            })
          : rendered ? this.renderRenderedGallery(rendered, s.name, v.metal, d, stoneRow) : html`<div class="gallery">
          <div class="hero">
            ${this.show360 && spin
              ? isVideoFile(spin)
                ? html`<video src=${spin} autoplay loop muted playsinline controls></video>`
                : html`<iframe src=${spin} title="360° view of ${s.name}" loading="lazy" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>`
              : render
                ? html`<img src=${render} alt="${s.name} in ${metalLabel(v.metal)}" />`
                : ringIllustration({
                    style: s.style,
                    metal: v.metal,
                    shape: d.shape,
                    carat: d.carat,
                    label: `Illustration of the ${s.name} in ${metalLabel(v.metal)} with a ${this.diamondTitle(d)} diamond`,
                  })}
          </div>
          ${render || (this.show360 && spin) ? nothing : html`<p class="caption">Illustration. Your ring is made to order.</p>`}
          <div class="gallery-row">
            ${spin
              ? html`<button type="button" class="btn ghost small" aria-pressed=${this.show360} @click=${() => (this.show360 = !this.show360)}>
                  ${this.show360 ? 'Show photo' : 'View in 360°'}
                </button>`
              : nothing}
          </div>
          ${stoneRow}
        </div>`}

        <div class="summary">
          <dl class="lines">
            <div>
              <dt>
                <b>${s.name}</b>
                <small>${variantLabel(v)}</small>
                <button type="button" class="link" @click=${() => this.go(1)}>Change</button>
              </dt>
              <dd>${this.money(v.price)}</dd>
            </div>
            <div>
              <dt>
                <b>${this.diamondTitle(d)}</b>
                <small>${[d.color && `${d.color} colour`, d.clarity, d.cut && `${titleCase(d.cut)} cut`].filter(Boolean).join(' · ')}</small>
                <small>
                  ${d.lab !== 'NONE' && d.certificateNumber
                    ? cert
                      ? html`<a class="link" href=${cert} target="_blank" rel="noopener noreferrer">${d.lab} ${d.certificateNumber} ↗</a>`
                      : `${d.lab} ${d.certificateNumber}`
                    : nothing}
                </small>
                <button type="button" class="link" @click=${() => this.go(2)}>Change</button>
              </dt>
              <dd>${this.money(d.price)}</dd>
            </div>
            <div class="total">
              <dt>Total</dt>
              <dd>${this.total ? this.money(this.total) : '—'}</dd>
            </div>
          </dl>

          <div class="options">
            <label class="field">
              <span>Ring size</span>
              <select @change=${(e: Event) => (this.ringSize = Number((e.target as HTMLSelectElement).value))}>
                ${sizes.map((size) => html`<option value=${size} ?selected=${this.ringSize === size}>${size}</option>`)}
              </select>
            </label>
            <label class="field grow">
              <span>Engraving <em>(optional)</em></span>
              <input
                type="text"
                maxlength="40"
                placeholder="Up to 40 characters"
                .value=${this.engraving}
                @input=${(e: Event) => (this.engraving = (e.target as HTMLInputElement).value)}
              />
            </label>
          </div>

          ${s.leadTimeDays ? html`<p class="muted">Made to order. Usually ready in ${s.leadTimeDays} days.</p>` : nothing}
          ${this.cart.phase === 'error' ? html`<div class="notice error" role="alert">${this.cart.message}</div>` : nothing}
          ${this.diamondGone
            ? html`<button type="button" class="btn ghost" @click=${() => this.replaceDiamond()}>Choose another diamond</button>`
            : nothing}
        </div>
      </div>
    `;
  }

  // ── Footer ──

  private renderFooter(): TemplateResult | typeof nothing {
    if (this.cart.phase === 'added') return nothing;
    const working = this.cart.phase === 'working';
    const summary =
      this.step === 1
        ? this.variant
          ? html`<b>${this.setting!.name}</b><small>${variantLabel(this.variant)} · ${this.money(this.variant.price)}</small>`
          : html`<small>Select a setting to continue</small>`
        : this.step === 2
          ? this.stone
            ? html`<b>${this.diamondTitle(this.stone)}</b><small>${this.money(this.stone.price)}</small>`
            : this.diamond
              ? html`<b>${this.diamondTitle(this.diamond)}</b><small>${this.money(this.diamond.price)}${this.total ? ` · Ring total ${this.money(this.total)}` : ''}</small>`
              : html`<small>Choose a diamond to continue</small>`
          : html`<small>Total</small><b class="big">${this.total ? this.money(this.total) : '—'}</b>`;

    return html`
      <footer class="bar">
        ${this.step > 1
          ? html`<button
              type="button"
              class="btn ghost"
              ?disabled=${working}
              @click=${() => (this.step === 2 && this.stone ? this.closeStone() : this.go((this.step - 1) as Step))}
            >
              Back
            </button>`
          : html`<span></span>`}
        <span class="bar-summary" aria-live="polite">${working ? html`<small>${(this.cart as { message: string }).message}</small>` : summary}</span>
        ${this.step === 3
          ? html`<button type="button" class="btn primary" ?disabled=${working || !this.total || this.diamondGone} @click=${() => this.addToCart()}>
              ${working ? html`<span class="spinner" aria-hidden="true"></span>` : nothing} Add to Cart
            </button>`
          : this.step === 2 && this.stone
            ? html`<button type="button" class="btn primary" @click=${() => this.chooseStone(this.stone!)}>Choose this diamond</button>`
            : html`<button type="button" class="btn primary" ?disabled=${!this.canEnter((this.step + 1) as Step)} @click=${() => this.go((this.step + 1) as Step)}>
                ${this.step === 1 ? 'Choose a diamond' : 'Review ring'}
              </button>`}
      </footer>
    `;
  }

  static styles = styles;
}

declare global {
  interface HTMLElementTagNameMap {
    'jewelry-configurator': JewelryConfigurator;
  }
}
