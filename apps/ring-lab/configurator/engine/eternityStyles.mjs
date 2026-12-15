/**
 * Eternity bands the engine makes itself, from measurements: no CAD file. Eleven styles, each
 * measured from a band our designers drew and made again here for any stone shape, stone size,
 * direction and ring size. The first three:
 *
 *  - Classic two-prong: each stone on a rounded seat, open underneath; two prongs between every
 *    two stones, shared by both (from the 3.9 mm round band).
 *  - Shared prong: an open gallery, a rail under each stone's girdle and one round the inside,
 *    joined between stones; tall prongs between every two stones, shared by both (from the
 *    6 × 4 mm cushion band).
 *  - Three-prong heart: each stone held by three prongs of its own, one at its point and two at
 *    its top, over two rails like the shared prong's (from the 8.9 mm heart band).
 *
 * And eight from one file of round settings (stones of 2.4 to 3.2 mm):
 *
 *  - Basket: two tall prongs between every two stones, shared by both, a cone-shaped seat under
 *    each stone and a strip along the inside of the band.
 *  - Single prong: one prong between every two stones, on cup seats.
 *  - Bar: a bar across the band between every two stones, its arched top over both stones' edges,
 *    on cup seats.
 *  - U-prong: down each side a wire that dips under every stone in a U and rises between stones
 *    into a prong, with a ring under each stone joining the two sides.
 *  - Box: each stone in an open box, U-shaped cuts in all four sides, held at its corners.
 *  - U-cut: the stones sunk into a solid band, held by four small claws each, U-shaped cuts in
 *    the band's sides under every stone.
 *  - Bead channel: the stones sunk into a wide band with raised edges, two beads between every two
 *    stones.
 *  - Bezel: a rim of metal round each stone, rims joined between stones, posts down to a ring
 *    round the inside, open windows at the sides.
 *
 * Everything is measured from the stone: the rails follow the stone's own outline at set
 * distances inside or outside its edge, heights follow its crown and pavilion, and the metal's
 * thickness grows with the stone's size. A style is made as one stone's section, the same as a
 * section read from a CAD file (cadEternity.mjs), and built by the same code: finished prongs
 * for pictures, prongs at full length for the maker pack, and the weight as cast, counting metal
 * where pieces meet only once.
 *
 * Axes as in geometry.mjs: finger along z, band in the x-y plane, φ measured from the top. In a
 * section, u runs round the band (millimetres at the girdle's radius), w across the finger and h
 * up from the girdle; the stone's own middle is at u = 0, w = 0.
 */
import { cut } from './cuts.mjs';
import { euToDiameter, GEMS, KARATS, RING_METALS } from './materials.mjs';
import { ETERNITY_SHAPES, ORIENTATIONS, POINTED } from './eternity.mjs';
import { buildCadEternity, eternitySection, polyDist, CAD_ETERNITY_SIZES, DEFAULT_CAD_ETERNITY } from './cadEternity.mjs';

const TAU = 2 * Math.PI;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

// ─── The styles ─────────────────────────────────────────────────────────────

/**
 * Each style as measured from its designer's band (millimetres, for the stone it was drawn
 * for): `stone` is that stone's area (width × length, mm²) and `ref` the square root of it, the
 * size every measurement is scaled from; `gap` the space between stones at the girdle; `below`
 * how far the inside of the band is under the culet. Profiles are cross-sections of a rail as
 * [d, h]: d from the stone's edge (negative inside it), h from the girdle; in the eight round
 * styles, heights below the girdle are stretched with the band's depth there (see ctx.hs) and
 * widths across the band are often fractions of the stone's own half-width (Hw). `build` makes
 * one stone's pieces.
 */
