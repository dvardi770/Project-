/**
 * The storefront API contract: what the public endpoints return, as the widget
 * consumes it. This file has no imports so it can be used from the browser.
 *
 * The API checks its own response types against these at compile time
 * (apps/api/src/contract.ts), so the two cannot drift apart silently.
 */

export interface Money {
  amount: string;
  currency: string;
}

export interface SettingVariant {
  id: string;
  /** The ring's metal (a two-tone ring's band). */
  metal: string;
  /** A two-tone ring's head (which holds the centre stone), in another metal; null when all one metal. */
  headMetal: string | null;
  metalWeightGrams: number | null;
  video360Url: string | null;
  imageUrls: string[];
  price: Money;
}

export interface Setting {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  style: string;
  compatibleShapes: string[];
  centerCarat: { min: number; max: number };
  ringSize: { min: number | null; max: number | null };
  bandWidthMm: number | null;
  leadTimeDays: number | null;
  video360Url: string | null;
  thumbnailUrl: string | null;
  sideStones: { shape: string; quantity: number; totalCarat: number }[];
  variants: SettingVariant[];
  priceFrom: Money;
  /** Rendered photos, 360° video and live 3D, when the setting has been rendered. */
  renders: RenderSet | null;
  /** Photos, 360° and 3D drawn live by the 3D engine, when the setting has a design for it. */
  live: LiveRing | null;
}

/**
 * A setting the 3D engine draws in the shopper's browser (apps/ring-lab/configurator/viewer.html):
 * photos from any angle, the 360° and live 3D, in any metal, with the chosen diamond's shape and
 * size. Nothing is rendered ahead or hosted elsewhere.
 */
export interface LiveRing {
  /**
   * The engine's page on the API. `?studio` makes it a photo studio answering postMessage requests
   * ({ type: 'studio:render', id, spec, view, samples } → { type: 'studio:image', id, url });
   * `?embed&design=…&metal=…&shape=…&carat=…` shows the ring in 3D (`&pose=flat&rotate=1&still`: the 360°).
   */
  viewerUrl: string;
  /** The design as the engine takes it (head, shank, shape, carat, …). */
  design: Record<string, unknown>;
}

/** Where a setting's rendered media lives (made by apps/ring-lab). */
export interface RenderSet {
  /** Absolute URL of the render collection. The media manifest is `${baseUrl}/media/manifest.json`. */
  baseUrl: string;
  /** This setting's entry in the manifest's `combos` (its `id`). */
  combo: string;
  /**
   * The live 3D viewer page (the same engine as the photos and video). Options go in the query:
   * `?embed&combo=…&metal=…&shape=…&colour=…` (still until the shopper turns it).
   */
  viewerUrl: string;
}

/** media/manifest.json in a render collection, as apps/ring-lab/src/renderMedia.mjs writes it. */
export interface RenderManifest {
  version: 1;
  imageSize: number;
  halfSize: number;
  views: { id: string; label: string }[];
  metals: Record<string, { label: string; swatch: string }>;
  colours: Record<string, { label: string; swatch: string }>;
  shapes: Record<string, { label: string }>;
  combos: {
    id: string;
    /** A ring from the jeweller's CAD files (head and shank: indices into rings.json), or a design made from measurements. */
    kind?: 'cad' | 'design';
    head?: number;
    shank?: number;
    /** For designs: the ring builder's options (head, shank, shape, carat…). */
    design?: Record<string, unknown>;
    label?: string;
    headLabel: string;
    shankLabel: string;
    designedShape: string;
    /**
     * Keyed `${metal}.${shape}.${colour}`. Files: `${baseUrl}/media/${dir}/${view}.webp` and `${view}-half.webp`,
     * `video` (the ring lying down, turning once) and `poster` (its first frame).
     */
    variants: Record<string, { metal: string; shape: string; colour: string; dir: string; views: string[]; video: string | null; poster?: string | null }>;
  }[];
}

export interface Diamond {
  id: string;
  inventory: 'FEED' | 'MERCHANT';
  origin: 'NATURAL' | 'LAB_GROWN';
  shape: string;
  carat: number;
  color: string | null;
  clarity: string | null;
  cut: string | null;
  polish: string | null;
  symmetry: string | null;
  fluorescence: string | null;
  lab: string;
  certificateNumber: string | null;
  certificateUrl: string | null;
  measurements: { lengthMm: number | null; widthMm: number | null; depthMm: number | null; lwRatio: number | null };
  /** Depth and table as a percentage of the width, as on the grading report (null when not given). */
  depthPercent: number | null;
  tablePercent: number | null;
  imageUrl: string | null;
  videoUrl: string | null;
  deliveryDays: number | null;
  price: Money;
}

export interface Page<T> {
  data: T[];
  page: number;
  limit: number;
  total: number;
  totalCapped?: boolean;
  hasMore: boolean;
}

export interface Bundle {
  bundleId: string;
  expiresAt: number;
  token: string;
  lineItem: { title: string; sku: string; price: Money; imageUrl: string | null; properties: Record<string, string> };
}

export interface CartItem {
  bundleId: string;
  platform: 'SHOPIFY' | 'WOOCOMMERCE' | 'WIX' | 'CUSTOM';
  purchasableId: string;
  quantity: number;
  properties: Record<string, string>;
}

export interface Checkout {
  bundleId: string;
  checkoutUrl: string;
}
