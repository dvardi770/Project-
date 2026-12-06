/**
 * Line icons for the builders' choices, as SVG markup (stroke follows the text colour).
 * Stone shapes are drawn from the same outlines the cuts are made from.
 */
import { cut } from './cuts.mjs';

const svg = (body, size = 40) => `<svg viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const f = (x) => x.toFixed(2);
const poly = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)} ${f(y)}`).join('') + 'Z';

/** A stone seen from above, scaled so the largest dimension spans `span` of 40. */
export function shapeIcon(shape, span = 30) {
  const c = cut(shape);
  const longest = Math.max(1, c.ratio);
  const k = span / longest;
  // A cut's +z (a pear's point) is drawn upwards; a heart is drawn as hearts are, point down.
  const up = shape === 'heart' ? -1 : 1;
  const at = (t, s = 1) => {
    const { p } = c.outline.at(t);
    const cx = c.outline.centre?.[0] ?? 0, cz = c.outline.centre?.[1] ?? 0;
    return [20 + (cx + (p[0] - cx) * s) * k, 20 - up * (cz + (p[1] - cz) * s) * k];
  };
  const outer = Array.from({ length: 96 }, (_, i) => at((i / 96) * 2 * Math.PI));
  let body = `<path d="${poly(outer)}"/>`;
  if (['emerald', 'asscher', 'baguette', 'tapered-baguette'].includes(shape)) {
    // Step cuts: the steps as nested outlines (an asscher's reach further in).
    for (const s of shape === 'asscher' ? [0.8, 0.62, 0.44] : [0.78, 0.6]) body += `<path d="${poly(Array.from({ length: 96 }, (_, i) => at((i / 96) * 2 * Math.PI, s)))}" stroke-width="0.8"/>`;
  } else {
    const table = Array.from({ length: 8 }, (_, i) => at(((i + 0.5) / 8) * 2 * Math.PI, 0.5));
    body += `<path d="${poly(table)}" stroke-width="0.8"/>`;
    for (let i = 0; i < 8; i++) {
      const a = at(((i + 0.5) / 8) * 2 * Math.PI, 0.5), b = at((i / 8) * 2 * Math.PI), d = at(((i + 1) / 8) * 2 * Math.PI, 0.5);
      body += `<path d="M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}L${f(d[0])} ${f(d[1])}" stroke-width="0.6"/>`;
    }
  }
  return svg(body);
}

/** The shape at a size relative to the largest carat offered. */
export const caratIcon = (shape, carat, largest = 3) => shapeIcon(shape, 30 * Math.cbrt(carat / largest));

// Side view of a stone: girdle at y 17, table at 12, culet at 29.
const STONE = '<path d="M8 17L13 12H27L32 17L20 29Z"/><path d="M8 17H32" stroke-width="0.7"/>';
const prongs = (xs) => xs.map(([x0, x1]) => `<path d="M${x0} 34C${x0} 26 ${x1} 22 ${x1} 13"/>`).join('');
// Prongs drawn together into one stem on the band (every prong head but the tulip and three stone).
const STEM = '<path d="M16 34H24"/>';
const stem = (tops) => tops.map((x1) => { const x0 = 20 + Math.max(-1, Math.min(1, (x1 - 20) / 10)); return `<path d="M${x0} 34C${x0} 27 ${x1} 22 ${x1} 13"/>`; }).join('') + STEM;
const dots = (pts, r = 1.6) => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('');

