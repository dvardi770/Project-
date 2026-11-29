/**
 * Reads a ring CAD file (Rhino / MatrixGold .3dm, or STL) and works out what it is, without
 * drawing it: how big it is, how much metal it holds, how many stones it has and how large the
 * biggest is. Those facts decide whether the file is a ring or a band (or neither), and whether it
 * is the same design as a file already in the library (re-saved, renamed, copied to another
 * folder, or the same design in the other format).
 *
 * Only what the file itself says is used. MatrixGold keeps metal on "Metal" layers and stones on
 * "Gem" layers; files without such layers count every visible solid as metal and every placed
 * block as a stone. Volumes come from the render meshes Rhino saves in the file; a file saved
 * without them still gets sizes and stones, but no volume and no hole check.
 *
 * An STL file is one mesh with no layers and no units: it is taken to be in millimetres (inches or
 * centimetres when millimetres would make it far too small for a ring), and since it says nothing
 * about stones, a ring is told from a band by its head alone.
 */
import rhino3dm from 'rhino3dm';

export type CadKind = 'RING' | 'BAND' | 'OTHER';

export interface CadFacts {
  /** What the facts were read from; files read before STL support have none and are .3dm. */
  format?: '3dm' | 'stl';
  /** Overall size of the metal in millimetres, smallest first. */
  sizeMm: [number, number, number];
  metalPieces: number;
  /** Pure geometry: from the saved render meshes, null when the file has none. */
  metalVolumeMm3: number | null;
  metalAreaMm2: number | null;
  stones: number;
  /** Largest width of each stone, biggest first (at most 12). */
  stoneSizesMm: number[];
  /** True when the middle of the piece is open (a finger hole), null when it cannot be told. */
  open: boolean | null;
  /**
   * How the metal's surface spreads round its centre along its three principal axes (radii of
   * gyration, mm, smallest first): the same however the file is turned, so it matches a tilted STL
   * to its upright .3dm. Null without meshes, and for files read before this was measured.
   */
  gyrationMm?: [number, number, number] | null;
  /** Widest over narrowest width along the finger, going round the ring (about 1 for a band). */
  widthRatio?: number | null;
  /** The centre stone's seat (.3dm only): its cut, from the block's name, and its outline. */
  centre?: { shape: DiamondCut | null; lengthMm: number; widthMm: number } | null;
  /** Estimated carats of the other stones together (.3dm only). */
  accentCarats?: number | null;
  /** Where the metal was found: on MatrixGold's "Metal" layers, or elsewhere. */
  layout?: 'matrixgold' | 'other';
  units: string;
}

/** The cuts a centre stone is named after in CAD files. */
export type DiamondCut = 'round' | 'oval' | 'cushion' | 'emerald' | 'princess' | 'pear' | 'marquise' | 'radiant' | 'asscher' | 'heart';
const CUTS: DiamondCut[] = ['round', 'oval', 'cushion', 'emerald', 'princess', 'pear', 'marquise', 'radiant', 'asscher', 'heart'];
/** The cut named in a block or file name ("Diamond_Oval", "OVAL HALO RING"), or null. */
export function cutOfName(name: string): DiamondCut | null {
  const n = name.toLowerCase();
  return CUTS.find((c) => n.includes(c)) ?? (/\bmq\b/.test(n) ? 'marquise' : /\bbr\b|\brd\b/.test(n) ? 'round' : null);
}

/** Carats of a stone of this cut and outline (length ≥ width, mm), by the usual rules of thumb. */
export function caratsOf(cut: DiamondCut, lengthMm: number, widthMm: number): number {
  const k: Record<DiamondCut, number> = {
    round: 0.0037, oval: 0.0037, pear: 0.0032, marquise: 0.0029, princess: 0.0055, cushion: 0.005,
    emerald: 0.006, radiant: 0.0055, asscher: 0.0055, heart: 0.004,
  };
  return k[cut] * lengthMm * widthMm * widthMm;
}

