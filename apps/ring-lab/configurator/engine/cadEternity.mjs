/**
 * Eternity bands made from a designer's CAD file. One file is one style: its own metal, copied to
 * every stone shape, every stone size and every ring size.
 *
 * The file is read once by src/eternityCore.mjs, which keeps one stone's share of the band (its
 * "section": the stone's seat, the rails under it and its prongs) as eternity.json and
 * eternity.b64.txt. Here the section is laid flat (u round the band, w across the finger, h up
 * from the stone's girdle), fitted to the new stone and bent round the new finger size:
 *
 *  - across the finger (w) and up (h) the section is stretched so that the stone's footprint and
 *    depth become the new stone's, and anything beyond them keeps its distance from the stone
 *    (scaled with the stone's size);
 *  - round the band (u) the seat is stretched to the new stone and the metal between stones to
 *    the new gap, so neighbouring sections still meet exactly;
 *  - prongs are moved whole, not stretched: a prong shared by two stones stays on the line
 *    between them and slides along it until it covers the new stone's edge as much as it covered
 *    the old one's; a stone's own prong (at a heart's point, say) keeps its place round the
 *    stone;
 *  - the stones are as many as fit at the designer's spacing, never closer.
 *
 * Designers leave long posts on the prongs for the setter, who bends them over the stones and
 * files them round. Pictures show the band finished (`finished: true`): each post ends half the
 * crown's height above the stone's girdle in a rounded tip. The maker pack keeps the posts
 * (`finished: false`), and the metal's weight is always the weight cast, posts and all.
 *
 * Built like eternity.mjs's bands (parts, stones, specs, frame), so the stage, pricing and the
 * maker pack take one as they take any eternity band. Axes as in geometry.mjs: finger along z,
 * band in the x-y plane, φ measured from the top.
 */
import { cut, caratsOf } from './cuts.mjs';
import { decodeMesh } from './meshDecode.mjs';
import { GEMS, gramsOf, metalLabel, euToDiameter, KARATS, RING_METALS } from './materials.mjs';
import { ETERNITY_SHAPES, ORIENTATIONS, POINTED } from './eternity.mjs';

const TAU = 2 * Math.PI;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/** Shapes a style can be made in (every eternity cut). */
export const CAD_ETERNITY_SHAPES = ETERNITY_SHAPES;
/** Ring sizes (EU: the inside's length round, mm), as the other bands. */
export const CAD_ETERNITY_SIZES = { min: 41, max: 76 };
export const DEFAULT_CAD_ETERNITY = { shape: null, stoneSize: null, orientation: null, metal: 'white', karat: '14k', size: 52, stoneColour: 'diamond', finished: true };

// ─── Loading ────────────────────────────────────────────────────────────────

/** Loads a style from a base URL (browser: read = (name) => fetch(base + name)) or a custom reader. */
export async function loadEternityStyle(read = (name) => fetch(name)) {
  const [data, b64] = await Promise.all([read('eternity.json').then((r) => r.json()), read('eternity.b64.txt').then((r) => r.text())]);
  const bytes = typeof atob === 'function' ? Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0)) : new Uint8Array(Buffer.from(b64.trim(), 'base64'));
  return eternityStyle(data, bytes);
}

/** A style from eternity.json's content and the mesh bytes (eternity.b64.txt decoded). */
export async function eternityStyle(data, bytes) {
  if (data?.kind !== 'eternity' || data.format !== 1) throw new Error('not an eternity style');
  const st = data.stone;
  if (!(st?.width > 0 && st.length > 0 && st.top > 0 && st.bottom < 0 && data.n >= 3 && data.R > 0 && data.Rg > data.R)) {
    throw new Error('this eternity style is damaged; convert its design again');
  }
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const pieces = await Promise.all(data.pieces.map(async (p) => {
    const m = await decodeMesh(p.mesh, buffer);
    return { name: p.name, role: p.role, P: m.positions, N: m.normals, I: m.index };
  }));
  return prepare(data, pieces);
}

// ─── Flat plane helpers ─────────────────────────────────────────────────────

/** Signed distance from point p to a closed polygon (positive outside). */
export function polyDist(poly, p) {
  let best = Infinity, inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const t = clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey || 1), 0, 1);
    best = Math.min(best, Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t));
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * ex) / (ey || 1e-12)) inside = !inside;
  }
  return inside ? -best : best;
}

/** A polygon's extent: middle, and how far it reaches each way from the middle. */
function extent(poly) {
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const [u, w] of poly) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
  const mu = (u0 + u1) / 2, mw = (w0 + w1) / 2;
  return { mu, mw, aPlus: u1 - mu, aMinus: mu - u0, xPlus: w1 - mw, xMinus: mw - w0 };
}

/**
 * Stretches [0, X] onto [0, Y] evenly, then eases from that stretch to `out` over the next `d`
 * millimetres and carries on at `out`: beyond the stone, things keep their distance from it.
 * Returns [value, slope].
 */
