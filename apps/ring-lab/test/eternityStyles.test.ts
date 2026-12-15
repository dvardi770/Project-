import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_ETERNITY, buildBuiltInEternity, builtInOptions, builtInSection, builtInSizes, isBuiltInEternity,
  // @ts-expect-error plain JavaScript module without type declarations
} from '../configurator/engine/eternityStyles.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { buildCadEternity, CAD_ETERNITY_SHAPES } from '../configurator/engine/cadEternity.mjs';

const IDS = [
  'classic-two-prong', 'shared-prong', 'three-prong-heart',
  'basket', 'single-prong', 'bar', 'u-prong', 'box', 'u-cut', 'bead-channel', 'bezel',
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const outerRadius = (d: any) => {
  const P = d.parts[0].geometry.positions as Float32Array;
  let m = 0;
  for (let i = 0; i < P.length; i += 3) m = Math.max(m, Math.hypot(P[i]!, P[i + 1]!));
  return m;
};

describe('the engine’s own eternity styles', () => {
  it('are the eleven styles, each with the shape it was designed for', () => {
    expect(BUILT_IN_ETERNITY.map((s: { id: string; shape: string }) => [s.id, s.shape])).toEqual([
      ['classic-two-prong', 'round'],
      ['shared-prong', 'cushion'],
      ['three-prong-heart', 'heart'],
      ...IDS.slice(3).map((id) => [id, 'round']),
    ]);
    expect(IDS.every(isBuiltInEternity)).toBe(true);
    expect(isBuiltInEternity('nonsense')).toBe(false);
    expect(isBuiltInEternity('toString')).toBe(false);
    expect(() => buildBuiltInEternity('nonsense')).toThrow();
  });

  it('build every shape in every style, without the stones touching', () => {
    for (const id of IDS) {
      for (const shape of Object.keys(CAD_ETERNITY_SHAPES)) {
        const d = buildBuiltInEternity(id, { shape });
        const at = `${id} ${shape}`;
        expect(d.options.shape, at).toBe(shape);
        expect(d.specs.style, at).toBe(id);
        expect(d.specs.stones.count, at).toBeGreaterThanOrEqual(3);
        expect(d.info.gap, at).toBeGreaterThanOrEqual(0.1);
        expect(d.stones[0].matrices, at).toHaveLength(d.specs.stones.count);
        expect(d.specs.grams, at).toBeGreaterThan(0.5);
        const g = d.parts[0].geometry;
        expect(g.positions.every(Number.isFinite), at).toBe(true);
        expect(g.normals.every(Number.isFinite), at).toBe(true);
        expect(g.index.reduce((m: number, x: number) => Math.max(m, x), 0), at).toBeLessThan(g.positions.length / 3);
      }
    }
  }, 240_000);

  it('turn every style’s long stones across the band too', () => {
    for (const id of IDS.slice(3)) {
      for (const shape of ['oval', 'emerald', 'pear', 'marquise']) {
        const d = buildBuiltInEternity(id, { shape, orientation: 'east-west' });
        const at = `${id} ${shape}`;
        expect(d.specs.orientation, at).toBe('east-west');
        expect(d.info.gap, at).toBeGreaterThanOrEqual(0.1);
        expect(d.specs.grams, at).toBeGreaterThan(0.5);
        expect(d.parts[0].geometry.normals.every(Number.isFinite), at).toBe(true);
      }
    }
  }, 120_000);

  it('make the band at exactly the ring size asked for', () => {
    for (const size of [44, 52, 63.5]) {
      const d = buildBuiltInEternity('classic-two-prong', { size });
      expect(d.info.scale).toBe(1);
      expect(d.info.insideDiameter).toBeCloseTo((Math.round(size * 10) / 10) / Math.PI, 2);
    }
  });

  it('weigh overlapping metal once, as it is cast', () => {
    for (const id of IDS) {
      const o = builtInOptions(id, {});
      const style = builtInSection(id, o);
      const once = buildCadEternity(style, { ...o, finished: false });
      const summed = buildCadEternity({ ...style, closed: false }, { ...o, finished: false });
      // A block style's stones meet edge to edge, so it overlaps hardly at all.
      expect(once.info.volume, id).toBeLessThan(summed.info.volume);
      expect(once.info.volume, id).toBeGreaterThan(summed.info.volume * 0.6);
    }
    // A classic band of 3.9 mm stones in 14k gold weighs about 3 grams.
    const classic = buildBuiltInEternity('classic-two-prong', { shape: 'round', stoneSize: 3.9, size: 52 });
    expect(classic.specs.stones.count).toBe(16);
    expect(classic.specs.grams).toBeGreaterThan(2.7);
    expect(classic.specs.grams).toBeLessThan(3.5);
  });

  it('show finished posts but weigh them at full length for the setter', () => {
    for (const id of ['shared-prong', 'three-prong-heart', 'basket', 'single-prong', 'u-prong']) {
      const shown = buildBuiltInEternity(id, {}), cast = buildBuiltInEternity(id, { finished: false });
      expect(outerRadius(shown), id).toBeLessThan(outerRadius(cast) - 0.3);
      expect(shown.specs.grams, id).toBe(cast.specs.grams);
      expect(shown.specs.cad, id).toBe(true);
    }
    // The others are made finished: the same band either way.
    for (const id of ['classic-two-prong', 'bar', 'box', 'u-cut', 'bead-channel', 'bezel']) {
      const shown = buildBuiltInEternity(id, {}), cast = buildBuiltInEternity(id, { finished: false });
      expect(outerRadius(shown), id).toBeCloseTo(outerRadius(cast), 3);
      expect(shown.specs.cad, id).toBe(false);
    }
  });

  it('fit more stones on a bigger finger and fewer bigger stones, which weigh more', () => {
    for (const id of IDS) {
      const at = (o: object) => buildBuiltInEternity(id, o).specs;
      expect(at({ size: 70 }).stones.count, id).toBeGreaterThan(at({ size: 46 }).stones.count);
      const { min, max, own } = builtInSizes(id, 'round');
      expect(at({ shape: 'round', stoneSize: max }).stones.count, id).toBeLessThan(at({ shape: 'round', stoneSize: min }).stones.count);
      expect(at({ shape: 'round', stoneSize: own * 1.2 }).grams, id).toBeGreaterThan(at({ shape: 'round', stoneSize: own }).grams);
    }
  }, 120_000);

  it('offer sizes round the designed stone and keep choices in range', () => {
    expect(builtInSizes('classic-two-prong', 'round').own).toBeCloseTo(3.9, 1);
    expect(builtInSizes('shared-prong', 'cushion').own).toBeGreaterThan(4.4);
    for (const id of IDS) {
      const s = builtInSizes(id, 'oval');
      expect(s.min, id).toBeGreaterThanOrEqual(1.3);
      expect(s.max, id).toBeGreaterThan(s.own);
    }
    const o = builtInOptions('three-prong-heart', { shape: 'nonsense', stoneSize: 99, size: 10, metal: 'tin', karat: '3k', orientation: 'sideways' });
    expect(o).toMatchObject({ shape: 'heart', stoneSize: builtInSizes('three-prong-heart', 'heart').max, size: 41, metal: 'white', karat: '14k', orientation: 'north-south', finished: true });
    expect(builtInOptions('classic-two-prong', { finished: 'false' }).finished).toBe(false);
  });

  it('turn long stones along or across the band', () => {
    const across = buildBuiltInEternity('classic-two-prong', { shape: 'oval', orientation: 'north-south' });
    const along = buildBuiltInEternity('classic-two-prong', { shape: 'oval', orientation: 'east-west' });
    expect(across.specs.orientation).toBe('north-south');
    expect(along.specs.orientation).toBe('east-west');
    expect(along.specs.stones.count).toBeLessThan(across.specs.stones.count);
    expect(along.specs.width).toBeLessThan(across.specs.width);
  });

  it('make the same band every time', () => {
    const a = buildBuiltInEternity('three-prong-heart', { shape: 'pear', stoneSize: 5.3, size: 55.5 });
    const b = buildBuiltInEternity('three-prong-heart', { shape: 'pear', stoneSize: 5.3, size: 55.5, metal: 'white' });
    expect(b.specs.grams).toBe(a.specs.grams);
    expect(Array.from(b.parts[0].geometry.positions)).toEqual(Array.from(a.parts[0].geometry.positions));
  });
});