export interface CadReading {
  facts: CadFacts;
  kind: CadKind;
  /** In plain words, why it was taken for that kind. */
  reason: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rhino = any;
let loaded: Promise<Rhino> | undefined;
const rhino = () => (loaded ??= (rhino3dm as unknown as () => Promise<Rhino>)());

const MM_PER_UNIT: Record<string, number> = {
  Millimeters: 1, Centimeters: 10, Meters: 1000, Inches: 25.4, Feet: 304.8, Microns: 0.001, None: 1,
};

const round = (n: number, step = 0.01) => Number((Math.round(n / step) * step).toFixed(2));

interface Mesh { P: Float32Array | number[]; I: ArrayLike<number> }

/** The render meshes saved in the file for one object. */
function meshesOf(r: Rhino, g: Rhino): Mesh[] {
  const found: Rhino[] = [];
  const type = g.constructor.name;
  if (type === 'Brep') {
    const faces = g.faces();
    for (let j = 0; j < faces.count; j++) {
      const m = faces.get(j).getMesh(r.MeshType.Any);
      if (m) found.push(m);
    }
  } else if (type === 'Extrusion') {
    const m = g.getMesh(r.MeshType.Any);
    if (m) found.push(m);
  } else if (type === 'Mesh') found.push(g);
  return found.map((m) => {
    const a = m.toThreejsJSON().data;
    const P = a.attributes.position.array as number[];
    return { P, I: a.index ? (a.index.array as number[]) : [...Array(P.length / 3).keys()] };
  });
}

/**
 * Signed volume (by the divergence theorem) and surface area of a triangle mesh. A solid saved as
 * several meshes (one per Brep face) has its volume only once the signed parts are added up.
 */
function measure(m: Mesh): { signed: number; area: number } {
  let volume = 0;
  let area = 0;
  const { P, I } = m;
  for (let t = 0; t + 2 < I.length; t += 3) {
    const a = I[t]! * 3, b = I[t + 1]! * 3, c = I[t + 2]! * 3;
    const ax = P[a]!, ay = P[a + 1]!, az = P[a + 2]!;
    const bx = P[b]!, by = P[b + 1]!, bz = P[b + 2]!;
    const cx = P[c]!, cy = P[c + 1]!, cz = P[c + 2]!;
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return { signed: volume, area };
}

interface Box { min: number[]; max: number[] }
const sizeOf = (b: Box) => b.max.map((v, k) => v - b.min[k]!);

type Measured = Pick<CadFacts, 'sizeMm' | 'metalPieces' | 'metalVolumeMm3' | 'metalAreaMm2' | 'open' | 'gyrationMm' | 'widthRatio'>;

/** Eigenvalues and eigenvectors of a symmetric 3×3 matrix (Jacobi rotations), smallest first. */
function eigen(m: number[][]): { values: number[]; vectors: number[][] } {
  const a = m.map((r) => [...r]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p]![q]! ** 2;
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p]![q]!) < 1e-15) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const sn = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k]![p]!, akq = a[k]![q]!;
          a[k]![p] = c * akp - sn * akq;
          a[k]![q] = sn * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p]![k]!, aqk = a[q]![k]!;
          a[p]![k] = c * apk - sn * aqk;
          a[q]![k] = sn * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k]![p]!, vkq = v[k]![q]!;
          v[k]![p] = c * vkp - sn * vkq;
          v[k]![q] = sn * vkp + c * vkq;
        }
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i]![i]! - a[j]![j]!);
  return { values: order.map((i) => a[i]![i]!), vectors: order.map((i) => [v[0]![i]!, v[1]![i]!, v[2]![i]!]) };
}

/**
 * Size, metal and finger hole of a set of metal pieces (`box` in mm, meshes in file units ×
 * `scale`). With meshes, everything is measured in the piece's own axes (its principal axes), so a
 * ring saved tilted (as STL files for 3D printing often are) reads the same as one saved upright.
 */