function ramp(x, X, Y, out, d) {
  const s = Y / X;
  if (x <= X) return [s * x, s];
  const t = x - X;
  if (t < d) return [Y + s * t + ((out - s) * t * t) / (2 * d), s + ((out - s) * t) / d];
  return [Y + ((s + out) * d) / 2 + out * (t - d), out];
}
/** ramp() on both sides of 0, with each side's own reach. */
const ramp2 = (x, plus, minus, out, d) => {
  if (x >= 0) return ramp(x, plus[0], plus[1], out, d);
  const [v, s] = ramp(-x, minus[0], minus[1], out, d);
  return [-v, s];
};

// ─── The section, prepared once per style ───────────────────────────────────

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Turns a point or direction about the finger axis so that its angle from the top grows by t. */
const turnBy = (v, t) => [v[0] * Math.cos(t) + v[1] * Math.sin(t), -v[0] * Math.sin(t) + v[1] * Math.cos(t), v[2]];

/** Centre, main direction and elongation (main spread ÷ the other two) of a cloud of points. */
function principal(P) {
  const n = P.length / 3, c = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) c[k] += P[i * 3 + k] / n;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const d = [P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (d[a] * d[b]) / n;
  }
  let v = [0.3, 1, 0.2];
  for (let it = 0; it < 100; it++) {
    const w = C.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
    const l = Math.hypot(...w) || 1;
    v = w.map((x) => x / l);
  }
  const l1 = C.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]).reduce((s, x, k) => s + x * v[k], 0);
  const rest = (C[0][0] + C[1][1] + C[2][2] - l1) / 2;
  return { c, v, elong: Math.sqrt(l1 / Math.max(rest, 1e-9)) };
}

/**
 * Whether a prong is a setter's post: a long straight piece rising well above the stones (the
 * designer leaves it long; the setter bends it over the stone and files it round).
 */
function isPost(p, sec) {
  const st = sec.stone;
  const n = p.P.length / 3;
  let rmax = 0, top = 0;
  for (let i = 0; i < n; i++) { const r = Math.hypot(p.P[i * 3], p.P[i * 3 + 1]); if (r > rmax) { rmax = r; top = i; } }
  if (rmax - (sec.Rg + st.top) < 0.3) return false;
  const { c, v, elong } = principal(p.P);
  if (elong < 3.5) return false;
  // Rising from the band towards the stone it holds (this cell's or a neighbour's).
  const step = TAU / sec.n;
  const tip = [p.P[top * 3], p.P[top * 3 + 1], p.P[top * 3 + 2]];
  const up = [-1, 0, 1].map((j) => ({ c: turnBy(st.centre, j * step), u: turnBy(st.up, j * step) })).reduce((b, q) => (dist3(q.c, tip) < dist3(b.c, tip) ? q : b)).u;
  const rl = Math.hypot(c[0], c[1]) || 1;
  const d = (v[0] * c[0] + v[1] * c[1]) / rl < 0 ? v.map((x) => -x) : v;
  return d[0] * up[0] + d[1] * up[1] + d[2] * up[2] >= 0.3;
}

const smooth = (t) => t * t * (3 - 2 * t);

/**
 * A setter's post shown finished, in the band's flat coordinates (F: u, w, h; N: normals round,
 * out, across), as the setter leaves it: standing over the girdle where it holds the stone (a
 * stone's own prong leaning in until half of it covers the stone's edge), cut half the crown's
 * height above the girdle and rounded over. `hold(point)` gives where the post should end.
 */
function finishFlat(F, N, hCut, hold) {
  const n = F.length / 3;
  const pts = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pts[i * 3] = F[i * 3]; pts[i * 3 + 1] = F[i * 3 + 2]; pts[i * 3 + 2] = F[i * 3 + 1]; }
  const { c, v } = principal(pts); // in (u, h, w)
  const d = v[1] < 0 ? v.map((x) => -x) : v;
  if (d[1] < 0.3) return null;
  // The post's line at height h (u, w).
  const axis = (h) => [c[0] + (d[0] * (h - c[1])) / d[1], c[2] + (d[2] * (h - c[1])) / d[1]];
  // Its radius: the widest of it above the cut, across its line.
  let rho = 0, above = 0;
  for (let i = 0; i < n; i++) {
    const h = F[i * 3 + 2];
    if (h <= hCut) continue;
    const a = axis(h);
    rho = Math.max(rho, Math.hypot(F[i * 3] - a[0], F[i * 3 + 1] - a[1]));
    above++;
  }
  if (above < 6 || rho <= 0) return null;
  const target = hold(axis(0), rho);
  const dome = rho * 0.62;
  const G = Float32Array.from(F), H = Float32Array.from(N);
  for (let i = 0; i < n; i++) {
    const h = F[i * 3 + 2];
    if (h <= 0) continue;
    if (h <= hCut) {
      // Between the girdle and the cut it bends smoothly to stand over the girdle.
      const s = smooth(h / hCut), b = axis(h);
      G[i * 3] = F[i * 3] + (target[0] - b[0]) * s;
      G[i * 3 + 1] = F[i * 3 + 1] + (target[1] - b[1]) * s;
      continue;
    }
    // Above the cut: a squashed half-ball on the cut.
    const b = axis(h);
    const q = [F[i * 3] - b[0], F[i * 3 + 1] - b[1]];
    const ql = Math.hypot(q[0], q[1]), qn = Math.min(ql / rho, 1);
    const lift = dome * Math.sqrt(1 - qn * qn);
    G[i * 3] = target[0] + q[0]; G[i * 3 + 1] = target[1] + q[1]; G[i * 3 + 2] = hCut + lift;
    // Normal: across ∝ q / rho², up ∝ lift / dome² (N is round, out, across).
    const k = ql > 1e-6 ? qn / rho / ql : 0, up = lift / (dome * dome);
    const nu = q[0] * k, nw = q[1] * k, L = Math.hypot(nu, up, nw);
    if (L < 1e-9) { H[i * 3] = 0; H[i * 3 + 1] = 1; H[i * 3 + 2] = 0; continue; }
    H[i * 3] = nu / L; H[i * 3 + 1] = up / L; H[i * 3 + 2] = nw / L;
  }
  return { F: G, N: H };
}

