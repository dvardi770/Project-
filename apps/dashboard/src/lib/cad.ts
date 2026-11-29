/**
 * Reads a ring CAD file (Rhino / MatrixGold .3dm) and works out what it is, without drawing it:
 * how big it is, how much metal it holds, how many stones it has and how large the biggest is.
 * Those facts decide whether the file is a ring or a band (or neither), and whether it is the
 * same design as a file already in the library (re-saved, renamed or copied to another folder).
 *
 * Only what the file itself says is used. MatrixGold keeps metal on "Metal" layers and stones on
 * "Gem" layers; files without such layers count every visible solid as metal and every placed
 * block as a stone. Volumes come from the render meshes Rhino saves in the file; a file saved
 * without them still gets sizes and stones, but no volume and no hole check.
 */
import rhino3dm from 'rhino3dm';

export type CadKind = 'RING' | 'BAND' | 'OTHER';

export interface CadFacts {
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
  units: string;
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

/** Volume (by the divergence theorem) and surface area of a closed triangle mesh. */
function measure(m: Mesh): { volume: number; area: number } {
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
  return { volume: Math.abs(volume), area };
}

interface Box { min: number[]; max: number[] }
const sizeOf = (b: Box) => b.max.map((v, k) => v - b.min[k]!);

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
    const stones: Box[] = [];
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
      if (gemLayer || (block && !named)) stones.push(box);
      else if (!block && Math.min(...sizeOf(box)) >= 0.05) solids.push({ box, onMetalLayer: /^Metal/i.test(layer.name), geometry: g });
    }

    const measureMetal = (metal: Piece[]) => {
      const all: Box = {
        min: [0, 1, 2].map((k) => Math.min(...metal.map((m) => m.box.min[k]!))),
        max: [0, 1, 2].map((k) => Math.max(...metal.map((m) => m.box.max[k]!))),
      };
      const dims = sizeOf(all);
      const sizeMm = [...dims].sort((a, b) => a - b).map((v) => round(v)) as [number, number, number];
      let volume = 0;
      let area = 0;
      let meshed = true;
      for (const m of metal) {
        m.meshes ??= meshesOf(r, m.geometry);
        if (!m.meshes.length) { meshed = false; continue; }
        for (const mesh of m.meshes) {
          const s = measure(mesh);
          volume += s.volume * scale ** 3;
          area += s.area * scale ** 2;
        }
      }
      // The finger hole: looking along the thinnest direction, the middle of the piece is empty.
      let open: boolean | null = null;
      if (meshed) {
        const axis = dims.indexOf(Math.min(...dims));
        const [u, v] = [0, 1, 2].filter((k) => k !== axis) as [number, number];
        // A ring's head sits above the hole, so the hole is off-centre: test a few points across the middle.
        const cu = (all.min[u]! + all.max[u]!) / 2;
        const cv = (all.min[v]! + all.max[v]!) / 2;
        const steps = [0.35, 0.42, 0.5, 0.58, 0.65];
        const probes = [
          ...steps.map((f) => [cu, all.min[v]! + f * dims[v]!] as const),
          ...steps.map((f) => [all.min[u]! + f * dims[u]!, cv] as const),
        ];
        const covered = probes.map(([pu, pv]) => metal.some((m) => m.meshes!.some((mesh) => covers(mesh, scale, u, v, pu, pv))));
        open = covered.some((c) => !c);
      }
      return { sizeMm, metalPieces: metal.length, metalVolumeMm3: meshed ? round(volume, 0.1) : null, metalAreaMm2: meshed ? round(area, 0.1) : null, open };
    };

    const stoneSizesMm = stones
      .map((b) => { const s = sizeOf(b).sort((x, y) => y - x); return round(s[0]!); })
      .sort((a, b) => b - a)
      .slice(0, 12);

    const factsOf = (metal: Piece[]): CadFacts => ({ ...measureMetal(metal), stones: stones.length, stoneSizesMm, units: unitName });

    // MatrixGold files keep the metal on "Metal" layers. Some designers leave it elsewhere (the
    // "Default" layer, say) and use the Metal layer for helpers: when the Metal layers do not make a
    // ring, every solid outside the Gem layers is tried.
    const onMetal = named ? solids.filter((m) => m.onMetalLayer) : solids;
    let facts = onMetal.length ? factsOf(onMetal) : null;
    if ((!facts || classify(facts).kind === 'OTHER') && onMetal.length < solids.length) {
      const wider = factsOf(solids);
      if (!facts || classify(wider).kind !== 'OTHER') facts = wider;
    }
    if (!facts) throw new Error('No metal was found in this file.');
    return { facts, ...classify(facts) };
  } finally {
    doc.delete?.();
  }
}

