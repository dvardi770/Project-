import { beforeAll, describe, expect, it } from 'vitest';
import rhino3dm from 'rhino3dm';
// @ts-expect-error plain JavaScript module without type declarations
import { convertEternity, NotAnEternity } from '../src/eternityCore.mjs';
import {
  eternityStyle, buildCadEternity, cadEternityOptions, stoneSizes, CAD_ETERNITY_SHAPES,
  // @ts-expect-error plain JavaScript module without type declarations
} from '../configurator/engine/cadEternity.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { cut } from '../configurator/engine/cuts.mjs';

/*
 * A small eternity band made here (never a customer's file): a rail all the way round, round
 * stones on top of it and two prongs between each pair of stones, standing up like a setter's
 * posts. The finger runs along Rhino's Y. rhino3dm reads mesh points as three.js has them (Y up)
 * and turns them into Rhino's (Z up): [x, y, z] becomes [x, -z, y], so points are written [x, Z, -Y].
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rhino = any;
type Shape = { P: number[]; I: number[] };
let r: Rhino;

const TAU = Math.PI * 2;
const RAIL = 9.0, TUBE = 0.7; // inside diameter 16.6 mm
const RC = 10.4; // the stones' girdles
// The stone has the builder's round cut's heights, so at its own size nothing is stretched.
const STONE = 3.8, CROWN = cut('round').top * STONE, TABLE = 1.05, PAVILION = -cut('round').bottom * STONE;

/** A point given round, along and out from the band at angle a. */
const place = (a: number, t: number, f: number, rad: number) =>
  [t * Math.cos(a) + rad * Math.sin(a), -t * Math.sin(a) + rad * Math.cos(a), -f];

function rail(): Shape {
  const P: number[] = [], I: number[] = [];
  const segments = 96, sides = 16;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    for (let j = 0; j < sides; j++) {
      const b = (j / sides) * TAU, rr = RAIL + TUBE * Math.cos(b);
      P.push(rr * Math.cos(a), rr * Math.sin(a), -TUBE * Math.sin(b));
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = ((i + 1) % segments) * sides + j;
      const c = ((i + 1) % segments) * sides + ((j + 1) % sides), d = i * sides + ((j + 1) % sides);
      I.push(a, c, b, a, d, c);
    }
  }
  return { P, I };
}

/** A round stone (a 16-sided girdle, flat table, pointed culet), width w, at angle a. */
function stone(a: number, w = STONE, pavilion = PAVILION): Shape {
  const s = w / STONE, k = 16, P: number[] = [], I: number[] = [];
  for (let i = 0; i < k; i++) {
    const t = (i / k) * TAU;
    P.push(...place(a, TABLE * s * Math.cos(t), TABLE * s * Math.sin(t), RC + CROWN * s));
  }
  for (let i = 0; i < k; i++) {
    const t = (i / k) * TAU;
    P.push(...place(a, (w / 2) * Math.cos(t), (w / 2) * Math.sin(t), RC));
  }
  P.push(...place(a, 0, 0, RC + CROWN * s), ...place(a, 0, 0, RC - pavilion * s));
  const top = 2 * k, culet = 2 * k + 1;
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    I.push(top, i, j, i, k + i, k + j, i, k + j, j, culet, k + j, k + i);
  }
  return { P, I };
}

/** A prong: a closed eight-sided rod standing out from the band at angle a, f across it. */
function prong(a: number, f: number, from = 9.2, to = 11.9, radius = 0.28): Shape {
  const k = 8, P: number[] = [], I: number[] = [];
  for (const rad of [from, to]) {
    for (let i = 0; i < k; i++) {
      const t = (i / k) * TAU;
      P.push(...place(a, radius * Math.cos(t), f + radius * Math.sin(t), rad));
    }
  }
  P.push(...place(a, 0, f, from), ...place(a, 0, f, to));
  const bottom = 2 * k, top = 2 * k + 1;
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    I.push(i, j, k + j, i, k + j, k + i, top, k + i, k + j, bottom, j, i);
  }
  return { P, I };
}

/** A .3dm file: metal on "Metal 01", stones on "Gem", as MatrixGold saves them. */
function file3dm(metal: Shape[], gems: Shape[]): Uint8Array {
  const doc = new r.File3dm();
  doc.settings().modelUnitSystem = r.UnitSystem.Millimeters;
  const layer = (name: string) => { const l = new r.Layer(); l.name = name; return doc.layers().add(l); };
  const mi = layer('Metal 01'), gi = layer('Gem');
  const add = (s: Shape, layerIndex: number) => {
    const mesh = r.Mesh.createFromThreejsJSON({
      data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: s.P } }, index: { type: 'Uint32Array', array: s.I } },
    });
    const attrs = new r.ObjectAttributes();
    attrs.layerIndex = layerIndex;
    doc.objects().addMesh(mesh, attrs);
  };
  for (const m of metal) add(m, mi);
  for (const g of gems) add(g, gi);
  return doc.toByteArray();
}