const STYLES = {
  'classic-two-prong': {
    name: 'Classic two-prong', shape: 'round', note: 'Two prongs shared by every two stones, on rounded seats',
    stone: 3.9 * 3.9, ref: 3.9, gap: 0.2, below: 0.31, posts: false,
    // The seat under each stone: a ring round its pavilion, open underneath, rounded outside.
    seat: [[-0.89, -2.05], [-0.89, -1.3], [-0.72, -1.1], [-0.55, -0.9], [-0.4, -0.72], [-0.28, -0.58], [-0.17, -0.53], [-0.06, -0.6],
      [0.01, -0.8], [0.07, -1.05], [0.08, -1.28], [0.06, -1.5], [0, -1.7], [-0.08, -1.86], [-0.18, -1.98], [-0.3, -2.05]],
    prong: { d: 1.34, cover: 0.43, lean: 0.06, above: 0.06 },
    build: (ctx) => classic(ctx),
  },
  'shared-prong': {
    name: 'Shared prong', shape: 'cushion', note: 'Tall prongs shared by every two stones, over an open gallery',
    stone: 4 * 6, ref: Math.sqrt(24), gap: 0.18, below: 1.46, posts: true,
    // The rail under the girdle, sloping in under the pavilion, and the rail round the inside.
    upper: [[-0.73, -1.4], [-0.05, -1.4], [-0.02, -1.25], [-0.02, -0.4], [-0.06, -0.29], [-0.2, -0.3], [-0.36, -0.42], [-0.5, -0.75]],
    lower: { d: [-0.95, -0.33], h: 0.75 },
    bridge: { h: [-1.34, -0.27], top: 0.18, bottom: 0.53 },
    prong: { d: 1.21, cover: 0.28, lean: 0.09, post: 1.05 },
    build: (ctx) => sharedProng(ctx),
  },
  'three-prong-heart': {
    name: 'Three-prong heart', shape: 'heart', note: 'Three prongs to each stone: one at its point, two at its top',
    stone: 8.62 * 7.85, ref: Math.sqrt(8.62 * 7.85), gap: 0.15, below: 0.31, posts: true,
    upper: [[-0.95, -2.26], [-0.1, -2.26], [-0.05, -2.1], [-0.04, -0.45], [-0.1, -0.3], [-0.3, -0.32], [-0.5, -0.5], [-0.7, -1.2]],
    lower: { d: [-1.5, -0.8], h: 1 },
    bridge: { h: [-1.5, -0.4], top: 0.2, bottom: 0.6, reach: 0.9 },
    // Where each prong stands on the stone: towards (across, along) of its half-size, as drawn.
    prong: { d: 1.19, post: 1.19, own: [{ at: [0, 1], cover: 0.85, lean: [0, 0.22] }, { at: [0.81, -0.955], cover: 0.58, lean: [-0.07, -0.2] }, { at: [-0.81, -0.955], cover: 0.58, lean: [0.07, -0.2] }] },
    build: (ctx) => threeProng(ctx),
  },
  // The eight round settings. gap: between girdles; below: the inside of the band under the culet.
  'basket': {
    name: 'Basket', shape: 'round', note: 'Two tall prongs between every two stones, a cone seat under each',
    stone: 2.588 ** 2, ref: 2.588, gap: 0.227, below: 1.675, posts: true,
    seat: [[-0.04, -0.35], [-0.33, -0.35], [-0.73, -0.71], [-0.81, -1.29], [-0.16, -1.29]],
    // Leaning out 0.07 mm a mm; the post stands 0.83 mm over the table before it is finished.
    prong: { d: 1.18, cover: 0.42, lean: 0.07, post: 0.83 },
    // The strip round the inside: half as wide as the stone (fraction of Hw) at its top, 0.82 thick.
    strip: { half: 0.8, taper: 0.11, thick: 0.82 },
    build: (ctx) => basket(ctx),
  },
  'single-prong': {
    name: 'Single prong', shape: 'round', note: 'One prong between every two stones, on cup seats',
    stone: 2.547 ** 2, ref: 2.547, gap: 0.549, below: 0.722, posts: true,
    seat: [[-0.25, -0.33], [-0.08, -0.33], [-0.01, -0.4], [-0.21, -1.79], [-0.28, -1.86], [-0.68, -1.86], [-0.51, -0.6]],
    prong: { d: 0.86, post: 0.53 },
    build: (ctx) => singleProng(ctx),
  },
  'bar': {
    name: 'Bar', shape: 'round', note: 'A bar across the band between every two stones, on cup seats',
    stone: 2.574 ** 2, ref: 2.574, gap: 0.618, below: 0.434, posts: false,
    seat: [[-0.35, -0.33], [-0.11, -0.33], [0, -0.45], [0, -1.49], [-0.1, -1.55], [-0.77, -1.55], [-0.77, -0.68]],
    // The bar's arched top: [w as a fraction of Hw, h]; it covers each stone's edge by `over` at the
    // top and stands `foot` wider at the bottom.
    bar: { arch: [[0, 0.76], [0.3, 0.73], [0.52, 0.66], [0.7, 0.56], [0.84, 0.43], [0.95, 0.29], [1.03, 0.1], [1.1, -0.15], [1.14, -0.63]], over: 0.09, foot: 0.17 },
    build: (ctx) => barSet(ctx),
  },
  'u-prong': {
    name: 'U-prong', shape: 'round', note: 'A wire dipping under each stone, rising to a prong between stones',
    stone: 2.951 ** 2, ref: 2.951, gap: 0.068, below: 0.302, posts: true,
    // The wire's centre line runs round under each stone from 0.12 mm over the girdle.
    wire: { d: 0.66, centre: 0.12 },
    prong: { d: 0.68, cover: 0.18, post: 0.38 },
    // The ring under each stone: from 0.93 to 0.5 mm inside its edge, 0.52 thick.
    ring: { inner: -0.93, outer: -0.5, thick: 0.52 },
    build: (ctx) => uProng(ctx),
  },
  'box': {
    name: 'Box', shape: 'round', note: 'Each stone in an open box, held at its four corners',
    stone: 3.0 ** 2, ref: 3.0, gap: 0.31, below: 0.242, posts: false,
    // From the hole in the bottom up the pavilion to the girdle, then over it at the corners.
    seat: [[-0.62, -9], [-0.62, -0.6], [-0.02, -0.02], [-0.01, 0.1], [-0.1, 0.3], [-0.1, 2]],
    // Corner posts `post` wide each way, 0.6 high; the U cut into each side: its middle `mid` over
    // the girdle and `deep` below that.
    box: { margin: 0.08, post: [0.69, 0.71], top: 0.6, side: { mid: 0.1, deep: 0.96 }, end: { mid: 0.25, deep: 0.87 } },
    build: (ctx) => box(ctx),
  },
  'u-cut': {
    name: 'U-cut', shape: 'round', note: 'Stones sunk into the band on small claws, U cuts in its sides',
    stone: 3.102 ** 2, ref: 3.102, gap: 0.236, below: 0.993, posts: false,
    seat: [[-1.01, -1.39], [-0.85, -0.81], [-0.6, -0.55], [-0.02, -0.02], [-0.02, 0.1], [-0.14, 0.2], [-0.14, 2]],
    // The band 0.34 wider than the stone each side, its top just under the girdles; claws on the
    // stone's four corners (from `from` of the way out, as fractions of Hu and Hw), `slot` apart
    // between stones; the U under each stone `width` of Hu wide, its middle `mid` over the girdle.
    block: { margin: 0.34, top: -0.12 },
    claw: { from: [0.46, 0.54], slot: 0.15, high: 0.42, low: 0.12 },
    scallop: { width: 0.48, mid: 0.17, deep: 0.75 },
    build: (ctx) => uCut(ctx),
  },
  'bead-channel': {
    name: 'Bead channel', shape: 'round', note: 'Stones sunk between raised edges, two beads between stones',
    stone: 2.393 ** 2, ref: 2.393, gap: 0.353, below: 1.563, posts: false,
    seat: [[-0.6, -9], [-0.6, -0.59], [-0.02, -0.04], [-0.02, 2]],
    // Across the band from the stone's edge (w beyond Hw): the floor, then the raised edge.
    rim: [[0, -0.07], [0.23, -0.06], [0.39, 0.49], [0.85, 0.41], [1.03, 0.34], [1.15, 0.26], [1.26, 0.11], [1.3, -0.16]],
    bead: { d: 1.36, cover: 0.41, centre: 0.25 },
    build: (ctx) => beadChannel(ctx),
  },
  'bezel': {
    name: 'Bezel', shape: 'round', note: 'A rim round each stone, rims joined, open at the sides',
    stone: 3.173 ** 2, ref: 3.173, gap: 0.118, below: 1.375, posts: false,
    rim: [[-0.28, -1.26], [-0.16, -0.7], [0.01, -0.58], [0.01, 0.02], [0.12, 0.21], [0.5, 0.21], [0.7, 0.18], [0.8, 0.02], [0.83, -0.12], [0.58, -1.26]],
    base: [[-0.49, -2.14], [0.38, -2.14], [0.24, -2.79], [-0.64, -2.79]],
    // Posts between stones from the base ring up to under the rims, `reach` of Hw each way.
    post: { reach: 0.92, top: -0.56, foot: 0.43, head: 0.15 },
    build: (ctx) => bezel(ctx),
  },
};

/** The styles every shop has, in menu order: { id, name, shape, note }. */
export const BUILT_IN_ETERNITY = Object.entries(STYLES).map(([id, s]) => ({ id, name: s.name, shape: s.shape, note: s.note }));
export const isBuiltInEternity = (id) => Object.hasOwn(STYLES, String(id));

const turnable = (shape) => Math.abs(cut(shape).ratio - 1) > 0.04 || POINTED.has(shape);

/**
 * Stone sizes a style is offered in, for a shape (width in mm, 0.1 mm steps): from about a third
 * of its designer's stone to half as big again, never under 1.3 mm; `own` has the same area.
 */
export function builtInSizes(id, shape) {
  const s = STYLES[id] ?? STYLES['classic-two-prong'];
  const base = Math.sqrt(s.stone / cut(ETERNITY_SHAPES[shape] ? shape : s.shape).ratio);
  const min = Math.max(1.3, Math.ceil(base * 0.35 * 10) / 10), max = Math.max(min, Math.floor(Math.min(12, base * 1.6) * 10) / 10);
  return { min, max, step: 0.1, own: round(clamp(base, min, max), 1) };
}

/** Options with the style's own choices filled in and anything unknown replaced. */
export function builtInOptions(id, input = {}) {
  const s = STYLES[id];
  const o = { ...DEFAULT_CAD_ETERNITY };
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null && v !== '') o[k] = v;
  if (!ETERNITY_SHAPES[o.shape]) o.shape = s.shape;
  const sizes = builtInSizes(id, o.shape);
  o.stoneSize = round(clamp(Number(o.stoneSize) || sizes.own, sizes.min, sizes.max), 1);
  o.orientation = turnable(o.shape) && ORIENTATIONS[o.orientation] ? o.orientation : 'north-south';
  if (!RING_METALS.includes(o.metal)) o.metal = 'white';
  if (!KARATS[o.karat]) o.karat = '14k';
  o.size = round(clamp(Number(o.size) || DEFAULT_CAD_ETERNITY.size, CAD_ETERNITY_SIZES.min, CAD_ETERNITY_SIZES.max), 1);
  if (!GEMS[o.stoneColour]) o.stoneColour = 'diamond';
  o.finished = o.finished !== false && o.finished !== 'false';
  return o;
}

const cache = new Map();