function measurePieces(metal: { box: Box; meshes: Mesh[] }[], scale: number): Measured {
  let volume = 0;
  let area = 0;
  let meshed = true;
  for (const m of metal) {
    if (!m.meshes.length) { meshed = false; continue; }
    let signed = 0;
    for (const mesh of m.meshes) {
      const s = measure(mesh);
      signed += s.signed;
      area += s.area * scale ** 2;
    }
    volume += Math.abs(signed) * scale ** 3;
  }

  if (!meshed) {
    // Sizes from the boxes Rhino keeps for every object; nothing else can be told.
    const all: Box = {
      min: [0, 1, 2].map((k) => Math.min(...metal.map((m) => m.box.min[k]!))),
      max: [0, 1, 2].map((k) => Math.max(...metal.map((m) => m.box.max[k]!))),
    };
    const sizeMm = sizeOf(all).sort((a, b) => a - b).map((v) => round(v)) as [number, number, number];
    return { sizeMm, metalPieces: metal.length, metalVolumeMm3: null, metalAreaMm2: null, open: null, gyrationMm: null, widthRatio: null };
  }

  // Every triangle, in millimetres.
  let count = 0;
  for (const m of metal) for (const mesh of m.meshes) count += Math.floor(mesh.I.length / 3);
  const T = new Float64Array(count * 9);
  let n = 0;
  for (const m of metal) {
    for (const { P, I } of m.meshes) {
      for (let t = 0; t + 2 < I.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const i = I[t + k]! * 3;
          T[n * 9 + k * 3] = P[i]! * scale;
          T[n * 9 + k * 3 + 1] = P[i + 1]! * scale;
          T[n * 9 + k * 3 + 2] = P[i + 2]! * scale;
        }
        n++;
      }
    }
  }

  // Area-weighted spread of the surface: its centre and principal axes.
  const centre = [0, 0, 0];
  const second = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let weight = 0;
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ux = T[o + 3]! - T[o]!, uy = T[o + 4]! - T[o + 1]!, uz = T[o + 5]! - T[o + 2]!;
    const vx = T[o + 6]! - T[o]!, vy = T[o + 7]! - T[o + 1]!, vz = T[o + 8]! - T[o + 2]!;
    const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    if (!(w > 0)) continue;
    const c = [0, 1, 2].map((k) => (T[o + k]! + T[o + 3 + k]! + T[o + 6 + k]!) / 3);
    weight += w;
    for (let i = 0; i < 3; i++) {
      centre[i]! += w * c[i]!;
      for (let j = 0; j < 3; j++) second[i]![j]! += w * c[i]! * c[j]!;
    }
  }
  for (let i = 0; i < 3; i++) centre[i] = centre[i]! / weight;
  const cov = second.map((row, i) => row.map((v, j) => v / weight - centre[i]! * centre[j]!));
  const { values, vectors } = eigen(cov);
  // The finger runs along the axis the metal spreads least along.
  const [f, u, v] = vectors as [number[], number[], number[]];
  const dot = (o: number, a: number[]) => (T[o]! - centre[0]!) * a[0]! + (T[o + 1]! - centre[1]!) * a[1]! + (T[o + 2]! - centre[2]!) * a[2]!;

  // Extents in those axes, and every triangle seen along the finger.
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const flat = new Float64Array(n * 6);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3;
      const p = [dot(o, f), dot(o, u), dot(o, v)];
      for (let d = 0; d < 3; d++) {
        if (p[d]! < lo[d]!) lo[d] = p[d]!;
        if (p[d]! > hi[d]!) hi[d] = p[d]!;
      }
      flat[t * 6 + k * 2] = p[1]!;
      flat[t * 6 + k * 2 + 1] = p[2]!;
    }
  }
  const sizeMm = [0, 1, 2].map((d) => hi[d]! - lo[d]!).sort((a, b) => a - b).map((x) => round(x)) as [number, number, number];

  // The finger hole: looking along the finger, the middle of the piece is empty. A ring's head
  // sits above the hole, so the hole is off-centre: test a few points across the middle.
  const cu = (lo[1]! + hi[1]!) / 2;
  const cv = (lo[2]! + hi[2]!) / 2;
  const steps = [0.35, 0.42, 0.5, 0.58, 0.65];
  const probes = [
    ...steps.map((s) => [cu, lo[2]! + s * (hi[2]! - lo[2]!)] as const),
    ...steps.map((s) => [lo[1]! + s * (hi[1]! - lo[1]!), cv] as const),
  ];
  const open = probes.some(([pu, pv]) => !covers(flat, n, pu, pv));

  // How much wider the piece is (along the finger) in its widest part than its narrowest, going
  // round the ring: about 1 for a band, several times for a signet's face or a ring's head.
  const SECTORS = 24;
  const wMin = new Array<number>(SECTORS).fill(Infinity);
  const wMax = new Array<number>(SECTORS).fill(-Infinity);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3;
      const angle = Math.atan2(flat[t * 6 + k * 2 + 1]! - cv, flat[t * 6 + k * 2]! - cu);
      const sector = Math.min(SECTORS - 1, Math.floor(((angle + Math.PI) / (2 * Math.PI)) * SECTORS));
      const along = dot(o, f);
      if (along < wMin[sector]!) wMin[sector] = along;
      if (along > wMax[sector]!) wMax[sector] = along;
    }
  }
  const widths = wMax.map((x, i) => x - wMin[i]!).filter((w) => Number.isFinite(w) && w > 0);
  const widthRatio = widths.length >= SECTORS / 2 ? round(Math.max(...widths) / Math.min(...widths)) : null;

  return {
    sizeMm,
    metalPieces: metal.length,
    metalVolumeMm3: round(volume, 0.1),
    metalAreaMm2: round(area, 0.1),
    open,
    gyrationMm: values.map((x) => round(Math.sqrt(Math.max(x, 0)))) as [number, number, number],
    widthRatio,
  };
}

