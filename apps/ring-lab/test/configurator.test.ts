import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module without type declarations
import { cut, caratsOf, widthForCarats, solidFromPlanes, SHAPES, SIDE_SHAPES } from '../configurator/engine/cuts.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { buildRing, HEADS, SHANKS } from '../configurator/engine/ring.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { buildBand, bandOptions, scatterLayout, PROFILES, BAND_SHAPES, ARRANGEMENTS, SET_STYLES, SPANS, EDGES, JOINS, SCATTER_PATTERNS, autoThickness } from '../configurator/engine/band.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { buildEternity, eternityOptions, ETERNITY_STYLES, ETERNITY_SHAPES, STONE_SIZE } from '../configurator/engine/eternity.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { Mesh, band, solid } from '../configurator/engine/geometry.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { overlapCorrection, shellsOf, stoneShell } from '../configurator/engine/weight.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { binaryStl, makerSheet, metalGeometries, stoneGeometry } from '../configurator/engine/maker.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { priceRing, priceBand, priceEternity, centreFromList } from '../configurator/engine/pricing.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { usToDiameter, euToDiameter } from '../configurator/engine/materials.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { restingPose, samplePoints, posed } from '../configurator/engine/pose.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { shapeOfName } from '../configurator/engine/cad.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { Resolution } from '../configurator/engine/resolution.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { indexAt, stepWavelengths, wavelengthRGB, studioLights, studioFlags, DIAMOND_STUDIO, VISIBLE } from '../configurator/engine/diamond.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { GEMS, METALS } from '../configurator/engine/materials.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { studioAt, studioShader, fromAngles, ringCentre, METAL_STUDIO, RICHNESS, METAL_PARS, METAL_TRACE } from '../configurator/engine/metal.mjs';

type Geometry = { positions: Float32Array; normals: Float32Array; index: Uint16Array | Uint32Array };

const allFinite = (a: ArrayLike<number>) => Array.prototype.every.call(a, Number.isFinite);

// These tests build hundreds of pieces without pausing: between tests, let the test runner's
// own messages through, or it gives up waiting on them in a long file.
afterEach(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe('gem cuts', () => {
  it('make closed convex solids whose corners lie inside every facet plane', () => {
    for (const key of [...Object.keys(SHAPES), 'round-accent', 'princess-accent']) {
      const c = cut(key);
      expect(c.volume, key).toBeGreaterThan(0);
      for (let i = 0; i < c.positions.length; i += 3) {
        // A heart's planes are its right half's; its left half is that half's mirror image.
        const x = c.mirror ? Math.abs(c.positions[i]) : c.positions[i];
        for (let k = 0; k < c.planeCount; k++) {
          const d = c.planes[k * 4] * x + c.planes[k * 4 + 1] * c.positions[i + 1] + c.planes[k * 4 + 2] * c.positions[i + 2] - c.planes[k * 4 + 3];
          expect(d, key).toBeLessThan(1e-4);
        }
      }
    }
  }, 30_000);

  it('weigh what real stones of that size weigh', () => {
    // A 1 ct round brilliant is about 6.4–6.5 mm across.
    expect(widthForCarats('round', 1)).toBeGreaterThan(6.3);
    expect(widthForCarats('round', 1)).toBeLessThan(6.6);
    expect(caratsOf('round', 6.5)).toBeCloseTo(1.05, 1);
    // A 1 ct oval is about 7.7 × 5.7 mm; an emerald cut about 7 × 5 mm.
    const oval = widthForCarats('oval', 1);
    expect(oval * cut('oval').ratio).toBeGreaterThan(7.4);
    expect(oval * cut('oval').ratio).toBeLessThan(8.1);
    const em = widthForCarats('emerald', 1);
    expect(em).toBeGreaterThan(4.8);
    expect(em).toBeLessThan(5.4);
  });

  it('have an excellent brilliant’s depth (about 60% of the width)', () => {
    for (const key of ['round', 'oval', 'cushion', 'pear', 'marquise']) {
      const c = cut(key);
      expect(c.top - c.bottom, key).toBeGreaterThan(0.57);
      expect(c.top - c.bottom, key).toBeLessThan(0.65);
    }
  });

  it('cut a heart as two mirror halves, with a cleft between its lobes', () => {
    const c = cut('heart');
    expect(c.mirror).toBe(true);
    // The mirror is the first plane, where the stone shader looks for it.
    expect(Array.from(c.planes.slice(0, 4))).toEqual([-1, 0, 0, 0]);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < c.positions.length; i += 3) {
      minX = Math.min(minX, c.positions[i]); maxX = Math.max(maxX, c.positions[i]);
      minZ = Math.min(minZ, c.positions[i + 2]); maxZ = Math.max(maxZ, c.positions[i + 2]);
    }
    expect(maxX - minX).toBeCloseTo(1, 1);
    expect(maxX + minX).toBeCloseTo(0, 5);
    expect(maxZ - minZ).toBeCloseTo(1, 1);
    // The cleft: where the outline crosses the middle at the lobes' end, it dips below their tops.
    const cleft = c.outline.at(0).p[1];
    expect(cleft - minZ).toBeGreaterThan(0.06);
    // The point, at the other end of the middle.
    expect(c.outline.at(Math.PI).p[1]).toBeCloseTo(maxZ, 2);
    // A heart brilliant's depth, and a 1 ct heart about 7 mm across.
    expect(c.top - c.bottom).toBeGreaterThan(0.5);
    expect(c.top - c.bottom).toBeLessThan(0.62);
    expect(widthForCarats('heart', 1)).toBeGreaterThan(6.6);
    expect(widthForCarats('heart', 1)).toBeLessThan(7.4);

    // Closed (every edge shared by two triangles, across the seam too) and facing outwards.
    const key = (i: number) => [0, 1, 2].map((k) => Math.round(c.positions[i + k] * 1e5)).join(',');
    const edges = new Map<string, number>();
    for (let t = 0; t < c.positions.length; t += 9) {
      const v = [key(t), key(t + 3), key(t + 6)];
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const e = [v[a], v[b]].sort().join('|'); edges.set(e, (edges.get(e) ?? 0) + 1); }
      const p = (k: number) => [c.positions[t + k * 3], c.positions[t + k * 3 + 1], c.positions[t + k * 3 + 2]];
      const [A, B, C] = [p(0), p(1), p(2)];
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      expect(n[0] * c.normals[t] + n[1] * c.normals[t + 1] + n[2] * c.normals[t + 2]).toBeGreaterThan(0);
    }
    expect([...edges.values()].every((count) => count === 2)).toBe(true);
  });

  it('set a heart in every head', () => {
    for (const head of Object.keys(HEADS)) {
      const r = buildRing({ shape: 'heart', head, carat: 1.5 });
      expect(r.specs.centre.label, head).toBe('Heart');
      expect(r.specs.centre.carats, head).toBeCloseTo(1.5, 1);
      expect(allFinite(r.metal.head.positions), head).toBe(true);
    }
  });

  it('keep accent stones cheap to trace', () => {
    expect(cut('round-accent').planeCount).toBeLessThanOrEqual(40);
    expect(cut('round').planeCount).toBeLessThanOrEqual(128);
  });

  it('turn half-spaces into a cube', () => {
    const planes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((n) => ({ n, d: 1 }));
    const solid = solidFromPlanes(planes);
    expect(solid.corners).toHaveLength(8);
    expect(solid.facets).toHaveLength(6);
  });
});

