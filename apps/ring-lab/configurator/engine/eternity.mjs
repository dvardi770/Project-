/**
 * Eternity bands: a row of stones round the finger, in the settings eternity bands are made in
 * (shared prong with a cup under each stone, scalloped, U-prong, notched-claw basket, prong and
 * bar, airline, joined bezels, halos, pavé or hidden-halo sides, slanted stones, double and
 * three rows, French pavé, channel, fishtail, bar, half bezel, bead set), in any of the shapes
 * the stones are cut in, north–south (across the finger) or east–west (along the band), all the
 * way round or part of the way (a plain band carries on round the rest), with dots of smaller
 * stones, alternating colours or alternating shapes. Stone sizes are in millimetres (0.1 mm
 * steps), like the wedding band's width.
 *
 * Built like a wedding band (band.mjs): the same parts (metal surfaces with their finish, the
 * inner surface separate for the engraving), stone groups and specs, so the stage, the engraving
 * and pricing take an eternity band as they take a wedding band. Metal weights come from the
 * volume of the pieces made (closed solids), plus the plain band's cross-section round the finger.
 *
 * Axes as in geometry.mjs: finger along z, band in the x-y plane, φ measured from the top.
 */
import { cut, caratsOf } from './cuts.mjs';
import { Mesh, grid, solid, band as sweep, bead, wire, curve, matrix, vec } from './geometry.mjs';
import { GEMS, gramsOf, metalLabel, euToDiameter } from './materials.mjs';
import { overlapCorrection, shellsOf, stoneShell } from './weight.mjs';

const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;

// ─── Menus ──────────────────────────────────────────────────────────────────

/**
 * The settings, in the order the menu lists them. base: the stones stand on a plain band that
 * goes all the way round; without one, the gallery under the stones is the band, open beneath
 * (and, all the way round, there is no solid inside to engrave).
 */
export const ETERNITY_STYLES = {
  'shared-prong': { label: 'Shared prong', note: 'Stones almost touching, a pair of shared prongs at every gap, each stone in its own round cup.', base: false },
  scalloped: { label: 'Scalloped', note: 'Shared prongs on arched sides: a scallop under every stone, open windows inside.', base: false },
  'u-prong': { label: 'U-prong', note: 'Square prongs on straight walls; each stone sits in its own box, open beneath.', base: false },
  basket: { label: 'Basket', note: 'Notched claws shared at every corner, a light basket under each stone.', base: false },
  'prong-bar': { label: 'Prong and bar', note: 'At every gap a pair of prongs joined by a bar across the band.', base: true },
  airline: { label: 'Airline', note: 'Stones raised on straight prongs above a slim band, open beneath.', base: true },
  bezel: { label: 'Bezel', note: 'Each stone in a smooth collar of metal, the collars joined all the way round.', base: false },
  halo: { label: 'Halo', note: 'Every stone framed by tiny diamonds, the frames touching.', base: false },
  'pave-gallery': { label: 'Pavé sides', note: 'Shared prongs, with a row of tiny diamonds along the sides under the stones.', base: false },
  'hidden-halo': { label: 'Hidden halo', note: 'Two rows of tiny diamonds round the sides beneath every stone.', base: false },
  slanted: { label: 'Slanted', note: 'Every stone turned at an angle in its own prongs.', base: false },
  'double-row': { label: 'Double row', note: 'Two rows side by side, sharing their prongs.', base: false },
  'three-row': { label: 'Three row', note: 'A channel of baguettes across the middle, a row of prong-set stones each side.', base: false },
  french: { label: 'French pavé', note: 'V-shaped cuts under each stone, held by fine beads.', base: true },
  pave: { label: 'Pavé', note: 'Rows of small stones side by side on a wider band, held by tiny beads between two polished edges.', base: true },
  channel: { label: 'Channel', note: 'Stones side by side between two walls.', base: true },
  fishtail: { label: 'Fishtail', note: 'Split prongs like a fish’s tail between the stones.', base: true },
  bar: { label: 'Bar', note: 'Slim bars across the band between the stones.', base: true },
  'half-bezel': { label: 'Half bezel', note: 'Collars on the sides only, open between stones.', base: true },
  bead: { label: 'Bead set', note: 'Stones set into the band, held by tiny beads.', base: true },
  flush: { label: 'Flush', note: 'Stones set level with the surface of a wide, smooth band, spaced apart.', base: true },
};
/** Older names of settings, for designs saved before they were renamed. */
const RENAMED = { 'u-cut': 'scalloped', 'shared-prong-bar': 'prong-bar' };

/** Shapes the stones can be cut in (cut keys), in menu order. */
export const ETERNITY_SHAPES = {
  round: { label: 'Round' }, oval: { label: 'Oval' }, cushion: { label: 'Cushion' }, emerald: { label: 'Emerald' },
  princess: { label: 'Princess' }, radiant: { label: 'Radiant' }, asscher: { label: 'Asscher' }, pear: { label: 'Pear' },
  marquise: { label: 'Marquise' }, heart: { label: 'Heart' }, baguette: { label: 'Baguette' }, trillion: { label: 'Trillion' },
};
/** Shapes with a point at one end, which can point the same way or take turns. */
export const POINTED = new Set(['pear', 'heart', 'trillion']);

export const COVERAGES = { full: { label: 'All round', f: 1 }, 'three-quarter': { label: '¾ round', f: 0.75 }, half: { label: '½ round', f: 0.5 }, third: { label: '⅓ round', f: 1 / 3 } };
/** North–south: a long stone's length runs across the finger; east–west: along the band. */
export const ORIENTATIONS = { 'north-south': { label: 'North–south' }, 'east-west': { label: 'East–west' } };
export const DIRECTIONS = { same: { label: 'All one way' }, alternate: { label: 'Taking turns' } };
export const PATTERNS = { single: { label: 'All alike' }, 'two-colour': { label: 'Two colours' }, 'two-shapes': { label: 'Two shapes' }, dots: { label: 'With dots' } };
export const PRONG_TIPS = { round: { label: 'Round' }, claw: { label: 'Claw' }, notched: { label: 'Notched' }, tab: { label: 'Square' } };
export const PRONG_WEIGHTS = { fine: { label: 'Fine', k: 0.8 }, classic: { label: 'Classic', k: 1 }, sturdy: { label: 'Sturdy', k: 1.25 } };
export const HEIGHTS = { low: { label: 'Low', k: 0.8 }, classic: { label: 'Classic', k: 1 }, high: { label: 'High', k: 1.25 } };
export const BASE_FINISHES = { polished: { label: 'Polished' }, satin: { label: 'Satin' } };
/** Pavé: how many rows of stones side by side. */
export const PAVE_ROWS = { 2: { label: '2 rows' }, 3: { label: '3 rows' }, 4: { label: '4 rows' } };
/** Flush: how far apart the stones are, as a share of a stone's width between neighbours. */
export const FLUSH_SPACINGS = { close: { label: 'Close', k: 0.8 }, classic: { label: 'Classic', k: 1.8 }, wide: { label: 'Wide', k: 3.5 } };

/** Stone sizes offered, in mm (the stone's width): 1.3 to 6 in 0.1 mm steps. */
export const STONE_SIZE = { min: 1.3, max: 6, step: 0.1 };

export const DEFAULT_ETERNITY = {
  style: 'shared-prong', shape: 'round', stoneSize: 2.5, orientation: 'north-south', direction: 'same',
  coverage: 'full', pattern: 'single', stoneColour: 'diamond', stoneColour2: 'sapphire', shape2: 'baguette',
  prongTip: 'round', prongWeight: 'classic', height: 'classic', milgrain: false, rows: 3, spacing: 'classic',
  metal: 'white', settingMetal: 'match', karat: '14k', finish: 'polished', size: 52,
  engraving: '', font: 'serif', engravingSize: 'medium', engravingAngle: 0,
};

/** Options with defaults filled in and anything unknown replaced. */
export function eternityOptions(input = {}) {
  const o = { ...DEFAULT_ETERNITY, ...input };
  if (RENAMED[o.style]) o.style = RENAMED[o.style];
  if (!ETERNITY_STYLES[o.style]) o.style = DEFAULT_ETERNITY.style;
  if (!ETERNITY_SHAPES[o.shape]) o.shape = DEFAULT_ETERNITY.shape;
  if (!ETERNITY_SHAPES[o.shape2]) o.shape2 = DEFAULT_ETERNITY.shape2;
  if (!COVERAGES[o.coverage]) o.coverage = 'full';
  if (!ORIENTATIONS[o.orientation]) o.orientation = 'north-south';
  if (!DIRECTIONS[o.direction]) o.direction = 'same';
  if (!PATTERNS[o.pattern]) o.pattern = 'single';
  if (!PRONG_TIPS[o.prongTip]) o.prongTip = 'round';
  if (!PRONG_WEIGHTS[o.prongWeight]) o.prongWeight = 'classic';
  if (!HEIGHTS[o.height]) o.height = 'classic';
  if (!BASE_FINISHES[o.finish]) o.finish = 'polished';
  if (!PAVE_ROWS[o.rows]) o.rows = DEFAULT_ETERNITY.rows;
  o.rows = Number(o.rows);
  if (!FLUSH_SPACINGS[o.spacing]) o.spacing = DEFAULT_ETERNITY.spacing;
  if (!GEMS[o.stoneColour]) o.stoneColour = 'diamond';
  if (!GEMS[o.stoneColour2]) o.stoneColour2 = 'sapphire';
  o.stoneSize = round(clamp(Number(o.stoneSize) || DEFAULT_ETERNITY.stoneSize, STONE_SIZE.min, STONE_SIZE.max), 1);
  return o;
}