/** The triangles of an STL file (binary or text), as one mesh in the file's own units. */
export function parseStl(bytes: Uint8Array): Mesh & { box: Box } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangles = bytes.length >= 84 ? view.getUint32(80, true) : 0;
  let P: Float32Array;
  if (bytes.length >= 84 && 84 + triangles * 50 === bytes.length) {
    P = new Float32Array(triangles * 9);
    for (let t = 0; t < triangles; t++) {
      const at = 84 + t * 50 + 12; // after the normal
      for (let k = 0; k < 9; k++) P[t * 9 + k] = view.getFloat32(at + k * 4, true);
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*solid/i.test(text) || !/facet/i.test(text)) throw new Error('This is not an STL file that can be read.');
    const numbers: number[] = [];
    const vertex = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
    for (let m = vertex.exec(text); m; m = vertex.exec(text)) numbers.push(Number(m[1]), Number(m[2]), Number(m[3]));
    if (numbers.length % 9) throw new Error('This STL file is damaged.');
    P = Float32Array.from(numbers);
  }
  if (!P.length) throw new Error('This STL file has no triangles.');
  if (!P.every(Number.isFinite)) throw new Error('This STL file is damaged.');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (P[i + k]! < min[k]!) min[k] = P[i + k]!;
      if (P[i + k]! > max[k]!) max[k] = P[i + k]!;
    }
  }
  const I = new Uint32Array(P.length / 3);
  for (let i = 0; i < I.length; i++) I[i] = i;
  return { P, I, box: { min, max } };
}

