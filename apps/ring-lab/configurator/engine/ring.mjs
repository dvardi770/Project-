/**
 * The engagement ring builder's design engine: a centre stone (shape and carat), a head that
 * holds it and a shank (band), each made from measurements in millimetres, so every
 * combination fits by construction. Returns plain arrays for the renderer, plus the specs that
 * set the price: carats of every stone and grams of metal.
 *
 * Axes (see geometry.mjs): finger along z, band in the x-y plane, head at +y. Stones' length runs
 * along the finger (z).
 */
import { cut, caratsOf, widthForCarats, SHAPES, SIDE_SHAPES } from './cuts.mjs';
import { Mesh, band, wire, bead, loop, curve, superellipse, evenly, matrix, vec, grid, solid } from './geometry.mjs';
import { GEMS, METALS, gramsOf, metalLabel, usToDiameter } from './materials.mjs';
import { overlapCorrection, shellsOf, stoneShell } from './weight.mjs';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const HEADS = {
  halo:           { label: 'Halo', prongs: 4, halo: true },
  'six-prong':    { label: '6 Prong', prongs: 6 },
  compass:        { label: 'Compass', prongs: 4, compass: true },
  'four-prong':   { label: '4 Prong', prongs: 4 },
  'double-prong': { label: 'Double Prong', prongs: 4, pairs: true },
  'claw-prong':   { label: 'Claw', prongs: 4, claw: true },
  'hidden-halo':  { label: 'Hidden Halo', prongs: 4, hidden: true },
  'double-halo':  { label: 'Double Halo', prongs: 4, halo: true, double: true },
  // The four-prong head with a collar of small stones round its foot, just above the band.
  'secret-halo':  { label: 'Secret Halo', prongs: 4, collar: true },
  bezel:          { label: 'Bezel', prongs: 0, bezel: 'full' },
  'secret-bezel': { label: 'Secret Bezel', prongs: 4, bezel: 'secret' },
  tulip:          { label: 'Tulip', prongs: 4, tulip: true },
  'three-stone':  { label: 'Three Stone', prongs: 4, sides: true },
};

// w: band width (along the finger) and t: thickness, each [at the bottom, at the head].
export const SHANKS = {
  pave:              { label: 'Pavé', w: [1.9, 2.0], t: [1.75, 1.65], pave: { rows: 1, d: 1.25, end: 108 } },
  'classic-round':   { label: 'Classic Round', w: [2.0, 2.0], t: [2.0, 2.0], round: true },
  tapered:           { label: 'Tapered', w: [1.6, 2.6], t: [1.6, 1.75] },
  petite:            { label: 'Petite', w: [1.5, 1.6], t: [1.5, 1.45] },
  'knife-edge':      { label: 'Knife Edge', w: [2.1, 2.2], t: [1.95, 1.85], knife: true },
  classic:           { label: 'Classic', w: [2.0, 2.1], t: [1.75, 1.6] },
  bold:              { label: 'Bold', w: [3.0, 3.0], t: [1.9, 1.8] },
  'tapered-pave':    { label: 'Tapered Pavé', w: [1.7, 2.5], t: [1.7, 1.7], pave: { rows: 1, d: 1.1, end: 100 } },
  'half-pave':       { label: 'Petite Pavé', w: [1.6, 1.7], t: [1.55, 1.5], pave: { rows: 1, d: 1.0, end: 70 } },
  'french-pave':     { label: 'French Pavé', w: [1.9, 2.0], t: [1.75, 1.65], pave: { rows: 1, d: 1.25, end: 108 }, notch: 'v' },
  'u-pave':          { label: 'U-Pavé', w: [1.9, 2.0], t: [1.75, 1.65], pave: { rows: 1, d: 1.25, end: 108 }, notch: 'u' },
  cathedral:         { label: 'Cathedral', w: [2.0, 2.2], t: [1.75, 1.6], cathedral: true },
  'cathedral-pave':  { label: 'Cathedral Pavé', w: [2.0, 2.2], t: [1.75, 1.6], cathedral: true, pave: { rows: 1, d: 1.15, end: 95 } },
  'pave-edge':       { label: 'Pavé Edge', w: [2.5, 2.6], t: [1.75, 1.65], pave: { rows: 2, d: 0.85, end: 100 } },
  'knife-edge-pave': { label: 'Knife Edge Pavé', w: [2.2, 2.3], t: [1.95, 1.85], knife: true, pave: { rows: 2, d: 0.85, end: 100 } },
  channel:           { label: 'Channel Set', w: [2.6, 2.7], t: [1.75, 1.65], channel: { d: 1.45, end: 98 } },
  // Eight stones set flush (sunk into the band, tables level with it), spread evenly round it.
  'eight-stone':     { label: 'Eight Stone', w: [2.4, 2.5], t: [1.85, 1.8], flush: { count: 8, d: 1.5 } },
  'triple-pave':     { label: 'Triple Pavé', w: [3.2, 3.3], t: [1.75, 1.65], pave: { rows: 3, d: 0.95, end: 92 } },
  twist:             { label: 'Twist', strands: 2, twists: 9, strand: 0.68 },
  braided:           { label: 'Braided', strands: 3, twists: 17, strand: 0.56 },
  fluted:            { label: 'Fluted', w: [2.3, 2.3], t: [1.8, 1.7], flutes: 64 },
};

export const CARATS = [0.5, 0.75, 1, 1.5, 2, 2.5, 3];
export const RING_SIZES = Array.from({ length: 33 }, (_, i) => 3 + i * 0.25);   // US 3 to 11 in quarter sizes

export const DEFAULT_RING = {
  shape: 'round', carat: 1, gem: 'diamond', head: 'four-prong', shank: 'pave',
  headMetal: 'white', shankMetal: 'white', karat: '14k', accentGem: 'diamond', size: 6,
  // Three-stone side stones: shape, width across the band in mm (0: sized to the centre stone)
  // and lean in degrees (−1: down the shoulder to the band).
  sideShape: 'round', sideSize: 0, sideAngle: -1,
};

// Side stones' usual width (across the finger) as a share of the centre stone's width. The
// CAD's 5 × 3 mm tapered baguettes beside a 10.3 mm round are 0.29.
const SIDE_WIDTH = { round: 0.58, princess: 0.55, trillion: 0.6, oval: 0.48, pear: 0.48, marquise: 0.4, emerald: 0.48, baguette: 0.3, 'tapered-baguette': 0.3, 'half-moon': 0.7 };
/**
 * The largest side stone that keeps the centre stone the star: no wider than three quarters of
 * it, and no longer (along the band) than nine tenths of it.
 */
export const sideMax = (shape, centreWidth) => {
  const ratio = SIDE_SHAPES[shape] ? cut(shape).ratio : 1;
  return Math.floor(Math.max(1.5, Math.min(0.75 * centreWidth, (0.9 * centreWidth) / Math.max(ratio, 1))) * 10) / 10;
};
// Where a side stone's prongs go: towards its corners (directions in its own x, z).
// Baguettes are set as in the CAD: sloping steeply down the shoulder, their outer end held by a
// bar on a plate standing on the band. Other side stones follow the band, prongs all round.
const BAR_ENDS = new Set(['baguette', 'tapered-baguette']);
const sideProngDirections = (key, ratio) => key === 'trillion' ? [[0, -1], [0.87, 0.5], [-0.87, 0.5]]
  : key === 'half-moon' ? [[1, 0.35], [-1, 0.35], [0.75, -0.8], [-0.75, -0.8]]
  : [[1, ratio], [-1, ratio], [1, -ratio], [-1, -ratio]];

// Where the prongs go, as positions on the outline (degrees of each outline's own parameter).
const PRONGS = {
  round: { 4: [45, 135, 225, 315], 6: [0, 60, 120, 180, 240, 300] },
  oval: { 4: [52, 128, 232, 308], 6: [42, 90, 138, 222, 270, 318] },
  cushion: { 4: [45, 135, 225, 315], 6: [45, 135, 225, 315, 0, 180] },
  princess: { 4: [45, 135, 225, 315], 6: [45, 135, 225, 315, 0, 180] },
  emerald: { 4: [53, 127, 233, 307], 6: [53, 127, 233, 307, 0, 180] },
  pear: { 4: [180, 32, 328, 108, 252], 6: [180, 0, 40, 320, 110, 250] },
  marquise: { 4: [0, 180, 90, 270], 6: [0, 180, 62, 118, 242, 298] },
  radiant: { 4: [50, 130, 230, 310], 6: [50, 130, 230, 310, 0, 180] },
  asscher: { 4: [45, 135, 225, 315], 6: [45, 135, 225, 315, 0, 180] },
  // The point (180), the cleft (0) and the lobes.
  heart: { 4: [180, 0, 62, 298], 6: [180, 0, 40, 320, 112, 248] },
};

/** How far down the pavilion (0 girdle, 1 culet) a tulip's petals meet their prongs, and a cathedral's rail sits. */
const TULIP_TOP = 0.1, CATHEDRAL_RAIL = 0.2;

/** A halo's stones: bold, as the stores show them (a fifth of the centre's width), both rings of a double. */
const haloStone = (W, L) => clamp(0.2 * Math.min(W, L), 1.1, 1.9);