describe('ring builder', () => {
  it('sets halo stones tight round the centre stone', () => {
    const r = buildRing({ head: 'halo', shank: 'classic' });
    const centre = r.stones.find((s: { role: string }) => s.role === 'centre').matrices[0];
    const width = Math.hypot(centre[0], centre[1], centre[2]);
    const halo = r.stones.find((s: { role: string }) => s.role === 'accent').matrices as number[][];
    for (const m of halo) {
      const d = Math.hypot(m[0], m[1], m[2]);
      // Gap between the centre stone's girdle and the halo stone's edge, in mm.
      const gap = Math.hypot(m[12], m[14]) - width / 2 - d / 2;
      expect(gap).toBeLessThan(0.25);
      expect(gap).toBeGreaterThan(-0.05);
    }
  });

  it('sets a bold halo all the way round, with gaps only at the prongs', () => {
    for (const shape of ['round', 'oval', 'cushion', 'princess', 'emerald', 'radiant', 'asscher']) {
      const r = buildRing({ head: 'halo', shank: 'classic', shape });
      const halo = (r.stones.find((s: { role: string }) => s.role === 'accent').matrices as number[][])
        .map((m) => ({ x: m[12], z: m[14], d: Math.hypot(m[0], m[1], m[2]) }))
        .sort((p, q) => Math.atan2(p.z, p.x) - Math.atan2(q.z, q.x));
      // As stores set them: stones about a fifth of the centre stone's width.
      for (const s of halo) expect(s.d, shape).toBeGreaterThan(0.95);
      const gaps = halo.map((p, i) => {
        const q = halo[(i + 1) % halo.length];
        return Math.hypot(p.x - q.x, p.z - q.z) - (p.d + q.d) / 2;
      });
      // Stones almost touching, and a wider gap only where each of the four prongs stands.
      expect(gaps.filter((g) => g > 0.3).length, shape).toBe(4);
      expect(Math.max(...gaps), shape).toBeLessThan(1);
    }
    // Sixteen 1.25 mm stones round a 1 ct round.
    const round = buildRing({ head: 'halo', shank: 'classic' });
    expect(round.specs.accents.count).toBe(16);
    // A double halo's two rings are as bold.
    for (const shape of ['round', 'oval', 'emerald', 'pear']) {
      const double = buildRing({ head: 'double-halo', shank: 'classic', shape });
      for (const m of double.stones.find((s: { role: string }) => s.role === 'accent').matrices as number[][]) {
        expect(Math.hypot(m[0], m[1], m[2]), shape).toBeGreaterThan(0.95);
      }
    }
  });

  it('hides a hidden halo under the centre stone: from above nothing shows past its girdle', () => {
    const inside = (poly: number[][], x: number, z: number) => {
      let yes = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i], [xj, zj] = poly[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) yes = !yes;
      }
      return yes;
    };
    const R = usToDiameter(6) / 2;
    for (const shape of Object.keys(SHAPES)) {
      // Metal beside the stone, below its girdle, that would show from above.
      const showing = (head: string) => {
        const r = buildRing({ head, shank: 'classic', shape });
        const c = r.stones.find((s: { role: string }) => s.role === 'centre').matrices[0];
        const W = Math.hypot(c[0], c[1], c[2]);
        const girdle = Array.from({ length: 360 }, (_, k) => cut(shape).outline.at((k / 360) * 2 * Math.PI).p.map((v: number) => v * W));
        const P = r.metal.head.positions as Float32Array;
        const where = new Set<number>();
        for (let i = 0; i < P.length; i += 3) {
          if (P[i + 1] < c[13] - 0.4 && P[i + 1] > R + 2 && !inside(girdle, P[i], P[i + 2])) where.add(Math.round((Math.atan2(P[i + 2], P[i]) * 180) / Math.PI));
        }
        return { r, girdle, where };
      };
      // Only the prongs stand outside the girdle, where a plain four-prong head's do.
      const prongs = [...showing('four-prong').where];
      for (const head of ['hidden-halo']) {
        const { r, girdle, where } = showing(head);
        for (const a of where) expect(prongs.some((b) => Math.abs(((a - b + 540) % 360) - 180) <= 2), `${head}/${shape} at ${a}°`).toBe(true);
        const accent = r.stones.find((s: { role: string }) => s.role === 'accent');
        expect(accent.matrices.length, `${head}/${shape}`).toBeGreaterThan(10);
        const P = cut(accent.cut).positions as Float32Array;
        for (const m of accent.matrices as number[][]) {
          for (let i = 0; i < P.length; i += 3) {
            const x = m[0] * P[i] + m[4] * P[i + 1] + m[8] * P[i + 2] + m[12];
            const z = m[2] * P[i] + m[6] * P[i + 1] + m[10] * P[i + 2] + m[14];
            if (!inside(girdle, x, z)) throw new Error(`${head}/${shape}: a stone shows past the girdle`);
          }
        }
      }
    }
  }, 30_000);

  it('draws every prong head together into one stem on the band, with no basket ring', () => {
    const R = usToDiameter(6) / 2;
    // All but the tulip (its petals), three stone (as the CAD has it) and the secret halo, whose
    // ring of stones stands on the band round the stem; a bezel's rim stands on four such arms.
    const heads = Object.keys(HEADS).filter((h) => (HEADS[h].prongs || HEADS[h].bezel === 'full') && !['tulip', 'three-stone', 'secret-halo'].includes(h));
    expect(heads.length).toBe(10);
    for (const head of heads) for (const shape of Object.keys(SHAPES)) {
      const r = buildRing({ head, shank: 'classic', shape });
      const c = r.stones.find((s: { role: string }) => s.role === 'centre').matrices[0];
      const W = Math.hypot(c[0], c[1], c[2]), depth = -cut(shape).bottom * W;
      const culet = c[13] - depth, bandTop = R + SHANKS.classic.t[1];
      const P = r.metal.head.positions as Float32Array;
      // Between the band and the culet all the head's metal stays in a slim stem near the middle.
      let widest = 0;
      for (let i = 0; i < P.length; i += 3) {
        if (P[i + 1] > bandTop + 0.5 && P[i + 1] < culet - 0.3) widest = Math.max(widest, Math.hypot(P[i], P[i + 2]));
      }
      expect(widest, `${head}/${shape}`).toBeLessThan(0.3 * W);
    }
    // Under cathedral arches it keeps its V basket, which the arches meet.
    expect(buildRing({ head: 'four-prong', shank: 'cathedral' }).specs.metal.grams).toBeGreaterThan(2);
  });

  it('sets a secret halo as a small ring of stones round the stem\'s foot, on the band, facing out', () => {
    const R = usToDiameter(6) / 2, bandTop = R + SHANKS.classic.t[1];
    for (const shape of Object.keys(SHAPES)) for (const carat of [0.5, 1, 3]) {
      const r = buildRing({ head: 'secret-halo', shank: 'classic', shape, carat });
      const c = r.stones.find((s: { role: string }) => s.role === 'centre').matrices[0];
      const W = Math.hypot(c[0], c[1], c[2]), culet = c[13] - -cut(shape).bottom * W;
      const accent = r.stones.find((s: { role: string }) => s.role === 'accent');
      expect(accent.matrices.length, shape).toBeGreaterThan(10);
      for (const m of accent.matrices as number[][]) {
        // Below the centre stone, resting on the band, tables turned out sideways.
        const d = Math.hypot(m[0], m[1], m[2]);
        expect(m[13], shape).toBeLessThan(culet);
        expect(m[13], shape).toBeGreaterThan(bandTop);
        expect(m[13] - d / 2, shape).toBeLessThan(bandTop + 0.05);
        const up = Math.hypot(m[4], m[5], m[6]);
        expect(Math.abs(m[5]) / up, shape).toBeLessThan(0.05);
        // A small ring, round the stem rather than under the stone's edge.
        expect(Math.hypot(m[12], m[14]), `${shape} ${carat} ct`).toBeLessThan(2.8);
      }
    }
  });

  it('sets the eight-stone band flush, eight stones spread evenly round it', () => {
    const r = buildRing({ head: 'four-prong', shank: 'eight-stone' });
    const accent = r.stones.find((s: { role: string }) => s.role === 'accent');
    expect(accent.matrices.length).toBe(8);
    const R = usToDiameter(6) / 2;
    const angles = (accent.matrices as number[][]).map((m) => Math.round((Math.atan2(m[12], m[13]) * 180) / Math.PI)).sort((a, b) => a - b);
    expect(angles).toEqual([-160, -120, -80, -40, 40, 80, 120, 160]);
    for (const m of accent.matrices as number[][]) {
      // The table sits just below the band's top: the stone is sunk into the metal.
      const d = Math.hypot(m[0], m[1], m[2]);
      const table = Math.hypot(m[12], m[13]) + cut('round-accent').top * d;
      const phi = Math.abs(Math.atan2(m[12], m[13]));
      const t = SHANKS['eight-stone'].t[0] + (SHANKS['eight-stone'].t[1] - SHANKS['eight-stone'].t[0]) * (1 + Math.cos(phi)) / 2;
      expect(table).toBeLessThan(R + t);
      expect(table).toBeGreaterThan(R + t - 0.1);
    }
  });

  it('holds a tulip on four prongs, each rising from a petal, open between the petals', () => {
    expect(HEADS.tulip.prongs).toBe(4);
    const r = buildRing({ head: 'tulip', shank: 'classic' });
    const c = r.stones.find((s: { role: string }) => s.role === 'centre').matrices[0];
    const W = Math.hypot(c[0], c[1], c[2]), yGirdle = c[13], depth = -cut('round').bottom * W;
    // The highest metal at each compass degree round the stone.
    const top = new Array(360).fill(-Infinity);
    const P = r.metal.head.positions as Float32Array;
    for (let i = 0; i < P.length; i += 3) {
      const a = Math.round((Math.atan2(P[i + 2], P[i]) * 180) / Math.PI + 360) % 360;
      top[a] = Math.max(top[a], P[i + 1]);
    }
    const at = (deg: number) => top[((Math.round(deg) % 360) + 360) % 360];
    for (const prong of [45, 135, 225, 315]) {
      expect(at(prong)).toBeGreaterThan(yGirdle);
      // The petal either side of the prong reaches high up the stone's side…
      for (const side of [-1, 1]) {
        const petal = Math.max(...Array.from({ length: 14 }, (_, k) => at(prong + side * (12 + k))));
        expect(petal).toBeGreaterThan(yGirdle - 0.35 * depth);
      }
      // …and midway between two prongs only the base is there, so the stone shows from the side.
      for (let d = -8; d <= 8; d++) expect(at(prong + 45 + d)).toBeLessThan(yGirdle - 0.8 * depth);
    }
  });

  it('raises a cathedral’s shoulders to the head, with an open window under each arch', () => {
    const R = usToDiameter(6) / 2;
    for (const head of Object.keys(HEADS).filter((h) => h !== 'three-stone')) {
      for (const shank of ['cathedral', 'cathedral-pave']) {
        const P = buildRing({ head, shank }).metal.shank.positions as Float32Array;
        const bandTop = R + SHANKS[shank].t[1];
        let rise = -Infinity, window = 0;
        for (let i = 1; i < P.length; i += 3) rise = Math.max(rise, P[i] - bandTop);
        // Looking at the ring from the side: the most open space between the band's top and an arch.
        for (let x0 = 1.5; x0 <= 7; x0 += 0.25) {
          const surface = Math.sqrt(bandTop ** 2 - x0 ** 2);
          let arch = Infinity;
          for (let i = 0; i < P.length; i += 3) {
            if (Math.abs(Math.abs(P[i]) - x0) < 0.1 && Math.abs(P[i + 2]) < 0.3 && P[i + 1] > surface + 0.15) arch = Math.min(arch, P[i + 1]);
          }
          if (arch < Infinity) window = Math.max(window, arch - surface);
        }
        expect(rise, `${head}/${shank}`).toBeGreaterThan(2.5);
        expect(window, `${head}/${shank}`).toBeGreaterThan(1.2);
      }
    }
  }, 30_000);

  it('sets channel stones below the top of their rails', () => {
    const r = buildRing({ shank: 'channel', head: 'four-prong' });
    const ch = r.stones.find((s: { cut: string }) => s.cut === 'princess-accent').matrices as number[][];
    const R = usToDiameter(6) / 2;
    const [tBottom, tTop] = SHANKS.channel.t;
    for (const m of ch) {
      const d = Math.hypot(m[0], m[1], m[2]);
      const table = Math.hypot(m[12], m[13]) + 0.127 * d;
      // The shank's outer surface there (its thickness tapers from bottom to top).
      const phi = Math.atan2(Math.abs(m[12]), m[13]);
      const surface = R + tBottom + (tTop - tBottom) * (1 + Math.cos(phi)) / 2;
      expect(table).toBeLessThan(surface);
      expect(table).toBeGreaterThan(surface - 0.2);
    }
  });

  it.each(Object.keys(HEADS))('builds the %s head on every shank', (head) => {
    {
      for (const shank of Object.keys(SHANKS)) {
        const r = buildRing({ head, shank });
        for (const part of [r.metal.head, r.metal.shank] as Geometry[]) {
          expect(part.index.length, `${head}/${shank}`).toBeGreaterThan(0);
          expect(allFinite(part.positions) && allFinite(part.normals), `${head}/${shank}`).toBe(true);
        }
        expect(r.specs.metal.grams, `${head}/${shank}`).toBeGreaterThan(1.2);
        expect(r.specs.metal.grams, `${head}/${shank}`).toBeLessThan(7);
      }
    }
  }, 30_000);

  it('sets the centre stone clear of the band', () => {
    for (const shape of Object.keys(SHAPES)) {
      for (const head of Object.keys(HEADS)) {
        const r = buildRing({ shape, head, carat: 2 });
        const m = r.stones.find((s: { role: string }) => s.role === 'centre').matrices[0];
        const width = Math.hypot(m[0], m[1], m[2]);
        const culet = m[13] + cut(shape).bottom * width;
        if (head !== 'three-stone') { expect(culet, `${shape}/${head}`).toBeGreaterThan(r.frame.radius + 0.5); continue; }
        // Three stone (as in the CAD): no band under the head, the culet low over the finger,
        // clear of it and of the lower ring that lies there.
        const R = usToDiameter(6) / 2;
        expect(culet, `${shape}/${head}`).toBeGreaterThan(R + 0.6);
        expect(culet, `${shape}/${head}`).toBeLessThan(R + 1.6);
        const band = r.metal.shank.positions as Float32Array;
        for (let i = 0; i < band.length; i += 3) if (band[i + 1] > 0 && Math.abs(band[i]) < 1) throw new Error(`${shape}: band under the head`);
        // The band's cut ends shade like the rest of it: every triangle faces the way its normals do.
        const { normals: N, index: I } = r.metal.shank as Geometry, P = band;
        for (let k = 0; k < I.length; k += 3) {
          const [a, b, c] = [I[k] * 3, I[k + 1] * 3, I[k + 2] * 3];
          const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
          const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          const along = n[0] * (N[a] + N[b] + N[c]) + n[1] * (N[a + 1] + N[b + 1] + N[c + 1]) + n[2] * (N[a + 2] + N[b + 2] + N[c + 2]);
          if (along < -1e-9) throw new Error(`${shape}: band triangle ${k / 3} faces against its normals`);
        }
      }
    }
  }, 30_000);

  it('sizes the stone from its carat and the band from the ring size', () => {
    const small = buildRing({ carat: 0.5 }), big = buildRing({ carat: 3 });
    expect(big.specs.centre.mm[1]).toBeGreaterThan(small.specs.centre.mm[1] * 1.6);
    const size4 = buildRing({ size: 4 }), size9 = buildRing({ size: 9 });
    expect(size9.frame.radius - size4.frame.radius).toBeCloseTo((usToDiameter(9) - usToDiameter(4)) / 2, 1);
  });

  it('sets side stones beside the centre in a three-stone head', () => {
    const r = buildRing({ head: 'three-stone', shank: 'classic', carat: 1 });
    const side = r.stones.find((s: { cut: string; role: string; matrices: number[][] }) => s.cut === 'round' && s.matrices.length === 2);
    expect(side).toBeTruthy();
    const halfWidth = r.specs.centre.mm[1] / 2;
    for (const m of side.matrices) {
      const ds = Math.hypot(m[0], m[1], m[2]);
      const [x, y] = [m[12], m[13]];
      // Close beside the centre stone: the side girdle starts just past the centre's.
      // The stone's length runs along the band: its z axis (towards the centre) lies in x-y.
      const inner = Math.abs(x) - Math.abs(m[8]) / 2;
      expect(inner - halfWidth).toBeGreaterThan(0);
      expect(inner - halfWidth).toBeLessThan(1);
      // Lower than the centre, leaning outwards with the band.
      expect(y).toBeLessThan(r.frame.head[1]);
      expect(Math.sign(m[4])).toBe(Math.sign(x));
      // Over the band with an open gallery under it (about 1.4 mm in the jeweller's CAD), not floating.
      const up = [m[4] / ds, m[5] / ds];
      const culet = [x + up[0] * cut('round').bottom * ds, y + up[1] * cut('round').bottom * ds];
      const above = Math.hypot(culet[0], culet[1]) - r.frame.radius;
      expect(above).toBeGreaterThan(0.6);
      expect(above).toBeLessThan(1.8);
    }
    // Side stones about a quarter of the centre's weight each (the default round sides).
    expect(r.specs.accents.carats).toBeGreaterThan(0.3);
    expect(r.specs.accents.carats).toBeLessThan(0.7);
  });

  it('offers every side stone shape, at a chosen size and angle, beside the centre', () => {
    for (const sideShape of Object.keys(SIDE_SHAPES)) for (const shank of ['classic', 'cathedral']) {
      const r = buildRing({ head: 'three-stone', shank, shape: 'oval', carat: 1.5, sideShape });
      for (const part of [r.metal.head, r.metal.shank] as Geometry[]) expect(allFinite(part.positions) && allFinite(part.normals), sideShape).toBe(true);
      const side = r.stones.find((s: { role: string; cut: string }) => s.cut === sideShape && s.role === 'centre' && sideShape !== 'oval') ?? r.stones.filter((s: { cut: string }) => s.cut === sideShape)[1];
      expect(side?.matrices.length, sideShape).toBe(2);
      expect(r.specs.sides.shape).toBe(sideShape);
    }
    const tb = buildRing({ head: 'three-stone', shape: 'round', carat: 4, sideShape: 'tapered-baguette', sideSize: 3, sideAngle: 25 });
    // A 5 × 3 tapered baguette, as on a jeweller's drawing, leaning 25°.
    expect(tb.specs.sides).toMatchObject({ width: 3, angle: 25 });
    expect(tb.specs.sides.length).toBeCloseTo(5, 0);
    // Its length runs along the band (x), its width along the finger (z).
    const m = tb.stones.find((s: { cut: string }) => s.cut === 'tapered-baguette').matrices[0];
    expect(Math.hypot(m[8], m[9])).toBeGreaterThan(Math.abs(m[10]) + 1);
    expect(Math.abs(m[2])).toBeGreaterThan(Math.abs(m[0]) + 1);
    expect(buildRing({ head: 'three-stone', sideAngle: 0 }).specs.sides.angle).toBe(0);
    // Leant further, the side stones would meet the band and have to move away from the centre
    // stone: the lean stops at the steepest that keeps them touching it.
    const steep = buildRing({ head: 'three-stone', sideAngle: 60 }).specs.sides;
    expect(steep.maxAngle).toBeGreaterThan(20);
    expect(steep.maxAngle).toBeLessThan(60);
    expect(steep.angle).toBe(steep.maxAngle);
    expect(buildRing({ head: 'three-stone', sideAngle: steep.maxAngle - 5 }).specs.sides.angle).toBe(steep.maxAngle - 5);
  });

  it('keeps three-stone side stones against the centre stone at every angle they lean to', () => {
    for (const shape of ['round', 'oval']) {
      const { maxAngle } = buildRing({ head: 'three-stone', shape, sideShape: 'round' }).specs.sides;
      for (const sideAngle of [0, 10, 20, maxAngle]) {
        const r = buildRing({ head: 'three-stone', shape, sideShape: 'round', sideAngle });
        expect(r.specs.sides.angle).toBe(sideAngle);
        const [centre, side] = r.stones.filter((s: { role: string }) => s.role === 'centre');
        const c = centre.matrices[0], m = side.matrices.find((q: number[]) => q[12] > 0);
        // Seen from above, the side stone's inner edge (its z axis points at the centre stone)
        // against the centre stone's girdle: leant or flat, they touch, no gap between them.
        const gap = m[12] + 0.5 * m[8] - c[0] / 2;
        expect(gap, `${shape} at ${sideAngle}°`).toBeGreaterThan(-0.05);
        expect(gap, `${shape} at ${sideAngle}°`).toBeLessThan(0.2);
      }
    }
  });

  it('keeps side stones in proportion to the centre stone', () => {
    for (const sideShape of Object.keys(SIDE_SHAPES)) for (const carat of [0.5, 1, 3]) {
      const auto = buildRing({ head: 'three-stone', shape: 'round', carat, sideShape });
      const centre = auto.specs.centre.mm[1];
      // As large as asked, but never larger than the most that keeps the centre the star.
      const big = buildRing({ head: 'three-stone', shape: 'round', carat, sideShape, sideSize: 8 }).specs.sides;
      expect(big.width, `${sideShape} ${carat} ct`).toBeLessThanOrEqual(0.75 * centre + 1e-9);
      expect(big.length, `${sideShape} ${carat} ct`).toBeLessThanOrEqual(0.9 * centre + 0.01);
      expect(big.width).toBe(big.maxWidth);
      expect(auto.specs.sides.width).toBeLessThanOrEqual(auto.specs.sides.maxWidth);
      expect(auto.specs.sides.width).toBeGreaterThanOrEqual(Math.min(2, auto.specs.sides.maxWidth) - 1e-9);
    }
  });

  it('runs the band on under a three-stone head without a step', () => {
    const r = buildRing({ head: 'three-stone', shank: 'classic', shape: 'round', carat: 2, sideShape: 'tapered-baguette' });
    const pos = r.metal.shank.positions as Float32Array;
    // The outside of the band and of the bridge that carries on from it, round the top.
    const outer: number[] = [];
    for (let deg = 6; deg <= 70; deg += 2) {
      let best = 0;
      for (let i = 0; i < pos.length; i += 3) {
        const a = (Math.atan2(Math.abs(pos[i]), pos[i + 1]) * 180) / Math.PI;
        if (Math.abs(a - deg) < 1 && Math.abs(pos[i + 2]) < 0.5) best = Math.max(best, Math.hypot(pos[i], pos[i + 1]));
      }
      if (best) outer.push(best);
    }
    expect(outer.length).toBeGreaterThan(20);
    for (let k = 1; k < outer.length; k++) expect(Math.abs(outer[k] - outer[k - 1]), `at ${k}`).toBeLessThan(0.15);
  });

  it('sets tapered baguettes as the CAD does: under the centre girdle, sloping down to the band', () => {
    // The CAD: a 10.3 mm round with 5 × 3 mm tapered baguettes at 49.5°, on a size 6.
    const r = buildRing({ head: 'three-stone', shank: 'classic', shape: 'round', carat: 4, size: 6, sideShape: 'tapered-baguette', sideSize: 3 });
    expect(r.specs.centre.mm[1]).toBeCloseTo(10.3, 0);
    expect(r.specs.sides.angle).toBeGreaterThan(40);
    expect(r.specs.sides.angle).toBeLessThan(60);
    const c = cut('tapered-baguette');
    const [yGirdle, half] = [r.frame.head[1], r.specs.centre.mm[1] / 2];
    for (const m of r.stones.find((s: { cut: string }) => s.cut === 'tapered-baguette').matrices) {
      const ws = Math.hypot(m[0], m[1], m[2]);
      // Its wide end (+z) tucked in just under the centre's girdle edge...
      let zFront = -Infinity, zBack = Infinity;
      for (let i = 0; i < 360; i++) { const p = c.outline.at((i / 360) * 2 * Math.PI).p; zFront = Math.max(zFront, p[1]); zBack = Math.min(zBack, p[1]); }
      const end = (lz: number) => [m[12] + m[8] * lz, m[13] + m[9] * lz];
      const [ix, iy] = end(zFront), [ox, oy] = end(zBack);
      expect(iy).toBeLessThan(yGirdle);
      expect(iy).toBeGreaterThan(yGirdle - 2.5);
      expect(Math.abs(ix) - half).toBeLessThan(0.8);
      // ...and its narrow end low on the shoulder, close over the band.
      expect(Math.hypot(ox, oy) - r.frame.radius).toBeLessThan(-c.bottom * ws + 1.6);
      // The gallery between the stone and the band is open: no metal in the middle of it.
      const culet = [m[12] + m[4] * c.bottom, m[13] + m[5] * c.bottom];
      const k = (r.frame.radius + 0.1 + Math.hypot(culet[0], culet[1]) - 0.15) / 2 / Math.hypot(culet[0], culet[1]);
      const hole = [culet[0] * k, culet[1] * k, 0];
      const pos = r.metal.head.positions as Float32Array;
      let nearest = Infinity;
      for (let i = 0; i < pos.length; i += 3) nearest = Math.min(nearest, Math.hypot(pos[i] - hole[0], pos[i + 1] - hole[1], pos[i + 2] - hole[2]));
      expect(nearest).toBeGreaterThan(0.3);
    }
  });

  it('counts accent stones and their carats', () => {
    const plain = buildRing({ shank: 'classic', head: 'four-prong' });
    expect(plain.specs.accents.count).toBe(0);
    const pave = buildRing({ shank: 'pave', head: 'halo' });
    // A 1 ct round halo holds about 16–20 small stones; the pavé band about 22.
    expect(pave.specs.accents.count).toBeGreaterThan(30);
    // Pavé melee of about 1.2 mm weighs about 0.007 ct each.
    expect(pave.specs.accents.carats / pave.specs.accents.count).toBeGreaterThan(0.004);
    expect(pave.specs.accents.carats / pave.specs.accents.count).toBeLessThan(0.02);
  });

  it('weighs coloured stones by their own density', () => {
    const diamond = buildRing({ gem: 'diamond', carat: 1 }), ruby = buildRing({ gem: 'ruby', carat: 1 });
    expect(ruby.specs.centre.carats).toBeGreaterThan(diamond.specs.centre.carats);
  });
});