/** Whether any triangle of the mesh, seen along the third axis, covers the point (pu, pv). */
function covers(m: Mesh, scale: number, u: number, v: number, pu: number, pv: number): boolean {
  const { P, I } = m;
  for (let t = 0; t + 2 < I.length; t += 3) {
    const a = I[t]! * 3, b = I[t + 1]! * 3, c = I[t + 2]! * 3;
    const x1 = P[a + u]! * scale, y1 = P[a + v]! * scale;
    const x2 = P[b + u]! * scale, y2 = P[b + v]! * scale;
    const x3 = P[c + u]! * scale, y3 = P[c + v]! * scale;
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
 * Ring, band or something else. A ring or band is 13–40 mm across in both large directions (and at
 * most 30 mm along the finger) and open in the middle. A ring has a centre stone (at least 3 mm, a quarter bigger than the rest, or
 * 5 mm and up among at most five stones, as in a three-stone ring) or a head rising 3 mm or more
 * above the band (a setting saved without its stone);
 * a band has none: plain, or stones all of a size (eternity and half-eternity bands).
 */
export function classify(f: CadFacts): { kind: CadKind; reason: string } {
  const [thin, mid, big] = f.sizeMm;
  if (mid < 13 || big > 40 || thin > 30) {
    return { kind: 'OTHER', reason: `${big.toFixed(1)} × ${mid.toFixed(1)} × ${thin.toFixed(1)} mm is not the size of a ring` };
  }
  if (f.open === false) return { kind: 'OTHER', reason: 'there is no finger hole in the middle' };
  const [first, second] = f.stoneSizesMm;
  // Three-stone rings: a big centre with side stones a little smaller.
  const centre = first !== undefined && first >= 3 && (second === undefined || first >= second * 1.25 || (first >= 5 && f.stones <= 5));
  if (centre) {
    return { kind: 'RING', reason: `a ${first!.toFixed(1)} mm centre stone` };
  }
  // A head rising above the band, with no centre stone placed in it: a setting.
  if (big - mid >= 3) return { kind: 'RING', reason: `a head ${(big - mid).toFixed(1)} mm above the band, without its centre stone` };
  if (!f.stones) return { kind: 'BAND', reason: 'plain metal, no stones' };
  return { kind: 'BAND', reason: `${f.stones} stones of about the same size, no centre stone` };
}

/**
 * The same design: the same stones, the same size to a quarter of a millimetre and the same
 * amount of metal to 1.5%. A copy re-saved, renamed or moved to another folder matches; the
 * same ring made in another size or with another stone does not.
 */
export function sameDesign(a: CadFacts, b: CadFacts): boolean {
  if (a.stones !== b.stones) return false;
  if (a.sizeMm.some((v, k) => Math.abs(v - b.sizeMm[k]!) > 0.25)) return false;
  if (a.stoneSizesMm.some((v, k) => Math.abs(v - (b.stoneSizesMm[k] ?? -1)) > 0.1)) return false;
  if (a.metalVolumeMm3 !== null && b.metalVolumeMm3 !== null) {
    const top = Math.max(a.metalVolumeMm3, b.metalVolumeMm3);
    if (top > 0 && Math.abs(a.metalVolumeMm3 - b.metalVolumeMm3) / top > 0.015) return false;
  } else if (a.metalPieces !== b.metalPieces) return false;
  return true;
}