/** Builds a ring: metal meshes for the head and shank, stone placements, specs. */
export function buildRing(input = {}) {
  // Three stone: side stones leant so far that they would meet the band lift the whole head
  // instead of moving away from the centre stone, so they always touch it. A build that finds it
  // must stand taller says by how much, and the ring is built again that much higher.
  let raise = 0;
  for (let pass = 0; pass < 4; pass++) {
    const ring = makeRing(input, raise, pass === 3);
    if (!ring.raiseBy) return ring;
    raise += ring.raiseBy;
  }
}

/** One build, the three-stone head `raise` mm taller than it sits by itself; `last`: no more raising. */
function makeRing(input, raise, last) {
  const o = { ...DEFAULT_RING, ...input };
  if (!SHAPES[o.shape]) throw new Error(`unknown shape ${o.shape}`);
  const head = HEADS[o.head], shank = SHANKS[o.shank];
  if (!head) throw new Error(`unknown head ${o.head}`);
  if (!shank) throw new Error(`unknown shank ${o.shank}`);
  // Every prong head is made as the stores' solitaires are: the prongs sweep down past the
  // pavilion and draw together into one slim stem on the band, with a fine rail just under the
  // girdle and no basket below it; a bezel's rim stands on four such arms. Not the tulip (its
  // petals are the setting) or three stone (made as in the jeweller's CAD); under cathedral arches
  // the prongs close in a V that the arches meet (a secret halo keeps its stem there too).
  const peg = (!!head.prongs || head.bezel === 'full') && !head.tulip && !head.sides && (head.collar || !shank.cathedral);

  const R = usToDiameter(o.size) / 2;
  const centre = cut(o.shape);
  const W = widthForCarats(o.shape, o.carat);
  const L = W * centre.ratio;
  const depth = -centre.bottom * W;      // girdle middle to culet
  const crownH = centre.top * W;         // girdle middle to table

  const headMesh = new Mesh(), shankMesh = new Mesh();
  const stones = { centre: [], accent: [], channel: [], side: [] };

  // The band's top under the head, and how high the stone sits above it.
  const tTop = shank.strands ? shank.strand * 2 : shank.t[1];
  const bandTop = R + tTop;
  // Secret halo: a small ring of stones round the stem's foot, on the band, so the stone stands
  // above it.
  const collarD = clamp(0.12 * Math.min(W, L), 0.75, 0.95), collarH = collarD + 0.5;
  const clearance = head.collar ? collarH + 0.12 : head.hidden ? 1.25 : peg ? 0.95 : 0.85;
  const rp = clamp(0.066 * Math.min(W, L), 0.33, 0.62);    // prong radius
  // Three stone (as in the jeweller's CAD): the band stops at the side baskets and the basket's
  // lower ring lies on the finger in its place, so the centre stone sits low, its culet just over it.
  // The lower ring is flat and as thick as the bridge that runs into it from the band.
  const ringT = clamp(tTop * 0.5, 0.7, 0.9), ringW = clamp(rp * 1.5, 0.55, 0.95);
  const yGirdle = head.sides ? R + ringT + 0.25 + depth + raise : bandTop + depth + clearance;

  stones.centre.push(matrix([1, 0, 0], [0, 1, 0], [0, 0, 1], W, [0, yGirdle, 0]));

  const outlineAt = (deg) => {
    const { p, n } = centre.outline.at(deg * DEG);
    return { p: [p[0] * W, p[1] * W], n };
  };
  // A point beside the stone: at fraction f of the way down the pavilion, pushed out by `out` mm.
  const beside = (deg, f, out, y) => {
    const { p, n } = outlineAt(deg);
    const s = 1 - f * 0.92;
    return [p[0] * s + n[0] * out, y, p[1] * s + n[1] * out];
  };
  const outlineLoop = (count, f, out, y) => Array.from({ length: count }, (_, k) => beside((k / count) * 360, f, out, y));

  // ── Head ──
  let prongDegs = head.prongs ? PRONGS[o.shape][head.prongs === 6 ? 6 : 4] : [];
  // Compass: prongs north, south, east and west (on pointed shapes they stay at the points).
  if (head.compass && !['pear', 'marquise', 'heart'].includes(o.shape)) prongDegs = [0, 90, 180, 270];
  // Double prong: each prong split in two, side by side.
  const prongK = head.pairs ? 0.78 : 1;
  if (head.pairs) {
    const spread = clamp((1.25 * rp) / (Math.min(W, L) / 2) / DEG, 5, 14);
    prongDegs = prongDegs.flatMap((d) => [d - spread, d + spread]);
  }
  // Three stone (as the jeweller's CAD has it): the basket's lower ring lies in the band, on the
  // finger's curve, wider than the band; straight prongs rise from it to the girdle; a flat
  // collar joins them halfway down the pavilion. The side baskets grow out of the same ring and
  // collar, so the three read as one setting.
  const onBand = (q) => [q[0], Math.sqrt(Math.max((R + ringT / 2 + 0.01) ** 2 - q[0] ** 2, 0)), q[2]];
  const baseOf = (deg) => head.sides ? onBand(beside(deg, 0.45, rp * 0.6, 0)) : beside(deg, 0.72, rp * 0.6, bandTop + 0.25);
  const girdleOf = (deg) => beside(deg, 0, rp * 0.95, yGirdle);
  // On the straight line from a prong's base to the girdle, at height y.
  const prongLine = (deg, y) => {
    const a = baseOf(deg), b = girdleOf(deg);
    return vec.add(a, vec.scale(vec.sub(b, a), (y - a[1]) / (b[1] - a[1])));
  };
  // The collar: in the CAD from about a third to two thirds of the way down the pavilion.
  const yCollar = yGirdle - depth * 0.465, collarHalf = clamp(depth * 0.155, 0.35, 0.8);
  const collarLoop = (count) => Array.from({ length: count }, (_, k) => {
    const deg = (k / count) * 360, { n } = outlineAt(deg), q = prongLine(deg, yCollar);
    return [q[0] - n[0] * rp * 0.35, yCollar, q[2] - n[1] * rp * 0.35];
  });
  const lowerRing = head.sides ? outlineLoop(64, 0.45, rp * 0.6, 0).map(onBand) : null;
  // On a cathedral the arches hold the head, so the prongs run straight from the girdle down to a
  // small post on the band, a V under the stone.
  const vBasket = shank.cathedral && !peg && !head.tulip && !head.sides;
  const vBase = (deg) => beside(deg, 0.9, rp * 0.5, bandTop + 0.2);
  // Peg head: the prongs run down beside the pavilion and, below the culet, draw together into a
  // stem on the band.
  const pegPath = (deg) => [
    beside(deg, 0.98, rp * 0.3, bandTop - 0.1),
    beside(deg, 0.82, rp * 0.75, yGirdle - depth * 0.82),
    beside(deg, 0.45, rp * 1.0, yGirdle - depth * 0.45),
    girdleOf(deg),
  ];
  for (const deg of prongDegs) {
    const tip = beside(deg, 0, 0, 0);
    const { n } = outlineAt(deg);
    // A claw reaches further over the crown and tapers to a point.
    const top = head.claw
      ? [tip[0] * 0.9 + n[0] * rp * 0.2, yGirdle + crownH * 0.62, tip[2] * 0.9 + n[1] * rp * 0.2]
      : [tip[0] * 0.965 + n[0] * rp * 0.42, yGirdle + crownH * 0.5 + rp * 0.3, tip[2] * 0.965 + n[1] * rp * 0.42];
    const path = peg
      ? curve([...pegPath(deg), top], { steps: 7 })
      : head.sides
      ? curve([baseOf(deg), prongLine(deg, yCollar), girdleOf(deg), top], { steps: 7 })
      : head.tulip
        ? curve([beside(deg, TULIP_TOP + 0.04, rp * 0.95, yGirdle - depth * (TULIP_TOP + 0.04)), girdleOf(deg), top], { steps: 7 })
        : vBasket
          ? curve([vBase(deg), vec.scale(vec.add(vBase(deg), girdleOf(deg)), 0.5), girdleOf(deg), top], { steps: 7 })
          : curve([baseOf(deg), beside(deg, 0.5, rp * 1.05, yGirdle - depth * 0.5), girdleOf(deg), top], { steps: 7 });
    const taper = (t) => (head.claw && t > 0.8 ? 1 - ((t - 0.8) / 0.2) * 0.65 : 1);
    wire(headMesh, path, { radius: (t) => prongK * taper(t) * rp * (0.92 + 0.12 * Math.sin(Math.PI * Math.min(t * 1.4, 1)) - 0.06 * t), sides: 20 });
  }
  if (head.sides) {
    wire(headMesh, collarLoop(96), { radius: collarHalf, section: [Math.min(1, (rp * 0.45) / collarHalf), 1], up: [0, 1, 0], closed: true, sides: 20, power: 4 });
    wire(headMesh, lowerRing, { radius: ringT / 2, section: [ringW / ringT, 1], up: [0, 1, 0], closed: true, sides: 20, power: 4 });
  } else if (peg) {
    // A fine rail tucked just under the girdle joins the prongs; below it the head stays open. A
    // hidden halo's collar and a bezel's rim sit there and do the same.
    const fPeg = shank.cathedral ? CATHEDRAL_RAIL : 0.14;
    if (!head.hidden && !head.bezel) wire(headMesh, outlineLoop(72, fPeg, rp * 0.85, yGirdle - depth * fPeg), { radius: rp * 0.5, closed: true, sides: 14 });
    // The stem flares a little into the band, as cast.
    wire(headMesh, [[0, bandTop - 0.35, 0], [0, bandTop + 0.55, 0]], { radius: (t) => rp * (1.25 + 1.1 * (1 - smooth(0, 0.8, t))), sides: 24 });
  } else if (head.prongs) {
    // The tulip: a ring on the band where its petals meet. Under cathedral arches: a rail just
    // under the girdle where the arches meet it (halfway down on a hidden halo, whose stones sit
    // there), and below it the prongs close in a V on a small post, as the stores show it.
    const fRail = shank.cathedral && !head.hidden ? CATHEDRAL_RAIL : 0.5;
    if (!head.tulip) wire(headMesh, outlineLoop(72, fRail, rp * (fRail < 0.5 ? 0.95 : 1.1), yGirdle - depth * fRail), { radius: rp * 0.72, closed: true, sides: 16 });
    wire(headMesh, vBasket ? outlineLoop(48, 0.9, rp * 0.5, bandTop + 0.2) : outlineLoop(48, 0.72, rp * 0.6, bandTop + 0.25), { radius: rp * 0.85, closed: true, sides: 16 });
  }
  if (head.tulip) {
    // Petals drawn in wire, as on the stores' tulip settings: each prong grows from the tip of a
    // narrow, almond-shaped petal, open in the middle so the stone shows through. Below the petal its
    // two wires cross and run on down to the basket's ring between the prongs, where they meet the
    // wires of the petals either side, so low down the petals interlace.
    const spacing = 360 / prongDegs.length;
    const yTop = yGirdle - depth * TULIP_TOP, yBase = bandTop + 0.25, steps = 56, tCross = 0.3;
    const swing = (t) => t >= tCross
      ? spacing * 0.23 * Math.sin(Math.PI * ((t - tCross) / (1 - tCross)) ** 1.05) ** 0.85
      : -(spacing / 2) * ((tCross - t) / tCross) ** 1.3;
    for (const deg of prongDegs) for (const side of [-1, 1]) {
      const path = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const y = yBase + (yTop - yBase) * t;
        const f = Math.min(0.72, (yGirdle - y) / depth);
        const out = rp * (0.6 + 0.35 * Math.min(t * 4, 1) + 0.3 * Math.sin(Math.PI * t));
        path.push(beside(deg + side * swing(t), f, out, y));
      }
      wire(headMesh, path, { radius: rp * 0.68, sides: 14 });
    }
  }
  if (head.bezel === 'full') {
    // A metal rim round the girdle, its lip just over the crown's edge, held from below by four
    // arms that run down as a four-prong head's prongs do, into one stem on the band (under
    // cathedral arches, in a V to a small post).
    const path = outlineLoop(160, 0, 0, yGirdle);
    loop(headMesh, path, superellipse(0.16, -0.3, 0.4, 0.68, 3.2, 40));
    const under = (deg) => beside(deg, 0.1, 0.2, yGirdle - 0.8);
    for (const deg of PRONGS[o.shape][4]) {
      const arm = peg ? [...pegPath(deg).slice(0, -1), under(deg)] : [vBase(deg), vec.scale(vec.add(vBase(deg), under(deg)), 0.5), under(deg)];
      wire(headMesh, curve(arm, { steps: 7 }), { radius: (t) => rp * (0.92 + 0.12 * Math.sin(Math.PI * Math.min(t * 1.4, 1))), sides: 20 });
    }
    if (!peg) wire(headMesh, outlineLoop(48, 0.9, rp * 0.5, bandTop + 0.2), { radius: rp * 0.85, closed: true, sides: 16 });
  }
  if (head.bezel === 'secret') {
    // A thin rim hidden under the girdle.
    loop(headMesh, outlineLoop(140, 0.06, 0.1, yGirdle - 0.18), superellipse(0.12, -0.3, 0.34, 0.3, 2.6, 28));
  }
  const accent = cut('round-accent');
  const accentCrown = accent.top;
  // Where a cathedral's arches meet the head (f down the pavilion, out from it, at height y): the
  // rail under the girdle, or under the halo or bezel that stands out round the stone.
  let archSeat = head.tulip || head.hidden
    ? { f: head.tulip ? 0.6 : 0.5, out: rp * 1.15, y: yGirdle - depth * (head.tulip ? 0.6 : 0.5) }
    : { f: CATHEDRAL_RAIL, out: rp * 0.95, y: yGirdle - depth * CATHEDRAL_RAIL };
  if (head.bezel === 'full') archSeat = { f: 0, out: 0.16, y: yGirdle - 0.95 };
  if (head.halo) {
    // A ring of small stones tight round the centre stone, their tables level with its girdle.
    // The centre's prongs rise through small gaps in the ring, as on a real halo. A single halo
    // is bold, as the stores show it: stones about a fifth of the centre's width (1.3 mm round a
    // 1 ct) in a deep frame with a fine metal edge round the outside, about 9.7 mm across in all.
    const dh = haloStone(W, L);
    const offset = dh * 0.5 + 0.12;
    const yH = yGirdle - accentCrown * dh + 0.03;
    const path = outlineLoop(720, 0, offset, yH);
    const placed = stonesBetween(path, prongDegs.map((d) => Math.round(((d % 360) + 360) % 360 * 2) % 720), dh, rp * 2 + 0.12, 0.08);
    placeLoopStones(placed.points, placed.sizes, 6, stones.accent, path);
    const frame = superellipse(0.07 * dh, -0.45 * dh, 0.57 * dh, 0.41 * dh, 3.4, 32);
    loop(headMesh, evenly(path, 240).points, frame);
    loopBeads(headMesh, placed.points, dh, yH + 0.1 * dh, placed.gapAfter, path);
    archSeat = { f: 0, out: offset, y: yH - 0.86 * dh + 0.05 };
    if (head.double) {
      // A second ring of small stones round the first, a little lower.
      const offset2 = offset + dh * 0.98 + 0.06, yH2 = yH - 0.12;
      const path2 = outlineLoop(720, 0, offset2, yH2);
      const outer = stonesBetween(path2, [], dh, 0, 0.08);
      placeLoopStones(outer.points, outer.sizes, 6, stones.accent, path2);
      loop(headMesh, evenly(path2, 240).points, frame);
      loopBeads(headMesh, outer.points, dh, yH2 + 0.1 * dh, outer.gapAfter, path2);
      archSeat = { f: 0, out: offset2, y: yH2 - 0.86 * dh + 0.05 };
    }
  }
  if (head.hidden) {
    // Small stones tucked under the girdle, facing outwards: seen from the side, and from above
    // hidden by the centre stone. Every part of the ring, stones and the collar that holds them,
    // stays inside the girdle's outline (by 0.1 mm), and below the pavilion.
    const dh = clamp(0.13 * Math.min(W, L), 0.8, 1.3);
    const tilt = 58, cs = Math.cos(tilt * DEG), sn = Math.sin(tilt * DEG);
    const inset = 0.1 + 0.5 * dh * cs + accentCrown * dh * sn + 0.06;
    // The pavilion falls this much per mm in from the girdle.
    const slope = depth / (Math.min(W, L) / 2);
    const y = yGirdle - (inset + 0.5 * dh * cs) * slope - 0.5 * dh * sn - 0.08;
    const dense = outlineLoop(720, 0, -inset, y);
    // Seen from above, a stone must not show past the girdle: where a pear's, marquise's or
    // heart's outline narrows to a point, the stones stop short of it.
    const girdle = outlineLoop(240, 0, 0, 0).map((q) => [q[0], q[2]]);
    const hidden = (m) => {
      const P = accent.positions;
      for (let i = 0; i < P.length; i += 3) {
        const x = m[0] * P[i] + m[4] * P[i + 1] + m[8] * P[i + 2] + m[12];
        const z = m[2] * P[i] + m[6] * P[i + 1] + m[10] * P[i + 2] + m[14];
        if (!insidePolygon(girdle, x, z, 0.05)) return false;
      }
      return true;
    };
    // The collar that holds them, pulled in where it would show (its section reaches 0.18 of a
    // stone out from its path).
    const tuck = (path, d) => path.map((q) => {
      let k = 1;
      while (k > 0.5 && !insidePolygon(girdle, q[0] * k, q[2] * k, 0.18 * d + 0.05)) k -= 0.005;
      return [q[0] * k, q[1], q[2] * k];
    });
    const setRow = (points, sizes, tilt, path) => {
      const placed = [];
      placeLoopStones(points, sizes, tilt, placed, path);
      stones.accent.push(...placed.filter(hidden));
    };
    const { points, sizes } = stonesBetween(dense, prongDegs.map((d) => Math.round(((d % 360) + 360) % 360 * 2) % 720), dh, rp * 2 + 0.1, 0.07);
    setRow(points, sizes, tilt, dense);
    loop(headMesh, tuck(evenly(dense, 180).points, dh), superellipse(-0.22 * dh, -0.2 * dh, 0.4 * dh, 0.38 * dh, 2.6, 28));
    if (head.secret) {
      // A second row just below the first, further in as the pavilion narrows.
      const d2 = dh * 0.85;
      const drop = 0.5 * dh * sn + 0.5 * d2 * Math.sin(64 * DEG) + 0.08;
      const y2 = y - drop;
      const dense2 = outlineLoop(720, 0, -(inset + drop / slope), y2);
      const row2 = stonesBetween(dense2, prongDegs.map((d) => Math.round(((d % 360) + 360) % 360 * 2) % 720), d2, rp * 2 + 0.1, 0.07);
      setRow(row2.points, row2.sizes, 64, dense2);
      loop(headMesh, tuck(evenly(dense2, 160).points, d2), superellipse(-0.22 * d2, -0.15 * d2, 0.4 * d2, 0.45 * d2, 2.6, 24));
    }
  }

  if (head.collar) {
    // Secret halo: a small ring of stones round the stem's foot, sitting on the band, facing out,
    // held between a rail above and one below; the prongs dive inside it into the stem.
    const d = collarD, half = collarH / 2, yC = bandTop - 0.25 + half;
    // Round, and wide enough that the prongs pass inside it.
    let reach = 0;
    for (const deg of prongDegs) {
      for (const q of curve(pegPath(deg), { steps: 12 })) if (q[1] <= yC + half + 0.3) reach = Math.max(reach, Math.hypot(q[0], q[2]));
    }
    const ringR = Math.max(clamp(0.24 * Math.min(W, L), 1.45, 2), reach + rp + 0.6 * d + 0.05);
    const path = Array.from({ length: 720 }, (_, k) => [ringR * Math.cos((k / 720) * 2 * Math.PI), yC, ringR * Math.sin((k / 720) * 2 * Math.PI)]);
    const { points, sizes, gapAfter } = stonesBetween(path, [], d, 0, 0.12);
    placeLoopStones(points, sizes, 90, stones.accent, path);
    const ring = evenly(path, 180).points;
    loop(headMesh, ring, superellipse(-0.3 * d, 0, 0.3 * d, half, 4, 28));
    for (const sy of [-1, 1]) loop(headMesh, ring, superellipse(0.02 * d, sy * (half - 0.12), 0.26 * d, 0.13, 2.6, 20));
    // Small beads between the stones, top and bottom.
    points.forEach((a, k) => {
      if (gapAfter[k]) return;
      const b = points[(k + 1) % points.length], c = vec.scale(vec.add(a, b), 0.5);
      const { o } = outwardAt(c, path);
      for (const sy of [-1, 1]) bead(headMesh, vec.add(vec.add(c, vec.scale(o, 0.12 * d)), [0, sy * 0.3 * d, 0]), 0.13 * d, 6);
    });
  }

  // Three stone: a stone either side of the centre (any of SIDE_SHAPES), its wide end tucked
  // under the centre stone's girdle and sloping down the shoulder to the band, as in the
  // jeweller's CAD. Its basket is part of the centre's: a frame under its girdle that meets the
  // centre's collar, inner prongs rising from the centre's lower ring alongside the centre's
  // prongs, and at the outer end a plate standing on the band with a bar over a baguette's end,
  // or prongs that stand on the band. Under the stone the gallery stays open.
  // The side stone's length runs along the band; its +z end faces the centre stone.
  const headReach = head.halo ? haloStone(W, L) * (head.double ? 2.2 : 1.2) + 0.2 : rp * 2.2;
  let sideReach = 0, sideFoot = 0, sideRail = null, sideInfo = null, bandGap = 0, bridge = null;
  const sideKey = SIDE_SHAPES[o.sideShape] ? o.sideShape : 'round';
  if (head.sides) {
    const sc = cut(sideKey);
    const maxWidth = sideMax(sideKey, Math.min(W, L));
    const autoWidth = clamp((SIDE_WIDTH[sideKey] ?? 0.5) * Math.min(W, L), Math.min(2, maxWidth), maxWidth);
    const ws = Number(o.sideSize) > 0 ? clamp(Number(o.sideSize), 1.5, maxWidth) : autoWidth;
    const sDepth = -sc.bottom * ws, sCrown = sc.top * ws;
    const srp = clamp(0.085 * Math.min(ws, ws * sc.ratio) + 0.17, 0.3, 0.5);
    // The frame under the girdle: its top a little below it, about as deep as the pavilion.
    const fTop = Math.max(0.22 * sDepth, 0.22), fH = clamp(0.75 * sDepth, 0.55, 1.15), fT = srp * 0.95;
    const fMid = -(fTop + fH / 2), fLow = -(fTop + fH);
    const gap = 0.12 + rp * 0.2;                       // side girdle to centre girdle
    // The stone's outline at its size: how far it reaches towards the centre and away from it,
    // and how wide its outer end is.
    const oc = sc.outline.centre ?? [0, 0];
    let zFront = -Infinity, zBack = Infinity;
    for (let i = 0; i < 360; i++) { const { p } = sc.outline.at((i / 360) * 2 * Math.PI); zFront = Math.max(zFront, p[1] * ws); zBack = Math.min(zBack, p[1] * ws); }
    let endHalf = 0, tOut = 0;
    for (let i = 0; i < 720; i++) {
      const t = (i / 720) * 2 * Math.PI, { p } = sc.outline.at(t);
      if (p[1] * ws <= zBack + 0.08 * (zFront - zBack)) endHalf = Math.max(endHalf, Math.abs(p[0] * ws));
      if (p[1] * ws <= zBack + 1e-6) tOut = t;
    }
    const flatEnd = BAR_ENDS.has(sideKey);
    const plateT = Math.max(0.7, srp * 1.9), plateHalf = Math.max(endHalf + (flatEnd ? 0.05 : srp * 0.3), srp * 1.3);
    // The centre stone's half-width along x at its girdle, and down its pavilion. The side
    // stone's frame may meet the centre's collar (that joins the baskets), not its stone.
    let inner = 0;
    for (let deg = 0; deg < 360; deg += 2) inner = Math.max(inner, Math.abs(beside(deg, 0, 0, 0)[0]));
    const pavilionAt = (y) => inner * (1 - clamp((yGirdle - y) / depth, 0, 1) * 0.92);
    // Seen from above, the side stone may only just slip under the girdle's edge.
    const clearAt = (y) => Math.max(pavilionAt(y), y < yGirdle ? inner * 0.95 : inner) + gap;
    const bandAt = (phi) => R + (shank.strands ? shank.strand * 2 : shankShape(shank, phi).t);
    const aboveBand = (q) => Math.hypot(q[0], q[1]) - bandAt(Math.atan2(q[0], q[1]));
    // Where the stone's points are (in the band's x-y plane) for a placement.
    const toBand = (s, ly, lz) => [s.c[0] + s.up[0] * ly - s.right[0] * lz, s.c[1] + s.up[1] * ly - s.right[1] * lz];
    // The lowest points of stone and frame above the band (outer end, middle, culet), with the
    // head `lift` mm higher.
    const lowest = (s, lift = 0) => Math.min(...[[fLow, zBack], [fLow, (zBack + zFront) / 2], [-sDepth, oc[1] * ws]].map(([ly, lz]) => {
      const [x, y] = toBand(s, ly, lz);
      return aboveBand([x, y + lift]);
    }));
    const pose = (c, th) => ({ phi: Math.atan2(c[0], c[1]), th, c, right: [Math.cos(th), -Math.sin(th)], up: [Math.sin(th), Math.cos(th)] });
    // The frame's inner end sits on the centre's collar, its middle level with the collar's, so
    // the lines of the three baskets run into each other (as in the CAD). xJ: how far out along
    // the band that joint is. Leant steeply, the side stone pushes in past the collar's outer face
    // (the frame then runs into the collar), so that it still touches the centre stone.
    const collarFace = Math.max(...collarLoop(96).map((q) => q[0])) + rp * 0.45;
    const zJoin = zFront - fT * 0.05;
    const placeAt = (xJ, th) => {
      const up = [Math.sin(th), Math.cos(th)], right = [Math.cos(th), -Math.sin(th)];
      return pose([xJ - up[0] * fMid + right[0] * zJoin, yCollar - up[1] * fMid + right[1] * zJoin], th);
    };
    const manual = Number(o.sideAngle) >= 0;
    const tilt = (xJ) => {
      if (manual) return clamp(Number(o.sideAngle), 0, 60) * DEG;
      if (flatEnd) {
        // A baguette slopes down the shoulder until its outer end nearly meets the band.
        let lo = 0, hi = 62 * DEG;
        for (let k = 0; k < 16; k++) { const mid = (lo + hi) / 2; if (lowest(placeAt(xJ, mid)) >= 0.35) lo = mid; else hi = mid; }
        return lo;
      }
      // Others lean a little less than the band beneath them, tables turned up to the light.
      let th = 0;
      for (let k = 0; k < 6; k++) th = 0.7 * placeAt(xJ, th).phi;
      return th;
    };
    // The inner end of the side stone's girdle, and the top of its crown there, clear of the
    // centre stone; the frame (its face just inside the girdle's edge) as clear of its pavilion.
    const touching = (s) => {
      const [px, py] = toBand(s, 0, zFront), [fx, fy] = toBand(s, fLow, zFront);
      return px >= clearAt(py + sCrown * 0.5) && px >= clearAt(py) && fx >= pavilionAt(fy) + gap;
    };
    // As close in as `ok` allows.
    const closest = (ok) => {
      let lo = 0, hi = collarFace + 10;
      for (let k = 0; k < 44; k++) { const mid = (lo + hi) / 2; if (ok(placeAt(mid, tilt(mid)))) hi = mid; else lo = mid; }
      return hi;
    };
    // Against the centre stone; the stone and frame clear of the band too.
    let xJoin = closest(touching);
    if (lowest(placeAt(xJoin, tilt(xJoin))) < 0.3) {
      if (!last) {
        // Leant this far, the side stones would meet the band: the head stands taller (the
        // least that clears it, found by halving) and the ring is built again.
        let lo = 0, hi = 8;
        const s0 = placeAt(xJoin, tilt(xJoin));
        for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (lowest(s0, mid) >= 0.3) hi = mid; else lo = mid; }
        return { raiseBy: hi + 0.02 };
      }
      xJoin = closest((s) => touching(s) && lowest(s) >= 0.3);
    }
    const s = placeAt(xJoin, tilt(xJoin));
    const prongTs = sideProngDirections(sideKey, sc.ratio).map((d) => {
      let best = 0, bv = -Infinity;
      for (let i = 0; i < 720; i++) { const t = (i / 720) * 2 * Math.PI; const { p } = sc.outline.at(t); const v = p[0] * d[0] + p[1] * d[1]; if (v > bv) { bv = v; best = t; } }
      return { t: best, inner: d[1] > 0 };
    });
    // Outer prongs that nearly meet (at a point) become one.
    let outerTs = prongTs.filter((q) => !q.inner).map((q) => q.t);
    if (outerTs.length === 2) {
      const [a, b] = outerTs.map((t) => sc.outline.at(t).p);
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) * ws < srp * 2.6) outerTs = [tOut];
    }
    let plateFoot = [0, 0], footHalf = 0;
    for (const sx of [-1, 1]) {
      const right = [s.right[0], sx * s.right[1], 0], up = [sx * s.up[0], s.up[1], 0];
      // The stone's own axes: x across the band (along the finger), y up through its table,
      // z towards the centre stone. Mirrored on the left so both are right-handed.
      const X = [0, 0, sx], Zc = vec.scale(right, -sx);
      const c = [sx * s.c[0], s.c[1], 0];
      const local = (lx, ly, lz) => vec.add(vec.add(vec.add(c, vec.scale(X, lx)), vec.scale(up, ly)), vec.scale(Zc, lz));
      // A point beside the stone: f of the way down the pavilion, `out` mm outside it.
      const at = (t, f, out, ly) => {
        const { p, n } = sc.outline.at(t);
        const k = 1 - f * 0.92;
        return local((oc[0] + (p[0] - oc[0]) * k) * ws + n[0] * out, ly, (oc[1] + (p[1] - oc[1]) * k) * ws + n[1] * out);
      };
      stones.side.push(matrix(X, up, Zc, ws, c));
      const prongRadius = (u) => srp * (0.92 + 0.12 * Math.sin(Math.PI * Math.min(u * 1.4, 1)) - 0.06 * u);
      // Prong tips rise just past the table, hooked over the girdle's edge (as in the CAD).
      const tip = (t) => at(t, 0.035, srp * 0.42, sCrown * 0.9 + srp * 0.35);
      // The frame: a flat rail just inside the girdle's edge, under it.
      const frame = Array.from({ length: 120 }, (_, k) => at((k / 120) * 2 * Math.PI, 0, -fT * 0.55, fMid));
      wire(headMesh, frame, { radius: fH / 2, section: [fT / fH, 1], up, closed: true, sides: 16, power: 4 });
      // Inner prongs: from the centre basket's lower ring, alongside its prongs, up past the frame
      // to the side stone's inner corners.
      for (const { t, inner: isInner } of prongTs) {
        if (!isInner) continue;
        const fr = at(t, 0, srp * 0.6, fMid);
        let base = lowerRing[0], bd = Infinity;
        for (const q of lowerRing) { if (q[0] * sx <= 0) continue; const d = Math.hypot(q[0] - fr[0], q[2] - fr[2]); if (d < bd) { bd = d; base = q; } }
        const gird = at(t, 0, srp * 0.95, 0);
        // Straight from the ring to the girdle, as in the CAD, then over the crown.
        wire(headMesh, curve([base, vec.add(base, vec.scale(vec.sub(gird, base), 0.5)), gird, tip(t)], { steps: 6 }), { radius: prongRadius, sides: 16 });
      }
      // Where the side stone had to sit further out than the collar, the collar carries on
      // straight out to the frame, at its own height.
      // (Its rounded ends are kept inside the collar and the frame.)
      if (xJoin > collarFace + 0.05) wire(headMesh, [[sx * (collarFace - rp * 0.45), yCollar, 0], [sx * Math.max(xJoin + fT * 0.5 - collarHalf, collarFace), yCollar, 0]], { radius: collarHalf, section: [Math.min(1, (rp * 0.45) / collarHalf), 1], up: [0, 1, 0], sides: 20, power: 4 });
      // Straight down to the band from a point, its foot sunk a little into the band.
      const onto = (q) => { const r0 = Math.hypot(q[0], q[1]); return vec.scale([q[0], q[1], q[2] * 0.9], (bandAt(Math.atan2(Math.abs(q[0]), q[1])) - 0.25) / r0); };
      if (flatEnd) {
        // The outer end: a plate standing on the band up to the girdle, and a bar over the
        // baguette's end that holds it.
        const plateTop = local(0, 0.04, zBack - plateT * 0.5 + 0.12);
        const foot = onto([plateTop[0], plateTop[1], 0]);
        if (sx === 1) { plateFoot = foot; footHalf = plateT * 0.5; }
        wire(headMesh, [foot, plateTop], { radius: plateHalf, section: [1, (plateT / 2) / plateHalf], up: Zc, sides: 24, power: 5 });
        const ly = sCrown * 0.12 + 0.12, lz = zBack + 0.18;
        wire(headMesh, [local(-plateHalf, ly, lz), local(plateHalf, ly, lz)], { radius: Math.max(0.36, srp * 0.9), section: [1, 0.42], up, sides: 16 });
      } else {
        // Outer prongs: from the band, straight up past the frame to the girdle and over it.
        for (const t of outerTs) {
          const fr = at(t, 0, srp * 0.6, fMid), foot = onto(fr);
          if (sx === 1 && foot[0] > plateFoot[0]) { plateFoot = foot; footHalf = srp; }
          wire(headMesh, curve([foot, vec.add(foot, vec.scale(vec.sub(fr, foot), 0.5)), fr, at(t, 0, srp * 0.95, 0), tip(t)], { steps: 6 }), { radius: prongRadius, sides: 16 });
        }
      }
      if (sx === 1) { const q = local(0, fMid, zBack); sideRail = { x: q[0], y: q[1] }; }
    }
    // The band stops under the plates (or the outer prongs' feet). Between them and the centre's
    // lower ring two thin rails run on the finger's curve with a slit of air between them: the
    // airline under the head, as in the CAD.
    const rTop = R + tTop;
    const ringEdge = Math.max(...lowerRing.map((q) => q[0]));
    bandGap = Math.max(Math.atan2(plateFoot[0], plateFoot[1]) - (footHalf * 0.6) / rTop, Math.asin(clamp(ringEdge / rTop, 0, 0.95)) + 0.02);
    // From the band's end the bridge runs on into the lower ring: where it starts, inside the ring.
    const wTop = shank.strands ? shank.strand * 3 : shankShape(shank, bandGap).w;
    let start = Infinity;
    for (const q of lowerRing) if (q[0] > 0 && Math.abs(q[2]) < wTop / 2) start = Math.min(start, q[0]);
    bridge = { from: Math.asin(clamp((start - ringW * 0.25) / (R + ringT / 2), 0, 0.99)), slit: Math.max(0.2, wTop * 0.12), t: ringT };
    if (shank.strands) {
      // Twisted strands: two thin rails on the finger's curve instead.
      const railW = wTop * 0.42;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const z = sz * (wTop / 2 - railW / 2), rr = R + ringT / 2, a0 = bridge.from, a1 = bandGap + 0.03;
        if (a1 <= a0 + 0.01) continue;
        const path = Array.from({ length: 25 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / 24; return [sx * rr * Math.sin(a), rr * Math.cos(a), z]; });
        wire(headMesh, path, { radius: ringT / 2, section: [railW / ringT, 1], up: [sx * Math.sin((a0 + a1) / 2), Math.cos((a0 + a1) / 2), 0], sides: 16, power: 4 });
      }
    }
    const outer = Math.max(s.c[0] + s.right[0] * (-zBack) + Math.abs(s.up[0]) * sCrown, plateFoot[0] + plateT);
    sideReach = Math.max(0, outer - (W / 2 + headReach));
    // Where the side basket's plate meets the band, measured along the band.
    sideFoot = (R + tTop) * Math.asin(clamp(plateFoot[0] / Math.hypot(plateFoot[0], plateFoot[1]), 0, 1)) + plateT;
    // raised: how much taller the head stands so that steep side stones still touch the centre.
    sideInfo = { shape: sideKey, width: round(ws, 2), length: round(ws * sc.ratio, 2), angle: Math.round(s.th / DEG), raised: round(raise, 2), carats: round(caratsOf(sideKey, ws, accentGemDensity(o)), 3), maxWidth };
  }

  // ── Shank ──
  const headHalf = Math.max(0.36 * W + rp * 1.6, head.halo ? (head.double ? 0.32 : 0.2) * W : 0, sideFoot) + 0.25;   // head's footprint on the band (along x)
  const phiHead = Math.asin(clamp(headHalf / (R + tTop), 0, 0.95));
  const channel = shank.channel ? channelPlaces(R, shank, phiHead) : null;
  const flush = shank.flush ? flushPlaces(R, shank, phiHead) : null;
  if (shank.strands) strandsShank(shankMesh, R, shank, bandGap);
  else plainShank(shankMesh, R, shank, { phiHead, channel, flush, gap: bandGap, bridge });
  if (flush) flushRow(flush, stones.accent);
  let paveFrom = phiHead;
  if (shank.cathedral) {
    // Cathedral: the shoulders rise off the band and sweep up in a slim arch to the head (with side
    // stones, to the side baskets), leaving a small open window between arch, band and basket.
    // The arch must clear the stone: `inner` is how far the pavilion reaches across at its height.
    const half = shank.w[1] / 2;
    const reach = (f, out, y) => {
      let x = 0;
      for (let d = 0; d < 360; d += 0.5) { const q = beside(d, f, out, y); if (Math.abs(q[2]) <= half) x = Math.max(x, Math.abs(q[0])); }
      return x;
    };
    const { f, out, y } = archSeat;
    const rail = sideRail
      ? { ...sideRail, inner: 0 }
      : { x: reach(f, out, y), y, inner: reach(clamp((yGirdle - y) / depth, 0, 1), 0, y) };
    paveFrom = cathedralArms(shankMesh, R, shank, phiHead, rail, shank.pave ? stones.accent : null);
  }
  if (shank.pave) paveRows(shankMesh, R, shank, paveFrom, stones.accent);
  if (channel) channelRow(channel, stones.channel);

  // ── Specs ──
  const gem = GEMS[o.gem], accentGem = GEMS[o.accentGem];
  const accentCarats = sumCarats(stones.accent, 'round-accent', accentGem.density) + sumCarats(stones.channel, 'princess-accent', accentGem.density) + sumCarats(stones.side, sideKey, accentGem.density);
  const centreCarats = caratsOf(o.shape, W, gem.density);
  const stoneGroups = [
    { cut: o.shape, gem: o.gem, role: 'centre', matrices: stones.centre },
    { cut: 'round-accent', gem: o.accentGem, role: 'accent', matrices: stones.accent },
    { cut: 'princess-accent', gem: o.accentGem, role: 'accent', matrices: stones.channel },
    { cut: sideKey, gem: o.accentGem, role: 'centre', matrices: stones.side },
  ].filter((s) => s.matrices.length);
  // Metal counted once where pieces overlap (the band keeps it), none in the stones' seats.
  const over = overlapCorrection([...shellsOf(shankMesh, 'shank'), ...shellsOf(headMesh, 'head')], stoneShell(stoneGroups));
  const headVolume = Math.max(0, headMesh.volume - over.head), shankVolume = Math.max(0, shankMesh.volume - over.shank);
  const specs = {
    centre: { shape: o.shape, label: SHAPES[o.shape].label, size: o.carat, carats: round(centreCarats, 2), mm: [round(L, 2), round(W, 2)], gem: o.gem },
    accents: { count: stones.accent.length + stones.channel.length + stones.side.length, carats: round(accentCarats, 2), gem: o.accentGem },
    totalCarats: round(centreCarats + accentCarats, 2),
    metal: {
      head: { metal: o.headMetal, label: metalLabel(o.headMetal, o.karat), grams: round(gramsOf(headVolume, o.headMetal, o.karat), 2) },
      shank: { metal: o.shankMetal, label: metalLabel(o.shankMetal, o.karat), grams: round(gramsOf(shankVolume, o.shankMetal, o.karat), 2) },
    },
    head: o.head, shank: o.shank, size: o.size,
    sides: sideInfo,
  };
  specs.metal.grams = round(specs.metal.head.grams + specs.metal.shank.grams, 2);

  return {
    options: o,
    metal: { head: headMesh.finish(), shank: shankMesh.finish() },
    stones: stoneGroups,
    specs,
    frame: {
      // The ring stands on the bottom of its band; the head is the interesting part.
      floor: -(R + (shank.strands ? shank.strand * 2 : shank.t[0])),
      head: [0, yGirdle, 0],
      top: yGirdle + crownH + (head.prongs ? rp : 0),
      radius: R + tTop,
      stone: [L, W],
      // The head's extent, for close views of it.
      headBox: {
        min: [-(W / 2 + headReach + sideReach), bandTop - 0.8, -(L / 2 + headReach)],
        max: [W / 2 + headReach + sideReach, yGirdle + crownH + (head.prongs ? rp : 0.3), L / 2 + headReach],
      },
    },
  };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const accentGemDensity = (o) => (GEMS[o.accentGem] ?? GEMS.diamond).density;