describe('band builder', () => {
  const finite = (b: { parts: { geometry: Geometry }[] }) => b.parts.every((p) => allFinite(p.geometry.positions) && allFinite(p.geometry.normals));

  it('builds every profile, shape, section count, join, edge and stone arrangement', () => {
    for (const profile of Object.keys(PROFILES)) for (const shape of Object.keys(BAND_SHAPES)) {
      const b = buildBand({ profile, shape });
      expect(b.parts.length).toBeGreaterThan(0);
      expect(finite(b)).toBe(true);
    }
    for (const sections of [1, 2, 3, 4, 5]) for (const join of Object.keys(JOINS)) {
      const b = buildBand({ sections, join, metal: 'yellow', metal2: 'white', metal3: 'rose', metal4: 'white', metal5: 'yellow' });
      expect(finite(b)).toBe(true);
      expect(b.specs.metals.length).toBe(Math.min(sections, 3));
    }
    for (const edge of Object.keys(EDGES)) for (const edgeSide of ['both', 'left', 'right']) expect(finite(buildBand({ edge, edgeSide }))).toBe(true);
    for (const arrangement of Object.keys(ARRANGEMENTS)) for (const setStyle of Object.keys(SET_STYLES)) {
      const b = buildBand({ arrangement, setStyle, width: 6 });
      expect(finite(b)).toBe(true);
      if (arrangement === 'none') expect(b.specs.stones.count).toBe(0);
      else expect(b.specs.stones.count).toBeGreaterThan(0);
    }
  }, 60_000);

  it('reads older shared designs: layouts and diamond settings', () => {
    expect(bandOptions({ layout: 'stripe', metal: 'yellow', metal2: 'white' })).toMatchObject({ sections: 3, metal: 'yellow', metal2: 'white', metal3: 'yellow' });
    expect(bandOptions({ layout: 'edges', metal: 'yellow', metal2: 'white' })).toMatchObject({ sections: 3, metal: 'white', metal2: 'yellow', metal3: 'white' });
    expect(bandOptions({ layout: 'inside', metal2: 'rose' })).toMatchObject({ sections: 1, lining: true, liningMetal: 'rose' });
    expect(bandOptions({ setting: 'channel-full' })).toMatchObject({ arrangement: 'along', setStyle: 'channel', span: 'full' });
    expect(buildBand({ setting: 'pave-half' }).specs.stones.count).toBeGreaterThan(5);
  });

  it('sets more stones the further round a row goes, and fewer the wider apart', () => {
    const count = (o: object) => buildBand({ arrangement: 'along', setStyle: 'pave', stoneSize: 1.2, ...o }).specs.stones.count;
    const spans = Object.keys(SPANS).map((span) => count({ span }));
    for (let i = 1; i < spans.length; i++) expect(spans[i]).toBeGreaterThan(spans[i - 1]);
    expect(count({ span: 'half', spacing: 'touching' })).toBeGreaterThan(count({ span: 'half', spacing: 'wide' }) * 2);
  });

  it('keeps scattered stones on the band and apart from each other', () => {
    for (const pattern of Object.keys(SCATTER_PATTERNS)) {
      const pts = scatterLayout(pattern, 9, 1.4, 5, 16);
      expect(pts.length).toBeGreaterThan(2);
      for (const a of pts) {
        expect(Math.abs(a.y) + a.r).toBeLessThanOrEqual(2.5);
        for (const b of pts) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
    }
    const beads = buildBand({ arrangement: 'scatter', scatterType: 'beads', scatterRepeat: 2 }).specs;
    expect(beads.beads).toBeGreaterThan(0);
  });

  it('lines the inside in another metal and hides a stone there', () => {
    const b = buildBand({ lining: true, liningMetal: 'white', metal: 'yellow', innerStone: 'ruby', engraving: 'Always' });
    expect(b.specs.metals.map((m: { metal: string }) => m.metal)).toEqual(['yellow', 'white']);
    const inner = b.parts.find((p: { inner: boolean }) => p.inner);
    expect(inner.metal).toBe('white');
    const ruby = b.stones.find((g: { gem: string }) => g.gem === 'ruby');
    expect(ruby.matrices.length).toBe(1);
    // Inside the band: closer to the finger than the outer surface.
    const m = ruby.matrices[0];
    expect(Math.hypot(m[12], m[13])).toBeLessThan(b.frame.inner + 0.5);
  });

  it('weighs like a real band and shares the weight between two metals', () => {
    // A 4 mm, 1.7 mm thick 14k band in a mid size weighs about 4–6 g.
    const single = buildBand({ sections: 1, width: 4, size: 54 });
    expect(single.specs.grams).toBeGreaterThan(3.5);
    expect(single.specs.grams).toBeLessThan(7);
    const split = buildBand({ sections: 2, metal: 'yellow', metal2: 'yellow', width: 4, size: 54 });
    expect(split.specs.grams).toBeCloseTo(single.specs.grams, 0);
    expect(buildBand({ width: 7 }).specs.grams).toBeGreaterThan(buildBand({ width: 4 }).specs.grams * 1.6);
    expect(buildBand({ metal: 'platinum' }).specs.grams).toBeGreaterThan(buildBand({ metal: 'yellow' }).specs.grams * 1.4);
  });

  it('matches thickness to width when asked', () => {
    expect(buildBand({ width: 6, autoThickness: true }).specs.thickness).toBe(autoThickness(6));
    expect(buildBand({ width: 6, autoThickness: false, thickness: 2.8 }).specs.thickness).toBe(2.8);
  });

  it('faces its outer surface away from the finger', () => {
    const b = buildBand({ sections: 1 });
    const outer = b.parts.find((p: { inner: boolean }) => !p.inner).geometry as Geometry;
    let best = 0, bestN = 0;
    for (let k = 0; k < outer.positions.length; k += 3) {
      const r = Math.hypot(outer.positions[k], outer.positions[k + 1]);
      if (r > best) { best = r; bestN = (outer.normals[k] * outer.positions[k] + outer.normals[k + 1] * outer.positions[k + 1]) / r; }
    }
    expect(bestN).toBeGreaterThan(0.5);
    expect(best).toBeGreaterThan(euToDiameter(52) / 2);
  });
});

describe('eternity bands', () => {
  type Built = { parts: { geometry: Geometry; inner?: boolean }[]; stones: { gem: string; matrices: number[][] }[]; specs: { grams: number; width: number; engravable: boolean; stones: { count: number; main: number; carats: number; byGem: { kind: string }[] } } };
  const finite = (b: Built) => b.parts.every((p) => allFinite(p.geometry.positions) && allFinite(p.geometry.normals)) && b.stones.every((g) => g.matrices.every((m) => m.every(Number.isFinite)));

  // One test per style, so no single test holds the test runner up for long.
  it.each(Object.keys(ETERNITY_STYLES))('builds the %s setting with every stone shape, all round and part way', (style) => {
    for (const shape of Object.keys(ETERNITY_SHAPES)) for (const coverage of ['full', 'half']) {
      const b = buildEternity({ style, shape, stoneSize: 2.5, coverage }) as Built;
      expect(finite(b), `${style} ${shape} ${coverage}`).toBe(true);
      expect(b.specs.stones.main, `${style} ${shape} ${coverage}`).toBeGreaterThan(3);
    }
  }, 60_000);

  it('offers stone sizes in 0.1 mm steps, like the wedding band’s width, and reads older names', () => {
    expect(STONE_SIZE).toEqual({ min: 1.3, max: 6, step: 0.1 });
    expect(eternityOptions({ stoneSize: 2.46 }).stoneSize).toBe(2.5);
    expect(eternityOptions({ stoneSize: 40 }).stoneSize).toBe(6);
    expect(eternityOptions({ style: 'nope', shape: 'nope', coverage: 'nope' })).toMatchObject({ style: 'shared-prong', shape: 'round', coverage: 'full' });
    expect(eternityOptions({ style: 'u-cut' }).style).toBe('scalloped');
  });

  it('weighs like the CAD files: prongs and bars on a band, and an airline', () => {
    // The CAD: 21 × 2.60 mm rounds, 1.33 ct, a prong pair and a bar at every gap, US 4½ (EU 48–49).
    const bars = buildEternity({ style: 'prong-bar', stoneSize: 2.6, size: 48, metal: 'yellow' }) as Built;
    expect(bars.specs.stones.count).toBeGreaterThanOrEqual(19);
    expect(bars.specs.stones.count).toBeLessThanOrEqual(22);
    expect(bars.specs.stones.carats).toBeGreaterThan(1.1);
    expect(bars.specs.stones.carats).toBeLessThan(1.6);
    expect(bars.specs.grams).toBeGreaterThan(1.8);
    expect(bars.specs.grams).toBeLessThan(3.6);
    // The airline CAD: five 5.3 mm rounds (2.74 ct), 14k yellow, US 7 (EU 54), part of the way round.
    const airline = buildEternity({ style: 'airline', stoneSize: 5.3, size: 54, coverage: 'third', metal: 'yellow' }) as Built;
    expect(airline.specs.stones.count).toBeGreaterThanOrEqual(4);
    expect(airline.specs.stones.count).toBeLessThanOrEqual(6);
    expect(airline.specs.stones.carats / airline.specs.stones.count).toBeCloseTo(2.74 / 5, 1);
  });

  it('sets the stones almost touching in a shared-prong band, as a 4.2 mm round band is made', () => {
    // About 1 ct a stone at 6.4 mm; 4.2 mm rounds are about 0.28 ct, about 12 of them round a size 6 (EU 52).
    const b = buildEternity({ style: 'shared-prong', stoneSize: 4.2, size: 52 }) as Built;
    expect(b.specs.stones.count).toBeGreaterThanOrEqual(12);
    expect(b.specs.stones.count).toBeLessThanOrEqual(14);
  });

  it('turns long stones across the finger (north–south) or along the band (east–west)', () => {
    const widthOf = (orientation: string) => (buildEternity({ style: 'shared-prong', shape: 'emerald', stoneSize: 3, orientation }) as Built).specs.width;
    expect(widthOf('north-south')).toBeGreaterThan(widthOf('east-west') + 0.8);
    const count = (orientation: string) => (buildEternity({ style: 'shared-prong', shape: 'emerald', stoneSize: 3, orientation }) as Built).specs.stones.count;
    expect(count('north-south')).toBeGreaterThan(count('east-west'));
  });

  it('sets fewer stones the less of the way round they go, and fewer the bigger they are', () => {
    const count = (o: object) => (buildEternity({ style: 'channel', ...o }) as Built).specs.stones.count;
    const counts = ['third', 'half', 'three-quarter', 'full'].map((coverage) => count({ coverage }));
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThan(counts[i - 1]);
    expect(count({ stoneSize: 2 })).toBeGreaterThan(count({ stoneSize: 4 }) * 1.6);
  });

  it('keeps stones evenly spaced round the whole band, the last gap included', () => {
    for (const shape of ['round', 'oval', 'pear', 'emerald']) {
      const b = buildEternity({ style: 'shared-prong', shape, stoneSize: 3, size: 52 }) as Built;
      const angles = b.stones.flatMap((g) => g.matrices).map((m) => Math.atan2(m[12], m[13])).sort((a, c) => a - c);
      const gaps = angles.map((a, i) => (i ? a - angles[i - 1] : a + 2 * Math.PI - angles[angles.length - 1]));
      expect(Math.max(...gaps) / Math.min(...gaps), shape).toBeLessThan(1.25);
    }
  });

  it('can be engraved only where there is a solid inside', () => {
    expect((buildEternity({ style: 'shared-prong' }) as Built).specs.engravable).toBe(false);
    expect((buildEternity({ style: 'shared-prong', coverage: 'three-quarter' }) as Built).specs.engravable).toBe(true);
    expect((buildEternity({ style: 'channel' }) as Built).specs.engravable).toBe(true);
    expect(buildEternity({ style: 'bezel', engraving: 'Always' }).specs.engraving).toBe('');
  });

  it('uses the setting metal for the prongs and weighs both metals', () => {
    const b = buildEternity({ style: 'prong-bar', metal: 'yellow', settingMetal: 'white' });
    expect(b.specs.metals.map((m: { metal: string }) => m.metal)).toEqual(['yellow', 'white']);
    const one = buildEternity({ style: 'prong-bar', metal: 'yellow', settingMetal: 'match' });
    expect(one.specs.metals.map((m: { metal: string }) => m.metal)).toEqual(['yellow']);
    expect(buildEternity({ metal: 'platinum' }).specs.grams).toBeGreaterThan(buildEternity({ metal: 'yellow' }).specs.grams * 1.4);
  });

  it('mixes colours and shapes, adds small stones between, and sets tiny stones in the sides', () => {
    const two = buildEternity({ pattern: 'two-colour', stoneColour: 'diamond', stoneColour2: 'ruby' });
    expect([...new Set(two.stones.map((g: { gem: string }) => g.gem))].sort()).toEqual(['diamond', 'ruby']);
    const shapes = buildEternity({ style: 'channel', pattern: 'two-shapes', shape2: 'baguette', orientation: 'east-west' });
    expect(shapes.stones.map((g: { cut: string }) => g.cut).sort()).toEqual(['baguette', 'round']);
    const dots = buildEternity({ pattern: 'dots', stoneSize: 3 });
    expect(dots.specs.stones.byGem.map((g: { kind: string }) => g.kind).sort()).toEqual(['main', 'small']);
    const pave = buildEternity({ style: 'pave-gallery', stoneSize: 5 }) as Built;
    expect(pave.specs.stones.count).toBeGreaterThan(pave.specs.stones.main * 3);
  });

  it('prices each kind of stone by its gem and size', () => {
    const small = priceEternity(buildEternity({ stoneSize: 2 }).specs);
    const big = priceEternity(buildEternity({ stoneSize: 4 }).specs);
    const perCarat = (p: { lines: { key: string; amount: number; label: string }[] }) => {
      const l = p.lines.find((x) => x.key.startsWith('stones'))!;
      return l.amount / Number(/([\d.]+) ct/.exec(l.label)![1]);
    };
    expect(perCarat(big)).toBeGreaterThan(perCarat(small) * 1.3);
    const ruby = priceEternity(buildEternity({ pattern: 'two-colour', stoneColour2: 'ruby' }).specs);
    expect(ruby.lines.filter((l: { key: string }) => l.key.startsWith('stones'))).toHaveLength(2);
    expect(ruby.total).toBe(ruby.lines.reduce((s: number, l: { amount: number }) => s + l.amount, 0));
  });
});

describe('poses for photos and the 360° video', () => {
  const asDesign = (r: ReturnType<typeof buildRing>) => ({
    groups: [{ parts: [{ geometry: r.metal.shank }, { geometry: r.metal.head }], stones: r.stones }],
    frame: r.frame,
  });

  it('lays a ring on its side, resting on both its band and its head', () => {
    for (const head of ['four-prong', 'halo', 'three-stone']) {
      const ring = buildRing({ head, shank: 'pave' });
      const design = asDesign(ring);
      const lying = posed(design, restingPose(design, ring.frame.radius + 0.3));
      const pts = samplePoints(lying) as number[][];
      const lowest = Math.min(...pts.map((p) => p[1]));
      expect(lowest, head).toBeCloseTo(0, 3);
      // The finger axis now stands almost upright (tipped only as far as the head needs).
      const m = lying.groups[0].matrix;
      expect(Math.abs(m[9]), head).toBeGreaterThan(0.7);
      // Head and band both touch the table: the lowest head point is as low as the band's.
      const upright = samplePoints(design) as number[][];
      const headLow = Math.min(...pts.filter((_, i) => upright[i][1] > ring.frame.radius + 0.3).map((p) => p[1]));
      expect(headLow, head).toBeLessThan(0.05);
    }
  });

  it('lays a heart point down: on its other side, the head towards +z', () => {
    const ring = buildRing({ head: 'four-prong', shank: 'classic', shape: 'heart', carat: 1.5 });
    const design = asDesign(ring);
    const lying = posed(design, restingPose(design, ring.frame.radius + 0.3, { pointDown: true }));
    const m = lying.groups[0].matrix;
    // The stone's +z (its point) now runs down the picture, and the head points along +z.
    expect(m[9]).toBeLessThan(-0.7);
    expect(m[6]).toBeGreaterThan(0.7);
    const pts = samplePoints(lying) as number[][];
    expect(Math.min(...pts.map((p) => p[1]))).toBeCloseTo(0, 3);
    const upright = samplePoints(design) as number[][];
    const headLow = Math.min(...pts.filter((_, i) => upright[i][1] > ring.frame.radius + 0.3).map((p) => p[1]));
    expect(headLow).toBeLessThan(0.05);
  });

  it('keeps the stone level for the shop photo (level), still on the table', () => {
    const ring = buildRing({ head: 'four-prong', shank: 'pave' });
    const design = asDesign(ring);
    const lying = posed(design, restingPose(design, ring.frame.radius + 0.3, { level: true }));
    const m = lying.groups[0].matrix;
    // The finger axis stands upright and the stone's axis (its y) lies level, towards −z.
    expect(Math.abs(m[9])).toBeCloseTo(1, 6);
    expect(m[5]).toBeCloseTo(0, 6);
    expect(m[6]).toBeLessThan(-0.99);
    const pts = samplePoints(lying) as number[][];
    expect(Math.min(...pts.map((p) => p[1]))).toBeCloseTo(0, 3);
  });
});

describe('CAD rings', () => {
  it('knows a stone block’s shape from its name', () => {
    expect(shapeOfName('Diamond_Oval')).toBe('oval');
    expect(shapeOfName('Diamond_Cushion')).toBe('cushion');
    expect(shapeOfName('Diamond_Heart')).toBe('heart');
    expect(shapeOfName('Radiant 7x5')).toBe('cushion');
    expect(shapeOfName('Block 12')).toBeNull();
    // MatrixGold's baguette blocks: tapered when one end is narrower.
    expect(shapeOfName('Custom_Baguette_v1.0_Length5.000000_BottomWidth2.000000_TopWidth3.000000', 2 / 3)).toBe('tapered-baguette');
    expect(shapeOfName('Custom_Baguette_v1.0_Length5.000000_BottomWidth2.000000_TopWidth2.000000', 1)).toBe('baguette');
    expect(shapeOfName('Trilliant 5mm')).toBe('trillion');
    expect(shapeOfName('Half Moon 4x2')).toBe('half-moon');
  });
});

describe('geometry', () => {
  it('measures a swept band’s volume as area × path of its centroid', () => {
    const m = new Mesh();
    // A 2 × 4 mm rectangle swept round a 9 mm radius: 8 mm² × 2π × 10 mm.
    const rect = [[0, -2], [2, -2], [2, 2], [0, 2]];
    band(m, { r: 9, segments: 512, profile: () => rect, sharp: [0, 1, 2, 3] });
    expect(m.volume).toBeCloseTo(8 * 2 * Math.PI * 10, -1);
  });
});

describe('weight', () => {
  /** A closed box from corner a to corner b, as one piece of m. */
  const box = (m: any, a: number[], b: number[]) => solid(m, () => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const v = (x: number, y: number, z: number) => m.vertex([x ? b[0] : a[0], y ? b[1] : a[1], z ? b[2] : a[2]], [0, 0, 1]);
    const c = [v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0), v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)];
    for (const [p, q, r, s] of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]]) {
      m.tri(c[p], c[q], c[r]); m.tri(c[p], c[r], c[s]);
    }
  });

  it('counts metal where two pieces overlap once, and the first piece keeps it', () => {
    const a = new Mesh(), b = new Mesh();
    box(a, [0, 0, 0], [2, 2, 2]);
    box(b, [1, 0, 0], [3, 2, 2]);   // 4 mm³ inside the first
    expect(a.volume + b.volume).toBeCloseTo(16, 6);
    const over = overlapCorrection([...shellsOf(a, 'a'), ...shellsOf(b, 'b')], null, { step: 0.01 });
    expect(over.a).toBeCloseTo(0, 6);
    expect(over.b).toBeGreaterThan(4 * 0.98);
    expect(over.b).toBeLessThan(4 * 1.02);
  });

  it('takes the metal out where a stone sits in it', () => {
    const m = new Mesh();
    box(m, [-2, -2, -2], [2, 2, 2]);
    const w = 1.5;   // a 1.5 mm round wholly inside the block
    const stone = stoneShell([{ cut: 'round', matrices: [[w, 0, 0, 0, 0, w, 0, 0, 0, 0, w, 0, 0, 0, 0, 1]] }]);
    const over = overlapCorrection(shellsOf(m, 'metal'), stone, { step: 0.01 });
    const seat = cut('round').volume * w ** 3;
    expect(over.metal).toBeGreaterThan(seat * 0.97);
    expect(over.metal).toBeLessThan(seat * 1.03);
  });

  it('weighs rings with overlapping parts less than the sum of their pieces', () => {
    // A cathedral's arches lie on the band; a braid's strands cross: each counted once now.
    for (const shank of ['cathedral', 'braided']) {
      const plain = buildRing({ shank: 'classic' }).specs.metal.shank.grams;
      const r = buildRing({ shank });
      expect(r.specs.metal.shank.grams, shank).toBeGreaterThan(plain * 0.6);
      expect(r.specs.metal.shank.grams, shank).toBeLessThan(plain * 1.4);
    }
  });
});

