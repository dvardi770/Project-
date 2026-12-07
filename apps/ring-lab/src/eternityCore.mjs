/**
 * Eternity band CAD files (Rhino / MatrixGold .3dm) made into a style for the eternity builder.
 *
 * An eternity band is one stone and the metal round it, repeated all the way round the finger.
 * This finds that repeat and keeps one stone's share of the metal (its "section"), so the builder
 * (configurator/engine/cadEternity.mjs) can make the same style in any stone shape, stone size
 * and ring size from one file.
 *
 *   const { json, b64 } = await convertEternity(bytes, { label })
 *
 * json is eternity.json's content and b64 eternity.b64.txt's (the meshes, in the format of
 * meshData.mjs). Coordinates are the 3D engine's (millimetres; the finger runs along z, the top
 * of the band is +y), turned so that the kept stone is at the top.
 *
 * As convertCore.mjs reads rings: metal on "Metal" layers, stones on "Gem" layers (MatrixGold
 * places each stone as a block), hidden layers skipped. A file that is not a whole eternity band
 * (stones of different sizes, stones only part of the way round, metal that does not repeat stone
 * by stone) is refused with a NotAnEternity error that says why in plain words.
 */
import rhino3dm from 'rhino3dm';
import { encodeMesh } from './meshData.mjs';
import { shapeOfName } from '../configurator/engine/cad.mjs';

let loaded;
const rhino = () => (loaded ??= rhino3dm());

/** A file that cannot be used as an eternity style; the message says why. */
export class NotAnEternity extends Error {
  name = 'NotAnEternity';
}

const TAU = 2 * Math.PI;
const toStage = ([x, y, z]) => [x, z, -y];
const apply = (m, [x, y, z], w = 1) => [m[0] * x + m[1] * y + m[2] * z + m[3] * w, m[4] * x + m[5] * y + m[6] * z + m[7] * w, m[8] * x + m[9] * y + m[10] * z + m[11] * w];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const wrap = (x) => { while (x > Math.PI) x -= TAU; while (x <= -Math.PI) x += TAU; return x; };
const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** Merges the render meshes saved in the file for one object (as convertCore.mjs does). */
function rawMesh(r, g) {
  const meshes = [];
  const type = g.constructor.name;
  if (type === 'Brep') {
    const faces = g.faces();
    for (let j = 0; j < faces.count; j++) { const m = faces.get(j).getMesh(r.MeshType.Any); if (m) meshes.push(m); }
  } else if (type === 'Extrusion') {
    const m = g.getMesh(r.MeshType.Any); if (m) meshes.push(m);
  } else if (type === 'Mesh') meshes.push(g);
  const P = [], N = [], I = [];
  for (const m of meshes) {
    const a = m.toThreejsJSON().data;
    const p = a.attributes.position.array;
    const base = P.length / 3;
    for (const v of p) P.push(v);
    if (a.attributes.normal) for (const v of a.attributes.normal.array) N.push(v);
    else for (let k = 0; k < p.length; k++) N.push(0);
    const ix = a.index ? a.index.array : [...Array(p.length / 3).keys()];
    for (const k of ix) I.push(k + base);
  }
  return P.length ? { P, N, I } : null;
}

/**
 * A stone's frame from its own (block) coordinates, where its box is square to the axes: the
 * shortest side is its depth, the girdle is where it is widest. For a pointed stone (pear, heart)
 * the mirror axis and which way the point faces: the vertices' mean leans to the round end.
 */