/** Reads an STL file. Throws when the bytes are not a readable STL file. */
export function readStl(bytes: Uint8Array): CadReading {
  const mesh = parseStl(bytes);
  const read = (scale: number, units: string): CadReading => {
    const box = { min: mesh.box.min.map((v) => v * scale), max: mesh.box.max.map((v) => v * scale) };
    const facts: CadFacts = { format: 'stl', ...measurePieces([{ box, meshes: [mesh] }], scale), stones: 0, stoneSizesMm: [], units };
    return { facts, ...classify(facts) };
  };
  const mm = read(1, 'Millimeters');
  // STL has no units. A "ring" a few units across was most likely saved in inches or centimetres.
  if (mm.kind === 'OTHER' && mm.facts.sizeMm[2] < 5) {
    for (const [scale, units] of [[25.4, 'Inches'], [10, 'Centimeters']] as const) {
      const other = read(scale, units);
      if (other.kind !== 'OTHER') return other;
    }
  }
  return mm;
}

/** Reads a design file of either kind, by its name. */
export async function readDesignFile(bytes: Uint8Array, fileName: string): Promise<CadReading> {
  return /\.stl$/i.test(fileName) ? readStl(bytes) : readCad(bytes);
}

/** Reads a .3dm file. Throws when the bytes are not a readable Rhino file. */
export async function readCad(bytes: Uint8Array): Promise<CadReading> {
  const r = await rhino();
  const doc = r.File3dm.fromByteArray(bytes);
  if (!doc) throw new Error('This is not a Rhino file that can be read.');
  try {
    const unitName = String(doc.settings().modelUnitSystem?.constructor?.name ?? '').replace(/^UnitSystem_/, '') || 'Millimeters';
    const scale = MM_PER_UNIT[unitName] ?? 1;

    const layers: { name: string; visible: boolean }[] = [];
    for (let i = 0; i < doc.layers().count; i++) {
      const l = doc.layers().get(i);
      layers.push({ name: String(l.name ?? ''), visible: l.visible !== false });
    }
    const named = layers.some((l) => /^(Metal|Gem)/i.test(l.name));

    // Solids only: dimensions, curves and text are drawing helpers, and flat surfaces are not metal.
    type Piece = { box: Box; onMetalLayer: boolean; geometry: Rhino; meshes?: Mesh[] };
    const solids: Piece[] = [];
    const stones: { box: Box; name: string }[] = [];
    // Block names say what each placed stone is ("Diamond_Oval").
    const blockNames = new Map<string, string>();
    const defs = doc.instanceDefinitions();
    for (let i = 0; i < defs.count; i++) {
      const d = defs.get(i);
      blockNames.set(String(d.id), String(d.name ?? ''));
    }
    const objects = doc.objects();
    for (let i = 0; i < objects.count; i++) {
      const o = objects.get(i);
      const a = o.attributes();
      const g = o.geometry();
      const layer = layers[a.layerIndex] ?? { name: '', visible: true };
      if (!layer.visible || a.visible === false) continue;
      if (a.mode && a.mode.value === 3) continue; // inside a block definition
      const type = g.constructor.name;
      const block = type === 'InstanceReference';
      const gemLayer = /^Gem/i.test(layer.name);
      if (!block && !['Brep', 'Extrusion', 'Mesh', 'SubD'].includes(type)) continue;
      const bb = g.getBoundingBox();
      const box = { min: bb.min.map((v: number) => v * scale), max: bb.max.map((v: number) => v * scale) };
      if (!box.min.every(Number.isFinite) || !box.max.every(Number.isFinite)) continue;
      if (gemLayer || (block && !named)) stones.push({ box, name: block ? blockNames.get(String(g.parentIdefId)) ?? '' : String(a.name ?? '') });
      else if (!block && Math.min(...sizeOf(box)) >= 0.05) solids.push({ box, onMetalLayer: /^Metal/i.test(layer.name), geometry: g });
    }

    const measureMetal = (metal: Piece[]) => {
      for (const m of metal) m.meshes ??= meshesOf(r, m.geometry);
      return measurePieces(metal as { box: Box; meshes: Mesh[] }[], scale);
    };

    // Each stone's outline: its two largest sizes (the third is its depth). Largest first.
    const outlines = stones
      .map((st) => { const d = sizeOf(st.box).sort((x, y) => y - x); return { length: d[0]!, width: d[1]!, name: st.name }; })
      .sort((a, b) => b.length - a.length);
    const stoneSizesMm = outlines.map((o) => round(o.length)).slice(0, 12);
    const centreSeat = hasCentreStone(stoneSizesMm, stones.length) ? outlines[0]! : null;
    const centre = centreSeat && {
      shape: cutOfName(centreSeat.name) ?? null,
      lengthMm: round(centreSeat.length),
      widthMm: round(centreSeat.width),
    };
    // The other stones, as if round (melee mostly is): 0.0037 × length × width².
    const accentCarats = round(outlines.slice(centreSeat ? 1 : 0).reduce((n, o) => n + 0.0037 * o.length * o.width * o.width, 0), 0.001);

    const factsOf = (metal: Piece[], layout: 'matrixgold' | 'other'): CadFacts => ({
      format: '3dm', ...measureMetal(metal), stones: stones.length, stoneSizesMm, units: unitName, centre, accentCarats, layout,
    });

    // MatrixGold files keep the metal on "Metal" layers. Some designers leave it elsewhere (the
    // "Default" layer, say) and use the Metal layer for helpers: when the Metal layers do not make a
    // ring, every solid outside the Gem layers is tried.
    const onMetal = named ? solids.filter((m) => m.onMetalLayer) : solids;
    let facts = onMetal.length ? factsOf(onMetal, named ? 'matrixgold' : 'other') : null;
    if ((!facts || classify(facts).kind === 'OTHER') && onMetal.length < solids.length) {
      const wider = factsOf(solids, 'other');
      if (!facts || classify(wider).kind !== 'OTHER') facts = wider;
    }
    if (!facts) throw new Error('No metal was found in this file.');
    return { facts, ...classify(facts) };
  } finally {
    doc.delete?.();
  }
}