describe('maker pack', () => {
  /** Triangles of a binary STL, and the volume they enclose (mm³; positive when they face out). */
  const readStl = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    let volume = 0;
    for (let k = 0; k < count; k++) {
      const v = (i: number) => view.getFloat32(84 + k * 50 + 12 + i * 4, true);
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(v);
      volume += (ax! * (by! * cz! - bz! * cy!) - ay! * (bx! * cz! - bz! * cx!) + az! * (bx! * cy! - by! * cx!)) / 6;
    }
    return { count, volume, size: bytes.length };
  };

  it('writes binary STL: a header, a count, 50 bytes a triangle, facing out', () => {
    const stl = readStl(binaryStl([{ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) }], 'one'));
    expect(stl).toMatchObject({ count: 1, size: 84 + 50 });
    const view = new DataView(binaryStl([{ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) }]).buffer);
    expect([view.getFloat32(84, true), view.getFloat32(88, true), view.getFloat32(92, true)]).toEqual([0, 0, 1]);
  });

  it('the metal STL is the model that was weighed; the stones face out wherever they sit', () => {
    const built = buildRing({ head: 'halo', shank: 'pave', shape: 'oval', carat: 1.5, headMetal: 'yellow', shankMetal: 'yellow', karat: '14k' });
    const geometries = metalGeometries(built);
    const metal = readStl(binaryStl(geometries));
    expect(metal.count).toBe(geometries.reduce((n: number, g: Geometry) => n + g.index.length / 3, 0));
    // The parts as drawn, before shared metal and stone seats are taken out of the weight.
    const grams = (built.specs.metal.head.grams + built.specs.metal.shank.grams);
    expect(metal.volume).toBeGreaterThan(0);
    expect((metal.volume / 1000) * 13.1).toBeGreaterThan(grams);
    expect((metal.volume / 1000) * 13.1).toBeLessThan(grams * 1.15);

    const stones = readStl(binaryStl([stoneGeometry(built)]));
    let expected = 0;
    for (const g of built.stones) {
      for (const m of g.matrices) {
        const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
        expected += cut(g.cut).volume * Math.abs(det);
      }
    }
    expect(stones.volume).toBeCloseTo(expected, 0);
  });

  it('writes a measurement sheet for rings, bands and eternity bands', () => {
    const ring = buildRing({ head: 'four-prong', shank: 'classic', size: 7 });
    const sheet = makerSheet('ring', ring);
    expect(sheet.title).toBe(`${HEADS['four-prong'].label} ring, ${SHANKS.classic.label} band`);
    const rows = Object.fromEntries(sheet.sections.flatMap((s: { rows: [string, string][] }) => s.rows));
    expect(rows['Ring size']).toBe(`US 7 (inside ${usToDiameter(7).toFixed(2)} mm across)`);
    expect(rows.Prongs).toMatch(/^4, 0\.\d\d mm across$/);
    expect(sheet.sections.at(-1).rows.at(-1)).toEqual(['Total', `${ring.specs.metal.grams.toFixed(2)} g`]);

    const band = makerSheet('band', buildBand({ finish: 'satin' }));
    expect(band.sections[0].rows).toContainEqual(['Finish', 'Satin brush']);

    const eternity = buildEternity({});
    const e = makerSheet('eternity', eternity);
    const stones = e.sections.find((s: { title: string }) => s.title === 'Stones').rows;
    expect(stones.map((r: string[]) => r[0])).toEqual(['Stones', 'Total']);
    expect(e.sections.find((s: { title: string }) => s.title.startsWith('Metal')).rows.at(-1)[1]).toBe(`${eternity.specs.grams.toFixed(2)} g`);
  });
});

