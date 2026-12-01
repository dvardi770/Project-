/**
 * Eternity bands: a row of stones round the finger, each held by one of the classic settings
 * (shared prong, U-cut scallop, French pavé, fishtail, airline, four-prong basket, bezel, half
 * bezel, channel, bar, bead set, double row, halo), in any of the shapes the stones are cut in,
 * north–south or east–west, all the way round or part of the way, with dots of smaller stones or
 * alternating colours between them. Stone sizes are in millimetres (0.1 mm steps), like the
 * wedding band's width.
 *
 * Built like a wedding band (band.mjs): the same parts (metal surfaces with their finish, the
 * inner surface separate for the engraving), stone groups and specs, so the stage, the engraving
 * and priceBand() take an eternity band as they take a wedding band. Metal weights come from the
 * volume of the pieces made (closed solids), plus the base band's cross-section round the finger.
 *
 * Axes as in geometry.mjs: finger along z, band in the x-y plane, φ measured from the top.
 */
import { cut, caratsOf } from './cuts.mjs';
import { Mesh, grid, solid, band as sweep, bead, wire, curve, matrix, vec } from './geometry.mjs';
import { GEMS, gramsOf, metalLabel, euToDiameter } from './materials.mjs';

const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const TAU = 2 * Math.PI;

// ─── Menus ──────────────────────────────────────────────────────────────────

/**
 * The settings, in the order the menu lists them. open: the gallery under the stones is open (the
 * base band is narrow and the stones' sides show). note: one line for the menu.
 */
export const ETERNITY_STYLES = {
  'shared-prong': { label: 'Shared prong', note: 'Between each two stones a pair of prongs joined by a bar: the classic.', open: true },
  'u-cut': { label: 'U-cut scallop', note: 'Side walls cut in a U under every stone.', open: false },
  french: { label: 'French pavé', note: 'V-shaped cuts under each stone, held by fine beads.', open: false },
  fishtail: { label: 'Fishtail', note: 'Split prongs like a fish’s tail between the stones.', open: false },
  airline: { label: 'Airline', note: 'Stones raised on straight prongs above a slim band, open beneath.', open: true },
  basket: { label: 'Four-prong basket', note: 'Every stone in its own basket of prongs.', open: true },
  bezel: { label: 'Bezel', note: 'A smooth collar of metal round each stone.', open: false },
  'half-bezel': { label: 'Half bezel', note: 'Collars on the sides only, open between stones.', open: false },
  channel: { label: 'Channel', note: 'Stones side by side between two walls.', open: false },
  bar: { label: 'Bar', note: 'Slim bars across the band between the stones.', open: true },
  bead: { label: 'Bead set', note: 'Stones set into the band, held by tiny beads.', open: false },
  'double-row': { label: 'Double row', note: 'Two staggered rows of bead-set stones.', open: false },
  halo: { label: 'Halo', note: 'Each stone framed by a ring of tiny diamonds.', open: false },
};

/** Shapes the stones can be cut in (cut keys), in menu order. */
export const ETERNITY_SHAPES = {
  round: { label: 'Round' }, oval: { label: 'Oval' }, cushion: { label: 'Cushion' }, emerald: { label: 'Emerald' },
  princess: { label: 'Princess' }, radiant: { label: 'Radiant' }, asscher: { label: 'Asscher' }, pear: { label: 'Pear' },
  marquise: { label: 'Marquise' }, heart: { label: 'Heart' }, baguette: { label: 'Baguette' }, trillion: { label: 'Trillion' },
};
/** Shapes with a point at one end, which can point the same way or take turns. */
export const POINTED = new Set(['pear', 'heart', 'trillion']);

export const COVERAGES = { full: { label: 'All round', f: 1 }, 'three-quarter': { label: '¾ round', f: 0.75 }, half: { label: '½ round', f: 0.5 }, third: { label: '⅓ round', f: 1 / 3 } };
export const ORIENTATIONS = { 'north-south': { label: 'North–south' }, 'east-west': { label: 'East–west' } };
export const DIRECTIONS = { same: { label: 'All one way' }, alternate: { label: 'Taking turns' } };
export const PATTERNS = { single: { label: 'All alike' }, 'two-colour': { label: 'Two colours' }, dots: { label: 'With dots' } };
export const PRONG_TIPS = { round: { label: 'Round' }, claw: { label: 'Claw' }, tab: { label: 'Flat tab' } };
export const PRONG_WEIGHTS = { fine: { label: 'Fine', k: 0.8 }, classic: { label: 'Classic', k: 1 }, sturdy: { label: 'Sturdy', k: 1.25 } };
export const HEIGHTS = { low: { label: 'Low', k: 0.8 }, classic: { label: 'Classic', k: 1 }, high: { label: 'High', k: 1.25 } };
export const BASE_FINISHES = { polished: { label: 'Polished' }, satin: { label: 'Satin' } };

/** Stone sizes offered, in mm (the stone's width): 1.3 to 6 in 0.1 mm steps. */
export const STONE_SIZE = { min: 1.3, max: 6, step: 0.1 };

export const DEFAULT_ETERNITY = {
  style: 'shared-prong', shape: 'round', stoneSize: 2.5, orientation: 'north-south', direction: 'same',
  coverage: 'full', pattern: 'single', stoneColour: 'diamond', stoneColour2: 'sapphire',
  prongTip: 'round', prongWeight: 'classic', height: 'classic', milgrain: false,
  metal: 'white', settingMetal: 'match', karat: '14k', finish: 'polished', size: 52,
  engraving: '', font: 'serif', engravingSize: 'medium', engravingAngle: 0,
};