/** Flat coordinates (u, w, h) and normals (round, out, across) of a piece's vertices. */
function flatten(P, N, rs, mu, mw) {
  const n = P.length / 3, F = new Float32Array(n * 3), M = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    const phi = Math.atan2(x, y), r = Math.hypot(x, y);
    F[i * 3] = rs * phi - mu; F[i * 3 + 1] = z - mw; F[i * 3 + 2] = r - rs;
    const s = Math.sin(phi), c = Math.cos(phi);
    M[i * 3] = N[i * 3] * c - N[i * 3 + 1] * s; // round the band
    M[i * 3 + 1] = N[i * 3] * s + N[i * 3 + 1] * c; // outwards
    M[i * 3 + 2] = N[i * 3 + 2];
  }
  return { F, M };
}

/**
 * A style from a section already in memory: data as eternity.json has it (the stone, n, R, Rg,
 * outer, zmin, zmax) and pieces { name, role, P, N, I } in stage coordinates. Sections made by
 * the engine itself (eternityStyles.mjs) may say what the shapes cannot: data.posts (whether its
 * prongs are setter's posts), and on a prong, post and shared.
 */
export const eternitySection = (data, pieces) => prepare(data, pieces);

function prepare(data, raw) {
  const st = data.stone, rs = data.Rg;
  const pitch = (TAU * rs) / data.n;
  const ex = extent(st.outline);
  const outline = st.outline.map(([u, w]) => [u - ex.mu, w - ex.mw]);
  // Setter's posts: only when the design leaves its prongs well above the stones.
  const posts = data.posts ?? data.outer - (rs + st.top) > 0.7;
  const pieces = raw.map((p) => {
    const { F, M } = flatten(p.P, p.N, rs, ex.mu, ex.mw);
    const piece = { name: p.name, role: p.role, I: p.I, F, M, post: p.role === 'prong' && posts && (p.post ?? isPost(p, data)) };
    if (p.role === 'prong') {
      // Where it holds the stone: its middle at the girdle's height (or as near as it comes).
      // The middle of its cross-section at the girdle's height, cut through its triangles (so
      // it does not depend on how finely each part of it was meshed).
      const cutAt = (level) => {
        const b = [Infinity, -Infinity, Infinity, -Infinity, 0];
        const I = p.I;
        for (let t = 0; t < I.length; t += 3) {
          for (let e = 0; e < 3; e++) {
            const a = I[t + e] * 3, c = I[t + ((e + 1) % 3)] * 3;
            const ha = F[a + 2] - level, hc = F[c + 2] - level;
            if ((ha < 0) === (hc < 0)) continue;
            const f = ha / (ha - hc), u = F[a] + (F[c] - F[a]) * f, w = F[a + 1] + (F[c + 1] - F[a + 1]) * f;
            b[0] = Math.min(b[0], u); b[1] = Math.max(b[1], u); b[2] = Math.min(b[2], w); b[3] = Math.max(b[3], w); b[4]++;
          }
        }
        return b;
      };
      let uLo = Infinity, uHi = -Infinity, hLo = Infinity, hHi = -Infinity;
      for (let i = 0; i < F.length; i += 3) { uLo = Math.min(uLo, F[i]); uHi = Math.max(uHi, F[i]); hLo = Math.min(hLo, F[i + 2]); hHi = Math.max(hHi, F[i + 2]); }
      let b = cutAt(0);
      if (b[4] < 3) b = cutAt((hLo + hHi) / 2);
      const uc = (b[0] + b[1]) / 2, wc = (b[2] + b[3]) / 2;
      // Shared: on the line between two stones. Otherwise it belongs to the nearer stone.
      const side = uc >= 0 ? 1 : -1;
      const shared = p.shared ?? Math.abs(uc - (side * pitch) / 2) < 0.2 * (uHi - uLo);
      const owner = shared ? 0 : Math.round(uc / pitch);
      const near = (q) => (shared ? Math.min(polyDist(outline, q), polyDist(outline, [q[0] - side * pitch, q[1]])) : polyDist(outline, [q[0] - owner * pitch, q[1]]));
      piece.prong = { uc, wc, shared, side, owner, clearance: near([uc, wc]) };
    }
    return piece;
  });
  // A round stone has no length: other shapes then stand across the finger, as most are made.
  const long = st.pointed || Math.abs(st.length / st.width - 1) > 0.04;
  const orient = !long || Math.abs(st.along[2]) >= Math.abs(st.along[0]) ? 'north-south' : 'east-west';
  return {
    data, pieces, outline, extent: ex, pitch, posts,
    own: {
      cut: st.cut, ratio: st.length / st.width, width: st.width, length: st.length, orientation: orient,
      // Which way a pointed stone points (+1: towards +w, or +u east–west).
      sign: orient === 'north-south' ? Math.sign(st.along[2]) || 1 : Math.sign(st.along[0]) || 1,
    },
  };
}