describe('pricing', () => {
  it('adds up its lines and follows the design', () => {
    const ring = buildRing({});
    const p = priceRing({ ...ring.specs, karat: '14k' });
    expect(p.total).toBe(p.lines.reduce((s: number, l: { amount: number }) => s + l.amount, 0));
    const bigger = priceRing({ ...buildRing({ carat: 2 }).specs, karat: '14k' });
    expect(bigger.total).toBeGreaterThan(p.total);
    expect(centreFromList('diamond', 2)).toBeGreaterThan(2 * centreFromList('diamond', 1));
    const band = priceBand(buildBand({ engraving: 'Always' }).specs);
    expect(band.lines.some((l: { key: string }) => l.key === 'engraving')).toBe(true);
  });
});

describe('3D sharpness', () => {
  /** Runs frames `ms` apart for `seconds`, starting at `t`; returns the time after. */
  const run = (r: { frame: (now: number, moving: boolean) => number | null }, t: number, ms: number, seconds: number, moving = true) => {
    for (const end = t + seconds * 1000; t < end; t += ms) r.frame(t, moving);
    return t;
  };

  it('lowers the resolution when frames come late, and raises it again on a 60 Hz screen', () => {
    const r = new Resolution(2);
    let t = run(r, 0, 30, 6);
    expect(r.ratio).toBe(1);
    t = run(r, t, 1000 / 60, 30);
    expect(r.ratio).toBe(2);
  });

  it('does not lower it for frames that rebuild the design', () => {
    const r = new Resolution(2);
    let t = 0;
    // A change every 200 ms (a slider being dragged), each frame after it slow.
    for (let i = 0; i < 60; i++) {
      r.pause(t);
      t = run(r, t, 45, 0.2);
    }
    expect(r.ratio).toBe(2);
  });

  it('keeps at least one image pixel per point on a sharp screen', () => {
    const sharp = new Resolution(2);
    run(sharp, 0, 50, 20);
    expect(sharp.ratio).toBe(1);
    const plain = new Resolution(1);
    run(plain, 0, 50, 20);
    expect(plain.ratio).toBe(0.75);
  });

  it('a step up that is too slow is tried again later and later', () => {
    const r = new Resolution(2);
    // Fast enough at 1.5 or below, too slow above it.
    let t = 0, changes = 0, last = r.ratio;
    for (const end = 120_000; t < end; t += r.ratio > 1.5 ? 25 : 1000 / 60) {
      r.frame(t, true);
      if (r.ratio !== last) { changes++; last = r.ratio; }
    }
    expect(r.ratio).toBeLessThanOrEqual(1.75);
    expect(changes).toBeLessThan(16);
  });

  it('does not time a still view', () => {
    const r = new Resolution(2);
    run(r, 0, 100, 10, false);
    expect(r.ratio).toBe(2);
  });
});