/** Whether any of the `n` flattened triangles (x1 y1 x2 y2 x3 y3 each) covers the point (pu, pv). */
function covers(flat: Float64Array, n: number, pu: number, pv: number): boolean {
  for (let t = 0; t < n; t++) {
    const o = t * 6;
    const x1 = flat[o]!, y1 = flat[o + 1]!, x2 = flat[o + 2]!, y2 = flat[o + 3]!, x3 = flat[o + 4]!, y3 = flat[o + 5]!;
    if (Math.abs((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1)) < 1e-9) continue; // edge-on
    const d1 = (pu - x2) * (y1 - y2) - (x1 - x2) * (pv - y2);
    const d2 = (pu - x3) * (y2 - y3) - (x2 - x3) * (pv - y3);
    const d3 = (pu - x1) * (y3 - y1) - (x3 - x1) * (pv - y1);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    if (!(neg && pos)) return true;
  }
  return false;
}

/**
 * Ring, band or something else. A ring or band is 14.5–40 mm across in both large directions (and at
 * most 30 mm along the finger) and open in the middle. A ring has a centre stone (at least 3 mm, a quarter bigger than the rest, or
 * 5 mm and up among at most five stones, as in a three-stone ring), a head rising 3 mm or more
 * above the band (a setting saved without its stone), or a top at least 2.2 times wider (along the
 * finger) than its back, as a signet's face is;
 * a band has none: plain, or stones all of a size (eternity and half-eternity bands).
 */
/**
 * Whether the largest stone is a centre stone: at least 3 mm, and a quarter larger than the next
 * (three-stone rings: 5 mm and up among at most five stones also counts).
 */
export function hasCentreStone(sizesLargestFirst: number[], stones: number): boolean {
  const [first, second] = sizesLargestFirst;
  return first !== undefined && first >= 3 && (second === undefined || first >= second * 1.25 || (first >= 5 && stones <= 5));
}

/** Much wider at the top than at the back: a signet's face, or a head with no stone in it. */
const signetLike = (f: CadFacts) => (f.widthRatio ?? 0) >= 2.2;

