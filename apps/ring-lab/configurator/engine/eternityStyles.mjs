/**
 * Eternity bands the engine makes itself, from measurements: no CAD file. Three styles, each
 * measured from a band our designers drew (a round, a cushion and a heart band) and made again
 * here for any stone shape, stone size, direction and ring size:
 *
 *  - Classic two-prong: each stone on a rounded seat, open underneath; two prongs between every
 *    two stones, shared by both (from the 3.9 mm round band).
 *  - Shared prong: an open gallery, a rail under each stone's girdle and one round the inside,
 *    joined between stones; tall prongs between every two stones, shared by both (from the
 *    6 × 4 mm cushion band).
 *  - Three-prong heart: each stone held by three prongs of its own, one at its point and two at
 *    its top, over two rails like the shared prong's (from the 8.9 mm heart band).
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
 * [d, h]: d from the stone's edge (negative inside it), h from the girdle.
 */
const STYLES = {
  'classic-two-prong': {
    name: 'Classic two-prong', shape: 'round', note: 'Two prongs shared by every two stones, on rounded seats',
    stone: 3.9 * 3.9, ref: 3.9, gap: 0.2, below: 0.31, posts: false,
    // The seat under each stone: a ring round its pavilion, open underneath, rounded outside.
    seat: [[-0.89, -2.05], [-0.89, -1.3], [-0.72, -1.1], [-0.55, -0.9], [-0.4, -0.72], [-0.28, -0.58], [-0.17, -0.53], [-0.06, -0.6],
      [0.01, -0.8], [0.07, -1.05], [0.08, -1.28], [0.06, -1.5], [0, -1.7], [-0.08, -1.86], [-0.18, -1.98], [-0.3, -2.05]],
    prong: { d: 1.34, cover: 0.43, lean: 0.06, above: 0.06 },
  },
  'shared-prong': {
    name: 'Shared prong', shape: 'cushion', note: 'Tall prongs shared by every two stones, over an open gallery',
    stone: 4 * 6, ref: Math.sqrt(24), gap: 0.18, below: 1.46, posts: true,
    // The rail under the girdle, sloping in under the pavilion, and the rail round the inside.
    upper: [[-0.73, -1.4], [-0.05, -1.4], [-0.02, -1.25], [-0.02, -0.4], [-0.06, -0.29], [-0.2, -0.3], [-0.36, -0.42], [-0.5, -0.75]],
    lower: { d: [-0.95, -0.33], h: 0.75 },
    bridge: { h: [-1.34, -0.27], top: 0.18, bottom: 0.53 },
    prong: { d: 1.21, cover: 0.28, lean: 0.09, post: 1.05 },
  },
  'three-prong-heart': {
    name: 'Three-prong heart', shape: 'heart', note: 'Three prongs to each stone: one at its point, two at its top',
    stone: 8.62 * 7.85, ref: Math.sqrt(8.62 * 7.85), gap: 0.15, below: 0.31, posts: true,
    upper: [[-0.95, -2.26], [-0.1, -2.26], [-0.05, -2.1], [-0.04, -0.45], [-0.1, -0.3], [-0.3, -0.32], [-0.5, -0.5], [-0.7, -1.2]],
    lower: { d: [-1.5, -0.8], h: 1 },
    bridge: { h: [-1.5, -0.4], top: 0.2, bottom: 0.6, reach: 0.9 },
    // Where each prong stands on the stone: towards (across, along) of its half-size, as drawn.
    prong: { d: 1.19, post: 1.19, own: [{ at: [0, 1], cover: 0.85, lean: [0, 0.22] }, { at: [0.81, -0.955], cover: 0.58, lean: [-0.07, -0.2] }, { at: [-0.81, -0.955], cover: 0.58, lean: [0.07, -0.2] }] },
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

  const pieces = (S === STYLES['classic-two-prong'] ? classic : S === STYLES['shared-prong'] ? sharedProng : threeProng)(ctx);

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
 * the bottom of a rail on the inside of the band follows the finger.
 */
function rail(ctx, profile, name) {
  const pts = rounded(profile);
  const M = ctx.contour(0).length, K = pts.length;
  const P = new Float32Array(K * M * 3), I = new Uint32Array(K * M * 6);
  pts.forEach(([d, h], k) => {
    const ring = ctx.contour(d), r = ctx.Rg + h;
    ring.forEach(([t, w], j) => {
      const phi = Math.atan2(t, r);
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
 * rounded trapezoid `bottom` half-wide at h0 and `top` half-wide at h1 (each may change along
 * it: functions of w), so it can rise between the two stones' pavilions.
 */
function bar(ctx, { u, w0, w1, h0, h1, top, bottom, name = 'bridge' }) {
  const at = placer(ctx, u);
  const fw = (x, w) => (typeof x === 'function' ? x(w) : x);
  const steps = Math.max(2, Math.ceil((w1 - w0) / 0.15));
  const P = [], N = [], I = [];
  let K = 0;
  const sections = [];
  for (let s = 0; s <= steps; s++) {
    const w = w0 + ((w1 - w0) * s) / steps, tb = fw(bottom, w), tt = fw(top, w);
    const sec = rounded([[-tb, h0], [tb, h0], [tt, h1], [-tt, h1]], 3);
    K = sec.length;
    sections.push(sec.map(([t, h]) => [t, w, h]));
  }
  // Side: normals from the cross-section's own outline.
  for (const sec of sections) sec.forEach((p, k) => {
    const a = sec[(k + K - 1) % K], b = sec[(k + 1) % K];
    let nt = b[2] - a[2], nh = -(b[0] - a[0]);
    const l = Math.hypot(nt, nh) || 1; nt /= l; nh /= l;
    // Face away from the section's middle.
    const mt = 0, mh = (h0 + h1) / 2;
    if (nt * (p[0] - mt) + nh * (p[2] - mh) < 0) { nt = -nt; nh = -nh; }
    P.push(...at.point(p)); N.push(...at.dir([nt, 0, nh]));
  });
  for (let s = 0; s < steps; s++) for (let k = 0; k < K; k++) {
    const a = s * K + k, b = s * K + ((k + 1) % K), c = (s + 1) * K + ((k + 1) % K), d = (s + 1) * K + k;
    I.push(a, b, c, a, c, d);
  }
  // Ends, flat.
  for (const [s, dir] of [[0, -1], [steps, 1]]) {
    const base = P.length / 3;
    sections[s].forEach((p) => { P.push(...at.point(p)); N.push(...at.dir([0, dir, 0])); });
    const mid = P.length / 3;
    P.push(...at.point([0, sections[s][0][1], (h0 + h1) / 2])); N.push(...at.dir([0, dir, 0]));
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