describe('diamond engine', () => {
  type Light = { lambda: number; weight: number[] };

  it("gives a diamond its own refractive index in yellow light and its fire across blue to red", () => {
    const { ior, dispersion } = GEMS.diamond;
    expect(indexAt(ior, dispersion, 0.5893)).toBeCloseTo(2.417, 4);
    // Diamond's dispersion: n(431 nm) − n(687 nm) = 0.044.
    expect(indexAt(ior, dispersion, 0.4308) - indexAt(ior, dispersion, 0.6867)).toBeCloseTo(0.044, 4);
    expect(indexAt(ior, dispersion, 0.4)).toBeGreaterThan(indexAt(ior, dispersion, 0.7));
  });

  it('colours each wavelength as the eye sees it: blue, green, red', () => {
    const [b, g, r] = [0.45, 0.53, 0.63].map((l) => wavelengthRGB(l));
    expect(b[2]).toBeGreaterThan(Math.max(b[0], b[1]));
    expect(g[1]).toBeGreaterThan(Math.max(g[0], g[2]));
    expect(r[0]).toBeGreaterThan(Math.max(r[1], r[2]));
  });

  it('balances every still step to white, so only real dispersion colours a stone', () => {
    for (let n = 1; n < 40; n++) {
      const step: Light[] = stepWavelengths(n);
      expect(step).toHaveLength(3);
      for (let k = 0; k < 3; k++) expect(step.reduce((sum, l) => sum + l.weight[k], 0)).toBeCloseTo(3, 6);
      // One wavelength from each third of the visible range.
      step.forEach((l, j) => {
        const third = (VISIBLE[1] - VISIBLE[0]) / 3;
        expect(l.lambda).toBeGreaterThanOrEqual(VISIBLE[0] + j * third);
        expect(l.lambda).toBeLessThanOrEqual(VISIBLE[0] + (j + 1) * third);
      });
    }
  });

  it('builds the same studio on every device: lights and cards from a fixed sequence', () => {
    const a = studioLights(), b = studioLights();
    expect(a).toEqual(b);
    expect(studioFlags()).toEqual(studioFlags());
    expect(a.length).toBe(DIAMOND_STUDIO.panels.count + DIAMOND_STUDIO.sparkles.count);
    for (const [dir, size, power, soft] of [...a, ...studioFlags()]) {
      expect(Math.hypot(...dir)).toBeCloseTo(1, 6);
      expect(size.every((s: number) => s > 0 && s < 1)).toBe(true);
      expect(power).toBeGreaterThan(0);
      expect(soft).toBeGreaterThanOrEqual(0);
      expect(soft).toBeLessThanOrEqual(1);
    }
    // Cards darken without ever making the studio black.
    expect(Math.max(...studioFlags().map((f: [number[], number[], number]) => f[2]))).toBeLessThan(1);
  });

  it('rings the camera (the studio’s +y) with dark cards at each ring’s angle', () => {
    const ring = { radius: 25, width: 5, power: 0.9 };
    const cards = studioFlags({ ...DIAMOND_STUDIO, cards: null, flags: [], rings: [ring] });
    expect(cards.length).toBeGreaterThanOrEqual(12);
    for (const [dir, size, power] of cards) {
      expect((Math.acos(dir[1]) * 180) / Math.PI).toBeCloseTo(25, 6);
      expect(power).toBe(0.9);
      // Across the ring: the ring's width.
      expect(size[1]).toBeCloseTo(Math.sin((2.5 * Math.PI) / 180), 6);
    }
    // End to end all the way round: each card reaches its neighbours.
    const step = (2 * Math.PI) / cards.length, chord = 2 * Math.sin((25 * Math.PI) / 180) * Math.tan(step / 2);
    expect(2 * cards[0][1][0]).toBeGreaterThan(chord);
  });
});

