/**
 * Small .3dm files made with rhino3dm for tests: bands (a torus around the finger), rings (a band,
 * a head and a centre stone), an eternity band, a pendant (a disc with no finger hole); the same
 * shapes as STL files, and .zip archives. Metal is on
 * "Metal 01" and stones on "Gem", as MatrixGold saves them. Call loadRhino() first.
 */
import { deflateRawSync } from 'node:zlib';
import rhino3dm from 'rhino3dm';
import { crc32 } from '../src/lib/zip';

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
      I.push(a, c, b, a, d, c); // faces wound outwards, as exporters write them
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


/** A binary STL of these shapes (the units are whatever the numbers are, times `scale`). */
export function stl(shapes: Shape[], scale = 1): Uint8Array {
  const triangles = shapes.reduce((n, s) => n + s.I.length / 3, 0);
  const out = new Uint8Array(84 + triangles * 50);
  const view = new DataView(out.buffer);
  view.setUint32(80, triangles, true);
  let at = 84;
  for (const s of shapes) {
    for (let t = 0; t < s.I.length; t += 3) {
      at += 12; // normal left at zero, as many exporters do
      for (const i of [s.I[t]!, s.I[t + 1]!, s.I[t + 2]!]) {
        for (let k = 0; k < 3; k++) view.setFloat32(at + k * 4, s.P[i * 3 + k]! * scale, true);
        at += 12;
      }
      at += 2;
    }
  }
  return out;
}

/** The same shapes as a text STL. */
export function stlText(shapes: Shape[]): Uint8Array {
  const lines = ['solid test'];
  for (const s of shapes) {
    for (let t = 0; t < s.I.length; t += 3) {
      lines.push('facet normal 0 0 0', 'outer loop');
      for (const i of [s.I[t]!, s.I[t + 1]!, s.I[t + 2]!]) lines.push(`vertex ${s.P[i * 3]} ${s.P[i * 3 + 1]} ${s.P[i * 3 + 2]}`);
      lines.push('endloop', 'endfacet');
    }
  }
  lines.push('endsolid test');
  return new TextEncoder().encode(lines.join('\n'));
}

/** A .zip archive of these files; `deflate` compresses them (otherwise they are stored). */
export function zipOf(files: { path: string; bytes: Uint8Array }[], deflate = true): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.path);
    const data = deflate ? new Uint8Array(deflateRawSync(f.bytes)) : f.bytes;
    const crc = crc32(f.bytes);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, f.bytes.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, f.bytes.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    entry.set(name, 46);
    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/** A box (a signet's face, say): centre (x, y, z), sizes (w along x, d along y, h along z). */
export function box(x: number, y: number, z: number, w: number, d: number, h: number): Shape {
  const P: number[] = [];
  for (const dz of [-h / 2, h / 2]) for (const dy of [-d / 2, d / 2]) for (const dx of [-w / 2, w / 2]) P.push(x + dx, y + dy, z + dz);
  // Corners: 0..3 bottom (x fastest, then y), 4..7 top; faces wound outwards.
  const I = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
  return { P, I };
}

/** The shapes turned by `angle` radians about the axis (1, 1, 0), as a file saved tilted would be. */
export function tilted(shapes: Shape[], angle: number): Shape[] {
  const [ax, ay, az] = [Math.SQRT1_2, Math.SQRT1_2, 0];
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  const m = [
    [t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay],
    [t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax],
    [t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c],
  ];
  return shapes.map(({ P, I }) => {
    const out: number[] = [];
    for (let i = 0; i < P.length; i += 3) for (const row of m) out.push(row[0]! * P[i]! + row[1]! * P[i + 1]! + row[2]! * P[i + 2]!);
    return { P: out, I };
  });
}
