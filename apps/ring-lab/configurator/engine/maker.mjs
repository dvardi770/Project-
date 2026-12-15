/**
 * The maker pack: what a model maker needs to make a piece the engines designed, so the casting
 * weighs what the piece was priced at. A binary STL of the engine's exact metal (and one of the
 * stones, in their seats, to place them by), and a sheet of every measurement.
 *
 * Plain math, no three.js: the dashboard runs it on the server for an order's design.
 */
import { cut, SHAPES } from './cuts.mjs';
import { usToDiameter, euToDiameter, euToUs, GEMS, FINISHES } from './materials.mjs';
import { HEADS, SHANKS } from './ring.mjs';
import { PROFILES, BAND_SHAPES, EDGES, ARRANGEMENTS, SET_STYLES } from './band.mjs';
import { ETERNITY_STYLES, ETERNITY_SHAPES, COVERAGES } from './eternity.mjs';

/** The metal of a built ring, band or eternity band, as geometries ({ positions, index }). */
export function metalGeometries(built) {
  if (built.parts) return built.parts.map((p) => p.geometry);
  return Object.values(built.metal);
}

/** Every stone of a built piece as one geometry of loose triangles, in place. */
export function stoneGeometry(built) {
  const out = [];
  for (const g of built.stones) {
    const P = cut(g.cut).positions;
    for (const m of g.matrices) {
      const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
      const order = det > 0 ? [0, 3, 6] : [0, 6, 3];
      for (let k = 0; k < P.length; k += 9) {
        for (const v of order) {
          const x = P[k + v], y = P[k + v + 1], z = P[k + v + 2];
          out.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
        }
      }
    }
  }
  return { positions: new Float32Array(out) };
}

/**
 * A binary STL of geometries ({ positions, index? }), in millimetres, the ring standing with
 * the finger along z. Each closed piece stays a shell of its own: CAD programs join them.
 */
export function binaryStl(geometries, name = 'jewelry') {
  let count = 0;
  for (const g of geometries) count += (g.index ? g.index.length : g.positions.length / 3) / 3;
  const bytes = new Uint8Array(84 + count * 50);
  const view = new DataView(bytes.buffer);
  const header = `${name}`.replace(/[^\x20-\x7e]/g, '').slice(0, 79);
  for (let k = 0; k < header.length; k++) bytes[k] = header.charCodeAt(k);
  view.setUint32(80, count, true);
  let at = 84;
  for (const g of geometries) {
    const P = g.positions, I = g.index;
    const n = I ? I.length : P.length / 3;
    for (let k = 0; k < n; k += 3) {
      const a = (I ? I[k] : k) * 3, b = (I ? I[k + 1] : k + 1) * 3, c = (I ? I[k + 2] : k + 2) * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (const v of [nx, ny, nz, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]]) { view.setFloat32(at, v, true); at += 4; }
      at += 2;   // attribute byte count: 0
    }
  }
  return bytes;
}

const mm = (v, d = 2) => `${Number(v).toFixed(d)} mm`;
const g = (v) => `${Number(v).toFixed(2)} g`;
const ct = (v) => `${Number(v).toFixed(2)} ct`;
const label = (list, key) => list?.[key]?.label ?? String(key);
const gemLabel = (key) => GEMS[key]?.label ?? String(key);
/** Stones of a group by size: "24 × 1.25 mm". */
function bySize(groups) {
  const sizes = new Map();
  for (const grp of groups) {
    for (const m of grp.matrices) {
      const w = Math.round(Math.hypot(m[0], m[1], m[2]) * 100) / 100;
      const key = `${grp.cut}|${grp.gem}|${w}`;
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
    }
  }
  return [...sizes].map(([key, n]) => {
    const [cutKey, gem, w] = key.split('|');
    const shape = cutKey.replace(/-accent$/, '');
    return `${n} × ${shape} ${Number(w).toFixed(2)} mm, ${gemLabel(gem).toLowerCase()}`;
  });
}

/**
 * The measurement sheet of a built piece: { title, sections: [{ title, rows: [[label, value]] }] }.
 * kind: 'ring', 'band' or 'eternity'.
 */