// ─── Options ────────────────────────────────────────────────────────────────

/** Can this shape be turned (its length along or across the band)? */
const orientable = (shape) => Math.abs(cut(shape).ratio - 1) > 0.04 || POINTED.has(shape);

/** The stone's proportions in this style: its own as designed, or the cut's usual ones. */
const ratioOf = (style, shape) => (shape === style.own.cut ? style.own.ratio : cut(shape).ratio);

/**
 * Stone sizes this style is offered in, for a shape (width in mm, 0.1 mm steps): from about a third
 * of the designed stone's size to half as big again, never under 1.3 mm.
 */
export function stoneSizes(style, shape) {
  const base = Math.sqrt((style.own.width * style.own.length) / ratioOf(style, shape));
  const min = Math.max(1.3, Math.ceil(base * 0.35 * 10) / 10), max = Math.max(min, Math.floor(Math.min(12, base * 1.6) * 10) / 10);
  // The style's own size, or for another shape the size with the same area.
  return { min, max, step: 0.1, own: round(clamp(base, min, max), 1) };
}

/** Options with the style's own choices filled in and anything unknown replaced. */
export function cadEternityOptions(style, input = {}) {
  const o = { ...DEFAULT_CAD_ETERNITY };
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null && v !== '') o[k] = v;
  if (!CAD_ETERNITY_SHAPES[o.shape]) o.shape = CAD_ETERNITY_SHAPES[style.own.cut] ? style.own.cut : 'round';
  const sizes = stoneSizes(style, o.shape);
  o.stoneSize = round(clamp(Number(o.stoneSize) || sizes.own, sizes.min, sizes.max), 1);
  if (!ORIENTATIONS[o.orientation]) o.orientation = style.own.orientation;
  if (!RING_METALS.includes(o.metal)) o.metal = 'white';
  if (!KARATS[o.karat]) o.karat = '14k';
  o.size = round(clamp(Number(o.size) || DEFAULT_CAD_ETERNITY.size, CAD_ETERNITY_SIZES.min, CAD_ETERNITY_SIZES.max), 1);
  if (!GEMS[o.stoneColour]) o.stoneColour = 'diamond';
  o.finished = o.finished !== false && o.finished !== 'false';
  return o;
}

// ─── Weight ─────────────────────────────────────────────────────────────────

/**
 * One stone's share of the band's metal, counting overlapping pieces once. Rays go straight out
 * from the finger through the share (round the band from half a pitch before the stone to half
 * a pitch after it, across the whole width), a grid `step` apart; along each, every piece (this
 * share's and its copies in the neighbouring shares) is inside between its own crossings, and
 * the metal is wherever any piece is. Pieces are closed meshes bent onto the band: positions
 * (x, y, z) and triangles. A ray at height h above the girdle's circle (radius rg) stands for a
 * little column whose width grows with the radius, hence (rg + h) / rg.
 */