const sumCarats = (list, key, density) => list.reduce((s, m) => s + caratsOf(key, Math.hypot(m[0], m[1], m[2]), density), 0);

/**
 * Positions for small stones along a closed path, leaving a gap (`clear` mm) at each of the
 * given path indices (where prongs pass). Stones are `d` apart plus `gap`, centred in each run.
 */
function stonesBetween(path, gapIdx, d, clear, gap) {
  const n = path.length;
  const cum = [0];
  for (let k = 1; k <= n; k++) cum.push(cum[k - 1] + vec.len(vec.sub(path[k % n], path[k - 1])));
  const total = cum[n];
  const at = (s) => {
    s = ((s % total) + total) % total;
    let k = 0;
    while (cum[k + 1] < s) k++;
    const f = (s - cum[k]) / (cum[k + 1] - cum[k]);
    return vec.add(path[k], vec.scale(vec.sub(path[(k + 1) % n], path[k]), f));
  };
  const cuts = [...new Set(gapIdx)].map((i) => cum[i]).sort((a, b) => a - b);
  const pitch = d + gap;
  const points = [], gapAfter = [];
  if (!cuts.length) {
    const count = Math.max(8, Math.round(total / pitch));
    const size = Math.min(d, total / count - gap);
    for (let k = 0; k < count; k++) { points.push(at((k * total) / count)); gapAfter.push(false); }
    return { points, gapAfter, sizes: points.map(() => size) };
  }
  const sizes = [];
  cuts.forEach((c, k) => {
    const next = k + 1 < cuts.length ? cuts[k + 1] : cuts[0] + total;
    const room = next - c - clear;
    // As many stones as fill the run: when one more nearly fits, the run's stones are made a
    // little smaller to take it (never larger, so they stay where they were meant to sit), and
    // what room is left is shared out between them, so no run ends in a bare stretch of metal.
    let count = Math.max(0, Math.round((room + gap) / pitch));
    let size = count ? Math.min(d, (room - (count - 1) * gap) / count) : d;
    if (size < d * 0.82) { count -= 1; size = d; }
    if (count <= 0) return;
    const spare = room - (count * size + (count - 1) * gap);
    const step = size + gap + spare / count;
    const start = c + clear / 2 + spare / count / 2 + size / 2;
    for (let i = 0; i < count; i++) { points.push(at(start + i * step)); gapAfter.push(i === count - 1); sizes.push(size); }
  });
  return { points, gapAfter, sizes };
}

