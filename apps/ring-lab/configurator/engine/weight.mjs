/**
 * Metal counted once, and no metal where a stone sits.
 *
 * The engines add up the volume of each closed piece they make (the band, a prong, a rail, a
 * bead). Where two pieces overlap, as a prong rooted in its basket or an arch lying on the band,
 * that metal would be counted twice; where a stone sits in the metal, its seat is metal a real
 * casting does not have. overlapCorrection measures both by casting rays along the finger (z),
 * only through the places where two pieces, or a piece and a stone, share a column, and returns
 * how much each piece's metal should lose.
 *
 * Plain math, no three.js: the same code runs in the browser, on the server and in tests.
 */
import { cut } from './cuts.mjs';

/**
 * The closed pieces of meshes (geometry.mjs Mesh, before finish()), as shells for
 * overlapCorrection. Each piece made by solid() is a shell of its own; the other triangles of all
 * the given meshes together are one shell (a band body built as several open runs, closed only
 * as a whole). All are named `key`. Nothing is copied.
 */
export function shellsOf(meshes, key) {
  const list = Array.isArray(meshes) ? meshes : [meshes];
  const pieces = [];
  const rest = { key, parts: [] };
  for (const m of list) {
    const ranges = [...(m.pieces ?? [])].sort((a, b) => a[0] - b[0]);
    let at = 0;
    for (const [first, end] of ranges) {
      if (first < at) continue;   // a piece inside another (not made by the engines)
      if (first > at) rest.parts.push([m, at, first]);
      pieces.push({ key, parts: [[m, first, end]] });
      at = end;
    }
    if (at < m.i.length) rest.parts.push([m, at, m.i.length]);
  }
  return rest.parts.length ? [rest, ...pieces] : pieces;
}

/** The stones of groups ({ cut, matrices }) as one shell of loose triangles (9 numbers each). */
export function stoneShell(groups) {
  let n = 0;
  for (const g of groups) n += cut(g.cut).positions.length * g.matrices.length;
  const out = new Float64Array(n);
  let w = 0;
  for (const g of groups) {
    const P = cut(g.cut).positions;
    for (const m of g.matrices) {
      // A mirroring matrix turns triangles inside out: swap two corners back.
      const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
      const order = det > 0 ? [0, 3, 6] : [0, 6, 3];
      for (let k = 0; k < P.length; k += 9) {
        for (const v of order) {
          const x = P[k + v], y = P[k + v + 1], z = P[k + v + 2];
          out[w++] = m[0] * x + m[4] * y + m[8] * z + m[12];
          out[w++] = m[1] * x + m[5] * y + m[9] * z + m[13];
          out[w++] = m[2] * x + m[6] * y + m[10] * z + m[14];
        }
      }
    }
  }
  return { key: null, triangles: out };
}

/**
 * How much metal (mm³) each key's pieces should lose. shells: from shellsOf, in order of
 * precedence (where pieces overlap, the first keeps the metal); stones: from stoneShell, or null.
 * Returns { [key]: mm³ }.
 *
 * Rays run along z on a grid `step` apart. Only cells (`cell` across) where two shells, or a
 * shell and a stone, have triangles at overlapping depths are measured; elsewhere each piece's
 * own volume is already right. A ray whose crossings do not pair up (one grazing an edge) is
 * left out.
 */