/** Settings on a band cast with an opening on the inside under every stone. */
const OPEN_BENEATH = new Set(['french', 'fishtail', 'channel', 'bar', 'half-bezel', 'bead', 'pave', 'flush']);

/**
 * The pavé band's cross-section (outside run, [across, height] from the inside's left edge to its
 * right): rounded outer edges rising `rh` above the bed the stones sit in, each `rail` wide.
 */
function paveProfile(hw, t, rail, rh) {
  const r = Math.min(0.3, rail * 0.45);
  const arc = (cx, cy, a0, a1) => Array.from({ length: 6 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / 5; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  return [
    [-hw, 0], ...arc(-hw + r, t + rh - r, Math.PI, Math.PI / 2),
    [-hw + rail - 0.08, t + rh], [-hw + rail, t + rh - 0.06], [-hw + rail + 0.03, t], [hw - rail - 0.03, t],
    [hw - rail, t + rh - 0.06], [hw - rail + 0.08, t + rh], ...arc(hw - r, t + rh - r, Math.PI / 2, 0), [hw, 0],
  ];
}

// ─── Frames round the band ──────────────────────────────────────────────────

const at = (phi, r, z) => [r * Math.sin(phi), r * Math.cos(phi), z];
const radialAt = (phi) => [Math.sin(phi), Math.cos(phi), 0];
const tangentAt = (phi) => [Math.cos(phi), -Math.sin(phi), 0];

/**
 * A stone's outline in the band's frame: points {along, across} (mm) round its girdle, with the
 * outward normal, for a stone of width d whose length points at angle `ang` from the band's
 * direction towards +z (0: along the band, 90°: across it).
 */
function outlineInBand(cutKey, d, ang, count = 120) {
  const o = cut(cutKey).outline;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const pts = [];
  for (let i = 0; i < count; i++) {
    const { p, n } = o.at((i / count) * TAU);
    // Local x is the width, local z the length (scaled by d like the stone's mesh).
    const lx = p[0] * d, lz = p[1] * d;
    pts.push({ along: lz * ca + lx * sa, across: lz * sa - lx * ca, nAlong: n[1] * ca + n[0] * sa, nAcross: n[1] * sa - n[0] * ca });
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
 * the plain band flagged `inner` for the engraving), stone groups, specs (grams per metal,
 * stones, carats, setting) and the frame for the stage, as buildBand() does.
 */
export function buildEternity(input = {}) {
  const o = eternityOptions(input);
  const style = o.style, info = ETERNITY_STYLES[style];
  const R = euToDiameter(o.size) / 2;
  const settingMetal = o.settingMetal === 'match' ? o.metal : o.settingMetal;
  const heightK = HEIGHTS[o.height].k;
  const prongK = PRONG_WEIGHTS[o.prongWeight].k;
  const hasBase = info.base;

  // ── The stones ──
  const orientable = (key) => (cut(key).ratio ?? 1) > 1.08 || POINTED.has(key);
  const pointed = POINTED.has(o.shape);
  // Small rounds use the lighter accent cut (they are a few pixels across).
  const cutFor = (key, d) => (key === 'round' && d < 2.2 ? 'round-accent' : key);
  const angleFor = (key, flip) => {
    const base = style === 'slanted' ? 45 * DEG : orientable(key) && o.orientation === 'east-west' ? 0 : 90 * DEG;
    return base + (flip ? Math.PI : 0);
  };
  const makeItem = (kind, key, d, gem, flip = false, ang = angleFor(key, flip)) => {
    const outline = outlineInBand(key, d, ang);
    let lo = Infinity, hi = -Infinity, wlo = Infinity, whi = -Infinity;
    for (const q of outline) { lo = Math.min(lo, q.along); hi = Math.max(hi, q.along); wlo = Math.min(wlo, q.across); whi = Math.max(whi, q.across); }
    return { kind, key, cutKey: cutFor(key, d), d, ang, flip, gem, outline, back: -lo, front: hi, zMin: wlo, zMax: whi, across: whi - wlo, top: cut(key).top * d, pav: -cut(key).bottom * d, type: `${key}|${d}|${round(ang, 4)}` };
  };
  const d = o.stoneSize;
  const main0 = makeItem('main', o.shape, d, o.stoneColour);
  const mainAcross = main0.across;
  // The second shape, sized to reach as far across the band as the first.
  const d2 = round(d * (mainAcross / makeItem('main', o.shape2, d, o.stoneColour).across), 2);
  const dotSize = round(clamp(d * 0.42, 1, 1.8), 2);
  const template = (k) => {
    const flip = pointed && o.direction === 'alternate' ? k % 2 === 1 : false;
    if (o.pattern === 'dots') return [makeItem('main', o.shape, d, o.stoneColour, flip), makeItem('dot', 'round', dotSize, o.stoneColour)];
    if (o.pattern === 'two-colour') return [makeItem('main', o.shape, d, k % 2 ? o.stoneColour2 : o.stoneColour, flip)];
    if (o.pattern === 'two-shapes' && k % 2) return [makeItem('main', o.shape2, d2, o.stoneColour, POINTED.has(o.shape2) && o.direction === 'alternate' && k % 4 === 3)];
    return [makeItem('main', o.shape, d, o.stoneColour, flip)];
  };
  const usedKeys = o.pattern === 'two-shapes' ? [o.shape, o.shape2] : [o.shape];
  const pav = Math.max(...usedKeys.map((k) => -cut(k).bottom * (k === o.shape ? d : d2)), o.pattern === 'dots' ? -cut('round').bottom * dotSize : 0);
  const crown = cut(o.shape).top * d;

  // ── Proportions of each setting ──
  const pr = clamp(0.1 * d + 0.13, 0.22, 0.55) * prongK;       // prong radius
  const wall = clamp(0.1 * d + 0.18, 0.3, 0.6);                // wall / bezel thickness (settings on a band)
  const wt = clamp(0.05 * d + 0.16, 0.22, 0.42);               // cup and collar walls
  const micro = { halo: clamp(d * 0.17, 0.7, 1.1), 'pave-gallery': clamp(d * 0.14, 0.65, 1.0), 'hidden-halo': clamp(d * 0.13, 0.6, 0.95) }[style] ?? 0;
  const rows = style === 'double-row' ? 2 : 1;
  // Pavé: rows of stones side by side (gz apart) between two raised polished edges.
  const paveRows = style === 'pave' ? o.rows : 1;
  const gz = 0.12 + 0.02 * d, paveRail = clamp(0.2 * d + 0.3, 0.5, 0.75);
  // Three row: baguettes across the middle, as long as 1.7 of the outer stones.
  const bagLength = style === 'three-row' ? round(1.7 * d, 2) : 0;
  // Plain band under (or, for open settings, beyond) the stones: thickness and width.
  let tb = 0, Wb = 0;
  if (hasBase) {
    tb = 1.05 * heightK;
    if (['channel', 'french', 'fishtail'].includes(style)) Wb = mainAcross + 2 * wall - 0.1;
    else if (style === 'bead') { tb = pav * 0.85 + 0.75; Wb = mainAcross + 1.1; }
    // Prong and bar: the base is as wide as the stones and about half a stone thick (1.2 mm under
    // 2.6 mm stones). Airline: a slim band about half a stone wide and 0.3 of one thick (2.85 by
    // 1.6 mm under 5.3 mm stones), the stones raised above it on straight prongs.
    else if (style === 'prong-bar') { Wb = mainAcross; tb = clamp(0.46 * d, 1, 1.7) * heightK; }
    else if (style === 'airline') { Wb = clamp(mainAcross * 0.54, 1.4, 3.2); tb = clamp(0.3 * d, 1.1, 1.8) * heightK; }
    // Pavé: the rows and an edge each side; flush: a wide, thick, flat band (5.4 by 1.8 mm round 2 mm stones).
    else if (style === 'pave') { Wb = paveRows * mainAcross + (paveRows - 1) * gz + 2 * paveRail + 0.2; tb = clamp(pav + 0.95, 1.5, 2.1) * heightK; }
    else if (style === 'flush') { Wb = clamp(2 * mainAcross + 1.4, 3.6, 7.5); tb = clamp(pav + crown + 0.6, 1.6, 2.4); }
    else Wb = clamp(mainAcross * 0.55, 1.4, 3);
  }
  // Girdle height above the finger. Open settings: the culets just clear the finger (higher in a
  // slanted or high setting); on a band, as each setting sits on it.
  const lift = { 'shared-prong': 0.25, 'double-row': 0.25, scalloped: 0.35, 'u-prong': 0.35, slanted: 0.45 }[style] ?? 0.3;
  const gallery = { bar: 0.85, french: 0.85, fishtail: 0.85, channel: 0.62, 'half-bezel': 0.8 }[style] ?? 0.85;
  const ug = !hasBase ? pav + lift + (heightK - 1) * pav * 0.6
    : style === 'bead' ? tb - crown * 0.45
    : style === 'flush' ? tb - crown - 0.03
    : style === 'pave' ? tb - 0.04
    : style === 'prong-bar' ? tb + pav * 0.92 + 0.05
    : style === 'airline' ? tb + pav + clamp(0.085 * d, 0.25, 0.5) * heightK
    : tb + pav * gallery * heightK + 0.12;
  const Rg = R + ug;

  // Gap between neighbouring stones along the band, by setting.
  const tight = 0.12 + 0.02 * d;
  const gapOf = {
    'shared-prong': tight, 'pave-gallery': tight, 'hidden-halo': tight + 0.04, 'double-row': tight, 'three-row': tight,
    scalloped: 0.6 * pr + 0.08, 'u-prong': 0.75 * pr + 0.06, basket: 0.6 * pr + 0.1, 'prong-bar': 1.1 * pr, airline: 1.1 * pr,
    bezel: 2 * wt * 0.8, halo: 2 * (micro + 0.3) * 0.88, slanted: 0.18, french: 0.9 * pr, channel: 0.05, fishtail: pr,
    bar: 0.42 * prongK, 'half-bezel': 2 * wall * 0.7 + 0.1, bead: 0.12 + 0.6 * pr,
    pave: tight, flush: FLUSH_SPACINGS[o.spacing].k * d,
  };
  const gap0 = gapOf[style];

  // ── Laying the stones round the band ──
  // Centre to centre, two stones are as close as their outlines allow (slanted stones nest).
  const pitches = new Map();
  const pitch = (a, b) => {
    const key = `${a.type}>${b.type}`;
    if (!pitches.has(key)) {
      let m = -Infinity;
      const z0 = Math.max(a.zMin, b.zMin), z1 = Math.min(a.zMax, b.zMax);
      for (let k = 0; k <= 24; k++) { const z = z0 + ((z1 - z0) * k) / 24; m = Math.max(m, reachAt(a, z, 1) + reachAt(b, z, -1)); }
      pitches.set(key, m);
    }
    return pitches.get(key);
  };
  const coverage = COVERAGES[o.coverage].f;
  const C = TAU * Rg;
  const place = (list, g) => { let s = 0; list.forEach((it, i) => { it.s = s; if (i < list.length - 1) s += pitch(it, list[i + 1]) + g; }); };
  const fits = (list) => {
    place(list, gap0);
    const first = list[0], last = list[list.length - 1];
    return coverage >= 1 ? last.s + pitch(last, first) + gap0 <= C + 1e-6 : last.s + last.front + first.back <= coverage * C + 1e-6;
  };
  const items = [];
  for (let k = 0; ; k++) {
    const next = template(k);
    if (items.length && !fits([...items, ...next])) break;
    items.push(...next);
    if (items.length > 400) break;
  }
  // All round: an even number of stones when they take turns, and the gaps evened out to close.
  const takesTurns = o.pattern !== 'single' || (pointed && o.direction === 'alternate');
  if (coverage >= 1 && takesTurns && items.length % 2) items.pop();
  // Dots go between stones: all round the row ends on a dot (before the first stone), part way on a stone.
  if (o.pattern === 'dots' && coverage >= 1 && items[items.length - 1].kind === 'main') items.pop();
  if (o.pattern === 'dots' && coverage < 1 && items[items.length - 1].kind === 'dot') items.pop();
  const n = items.length;
  const gap = coverage >= 1 ? (C - items.reduce((s, it, i) => s + pitch(it, items[(i + 1) % n]), 0)) / n : gap0;
  place(items, gap);
  // Centres round the band, centred on the top for part-way bands.
  const covered = coverage >= 1 ? C : items[n - 1].s + items[n - 1].front + items[0].back;
  const shift = coverage >= 1 ? 0 : -covered / 2 + items[0].back;
  for (const it of items) it.phi = (it.s + shift) / Rg;
  const arcStart = coverage >= 1 ? 0 : (shift - items[0].back) / Rg, arcEnd = coverage >= 1 ? TAU : arcStart + covered / Rg;
  // Junctions between neighbours (and the two ends of a part-way row).
  const junctions = [];
  for (let i = 0; i < n; i++) {
    if (coverage < 1 && i === n - 1) break;
    const a = items[i], b = items[(i + 1) % n];
    const dist = pitch(a, b) + gap;
    junctions.push({ a, b, dist, phi: (a.s + shift + a.front + (dist - a.front - b.back) / 2) / Rg });
  }
  const ends = coverage < 1 ? [
    { a: null, b: items[0], dist: gap0, phi: arcStart - (gap0 * 0.5) / Rg },
    { a: items[n - 1], b: null, dist: gap0, phi: arcEnd + (gap0 * 0.5) / Rg },
  ] : [];

  /**
   * The inside's cells for a band with an opening under every stone: one cell per stone and row,
   * from the gap before it to the gap after; part way round, one plain cell (split like the rows)
   * round the rest.
   */
  function cellsRound(Zmin, Zmax, hole) {
    const full = coverage >= 1;
    const zs = [...rowZ].sort((a, b) => a - b);
    const strips = zs.map((z, k) => [k === 0 ? Zmin : (zs[k - 1] + z) / 2, k === zs.length - 1 ? Zmax : (z + zs[k + 1]) / 2, z]);
    const cells = [];
    items.forEach((it, i) => {
      const p0 = i === 0 ? (full ? junctions[n - 1].phi - TAU : ends[0].phi) : junctions[i - 1].phi;
      const p1 = i === n - 1 && !full ? ends[1].phi : junctions[i].phi;
      for (const [z0, z1, z] of strips) cells.push({ p0, p1, z0, z1, hole: hole(it, z, Math.min(z1 - z0, (p1 - p0) * R)) });
    });
    if (!full) for (const [z0, z1] of strips) cells.push({ p0: ends[1].phi, p1: ends[0].phi + TAU, z0, z1, hole: null });
    return cells;
  }
  // Inside: a round hole about 0.6 of the stone across, up to under its pavilion (or out through the band).
  const openingCells = (u) => cellsRound(-Wb / 2, Wb / 2, (it, z, room) => {
    const r = Math.min(0.3 * Math.min(it.across, it.back + it.front), room / 2 - 0.28);
    const top = Math.min(tb - 0.02, ug - it.pav * 0.3);
    if (r < 0.15 || top < 0.3) return null;
    return { phi: it.phi, z, edge: () => r, wall: [[0, top], [0, u(z) + 0.06]], volume: Math.PI * r * r * (top - u(z)) };
  });
  // Flush: a seat in the top the stone's shape, metal rubbed just over its girdle, a bright bevel round it.
  const seatCells = (Zmin, Zmax) => cellsRound(Zmin, Zmax, (it, z) => {
    const bevel = clamp(0.06 * it.d, 0.08, 0.16), lip = 0.03;
    const reach = (a) => {
      let best = it.outline[0], bd = Infinity;
      for (const q of it.outline) { const dd = Math.abs(Math.atan2(Math.sin(Math.atan2(q.across, q.along) - a), Math.cos(Math.atan2(q.across, q.along) - a))); if (dd < bd) { bd = dd; best = q; } }
      return Math.hypot(best.along, best.across);
    };
    const deep = ug - 0.25, area = (Math.PI * it.d * it.d) / 4;
    return { phi: it.phi, z, edge: (a) => reach(a) + bevel, wall: [[-bevel - lip, deep], [-bevel - lip, ug + 0.02]], volume: area * (tb - deep) };
  });

  // ── Meshes ──
  const zones = { base: new Mesh(), inner: new Mesh(), setting: new Mesh() };
  const S = zones.setting;
  const groups = new Map();
  const addStone = (cutKey, gem, m, role) => {
    const key = `${cutKey}|${gem}|${role}`;
    if (!groups.has(key)) groups.set(key, { cut: cutKey, gem, role, matrices: [] });
    groups.get(key).matrices.push(m);
  };
  const role = d >= 3.2 ? 'centre' : 'accent';

  // Rows across: two for the double row, the outer two of the three row, the pavé's rows.
  const sideZ = mainAcross / 2 + gap0 / 2;
  const rowZ = rows === 2 ? [-sideZ, sideZ]
    : style === 'three-row' ? [-(bagLength / 2 + wall + mainAcross / 2), bagLength / 2 + wall + mainAcross / 2]
    : Array.from({ length: paveRows }, (_, k) => (k - (paveRows - 1) / 2) * (mainAcross + gz));

  // The plain band: all the way round under settings on a band; under open settings set part of
  // the way, round the rest, its ends running into the first and last stones' galleries.
  let baseVolume = 0, shankArc = null, shank = { W: Wb, t: tb };
  if (hasBase) baseVolume = baseBand(zones, R, Wb, tb, null, { outer: style === 'pave' ? paveProfile(Wb / 2, tb, paveRail, clamp(crown * 0.55, 0.16, 0.4)) : null, openings: OPEN_BENEATH.has(style) ? openingCells : null, seats: style === 'flush' ? seatCells : null });
  else if (coverage < 1) {
    shank = { W: clamp(mainAcross * (rows === 2 ? 0.8 : 0.5), 1.8, 3.4) + (style === 'three-row' ? bagLength * 0.4 : 0), t: clamp(0.2 * d + 1.0, 1.3, 1.8) * heightK };
    const reach = (Math.min(items[0].back, items[n - 1].front) * 0.9) / Rg;
    shankArc = [arcEnd - reach, arcStart + TAU + reach];
    baseVolume = baseBand(zones, R, shank.W, shank.t, shankArc);
  }

  // Stones: girdle on the circle of radius Rg.
  const placeStone = (it, phi, z, r = Rg) => {
    const y = radialAt(phi), T = tangentAt(phi);
    const long = vec.add(vec.scale(T, Math.cos(it.ang)), [0, 0, Math.sin(it.ang)]);
    const x = vec.cross(y, long);
    addStone(it.cutKey, it.gem, matrix(x, y, long, it.d, at(phi, r, z)), it.kind === 'dot' ? 'accent' : role);
  };
  /** A small stone at a point, its table facing `up`. */
  const tinyStone = (size, p, up, gem = 'diamond') => {
    const long = Math.abs(up[2]) < 0.9 ? vec.unit(vec.cross(up, [0, 0, 1])) : [1, 0, 0];
    addStone('round-accent', gem, matrix(vec.cross(up, long), up, long, size, p), 'accent');
  };
  for (const it of items) for (const z of rowZ) placeStone(it, it.phi, z, it.kind === 'dot' && style !== 'bead' ? Rg + (it.pav - pav) * 0.5 : Rg);

  const tipBead = (p, r) => bead(S, p, r, 8);
  /** A prong tip at the end of a path: a bead, a claw, a notch (two lobes) or a square tab. */
  const tip = (path, radius, phi, side) => {
    const end = path[path.length - 1];
    if (o.prongTip === 'claw') {
      const t = vec.add(end, vec.scale(radialAt(phi), radius * 0.25));
      wire(S, [...path.slice(-3), [t[0], t[1], end[2] * 0.93]], { radius: (f) => radius * (1 - 0.6 * f), sides: 10 });
    } else if (o.prongTip === 'notched') {
      // A shared claw with a notch: one lobe over each stone (a little heart seen from above).
      const T = tangentAt(phi);
      for (const k of [-1, 1]) bead(S, vec.add(end, vec.scale(T, k * radius * 0.55)), radius * 0.78, 8);
    } else if (o.prongTip === 'tab') {
      wire(S, path.slice(-3), { radius: radius * 1.05, sides: 12, section: [1, 1], up: [0, 0, side || 1], power: 5 });
    } else tipBead(end, radius * 1.15);
  };
  /** A straight prong: from (r0, z0) through the girdle at (Rg, zg) up to its tip over the stones. */
  const post = (phi, z0, zg, zTip, r0, rTip, radius = pr) => {
    const path = [];
    for (let k = 0; k <= 6; k++) { const f = k / 6; path.push(at(phi, r0 + (Rg - r0) * f, z0 + (zg - z0) * f)); }
    for (let k = 1; k <= 3; k++) { const f = k / 3; path.push(at(phi, Rg + (rTip - Rg) * f, zg + (zTip - zg) * f)); }
    const square = o.prongTip === 'tab';
    wire(S, path, square ? { radius, sides: 12, section: [1, 1], up: [0, 0, Math.sign(zg) || 1], power: 5 } : { radius, sides: 10 });
    tip(path, radius, phi, Math.sign(zg));
  };
  /** A curved prong from the base up past the girdle to its tip over the stone. */
  const prong = (phi, z, { top = crown * 0.5, lean = 0, radius = pr, rail = Rg - pav * 0.55, from = R + tb - 0.15 } = {}) => {
    const side = Math.sign(z) || 1;
    const zBase = side * Math.min(Math.abs(z) * 0.7, Math.max(Wb / 2 - radius * 0.6, Math.abs(z) * 0.5));
    const path = curve([at(phi, from, zBase), at(phi, rail, z * 1.02), at(phi, Rg + 0.02, z), at(phi, Rg + top, z * (1 - lean))], { steps: 6 });
    wire(S, path, { radius, sides: 10 });
    tip(path, radius, phi, side);
  };
  /** The across-position where a prong between two stones fits (their outlines leave room). */
  const prongZ = (j, rCheck = pr) => {
    const a = j.a ?? j.b, b = j.b ?? j.a;
    const half = Math.min(a.across, b.across) / 2;
    // As far out towards the row's edge as it can be while still gripping both stones (the gap
    // between their outlines there no wider than about one and a half prongs), as CAD files place them.
    for (let z = half * 0.92; z >= half * 0.3; z -= half * 0.02) {
      const room = j.a && j.b ? j.dist - reachAt(j.a, z, 1) - reachAt(j.b, z, -1) : gap0;
      if (room <= 3 * rCheck) return z;
    }
    return half * 0.6;
  };
  /** A wire round the band through the covered arc at radius r, across-position z. */
  const rail = (r, z, radius, { a0 = arcStart, a1 = arcEnd } = {}) => {
    const full = coverage >= 1;
    const span = full ? TAU : a1 - a0;
    const m = Math.max(24, Math.round((span * r) / 0.25));
    const path = Array.from({ length: full ? m : m + 1 }, (_, k) => at((full ? 0 : a0) + (span * k) / m, r, z));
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
      ring.push([(r0 + r1) / 2 + (cu * (r1 - r0)) / 2, su * ht]);
    }
    const point = (i, k) => vec.add(at(phi, ring[k][0], i === 0 ? z0 : z1), vec.scale(T, ring[k][1]));
    // Every face must look outwards, sides and ends alike, or the bar's metal is miscounted.
    const facing = (a, b, c) => vec.cross(vec.sub(b, a), vec.sub(c, a));
    solid(S, () => {
      const first = S.i.length, firstVertex = S.count;
      grid(S, 2, N, point, { wrapCols: true });
      // Sides: away from the bar's own axis.
      const [a, b, c] = [S.i[first], S.i[first + 1], S.i[first + 2]].map((v) => [S.p[v * 3], S.p[v * 3 + 1], S.p[v * 3 + 2]]);
      const centre = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      const out = vec.sub(centre, at(phi, (r0 + r1) / 2, centre[2]));
      if (vec.dot(facing(a, b, c), out) < 0) {
        for (let k = first; k < S.i.length; k += 3) { const t = S.i[k + 1]; S.i[k + 1] = S.i[k + 2]; S.i[k + 2] = t; }
        for (let k = firstVertex * 3; k < S.n.length; k++) S.n[k] = -S.n[k];
      }
      for (const i of [0, 1]) {
        // Ends: away from the other end.
        const sign = Math.sign(i === 0 ? z0 - z1 : z1 - z0) || (i === 0 ? -1 : 1);
        const c0 = at(phi, (r0 + r1) / 2, i === 0 ? z0 : z1);
        const nrm = [0, 0, sign];
        const ci = S.vertex(c0, nrm);
        const ids = ring.map((_, k) => S.vertex(point(i, k), nrm));
        const forward = vec.dot(facing(c0, point(i, 0), point(i, 1)), nrm) > 0;
        for (let k = 0; k < N; k++) { if (forward) S.tri(ci, ids[k], ids[(k + 1) % N]); else S.tri(ci, ids[(k + 1) % N], ids[k]); }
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
  const walls = (zWall, wallT, topU, { segments = 1440, bottomU = Math.max(tb - 0.12, 0) } = {}) => {
    for (const side of [-1, 1]) {
      const z0 = side * zWall;
      const profile = (phi) => {
        const u1 = Math.max(topU(phi), bottomU + 0.1);
        const h = wallT / 2;
        // A rounded top on a straight wall.
        return [[bottomU, z0 - h], [u1 - h * 0.6, z0 - h], [u1 - h * 0.15, z0 - h * 0.7], [u1, z0], [u1 - h * 0.15, z0 + h * 0.7], [u1 - h * 0.6, z0 + h], [bottomU, z0 + h]];
      };
      sweep(S, { r: R, segments, profile, ...(coverage < 1 ? { arc: [arcStart - (gap0 * 0.4) / Rg, arcEnd + (gap0 * 0.4) / Rg] } : {}) });
    }
  };
  /**
   * A closed ridge round a stone's outline (cups, collars, ledges): section points [s, out, u]
   * place the outline scaled by s, then out mm along its outward normal, u mm above the finger.
   */
  const collar = (it, phi0, z0, section, step = 2) => {
    const ol = it.outline.filter((_, k) => k % step === 0);
    const pointAt = (i, j) => {
      const q = ol[i], [s, out, u] = section[j];
      const al = q.along * s + q.nAlong * out, ac = q.across * s + q.nAcross * out;
      return at(phi0 + al / (R + u), R + u, z0 + ac);
    };
    solid(S, () => grid(S, ol.length, section.length, pointAt, { wrapRows: true, wrapCols: true }));
  };
  /** The share of a stone's girdle its pavilion still fills at height u. */
  const pavilionAt = (it, u) => clamp((u - (ug - it.pav)) / it.pav, 0, 1);
  /**
   * A cup under a stone: its wall follows the pavilion from just under the girdle down to the
   * finger, a flange at the bottom round an opening under the culet.
   */
  const cup = (it, phi0, z0, { wallT = wt, top = ug - 0.22, hole = 0.5 } = {}) => {
    const uMid = ug * 0.5, uFl = Math.min(0.32, ug * 0.25);
    // The rim is tucked under the girdle, so from above only the stones and prongs show.
    collar(it, phi0, z0, [
      [0.97, wallT * 0.25, top],
      [Math.max(pavilionAt(it, (top + uMid) / 2), 0.86), wallT * 0.8, (top + uMid) / 2],
      [Math.max(pavilionAt(it, uMid), 0.82), wallT, uMid],
      [0.86, wallT * 0.8, 0.12],
      [0.84, wallT * 0.4, 0],
      [hole, 0, 0],
      [hole, 0, uFl],
      [Math.max(pavilionAt(it, uFl) + 0.06, hole + 0.12), 0, uFl],
      [Math.max(pavilionAt(it, uMid) + 0.04, 0.78), 0, uMid],
      [0.95, -0.02, top],
    ]);
  };
  /** Where an outline reaches furthest in a direction given in the stone's own frame [x, z]. */
  const outlinePoint = (it, [lx, lz]) => {
    const ca = Math.cos(it.ang), sa = Math.sin(it.ang);
    const da = lz * ca + lx * sa, dz = lz * sa - lx * ca;
    let best = it.outline[0], bv = -Infinity;
    for (const q of it.outline) { const v = q.along * da + q.across * dz; if (v > bv) { bv = v; best = q; } }
    return best;
  };
  /** Prongs of a stone of its own (slanted and halo settings): from below up to over its girdle. */
  const ownProngs = (it, z0, fromU, radius = pr * 0.85) => {
    for (const dir of prongDirections(it.key)) {
      const q = outlinePoint(it, dir);
      const al = q.along + q.nAlong * radius * 0.45, ac = q.across + q.nAcross * radius * 0.45;
      const path = curve([
        at(it.phi + (al * 0.55) / (R + fromU), R + fromU, z0 + ac * 0.55),
        at(it.phi + (al * 0.92) / (Rg - it.pav * 0.45), Rg - it.pav * 0.45, z0 + ac * 0.92),
        at(it.phi + al / Rg, Rg + 0.02, z0 + ac),
        at(it.phi + (al - q.nAlong * radius * 0.5) / Rg, Rg + it.top * 0.45, z0 + ac - q.nAcross * radius * 0.5),
      ], { steps: 6 });
      wire(S, path, { radius, sides: 10 });
      tip(path, radius, it.phi, Math.sign(ac));
    }
  };
  const allJunctions = [...junctions, ...ends];

  if (style === 'shared-prong' || style === 'pave-gallery' || style === 'hidden-halo') {
    // Each stone in a cup, the cups joined where they meet; a pair of short prongs at every gap.
    const wallT = style === 'shared-prong' ? wt : wt + micro * 0.55;
    for (const it of items) cup(it, it.phi, 0, { wallT });
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * z, side * z, side * z * 0.96, R + ug * 0.45, Rg + crown * 0.42);
    }
    if (micro) {
      // Tiny stones set into the cups' sides, facing out, away from where the cups meet.
      const levels = style === 'hidden-halo' ? [ug * 0.7, ug * 0.4] : [ug * 0.56];
      for (const it of items) for (const u of levels) {
        const s = Math.max(pavilionAt(it, u), 0.82);
        let last = null;
        for (const q of it.outline) {
          if (Math.abs(q.nAlong) > 0.5) continue;
          // Girdle level with the wall's face, so the crown stands proud and the pavilion sits in the wall.
          const al = q.along * s + q.nAlong * (wallT - micro * 0.04), ac = q.across * s + q.nAcross * (wallT - micro * 0.04);
          const p = at(it.phi + al / (R + u), R + u, ac);
          if (last && vec.len(vec.sub(p, last)) < micro + 0.07) continue;
          last = p;
          tinyStone(micro, p, vec.unit(vec.add(vec.scale(tangentAt(it.phi + al / (R + u)), q.nAlong), [0, 0, q.nAcross])));
        }
      }
    }
  } else if (style === 'double-row') {
    // Two rows of cups; prongs at the outer edges and one in the middle shared by four stones.
    for (const it of items) for (const z of rowZ) cup(it, it.phi, z);
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const zz of [-(sideZ + z), 0, sideZ + z]) post(j.phi, zz, zz, zz * 0.97, R + ug * 0.45, Rg + crown * 0.42);
    }
  } else if (style === 'scalloped') {
    // Side rails that arch down under every stone (the scallops), joined across by bars at the
    // bottom (open windows inside); shared prongs rise from the rails at every gap.
    const zw = mainAcross / 2 * 0.93, wallT = clamp(0.06 * d + 0.18, 0.26, 0.42);
    const high = ug - 0.15, low = Math.max(ug - main0.pav * 0.74, 0.55);
    walls(zw, wallT, (phi) => {
      if (!covers(phi)) return 0.4;
      const x = cellAt(phi).x, k = Math.min(1, Math.abs(2 * x) / 0.86);
      return high - (high - low) * Math.sqrt(Math.max(0, 1 - k * k));
    }, { bottomU: 0 });
    // A floor under each stone with a round opening, as the inside of a scalloped band is cast.
    for (const it of items) floorWithOpening(it, zw, 0.3);
    for (const j of allJunctions) {
      slab(j.phi, -zw, zw, R, R + 0.55, pr * 1.3);
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * zw, side * z, side * z * 0.96, R + high * 0.7, Rg + crown * 0.42);
    }
  } else if (style === 'u-prong') {
    // Straight walls a little wider than the stones, a cross wall at every gap and a floor with
    // an opening under each stone (a box per stone); square prongs rise from the walls.
    const zw = mainAcross / 2 + 0.16, wallT = clamp(0.06 * d + 0.2, 0.28, 0.45);
    walls(zw, wallT, (phi) => (covers(phi) ? ug - 0.06 : 0.4), { bottomU: 0 });
    for (const j of allJunctions) {
      const between = j.a && j.b ? Math.max(j.dist - j.a.front - j.b.back, 0.25) : 0.3;
      slab(j.phi, -zw, zw, R, R + ug - main0.pav * 0.55, between + 0.12);
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * zw, side * z, side * z * 0.97, R + ug * 0.6, Rg + crown * 0.38);
    }
    for (const it of items) floorWithOpening(it, zw, 0.32);
  } else if (style === 'basket') {
    // A frame under each girdle and another near the bottom, with claws shared at the corners.
    const wr = clamp(0.03 * d + 0.1, 0.14, 0.24);
    for (const it of items) {
      const loopAt = (s, u) => it.outline.filter((_, k) => k % 3 === 0).map((q) => at(it.phi + (q.along * s) / (R + u), R + u, q.across * s));
      // The top frame stays inside the girdle's outline, hidden under the stone.
      wire(S, loopAt(Math.min(0.84, pavilionAt(it, ug - it.pav * 0.3) + 0.06), ug - it.pav * 0.3), { radius: wr, sides: 8, closed: true });
      wire(S, loopAt(0.68, wr + 0.08), { radius: wr * 1.15, sides: 8, closed: true });
    }
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * z * 0.68, side * z, side * z * 0.97, R + 0.15, Rg + crown * 0.36, pr * 1.05);
    }
  } else if (style === 'bezel') {
    // A collar round each stone from the finger up over its girdle; neighbours' collars meet.
    const rimTop = ug + crown * 0.22, uMid = ug * 0.6, uFl = Math.min(0.3, ug * 0.25);
    for (const it of items) {
      const t = it.kind === 'dot' ? wt * 0.8 : wt;
      collar(it, it.phi, 0, [
        [1, t * 0.85, rimTop], [1, t, uMid], [0.98, t, 0.1], [0.95, t * 0.5, 0],
        [0.55, 0, 0], [0.55, 0, uFl], [Math.max(pavilionAt(it, uFl) + 0.06, 0.67), 0, uFl],
        [Math.max(pavilionAt(it, uMid) + 0.04, 0.8), 0, uMid], [1, -0.04, ug - 0.04], [0.955, 0, rimTop - 0.02],
      ]);
      if (o.milgrain) milgrain([...it.outline, it.outline[0]].map((q) => at(it.phi + (q.along + q.nAlong * t * 0.45) / (R + rimTop), R + rimTop + 0.03, q.across + q.nAcross * t * 0.45)), 0.08);
    }
  } else if (style === 'halo') {
    // A low cup, a ledge round the girdle carrying a ring of tiny stones, and four small prongs.
    const uL = ug - 0.05;
    for (const it of items) {
      cup(it, it.phi, 0, { top: ug - 0.3 });
      collar(it, it.phi, 0, [[1, 0.04, uL], [1, micro + 0.26, uL], [1, micro + 0.32, uL - 0.14], [1, micro + 0.24, uL - 0.5], [1, 0.04, uL - 0.5]]);
      // The tiny stones, evenly round the ledge.
      const ring = it.outline.map((q) => ({ al: q.along + q.nAlong * (micro / 2 + 0.12), ac: q.across + q.nAcross * (micro / 2 + 0.12) }));
      let len = 0;
      ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length]; len += Math.hypot(q.al - p.al, q.ac - p.ac); });
      const count = Math.max(8, Math.floor(len / (micro + 0.07)));
      let acc = 0, nextAt = 0, placed = 0;
      for (let k = 0; k < ring.length && placed < count; k++) {
        const p = ring[k], q = ring[(k + 1) % ring.length], seg = Math.hypot(q.al - p.al, q.ac - p.ac);
        while (nextAt <= acc + seg && placed < count) {
          const f = (nextAt - acc) / Math.max(seg, 1e-9);
          const phi = it.phi + (p.al + (q.al - p.al) * f) / (R + uL);
          tinyStone(micro, at(phi, R + uL - micro * 0.05, p.ac + (q.ac - p.ac) * f), radialAt(phi), it.gem === 'diamond' ? 'diamond' : 'diamond');
          placed++; nextAt += len / count;
        }
        acc += seg;
      }
      ownProngs(it, 0, ug - 0.5, pr * 0.7);
    }
  } else if (style === 'slanted') {
    // Each stone at an angle in its own prongs, a ring under it, two rails along the bottom.
    const zr = Math.max(mainAcross * 0.3, 0.8), rr = clamp(0.06 * d + 0.2, 0.28, 0.5);
    for (const it of items) {
      ownProngs(it, 0, rr * 0.9);
      const ring = it.outline.filter((_, k) => k % 3 === 0).map((q) => at(it.phi + (q.along * 0.66) / (Rg - it.pav * 0.45), Rg - it.pav * 0.45, q.across * 0.66));
      wire(S, ring, { radius: pr * 0.55, sides: 8, closed: true });
    }
    for (const side of [-1, 1]) rail(R + rr, side * zr, rr, shankArc ? { a0: arcStart - 0.05, a1: arcEnd + 0.05 } : {});
  } else if (style === 'three-row') {
    // The baguettes: across the middle, in a channel with a floor; the outer rows in cups.
    const bag = makeItem('main', 'baguette', round(bagLength / (cut('baguette').ratio ?? 2), 3), o.stoneColour, false, 90 * DEG);
    const ugB = Math.max(ug - 0.15, bag.pav + 0.45), RgB = R + ugB;
    const stepB = bag.back + bag.front + 0.06;
    const arcB = coverage >= 1 ? TAU * RgB : (arcEnd - arcStart) * RgB;
    const count = Math.max(1, Math.floor(arcB / stepB));
    const pitchB = coverage >= 1 ? arcB / count : stepB;
    for (let k = 0; k < count; k++) {
      const phi = coverage >= 1 ? (k * pitchB) / RgB : arcStart + (bag.back + k * pitchB) / RgB;
      placeStone({ ...bag, phi }, phi, 0, RgB);
    }
    const zc = bagLength / 2 + wall / 2 - 0.05;
    walls(zc, wall, (phi) => (covers(phi) ? ugB + bag.top * 0.3 : 0.4), { bottomU: 0 });
    sweep(S, { r: R, segments: 720, profile: () => [[0, -zc], [0.45, -zc], [0.45, zc], [0, zc]], ...(coverage < 1 ? { arc: [arcStart, arcEnd] } : {}) });
    for (const it of items) for (const z of rowZ) cup(it, it.phi, z);
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const zr of rowZ) for (const side of [-1, 1]) {
        const zz = zr + side * z;
        if (Math.abs(zz) < zc + wall * 0.5) continue;
        post(j.phi, zz, zz, zz - Math.sign(zz) * 0.05, R + ug * 0.45, Rg + crown * 0.42);
      }
    }
  } else if (style === 'prong-bar') {
    // At every gap: two straight prongs, one each side, joined below the stones by a bar across
    // the band (a U), standing on the base band.
    const r0 = R + tb - 0.1;
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * z, side * z, side * z * 0.94, r0, Rg + crown * 0.5);
      slab(j.phi, -z, z, r0, Rg - 0.15, pr * 1.5);
    }
  } else if (style === 'airline') {
    // Straight prongs rising from the slim band, splaying out to the stones' edges, a pair at every
    // gap (one each side); nothing else under the stones.
    const r0 = R + tb - 0.15;
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const side of [-1, 1]) post(j.phi, side * (Wb / 2 - pr * 0.35), side * z, side * z * 0.95, r0, Rg + crown * 0.55);
    }
  } else if (style === 'french' || style === 'fishtail') {
    // French pavé: a sharp V cut under every stone; fishtail: a rounded U, its posts forked at the top.
    const high = ug + crown * 0.05, low = ug - pav * (style === 'fishtail' ? 0.62 : 0.86);
    const shape = style === 'french'
      ? (x) => high - (high - low) * Math.max(0, 1 - Math.abs(2 * x) / 0.86)
      : (x) => high - (high - low) * Math.sqrt(Math.max(0, 1 - (Math.abs(2 * x) / 0.8) ** 2));
    walls(mainAcross / 2 + wall / 2 - 0.06, wall, (phi) => (covers(phi) ? shape(cellAt(phi).x) : tb));
    for (const j of allJunctions) {
      const z = prongZ(j);
      for (const side of [-1, 1]) {
        if (style === 'french') {
          // French pavé: a bead pressed over the stones' edges at each junction.
          tipBead(at(j.phi, Rg + crown * 0.3, side * z), pr * 1.05);
        } else {
          // Fishtail: the prong splits in two, one tip over each stone.
          for (const k of [-1, 1]) {
            const dphi = (k * pr * 1.05) / Rg;
            const path = curve([at(j.phi, Rg - 0.25, side * z), at(j.phi + dphi * 0.35, Rg + crown * 0.15, side * z), at(j.phi + dphi, Rg + crown * 0.45, side * z * 0.96)], { steps: 5 });
            wire(S, path, { radius: (f) => pr * 0.72 * (1 - 0.45 * f), sides: 10 });
            tipBead(path[path.length - 1], pr * 0.4);
          }
        }
      }
    }
    if (o.milgrain) for (const side of [-1, 1]) {
      const zw = side * (mainAcross / 2 + wall - 0.06);
      const m = Math.round(((arcEnd - arcStart) * Rg) / 0.05);
      milgrain(Array.from({ length: m }, (_, k) => { const phi = arcStart + ((arcEnd - arcStart) * k) / m; return at(phi, R + shape(cellAt(phi).x) - 0.02, zw); }), 0.08);
    }
  } else if (style === 'channel') {
    const top = ug + crown * 0.38;
    walls(mainAcross / 2 + wall / 2 - 0.09, wall, (phi) => (covers(phi) ? top : tb));
    if (o.milgrain) for (const side of [-1, 1]) {
      const m = Math.round(((arcEnd - arcStart) * (R + top)) / 0.05);
      milgrain(Array.from({ length: m }, (_, k) => at(arcStart + ((arcEnd - arcStart) * k) / m, R + top + 0.02, side * (mainAcross / 2 + wall - 0.09))), 0.08);
    }
  } else if (style === 'bar') {
    // Bars across the band, each overlapping its neighbours' girdles a little.
    for (const j of allJunctions) {
      const zEnd = mainAcross / 2 + 0.12;
      slab(j.phi, -zEnd, zEnd, R + tb - 0.12, Rg + crown * 0.3, gap + 0.14);
    }
  } else if (style === 'half-bezel') {
    const rimTop = Rg + crown * 0.22, bottom = R + tb - 0.12;
    const h = rimTop - bottom, rMid = bottom + h / 2;
    for (const it of items) {
      const t = it.kind === 'dot' ? wall * 0.7 : wall;
      const path = it.outline.map((q) => at(it.phi + (q.along + q.nAlong * (t / 2 - 0.02)) / rMid, rMid, q.across + q.nAcross * (t / 2 - 0.02)));
      // Only the sides across the band: two arcs.
      const thr = it.across * 0.24;
      for (const sign of [-1, 1]) {
        const arcPts = [];
        const m = it.outline.length;
        // Walk the outline starting opposite this side so each arc comes out in one piece.
        const startK = it.outline.reduce((b, q, k) => (q.across * sign < it.outline[b].across * sign ? k : b), 0);
        for (let k = 0; k < m; k++) { const kk = (startK + k) % m; if (it.outline[kk].across * sign > thr) arcPts.push(path[kk]); }
        if (arcPts.length > 3) wire(S, arcPts, { radius: 1, section: [t / 2, h / 2], up: radialAt(it.phi), power: 4, sides: 16 });
      }
    }
  } else if (style === 'bead') {
    // Bead set: the stones sit in the band, each held by small beads where it meets its neighbours.
    const beadR = clamp(0.17 * d, 0.16, 0.42);
    for (const j of allJunctions) {
      const zz = prongZ(j, beadR);
      for (const side of [-1, 1]) bead(S, at(j.phi, R + tb + beadR * 0.25, side * zz), beadR, 6);
    }
  } else if (style === 'pave') {
    // A bead where four stones meet, and one between each pair and the edge, at every gap.
    const beadR = clamp(0.2 * d, 0.2, 0.36);
    const pitchZ = mainAcross + gz, outerRow = ((paveRows - 1) / 2) * pitchZ;
    const lines = [-(outerRow + mainAcross / 2 + 0.02), ...rowZ.slice(1).map((z) => z - pitchZ / 2), outerRow + mainAcross / 2 + 0.02];
    for (const j of allJunctions) for (const z of lines) bead(S, at(j.phi, R + tb + beadR * 0.25, z), beadR, 6);
    if (o.milgrain) for (const side of [-1, 1]) {
      const rh = clamp(crown * 0.55, 0.16, 0.4), zm = side * (Wb / 2 - paveRail * 0.55);
      const m = Math.round((TAU * (R + tb)) / 0.05);
      milgrain(Array.from({ length: m + 1 }, (_, k) => at((TAU * k) / m, R + tb + rh + 0.02, zm)), 0.08);
    }
  }

  /** A floor between the walls under a stone, with a round opening under its culet. */
  function floorWithOpening(it, zw, thick) {
    const halfAlong = (it.back + it.front + gap) / 2 + 0.02;
    const hole = Math.min(it.across, it.back + it.front) * 0.3;
    const N = 48;
    const ray = (k) => {
      const a = (k / N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      // Where the ray leaves the cell (a rectangle with softened corners).
      const f = 1 / Math.max(Math.abs(ca) / halfAlong, Math.abs(sa) / zw) ** 1;
      return { ca, sa, f };
    };
    const section = [[0, 0], [1, 0], [1, thick], [0, thick]];
    solid(S, () => grid(S, N, section.length, (i, j) => {
      const { ca, sa, f } = ray(i);
      const [t, u] = section[j];
      const rr = hole + (f - hole) * t;
      return at(it.phi + (ca * rr) / (R + u), R + u, sa * rr);
    }, { wrapRows: true, wrapCols: true }));
  }

  // ── Weights, carats, specs ──
  // Metal counted once where settings overlap the band (the band keeps it) or each other, and
  // none in the stones' seats.
  const over = overlapCorrection([...shellsOf([zones.base, zones.inner], 'base'), ...shellsOf(S, 'setting')], stoneShell([...groups.values()]));
  const metalVolume = { [o.metal]: Math.max(0, baseVolume - (over.base ?? 0)) };
  metalVolume[settingMetal] = (metalVolume[settingMetal] ?? 0) + Math.max(0, S.volume - (over.setting ?? 0));
  const metals = Object.entries(metalVolume).filter(([, v]) => v > 0).map(([metal, v]) => ({ metal, label: metalLabel(metal, o.karat), grams: round(gramsOf(v, metal, o.karat)) }));
  const stones = [...groups.values()];
  const caratsOfGroup = (g) => g.matrices.reduce((c, m) => c + caratsOf(g.cut, Math.hypot(m[0], m[1], m[2]), GEMS[g.gem]?.density ?? GEMS.diamond.density), 0);
  const stoneCount = stones.reduce((s, g) => s + g.matrices.length, 0);
  const carats = stones.reduce((s, g) => s + caratsOfGroup(g), 0);
  const mainCount = items.filter((it) => it.kind === 'main').length * rowZ.length;
  // Carats by gem and by size (main stones and the small ones round or between them), for pricing each kind.
  const byGem = new Map();
  for (const g of stones) {
    const size = g.matrices.length ? Math.hypot(g.matrices[0][0], g.matrices[0][1], g.matrices[0][2]) : 0;
    const kind = g.role === 'accent' && size < d * 0.8 && style !== 'three-row' ? 'small' : 'main';
    const k = `${g.gem}|${kind}`;
    const e = byGem.get(k) ?? { gem: g.gem, kind, count: 0, carats: 0 };
    e.count += g.matrices.length;
    e.carats += caratsOfGroup(g);
    byGem.set(k, e);
  }

  const Rtop = Rg + crown + 0.1;
  // Width: as far across as any metal or stone reaches.
  let zMax = 0;
  for (const m of [zones.base, zones.inner, S]) for (let k = 2; k < m.p.length; k += 3) zMax = Math.max(zMax, Math.abs(m.p[k]));
  for (const z of rowZ) zMax = Math.max(zMax, Math.abs(z) + mainAcross / 2);
  const width = 2 * zMax;
  const innerArc = shankArc ? shankArc[1] - shankArc[0] : TAU;
  const parts = [];
  if (zones.base.count) parts.push({ geometry: zones.base.finish(), metal: o.metal, finish: o.finish, uvSize: [innerArc * (R + shank.t), shank.W] });
  if (zones.inner.count) parts.push({ geometry: zones.inner.finish(), metal: o.metal, finish: 'polished', inner: true, uvSize: [innerArc * R, shank.W] });
  if (S.count) parts.push({ geometry: S.finish(), metal: settingMetal, finish: 'polished' });

  return {
    options: o,
    parts,
    stones,
    specs: {
      kind: 'eternity',
      style, styleLabel: info.label,
      shape: o.shape, shape2: o.pattern === 'two-shapes' ? o.shape2 : null, stoneSize: d,
      orientation: style !== 'slanted' && (orientable(o.shape) || (o.pattern === 'two-shapes' && orientable(o.shape2))) ? o.orientation : null,
      coverage: o.coverage, pattern: o.pattern,
      width: round(width), thickness: round(Rtop - R), size: o.size,
      metals, grams: round(metals.reduce((s, m) => s + m.grams, 0)), karat: o.karat,
      finishes: [o.finish], grooves: 0,
      stones: { count: stoneCount, main: mainCount, carats: round(carats), gem: o.stoneColour, byGem: [...byGem.values()].map((e) => ({ ...e, carats: round(e.carats) })) },
      engravable: zones.inner.count > 0,
      engraving: zones.inner.count > 0 ? String(o.engraving ?? '').trim() : '',
    },
    frame: { floor: -Rtop, radius: Rtop, inner: R, width, shadowReach: 0.4 },
  };
}