/** Options with defaults filled in and anything unknown replaced. */
export function eternityOptions(input = {}) {
  const o = { ...DEFAULT_ETERNITY, ...input };
  if (!ETERNITY_STYLES[o.style]) o.style = DEFAULT_ETERNITY.style;
  if (!ETERNITY_SHAPES[o.shape]) o.shape = DEFAULT_ETERNITY.shape;
  if (!COVERAGES[o.coverage]) o.coverage = 'full';
  if (!ORIENTATIONS[o.orientation]) o.orientation = 'north-south';
  if (!DIRECTIONS[o.direction]) o.direction = 'same';
  if (!PATTERNS[o.pattern]) o.pattern = 'single';
  if (!PRONG_TIPS[o.prongTip]) o.prongTip = 'round';
  if (!PRONG_WEIGHTS[o.prongWeight]) o.prongWeight = 'classic';
  if (!HEIGHTS[o.height]) o.height = 'classic';
  if (!BASE_FINISHES[o.finish]) o.finish = 'polished';
  if (!GEMS[o.stoneColour]) o.stoneColour = 'diamond';
  if (!GEMS[o.stoneColour2]) o.stoneColour2 = 'sapphire';
  o.stoneSize = round(clamp(Number(o.stoneSize) || DEFAULT_ETERNITY.stoneSize, STONE_SIZE.min, STONE_SIZE.max), 1);
  return o;
}

// ─── Frames round the band ──────────────────────────────────────────────────

const at = (phi, r, z) => [r * Math.sin(phi), r * Math.cos(phi), z];
const radialAt = (phi) => [Math.sin(phi), Math.cos(phi), 0];
const tangentAt = (phi) => [Math.cos(phi), -Math.sin(phi), 0];

/**
 * A stone's outline in the band's frame: points [along, across] (mm) round its girdle, for a stone
 * of width d. North–south: its length runs round the band; east–west: across it. flip turns a
 * pointed stone round.
 */
function outlineInBand(cutKey, d, ns, flip, count = 120) {
  const o = cut(cutKey).outline;
  const pts = [];
  for (let i = 0; i < count; i++) {
    const { p, n } = o.at((i / count) * TAU);
    const s = flip ? -1 : 1;
    // Local x is the width, local z the length (scaled by d like the stone's mesh).
    const lx = p[0] * d * s, lz = p[1] * d * s, nx = n[0] * s, nz = n[1] * s;
    pts.push(ns ? { along: lz, across: -lx, nAlong: nz, nAcross: -nx } : { along: lx, across: lz, nAlong: nx, nAcross: nz });
  }
  return pts;
}

/** How far a stone reaches along the band (towards +along when side > 0) near across-position z. */
function reachAt(item, z, side) {
  let best = -Infinity, nearest = Infinity, fallback = 0;
  for (const q of item.outline) {
    const dz = Math.abs(q.across - z);
    if (dz < 0.06 * item.d && q.along * side > best) best = q.along * side;
    if (dz < nearest) { nearest = dz; fallback = q.along * side; }
  }
  return best > -Infinity ? best : fallback;
}

// ─── Band ───────────────────────────────────────────────────────────────────

/**
 * Builds one eternity band. Returns parts (metal surfaces with metal and finish; the inside of
 * the base band flagged `inner` for the engraving), stone groups, specs (grams per metal,
 * stones, carats, setting) and the frame for the stage, as buildBand() does.
 */