/** One stone's section of a band in a built-in style, as cadEternity.mjs builds from (kept for reuse). */
export function builtInSection(id, input = {}) {
  if (!isBuiltInEternity(id)) throw new Error(`unknown eternity style ${id}`);
  const o = builtInOptions(id, input);
  const key = [id, o.shape, o.stoneSize, o.orientation, o.size].join('|');
  let style = cache.get(key);
  if (!style) {
    style = eternitySection(...section(STYLES[id], o));
    style.union = true;
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    cache.set(key, style);
  }
  return style;
}

/**
 * Builds a band in a built-in style. Returns what buildCadEternity() returns (options, parts,
 * stones, specs, frame, info), with the style's id and name in the specs.
 */
export function buildBuiltInEternity(id, input = {}) {
  const o = builtInOptions(id, input);
  const built = buildCadEternity(builtInSection(id, o), o);
  built.specs.style = id;
  built.specs.styleLabel = STYLES[id].name;
  // The maker pack says the prongs are cast long only when they are.
  built.specs.cad = STYLES[id].posts;
  return built;
}

// ─── Making a section ───────────────────────────────────────────────────────

/** Chaikin's corner cutting on a closed polygon: rounds every corner a little each time. */
function rounded(poly, times = 2) {
  let p = poly;
  for (let k = 0; k < times; k++) {
    const q = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      q.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    p = q;
  }
  return p;
}

/**
 * One stone's section of the band for these options: [data, pieces] as eternitySection() takes
 * them. The stone count is worked out here (as many as fit at the style's spacing, never closer
 * than 0.1 mm), so that buildCadEternity() lays the section out exactly as made.
 */
function section(S, o) {
  const c = cut(o.shape), W = o.stoneSize, L = W * c.ratio;
  const top = c.top * W, P = -c.bottom * W;
  const m = Math.sqrt(W * L), f = m / S.ref;
  const R = euToDiameter(o.size) / 2, D = P + S.below * f, Rg = R + D;

  // The stone lies across the finger (north–south) or along the band (east–west).
  const along = o.orientation === 'east-west' ? [1, 0] : [0, 1], acrossDir = [along[1], -along[0]];
  const flatT = [], flat = [];
  for (let i = 0; i < 128; i++) {
    const { p } = c.outline.at((i / 128) * TAU);
    const x = p[0] * W, z = p[1] * W;
    const t = x * acrossDir[0] + z * along[0], w = x * acrossDir[1] + z * along[1];
    flatT.push([t, w]);
    flat.push([Rg * Math.atan2(t, Rg), w]);
  }
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const [u, w] of flat) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }

  // How many stones: as many as fit at the style's gap, or one more if that still leaves most of it.
  const gap = Math.max(0.1, S.gap * f), ext = u1 - u0;
  const fit = (TAU * Rg) / (ext + gap), up = Math.ceil(fit - 1e-9);
  const n = Math.max(3, (TAU * Rg) / up - ext >= Math.max(0.6 * gap, 0.1) ? up : Math.floor(fit));
  const pitch = (TAU * Rg) / n;

  const ctx = { S, o, c, W, L, top, P, m, f, R, D, Rg, n, pitch, flat, flatT, along, acrossDir, ext: { u0, u1, w0, w1 } };
  // The stone's half-sizes round the band and across it, and its middle.
  ctx.Hu = (u1 - u0) / 2; ctx.Hw = (w1 - w0) / 2; ctx.mu = (u0 + u1) / 2; ctx.mw = (w0 + w1) / 2;
  // A height as drawn, at this stone: above the girdle in proportion to the stone, below it in
  // proportion to the band's depth there (so the inside of the band, drawn at -D0, comes at -D).
  const D0 = -cut(S.shape).bottom * Math.sqrt(S.stone / cut(S.shape).ratio) + S.below;
  ctx.hs = (h) => (h < 0 ? Math.max(h, -D0) * (D / D0) : h * f);
  ctx.contour = contours(flatT, c, W, along, acrossDir);
  // The line between this stone and the next (u = pitch / 2): how far from either stone's edge.
  ctx.junction = (w) => Math.min(polyDist(flat, [pitch / 2, w]), polyDist(flat, [-pitch / 2, w]));
  let wStar = 0, best = Infinity;
  for (let w = w0; w <= w1; w += 0.01) { const d = ctx.junction(w); if (d < best) { best = d; wStar = w; } }
  ctx.wStar = wStar;
  // Where on that line a prong stands `cl` from the stones, going one way (side ±1) from the
  // narrowest point.
  ctx.onJunction = (cl, side) => {
    let prev = wStar, dPrev = ctx.junction(wStar);
    for (let w = wStar; Math.abs(w - wStar) < w1 - w0 + 2; w += side * 0.005) {
      const d = ctx.junction(w);
      if (d >= cl) return dPrev === d ? w : prev + ((w - prev) * (cl - dPrev)) / (d - dPrev);
      prev = w; dPrev = d;
    }
    return prev;
  };

  const pieces = S.build(ctx);

  // The section's reach, for the band's width and the prongs' height.
  let zmin = Infinity, zmax = -Infinity, outer = 0;
  for (const p of pieces) for (let i = 0; i < p.P.length; i += 3) {
    zmin = Math.min(zmin, p.P[i + 2]); zmax = Math.max(zmax, p.P[i + 2]);
    outer = Math.max(outer, Math.hypot(p.P[i], p.P[i + 1]));
  }
  const data = {
    kind: 'eternity', format: 1, label: S.name, n, R, Rg, outer, width: zmax - zmin, zmin, zmax, posts: S.posts,
    stone: {
      cut: o.shape, pointed: POINTED.has(o.shape), centre: [0, Rg, 0], up: [0, 1, 0],
      along: [along[0], 0, along[1]], across: [acrossDir[0], 0, acrossDir[1]],
      width: W, length: L, top, bottom: -P, outline: flat,
    },
  };
  return [data, pieces];
}

/**
 * Contours round the stone at a distance d from its edge (negative inside), each as many points
 * as the outline has, along the same rays from the stone's middle: so contours at different
 * distances line up point for point, and a rail made of them is a closed tube.
 */
function contours(outline, c, W, along, acrossDir) {
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const [u, w] of outline) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
  const mid = [(u0 + u1) / 2, (w0 + w1) / 2];
  const deepest = polyDist(outline, mid);
  // Rays through the outline's own points, spread as the cut spreads its facets.
  const M = 112, dirs = [];
  for (let j = 0; j < M; j++) {
    const { p } = c.outline.at((j / M) * TAU);
    const x = p[0] * W, z = p[1] * W;
    const t = x * acrossDir[0] + z * along[0] - mid[0], w = x * acrossDir[1] + z * along[1] - mid[1];
    const l = Math.hypot(t, w) || 1;
    dirs.push([t / l, w / l]);
  }
  // Along each ray, the distance from the edge every 0.03 mm, out to 1.5 mm beyond it; any
  // contour is then read off these by interpolation.
  const step = 0.03, far = Math.max(u1 - u0, w1 - w0) + 4;
  const rays = dirs.map(([a, b]) => {
    const ds = [];
    for (let s = 0; s < far; s += step) {
      const d = polyDist(outline, [mid[0] + a * s, mid[1] + b * s]);
      ds.push(d);
      if (d > 1.5) break;
    }
    return ds;
  });
  const made = new Map();
  return (d) => {
    const dd = Math.max(d, 0.85 * deepest);
    const key = dd.toFixed(4);
    if (made.has(key)) return made.get(key);
    const ring = dirs.map(([a, b], j) => {
      const ds = rays[j];
      let i = 1;
      while (i < ds.length - 1 && ds[i] < dd) i++;
      const s = (i - 1 + clamp((dd - ds[i - 1]) / (ds[i] - ds[i - 1] || 1), 0, 1)) * step;
      return [mid[0] + a * s, mid[1] + b * s];
    });
    made.set(key, ring);
    return ring;
  };
}