function unionVolume(pieces, N, rg, step) {
  const a = TAU / N, pitch = rg * a;
  // Every triangle flat (u round, w across, h up), with which piece (and copy) it belongs to. A
  // section's pieces come with their neighbours' copies, which may reach into this stone's share;
  // a piece all the way round is there once (only its triangles near this share matter).
  const T = [];
  let w0 = Infinity, w1 = -Infinity;
  pieces.forEach((p, k) => {
    const n = p.P.length / 3, F = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = p.P[i * 3], y = p.P[i * 3 + 1], z = p.P[i * 3 + 2];
      F[i * 3] = rg * Math.atan2(x, y); F[i * 3 + 1] = z; F[i * 3 + 2] = Math.hypot(x, y) - rg;
      w0 = Math.min(w0, z); w1 = Math.max(w1, z);
    }
    for (let j = p.whole ? 0 : -1; j <= (p.whole ? 0 : 1); j++) {
      const id = k * 3 + j + 1, du = j * pitch;
      for (let t = 0; t < p.I.length; t += 3) {
        const A = p.I[t] * 3, B = p.I[t + 1] * 3, C = p.I[t + 2] * 3;
        // A triangle across the back of the ring (where round angles wrap) is far from this share.
        if (p.whole && Math.max(F[A], F[B], F[C]) - Math.min(F[A], F[B], F[C]) > Math.PI * rg) continue;
        T.push([F[A] + du, F[A + 1], F[A + 2], F[B] + du, F[B + 1], F[B + 2], F[C] + du, F[C + 1], F[C + 2], id]);
      }
    }
  });
  // Triangles by the grid cells their shadow (u, w) covers.
  const cell = step * 4, u0 = -pitch / 2, nu = Math.ceil(pitch / cell), nw = Math.max(1, Math.ceil((w1 - w0) / cell));
  const bins = Array.from({ length: nu * nw }, () => []);
  for (const t of T) {
    const ua = Math.min(t[0], t[3], t[6]), ub = Math.max(t[0], t[3], t[6]), wa = Math.min(t[1], t[4], t[7]), wb = Math.max(t[1], t[4], t[7]);
    if (ub < u0 || ua > u0 + pitch) continue;
    const i0 = clamp(Math.floor((ua - u0) / cell), 0, nu - 1), i1 = clamp(Math.floor((ub - u0) / cell), 0, nu - 1);
    const j0 = clamp(Math.floor((wa - w0) / cell), 0, nw - 1), j1 = clamp(Math.floor((wb - w0) / cell), 0, nw - 1);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) bins[i * nw + j].push(t);
  }
  // Rays a little off the grid's round numbers, so they never run exactly along an edge.
  let total = 0;
  const hits = new Map();
  for (let u = u0 + step * 0.5137; u < u0 + pitch; u += step) {
    const bi = clamp(Math.floor((u - u0) / cell), 0, nu - 1);
    for (let w = w0 + step * 0.4719; w < w1; w += step) {
      const bin = bins[bi * nw + clamp(Math.floor((w - w0) / cell), 0, nw - 1)];
      hits.clear();
      for (const t of bin) {
        const d1u = t[3] - t[0], d1w = t[4] - t[1], d2u = t[6] - t[0], d2w = t[7] - t[1];
        const det = d1u * d2w - d2u * d1w;
        if (Math.abs(det) < 1e-14) continue;
        const pu = u - t[0], pw = w - t[1];
        const b1 = (pu * d2w - d2u * pw) / det, b2 = (d1u * pw - pu * d1w) / det;
        if (b1 < 0 || b2 < 0 || b1 + b2 > 1) continue;
        const h = t[2] + b1 * (t[5] - t[2]) + b2 * (t[8] - t[2]);
        let list = hits.get(t[9]);
        if (!list) hits.set(t[9], (list = []));
        list.push(h);
      }
      if (!hits.size) continue;
      // Each piece's insides, then all of them joined.
      const spans = [];
      for (const list of hits.values()) {
        list.sort((x, y) => x - y);
        for (let i = 0; i + 1 < list.length; i += 2) spans.push([list[i], list[i + 1]]);
      }
      spans.sort((x, y) => x[0] - y[0]);
      let lo = spans[0][0], hi = spans[0][1];
      const add = (p, q) => { total += q - p + (q * q - p * p) / (2 * rg); };
      for (let i = 1; i < spans.length; i++) {
        if (spans[i][0] > hi) { add(lo, hi); lo = spans[i][0]; hi = spans[i][1]; } else hi = Math.max(hi, spans[i][1]);
      }
      add(lo, hi);
    }
  }
  return total * step * step;
}