export function buildEternity(input = {}) {
  const o = eternityOptions(input);
  const style = o.style;
  const R = euToDiameter(o.size) / 2;
  const settingMetal = o.settingMetal === 'match' ? o.metal : o.settingMetal;
  const heightK = HEIGHTS[o.height].k;
  const prongK = PRONG_WEIGHTS[o.prongWeight].k;

  // ── The stones ──
  const elongated = (key) => (cut(key).ratio ?? 1) > 1.08;
  const ns = o.orientation === 'north-south';
  const pointed = POINTED.has(o.shape);
  const shapeKey = o.shape;
  // Small rounds use the lighter accent cut (they are a few pixels across).
  const cutFor = (key, d) => (key === 'round' && d < 2.2 ? 'round-accent' : key);
  const makeItem = (kind, key, d, gem, flip) => {
    const ratio = cut(key).ratio ?? 1;
    const isNs = elongated(key) ? ns : true;
    const outline = outlineInBand(key, d, isNs, flip);
    let lo = Infinity, hi = -Infinity, wlo = Infinity, whi = -Infinity;
    for (const q of outline) { lo = Math.min(lo, q.along); hi = Math.max(hi, q.along); wlo = Math.min(wlo, q.across); whi = Math.max(whi, q.across); }
    return { kind, key, cutKey: cutFor(key, d), d, ratio, ns: isNs, flip, gem, outline, back: -lo, front: hi, across: whi - wlo, top: cut(key).top * d, pav: -cut(key).bottom * d };
  };
  const d = o.stoneSize;
  const dotSize = round(clamp(d * 0.42, 1, 1.8), 2);
  const template = (k) => {
    const flip = pointed && o.direction === 'alternate' ? k % 2 === 1 : false;
    if (o.pattern === 'dots') return [makeItem('main', shapeKey, d, o.stoneColour, flip), makeItem('dot', 'round', dotSize, o.stoneColour, false)];
    if (o.pattern === 'two-colour') return [makeItem('main', shapeKey, d, k % 2 ? o.stoneColour2 : o.stoneColour, flip)];
    return [makeItem('main', shapeKey, d, o.stoneColour, flip)];
  };
  const mainAcross = makeItem('main', shapeKey, d, o.stoneColour, false).across;
  const pav = Math.max(...[shapeKey, 'round'].map((k) => -cut(k).bottom * d));
  const crown = cut(shapeKey).top * d;

  // ── Proportions of each setting ──
  const pr = clamp(0.1 * d + 0.13, 0.22, 0.55) * prongK;       // prong radius
  const wall = clamp(0.1 * d + 0.18, 0.3, 0.6);                // wall / bezel thickness
  const flat = ['bead', 'double-row', 'halo'].includes(style);
  const halo = style === 'halo';
  const micro = halo ? round(clamp(d * 0.2, 0.65, 1.0), 2) : 0;
  const rows = style === 'double-row' ? 2 : 1;
  // Base band under the stones: thickness and width.
  let tb = 1.05 * heightK, Wb;
  if (flat) tb = pav * 0.85 + 0.75;
  if (style === 'channel' || style === 'u-cut' || style === 'french' || style === 'fishtail') Wb = mainAcross + 2 * wall - 0.1;
  else if (flat) Wb = rows * mainAcross + (rows - 1) * 0.15 + (halo ? 2 * (micro + 0.2) : 0) + 1.1;
  else if (style === 'bezel') Wb = clamp(mainAcross * 0.6, 1.4, 3);
  // Shared prong: the base is as wide as the stones and about half a stone thick (1.2 mm under
  // 2.6 mm stones). Airline: a slim band about half a stone wide and 0.3 of one thick (2.85 by
  // 1.6 mm under 5.3 mm stones), the stones raised above it on straight prongs.
  else if (style === 'shared-prong') { Wb = mainAcross; tb = clamp(0.46 * d, 1, 1.7) * heightK; }
  else if (style === 'airline') { Wb = clamp(mainAcross * 0.54, 1.4, 3.2); tb = clamp(0.3 * d, 1.1, 1.8) * heightK; }
  else Wb = clamp(mainAcross * 0.55, 1.4, 3);
  // Girdle radius: open galleries leave the culet clear of the base; walled settings sink it.
  const gallery = { 'shared-prong': 0.95, airline: 0.95, basket: 0.95, bar: 0.85, 'u-cut': 0.85, french: 0.85, fishtail: 0.85, channel: 0.62, bezel: 0.7, 'half-bezel': 0.8 }[style] ?? 0;
  const Rg = flat ? R + tb - crown * 0.45
    // Shared prong: the culets just clear the base. Airline: a clear gap under them (about 0.45 mm under 5.3 mm stones).
    : style === 'shared-prong' ? R + tb + pav * 0.92 + 0.05
    : style === 'airline' ? R + tb + pav + clamp(0.085 * d, 0.25, 0.5) * heightK
    : R + tb + pav * gallery * heightK + 0.12;

  // Gap between neighbouring stones along the band, by setting.
  const gapOf = { 'shared-prong': 1.1 * pr, 'u-cut': 1.1 * pr, french: 0.9 * pr, fishtail: 1.0 * pr, airline: 1.1 * pr, basket: 2 * pr + 0.25, bezel: 2 * wall + 0.06, 'half-bezel': 2 * wall * 0.7 + 0.1, channel: 0.05, bar: 0.42 * prongK, bead: 0.12 + 0.6 * pr, 'double-row': 0.12 + 0.6 * pr, halo: 2 * (micro + 0.16) };
  const gap0 = gapOf[style];

  // ── Laying the stones round the band ──
  const coverage = COVERAGES[o.coverage].f;
  const C = TAU * Rg;
  const items = [];
  const lengthOf = (list) => list.reduce((s, it) => s + it.back + it.front + gap0, 0);
  for (let k = 0; ; k++) {
    const next = template(k);
    const used = lengthOf(items) + lengthOf(next) - (coverage < 1 ? gap0 : 0);
    if (used > coverage * C + 1e-6 && items.length) break;
    items.push(...next);
    if (items.length > 400) break;
  }
  // All round: an even number of stones when they take turns, and the gaps evened out to close.
  const takesTurns = o.pattern !== 'single' || (pointed && o.direction === 'alternate');
  if (coverage >= 1 && takesTurns && items.length % 2) items.pop();
  // Dots go between stones: all round the row ends on a dot (before the first stone), part way on a stone.
  if (o.pattern === 'dots' && coverage >= 1 && items[items.length - 1].kind === 'main') items.pop();
  if (o.pattern === 'dots' && coverage < 1 && items[items.length - 1].kind === 'dot') items.pop();
  const sumLen = items.reduce((s, it) => s + it.back + it.front, 0);
  const gap = coverage >= 1 ? (C - sumLen) / items.length : gap0;
  // Centres round the band, centred on the top for part-way bands.
  let arc = 0;
  for (const it of items) { it.s = arc + it.back; arc += it.back + it.front + gap; }
  const covered = coverage >= 1 ? C : arc - gap;
  const shift = coverage >= 1 ? 0 : -covered / 2;
  for (const it of items) it.phi = (it.s + shift) / Rg;
  const arcStart = shift / Rg, arcEnd = (covered + shift) / Rg;
  // Junctions between neighbours (and the two ends of a part-way row).
  const junctions = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i], b = items[(i + 1) % items.length];
    if (coverage < 1 && i === items.length - 1) break;
    junctions.push({ a, b, phi: (a.s + shift + a.front + gap / 2) / Rg });
  }
  const ends = coverage < 1 ? [
    { a: null, b: items[0], phi: (items[0].s + shift - items[0].back - gap0 * 0.5) / Rg },
    { a: items[items.length - 1], b: null, phi: (items[items.length - 1].s + shift + items[items.length - 1].front + gap0 * 0.5) / Rg },
  ] : [];

  // ── Meshes ──
  const zones = { base: new Mesh(), inner: new Mesh(), setting: new Mesh() };
  const groups = new Map();
  const addStone = (cutKey, gem, m, role) => {
    const key = `${cutKey}|${gem}|${role}`;
    if (!groups.has(key)) groups.set(key, { cut: cutKey, gem, role, matrices: [] });
    groups.get(key).matrices.push(m);
  };
  const role = d >= 3.2 ? 'centre' : 'accent';

  // Base band: a rounded cross-section, its inside a gentle comfort curve (built in two runs so
  // the inside can carry the engraving).
  const baseVolume = baseBand(zones, R, Wb, tb);

  // Stones: girdle on the circle of radius Rg; rows across for the double row.
  const rowZ = rows === 2 ? [-(mainAcross / 2 + 0.08), mainAcross / 2 + 0.08] : [0];
  const placeStone = (it, phi, z, r = Rg) => {
    const y = radialAt(phi), T = tangentAt(phi);
    const long = it.ns ? (it.flip ? vec.scale(T, -1) : T) : (it.flip ? [0, 0, -1] : [0, 0, 1]);
    const x = vec.cross(y, long);
    addStone(it.cutKey, it.gem, matrix(x, y, long, it.d, at(phi, r, z)), it.kind === 'dot' ? 'accent' : role);
  };
  items.forEach((it, i) => {
    rowZ.forEach((z, rowIndex) => {
      // The second row of a double row sits half a step along, so the rows interlock.
      const phi = rows === 2 && rowIndex === 1 ? it.phi + (it.back + it.front + gap) / 2 / Rg : it.phi;
      if (rows === 2 && rowIndex === 1 && coverage < 1 && i === items.length - 1) return;
      const r = it.kind === 'dot' && !flat ? Rg + (it.pav - pav) * 0.5 : Rg;
      placeStone(it, phi, z, r);
    });
  });

  const S = zones.setting;
  const tipBead = (p, r) => bead(S, p, r, 8);
  /** One prong from the base up past the girdle to its tip over the stone. */
  const prong = (phi, z, { top = crown * 0.5, lean = 0, radius = pr, rail = Rg - pav * 0.55 } = {}) => {
    const side = Math.sign(z) || 1;
    const zBase = side * Math.min(Math.abs(z) * 0.7, Wb / 2 - radius * 0.6);
    const pts = [at(phi, R + tb - 0.15, zBase), at(phi, rail, z * 1.02), at(phi, Rg + 0.02, z), at(phi, Rg + top, z * (1 - lean))];
    const path = curve(pts, { steps: 6 });
    if (o.prongTip === 'claw') {
      // A claw: the prong tapers to a point bent over the stone.
      const tip = at(phi, Rg + top + radius * 0.2, z * (1 - lean - 0.12));
      wire(S, [...path, tip], { radius: (t) => radius * (1 - 0.6 * Math.max(0, (t - 0.75) / 0.25)), sides: 10 });
    } else if (o.prongTip === 'tab') {
      wire(S, path, { radius, sides: 10, section: [1.35, 0.7], up: [0, 0, side], power: 3 });
    } else {
      wire(S, path, { radius, sides: 10 });
      tipBead(path[path.length - 1], radius * 1.12);
    }
  };
  /** The across-position where a prong between two stones fits (their outlines leave room). */
  const prongZ = (j, rCheck = pr) => {
    const across = Math.min(j.a?.across ?? Infinity, j.b?.across ?? Infinity);
    const half = across / 2;
    // Centre to centre round the band (the last junction of a full band closes the circle).
    const dist = j.a && j.b ? j.a.front + gap + j.b.back : gap;
    // As far out towards the row's edge as it can be while still gripping both stones (the gap
    // between their outlines there no wider than about one and a half prongs), as CAD files place them.
    for (let z = half * 0.92; z >= half * 0.3; z -= half * 0.02) {
      const room = (j.a && j.b) ? dist - reachAt(j.a, z, 1) - reachAt(j.b, z, -1) : gap;
      if (room <= 3 * rCheck) return z;
    }
    return half * 0.6;
  };
  /** A rail round the band through the covered arc at radius r, across-position z. */
  const rail = (r, z, radius) => {
    const full = coverage >= 1;
    const a0 = full ? 0 : (ends[0]?.phi ?? arcStart), a1 = full ? TAU : (ends[1]?.phi ?? arcEnd);
    const n = Math.max(24, Math.round(((a1 - a0) * r) / 0.25));
    const path = Array.from({ length: full ? n : n + 1 }, (_, k) => at(a0 + ((a1 - a0) * k) / n, r, z));
    wire(S, path, { radius, sides: 8, closed: full });
  };
  /** Milgrain: tiny beads along a path. */
  const milgrain = (path, r = 0.09) => {
    let acc = 0;
    for (let k = 1; k < path.length; k++) {
      acc += vec.len(vec.sub(path[k], path[k - 1]));
      if (acc >= r * 2.3) { acc = 0; bead(S, path[k], r, 5); }
    }
  };
  /**
   * A flat-ended bar across the band at φ: from across-position z0 to z1, radially from r0 to r1,
   * thick (along the band) by `thick`. Its long edges are softly rounded.
   */
  const slab = (phi, z0, z1, r0, r1, thick) => {
    const T = tangentAt(phi), ht = thick / 2;
    const ring = [];
    const N = 12;
    for (let k = 0; k < N; k++) {
      // A rounded rectangle in (radial, along) around the bar's middle.
      const a = (k / N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const cu = Math.sign(ca) * Math.abs(ca) ** 0.4, su = Math.sign(sa) * Math.abs(sa) ** 0.4;
      ring.push([(r0 + r1) / 2 + cu * (r1 - r0) / 2, su * ht]);
    }
    const point = (i, k) => vec.add(at(phi, ring[k][0], i === 0 ? z0 : z1), vec.scale(T, ring[k][1]));
    solid(S, () => {
      grid(S, 2, N, point, { wrapCols: true });
      for (const [i, sign] of [[0, -1], [1, 1]]) {
        const c = at(phi, (r0 + r1) / 2, i === 0 ? z0 : z1);
        const n = [0, 0, sign];
        const ci = S.vertex(c, n);
        const ids = ring.map((_, k) => S.vertex(point(i, k), n));
        for (let k = 0; k < N; k++) { if (sign > 0) S.tri(ci, ids[k], ids[(k + 1) % N]); else S.tri(ci, ids[(k + 1) % N], ids[k]); }
      }
    });
  };
  const covers = (phi) => coverage >= 1 || (phi >= arcStart - 1e-9 && phi <= arcEnd + 1e-9);
  /** Which stone a point round the band belongs to, and where in its cell (−0.5 to 0.5). */
  const cellAt = (phi) => {
    let best = items[0], bd = Infinity;
    for (const it of items) { const dd = Math.abs(Math.atan2(Math.sin(phi - it.phi), Math.cos(phi - it.phi))); if (dd < bd) { bd = dd; best = it; } }
    const span = (best.back + best.front + gap) / Rg;
    return { it: best, x: Math.atan2(Math.sin(phi - best.phi), Math.cos(phi - best.phi)) / span };
  };
  /** Side walls whose top follows topU(φ) (height above R), each wallT thick at across ±zWall. */
  const walls = (zWall, wallT, topU, { segments = 1440 } = {}) => {
    const bottomU = tb - 0.12;
    for (const side of [-1, 1]) {
      const z0 = side * zWall;
      const profile = (phi) => {
        const u1 = Math.max(topU(phi), bottomU + 0.1);
        const h = wallT / 2;
        // A rounded top on a straight wall.
        return [[bottomU, z0 - h], [u1 - h * 0.6, z0 - h], [u1 - h * 0.15, z0 - h * 0.7], [u1, z0], [u1 - h * 0.15, z0 + h * 0.7], [u1 - h * 0.6, z0 + h], [bottomU, z0 + h]];
      };
      sweep(S, { r: R, segments, profile, ...(coverage < 1 ? { arc: [arcStart - gap0 * 0.4 / Rg, arcEnd + gap0 * 0.4 / Rg] } : {}) });
    }
  };

  const girdleU = Rg - R;
  /** A straight prong: from (r0, z0) through the girdle at (Rg, zg) up to its tip over the stones. */
  const post = (phi, z0, zg, zTip, r0, rTip) => {
    const path = [];
    for (let k = 0; k <= 6; k++) { const f = k / 6; path.push(at(phi, r0 + (Rg - r0) * f, z0 + (zg - z0) * f)); }
    for (let k = 1; k <= 3; k++) { const f = k / 3; path.push(at(phi, Rg + (rTip - Rg) * f, zg + (zTip - zg) * f)); }
    const side = Math.sign(zg) || 1;
    if (o.prongTip === 'claw') {
      wire(S, [...path, at(phi, rTip + pr * 0.2, zTip * 0.9)], { radius: (t) => pr * (1 - 0.6 * Math.max(0, (t - 0.8) / 0.2)), sides: 10 });
    } else if (o.prongTip === 'tab') {
      wire(S, path, { radius: pr, sides: 10, section: [1.35, 0.7], up: [0, 0, side], power: 3 });
    } else {
      wire(S, path, { radius: pr, sides: 10 });
      tipBead(path[path.length - 1], pr * 1.25);
    }
  };
  if (style === 'shared-prong') {
    // At every gap: two straight prongs, one each side, joined below the stones by a bar across
    // the band (a U), standing on the base band.
    const r0 = R + tb - 0.1;
    for (const j of [...junctions, ...ends]) {
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * z, side * z, side * z * 0.94, r0, Rg + crown * 0.5);
      slab(j.phi, -z, z, r0, Rg - 0.15, pr * 1.5);
    }
  } else if (style === 'airline') {
    // Straight prongs rising from the slim band, splaying out to the stones' edges, a pair at every
    // gap (one each side); nothing else under the stones.
    const r0 = R + tb - 0.15;
    for (const j of [...junctions, ...ends]) {
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * (Wb / 2 - pr * 0.35), side * z, side * z * 0.95, r0, Rg + crown * 0.55);
    }
  } else if (style === 'u-cut' || style === 'french' || style === 'fishtail') {
    const high = girdleU + crown * 0.05, low = girdleU - pav * (style === 'fishtail' ? 0.45 : 0.78);
    const shape = style === 'u-cut'
      ? (x) => { const k = Math.min(1, Math.abs(2 * x) / 0.84); return high - (high - low) * Math.sqrt(Math.max(0, 1 - k * k)); }
      : (x) => high - (high - low) * Math.max(0, 1 - Math.abs(2 * x) / 0.86);
    walls(mainAcross / 2 + wall / 2 - 0.06, wall, (phi) => (covers(phi) ? shape(cellAt(phi).x) : tb));
    for (const j of [...junctions, ...ends]) {
      const z = prongZ(j);
      for (const side of [-1, 1]) {
        if (style === 'french') {
          // French pavé: a bead pressed over the stones' edges at each junction.
          tipBead(at(j.phi, Rg + crown * 0.3, side * z), pr * 0.95);
        } else if (style === 'fishtail') {
          // Fishtail: the prong splits in two, one tip over each stone.
          for (const k of [-1, 1]) {
            const dphi = (k * pr * 0.75) / Rg;
            wire(S, [at(j.phi, Rg - 0.1, side * z), at(j.phi + dphi * 0.6, Rg + crown * 0.25, side * z), at(j.phi + dphi, Rg + crown * 0.42, side * z * 0.95)], { radius: pr * 0.55, sides: 8 });
          }
        } else prong(j.phi, side * z, { top: crown * 0.45, rail: girdleU * 0.6 + R });
      }
    }
    if (o.milgrain) for (const side of [-1, 1]) {
      const zw = side * (mainAcross / 2 + wall - 0.06);
      const a0 = coverage >= 1 ? 0 : arcStart, a1 = coverage >= 1 ? TAU : arcEnd;
      const n = Math.round(((a1 - a0) * Rg) / 0.05);
      milgrain(Array.from({ length: n }, (_, k) => { const phi = a0 + ((a1 - a0) * k) / n; return at(phi, R + shape(cellAt(phi).x) - 0.02, zw); }), 0.08);
    }
  } else if (style === 'channel') {
    const top = girdleU + crown * 0.38;
    walls(mainAcross / 2 + wall / 2 - 0.09, wall, (phi) => (covers(phi) ? top : tb));
    if (o.milgrain) for (const side of [-1, 1]) {
      const a0 = coverage >= 1 ? 0 : arcStart, a1 = coverage >= 1 ? TAU : arcEnd;
      const n = Math.round(((a1 - a0) * (R + top)) / 0.05);
      milgrain(Array.from({ length: n }, (_, k) => at(a0 + ((a1 - a0) * k) / n, R + top + 0.02, side * (mainAcross / 2 + wall - 0.09))), 0.08);
    }
  } else if (style === 'bar') {
    // Bars across the band, each overlapping its neighbours' girdles a little.
    const bt = gap + 0.14;
    for (const j of [...junctions, ...ends]) {
      const zEnd = mainAcross / 2 + 0.12;
      slab(j.phi, -zEnd, zEnd, R + tb - 0.12, Rg + crown * 0.3, bt);
    }
  } else if (style === 'basket') {
    for (const it of items) {
      // Prongs where the outline reaches furthest along its diagonals (or its tips).
      const dirs = prongDirections(it);
      for (const [da, dz] of dirs) {
        let best = it.outline[0], bv = -Infinity;
        for (const q of it.outline) { const v = q.along * da + q.across * dz; if (v > bv) { bv = v; best = q; } }
        const phi = it.phi + (best.along + Math.sign(best.along || da) * pr * 0.45) / Rg;
        const z = best.across + Math.sign(best.across || dz) * pr * 0.45;
        const pts = [at(it.phi + best.along * 0.3 / Rg, R + tb - 0.15, z * 0.35), at(it.phi + best.along * 0.8 / Rg, Rg - it.pav * 0.5, z * 0.9), at(phi, Rg + 0.02, z), at(phi - (best.along * 0.06) / Rg, Rg + it.top * 0.5, z * 0.95)];
        const path = curve(pts, { steps: 6 });
        wire(S, path, { radius: pr * 0.9, sides: 10 });
        if (o.prongTip !== 'claw') tipBead(path[path.length - 1], pr);
      }
      // The basket: a ring under the girdle joining the prongs.
      const ring = it.outline.filter((_, k) => k % 4 === 0).map((q) => at(it.phi + (q.along * 0.72) / Rg, Rg - it.pav * 0.5, q.across * 0.72));
      wire(S, ring, { radius: pr * 0.5, sides: 8, closed: true });
    }
  } else if (style === 'bezel' || style === 'half-bezel') {
    const rimTop = Rg + crown * 0.22, bottom = R + tb - 0.12;
    const h = rimTop - bottom, rMid = bottom + h / 2;
    for (const it of items) {
      const t = it.kind === 'dot' ? wall * 0.7 : wall;
      const path = it.outline.map((q) => at(it.phi + (q.along + q.nAlong * (t / 2 - 0.02)) / rMid, rMid, q.across + q.nAcross * (t / 2 - 0.02)));
      if (style === 'bezel') {
        wire(S, path, { radius: 1, section: [t / 2, h / 2], up: radialAt(it.phi), power: 4, closed: true, sides: 16 });
        if (o.milgrain) milgrain([...it.outline, it.outline[0]].map((q) => at(it.phi + (q.along + q.nAlong * t * 0.5) / rimTop, rimTop + 0.04, q.across + q.nAcross * t * 0.5)), 0.08);
      } else {
        // Only the sides across the band: two arcs.
        const thr = it.across * 0.24;
        for (const sign of [-1, 1]) {
          const arcPts = [];
          const n = it.outline.length;
          // Walk the outline starting opposite this side so each arc comes out in one piece.
          const startK = it.outline.reduce((b, q, k) => (q.across * sign < it.outline[b].across * sign ? k : b), 0);
          for (let k = 0; k < n; k++) { const kk = (startK + k) % n; if (it.outline[kk].across * sign > thr) arcPts.push(path[kk]); }
          if (arcPts.length > 3) wire(S, arcPts, { radius: 1, section: [t / 2, h / 2], up: radialAt(it.phi), power: 4, sides: 16 });
        }
      }
    }
  } else if (flat) {
    // Bead set: the stones sit in the band, each held by small beads where it meets its neighbours.
    const surfaceR = R + tb;
    const beadR = clamp(0.17 * d, 0.16, 0.42);
    for (const j of [...junctions, ...ends]) {
      for (const z of rowZ) {
        const zz = rows === 2 ? z : prongZ(j, beadR);
        for (const side of rows === 2 ? [1] : [-1, 1]) bead(S, at(j.phi, surfaceR + beadR * 0.25, rows === 2 ? zz : side * zz), beadR, 6);
      }
    }
    if (rows === 2) {
      // Beads either side of the double row's outer edges.
      for (const it of items) for (const side of [-1, 1]) bead(S, at(it.phi, surfaceR + beadR * 0.2, side * (mainAcross + 0.2)), beadR * 0.8, 6);
    }
    if (halo) {
      // A ring of tiny stones round each stone, in a fine collar of beads.
      for (const it of items) {
        if (it.kind !== 'main') continue;
        const ringPts = it.outline.map((q) => ({ along: q.along + q.nAlong * (micro / 2 + 0.1), across: q.across + q.nAcross * (micro / 2 + 0.1) }));
        let len = 0;
        for (let k = 0; k < ringPts.length; k++) { const a = ringPts[k], b = ringPts[(k + 1) % ringPts.length]; len += Math.hypot(b.along - a.along, b.across - a.across); }
        const count = Math.max(6, Math.floor(len / (micro + 0.08)));
        const stepLen = len / count;
        let acc = 0, next = 0, placed = 0;
        for (let k = 0; k < ringPts.length && placed < count; k++) {
          const a = ringPts[k], b = ringPts[(k + 1) % ringPts.length];
          const seg = Math.hypot(b.along - a.along, b.across - a.across);
          while (next <= acc + seg && placed < count) {
            const f = (next - acc) / Math.max(seg, 1e-9);
            const pa = a.along + (b.along - a.along) * f, pc = a.across + (b.across - a.across) * f;
            const phi = it.phi + pa / Rg;
            const micr = makeItem('dot', 'round', micro, it.gem === o.stoneColour2 && o.pattern === 'two-colour' ? o.stoneColour : 'diamond', false);
            placeStone(micr, phi, pc, R + tb - cut('round-accent').top * micro * 0.4);
            placed++; next += stepLen;
          }
          acc += seg;
        }
      }
    }
  }

  // ── Weights, carats, specs ──
  const metalVolume = { [o.metal]: baseVolume.volume };
  metalVolume[settingMetal] = (metalVolume[settingMetal] ?? 0) + S.volume;
  const metals = Object.entries(metalVolume).filter(([, v]) => v > 0).map(([metal, v]) => ({ metal, label: metalLabel(metal, o.karat), grams: round(gramsOf(v, metal, o.karat)) }));
  const stones = [...groups.values()];
  const stoneCount = stones.reduce((s, g) => s + g.matrices.length, 0);
  const carats = stones.reduce((s, g) => s + g.matrices.reduce((c, m) => c + caratsOf(g.cut, Math.hypot(m[0], m[1], m[2]), GEMS[g.gem]?.density ?? GEMS.diamond.density), 0), 0);
  const mainCount = items.filter((it) => it.kind === 'main').length * rows;
  // Carats by gem and by size (main stones and the small ones between), for pricing each kind.
  const byGem = new Map();
  for (const g of stones) {
    const kind = g.role === 'accent' && g.matrices.length && Math.hypot(g.matrices[0][0], g.matrices[0][1], g.matrices[0][2]) < d * 0.8 ? 'small' : 'main';
    const k = `${g.gem}|${kind}`;
    const e = byGem.get(k) ?? { gem: g.gem, kind, count: 0, carats: 0 };
    e.count += g.matrices.length;
    e.carats += g.matrices.reduce((c, m) => c + caratsOf(g.cut, Math.hypot(m[0], m[1], m[2]), GEMS[g.gem]?.density ?? GEMS.diamond.density), 0);
    byGem.set(k, e);
  }

  const Rtop = Rg + crown + 0.1;
  const width = Math.max(Wb, rows * mainAcross + (style === 'channel' || style.endsWith('cut') || style === 'french' || style === 'fishtail' ? 2 * wall : 0.4));
  const uvSize = [TAU * (R + tb), Wb];
  const parts = [
    { geometry: zones.base.finish(), metal: o.metal, finish: o.finish, uvSize },
    { geometry: zones.inner.finish(), metal: o.metal, finish: 'polished', inner: true, uvSize: [TAU * R, Wb] },
  ];
  if (S.count) parts.push({ geometry: S.finish(), metal: settingMetal, finish: 'polished' });

  return {
    options: o,
    parts,
    stones,
    specs: {
      kind: 'eternity',
      style, styleLabel: ETERNITY_STYLES[style].label,
      shape: o.shape, stoneSize: d, orientation: elongated(shapeKey) ? o.orientation : null,
      coverage: o.coverage, pattern: o.pattern,
      width: round(width), thickness: round(Rtop - R), size: o.size,
      metals, grams: round(metals.reduce((s, m) => s + m.grams, 0)), karat: o.karat,
      finishes: [o.finish], grooves: 0,
      stones: { count: stoneCount, main: mainCount, carats: round(carats), gem: o.stoneColour, byGem: [...byGem.values()].map((e) => ({ ...e, carats: round(e.carats) })) },
      engraving: String(o.engraving ?? '').trim(),
    },
    frame: { floor: -Rtop, radius: Rtop, inner: R, width, shadowReach: 0.4 },
  };
}