// ─── Meshes ─────────────────────────────────────────────────────────────────

/** Signed volume of a closed mesh (positive when its triangles face outwards). */
function signedVolume(P, I) {
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  return v;
}

/**
 * Turns a mesh's triangles to face outwards and gives it normals: with `smooth`, from the faces
 * round each point (the whole mesh turned by its volume's sign); otherwise the normals given are
 * already right and each triangle is turned to agree with its own corners' normals.
 */
function finish(P, I, N, smooth) {
  if (smooth) {
    if (signedVolume(P, I) < 0) for (let t = 0; t < I.length; t += 3) { const x = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = x; }
    N.fill(0);
  }
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (smooth) { for (const v of [a, b, c]) { N[v] += n[0]; N[v + 1] += n[1]; N[v + 2] += n[2]; } continue; }
    let dot = 0;
    for (const v of [a, b, c]) dot += n[0] * N[v] + n[1] * N[v + 1] + n[2] * N[v + 2];
    if (dot < 0) { const x = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = x; }
  }
  if (smooth) for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return { P, N, I };
}

/**
 * A rail round the stone: the profile ([d, h] points, a closed cross-section) swept round the
 * stone's outline. Each contour is true to size at its own height and bent round the band, so
 * the bottom of a rail on the inside of the band follows the finger. With `clip`, it stops at
 * the lines between stones, where the next stone's rail meets it.
 */
function rail(ctx, profile, name, { clip = false } = {}) {
  const pts = rounded(profile);
  const M = ctx.contour(0).length, K = pts.length, edge = Math.PI / ctx.n;
  const P = new Float32Array(K * M * 3), I = new Uint32Array(K * M * 6);
  pts.forEach(([d, h], k) => {
    const ring = ctx.contour(d), r = ctx.Rg + h;
    ring.forEach(([t, w], j) => {
      const phi = clip ? clamp(Math.atan2(t, r), -edge, edge) : Math.atan2(t, r);
      P.set([r * Math.sin(phi), r * Math.cos(phi), w], (k * M + j) * 3);
    });
  });
  let q = 0;
  for (let k = 0; k < K; k++) for (let j = 0; j < M; j++) {
    const a = k * M + j, b = k * M + ((j + 1) % M), c = ((k + 1) % K) * M + ((j + 1) % M), d = ((k + 1) % K) * M + j;
    I.set([a, b, c, a, c, d], q); q += 6;
  }
  return { name, role: 'metal', ...finish(P, I, new Float32Array(P.length), true) };
}

/**
 * Places a point (t round, w across, h up: true millimetres beside a line straight out from the
 * finger at u) and a direction on the band, without bending: prongs and bars stay straight.
 */
function placer(ctx, u) {
  const phi = u / ctx.Rg, s = Math.sin(phi), cs = Math.cos(phi);
  return {
    point: ([t, w, h]) => [(ctx.Rg + h) * s + t * cs, (ctx.Rg + h) * cs - t * s, w],
    dir: ([t, w, h]) => [h * s + t * cs, h * cs - t * s, w],
  };
}

/**
 * A prong: a round wire of radius rho standing at (u, w) on the girdle, leaning lean = [dt, dw]
 * per millimetre up, from h0 (the inside of the band, its edge eased) to h1, with a rounded tip
 * `dome` high.
 */
function prong(ctx, { u, w, lean = [0, 0], h0, h1, rho, dome, name = 'prong', shared, post }) {
  const at = placer(ctx, u);
  const len = Math.hypot(lean[0], lean[1], 1), a = [lean[0] / len, lean[1] / len, 1 / len];
  // Two directions square to the prong's axis.
  let e1 = [1 - a[0] * a[0], -a[0] * a[1], -a[0] * a[2]];
  const l1 = Math.hypot(...e1); e1 = e1.map((x) => x / l1);
  const e2 = [a[1] * e1[2] - a[2] * e1[1], a[2] * e1[0] - a[0] * e1[2], a[0] * e1[1] - a[1] * e1[0]];
  const base = [lean[0] * h0, w + lean[1] * h0, h0], Lc = (h1 - h0) / a[2], ch = Math.min(0.12 * rho, 0.1);
  // The prong's side, bottom to tip: [radius, along the axis, normal out, normal along].
  const prof = [[rho - ch, 0, 0.7, -0.7], [rho, ch, 1, 0], [rho, Lc * 0.5, 1, 0], [rho, Lc, 1, 0]];
  for (let i = 1; i <= 7; i++) {
    const t = (i / 8) * (Math.PI / 2), cr = Math.cos(t), sr = Math.sin(t), nl = Math.hypot(cr / rho, sr / dome);
    prof.push([rho * cr, Lc + dome * sr, cr / rho / nl, sr / dome / nl]);
  }
  const Q = 22, rings = prof.length;
  const P = [], N = [], I = [];
  const vert = (rad, along, nr, na, th) => {
    const cth = Math.cos(th), sth = Math.sin(th);
    const local = [0, 1, 2].map((k) => base[k] + a[k] * along + rad * (cth * e1[k] + sth * e2[k]));
    const n = [0, 1, 2].map((k) => nr * (cth * e1[k] + sth * e2[k]) + na * a[k]);
    P.push(...at.point(local)); N.push(...at.dir(n));
  };
  for (const [rad, along, nr, na] of prof) for (let j = 0; j < Q; j++) vert(rad, along, nr, na, (j / Q) * TAU);
  for (let k = 0; k + 1 < rings; k++) for (let j = 0; j < Q; j++) {
    const p0 = k * Q + j, p1 = k * Q + ((j + 1) % Q), p2 = (k + 1) * Q + ((j + 1) % Q), p3 = (k + 1) * Q + j;
    I.push(p0, p1, p2, p0, p2, p3);
  }
  // The tip and the bottom, closed.
  const tip = P.length / 3; vert(0, Lc + dome, 0, 1, 0);
  for (let j = 0; j < Q; j++) I.push((rings - 1) * Q + j, (rings - 1) * Q + ((j + 1) % Q), tip);
  const b0 = P.length / 3;
  for (let j = 0; j < Q; j++) vert(rho - ch, 0, 0, -1, (j / Q) * TAU);
  const bc = P.length / 3; vert(0, 0, 0, -1, 0);
  for (let j = 0; j < Q; j++) I.push(b0 + ((j + 1) % Q), b0 + j, bc);
  const piece = { name, role: 'prong', ...finish(Float32Array.from(P), Uint32Array.from(I), Float32Array.from(N), false) };
  if (shared !== undefined) piece.shared = shared;
  if (post !== undefined) piece.post = post;
  return piece;
}

/**
 * A bar across the line between two stones (at u), from w0 to w1, h0 to h1: its cross-section a
 * rounded trapezoid `bottom` half-wide at h0 and `top` half-wide at h1 (each of these may change
 * along it: functions of w), so it can rise between the two stones' pavilions or arch over them.
 */