export function classify(f: CadFacts): { kind: CadKind; reason: string } {
  const [thin, mid, big] = f.sizeMm;
  // The smallest ring (about size 1) is 12.4 mm inside, so at least 14.5 mm across outside.
  if (mid < 14.5 || big > 40 || thin > 30) {
    return { kind: 'OTHER', reason: `${big.toFixed(1)} × ${mid.toFixed(1)} × ${thin.toFixed(1)} mm is not the size of a ring` };
  }
  if (f.open === false) return { kind: 'OTHER', reason: 'there is no finger hole in the middle' };
  if (f.format === 'stl') {
    // An STL file carries no stones: only the shape tells a ring from a band.
    if (big - mid >= 3) return { kind: 'RING', reason: `a head ${(big - mid).toFixed(1)} mm above the band` };
    if (signetLike(f)) return { kind: 'RING', reason: `its top is ${f.widthRatio!.toFixed(1)}× wider than its back (a signet’s face, or a head without its stone)` };
    return { kind: 'BAND', reason: 'no head above the band (an STL file has no stones to go by)' };
  }
  const [first] = f.stoneSizesMm;
  if (hasCentreStone(f.stoneSizesMm, f.stones)) {
    return { kind: 'RING', reason: `a ${first!.toFixed(1)} mm centre stone` };
  }
  // A head rising above the band, with no centre stone placed in it: a setting.
  if (big - mid >= 3) return { kind: 'RING', reason: `a head ${(big - mid).toFixed(1)} mm above the band, without its centre stone` };
  if (signetLike(f)) return { kind: 'RING', reason: `its top is ${f.widthRatio!.toFixed(1)}× wider than its back (a signet’s face, or a head without its stone)` };
  if (!f.stones) return { kind: 'BAND', reason: 'plain metal, no stones' };
  return { kind: 'BAND', reason: `${f.stones} stones of about the same size, no centre stone` };
}

/**
 * The same design: the same stones, the same size to a quarter of a millimetre and the same
 * amount of metal to 1.5%. A copy re-saved, renamed or moved to another folder matches; the
 * same ring made in another size or with another stone does not.
 *
 * Where either file is an STL (which has no stones, and is often saved tilted, or with a set's
 * pieces laid out for printing), the metal must match instead: its volume to 1%, its surface to
 * 3%, and its spread across the ring (the middle radius of gyration) to 1.5%. An STL exported from
 * a .3dm matches it when it holds the metal alone; the same ring a quarter size apart does not.
 */
export function sameDesign(a: CadFacts, b: CadFacts): boolean {
  const near = (x: number | null | undefined, y: number | null | undefined, share: number) => {
    if (x == null || y == null) return null;
    const top = Math.max(Math.abs(x), Math.abs(y));
    return top === 0 || Math.abs(x - y) / top <= share;
  };
  if ((a.format ?? '3dm') === 'stl' || (b.format ?? '3dm') === 'stl') {
    if (near(a.metalVolumeMm3, b.metalVolumeMm3, 0.01) !== true) return false;
    if (near(a.metalAreaMm2, b.metalAreaMm2, 0.03) === false) return false;
    const spread = near(a.gyrationMm?.[1], b.gyrationMm?.[1], 0.015);
    // Facts read before the spread was measured: the largest size has to do.
    return spread ?? near(a.sizeMm[2], b.sizeMm[2], 0.015) === true;
  }
  if (a.sizeMm.some((v, k) => Math.abs(v - b.sizeMm[k]!) > 0.25)) return false;
  if (a.stones !== b.stones) return false;
  if (a.stoneSizesMm.some((v, k) => Math.abs(v - (b.stoneSizesMm[k] ?? -1)) > 0.1)) return false;
  return near(a.metalVolumeMm3, b.metalVolumeMm3, 0.015) ?? a.metalPieces === b.metalPieces;
}
