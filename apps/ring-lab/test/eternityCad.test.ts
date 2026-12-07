import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module without type declarations
import { convertEternity, NotAnEternity } from '../src/eternityCore.mjs';
import {
  eternityStyle, buildCadEternity, cadEternityOptions, stoneSizes, CAD_ETERNITY_SHAPES,
  // @ts-expect-error plain JavaScript module without type declarations
} from '../configurator/engine/cadEternity.mjs';
import { eternityBand as band, file3dm, loadRhino, rail, PAVILION, RAIL, STONE, TUBE } from './eternity-fixture.mjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let converted: any, style: any;

beforeAll(async () => {
  await loadRhino();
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