function bar(ctx, { u, w0, w1, h0, h1, top, bottom, name = 'bridge' }) {
  const at = placer(ctx, u);
  const fw = (x, w) => (typeof x === 'function' ? x(w) : x);
  const steps = Math.max(2, Math.ceil((w1 - w0) / 0.15));
  const P = [], N = [], I = [];
  let K = 0;
  const sections = [], mids = [];
  for (let s = 0; s <= steps; s++) {
    const w = w0 + ((w1 - w0) * s) / steps, tb = fw(bottom, w), tt = fw(top, w), hb = fw(h0, w), ht = fw(h1, w);
    const sec = rounded([[-tb, hb], [tb, hb], [tt, ht], [-tt, ht]], 3);
    K = sec.length;
    sections.push(sec.map(([t, h]) => [t, w, h]));
    mids.push((hb + ht) / 2);
  }
  // Side: normals from the cross-section's own outline.
  sections.forEach((sec, si) => sec.forEach((p, k) => {
    const a = sec[(k + K - 1) % K], b = sec[(k + 1) % K];
    let nt = b[2] - a[2], nh = -(b[0] - a[0]);
    const l = Math.hypot(nt, nh) || 1; nt /= l; nh /= l;
    // Face away from the section's middle.
    const mt = 0, mh = mids[si];
    if (nt * (p[0] - mt) + nh * (p[2] - mh) < 0) { nt = -nt; nh = -nh; }
    P.push(...at.point(p)); N.push(...at.dir([nt, 0, nh]));
  }));
  for (let s = 0; s < steps; s++) for (let k = 0; k < K; k++) {
    const a = s * K + k, b = s * K + ((k + 1) % K), c = (s + 1) * K + ((k + 1) % K), d = (s + 1) * K + k;
    I.push(a, b, c, a, c, d);
  }
  // Ends, flat.
  for (const [s, dir] of [[0, -1], [steps, 1]]) {
    const base = P.length / 3;
    sections[s].forEach((p) => { P.push(...at.point(p)); N.push(...at.dir([0, dir, 0])); });
    const mid = P.length / 3;
    P.push(...at.point([0, sections[s][0][1], mids[s]])); N.push(...at.dir([0, dir, 0]));
    for (let k = 0; k < K; k++) I.push(base + k, base + ((k + 1) % K), mid);
  }
  return { name, role: 'metal', ...finish(Float32Array.from(P), Uint32Array.from(I), Float32Array.from(N), false) };
}

/**
 * How far a bar at the bottom of the band, between two stones, has to reach round the band from
 * the line between them to overlap a rail `inside` mm inside the stones' edges by `grip` (0 when
 * the two stones' rails meet anyway): the stones close in towards the finger.
 */
const bottomReach = (ctx, w, inside, grip) => ctx.junction(w) + inside - (ctx.D / ctx.Rg) * (ctx.pitch / 2) + grip;

// ─── The three styles ───────────────────────────────────────────────────────

/** Rounded seats under each stone, a bar joining them underneath, two shared prongs between stones. */
function classic(ctx) {
  const { S, f, D, top } = ctx;
  const rimTop = -0.53 * f, h0 = S.seat[0][1], h1 = -0.53;
  // The seat's heights: from the inside of the band up to its rim, as drawn.
  const seat = S.seat.map(([d, h]) => [d * f, -D + ((h - h0) * (D + rimTop)) / (h1 - h0)]);
  const pieces = [rail(ctx, seat, 'seat')];
  const reach = (w) => Math.max(0.5 * f, bottomReach(ctx, w, 0.3 * f, 0.25 * f));
  pieces.push(bar(ctx, { u: ctx.pitch / 2, w0: ctx.wStar - 0.83 * f, w1: ctx.wStar + 0.83 * f, h0: -D, h1: -D + 0.5 * f, top: reach, bottom: reach, name: 'bar' }));
  const pr = S.prong, rho = Math.max(0.3, (pr.d / 2) * f ** 0.8);
  for (const side of [-1, 1]) {
    const w = ctx.onJunction(rho * (1 - pr.cover), side);
    pieces.push(prong(ctx, { u: ctx.pitch / 2, w, lean: [0, side * pr.lean], h0: -D, h1: top + pr.above * f, rho, dome: 0.6 * rho, shared: true, post: false }));
  }
  return pieces;
}

/** A gallery rail under each girdle and one round the inside, bars between stones, two shared posts. */
function sharedProng(ctx) {
  const { S, f, D, top } = ctx;
  const pieces = [
    rail(ctx, S.upper.map(([d, h]) => [d * f, h * f]), 'gallery'),
    rail(ctx, [[S.lower.d[0] * f, -D], [S.lower.d[1] * f, -D], [S.lower.d[1] * f, -D + S.lower.h * f], [S.lower.d[0] * f, -D + S.lower.h * f]], 'base'),
  ];
  const pr = S.prong, rho = Math.max(0.3, (pr.d / 2) * f ** 0.8);
  const ws = [-1, 1].map((side) => ctx.onJunction(rho * (1 - pr.cover), side));
  const b = S.bridge;
  pieces.push(bar(ctx, {
    u: ctx.pitch / 2, w0: ws[0], w1: ws[1], h0: b.h[0] * f, h1: b.h[1] * f,
    top: (w) => ctx.junction(w) + b.top * f, bottom: (w) => ctx.junction(w) + b.bottom * f,
  }));
  pieces.push(...bottomBar(ctx, -S.lower.d[1] * f));
  ws.forEach((w, i) => {
    const side = i ? 1 : -1, dome = 0.5 * rho;
    pieces.push(prong(ctx, { u: ctx.pitch / 2, w, lean: [0, side * pr.lean], h0: -D, h1: top + pr.post * f - dome, rho, dome, shared: true, post: true }));
  });
  return pieces;
}

/** A bar joining two stones' bottom rails, when they do not meet of themselves. */
function bottomBar(ctx, inside) {
  const { f, D } = ctx, half = 0.9 * f;
  const reach = (w) => bottomReach(ctx, w, inside, 0.25 * f);
  if (reach(ctx.wStar) <= 0.25 * f + 0.02) return [];
  const r = (w) => Math.max(0.3 * f, reach(w));
  return [bar(ctx, { u: ctx.pitch / 2, w0: ctx.wStar - half, w1: ctx.wStar + half, h0: -D, h1: -D + 0.7 * f, top: r, bottom: r, name: 'base bar' })];
}

/** Two rails, bars where the stones meet, and three posts of each stone's own. */
function threeProng(ctx) {
  const { S, f, D, top, flat, along, acrossDir } = ctx;
  const pieces = [
    rail(ctx, S.upper.map(([d, h]) => [d * f, h * f]), 'gallery'),
    rail(ctx, [[S.lower.d[0] * f, -D], [S.lower.d[1] * f, -D], [S.lower.d[1] * f, -D + S.lower.h * f], [S.lower.d[0] * f, -D + S.lower.h * f]], 'base'),
  ];
  const b = S.bridge, reach = b.reach * f;
  pieces.push(bar(ctx, {
    u: ctx.pitch / 2, w0: ctx.wStar - reach, w1: ctx.wStar + reach, h0: b.h[0] * f, h1: b.h[1] * f,
    top: (w) => ctx.junction(w) + b.top * f, bottom: (w) => ctx.junction(w) + b.bottom * f,
  }));
  pieces.push(...bottomBar(ctx, -S.lower.d[1] * f));
  // Each prong on the ray from the stone's middle towards its place, where it covers the edge as drawn.
  const { u0, u1, w0, w1 } = ctx.ext, mid = [(u0 + u1) / 2, (w0 + w1) / 2];
  // Half-sizes in the stone's own frame (across, along).
  const half = (a, sign) => {
    const d = a === 0 ? acrossDir : along;
    // Reach of the outline from the middle that way.
    let best = 0;
    for (const [u, w] of flat) best = Math.max(best, sign * ((u - mid[0]) * d[0] + (w - mid[1]) * d[1]));
    return best;
  };
  const pr = S.prong, rho = Math.max(0.3, (pr.d / 2) * f ** 0.8), dome = 0.5 * rho;
  for (const p of pr.own) {
    const ax = p.at[0] * half(0, Math.sign(p.at[0]) || 1), al = p.at[1] * half(1, Math.sign(p.at[1]) || 1);
    let dir = [ax * acrossDir[0] + al * along[0], ax * acrossDir[1] + al * along[1]];
    const l = Math.hypot(...dir) || 1; dir = [dir[0] / l, dir[1] / l];
    const cl = rho * (1 - p.cover);
    let lo = 0, hi = 4 * Math.max(u1 - u0, w1 - w0) + 1;
    for (let it = 0; it < 50; it++) { const s = (lo + hi) / 2; if (polyDist(flat, [mid[0] + dir[0] * s, mid[1] + dir[1] * s]) < cl) lo = s; else hi = s; }
    const s = (lo + hi) / 2, u = mid[0] + dir[0] * s, w = mid[1] + dir[1] * s;
    // Leaning outwards as drawn, in the stone's own frame.
    const lean = [p.lean[0] * acrossDir[0] + p.lean[1] * along[0], p.lean[0] * acrossDir[1] + p.lean[1] * along[1]];
    // Placed at its own u: straight out from the finger there.
    pieces.push(prong(ctx, { u, w, lean, h0: -D, h1: top + pr.post * f - dome, rho, dome, shared: false, post: true }));
  }
  return pieces;
}