/** Where a basket's prongs go on a stone: its four diagonals, or its points. */
function prongDirections(it) {
  switch (it.key) {
    case 'marquise': return [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, c]) => (it.ns ? [a, c] : [c, a]));
    case 'pear': case 'heart': {
      const tip = it.flip ? -1 : 1;
      const p = it.ns ? [[tip, 0], [-tip, 0.8], [-tip, -0.8]] : [[0, tip], [0.8, -tip], [-0.8, -tip]];
      return it.key === 'heart' ? [...p, it.ns ? [0, 1] : [1, 0], it.ns ? [0, -1] : [-1, 0]].slice(0, 3) : p;
    }
    case 'trillion': return it.ns ? [[it.flip ? -1 : 1, 0], [it.flip ? 1 : -1, 1], [it.flip ? 1 : -1, -1]] : [[0, it.flip ? -1 : 1], [1, it.flip ? 1 : -1], [-1, it.flip ? 1 : -1]];
    default: return [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  }
}

/**
 * The base band: a rounded cross-section Wb wide and tb thick, its inside gently domed (comfort
 * fit). The outside and sides go in zones.base, the inside in zones.inner (for the engraving).
 * Returns its volume (by Pappus: area × path of its centroid).
 */
function baseBand(zones, R, Wb, tb) {
  const hw = Wb / 2, rr = Math.min(0.45, tb * 0.35, hw * 0.45);
  const comfort = Math.min(0.18, tb * 0.15);
  // Outer run: from the inside's left edge, up the side, over the top, down the right side.
  const outer = [];
  const arcPts = (cx, cy, a0, a1, n) => Array.from({ length: n + 1 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / n; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]; });
  outer.push([-hw, 0]);
  outer.push(...arcPts(-hw + rr, tb - rr, Math.PI, Math.PI / 2, 6));
  outer.push(...arcPts(hw - rr, tb - rr, Math.PI / 2, 0, 6));
  outer.push([hw, 0]);
  const inner = Array.from({ length: 25 }, (_, k) => { const s = 1 - (2 * k) / 24; return [s * hw, -comfort * (1 - s * s)]; });
  const segments = 360;
  const place = (phi, [v, u]) => at(phi, R + u, v);
  grid(zones.base, segments, outer.length, (i, j) => place((i / segments) * TAU, outer[j]), { wrapRows: true, uv: (i, j) => [i / segments, (outer[j][0] + hw) / Wb] });
  grid(zones.inner, segments, inner.length, (i, j) => place((i / segments) * TAU, inner[j]), { wrapRows: true, uv: (i, j) => [i / segments, (inner[j][0] + hw) / Wb] });
  orient(zones.base, 1);
  orient(zones.inner, -1);
  // Area of the closed loop (outer, then inner back across), and its centroid's height.
  const loop = [...outer, ...inner.slice(1, -1)];
  let A = 0, cy = 0;
  for (let k = 0; k < loop.length; k++) {
    const [x0, y0] = loop[k], [x1, y1] = loop[(k + 1) % loop.length];
    const c = x0 * y1 - x1 * y0;
    A += c; cy += (y0 + y1) * c;
  }
  A /= 2;
  const centroid = A ? cy / (6 * A) : tb / 2;
  return { volume: Math.abs(A) * TAU * (R + centroid) };
}

/** Points a surface's normals outwards from the finger (sign 1) or towards it (sign −1). */
function orient(m, sign) {
  if (!m.count) return;
  // The point furthest out (or furthest in) must face that way.
  let best = sign > 0 ? -Infinity : Infinity, k0 = 0;
  for (let k = 0; k < m.count; k++) {
    const r = Math.hypot(m.p[k * 3], m.p[k * 3 + 1]);
    if (sign > 0 ? r > best : r < best) { best = r; k0 = k; }
  }
  const p = [m.p[k0 * 3], m.p[k0 * 3 + 1], 0];
  const n = [m.n[k0 * 3], m.n[k0 * 3 + 1], m.n[k0 * 3 + 2]];
  if (vec.dot(n, vec.unit(p)) * sign >= 0) return;
  for (let k = 0; k < m.i.length; k += 3) { const t = m.i[k + 1]; m.i[k + 1] = m.i[k + 2]; m.i[k + 2] = t; }
  for (let k = 0; k < m.n.length; k++) m.n[k] = -m.n[k];
}