function stoneFrame(P) {
  const n = P.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], mean = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = P[i * 3 + k]; min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v); mean[k] += v / n; }
  const ext = max.map((v, k) => v - min[k]);
  const d = ext.indexOf(Math.min(...ext));
  const [a, b] = [0, 1, 2].filter((k) => k !== d);
  const mid = min.map((v, k) => (v + max[k]) / 2);
  const radial = (i) => Math.hypot(P[i * 3 + a] - mid[a], P[i * 3 + b] - mid[b]);
  let top = 0, bottom = 0, rMax = 0;
  for (let i = 0; i < n; i++) {
    const h = P[i * 3 + d], q = radial(i);
    if (h > max[d] - ext[d] * 0.06) top = Math.max(top, q);
    if (h < min[d] + ext[d] * 0.06) bottom = Math.max(bottom, q);
    rMax = Math.max(rMax, q);
  }
  // The girdle: the middle height of the widest vertices.
  let gSum = 0, gCount = 0;
  for (let i = 0; i < n; i++) if (radial(i) > rMax * 0.97) { gSum += P[i * 3 + d]; gCount++; }
  const centre = [...mid];
  centre[d] = gCount ? gSum / gCount : mid[d];
  const up = [0, 0, 0]; up[d] = top >= bottom ? 1 : -1;
  const lean = [a, b].map((k) => ({ k, v: (mean[k] - mid[k]) / (ext[k] || 1) }));
  const l0 = Math.abs(lean[0].v) >= Math.abs(lean[1].v) ? lean[0] : lean[1];
  const pointed = Math.abs(l0.v) > 0.05;
  // Along: a pointed stone's mirror axis towards the point; otherwise its longer side.
  const alongAxis = pointed ? l0.k : ext[a] >= ext[b] ? a : b;
  const acrossAxis = alongAxis === a ? b : a;
  const along = [0, 0, 0]; along[alongAxis] = pointed ? -Math.sign(l0.v) : 1;
  const across = [0, 0, 0]; across[acrossAxis] = 1;
  // Centred on its box across and along (a pear's point and round end stay where they are).
  return { centre, up, along, across, alongSize: ext[alongAxis], acrossSize: ext[acrossAxis], top: max[d] - centre[d], bottom: min[d] - centre[d], pointed };
}

/** Convex hull of 2D points (Andrew's monotone chain), counter-clockwise. */
function hull2(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Signed volume of a closed triangle mesh (mm³). */
function volumeOf(P, I) {
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  return v;
}

/**
 * Whether a piece that goes all the way round is the same shape everywhere round the finger (a
 * plain band under the stones): its outline across the band is the same in every direction.
 */
function sameAllRound(P) {
  const bins = 24, sectors = 8;
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 2; i < P.length; i += 3) { zmin = Math.min(zmin, P[i]); zmax = Math.max(zmax, P[i]); }
  const lo = Array.from({ length: bins }, () => new Array(sectors).fill(Infinity));
  const hi = Array.from({ length: bins }, () => new Array(sectors).fill(-Infinity));
  for (let i = 0; i < P.length; i += 3) {
    const zb = Math.min(bins - 1, Math.floor(((P[i + 2] - zmin) / (zmax - zmin || 1)) * bins));
    const s = Math.min(sectors - 1, Math.floor(((Math.atan2(P[i], P[i + 1]) + Math.PI) / TAU) * sectors));
    const r = Math.hypot(P[i], P[i + 1]);
    lo[zb][s] = Math.min(lo[zb][s], r);
    hi[zb][s] = Math.max(hi[zb][s], r);
  }
  for (let z = 0; z < bins; z++) {
    const l = lo[z].filter(Number.isFinite), h = hi[z].filter(Number.isFinite);
    if (l.length < sectors) continue;
    if (Math.max(...l) - Math.min(...l) > 0.06 || Math.max(...h) - Math.min(...h) > 0.06) return false;
  }
  return true;
}

/**
 * Reads an eternity band and keeps one stone's section. Options: label (for messages), log.
 * Returns { json: eternity.json's content, b64: eternity.b64.txt's, bytes }.
 */