/** Outward horizontal direction at a point, from the closed path it lies on. */
function outwardAt(p, ref) {
  let best = 0, bd = Infinity;
  for (let k = 0; k < ref.length; k++) { const d = vec.len(vec.sub(ref[k], p)); if (d < bd) { bd = d; best = k; } }
  const n = ref.length;
  const t = vec.unit(vec.sub(ref[(best + 1) % n], ref[(best - 1 + n) % n]));
  const mid = ref.reduce((s, q) => vec.add(s, q), [0, 0, 0]).map((x) => x / n);
  let o = vec.unit([t[2], 0, -t[0]]);
  if (vec.dot(o, vec.sub(p, mid)) < 0) o = vec.scale(o, -1);
  return { o, t };
}

/** Whether (x, z) lies inside a closed outline ([x, z] corners), at least `margin` mm in from its edge. */
function insidePolygon(poly, x, z, margin = 0) {
  let inside = false, near = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const ex = xj - xi, ez = zj - zi, L2 = ex * ex + ez * ez || 1;
    const u = clamp(((x - xi) * ex + (z - zi) * ez) / L2, 0, 1);
    near = Math.min(near, Math.hypot(x - xi - u * ex, z - zi - u * ez));
  }
  return inside && near >= margin;
}

/** Small stones at points on a closed path (ref), facing up and tilted outwards by `tilt` degrees. */
function placeLoopStones(points, d, tilt, out, ref = points) {
  for (const [k, p] of points.entries()) {
    const size = Array.isArray(d) ? d[k] : d;
    const { o, t } = outwardAt(p, ref);
    const c = Math.cos(tilt * DEG), s = Math.sin(tilt * DEG);
    const y = vec.unit(vec.add(vec.scale([0, 1, 0], c), vec.scale(o, s)));
    const x = vec.unit(vec.cross(y, t));
    const z = vec.cross(x, y);
    out.push(matrix(x, y, z, size, p));
  }
}