export const HEAD_ICONS = {
  'four-prong': svg(STONE + '<path d="M19 34C19 28 9 22 9 13M21 34C21 28 31 22 31 13M19.4 34C19.4 26 15 20 15 13M20.6 34C20.6 26 25 20 25 13"/>' + STEM),
  'six-prong': svg(STONE + stem([9, 31, 20])),
  halo: svg(STONE + stem([10, 30]) + dots([[5, 17], [35, 17]], 2)),
  'hidden-halo': svg(STONE + stem([9, 31]) + dots([[12, 20.5], [16, 21], [20, 21.3], [24, 21], [28, 20.5]], 1.3)),
  // A small ring of stones round the stem's foot, on the band.
  'secret-halo': svg(STONE + '<path d="M19 30C19 26 9 22 9 13M21 30C21 26 31 22 31 13"/><path d="M14.5 30H25.5V34H14.5Z"/>' + dots([[17, 32], [20, 32], [23, 32]], 0.9)),
  // The rim on four arms that draw together into one stem.
  bezel: svg('<path d="M10 16L14 12H26L30 16L20 27Z"/><path d="M7 14H33V19H7Z"/><path d="M19 34C19 28 11 24 11 19M21 34C21 28 29 24 29 19"/>' + STEM),
  'secret-bezel': svg(STONE + stem([9, 31]) + '<path d="M10 19H30" stroke-width="2.2"/>'),
  'three-stone': svg('<path d="M12 18L15 15H25L28 18L20 28Z"/><path d="M3 21L5 19H10L12 21L7.5 27Z"/><path d="M28 21L30 19H35L37 21L32.5 27Z"/><path d="M15 34C15 28 13 24 13 16M25 34C25 28 27 24 27 16"/><path d="M13 34H27"/>'),
  compass: svg(STONE + '<path d="M20 34V22M9 17C9 25 19 28 19 34M31 17C31 25 21 28 21 34"/><circle cx="20" cy="11" r="1.4"/>' + STEM),
  'double-prong': svg(STONE + stem([8, 10.5, 29.5, 32])),
  'claw-prong': svg(STONE + '<path d="M19 34C19 27 9 22 10 12L12.5 13.5M21 34C21 27 31 22 30 12L27.5 13.5"/>' + STEM),
  'double-halo': svg(STONE + stem([10, 30]) + dots([[5, 17], [35, 17]], 1.8) + dots([[1.5, 18.5], [38.5, 18.5]], 1.4)),
  tulip: svg(STONE + prongs([[15, 9], [25, 31]]) + '<path d="M10 17C12 30 18 30 20 22C22 30 28 30 30 17"/><path d="M13 34H27"/>'),
};