export function overlapCorrection(shells, stones = null, { step: minStep = 0.07, cell = 0.35, rays = 12000 } = {}) {
  const out = {};
  for (const s of shells) out[s.key] = 0;
  const all = stones ? [...shells, stones] : shells;
  const STONE = stones ? shells.length : -1;

  // Every triangle, seen from +z: corners (x, y, z × 3), twice its signed area, bounds, shell.
  let n = 0;
  for (const s of all) {
    if (s.triangles) n += s.triangles.length / 9;
    else for (const [, a, b] of s.parts) n += (b - a) / 3;
  }
  const T = new Float64Array(n * 9), D = new Float64Array(n), B = new Float64Array(n * 4), S = new Int32Array(n);
  let count = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let si = 0; si < all.length; si++) {
    const s = all[si];
    const runs = s.triangles ? [[null, 0, s.triangles.length / 3]] : s.parts;
    for (const [m, first, end] of runs) {
      for (let k = first; k < end; k += 3) {
        const o = count * 9;
        if (m) {
          const p = m.p, idx = m.i;
          for (let c = 0; c < 3; c++) {
            const v = idx[k + c] * 3;
            T[o + c * 3] = p[v]; T[o + c * 3 + 1] = p[v + 1]; T[o + c * 3 + 2] = p[v + 2];
          }
        } else {
          const t = s.triangles;
          for (let q = 0; q < 9; q++) T[o + q] = t[k * 3 + q];
        }
        const ax = T[o], ay = T[o + 1], bx = T[o + 3], by = T[o + 4], cx = T[o + 6], cy = T[o + 7];
        const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(d) < 1e-12) continue;   // edge-on from +z: no ray crosses it
        D[count] = d; S[count] = si;
        const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx), y0 = Math.min(ay, by, cy), y1 = Math.max(ay, by, cy);
        B[count * 4] = x0; B[count * 4 + 1] = x1; B[count * 4 + 2] = y0; B[count * 4 + 3] = y1;
        if (x0 < minX) minX = x0;
        if (x1 > maxX) maxX = x1;
        if (y0 < minY) minY = y0;
        if (y1 > maxY) maxY = y1;
        count++;
      }
    }
  }
  if (!count) return out;

  // Coarse cells: how many triangles over each and whether more than one shell is there (two
  // passes into one flat list), then for those cells whether two shells share a depth.
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell)), ny = Math.max(1, Math.ceil((maxY - minY) / cell));
  const cellsN = nx * ny;
  const cnt = new Int32Array(cellsN), owner = new Int32Array(cellsN).fill(-1), mixed = new Uint8Array(cellsN);
  const span = new Int32Array(count * 4);
  for (let k = 0; k < count; k++) {
    const i0 = Math.floor((B[k * 4] - minX) / cell), i1 = Math.min(nx - 1, Math.floor((B[k * 4 + 1] - minX) / cell));
    const j0 = Math.floor((B[k * 4 + 2] - minY) / cell), j1 = Math.min(ny - 1, Math.floor((B[k * 4 + 3] - minY) / cell));
    span[k * 4] = i0; span[k * 4 + 1] = i1; span[k * 4 + 2] = j0; span[k * 4 + 3] = j1;
    const s = S[k];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const id = i * ny + j;
      cnt[id]++;
      if (owner[id] < 0) owner[id] = s;
      else if (owner[id] !== s) mixed[id] = 1;
    }
  }
  // Only cells with more than one shell keep their triangles.
  const fill = new Int32Array(cellsN + 1);
  for (let id = 0, at = 0; id < cellsN; id++) { fill[id] = at; at += mixed[id] ? cnt[id] : 0; fill[id + 1] = at; }
  const cellStart = fill.slice();
  const list = new Int32Array(fill[cellsN]);
  for (let k = 0; k < count; k++) {
    for (let i = span[k * 4]; i <= span[k * 4 + 1]; i++) for (let j = span[k * 4 + 2]; j <= span[k * 4 + 3]; j++) {
      const id = i * ny + j;
      if (mixed[id]) list[fill[id]++] = k;
    }
  }
  // Which cells two shells share at overlapping depths.
  const depth = new Map();
  const sharedCells = [];
  for (let id = 0; id < cellsN; id++) {
    if (!mixed[id]) continue;
    depth.clear();
    for (let q = fill[id] - cnt[id]; q < fill[id]; q++) {
      const k = list[q], o = k * 9;
      const z0 = Math.min(T[o + 2], T[o + 5], T[o + 8]), z1 = Math.max(T[o + 2], T[o + 5], T[o + 8]);
      const r = depth.get(S[k]);
      if (!r) depth.set(S[k], [z0, z1]);
      else { if (z0 < r[0]) r[0] = z0; if (z1 > r[1]) r[1] = z1; }
    }
    if (shared(depth)) sharedCells.push(id);
  }
  // Rays no closer than `step`, and no more than about `rays` of them: where pieces share a lot
  // (settings all round an eternity band) the grid opens up; the many small overlaps average out.
  const step = Math.max(minStep, Math.sqrt((sharedCells.length * cell * cell) / rays));

  const area = step * step;
  const corr = new Float64Array(all.length);
  // Offsets that are no simple fraction of the step, so rays rarely run exactly along an edge.
  const offX = step * 0.3819660, offY = step * 0.5857864;
  const per = Math.ceil(cell / step) + 1;
  const lists = Array.from({ length: per * per }, () => []);
  const work = new Column(all.length);
  for (const id of sharedCells) {
    const a = cellStart[id], b = cellStart[id + 1];
    const ci = Math.floor(id / ny), cj = id % ny;
    const x0 = minX + ci * cell, y0 = minY + cj * cell;
    // The rays in this cell: i in [first, last), j in [firstY, lastY).
    const first = Math.ceil((x0 - offX) / step), last = Math.ceil((x0 + cell - offX) / step);
    const firstY = Math.ceil((y0 - offY) / step), lastY = Math.ceil((y0 + cell - offY) / step);
    const rows = lastY - firstY;
    for (const l of lists) l.length = 0;
    // Each triangle meets only the rays inside its own bounds.
    for (let q = a; q < b; q++) {
      const k = list[q];
      const i0 = Math.max(first, Math.ceil((B[k * 4] - offX) / step)), i1 = Math.min(last - 1, Math.floor((B[k * 4 + 1] - offX) / step));
      if (i0 > i1) continue;
      const j0 = Math.max(firstY, Math.ceil((B[k * 4 + 2] - offY) / step)), j1 = Math.min(lastY - 1, Math.floor((B[k * 4 + 3] - offY) / step));
      if (j0 > j1) continue;
      const o = k * 9;
      const ax = T[o], ay = T[o + 1], bx = T[o + 3], by = T[o + 4], cx = T[o + 6], cy = T[o + 7];
      const d = D[k], sign = d < 0 ? 1 : -1;   // a face looking towards -z is where a ray going +z enters
      for (let i = i0; i <= i1; i++) {
        const px = offX + i * step;
        for (let j = j0; j <= j1; j++) {
          const py = offY + j * step;
          const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d;
          if (w0 < 0) continue;
          const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
          if (w1 < 0 || w0 + w1 > 1) continue;
          lists[(i - first) * rows + (j - firstY)].push(w0 * T[o + 2] + w1 * T[o + 5] + (1 - w0 - w1) * T[o + 8], S[k], sign);
        }
      }
    }
    // Fewer than four crossings: at most one piece on that ray, nothing shared.
    for (const hits of lists) if (hits.length >= 12) work.run(hits, corr, STONE);
  }
  shells.forEach((s, si) => { out[s.key] += corr[si] * area; });
  return out;
}