/** Beads between neighbouring stones of a loop, on its outer and inner edges; none across a gap. */
function loopBeads(m, points, d, y, gapAfter = [], ref = points) {
  const n = points.length;
  for (let k = 0; k < n; k++) {
    const a = points[k], b = points[(k + 1) % n];
    const ends = gapAfter[k] ? [[a, 0.5], [b, -0.5]] : [[vec.scale(vec.add(a, b), 0.5), 0]];
    for (const [c, along] of ends) {
      const { o, t } = outwardAt(c, ref);
      const at = vec.add([c[0], y, c[2]], vec.scale(t, along * (d * 0.55)));
      bead(m, vec.add(at, vec.scale(o, d * 0.47 + 0.03)), d * 0.16, 6);
      bead(m, vec.add(at, vec.scale(o, -(d * 0.47 + 0.01))), d * 0.12, 6);
    }
  }
}

// ── Shanks ──

/** Thickness, width and lift of a plain shank at angle φ from the top. */
function shankShape(shank, phi) {
  const top = (1 + Math.cos(phi)) / 2;    // 1 at the head, 0 at the bottom
  const w = shank.w[0] + (shank.w[1] - shank.w[0]) * top;
  const t = shank.t[0] + (shank.t[1] - shank.t[0]) * top;
  const a = Math.abs(Math.atan2(Math.sin(phi), Math.cos(phi)));
  return { w, t, a };
}