function band({ n = 16, sizes = (_i: number) => STONE, pavilion = PAVILION } = {}): Uint8Array {
  const step = TAU / n, metal = [rail()], gems: Shape[] = [];
  for (let i = 0; i < n; i++) {
    gems.push(stone(i * step, sizes(i), pavilion));
    metal.push(prong((i + 0.5) * step, 1.25), prong((i + 0.5) * step, -1.25));
  }
  return file3dm(metal, gems);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let converted: any, style: any;

beforeAll(async () => {
  r = await (rhino3dm as unknown as () => Promise<Rhino>)();
  converted = await convertEternity(band());
  style = await eternityStyle(converted.json, new Uint8Array(Buffer.from(converted.b64, 'base64')));
}, 60000);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const outerRadius = (d: any) => {
  const P = d.parts[0].geometry.positions as Float32Array;
  let m = 0;
  for (let i = 0; i < P.length; i += 3) m = Math.max(m, Math.hypot(P[i]!, P[i + 1]!));
  return m;
};

describe('eternity CAD converter', () => {
  it('keeps one stone and the metal round it', () => {
    const j = converted.json;
    expect(j.kind).toBe('eternity');
    expect(j.n).toBe(16);
    expect(j.stone.cut).toBe('round');
    expect(j.stone.width).toBeCloseTo(STONE, 1);
    expect(j.R).toBeCloseTo(RAIL - TUBE, 1);
    expect(j.pieces.filter((p: { role: string }) => p.role === 'around')).toHaveLength(1);
    expect(j.pieces.filter((p: { role: string }) => p.role === 'prong')).toHaveLength(2);
    expect(j.volume).toBeGreaterThan(0);
  });

  it('refuses files that are not whole eternity bands, in plain words', async () => {
    await expect(convertEternity(band({ n: 4 }))).rejects.toThrow(NotAnEternity);
    await expect(convertEternity(band({ n: 4 }))).rejects.toThrow(/only 4 stones/);
    await expect(convertEternity(band({ sizes: (i) => (i % 2 ? 3.8 : 3.0) }))).rejects.toThrow(/not all the same size/);
    await expect(convertEternity(file3dm([rail()], []))).rejects.toThrow(/no stones/);
    await expect(convertEternity(band({ pavilion: -PAVILION }))).rejects.toThrow(/no crown or no pavilion/);
  });

  it('will not build from a damaged style', async () => {
    const bytes = new Uint8Array(Buffer.from(converted.b64, 'base64'));
    const broken = { ...converted.json, stone: { ...converted.json.stone, bottom: 0 } };
    await expect(eternityStyle(broken, bytes)).rejects.toThrow(/damaged/);
    await expect(eternityStyle({ kind: 'ring' }, bytes)).rejects.toThrow(/not an eternity style/);
  });
});

describe('eternity bands from a CAD style', () => {
  it('rebuilds the designed band at its own size: same stones, same gap, same weight', () => {
    const d = buildCadEternity(style, { size: 52 });
    expect(d.options.shape).toBe('round');
    expect(d.options.stoneSize).toBeCloseTo(3.8, 1);
    expect(d.specs.stones.count).toBe(16);
    expect(d.stones[0].matrices).toHaveLength(16);
    // The rail's inside is the ring size (EU 52 is 16.55 mm; the file's is 16.6 mm).
    expect(d.info.insideDiameter).toBeCloseTo(16.55, 2);
    // The metal weighs what the file's does, within the 0.05 mm change of size.
    expect(Math.abs(d.info.volume - converted.json.volume) / converted.json.volume).toBeLessThan(0.02);
    expect(d.specs.grams).toBeGreaterThan(0);
  });

  it('copies the style to every shape, without the stones touching', () => {
    for (const shape of Object.keys(CAD_ETERNITY_SHAPES)) {
      const d = buildCadEternity(style, { shape });
      expect(d.options.shape).toBe(shape);
      expect(d.specs.stones.count, shape).toBeGreaterThanOrEqual(3);
      expect(d.info.gap, shape).toBeGreaterThan(0.05);
      expect(d.stones[0].matrices).toHaveLength(d.specs.stones.count);
      const g = d.parts[0].geometry;
      expect(g.positions.every(Number.isFinite), shape).toBe(true);
      expect(g.normals.every(Number.isFinite), shape).toBe(true);
      expect(Math.max(...g.index)).toBeLessThan(g.positions.length / 3);
    }
  });

  it('fits more stones on a bigger finger and fewer bigger stones', () => {
    const at = (o: object) => buildCadEternity(style, o).specs.stones.count;
    expect(at({ size: 70 })).toBeGreaterThan(at({ size: 48 }));
    expect(at({ stoneSize: 5 })).toBeLessThan(at({ stoneSize: 3 }));
    const big = buildCadEternity(style, { stoneSize: 5 });
    expect(big.info.scale).toBeGreaterThan(1.2);
    expect(big.specs.grams).toBeGreaterThan(buildCadEternity(style, {}).specs.grams);
  });

  it('shows finished prongs but weighs the cast posts at full length', () => {
    const shown = buildCadEternity(style, {}), cast = buildCadEternity(style, { finished: false });
    expect(outerRadius(shown)).toBeLessThan(outerRadius(cast) - 0.3);
    expect(shown.specs.grams).toBe(cast.specs.grams);
    expect(shown.parts[0].geometry.positions.length).toBe(cast.parts[0].geometry.positions.length);
  });

  it('offers sizes round the designed stone and keeps choices in range', () => {
    const s = stoneSizes(style, 'round');
    expect(s.own).toBeCloseTo(3.8, 1);
    expect(s.min).toBeGreaterThanOrEqual(1.3);
    expect(s.max).toBeGreaterThan(s.own);
    const o = cadEternityOptions(style, { shape: 'nonsense', stoneSize: 99, size: 10, metal: 'tin', karat: '3k' });
    expect(o).toMatchObject({ shape: 'round', stoneSize: s.max, size: 41, metal: 'white', karat: '14k', finished: true });
    expect(cadEternityOptions(style, { finished: 'false' }).finished).toBe(false);
  });

  it('turns long stones along or across the band', () => {
    const across = buildCadEternity(style, { shape: 'oval', orientation: 'north-south' });
    const along = buildCadEternity(style, { shape: 'oval', orientation: 'east-west' });
    expect(across.specs.orientation).toBe('north-south');
    expect(along.specs.stones.count).toBeLessThan(across.specs.stones.count);
    expect(along.specs.width).toBeLessThan(across.specs.width);
  });
});