// ─── More shapes of metal ───────────────────────────────────────────────────

/**
 * Normals that keep edges sharp: faces meeting at more than `crease` degrees get their own copy
 * of the point between them, so a block's edges stay crisp while curved faces shade smoothly.
 * P and I as built (triangles facing outwards); returns { P, N, I }.
 */
function creased(P, I, crease = 35) {
  const cosMax = Math.cos((crease * Math.PI) / 180);
  const nf = I.length / 3, FN = new Float64Array(nf * 3);
  for (let f = 0; f < nf; f++) {
    const a = I[f * 3] * 3, b = I[f * 3 + 1] * 3, c = I[f * 3 + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    FN[f * 3] = e1[1] * e2[2] - e1[2] * e2[1]; FN[f * 3 + 1] = e1[2] * e2[0] - e1[0] * e2[2]; FN[f * 3 + 2] = e1[0] * e2[1] - e1[1] * e2[0];
  }
  const nv = P.length / 3, around = Array.from({ length: nv }, () => []);
  for (let k = 0; k < I.length; k++) around[I[k]].push(k);
  const outP = [], outN = [], outI = new Uint32Array(I.length);
  for (let v = 0; v < nv; v++) {
    const groups = [];
    for (const k of around[v]) {
      const f = (k / 3) | 0, n = [FN[f * 3], FN[f * 3 + 1], FN[f * 3 + 2]], l = Math.hypot(...n);
      let g = null;
      if (l < 1e-12) g = groups[0] ?? null;
      else g = groups.find((x) => x.unit && (x.unit[0] * n[0] + x.unit[1] * n[1] + x.unit[2] * n[2]) / l >= cosMax) ?? null;
      if (!g) { g = { unit: l < 1e-12 ? null : n.map((x) => x / l), sum: [0, 0, 0], corners: [] }; groups.push(g); }
      if (!g.unit && l >= 1e-12) g.unit = n.map((x) => x / l);
      g.sum[0] += n[0]; g.sum[1] += n[1]; g.sum[2] += n[2];
      g.corners.push(k);
    }
    for (const g of groups) {
      const id = outP.length / 3, l = Math.hypot(...g.sum) || 1;
      outP.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      outN.push(g.sum[0] / l, g.sum[1] / l, g.sum[2] / l);
      for (const k of g.corners) outI[k] = id;
    }
  }
  return { P: Float32Array.from(outP), N: Float32Array.from(outN), I: outI };
}

/** Turns a closed mesh's triangles outwards (by its volume's sign) and gives it creased normals. */
function solid(name, role, P, I, crease) {
  const Pf = Float32Array.from(P), If = Uint32Array.from(I);
  if (signedVolume(Pf, If) < 0) for (let t = 0; t < If.length; t += 3) { const x = If[t + 1]; If[t + 1] = If[t + 2]; If[t + 2] = x; }
  return { name, role, ...creased(Pf, If, crease) };
}

/** Bends a point given flat (u round the band at the girdle, w across, h up) round the band. */
const bent = (ctx, u, w, h) => { const r = ctx.Rg + h, phi = u / ctx.Rg; return [r * Math.sin(phi), r * Math.cos(phi), w]; };

/**
 * A strip round the band, through this stone's share of it (from the line before the stone to
 * the line after, where the next stone's strip carries on): `poly` its cross-section, [w, h].
 */
function strip(ctx, poly, name = 'strip') {
  const K = poly.length, steps = 24, half = ctx.pitch / 2, P = [], I = [];
  for (let s = 0; s <= steps; s++) for (const [w, h] of poly) P.push(...bent(ctx, -half + (2 * half * s) / steps, w, h));
  for (let s = 0; s < steps; s++) for (let k = 0; k < K; k++) {
    const a = s * K + k, b = s * K + ((k + 1) % K), c = (s + 1) * K + ((k + 1) % K), d = (s + 1) * K + k;
    I.push(a, b, c, a, c, d);
  }
  const cw = poly.reduce((x, p) => x + p[0], 0) / K, ch = poly.reduce((x, p) => x + p[1], 0) / K;
  for (const s of [0, steps]) {
    const m = P.length / 3;
    P.push(...bent(ctx, -half + (2 * half * s) / steps, cw, ch));
    // Each end turned to face out of the strip.
    for (let k = 0; k < K; k++) I.push(...(s ? [s * K + k, s * K + ((k + 1) % K), m] : [(k + 1) % K, k, m]));
  }
  return solid(name, 'metal', P, I, 40);
}

/** A round wire of radius rho along a path of flat points [u, w, h], its ends cut square. */
function tube(ctx, path, rho, name = 'wire') {
  const Q = 18, P = [], I = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let normal = null;
  path.forEach((p, k) => {
    const tan = unit(sub(path[Math.min(k + 1, path.length - 1)], path[Math.max(k - 1, 0)]));
    // A frame carried along the path without twisting.
    if (!normal) normal = unit(cross(tan, Math.abs(tan[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    else { const d = normal[0] * tan[0] + normal[1] * tan[1] + normal[2] * tan[2]; normal = unit([normal[0] - d * tan[0], normal[1] - d * tan[1], normal[2] - d * tan[2]]); }
    const bi = cross(tan, normal);
    for (let j = 0; j < Q; j++) {
      const a = (j / Q) * TAU, c = Math.cos(a) * rho, s = Math.sin(a) * rho;
      P.push(...bent(ctx, p[0] + normal[0] * c + bi[0] * s, p[1] + normal[1] * c + bi[1] * s, p[2] + normal[2] * c + bi[2] * s));
    }
  });
  for (let k = 0; k + 1 < path.length; k++) for (let j = 0; j < Q; j++) {
    const a = k * Q + j, b = k * Q + ((j + 1) % Q), c = (k + 1) * Q + ((j + 1) % Q), d = (k + 1) * Q + j;
    I.push(a, b, c, a, c, d);
  }
  for (const k of [0, path.length - 1]) {
    const m = P.length / 3;
    P.push(...bent(ctx, ...path[k]));
    for (let j = 0; j < Q; j++) I.push(...(k ? [k * Q + j, k * Q + ((j + 1) % Q), m] : [(j + 1) % Q, j, m]));
  }
  return solid(name, 'metal', P, I, 50);
}

/**
 * A block of metal round one stone, filling its share of the band from `bottom` up to a top
 * surface `top(u, w)` (flat millimetres; u = 0 at the stone's middle), out to the lines between
 * stones and `half` either side of the stone across the band, with the stone's seat cut into it.
 *
 * Rays go out from the stone's middle; along each the cross-section is the seat (`seat`, [d, h]
 * from the bottom up, d from the stone's edge as the rails have it) as far as it is under the
 * top surface, the top surface out to the block's edge, the edge down to the bottom and the
 * bottom back in. With `floor` the seat's lowest point is the edge of a floor across the middle;
 * otherwise the seat reaches the bottom and leaves a hole under the stone. `steps` lists where the
 * top jumps up or down: { u: [|u|, ...], w: [|w - middle|, ...] }.
 */
function seatBlock(ctx, { seat, top, bottom, half, floor = false, steps = {}, name = 'block' }) {
  const { flatT, Rg, n } = ctx;
  let t0 = Infinity, t1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const [t, w] of flatT) { t0 = Math.min(t0, t); t1 = Math.max(t1, t); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
  const mid = [(t0 + t1) / 2, (w0 + w1) / 2], deepest = polyDist(flatT, mid);
  const T0 = Rg * Math.tan(Math.PI / n), wc = ctx.mw;
  // Rays all round, and through the block's corners so that they stay square.
  const angles = [];
  for (let j = 0; j < 168; j++) angles.push((j / 168) * TAU - Math.PI);
  for (const [ct, cw] of [[T0, wc + half], [-T0, wc + half], [T0, wc - half], [-T0, wc - half]]) angles.push(Math.atan2(cw - mid[1], ct - mid[0]));
  angles.sort((a, b) => a - b);
  const rays = angles.filter((a, i) => i === 0 || a - angles[i - 1] > 1e-4);
  const K = 22, step = 0.02;
  const lerp = (a, b, x) => a + (b - a) * x;
  const at = (phi, w, h) => [(Rg + h) * Math.sin(phi), (Rg + h) * Math.cos(phi), w];
  const pts = (seat.at(-1)[1] < 3 ? [...seat, [seat.at(-1)[0], 3]] : seat);
  const rings = rays.map((a) => {
    const dir = [Math.cos(a), Math.sin(a)];
    // Distance from the stone's edge along the ray, every `step`.
    const ds = [];
    for (let s = 0; s < 40; s += step) { const d = polyDist(flatT, [mid[0] + dir[0] * s, mid[1] + dir[1] * s]); ds.push(d); if (d > 0.3) break; }
    const sAt = (d) => {
      const dd = Math.max(d, 0.85 * deepest);
      let i = 1;
      while (i < ds.length - 1 && ds[i] < dd) i++;
      return (i - 1 + clamp((dd - ds[i - 1]) / (ds[i] - ds[i - 1] || 1), 0, 1)) * step;
    };
    // A seat point: [phi, w, h].
    const seatAt = (d, h) => { const s = sAt(d), t = mid[0] + dir[0] * s, w = mid[1] + dir[1] * s; return [Math.atan2(t, Rg + h), w, h]; };
    const over = (q) => q[2] - top(Rg * q[0], q[1]);
    // The seat up to where it meets the top.
    const inner = [seatAt(...pts[0])];
    for (let k = 1; k < pts.length; k++) {
      const q = seatAt(...pts[k]);
      if (over(q) <= 0) { inner.push(q); continue; }
      let lo = 0, hi = 1;
      for (let it = 0; it < 30; it++) {
        const x = (lo + hi) / 2, m = seatAt(lerp(pts[k - 1][0], pts[k][0], x), lerp(pts[k - 1][1], pts[k][1], x));
        if (over(m) <= 0) lo = x; else hi = x;
      }
      inner.push(seatAt(lerp(pts[k - 1][0], pts[k][0], lo), lerp(pts[k - 1][1], pts[k][1], lo)));
      break;
    }
    while (inner.length < pts.length) inner.push(inner.at(-1));
    // Where the ray leaves the block (kept at the same angle round the band at every height).
    let sb = Infinity;
    if (dir[0] > 1e-9) sb = Math.min(sb, (T0 - mid[0]) / dir[0]);
    if (dir[0] < -1e-9) sb = Math.min(sb, (-T0 - mid[0]) / dir[0]);
    if (dir[1] > 1e-9) sb = Math.min(sb, (wc + half - mid[1]) / dir[1]);
    if (dir[1] < -1e-9) sb = Math.min(sb, (wc - half - mid[1]) / dir[1]);
    const E = inner.at(-1), B = [Math.atan2(mid[0] + dir[0] * sb, Rg), mid[1] + dir[1] * sb];
    const topAt = (x) => { const phi = lerp(E[0], B[0], x), w = lerp(E[1], B[1], x); return [phi, w, top(Rg * phi, w)]; };
    // Where the ray crosses each line the top steps at (|u| or |w - mw| = a), the top on both
    // sides of the step at the same point, so its side stands straight; a line the ray does not
    // reach is at its end, one it is already past at its start. The rest spread evenly between.
    const cross = (from, to, a) => {
      const f = Math.abs(from), t = Math.abs(to);
      if ((f < a) === (t < a)) return f < a ? 1 : 0;
      const sg = Math.sign(to) || Math.sign(from) || 1;
      return clamp((sg * a - from) / (to - from), 0, 1);
    };
    const cuts = [
      ...(steps.u ?? []).map((a) => cross(Rg * E[0], Rg * B[0], a)),
      ...(steps.w ?? []).map((a) => cross(E[1] - wc, B[1] - wc, a)),
    ].sort((a, b) => a - b);
    const per = Math.max(2, Math.floor(K / (cuts.length + 1)));
    const surface = [];
    let x0 = 0;
    [...cuts, 1].forEach((x1, i) => {
      for (let k = 0; k < per; k++) surface.push(topAt(lerp(x0, x1, k / per)));
      const [phi, w] = topAt(x1);
      surface.push([phi, w, topAt(Math.max(0, x1 - 1e-7))[2]]);
      if (i < cuts.length) surface.push([phi, w, topAt(Math.min(1, x1 + 1e-7))[2]]);
      x0 = x1;
    });
    surface.reverse();
    const midPhi = Math.atan2(mid[0], Rg + bottom);
    const ring = [];
    if (floor) ring.push([midPhi, mid[1], bottom]);
    ring.push([B[0], B[1], bottom], ...surface, ...inner.reverse());
    if (floor) ring.push([Math.atan2(mid[0], Rg + pts[0][1]), mid[1], pts[0][1]]);
    return ring;
  });
  const J = rings.length, Q = rings[0].length, P = [], I = [];
  for (const ring of rings) for (const q of ring) P.push(...at(...q));
  for (let j = 0; j < J; j++) for (let q = 0; q < Q; q++) {
    const a = j * Q + q, b = j * Q + ((q + 1) % Q), c = ((j + 1) % J) * Q + ((q + 1) % Q), d = ((j + 1) % J) * Q + q;
    I.push(a, b, c, a, c, d);
  }
  return solid(name, 'metal', P, I, 35);
}

/** A profile as drawn: [d, h] made to this stone's size (d with the stone, h by ctx.hs). */
const drawn = (ctx, pts) => pts.map(([d, h]) => [d * ctx.f, ctx.hs(h)]);
/** A prong's radius for a diameter as drawn: thicker in proportion for small stones. */
const radius = (ctx, d, least = 0.3) => Math.max(least, (d / 2) * ctx.f ** 0.8);

// ─── The eight round settings ───────────────────────────────────────────────

/** Cone seats, a strip round the inside, two tall shared prongs between stones. */
function basket(ctx) {
  const { S, f, D, top, Hw, mw } = ctx;
  const st = S.strip, w1 = st.half * Hw, w0 = w1 - st.taper * f, h1 = -D + st.thick * f;
  const pieces = [rail(ctx, drawn(ctx, S.seat), 'seat'), strip(ctx, [[mw - w0, -D], [mw + w0, -D], [mw + w1, h1], [mw - w1, h1]])];
  const pr = S.prong, rho = radius(ctx, pr.d), dome = 0.5 * rho;
  for (const side of [-1, 1]) {
    const w = ctx.onJunction(rho * (1 - pr.cover), side);
    pieces.push(prong(ctx, { u: ctx.pitch / 2, w, lean: [0, side * pr.lean], h0: -D, h1: top + pr.post * f - dome, rho, dome, shared: true, post: true }));
  }
  return pieces;
}

/** Cup seats and one tall prong between every two stones, where they come closest. */
function singleProng(ctx) {
  const { S, f, D, top } = ctx;
  const rho = radius(ctx, S.prong.d, 0.25), dome = 0.5 * rho;
  return [
    rail(ctx, drawn(ctx, S.seat), 'seat'),
    prong(ctx, { u: ctx.pitch / 2, w: ctx.wStar, h0: -D, h1: top + S.prong.post * f - dome, rho, dome, shared: true, post: true }),
  ];
}

/** Cup seats and an arched bar across the band between every two stones. */
function barSet(ctx) {
  const { S, f, D, Hw } = ctx;
  const b = S.bar, arch = b.arch, reach = arch.at(-1)[0] * Hw;
  // The arch's height at w (from the narrowest point between the stones).
  const archAt = (w) => {
    const x = Math.min(Math.abs(w - ctx.wStar) / Hw, arch.at(-1)[0]);
    let k = 1;
    while (k < arch.length - 1 && arch[k][0] < x) k++;
    const [xa, ha] = arch[k - 1], [xb, hb] = arch[k];
    return ctx.hs(ha + ((hb - ha) * (x - xa)) / (xb - xa || 1));
  };
  const near = ctx.junction(ctx.wStar);
  return [
    rail(ctx, drawn(ctx, S.seat), 'seat'),
    bar(ctx, { u: ctx.pitch / 2, w0: ctx.wStar - reach, w1: ctx.wStar + reach, h0: -D, h1: archAt, top: near + b.over * f, bottom: near + b.foot * f, name: 'bar' }),
  ];
}

/** A wire down each side dipping under every stone, prongs between stones, a ring under each. */
function uProng(ctx) {
  const { S, f, D, top, pitch } = ctx;
  const pr = S.prong, rho = radius(ctx, pr.d, 0.22), dome = 0.6 * rho, rw = radius(ctx, S.wire.d, 0.22);
  const hc = S.wire.centre * f, deep = hc + D - rw;
  const g = S.ring;
  const pieces = [rail(ctx, [[g.inner * f, -D], [g.outer * f, -D], [g.outer * f, -D + g.thick * f], [g.inner * f, -D + g.thick * f]], 'ring')];
  for (const side of [-1, 1]) {
    const w = ctx.onJunction(rho * (1 - pr.cover), side), path = [];
    for (let k = 0; k <= 40; k++) { const a = Math.PI * (1 + k / 40); path.push([(pitch / 2) * Math.cos(a), w, hc + deep * Math.sin(a)]); }
    pieces.push(tube(ctx, path, rw, 'wire'));
    pieces.push(prong(ctx, { u: pitch / 2, w, h0: hc - 2 * rw, h1: top + pr.post * f - dome, rho, dome, shared: true, post: true }));
  }
  return pieces;
}

/** Each stone in an open box: posts at its corners, U cuts in its four sides, a hole beneath. */
function box(ctx) {
  const { S, f, D, Hw, mw, pitch } = ctx;
  const bx = S.box, half = Hw + bx.margin * f;
  // Where the posts begin, and the U cut into the long sides and the ends.
  const uP = pitch / 2 - bx.post[0] * f, wP = half - bx.post[1] * f, postTop = bx.top * f;
  const cut = (x, a, { mid, deep }) => ctx.hs(mid) - deep * f * Math.sqrt(Math.max(0, 1 - (x / a) ** 2));
  const top = (u, w) => {
    const inU = Math.abs(u) < uP, inW = Math.abs(w - mw) < wP;
    let h = postTop;
    if (inU) h = Math.min(h, cut(u, uP, bx.side));
    if (inW) h = Math.min(h, cut(w - mw, wP, bx.end));
    return h;
  };
  return [seatBlock(ctx, { seat: drawn(ctx, S.seat), top, bottom: -D, half, steps: { u: [uP], w: [wP] }, name: 'box' })];
}

/** The stones sunk into a solid band, four small claws each, a U cut in the sides under each. */
function uCut(ctx) {
  const { S, f, D, Hu, Hw, mw, pitch } = ctx;
  const half = Hw + S.block.margin * f, base = ctx.hs(S.block.top);
  const cl = S.claw, cu = cl.from[0] * Hu, cw = cl.from[1] * Hw, cEnd = pitch / 2 - cl.slot * f;
  const sc = S.scallop, su = sc.width * Hu;
  const top = (u, w) => {
    const au = Math.abs(u), aw = Math.abs(w - mw);
    let h = base;
    if (au >= cu && au <= cEnd && aw >= cw) h = cl.high * f - (cl.high - cl.low) * f * clamp((aw - cw) / (half - cw || 1), 0, 1);
    if (au < su) h = Math.min(h, sc.mid * f - sc.deep * f * Math.sqrt(1 - (au / su) ** 2));
    return h;
  };
  return [seatBlock(ctx, { seat: drawn(ctx, S.seat), top, bottom: -D, half, floor: true, steps: { u: [cu, su, cEnd], w: [cw] }, name: 'band' })];
}

/** The stones sunk between raised edges, through holes beneath, two beads between stones. */
function beadChannel(ctx) {
  const { S, f, D, top: crown, Hw, mw } = ctx;
  const rim = S.rim, half = Hw + rim.at(-1)[0] * f;
  const top = (u, w) => {
    const x = (Math.abs(w - mw) - Hw) / f;
    if (x <= rim[0][0]) return ctx.hs(rim[0][1]);
    let k = 1;
    while (k < rim.length - 1 && rim[k][0] < x) k++;
    const [xa, ha] = rim[k - 1], [xb, hb] = rim[k];
    const h = ha + ((hb - ha) * clamp((x - xa) / (xb - xa || 1), 0, 1));
    return h < 0 ? ctx.hs(h) : h * f;
  };
  const pieces = [seatBlock(ctx, { seat: drawn(ctx, S.seat), top, bottom: -D, half, name: 'channel' })];
  const bd = S.bead, rho = radius(ctx, bd.d, 0.25);
  for (const side of [-1, 1]) {
    const w = ctx.onJunction(rho * (1 - bd.cover), side);
    pieces.push(prong(ctx, { u: ctx.pitch / 2, w, h0: ctx.hs(rim[0][1]) - 0.3 * f, h1: Math.min(bd.centre * f, crown), rho, dome: rho, name: 'bead', shared: true, post: false }));
  }
  return pieces;
}

/** A rim round each stone (rims cut off where they meet), a ring round the inside, posts between. */
function bezel(ctx) {
  const { S, f, D, Hw, pitch } = ctx;
  const p = S.post, reach = p.reach * Hw, near = (w) => ctx.junction(w);
  return [
    rail(ctx, drawn(ctx, S.rim), 'rim', { clip: true }),
    rail(ctx, drawn(ctx, S.base), 'base', { clip: true }),
    bar(ctx, {
      u: pitch / 2, w0: ctx.wStar - reach, w1: ctx.wStar + reach, h0: -D, h1: ctx.hs(p.top),
      top: (w) => Math.min(p.head * f, near(w) + 0.3 * f), bottom: (w) => Math.min(p.foot * f, near(w) + 0.6 * f), name: 'post',
    }),
  ];
}