/** Where a stone's own prongs go, as directions in its frame [x, z] (z: its length, a pear's point). */
function prongDirections(key) {
  switch (key) {
    case 'marquise': return [[0, 1], [0, -1], [1, 0], [-1, 0]];
    case 'pear': return [[0, 1], [0.8, -0.6], [-0.8, -0.6]];
    case 'heart': return [[0, -1], [0.85, 0.45], [-0.85, 0.45]];
    case 'trillion': return [[0, 1], [0.87, -0.5], [-0.87, -0.5]];
    default: return [[0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]];
  }
}

/**
 * The plain band: a rounded cross-section W wide and t thick, its inside gently domed (comfort
 * fit), all the way round or from φ0 to φ1 with flat ends. The outside and sides go in
 * zones.base, the inside in zones.inner (for the engraving). Returns its volume (by Pappus).
 */
function baseBand(zones, R, W, t, arc = null, { outer: outerShape = null, openings = null, seats = null } = {}) {
  const hw = W / 2, rr = Math.min(0.45, t * 0.35, hw * 0.45);
  const comfort = Math.min(0.18, t * 0.15);
  // Outer run: from the inside's left edge, up the side, over the top, down the right side.
  const outer = [];
  const arcPts = (cx, cy, a0, a1, m) => Array.from({ length: m + 1 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / m; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]; });
  if (outerShape) outer.push(...outerShape);
  else {
    outer.push([-hw, 0]);
    outer.push(...arcPts(-hw + rr, t - rr, Math.PI, Math.PI / 2, 6));
    outer.push(...arcPts(hw - rr, t - rr, Math.PI / 2, 0, 6));
    outer.push([hw, 0]);
  }
  const inner = Array.from({ length: 25 }, (_, k) => { const s = 1 - (2 * k) / 24; return [s * hw, -comfort * (1 - s * s)]; });
  const [a0, a1] = arc ?? [0, TAU];
  const segments = Math.max(24, Math.round((360 * (a1 - a0)) / TAU));
  const rowsN = arc ? segments + 1 : segments;
  const phiAt = (i) => a0 + ((a1 - a0) * i) / segments;
  const place = (phi, [v, u]) => at(phi, R + u, v);
  const run = (pts) => grid(zones.base, rowsN, pts.length, (i, j) => place(phiAt(i), pts[j]), { wrapRows: !arc, uv: (i, j) => [i / segments, (pts[j][0] + hw) / W] });
  let removed = 0;
  if (seats && !outerShape) {
    // A seat cut into the flat top for every stone: the sides and rounded edges as runs, the top in cells.
    run(outer.slice(0, 8));
    run(outer.slice(8));
    removed += cellSurface(zones.base, R, a0, a1, seats(-hw + rr, hw - rr), { u: () => t, uvAcross: (z) => (z + hw) / W, flip: true });
  } else run(outer);
  const u = (z) => -comfort * (1 - (z / hw) ** 2);
  if (openings) removed += cellSurface(zones.inner, R, a0, a1, openings(u), { u, uvAcross: (z) => (z + hw) / W });
  else grid(zones.inner, rowsN, inner.length, (i, j) => place(phiAt(i), inner[j]), { wrapRows: !arc, uv: (i, j) => [i / segments, (inner[j][0] + hw) / W] });
  orient(zones.base, 1);
  orient(zones.inner, -1);
  // Area of the closed loop (outer, then inner back across), and its centroid's height.
  const loopPts = [...outer, ...inner.slice(1, -1)];
  let A = 0, cy = 0;
  for (let k = 0; k < loopPts.length; k++) {
    const [x0, y0] = loopPts[k], [x1, y1] = loopPts[(k + 1) % loopPts.length];
    const c = x0 * y1 - x1 * y0;
    A += c; cy += (y0 + y1) * c;
  }
  A /= 2;
  const centroid = A ? cy / (6 * A) : t / 2;
  if (arc) {
    // Flat ends: the cross-section filled, facing away from the band.
    for (const [phi, sign] of [[a0, -1], [a1, 1]]) {
      const nrm = vec.scale(tangentAt(phi), sign);
      const mid = place(phi, [0, centroid]);
      const c = zones.base.vertex(mid, nrm);
      const ids = loopPts.map((p) => zones.base.vertex(place(phi, p), nrm));
      for (let k = 0; k < ids.length; k++) {
        const a = ids[k], b = ids[(k + 1) % ids.length];
        const pa = place(phi, loopPts[k]), pb = place(phi, loopPts[(k + 1) % ids.length]);
        const facing = vec.dot(vec.cross(vec.sub(pa, mid), vec.sub(pb, mid)), nrm);
        if (facing >= 0) zones.base.tri(c, a, b); else zones.base.tri(c, b, a);
      }
    }
  }
  return Math.abs(A) * (a1 - a0) * (R + centroid) - removed;
}

