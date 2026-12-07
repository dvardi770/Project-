/**
 * A small eternity band made for tests (never a customer's file), as a .3dm: used by the ring lab's
 * eternity tests and the worker's eternity-styles job test. Call loadRhino() first.
 */
import rhino3dm from 'rhino3dm';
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
export type Shape = { P: number[]; I: number[] };
let r: Rhino;

export async function loadRhino(): Promise<void> {
  r ??= await (rhino3dm as unknown as () => Promise<Rhino>)();
}

const TAU = Math.PI * 2;
export const RAIL = 9.0, TUBE = 0.7; // inside diameter 16.6 mm
const RC = 10.4; // the stones' girdles
// The stone has the builder's round cut's heights, so at its own size nothing is stretched.
export const STONE = 3.8, CROWN = cut('round').top * STONE, TABLE = 1.05, PAVILION = -cut('round').bottom * STONE;

/** A point given round, along and out from the band at angle a. */
const place = (a: number, t: number, f: number, rad: number) =>
  [t * Math.cos(a) + rad * Math.sin(a), -t * Math.sin(a) + rad * Math.cos(a), -f];

export function rail(): Shape {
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

/** A .3dm file: metal on "Metal 01", stones on "Gem", as MatrixGold saves them. Call loadRhino() first. */
export function file3dm(metal: Shape[], gems: Shape[]): Uint8Array {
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

/** The band: n stones (sizes(i) wide) with their pavilions pavilion deep (negative: upside down). */
export function eternityBand({ n = 16, sizes = (_i: number) => STONE, pavilion = PAVILION } = {}): Uint8Array {
  const step = TAU / n, metal = [rail()], gems: Shape[] = [];
  for (let i = 0; i < n; i++) {
    gems.push(stone(i * step, sizes(i), pavilion));
    metal.push(prong((i + 0.5) * step, 1.25), prong((i + 0.5) * step, -1.25));
  }
  return file3dm(metal, gems);
}
