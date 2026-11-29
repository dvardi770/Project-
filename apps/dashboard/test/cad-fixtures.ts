/**
 * Small .3dm files made with rhino3dm for tests: bands (a torus around the finger), rings (a band,
 * a head and a centre stone), an eternity band, a pendant (a disc with no finger hole). Metal is on
 * "Metal 01" and stones on "Gem", as MatrixGold saves them. Call loadRhino() first.
 */
import rhino3dm from 'rhino3dm';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rhino = any;
let r: Rhino;

export async function loadRhino(): Promise<void> {
  r ??= await (rhino3dm as unknown as () => Promise<Rhino>)();
}

/** A torus around the Y axis (the finger runs along Y): outer radius R, tube radius t. */
export function torus(R: number, t: number, segments = 64, sides = 16) {
  const P: number[] = [];
  const I: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (let j = 0; j < sides; j++) {
      const b = (j / sides) * Math.PI * 2;
      const rr = R + t * Math.cos(b);
      P.push(rr * Math.cos(a), t * Math.sin(b), rr * Math.sin(a));
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = ((i + 1) % segments) * sides + j;
      const c = ((i + 1) % segments) * sides + ((j + 1) % sides), d = i * sides + ((j + 1) % sides);
      I.push(a, b, c, a, c, d);
    }
  }
  return { P, I };
}

/** An octahedron "stone" of width w centred at (x, y, z). */
export function stone(w: number, x: number, y: number, z: number) {
  const h = w / 2;
  const P = [x + h, y, z, x - h, y, z, x, y + h, z, x, y - h, z, x, y, z + h * 0.8, x, y, z - h * 0.8];
  const I = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];
  return { P, I };
}

/** A flat disc (a pendant): no finger hole. */
export function disc(radius: number, thickness: number, segments = 48) {
  const P: number[] = [0, -thickness / 2, 0, 0, thickness / 2, 0];
  const I: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    P.push(radius * Math.cos(a), -thickness / 2, radius * Math.sin(a), radius * Math.cos(a), thickness / 2, radius * Math.sin(a));
  }
  for (let i = 0; i < segments; i++) {
    const a = 2 + i * 2, b = 2 + ((i + 1) % segments) * 2;
    I.push(0, b, a, 1, a + 1, b + 1, a, b, b + 1, a, b + 1, a + 1);
  }
  return { P, I };
}

export type Shape = { P: number[]; I: number[] };

/** A .3dm file: metal on "Metal 01", stones on "Gem" (as MatrixGold saves them). */
export function file3dm(metal: Shape[], gems: Shape[] = [], note = '', metalLayerName = 'Metal 01'): Uint8Array {
  const doc = new r.File3dm();
  doc.settings().modelUnitSystem = r.UnitSystem.Millimeters;
  const metalLayer = new r.Layer();
  metalLayer.name = metalLayerName;
  const gemLayer = new r.Layer();
  gemLayer.name = 'Gem';
  const mi = doc.layers().add(metalLayer);
  const gi = doc.layers().add(gemLayer);
  const add = (s: Shape, layerIndex: number) => {
    const mesh = r.Mesh.createFromThreejsJSON({
      data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: s.P } }, index: { type: 'Uint32Array', array: s.I } },
    });
    const attrs = new r.ObjectAttributes();
    attrs.layerIndex = layerIndex;
    if (note) attrs.name = note;
    doc.objects().addMesh(mesh, attrs);
  };
  for (const m of metal) add(m, mi);
  for (const g of gems) add(g, gi);
  return doc.toByteArray();
}

export const band = (note = '') => file3dm([torus(9.5, 1)], [], note);
export const ring = (centre = 6.5, note = '') =>
  file3dm([torus(9.5, 1), torus(2.2, 0.5)], [stone(centre, 0, 0, 13)], note);
export const eternity = () =>
  file3dm([torus(9.5, 1)], Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2;
    return stone(2.2, 10.4 * Math.cos(a), 0, 10.4 * Math.sin(a));
  }));