describe('metal engine', () => {
  type V = [number, number, number];
  const at = (azimuth: number, elevation: number) => studioAt(fromAngles(azimuth, elevation));

  it('lights the tent like a jeweller’s: a white table, brighter straight down, a dark line where it meets the wall', () => {
    expect(at(150, -80)).toBeGreaterThan(at(150, -20));
    expect(at(150, -20)).toBeGreaterThan(at(150, -1));
    // Just above the table's edge the low wall is darker than the table just below it.
    expect(at(150, 1)).toBeLessThan(at(150, -1));
    // The top is the brightest part of the tent's walls.
    expect(at(150, 88)).toBeGreaterThan(at(150, 30));
  });

  it('darkens the opening the camera looks in through, and nowhere goes black', () => {
    expect(at(0, 15)).toBeLessThan(0.5 * at(180, 15));
    for (let az = -180; az <= 180; az += 7.5) for (let el = -89; el <= 89; el += 4) {
      const c = at(az, el);
      expect(c).toBeGreaterThan(0.05);
      // The same either side of the camera.
      expect(at(-az, el)).toBeCloseTo(c, 9);
    }
  });

  it('adds its lights and lays its dark strips where they are set', () => {
    const [l] = METAL_STUDIO.lights;
    const az = (l.round[0] + l.round[1]) / 2, el = (l.el[0] + l.el[1]) / 2;
    expect(at(az, el) - studioAt(fromAngles(az, el), { ...METAL_STUDIO, lights: [] })).toBeGreaterThan(l.power * 0.5);
    const [s] = METAL_STUDIO.strips;
    const se = (s.el[0] + s.el[1]) / 2;
    expect(at(s.round, se)).toBeLessThan(studioAt(fromAngles(s.round, se), { ...METAL_STUDIO, strips: [] }) * (1 - s.power * 0.9));
  });

  it('writes the same tent into the shader, with every number in it', () => {
    const glsl = studioShader();
    expect(glsl).toContain('void main()');
    for (const v of [...METAL_STUDIO.table, ...METAL_STUDIO.wall, METAL_STUDIO.low, METAL_STUDIO.top]) expect(glsl).toContain(Number(v).toFixed(4));
    expect(glsl.match(/c \+= /g)).toHaveLength(METAL_STUDIO.lights.length);
    expect(glsl.match(/c \*= 1\.0 - /g)).toHaveLength(METAL_STUDIO.strips.length + 1);
    // round() is a GLSL function: the angle round the tent has another name.
    expect(glsl).not.toMatch(/float round\b/);
  });

  it('gives every metal a depth of colour, the golds deeper than the white metals', () => {
    for (const metal of Object.keys(METALS)) expect(RICHNESS[metal]).toBeGreaterThanOrEqual(0);
    expect(RICHNESS.yellow).toBeGreaterThan(RICHNESS.white);
    expect(RICHNESS.rose).toBeGreaterThan(RICHNESS.platinum);
    // The shader follows the reflection across the hole and keeps occlusion off the inner surface.
    expect(METAL_PARS).toContain('float probeMarch');
    expect(METAL_PARS).toContain('float probeInner');
    expect(METAL_TRACE).toContain('probeMarch(p, d)');
  });

  // Points on a round band (a torus: radius 9, tube 0.9) with a head on top, turned and moved.
  function ringPoints(turn: (p: V) => V): V[] {
    const pts: V[] = [];
    for (let i = 0; i < 180; i++) for (let j = 0; j < 12; j++) {
      const a = (i / 180) * 2 * Math.PI, b = (j / 12) * 2 * Math.PI, r = 9 + 0.9 * Math.cos(b);
      pts.push(turn([r * Math.cos(a), r * Math.sin(a), 0.9 * Math.sin(b)]));
    }
    for (let i = 0; i < 400; i++) {
      const a = i * 2.39996, z = 1 - (2 * (i + 0.5)) / 400, h = Math.sqrt(1 - z * z);
      pts.push(turn([2.5 * h * Math.cos(a), 12.5 + 2.5 * z, 2.5 * h * Math.sin(a)]));
    }
    return pts;
  }
  const c = Math.cos(0.7), s = Math.sin(0.7);
  const turn = ([x, y, z]: V): V => [c * x + s * z + 3, y - 2, -s * x + c * z + 5];

  it('finds the middle of a ring’s finger hole and its axis, wherever the ring is turned', () => {
    const ring = ringCentre(ringPoints(turn));
    expect(ring).not.toBeNull();
    const [cx, cy, cz] = ring.centre;
    // On the inside of the band, which the head on the outside does not pull.
    expect(Math.hypot(cx - 3, cy + 2, cz - 5)).toBeLessThan(0.02);
    // The finger runs along the band's axis (the turned z).
    expect(Math.abs(ring.axis[0] * s + ring.axis[2] * c)).toBeGreaterThan(0.99);
    expect(ring.inner).toBeCloseTo(8.1, 1);
    expect(ring.outer).toBeGreaterThan(9.5);
    expect(ring.outer).toBeLessThan(10);
  });

  it('finds no ring where metal fills the middle', () => {
    const disc: V[] = [];
    for (let i = 0; i < 2000; i++) {
      const r = 10 * Math.sqrt((i + 0.5) / 2000), a = i * 2.39996;
      disc.push([r * Math.cos(a), r * Math.sin(a), (i % 2) * 0.5]);
    }
    expect(ringCentre(disc)).toBeNull();
    expect(ringCentre([[0, 0, 0]])).toBeNull();
  });
});