export function makerSheet(kind, built) {
  const s = built.specs, o = built.options;
  if (kind === 'ring') {
    const shank = SHANKS[o.shank], head = HEADS[o.head];
    const R = usToDiameter(o.size) / 2;
    const centre = built.stones.find((x) => x.role === 'centre' && x.cut === o.shape);
    const others = built.stones.filter((x) => x !== centre);
    const W = s.centre.mm[1];
    const prong = Math.min(Math.max(0.066 * Math.min(s.centre.mm[0], W), 0.33), 0.62) * 2;
    const rows = [
      ['Ring size', `US ${o.size} (inside ${mm(R * 2)} across)`],
      ['Band', label(SHANKS, o.shank)],
      shank.strands
        ? ['Strands', `${shank.strands} × ${mm(shank.strand * 2)} wire, ${shank.twists} turns`]
        : ['Band width', `${mm(shank.w[0])} at the bottom, ${mm(shank.w[1])} under the head`],
      ...(shank.strands ? [] : [['Band thickness', `${mm(shank.t[0])} at the bottom, ${mm(shank.t[1])} under the head`]]),
      ['Head', label(HEADS, o.head)],
      ...(head.prongs ? [['Prongs', `${head.prongs * (head.pairs ? 2 : 1)}, ${mm(prong)} across`]] : []),
      ['Height', `${mm(built.frame.top - R)} from the finger to the top of the head`],
    ];
    return {
      title: `${label(HEADS, o.head)} ring, ${label(SHANKS, o.shank)} band`,
      sections: [
        { title: 'Measurements', rows },
        {
          title: 'Stones',
          rows: [
            ['Centre', `${label(SHAPES, o.shape)} ${mm(s.centre.mm[0])} × ${mm(W)}, ${ct(s.centre.carats)} ${gemLabel(o.gem).toLowerCase()}`],
            ...(centre && centre.matrices.length > 1 ? [['Centre stones', String(centre.matrices.length)]] : []),
            ...bySize(others).map((line, k) => [k === 0 ? 'Accents' : '', line]),
            ['Total', ct(s.totalCarats)],
          ],
        },
        {
          title: 'Metal (the model’s weight: before sprues and polishing)',
          rows: [
            ['Head', `${s.metal.head.label}, ${g(s.metal.head.grams)}`],
            ['Band', `${s.metal.shank.label}, ${g(s.metal.shank.grams)}`],
            ['Total', g(s.metal.grams)],
          ],
        },
      ],
    };
  }
  if (kind === 'eternity') {
    const sizes = bySize(built.stones);
    return {
      title: `${s.styleLabel} eternity band`,
      sections: [
        {
          title: 'Measurements',
          rows: [
            ['Ring size', `US ${euToUs(o.size)} (inside ${mm(euToDiameter(o.size))} across, ${mm(o.size, 1)} around)`],
            ['Setting', s.styleLabel],
            ['Width', `${mm(s.width)} across the finger`],
            ['Height', `${mm(s.thickness)} from the finger to the top of the stones`],
            ['Round the band', label(COVERAGES, s.coverage)],
            // A style from the store's own file: the prongs come as cast, for the setter to finish.
            ...(s.cad ? [['Prongs', 'Cast at full length; the setter cuts and rounds them over the stones']] : []),
          ],
        },
        {
          title: 'Stones',
          rows: [
            ['Stones', `${s.stones.count} × ${label(ETERNITY_SHAPES, s.shape)} ${mm(s.stoneSize, 1)}${s.orientation ? `, ${s.orientation.replace('-', '–')}` : ''}`],
            ...(sizes.length > 1 ? sizes.map((line, k) => [k === 0 ? 'By size' : '', line]) : []),
            ['Total', ct(s.stones.carats)],
          ],
        },
        metalSection(s),
        ...(s.engraving ? [{ title: 'Engraving', rows: [['Inside', `“${s.engraving}”`]] }] : []),
      ],
    };
  }
  // A wedding band.
  const stones = built.stones.length ? bySize(built.stones) : [];
  return {
    title: `${label(PROFILES, s.profile)} wedding band`,
    sections: [
      {
        title: 'Measurements',
        rows: [
          ['Ring size', `US ${euToUs(o.size)} (inside ${mm(euToDiameter(o.size))} across, ${mm(o.size, 1)} around)`],
          ['Width', mm(s.width, 1)],
          ['Thickness', mm(s.thickness)],
          ['Profile', label(PROFILES, s.profile)],
          ['Outline', label(BAND_SHAPES, s.shape)],
          ...(s.sections > 1 ? [['Sections', `${s.sections} across the band`]] : []),
          ...(s.edge && s.edge !== 'none' ? [['Edges', label(EDGES, s.edge)]] : []),
          ...(s.grooves ? [['Lines', String(s.grooves)]] : []),
          ['Finish', [...new Set(s.finishes)].map((f) => label(FINISHES, f)).join(', ')],
        ],
      },
      ...(stones.length ? [{
        title: 'Stones',
        rows: [
          ...(o.arrangement && o.arrangement !== 'none' ? [['Arrangement', `${label(ARRANGEMENTS, o.arrangement)}, ${label(SET_STYLES, o.setStyle).toLowerCase()} set`]] : []),
          ...stones.map((line, k) => [k === 0 ? 'Stones' : '', line]),
          ['Total', ct(s.stones.carats)],
        ],
      }] : []),
      metalSection(s),
      ...(s.engraving ? [{ title: 'Engraving', rows: [['Inside', `“${s.engraving}”`]] }] : []),
    ],
  };
}

function metalSection(s) {
  return {
    title: 'Metal (the model’s weight: before sprues and polishing)',
    rows: [...s.metals.map((m) => [m.label, g(m.grams)]), ...(s.metals.length > 1 ? [['Total', g(s.grams)]] : [])],
  };
}