function plainShank(m, R, shank, { phiHead, channel, flush = null, gap = 0, bridge = null }) {
  const count = channel ? 112 : flush ? 128 : shank.notch ? 96 : 48;
  const outerPow = shank.knife ? 2 : 2.4, innerPow = 5;
  const pave = shank.pave;
  const pitch = pave ? pave.d + 0.1 : 1;
  const profile = (phi) => {
    const { w, t, a } = shankShape(shank, phi);
    // Channel: a groove along the top where the stones sit, its walls the rails that hold them.
    const groove = channel ? channel.depthAt(a) : 0;
    const pts = [];
    if (shank.round) {
      for (let k = 0; k < count; k++) {
        const ang = (k / count) * 2 * Math.PI;
        pts.push([t / 2 + (t / 2) * Math.cos(ang), (w / 2) * Math.sin(ang)]);
      }
      return pts;
    }
    for (let k = 0; k < count; k++) {
      const ang = (k / count) * 2 * Math.PI;
      const c = Math.cos(ang), s = Math.sin(ang);
      const p = c >= 0 ? outerPow : innerPow;
      let u = t / 2 + (t / 2) * Math.sign(c) * Math.abs(c) ** (2 / p);
      const v = (w / 2) * Math.sign(s) * Math.abs(s) ** (2 / p);
      if (shank.knife && c > 0) u = t * 0.5 + t * 0.5 * (1 - Math.abs(v) / (w / 2)) * Math.min(1, c * 3);
      if (c < 0) u -= 0.12 * t * (1 - (2 * v / w) ** 2) * Math.abs(c);   // comfort fit inside
      if (groove > 0 && c > 0 && Math.abs(v) < channel.half) u = Math.min(u, t - groove);
      if (flush && c > 0) { const seat = flush.depthAt(a, v, t); if (seat > 0) u = Math.min(u, t - seat); }
      if (shank.flutes && c > 0 && a > phiHead * 1.4) {
        const fl = 0.5 + 0.5 * Math.cos(phi * shank.flutes);
        u -= 0.22 * fl * c ** 2 * smooth(phiHead * 1.4, phiHead * 1.4 + 0.15, a);
      }
      if (shank.notch && pave && c > 0 && a > phiHead && a < pave.end * DEG) {
        // French / U pavé, as the stores show it: under each stone a V (or U) cut through the
        // band's sides, its point well down the side, so the stone shows from the side; between
        // stones the walls stand to full height and carry the beads, reading as split claws. Only
        // the sides are cut: a spine under the stones' middle holds them.
        const phase = (((a - phiHead) * (R + t)) / pitch) % 1;
        const shape = shank.notch === 'v' ? Math.max(0, 1 - Math.abs(2 * phase - 1) * 1.15) : Math.sqrt(Math.max(Math.sin(Math.PI * phase), 0));
        const side = smooth(0.2 * pave.d, 0.34 * pave.d, Math.abs(v));
        u = Math.min(u, t - 0.58 * t * shape * side);
      }
      pts.push([u, v]);
    }
    return pts;
  };
  const segments = shank.flutes ? 576 : flush ? 960 : shank.notch || channel ? 512 : 256;
  band(m, { r: R, segments, profile, arc: gap > 0 ? [gap, 2 * Math.PI - gap] : null });
  if (bridge && gap > bridge.from + 0.01) {
    // Under a three-stone head (as in the CAD) the band runs on to the basket's lower ring as a
    // bridge: its own cross-section split down the middle by a slit (the airline), thinning
    // smoothly to the ring, so there is no step where the band ends.
    const { from, slit, t: tEnd } = bridge, to = gap + 0.004;
    for (const half of [1, -1]) {
      const piece = (phi) => {
        const a = phi > Math.PI ? 2 * Math.PI - phi : phi;
        const t = shankShape(shank, phi).t;
        const k = (tEnd + (t - tEnd) * smooth(from, to, a)) / t;
        return halfSection(profile(phi), half, slit / 2, 40).map(([u, v]) => [u * k, v]);
      };
      band(m, { r: R, segments: 512, profile: piece, arc: [from, to] });
      band(m, { r: R, segments: 512, profile: piece, arc: [2 * Math.PI - to, 2 * Math.PI - from] });
    }
  }
}