export async function convertEternity(bytes, { label = 'Eternity band', log = () => {} } = {}) {
  const r = await rhino();
  const doc = r.File3dm.fromByteArray(bytes);
  if (!doc) throw new NotAnEternity(`${label}: not a Rhino file that can be read.`);
  const layers = [];
  for (let i = 0; i < doc.layers().count; i++) { const l = doc.layers().get(i); layers.push({ name: l.name, visible: l.visible }); }
  const objects = doc.objects();
  const byId = {};
  for (let i = 0; i < objects.count; i++) { const o = objects.get(i); byId[o.attributes().id] = o; }
  const defs = {};
  const D = doc.instanceDefinitions();
  for (let i = 0; i < D.count; i++) {
    const d = D.get(i);
    const first = byId[d.getObjectIds()[0]];
    defs[d.id] = { name: d.name, raw: first ? rawMesh(r, first.geometry()) : null };
  }

  const gems = [], metal = [];
  for (let i = 0; i < objects.count; i++) {
    const o = objects.get(i), a = o.attributes(), g = o.geometry(), layer = layers[a.layerIndex];
    if (!layer?.visible || !a.visible) continue;
    if (a.mode && a.mode.value === 3) continue; // geometry inside a block definition
    if (!/^(Metal|Gem)/.test(layer.name)) continue;
    if (layer.name.startsWith('Gem')) {
      let local, toWorld, name = a.name || '';
      if (g.constructor.name === 'InstanceReference') {
        const def = defs[g.parentIdefId];
        if (!def?.raw) continue;
        const m = Array.from(g.xform.toFloatArray(true));
        local = def.raw.P;
        name = def.name || name;
        toWorld = (v, w = 1) => toStage(apply(m, v, w));
      } else {
        // A stone saved as a plain solid: measured in a frame square to the band where it sits.
        const raw = rawMesh(r, g);
        if (!raw) continue;
        const P = [];
        for (let k = 0; k < raw.P.length; k += 3) P.push(...toStage(raw.P.slice(k, k + 3)));
        const c = [0, 0, 0];
        for (let k = 0; k < P.length; k++) c[k % 3] += P[k] / (P.length / 3);
        const rad = unit([c[0], c[1], 0]), tan = [rad[1], -rad[0], 0], fz = [0, 0, 1];
        local = [];
        for (let k = 0; k < P.length; k += 3) { const v = [P[k], P[k + 1], P[k + 2]]; local.push(dot(v, tan), dot(v, fz), dot(v, rad)); }
        toWorld = (v) => [0, 1, 2].map((k) => v[0] * tan[k] + v[1] * fz[k] + v[2] * rad[k]);
      }
      const f = stoneFrame(local);
      const scale = (dir) => len(toWorld(dir, 0));
      const world = [];
      for (let k = 0; k < local.length; k += 3) world.push(...toWorld([local[k], local[k + 1], local[k + 2]]));
      const centre = toWorld(f.centre);
      const up = unit(toWorld(f.up, 0)), along = unit(toWorld(f.along, 0)), across = unit(toWorld(f.across, 0));
      const own = shapeOfName(name);
      const width = f.acrossSize * scale(f.across), length = f.alongSize * scale(f.along);
      gems.push({
        name, cut: own ?? (Math.abs(length / width - 1) < 0.08 ? 'round' : 'oval'),
        centre, up, along, across, width, length,
        top: f.top * scale(f.up), bottom: f.bottom * scale(f.up), pointed: f.pointed, world,
      });
    } else {
      const raw = rawMesh(r, g);
      if (!raw) continue;
      const P = [], N = [];
      for (let k = 0; k < raw.P.length; k += 3) { P.push(...toStage(raw.P.slice(k, k + 3))); N.push(...toStage(raw.N.slice(k, k + 3))); }
      metal.push({ name: a.name || '', P, N, I: raw.I });
    }
  }

  const n = gems.length;
  if (n < 6) throw new NotAnEternity(`${label}: ${n ? `only ${n} stones` : 'no stones on the Gem layers'}; an eternity band has stones all the way round.`);
  if (!metal.length) throw new NotAnEternity(`${label}: no metal on the Metal layers.`);
  const w0 = median(gems.map((g) => g.width)), l0 = median(gems.map((g) => g.length));
  if (gems.some((g) => Math.abs(g.width - w0) > w0 * 0.06 || Math.abs(g.length - l0) > l0 * 0.06)) {
    throw new NotAnEternity(`${label}: the stones are not all the same size; the builder repeats one stone all the way round.`);
  }
  if (new Set(gems.map((g) => g.cut)).size > 1) throw new NotAnEternity(`${label}: the stones are not all the same shape.`);
  if (gems.some((g) => g.top < g.width * 0.03 || -g.bottom < g.width * 0.1)) {
    throw new NotAnEternity(`${label}: the stones have no crown or no pavilion (drawn flat or upside down?).`);
  }
  for (const g of gems) { g.phi = Math.atan2(g.centre[0], g.centre[1]); g.r = Math.hypot(g.centre[0], g.centre[1]); }
  gems.sort((a, b) => a.phi - b.phi);
  const step = TAU / n;
  const spacing = gems.map((g, i) => { const s = wrap(gems[(i + 1) % n].phi - g.phi); return s > 0 ? s : s + TAU; });
  if (Math.max(...spacing) > step * 1.2 || Math.min(...spacing) < step * 0.8) {
    throw new NotAnEternity(`${label}: the stones do not go evenly all the way round (a half or three-quarter eternity, or stones in groups).`);
  }
  // The stone at the top is kept; the section is turned so that it is exactly at the top.
  const top = gems.reduce((b, g) => (Math.abs(g.phi) < Math.abs(b.phi) ? g : b));

  // Each piece of metal belongs to one stone; pieces that go all the way round are kept whole.
  let R = Infinity, outer = 0, zmin = Infinity, zmax = -Infinity, volume = 0;
  const around = [], repeating = [];
  for (const m of metal) {
    let sx = 0, sy = 0;
    for (let k = 0; k < m.P.length; k += 3) {
      const q = Math.hypot(m.P[k], m.P[k + 1]);
      R = Math.min(R, q); outer = Math.max(outer, q);
      zmin = Math.min(zmin, m.P[k + 2]); zmax = Math.max(zmax, m.P[k + 2]);
      sx += m.P[k] / (q || 1); sy += m.P[k + 1] / (q || 1);
    }
    m.volume = volumeOf(m.P, m.I);
    volume += m.volume;
    m.phi = Math.atan2(sx, sy);
    // 1: all at one angle; near 0: all the way round.
    m.spread = Math.hypot(sx, sy) / (m.P.length / 3);
    if (m.spread < 0.25) {
      if (!sameAllRound(m.P)) throw new NotAnEternity(`${label}: a piece of metal goes all the way round and changes shape on the way; the builder needs the metal to repeat stone by stone.`);
      around.push(m);
    } else repeating.push(m);
  }
  // Pieces fall into cells, one per stone. The cells' edges are put in the widest gap between the
  // pieces' angles (from the kept stone), so that no piece is split between two cells.
  for (const m of repeating) m.off = ((wrap(m.phi - top.phi) % step) + step) % step;
  const offs = repeating.map((m) => m.off).sort((a, b) => a - b);
  let best = { gap: -1, at: 0 };
  for (let i = 0; i < offs.length; i++) {
    const a = offs[i], b = i + 1 < offs.length ? offs[i + 1] : offs[0] + step;
    if (b - a > best.gap) best = { gap: b - a, at: (a + b) / 2 };
  }
  const boundary = best.at % step;
  const cells = new Map();
  for (const m of repeating) {
    const c = ((Math.floor((wrap(m.phi - top.phi) - boundary) / step + 1e-9) % n) + n) % n;
    if (!cells.has(c)) cells.set(c, []);
    cells.get(c).push(m);
  }
  const counts = [...cells.values()].map((c) => c.length);
  if (repeating.length && (cells.size !== n || Math.min(...counts) !== Math.max(...counts))) {
    throw new NotAnEternity(`${label}: the metal does not repeat stone by stone (${repeating.length} pieces for ${n} stones).`);
  }
  // The cell round the kept stone: its pieces' mean direction is nearest the stone's.
  let pieces = [];
  let bestD = Infinity;
  for (const ms of cells.values()) {
    let sx = 0, sy = 0;
    for (const m of ms) { sx += Math.sin(m.phi); sy += Math.cos(m.phi); }
    const d = Math.abs(wrap(Math.atan2(sx, sy) - top.phi));
    if (d < bestD) { bestD = d; pieces = ms; }
  }
  const cellVolume = pieces.reduce((s, m) => s + m.volume, 0);
  const aroundVolume = around.reduce((s, m) => s + m.volume, 0);
  if (Math.abs(cellVolume * n + aroundVolume - volume) > volume * 0.02) {
    throw new NotAnEternity(`${label}: the metal round each stone is not the same.`);
  }

  // Turn everything so that the kept stone is at the top (φ = 0).
  const rot = -top.phi, cr = Math.cos(rot), sr = Math.sin(rot);
  const turn = (v) => [v[0] * cr + v[1] * sr, -v[0] * sr + v[1] * cr, v[2]];
  const turnMesh = (m) => {
    const P = new Float32Array(m.P.length), N = new Float32Array(m.N.length);
    for (let k = 0; k < m.P.length; k += 3) {
      P.set(turn([m.P[k], m.P[k + 1], m.P[k + 2]]), k);
      N.set(turn([m.N[k], m.N[k + 1], m.N[k + 2]]), k);
    }
    return { P, N, I: Uint32Array.from(m.I) };
  };
  const centre = turn(top.centre);
  const rs = Math.hypot(centre[0], centre[1]);
  // The stone seen from above, flattened onto the band: u round the band (mm at the girdle's
  // radius), w along the finger.
  const flat = [];
  for (let k = 0; k < top.world.length; k += 3) {
    const v = turn([top.world[k], top.world[k + 1], top.world[k + 2]]);
    flat.push([rs * Math.atan2(v[0], v[1]), v[2]]);
  }
  const outline = hull2(flat).map(([u, w]) => [round(u, 4), round(w, 4)]);

  // Pieces that rise above the girdle without spanning the whole cell hold the stones: prongs.
  const pitch = rs * step;
  const chunks = [];
  let offset = 0;
  const push = (arr) => {
    const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    const at = offset;
    chunks.push(b);
    offset += b.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
    return at;
  };
  const out = [];
  for (const m of pieces) {
    const t = turnMesh(m);
    let uLo = Infinity, uHi = -Infinity, hHi = -Infinity;
    for (let k = 0; k < t.P.length; k += 3) {
      const u = rs * Math.atan2(t.P[k], t.P[k + 1]);
      uLo = Math.min(uLo, u); uHi = Math.max(uHi, u);
      hHi = Math.max(hHi, Math.hypot(t.P[k], t.P[k + 1]) - rs);
    }
    const prong = hHi > top.top * 0.25 && uHi - uLo < pitch * 0.75;
    out.push({ name: m.name, role: prong ? 'prong' : 'metal', mesh: await encodeMesh(t, null, push) });
  }
  for (const m of around) out.push({ name: m.name, role: 'around', mesh: await encodeMesh(turnMesh(m), null, push) });
  log(`${label}: ${n} ${top.cut} stones ${top.width.toFixed(2)} × ${top.length.toFixed(2)} mm, ${pieces.length} pieces per stone (${out.filter((p) => p.role === 'prong').length} prongs)${around.length ? `, ${around.length} all round` : ''}, ${volume.toFixed(1)} mm³ of metal`);

  const json = {
    format: 1,
    kind: 'eternity',
    label,
    // Stones, the inside radius, the girdles' radius, the outside radius and the band's width (mm).
    n, R: round(R, 4), Rg: round(rs, 4), outer: round(outer, 4), width: round(zmax - zmin, 4), zmin: round(zmin, 4), zmax: round(zmax, 4),
    stone: {
      cut: top.cut,
      pointed: top.pointed,
      centre: centre.map((v) => round(v)),
      up: unit(turn(top.up)).map((v) => round(v)),
      along: unit(turn(top.along)).map((v) => round(v)),
      across: unit(turn(top.across)).map((v) => round(v)),
      width: round(top.width, 4), length: round(top.length, 4), top: round(top.top, 4), bottom: round(top.bottom, 4),
      outline,
    },
    pieces: out,
    volume: round(volume, 2),
  };
  return { json, b64: Buffer.concat(chunks).toString('base64'), bytes: offset };
}
