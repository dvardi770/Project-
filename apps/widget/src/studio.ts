/**
 * Photos drawn live by the 3D engine, for settings the API sends with a design (Setting.live).
 *
 * One hidden frame of the engine's viewer page (`?studio`) per API draws them, one at a time, in
 * any metal and with any centre stone shape and size: the same engine as the 360° and the live 3D,
 * so nothing is rendered ahead or hosted elsewhere. The widget says which photos its screen shows
 * (want), most important first; photos it no longer shows are dropped from the queue. Photos are
 * kept for the page's lifetime.
 */

/** What the engine draws: the setting's design in a metal, with a centre stone. */
export interface StudioSpec {
  design: Record<string, unknown>;
  /** The engine's metal: white, yellow, rose or platinum (a two-tone ring's band). */
  metal: string;
  /** A two-tone ring's head, in another of the engine's metals. */
  headMetal?: string | null;
  /** The engine's shape (round, oval, …), or null for the design's own. */
  shape: string | null;
  carat?: number | null;
}

export interface StudioShot {
  spec: StudioSpec;
  /** face (looking down at the stone), threequarter, front, side or top. */
  view: string;
  /** Frames averaged for a smooth still: more for large photos. */
  samples: number;
}

/** The centre stone shapes the engine cuts, as the API names them. */
export const LIVE_SHAPES = ['ROUND', 'OVAL', 'CUSHION', 'PRINCESS', 'EMERALD', 'PEAR', 'RADIANT', 'ASSCHER', 'MARQUISE', 'HEART'];

/** The engine's shape for a DiamondShape, or null when the engine does not cut it. */
export const liveShape = (shape: string | null | undefined): string | null =>
  shape && LIVE_SHAPES.includes(shape) ? shape.toLowerCase() : null;

/** The engine's metal for a stocked metal. Palladium and silver look like white metal. */
export const liveMetal = (metal: string): string =>
  metal.startsWith('YELLOW') ? 'yellow' : metal.startsWith('ROSE') ? 'rose' : metal.startsWith('PLATINUM') ? 'platinum' : 'white';

/** The live viewer's address for a ring: the 360° (lying down, turning, no dragging) or free 3D (still until the shopper turns it). */
export function liveViewerUrl(viewerUrl: string, spec: StudioSpec, mode: '360' | '3d'): string {
  const q = new URLSearchParams({ design: JSON.stringify(spec.design), metal: spec.metal });
  if (spec.headMetal && spec.headMetal !== spec.metal) q.set('headMetal', spec.headMetal);
  if (spec.shape) q.set('shape', spec.shape);
  if (spec.carat) q.set('carat', String(spec.carat));
  if (mode === '360') {
    q.set('pose', 'flat');
    q.set('rotate', '1');
    q.set('still', '');
  }
  return `${viewerUrl}?embed&${q}`;
}

const SIZE = 800;
const READY_MS = 25_000;
const SHOT_MS = 45_000;

export class Studio extends EventTarget {
  state: 'loading' | 'ready' | 'failed' = 'loading';
  private readonly frame: HTMLIFrameElement;
  private readonly origin: string;
  private readonly images = new Map<string, string>();
  private readonly failed = new Set<string>();
  private queue: { key: string; shot: StudioShot }[] = [];
  private busy: { key: string; id: string; timer: ReturnType<typeof setTimeout> } | null = null;
  private seq = 0;

  constructor(viewerUrl: string) {
    super();
    this.origin = new URL(viewerUrl).origin;
    const frame = document.createElement('iframe');
    frame.src = `${viewerUrl}?studio`;
    frame.title = 'Ring photo studio';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    // Drawn at a fixed size, out of sight: the photos come back as images.
    frame.style.cssText = `position:fixed;left:-${SIZE + 100}px;top:0;width:${SIZE}px;height:${SIZE}px;border:0;opacity:0;pointer-events:none;`;
    this.frame = frame;
    window.addEventListener('message', this.onMessage);
    const giveUp = setTimeout(() => this.state === 'loading' && this.fail(), READY_MS);
    this.addEventListener('ready', () => clearTimeout(giveUp), { once: true });
    (document.body ?? document.documentElement).append(frame);
  }

  /** The key of a photo: the same ring from the same angle is drawn once. */
  static key(shot: StudioShot): string {
    const { design, metal, headMetal, shape, carat } = shot.spec;
    return JSON.stringify([design, metal, headMetal && headMetal !== metal ? headMetal : null, shape ?? null, carat ? Math.round(carat * 100) / 100 : null, shot.view]);
  }

  /** The photo when it is drawn, null while it is not (or cannot be). */
  get(shot: StudioShot): string | null {
    return this.images.get(Studio.key(shot)) ?? null;
  }

  /** Whether a photo will never come (the studio failed, or this one could not be drawn). */
  gaveUp(shot: StudioShot): boolean {
    return this.state === 'failed' || this.failed.has(Studio.key(shot));
  }

  /** The photos the screen shows now, most important first. Anything else queued is dropped. */
  want(shots: StudioShot[]): void {
    const seen = new Set<string>();
    this.queue = [];
    for (const shot of shots) {
      const key = Studio.key(shot);
      if (seen.has(key) || this.images.has(key) || this.failed.has(key) || this.busy?.key === key) continue;
      seen.add(key);
      this.queue.push({ key, shot });
    }
    this.pump();
  }

  private pump(): void {
    if (this.state !== 'ready' || this.busy) return;
    const next = this.queue.shift();
    if (!next) return;
    const id = `s${++this.seq}`;
    const timer = setTimeout(() => this.finish(id, null), SHOT_MS);
    this.busy = { key: next.key, id, timer };
    this.frame.contentWindow?.postMessage({ type: 'studio:render', id, spec: next.shot.spec, view: next.shot.view, samples: next.shot.samples }, this.origin);
  }

  private finish(id: string, url: string | null): void {
    if (!this.busy || this.busy.id !== id) return;
    clearTimeout(this.busy.timer);
    if (url) this.images.set(this.busy.key, url);
    else this.failed.add(this.busy.key);
    this.busy = null;
    this.dispatchEvent(new Event('image'));
    this.pump();
  }

  private fail(): void {
    this.state = 'failed';
    this.queue = [];
    this.dispatchEvent(new Event('image'));
  }

  private readonly onMessage = (e: MessageEvent): void => {
    if (e.source !== this.frame.contentWindow || e.origin !== this.origin) return;
    const m = e.data as { type?: string; id?: string; url?: unknown } | null;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'studio:ready' && this.state === 'loading') {
      this.state = 'ready';
      this.dispatchEvent(new Event('ready'));
      this.pump();
    } else if (m.type === 'studio:unavailable') {
      this.fail();
    } else if (m.type === 'studio:image' && typeof m.id === 'string') {
      // Only an image may come back: it is placed in an <img src>.
      this.finish(m.id, typeof m.url === 'string' && m.url.startsWith('data:image/jpeg;base64,') ? m.url : null);
    } else if (m.type === 'studio:error' && typeof m.id === 'string') {
      this.finish(m.id, null);
    }
  };
}

const studios = new Map<string, Studio>();

/** The studio for an API's viewer page, made on first use and shared by every widget on the page. */
export function studioFor(viewerUrl: string): Studio {
  let studio = studios.get(viewerUrl);
  if (!studio) {
    studio = new Studio(viewerUrl);
    studios.set(viewerUrl, studio);
  }
  return studio;
}

/** A small JPEG copy of a photo, for a cart line (null when the browser cannot make one). */
export async function thumbnail(url: string, size = 320): Promise<string | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return null;
  }
}