/**
 * One side of a closed cross-section [u, v], cut along v = side · cutAt, as `count` points evenly
 * spaced round it, starting where the cut meets the inside (so every section lines up).
 */
function halfSection(loop, side, cutAt, count) {
  const n = loop.length, keep = (q) => q[1] * side >= cutAt, out = [];
  for (let k = 0; k < n; k++) {
    const a = loop[k], b = loop[(k + 1) % n];
    if (keep(a)) out.push(a);
    if (keep(a) !== keep(b)) {
      const f = (side * cutAt - a[1]) / (b[1] - a[1]);
      out.push([a[0] + (b[0] - a[0]) * f, side * cutAt, 'cut']);
    }
  }
  // Start at the cut point nearer the finger.
  const cuts = out.map((q, i) => (q[2] === 'cut' ? i : -1)).filter((i) => i >= 0);
  const first = cuts.reduce((best, i) => (out[i][0] < out[best][0] ? i : best), cuts[0]);
  const ring = [...out.slice(first), ...out.slice(0, first)].map((q) => [q[0], q[1], 0]);
  return evenly(ring, count).points.map((q) => [q[0], q[1]]);
}

/** Twisted or braided wires, round the finger (from `gap` to 2π − gap: none under a three-stone head). */
function strandsShank(m, R, shank, gap = 0) {
  const rc = R + shank.strand * 1.05;
  // Strands overlap a little so they read as one twisted band, not separate wires.
  const a = shank.strand * (shank.strands === 2 ? 0.72 : 0.82);
  for (let s = 0; s < shank.strands; s++) {
    const path = [];
    const N = 720;
    for (let i = 0; i < N + (gap ? 1 : 0); i++) {
      const phi = gap ? gap + (i / N) * (2 * Math.PI - 2 * gap) : (i / N) * 2 * Math.PI;
      const th = phi * shank.twists + (s * 2 * Math.PI) / shank.strands;
      const r = rc + a * Math.cos(th);
      path.push([r * Math.sin(phi), r * Math.cos(phi), a * Math.sin(th)]);
    }
    wire(m, path, { radius: shank.strand, closed: !gap, sides: 12 });
  }
}

/** Height of a shank's outer surface at offset v across it, and its slope there. */
function surfaceAt(shank, w, t, v) {
  if (shank.knife) {
    const slope = (t * 0.5) / (w / 2);
    return { u: t * 0.5 + t * 0.5 * (1 - Math.abs(v) / (w / 2)), tilt: Math.atan(slope) * Math.sign(v) };
  }
  const p = 2.4, x = Math.min(Math.abs(v) / (w / 2), 0.999);
  const f = (1 - x ** p) ** (1 / p);
  const u = t / 2 + (t / 2) * f;
  const dudv = -(t / 2) * (x ** (p - 1)) * (1 - x ** p) ** (1 / p - 1) / (w / 2);
  return { u, tilt: Math.atan(-dudv) * Math.sign(v) };
}