// A ring seen from slightly above: band ellipse, with the head on top.
const RING = (w = 1.6) => `<ellipse cx="20" cy="23" rx="14" ry="9" stroke-width="${w}"/>`;
const HEAD = '<path d="M17 13.5L20 10L23 13.5L20 15.5Z" stroke-width="0.9"/>';
const along = (n, from, to, inset = 0, fn) => {
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = from + ((to - from) * i) / (n - 1);
    const x = 20 + (14 - inset) * Math.cos(t), y = 23 + (9 - inset * 0.6) * Math.sin(t);
    out += fn(x, y, t);
  }
  return out;
};
const paveDots = (n = 9, r = 0.85, inset = 0) => along(n, Math.PI * 0.15, Math.PI * 0.85, inset, (x, y) => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="currentColor" stroke="none"/>`);

export const SHANK_ICONS = {
  classic: svg(RING(2.2) + HEAD),
  'classic-round': svg(RING(2.6) + HEAD),
  petite: svg(RING(1.1) + HEAD),
  tapered: svg(`<path d="M6 23A14 9 0 0 0 34 23" stroke-width="1"/><path d="M6 23A14 9 0 0 1 34 23" stroke-width="2.6"/>` + HEAD),
  'knife-edge': svg(RING(2.2) + '<ellipse cx="20" cy="23" rx="14" ry="9" stroke-width="0.5" stroke="var(--icon-bg, #fff)"/>' + HEAD),
  bold: svg(RING(3.6) + HEAD),
  'tapered-pave': svg(`<path d="M6 23A14 9 0 0 0 34 23" stroke-width="1"/><path d="M6 23A14 9 0 0 1 34 23" stroke-width="2.6"/>` + paveDots(9, 0.7) + HEAD),
  'half-pave': svg(RING(1.3) + along(5, Math.PI * 0.3, Math.PI * 0.7, 0, (x, y) => `<circle cx="${f(x)}" cy="${f(y)}" r="0.75" fill="currentColor" stroke="none"/>`) + HEAD),
  twist: svg(`<ellipse cx="20" cy="23" rx="14" ry="9" stroke-width="0.8"/>` + along(14, 0, Math.PI * 2 - 0.3, 0, (x, y, t) => `<path d="M${f(x - 1)} ${f(y - 1.2)}L${f(x + 1)} ${f(y + 1.2)}" stroke-width="1.1"/>`) + HEAD),
  braided: svg(`<ellipse cx="20" cy="23" rx="14.5" ry="9.4" stroke-width="0.7"/><ellipse cx="20" cy="23" rx="13.5" ry="8.6" stroke-width="0.7"/>` + along(18, 0, Math.PI * 2 - 0.3, 0, (x, y) => `<path d="M${f(x - 1)} ${f(y - 1)}L${f(x + 1)} ${f(y + 1)}M${f(x + 1)} ${f(y - 1)}L${f(x - 1)} ${f(y + 1)}" stroke-width="0.7"/>`) + HEAD),
  fluted: svg(RING(2.4) + along(15, Math.PI * 0.1, Math.PI * 0.9, 0, (x, y) => `<path d="M${f(x)} ${f(y - 1.2)}V${f(y + 1.2)}" stroke-width="0.6" stroke="var(--icon-bg, #fff)"/>`) + HEAD),
  cathedral: svg(RING(2) + '<path d="M9 17C13 17 15 15 17 13.5M31 17C27 17 25 15 23 13.5" stroke-width="1.6"/>' + HEAD),
  'cathedral-pave': svg(RING(2) + '<path d="M9 17C13 17 15 15 17 13.5M31 17C27 17 25 15 23 13.5" stroke-width="1.6"/>' + paveDots(9, 0.75) + HEAD),
  pave: svg(RING(2.2) + paveDots() + HEAD),
  'pave-edge': svg(RING(2.8) + paveDots(10, 0.6, -0.9) + paveDots(10, 0.6, 0.9) + HEAD),
  'knife-edge-pave': svg(RING(2.4) + '<ellipse cx="20" cy="23" rx="14" ry="9" stroke-width="0.5" stroke="var(--icon-bg, #fff)"/>' + paveDots(9, 0.6, -0.8) + paveDots(9, 0.6, 0.8) + HEAD),
  channel: svg(`<ellipse cx="20" cy="23" rx="15" ry="9.6" stroke-width="0.8"/><ellipse cx="20" cy="23" rx="13" ry="8.4" stroke-width="0.8"/>` + along(8, Math.PI * 0.18, Math.PI * 0.82, 0, (x, y) => `<rect x="${f(x - 0.9)}" y="${f(y - 0.9)}" width="1.8" height="1.8" fill="currentColor" stroke="none"/>`) + HEAD),
  'french-pave': svg(RING(2.2) + paveDots() + along(9, Math.PI * 0.15, Math.PI * 0.85, -1.6, (x, y) => `<path d="M${f(x - 0.8)} ${f(y - 0.5)}L${f(x)} ${f(y + 0.6)}L${f(x + 0.8)} ${f(y - 0.5)}" stroke-width="0.5"/>`) + HEAD),
  'u-pave': svg(RING(2.2) + paveDots() + along(9, Math.PI * 0.15, Math.PI * 0.85, -1.6, (x, y) => `<path d="M${f(x - 0.8)} ${f(y - 0.5)}Q${f(x)} ${f(y + 1)} ${f(x + 0.8)} ${f(y - 0.5)}" stroke-width="0.5"/>`) + HEAD),
  // Eight flush-set stones spread evenly round the band (40° apart, the head making the ninth step).
  'eight-stone': svg(RING(2.4) + along(8, Math.PI * (2 / 9), Math.PI * (16 / 9), 0, (x, y) => `<circle cx="${f(x)}" cy="${f(y)}" r="1" fill="var(--icon-bg, #fff)" stroke-width="0.6"/>`) + HEAD),
  'triple-pave': svg(RING(3.4) + paveDots(10, 0.5, -1.1) + paveDots(10, 0.5, 0) + paveDots(10, 0.5, 1.1) + HEAD),
};

/** A round swatch of a gem: three gradient stops, light to dark. */
export const gemSwatch = ([a, b, c]) => `radial-gradient(circle at 35% 30%, ${a}, ${b} 58%, ${c})`;