/** Whether a mesh is closed (every edge, by position, has a face on each side): only then can it be weighed by rays. */
function closedMesh(P, I) {
  const ids = new Map(), at = new Int32Array(P.length / 3);
  for (let i = 0; i < at.length; i++) {
    const key = `${Math.round(P[i * 3] * 1e4)},${Math.round(P[i * 3 + 1] * 1e4)},${Math.round(P[i * 3 + 2] * 1e4)}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    at[i] = id;
  }
  const edges = new Map();
  for (let t = 0; t < I.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const x = at[I[t + e]], y = at[I[t + ((e + 1) % 3)]];
      if (x === y) continue;
      const key = x < y ? x * 2 ** 26 + y : y * 2 ** 26 + x;
      edges.set(key, (edges.get(key) ?? 0) + (x < y ? 1 : -1));
    }
  }
  // Each edge is used once each way round.
  for (const c of edges.values()) if (c !== 0) return false;
  return true;
}

// ─── Building ───────────────────────────────────────────────────────────────

/**
 * Builds the band. Returns { options, parts, stones, specs, frame, info } as buildEternity()
 * does; info has the stone count, how many would fit exactly, the gap between girdles and the
 * inside diameter.
 */
export function buildCadEternity(style, input = {}) {
  const o = cadEternityOptions(style, input);
  const S = style.data, st = S.stone, rs = S.Rg, ex = style.extent;
  const shape = o.shape, c = cut(shape);
  const W = o.stoneSize, L = W * ratioOf(style, shape);
  // The metal's scale: the stones' size compared with the designed stone's.
  const k = Math.sqrt((W * L) / (st.width * st.length));
  const ease = 0.4 * k;

  // The new stone lies along the band (east–west) or across it (north–south); a pointed stone
  // points as the designed one did.
  const turnable = orientable(shape);
  const orientation = turnable ? o.orientation : style.own.orientation;
  const sign = POINTED.has(shape) && POINTED.has(style.own.cut) ? style.own.sign : 1;
  const along = orientation === 'north-south' ? [0, sign] : [sign, 0];
  const acrossDir = [along[1], -along[0]];

  // Heights: the crown and pavilion become the new stone's; beyond them, distances scale.
  const topO = st.top, botO = -st.bottom, topN = c.top * W, botN = -c.bottom * W;
  const mapH = (h) => ramp2(h, [topO, topN], [botO, botN], k, ease);
  const R2 = euToDiameter(o.size) / 2;
  const Rg2 = R2 - mapH(S.R - rs)[0];

  // The new stone's outline, flat on the band, from its footprint's middle.
  const raw = [];
  for (let i = 0; i < 128; i++) {
    const { p } = c.outline.at((i / 128) * TAU);
    const x = p[0] * W, z = (p[1] * L) / c.ratio;
    const ut = x * acrossDir[0] + z * along[0], w = x * acrossDir[1] + z * along[1];
    raw.push([Rg2 * Math.atan2(ut, Rg2), w]);
  }
  const exN = extent(raw);
  const outlineN = raw.map(([u, w]) => [u - exN.mu, w - exN.mw]);

  // Round the band: as many stones as fit with the designed gap (scaled), never closer.
  const P1 = style.pitch;
  const gap = Math.max(0, P1 - ex.aPlus - ex.aMinus);
  const pitchNeed = exN.aPlus + exN.aMinus + k * gap;
  const fit = (TAU * Rg2) / pitchNeed;
  // One more stone when it still leaves most of the designed gap (and never less than 0.08 mm).
  const gapWith = (n) => (TAU * Rg2) / n - exN.aPlus - exN.aMinus;
  const up = Math.ceil(fit - 1e-9);
  const N = Math.max(3, gapWith(up) >= Math.max(0.6 * k * gap, 0.08) ? up : Math.floor(fit));
  const P2 = (TAU * Rg2) / N;
  const sideMap = (A, An, x) => {
    // [0, A] → [0, An] evenly; the gap [A, P1/2] → [An, P2/2], easing from that stretch.
    const s = An / A;
    if (x <= A) return [s * x, s];
    const Lo = P1 / 2 - A, Ln = P2 / 2 - An, t = x - A;
    const cq = (Ln - s * Lo) / (Lo * Lo);
    if (2 * Ln / Lo - s < 0.2 * (Ln / Lo)) return [An + (t * Ln) / Lo, Ln / Lo];
    return [An + s * t + cq * t * t, s + 2 * cq * t];
  };
  const mapU = (u) => {
    const j = Math.round(u / P1), x = u - j * P1;
    const [v, s] = x >= 0 ? sideMap(ex.aPlus, exN.aPlus, x) : ((r) => [-r[0], r[1]])(sideMap(ex.aMinus, exN.aMinus, -x));
    return [j * P2 + v, s];
  };
  const mapW = (w) => ramp2(w, [ex.xPlus, exN.xPlus], [ex.xMinus, exN.xMinus], k, ease);

  // Prongs: where each one goes (its middle at the girdle, flat), so it covers the new stone's
  // edge as it covered the old one's.
  const reachW = Math.max(exN.xPlus, exN.xMinus) + k * Math.max(S.zmax - ex.mw - ex.xPlus, ex.mw - S.zmin - ex.xMinus, 0.3);
  const placeProng = (pr) => {
    const target = k * pr.clearance;
    if (pr.shared) {
      const u = (pr.side * P2) / 2;
      const D = (w) => Math.min(polyDist(outlineN, [u, w]), polyDist(outlineN, [u - pr.side * P2, w]));
      const start = mapW(pr.wc)[0];
      const keep = Math.abs(pr.wc) > 0.15 * k ? Math.sign(pr.wc) : 0;
      let best = null;
      const stepW = 0.01 * Math.max(k, 0.3);
      let prev = null;
      for (let w = -reachW; w <= reachW + 1e-9; w += stepW) {
        if (keep && Math.sign(w) !== keep && Math.abs(w) > 1e-9) { prev = null; continue; }
        const f = D(w) - target;
        if (prev && Math.sign(f) !== Math.sign(prev.f)) {
          const root = prev.w + ((w - prev.w) * prev.f) / (prev.f - f);
          if (!best || Math.abs(root - start) < Math.abs(best - start)) best = root;
        }
        prev = { w, f };
      }
      if (best === null) {
        // Never that close or that far: as near as it comes.
        let wBest = start, err = Infinity;
        for (let w = -reachW; w <= reachW + 1e-9; w += stepW) {
          if (keep && Math.sign(w) !== keep && Math.abs(w) > 1e-9) continue;
          const e = Math.abs(D(w) - target);
          if (e < err - 1e-9 || (Math.abs(e - err) < 1e-9 && Math.abs(w - start) < Math.abs(wBest - start))) { err = e; wBest = w; }
        }
        best = wBest;
      }
      return [u, best];
    }
    // A stone's own prong: the same way round the stone (in proportion to its reach each way).
    const ur = pr.uc - pr.owner * P1;
    const du = ur / (ur >= 0 ? ex.aPlus : ex.aMinus), dw = pr.wc / (pr.wc >= 0 ? ex.xPlus : ex.xMinus);
    let dir = [du * (du >= 0 ? exN.aPlus : exN.aMinus), dw * (dw >= 0 ? exN.xPlus : exN.xMinus)];
    const l = Math.hypot(...dir) || 1;
    dir = [dir[0] / l, dir[1] / l];
    let lo = 0, hi = 4 * Math.max(exN.aPlus, exN.aMinus, exN.xPlus, exN.xMinus) + Math.abs(target) + 1;
    for (let it = 0; it < 50; it++) { const mid = (lo + hi) / 2; if (polyDist(outlineN, [dir[0] * mid, dir[1] * mid]) < target) lo = mid; else hi = mid; }
    const t = (lo + hi) / 2;
    return [pr.owner * P2 + dir[0] * t, dir[1] * t];
  };

  // One section, bent: positions and normals for drawing, and the cast (unfinished) volume.
  const cellP = [], cellN = [], cellI = [];
  let cellVolume = 0, aroundP = [], aroundN = [], aroundI = [], aroundVolume = 0;
  const castPieces = [];
  const bend = (F, M, I, how, outP, outN, outI) => {
    const base = outP.length / 3;
    for (let i = 0; i < F.length; i += 3) {
      let u2, su, w2, sw, h2, sh, lr;
      if (how.flat) {
        // Already laid out on the new band (prongs): only bent round it.
        u2 = F[i]; w2 = F[i + 1]; h2 = F[i + 2]; su = sw = sh = 1;
        lr = (Rg2 + h2) / Rg2;
      } else {
        [h2, sh] = mapH(F[i + 2]);
        if (how.around) { u2 = (F[i] * Rg2) / rs; su = Rg2 / rs; [w2, sw] = mapW(F[i + 1]); }
        else { [u2, su] = mapU(F[i]); [w2, sw] = mapW(F[i + 1]); }
        lr = ((Rg2 + h2) / Rg2) * su * (rs / (rs + F[i + 2]));
      }
      const r2 = Rg2 + h2, phi2 = u2 / Rg2;
      const sp = Math.sin(phi2), cp = Math.cos(phi2);
      outP.push(r2 * sp, r2 * cp, w2);
      if (outN) {
        // Normals: the inverse transpose of the local stretch round, out and across.
        const A = M[i] / lr, B = M[i + 1] / sh, C = M[i + 2] / sw;
        const len = Math.hypot(A, B, C) || 1;
        outN.push((A * cp + B * sp) / len, (-A * sp + B * cp) / len, C / len);
      }
    }
    if (outI) for (const t of I) outI.push(t + base);
  };
  const volumeOf = (Pa, I) => {
    let v = 0;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, cc = I[t + 2] * 3;
      v += (Pa[a] * (Pa[b + 1] * Pa[cc + 2] - Pa[b + 2] * Pa[cc + 1]) - Pa[a + 1] * (Pa[b] * Pa[cc + 2] - Pa[b + 2] * Pa[cc]) + Pa[a + 2] * (Pa[b] * Pa[cc + 1] - Pa[b + 1] * Pa[cc])) / 6;
    }
    return v;
  };
  // Where a finished post ends: over the girdle where it holds the stone; a stone's own prong
  // leans in until most of its tip covers the stone's edge.
  const holdFor = (pr) => (a0, rho) => {
    if (pr.shared) return a0;
    const mid = [pr.owner * P2, 0];
    const at = (t, dir) => polyDist(outlineN, [a0[0] + dir[0] * t - mid[0], a0[1] + dir[1] * t - mid[1]]);
    const want = 0.2 * rho;
    const to = [mid[0] - a0[0], mid[1] - a0[1]], dist = Math.hypot(to[0], to[1]) || 1;
    const dir = [to[0] / dist, to[1] / dist];
    if (at(0, dir) <= want) return a0;
    let lo = 0, hi = dist;
    for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (at(m, dir) > want) lo = m; else hi = m; }
    return [a0[0] + dir[0] * lo, a0[1] + dir[1] * lo];
  };
  for (const p of style.pieces) {
    const how = {};
    let F = p.F, M = p.M, shown = null;
    if (p.role === 'around') how.around = true;
    if (p.prong) {
      // A prong is moved whole: laid out on the new band, then bent round it with the rest.
      const [pu, pw] = placeProng(p.prong);
      const G = new Float32Array(F.length), H = new Float32Array(M.length);
      for (let i = 0; i < F.length; i += 3) {
        const [h2, sh] = mapH(F[i + 2]);
        G[i] = pu + k * (F[i] - p.prong.uc); G[i + 1] = pw + k * (F[i + 1] - p.prong.wc); G[i + 2] = h2;
        const A = (M[i] * (rs + F[i + 2])) / rs / k, B = M[i + 1] / sh, C = M[i + 2] / k, l = Math.hypot(A, B, C) || 1;
        H[i] = A / l; H[i + 1] = B / l; H[i + 2] = C / l;
      }
      F = G; M = H; how.flat = true;
      if (o.finished && p.post) shown = finishFlat(G, H, 0.5 * topN, holdFor(p.prong));
    }
    // The metal is weighed as cast: the setter's posts at full length.
    const cast = [];
    bend(F, M, p.I, how, cast, null, null);
    const v = volumeOf(cast, p.I);
    if (p.role === 'around') { aroundVolume += v; castPieces.push({ P: cast, I: p.I, whole: true }); bend(F, M, p.I, how, aroundP, aroundN, aroundI); continue; }
    cellVolume += v;
    castPieces.push({ P: cast, I: p.I });
    if (!shown) { const base = cellP.length / 3; for (let i = 0; i < cast.length; i++) cellP.push(cast[i]); bend(F, M, p.I, how, [], cellN, null); for (const t of p.I) cellI.push(t + base); }
    else bend(shown.F, shown.N, p.I, how, cellP, cellN, cellI);
  }

  // Round the ring.
  const nv = cellP.length / 3, nvA = aroundP.length / 3;
  const total = nv * N + nvA;
  const positions = new Float32Array(total * 3), normals = new Float32Array(total * 3);
  const index = new Uint32Array(cellI.length * N + aroundI.length);
  const a = TAU / N;
  for (let j = 0; j < N; j++) {
    const cj = Math.cos(j * a), sj = Math.sin(j * a);
    for (let i = 0; i < nv; i++) {
      const at = (j * nv + i) * 3;
      positions[at] = cellP[i * 3] * cj + cellP[i * 3 + 1] * sj; positions[at + 1] = -cellP[i * 3] * sj + cellP[i * 3 + 1] * cj; positions[at + 2] = cellP[i * 3 + 2];
      normals[at] = cellN[i * 3] * cj + cellN[i * 3 + 1] * sj; normals[at + 1] = -cellN[i * 3] * sj + cellN[i * 3 + 1] * cj; normals[at + 2] = cellN[i * 3 + 2];
    }
    for (let t = 0; t < cellI.length; t++) index[j * cellI.length + t] = cellI[t] + j * nv;
  }
  positions.set(aroundP, nv * N * 3);
  normals.set(aroundN, nv * N * 3);
  for (let t = 0; t < aroundI.length; t++) index[cellI.length * N + t] = aroundI[t] + nv * N;

  // Stones: the builder's own cut, its girdle where the designed one's was.
  const x3 = [acrossDir[0], 0, acrossDir[1]], z3 = [along[0], 0, along[1]], y3 = [0, 1, 0];
  // The cut's own middle, from its footprint's middle (flat u back to the tangent plane).
  const off = [-Rg2 * Math.tan(exN.mu / Rg2), -exN.mw];
  const zs = L / c.ratio;
  const matrices = [];
  for (let j = 0; j < N; j++) {
    const th = j * a;
    const p = turnBy([off[0], Rg2, off[1]], th);
    const [x, y, z] = [turnBy(x3, th), turnBy(y3, th), turnBy(z3, th)];
    matrices.push([x[0] * W, x[1] * W, x[2] * W, 0, y[0] * W, y[1] * W, y[2] * W, 0, z[0] * zs, z[1] * zs, z[2] * zs, 0, p[0], p[1], p[2], 1]);
  }

  // Centre the band across the finger; measure it.
  let z0 = Infinity, z1 = -Infinity, rTop = 0;
  for (let i = 0; i < positions.length; i += 3) {
    z0 = Math.min(z0, positions[i + 2]); z1 = Math.max(z1, positions[i + 2]);
    rTop = Math.max(rTop, Math.hypot(positions[i], positions[i + 1]));
  }
  const zMid = (z0 + z1) / 2;
  for (let i = 2; i < positions.length; i += 3) positions[i] -= zMid;
  for (const m of matrices) m[14] -= zMid;
  rTop = Math.max(rTop, Rg2 + topN);

  // Where pieces overlap (a prong through a rail, neighbouring seats meeting), metal is cast once.
  // The engine's own styles are always closed; a style from a file only when every piece is.
  style.closed ??= style.union || castPieces.every((p) => closedMesh(p.P, p.I));
  const volume = style.closed
    ? unionVolume(castPieces, N, Rg2, clamp(Math.sqrt(W * L) / 130, 0.015, 0.06)) * N
    : cellVolume * N + aroundVolume;
  const gem = o.stoneColour;
  const carats = caratsOf(shape, W, GEMS[gem]?.density ?? GEMS.diamond.density) * (L / (W * c.ratio)) * N;
  const grams = round(gramsOf(volume, o.metal, o.karat));
  const width = z1 - z0;
  return {
    options: o,
    parts: [{ geometry: { positions, normals, index }, metal: o.metal, finish: 'polished' }],
    stones: [{ cut: shape, gem, role: W >= 3.2 ? 'centre' : 'accent', matrices }],
    specs: {
      kind: 'eternity', style: 'cad', styleLabel: S.label, cad: true,
      shape, stoneSize: W, stoneLength: round(L), orientation: turnable ? orientation : null,
      coverage: 'full', pattern: 'single',
      width: round(width), thickness: round(rTop - R2), size: o.size,
      metals: [{ metal: o.metal, label: metalLabel(o.metal, o.karat), grams }], grams, karat: o.karat,
      finishes: ['polished'], grooves: 0,
      stones: { count: N, main: N, carats: round(carats), gem, byGem: [{ gem, kind: 'main', count: N, carats: round(carats) }] },
      engravable: false, engraving: '',
    },
    frame: { floor: -rTop, radius: rTop, inner: R2, width, shadowReach: 0.4 },
    info: { count: N, fit: round(fit, 3), insideDiameter: round(2 * R2), gap: round(P2 - exN.aPlus - exN.aMinus, 3), scale: round(k, 3), volume: round(volume, 1) },
  };
}