/** Rows of small stones set into the top of the shank, with beads holding them. */
function paveRows(m, R, shank, phiFrom, out) {
  const { rows, d } = shank.pave;
  const gap = shank.pave.count ? 0.22 : 0.1;
  const pitch = d + gap;
  const top = shankShape(shank, 0);
  const spacing = d + 0.14;
  const offsets = rows === 1 ? [0] : rows === 2 ? [-spacing / 2, spacing / 2] : [-spacing, 0, spacing];
  const start = phiFrom + (pitch * 0.55) / (R + top.t);
  const end = (shank.pave.end ?? 180) * DEG;
  // Beads (shared prongs) sit over the stones' edges between neighbours; rows side by side
  // share the beads between them.
  const beadV = [];
  for (const v of offsets) for (const e of [v - (d / 2 - 0.01), v + (d / 2 - 0.01)]) {
    const near = beadV.findIndex((b) => Math.abs(b - e) < d * 0.3);
    if (near >= 0) beadV[near] = (beadV[near] + e) / 2; else beadV.push(e);
  }
  // French / U pavé: the claws between stones are bolder.
  const beadR = d * (shank.notch ? 0.19 : 0.15);
  for (const side of [1, -1]) {
    const phis = [];
    let phi = start;
    while (shank.pave.count ? phis.length < shank.pave.count : phi < end) {
      phis.push(phi);
      phi += pitch / (R + shankShape(shank, phi).t);
    }
    // No room for stones (a wide head, or arches reaching past the pavé's end): nothing to set.
    if (!phis.length) continue;
    for (const v of offsets) {
      for (const p of phis) {
        const { w, t } = shankShape(shank, p);
        const vv = v * (w / top.w);
        const surf = surfaceAt(shank, w, t, vv);
        const radial = [Math.sin(side * p), Math.cos(side * p), 0];
        const tilt = rows === 1 ? 0 : surf.tilt;
        const y = vec.unit(vec.add(vec.scale(radial, Math.cos(tilt)), [0, 0, Math.sin(tilt)]));
        const x = vec.unit(vec.cross(y, [0, 0, 1]));
        const z = vec.cross(x, y);
        out.push(matrix(x, y, z, d, vec.add(vec.scale(radial, R + surf.u - d * 0.03), [0, 0, vv])));
      }
    }
    for (let k = 0; k <= phis.length; k++) {
      const p = k === 0 ? phis[0] - (pitch / 2) / (R + top.t) : k === phis.length ? phis[k - 1] + (pitch / 2) / (R + top.t) : (phis[k - 1] + phis[k]) / 2;
      const { w, t } = shankShape(shank, p);
      const radial = [Math.sin(side * p), Math.cos(side * p), 0];
      for (const e of beadV) {
        const vv = Math.max(Math.min(e * (w / top.w), w / 2 - beadR), -(w / 2 - beadR));
        const surf = surfaceAt(shank, w, t, vv);
        bead(m, vec.add(vec.scale(radial, R + surf.u + beadR * 0.3), [0, 0, vv]), beadR, 6);
      }
    }
  }
}

/**
 * Where a channel's square stones go, and the groove that holds them: a slot along the top of
 * the shank, as wide as the stones, deep enough that their tables sit just below the band's top.
 */
function channelPlaces(R, shank, phiHead) {
  const { d, end } = shank.channel;
  const top = shankShape(shank, 0);
  const pitch = d + 0.03;
  const crown = cut('princess-accent').top * d;
  const phis = [];
  let phi = phiHead + (pitch * 0.6) / (R + top.t);
  while (phi < end * DEG) { phis.push(phi); phi += pitch / (R + shankShape(shank, phi).t); }
  const reach = (d / 2 + 0.06) / (R + top.t);
  const a0 = phis[0] - reach, a1 = phis[phis.length - 1] + reach;
  const depth = crown + 0.1;
  return {
    R, shank, d, phis, crown,
    half: d / 2 + 0.02,
    // Full depth along the stones, with steep end walls.
    depthAt: (a) => depth * smooth(a0 - 0.006, a0 + 0.006, a) * (1 - smooth(a1 - 0.006, a1 + 0.006, a)),
  };
}

/**
 * Flush (gypsy) setting: stones sunk into the band, their tables just below its surface, each in
 * a round seat with a bright-cut bevel round it. Spread evenly round the band: with the head they
 * make `count` + 1 equal steps round the finger, so the stones sit 40° apart for eight.
 */
function flushPlaces(R, shank, phiHead) {
  const { count, d } = shank.flush;
  const step = (2 * Math.PI) / (count + 1);
  // Never under the head: if the head is wider than one step, share what is left out evenly.
  const first = Math.max(step, phiHead + (d / 2 + 0.4) / (R + shank.t[1]));
  const each = count / 2, span = Math.PI - first;
  const phis = Array.from({ length: each }, (_, k) => first + (each > 1 ? (k * (span - step / 2)) / (each - 1) : 0));
  const crown = cut('round-accent').top * d;
  const hole = d / 2 + 0.02, bevel = 0.28, depth = crown + 0.06;
  return {
    R, shank, d, phis, crown, depth,
    // How deep the band's top is cut at angle a (from the top, either side) and v across it.
    depthAt: (a, v, t) => {
      let best = Infinity;
      for (const p of phis) best = Math.min(best, Math.abs(a - p));
      const dist = Math.hypot(best * (R + t), v);
      if (dist <= hole) return depth;
      if (dist >= hole + bevel) return 0;
      return depth * (1 - (dist - hole) / bevel);
    },
  };
}

/** The flush-set stones, in their seats, tables a hair below the band's top. */
function flushRow({ R, shank, d, phis, crown }, out) {
  for (const side of [1, -1]) {
    for (const phi of phis) {
      const { t } = shankShape(shank, phi);
      const radial = [Math.sin(side * phi), Math.cos(side * phi), 0];
      const x = vec.unit(vec.cross(radial, [0, 0, 1]));
      out.push(matrix(x, radial, [0, 0, 1], d, vec.scale(radial, R + t - crown - 0.03)));
    }
  }
}

/** Square stones side by side in the channel, tables just below the rails' tops. */
function channelRow({ R, shank, d, phis, crown }, out) {
  for (const side of [1, -1]) {
    for (const phi of phis) {
      const { t } = shankShape(shank, phi);
      const radial = [Math.sin(side * phi), Math.cos(side * phi), 0];
      const x = vec.unit(vec.cross(radial, [0, 0, 1]));
      out.push(matrix(x, radial, [0, 0, 1], d, vec.scale(radial, R + t - 0.05 - crown)));
    }
  }
}

/**
 * Cathedral arches, as the stores show them: on each side the shoulder rises off the band about
 * 45° from the top, then sweeps up, steeper and steeper, into the head beside the stone, where it
 * meets the rail under the girdle (or the halo's frame, or the side basket). Between arch, band and
 * basket a small window stays open. Returns the band angle beyond which pavé on the band can start.
 */
function cathedralArms(m, R, shank, phiHead, rail, paveOut) {
  const phiStart = phiHead + 46 * DEG;
  const base = shankShape(shank, phiStart);
  const r0 = R + base.t * 0.45;
  // The arch: as wide as the band where it leaves it, a quarter narrower at the head; a little
  // thinner than the band.
  const ratio = (base.t * 0.85) / base.w;
  const halfWidth = (u) => (base.w / 2) * (1 - 0.25 * u);
  const x1 = Math.max(rail.x, rail.inner + halfWidth(1) * ratio + 0.05);
  const phiEnd = Math.atan2(x1, rail.y), r1 = Math.hypot(x1, rail.y);
  // Along the band at first, the angle closing in early and the arch rising late, so it finishes
  // almost straight up beside the stone.
  const at = (u) => {
    const phi = phiStart + (phiEnd - phiStart) * (1 - (1 - u) ** 1.6);
    return { phi, r: r0 + (r1 - r0) * u ** 2.2 };
  };
  // Where the arch's top first stands above the band: pavé on the band stops there, and on the
  // arch starts there.
  let uRise = 0;
  while (uRise < 1) {
    const { phi, r } = at(uRise);
    if (r + halfWidth(uRise) * ratio > R + shankShape(shank, phi).t + 0.02) break;
    uRise += 0.005;
  }
  const N = 96;
  for (const side of [1, -1]) {
    const path = [];
    for (let i = 0; i <= N; i++) {
      const { phi, r } = at(i / N);
      path.push([side * r * Math.sin(phi), r * Math.cos(phi), 0]);
    }
    wire(m, path, { radius: halfWidth, sides: 24, section: [ratio, 1], up: [0, 0, 1], power: 2.6 });
    if (paveOut) {
      // Pavé up the top of the arch, from where it leaves the band to just short of the head.
      const d = shank.pave.d;
      const cum = [0];
      for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + vec.len(vec.sub(path[i], path[i - 1])));
      const total = cum[cum.length - 1];
      const from = cum[Math.round(uRise * N)];
      for (let s = from + d / 2; s < total * 0.88; s += d + 0.1) {
        let k = 0;
        while (cum[k + 1] < s) k++;
        const f = (s - cum[k]) / (cum[k + 1] - cum[k]);
        const P = vec.add(path[k], vec.scale(vec.sub(path[k + 1], path[k]), f));
        const T = vec.unit(vec.sub(path[k + 1], path[k]));
        let n = vec.unit([-T[1], T[0], 0]);
        if (vec.dot(n, P) < 0) n = vec.scale(n, -1);
        const surface = vec.add(P, vec.scale(n, halfWidth((k + f) / N) * ratio));
        const x = T, y = n, z = vec.cross(x, y);
        paveOut.push(matrix(x, y, z, d, vec.sub(surface, vec.scale(n, d * 0.03))));
        for (const e of [-1, 1]) bead(m, vec.add(vec.add(surface, vec.scale(T, (d + 0.1) / 2)), [0, 0, e * (d / 2 + 0.02)]), d * 0.15, 6);
      }
    }
  }
  return at(uRise).phi;
}

export { HEADS as RING_HEADS, SHANKS as RING_SHANKS, METALS };