/** Whether two shells' depth ranges over a cell overlap (only then can they share metal). */
function shared(ranges) {
  if (ranges.size < 2) return false;
  const list = [...ranges.values()].sort((a, b) => a[0] - b[0]);
  let end = list[0][1];
  for (let k = 1; k < list.length; k++) {
    if (list[k][0] <= end) return true;
    if (list[k][1] > end) end = list[k][1];
  }
  return false;
}

/** One ray at a time, with buffers kept between rays. */
class Column {
  constructor(shells) {
    this.wind = new Int32Array(shells);
    this.order = new Int32Array(64);
    this.seen = [];
  }
  /** hits: crossings (z, shell, ±1) flat; adds each shell's over-count (length) to corr. */
  run(hits, corr, STONE) {
    const m = hits.length / 3, wind = this.wind, seen = this.seen;
    seen.length = 0;
    for (let k = 0; k < m; k++) {
      const s = hits[k * 3 + 1];
      if (wind[s] === 0 && !seen.includes(s)) seen.push(s);
      wind[s] += hits[k * 3 + 2];
    }
    // The crossings must pair up for every shell, or this ray grazed an edge: leave it out.
    let paired = true;
    for (const s of seen) if (wind[s] !== 0) { paired = false; wind[s] = 0; }
    if (!paired) return;
    if (this.order.length < m) this.order = new Int32Array(m * 2);
    const order = this.order;
    // Insertion sort by depth (a ray crosses a few dozen faces at most).
    for (let k = 0; k < m; k++) {
      const z = hits[k * 3];
      let q = k;
      while (q > 0 && hits[order[q - 1] * 3] > z) { order[q] = order[q - 1]; q--; }
      order[q] = k;
    }
    let prev = 0;
    for (let q = 0; q < m; q++) {
      const k = order[q], z = hits[k * 3];
      if (q > 0 && z > prev) {
        // The first shell inside keeps the metal, unless a stone is there; every other count
        // of the same metal is over.
        let keeper = -1, stone = false;
        for (const s of seen) {
          if (wind[s] <= 0) continue;
          if (s === STONE) stone = true;
          else if (keeper < 0 || s < keeper) keeper = s;
        }
        for (const s of seen) {
          if (s === STONE || wind[s] === 0) continue;
          const over = wind[s] - (s === keeper && !stone ? 1 : 0);
          if (over) corr[s] += over * (z - prev);
        }
      }
      wind[hits[k * 3 + 1]] += hits[k * 3 + 2];
      prev = z;
    }
    for (const s of seen) wind[s] = 0;
  }
}