/**
 * A surface of the band made of cells round and across it ({ p0, p1 } in φ, { z0, z1 } across),
 * u(z) above the finger, each cell with or without an opening. An opening is { phi, z, edge(a):
 * its edge's distance from its centre (mm) in direction a, wall: [[out, height], …] its wall from
 * the far end to just short of the surface (out: mm beyond the edge), volume: metal it takes out }.
 * Neighbouring cells share their edges point for point. Raw normals face away from the finger
 * (towards it with `flip`), so a surface added to a mesh faces the same way as the mesh's other
 * runs before orient() turns them. Returns the metal the openings take out (mm³).
 */
function cellSurface(m, R, a0, a1, cells, { u, uvAcross, flip = false }) {
  const span = a1 - a0;
  const on = ([phi, z]) => at(phi, R + u(z), z);
  // The surface's own normal at (φ, z), away from the finger, from the slope of u across the band.
  const normalAt = ([phi, z]) => { const s = (u(z + 1e-3) - u(z - 1e-3)) / 2e-3; return vec.unit(vec.add(radialAt(phi), [0, 0, -s])); };
  /** Normals from the surface itself, not from neighbouring points (long steps round a curve tilt those). */
  const trueNormals = (first, rows, cols, fromCol, flatAt) => {
    for (let i = 0; i < rows; i++) for (let j = fromCol; j < cols; j++) {
      const k = (first + i * cols + j) * 3, nrm = normalAt(flatAt(i, j));
      const sign = nrm[0] * m.n[k] + nrm[1] * m.n[k + 1] + nrm[2] * m.n[k + 2] < 0 ? -1 : 1;
      m.n[k] = sign * nrm[0]; m.n[k + 1] = sign * nrm[1]; m.n[k + 2] = sign * nrm[2];
    }
  };
  const uvOf = ([phi, z]) => [(phi - a0) / span, uvAcross(z)];
  const lerp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const RINGS = [0, 0.3, 0.65, 1];
  let removed = 0;
  for (const { p0, p1, z0, z1, hole } of cells) {
    const nA = Math.max(3, Math.ceil(((p1 - p0) * R) / 0.16)), nZ = Math.max(3, Math.ceil((z1 - z0) / 0.16));
    if (!hole) {
      const pt = (i, j) => [p0 + ((p1 - p0) * i) / nA, flip ? z0 + ((z1 - z0) * j) / nZ : z1 - ((z1 - z0) * j) / nZ];
      trueNormals(grid(m, nA + 1, nZ + 1, (i, j) => on(pt(i, j)), { uv: (i, j) => uvOf(pt(i, j)) }), nA + 1, nZ + 1, 0, pt);
      continue;
    }
    // The cell's edge, anticlockwise in (φ, z) (clockwise with flip), corners included.
    const edge = [];
    for (let k = 0; k < nA; k++) edge.push([p0 + ((p1 - p0) * k) / nA, z0]);
    for (let k = 0; k < nZ; k++) edge.push([p1, z0 + ((z1 - z0) * k) / nZ]);
    for (let k = 0; k < nA; k++) edge.push([p1 - ((p1 - p0) * k) / nA, z1]);
    for (let k = 0; k < nZ; k++) edge.push([p0, z1 - ((z1 - z0) * k) / nZ]);
    if (flip) edge.reverse();
    const Rs = R + u(hole.z);
    const dirs = edge.map(([phi, z]) => Math.atan2(z - hole.z, (phi - hole.phi) * Rs));
    const ring = (a, d, r) => [hole.phi + (d * Math.cos(a)) / r, hole.z + d * Math.sin(a)];
    const nW = hole.wall.length;
    // Columns: the wall from its far end, the opening's edge, two rings out, the cell's edge.
    const flat = (i, j) => { const e = ring(dirs[i], hole.edge(dirs[i]), Rs); return j < nW ? e : lerp(e, edge[i], RINGS[j - nW]); };
    const point = (i, j) => {
      if (j >= nW) return on(flat(i, j));
      const [out, h] = hole.wall[j], [phi, z] = ring(dirs[i], hole.edge(dirs[i]) + out, R + h);
      return at(phi, R + h, z);
    };
    trueNormals(grid(m, edge.length, nW + RINGS.length, point, { wrapRows: true, uv: (i, j) => uvOf(flat(i, j)) }), edge.length, nW + RINGS.length, nW, flat);
    removed += hole.volume;
  }
  return removed;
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
