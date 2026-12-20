/**
 * The metal engine: how the stage (stage.mjs) draws gold and platinum. Plain math and shader
 * text, no three.js, so it can be tested in Node.
 *
 * - The metal sits in a jeweller's light tent (METAL_STUDIO): a white table, white walls lit from
 *   outside, a bright top, two large soft lights at the sides and a few thin dark strips, with the
 *   tent's dark opening where the camera looks in. Polished metal is a mirror, so it shows the
 *   tent crisply: the table's bright line along the bottom of every curve, the dark opening on
 *   faces turned to the camera, the strips' clean dark lines that give a polished edge its shape.
 *   The tent turns with the camera round the ring, as a turntable turns the ring under fixed
 *   lights, so the ring is lit as a photographer lights it from wherever it is seen.
 */

/** A unit direction from an angle round (degrees from the camera, +z, towards +x) and an elevation. */
export function fromAngles(azimuth, elevation) {
  const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
}

/**
 * The light tent, in degrees: angles round are measured from the camera (0) to behind the ring
 * (180), the same on both sides. Brightness is linear light; the metal shows it times its own
 * colour. The numbers were set by measuring the metal in real product photos: the darkest, middle
 * and brightest tones of yellow, white and rose gold and platinum land in the photos' range.
 */
export const METAL_STUDIO = {
  // The white table under the ring: brightest straight down, dimmer over a wide angle towards its
  // far edge, so the curve of a band (which mostly mirrors the table) sweeps through a full range
  // of tones. Where it meets the tent's wall, a darker low strip: the table's edge reads as a
  // crisp line in polished metal. The wall is brighter behind the ring than at its sides; the top
  // brightest.
  table: [1.4, 0.55], low: 0.3, wall: [0.42, 0.85], top: 1.6,
  // Where the camera looks in: a darker opening in front of the ring.
  opening: { round: 34, from: -1, to: 34, level: 0.36, soft: 7 },
  // Large soft lights outside the tent: angle round from…to, elevation from…to, added brightness
  // (at their top, half that at their foot), edge softness (degrees).
  lights: [
    { round: [62, 112], el: [8, 50], power: 3.6, soft: 2.5 },
    { round: [138, 180], el: [56, 84], power: 2.4, soft: 5 },
  ],
  // Thin dark strips (a photographer's black card, the tent's seams): angle round, width,
  // elevation from…to, how dark (0 … 1), softness.
  strips: [
    { round: 128, width: 3.2, el: [1, 60], power: 0.8, soft: 0.7 },
    { round: 50, width: 2.2, el: [3, 46], power: 0.65, soft: 0.6 },
    { round: 160, width: 2.4, el: [1, 40], power: 0.5, soft: 0.6 },
  ],
  size: 1024,
};

/** The tent's brightness in a direction (unit vector, the camera along +z): the shader's formula. */
export function studioAt([x, y, z], o = METAL_STUDIO) {
  const DEG = 180 / Math.PI;
  const el = Math.asin(Math.max(-1, Math.min(1, y))) * DEG;
  const round = Math.abs(Math.atan2(x, z) * DEG);
  const smooth = (a, b, t) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const within = (t, lo, hi, soft) => smooth(lo - soft, lo + soft, t) * (1 - smooth(hi - soft, hi + soft, t));
  const wall = mix(o.wall[0], o.wall[1], smooth(60, 180, round));
  let c = el < 0 ? mix(o.table[1], o.table[0], smooth(0, 75, -el)) : el < 40 ? mix(o.low, wall, smooth(0, 40, el)) : mix(wall, o.top, smooth(40, 85, el));
  const op = o.opening;
  c *= 1 - (1 - op.level) * within(round, -op.round, op.round, op.soft) * within(el, op.from, op.to, op.soft);
  for (const l of o.lights) c += l.power * mix(0.5, 1, smooth(l.el[0], l.el[1], el)) * within(round, l.round[0], l.round[1], l.soft) * within(el, l.el[0], l.el[1], l.soft);
  for (const s of o.strips) c *= 1 - s.power * within(round, s.round - s.width / 2, s.round + s.width / 2, s.soft) * within(el, s.el[0], s.el[1], s.soft);
  return c;
}

/** The tent as shader text, with its numbers written in (it is drawn once, into a cube map). */
export function studioShader(o = METAL_STUDIO) {
  const f = (v) => Number(v).toFixed(4);
  const lights = o.lights.map((l) => `vec4(${f(l.round[0])}, ${f(l.round[1])}, ${f(l.el[0])}, ${f(l.el[1])})`);
  const lightPower = o.lights.map((l) => `vec2(${f(l.power)}, ${f(l.soft)})`);
  const strips = o.strips.map((s) => `vec4(${f(s.round - s.width / 2)}, ${f(s.round + s.width / 2)}, ${f(s.el[0])}, ${f(s.el[1])})`);
  const stripPower = o.strips.map((s) => `vec2(${f(s.power)}, ${f(s.soft)})`);
  const op = o.opening;
  return /* glsl */`
  varying vec3 vDir;
  float within(float t, float lo, float hi, float soft) { return smoothstep(lo - soft, lo + soft, t) * (1.0 - smoothstep(hi - soft, hi + soft, t)); }
  void main() {
    vec3 v = normalize(vDir);
    float el = degrees(asin(clamp(v.y, -1.0, 1.0)));
    float ang = abs(degrees(atan(v.x, v.z)));
    float wall = mix(${f(o.wall[0])}, ${f(o.wall[1])}, smoothstep(60.0, 180.0, ang));
    float c = el < 0.0 ? mix(${f(o.table[1])}, ${f(o.table[0])}, smoothstep(0.0, 75.0, -el)) : el < 40.0 ? mix(${f(o.low)}, wall, smoothstep(0.0, 40.0, el)) : mix(wall, ${f(o.top)}, smoothstep(40.0, 85.0, el));
    c *= 1.0 - ${f(1 - op.level)} * within(ang, ${f(-op.round)}, ${f(op.round)}, ${f(op.soft)}) * within(el, ${f(op.from)}, ${f(op.to)}, ${f(op.soft)});
    ${lights.map((l, i) => `{ vec4 b = ${l}; vec2 p = ${lightPower[i]}; c += p.x * mix(0.5, 1.0, smoothstep(b.z, b.w, el)) * within(ang, b.x, b.y, p.y) * within(el, b.z, b.w, p.y); }`).join('\n    ')}
    ${strips.map((s, i) => `{ vec4 b = ${s}; vec2 p = ${stripPower[i]}; c *= 1.0 - p.x * within(ang, b.x, b.y, p.y) * within(el, b.z, b.w, p.y); }`).join('\n    ')}
    gl_FragColor = vec4(vec3(c), 1.0);
  }`;
}

/**
 * How deep each metal's colour runs in its darker reflections (METAL_RICH): 0 keeps them the
 * colour of its lights; gold is rich and warm where it mirrors the darker tent.
 */
export const RICHNESS = { yellow: 0.3, rose: 0.9, red: 0.9, white: 0.15, platinum: 0.3, black: 0 };

// ─── The ring's own reflection ──────────────────────────────────────────────

/** Eigenvectors of a symmetric 3×3 matrix (Jacobi), smallest eigenvalue first. */
function eigen3(a) {
  const m = a.map((r) => [...r]), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(m[p][q]) < 1e-12) continue;
      const th = (m[q][q] - m[p][p]) / (2 * m[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = m[k][p], y = m[k][q]; m[k][p] = c * x - s * y; m[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = m[p][k], y = m[q][k]; m[p][k] = c * x - s * y; m[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
  }
  return [0, 1, 2].map((i) => ({ value: m[i][i], vector: [v[0][i], v[1][i], v[2][i]] })).sort((x, y) => x.value - y.value);
}

/**
 * The middle of a ring's finger hole, from points on its metal: the finger runs along the
 * direction the metal is thinnest in, and the band is the circle that best fits the points
 * round that axis (the head and other parts far off the circle are left out of the fit).
 * Returns { centre, axis, inner, outer } (inner and outer radii of the band), or null when the
 * points are not one ring (metal inside its hole).
 */
export function ringCentre(points) {
  const n = points.length;
  if (n < 12) return null;
  const mean = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / n);
  const cov = [0, 1, 2].map((i) => [0, 1, 2].map((j) => points.reduce((s, p) => s + (p[i] - mean[i]) * (p[j] - mean[j]), 0) / n));
  const [axisE, uE, vE] = eigen3(cov);
  const axis = axisE.vector, u = uE.vector, w = vE.vector;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const flat = points.map((p) => [dot(p, u), dot(p, w)]);
  // A circle through the points (least squares on x² + y² = 2ax + 2by + c), fitted again to the
  // points near the first circle.
  let use = flat, circle = null;
  for (let pass = 0; pass < 4; pass++) {
    const next = fitCircle(use);
    if (!next) return null;
    circle = next;
    const near = flat.filter(([x, y]) => Math.abs(Math.hypot(x - circle.a, y - circle.b) - circle.r) < [0.3, 0.2, 0.12, 0.12][pass] * circle.r);
    if (near.length < 12) break;
    use = near;
  }
  // Then the circle through the inside of the band: the nearest metal in each direction round the
  // hole, which a head or anything else on the outside cannot pull off the middle.
  let inner = 0;
  for (let pass = 0; pass < 2; pass++) {
    const { a, b, r } = circle, bins = new Array(90).fill(null);
    for (const [x, y] of flat) {
      const d = Math.hypot(x - a, y - b);
      if (Math.abs(d - r) > 0.5 * r) continue;
      const k = Math.floor(((Math.atan2(y - b, x - a) + Math.PI) / (2 * Math.PI)) * 90) % 90;
      if (!bins[k] || d < bins[k][2]) bins[k] = [x, y, d];
    }
    const inside = bins.filter(Boolean);
    if (inside.length < 30) break;
    const fit = fitCircle(inside);
    if (!fit) break;
    circle = { a: fit.a, b: fit.b, r: circle.r };
    inner = fit.r;
  }
  const { a, b } = circle;
  const radii = use.map(([x, y]) => Math.hypot(x - a, y - b)).sort((x, y) => x - y);
  if (!(inner > 0)) inner = radii[Math.floor(radii.length * 0.03)];
  const outer = radii[Math.floor(radii.length * 0.97)];
  if (!(inner > 0)) return null;
  // A ring's hole is empty: metal well inside the circle means this is not one ring.
  if (flat.filter(([x, y]) => Math.hypot(x - a, y - b) < 0.8 * inner).length > 0.02 * n) return null;
  const along = dot(mean, axis);
  const centre = [0, 1, 2].map((k) => u[k] * a + w[k] * b + axis[k] * along);
  return { centre, axis, inner, outer };
}

/** The least-squares circle through 2D points (x² + y² = 2ax + 2by + c): { a, b, r } or null. */
function fitCircle(pts) {
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sz = 0, sxz = 0, syz = 0;
  for (const [x, y] of pts) { const z = x * x + y * y; sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sz += z; sxz += x * z; syz += y * z; }
  // Normal equations for [2a, 2b, c].
  const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, pts.length]], B = [sxz, syz, sz];
  const det = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const D = det(A);
  if (!Number.isFinite(D) || Math.abs(D) < 1e-9) return null;
  const solve = (k) => det(A.map((row, i) => row.map((x, j) => (j === k ? B[i] : x)))) / D;
  const a = solve(0) / 2, b = solve(1) / 2;
  const r = Math.sqrt(Math.max(0, solve(2) + a * a + b * b));
  return r > 0 ? { a, b, r } : null;
}

/**
 * The ring seen from the middle of its finger hole, drawn once per design into a cube map: in
 * each direction, the nearest surface's distance and its normal, its length telling the metal
 * (1 the first metal, 2 the second; 0 a stone). The metal shader follows its reflection through
 * this map (METAL_TRACE), so the inside of a band shows the band across the hole, in its own
 * colour, as real metal does.
 */
export const PROBE_VERTEX = /* glsl */`
  uniform vec3 probeCentre;
  varying vec3 vFrom; varying vec3 vNormal;
  void main() {
    vec4 p = vec4(position, 1.0);
    vec3 n = normal;
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
      n = mat3(instanceMatrix) * n;
    #endif
    vec4 world = modelMatrix * p;
    vFrom = world.xyz - probeCentre;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

export const PROBE_FRAGMENT = /* glsl */`
  uniform float probeId;
  varying vec3 vFrom; varying vec3 vNormal;
  void main() {
    vec3 n = normalize(vNormal);
    // Seen from the middle, a surface faces it: a back face is the far side of a part.
    if (dot(n, vFrom) > 0.0) n = -n;
    // A stone keeps a small normal (it reads as a stone: length under a half).
    gl_FragColor = vec4(n * max(probeId, 0.05), length(vFrom));
  }`;

/**
 * Shader text added to the metal's own (three.js's physical material). The vertex part passes
 * the world position; the rest follows the reflected ray across the ring (PROBE_*), and gives
 * darker reflections the metal's colour more deeply, as polished gold shows it: pale where it
 * mirrors a light, rich and warm where it mirrors the darker tent.
 */
export const METAL_VERTEX = /* glsl */`
  vProbeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`;

export const METAL_PARS = /* glsl */`
  varying vec3 vProbeWorld;
  uniform samplerCube probeMap;
  uniform samplerCube probeSmooth;
  uniform mat3 probeTurn;
  uniform vec3 probeCentre;
  uniform float probeReach;
  uniform float probeAmount;
  uniform vec3 probeMetals[2];
  uniform float richness;
  float probeHit = 0.0;
  // How much the point lies on the ring's inner surface (the first surface out from the middle of
  // the hole). There the march sees everything the reflection can meet, so the baked occlusion,
  // an average over all directions, is not needed: it would only lay its blotches on the inside.
  float probeInner = 0.0;
  // The reflected ray from p (relative to the middle of the hole) along d, through the probe:
  // where it first goes from inside the ring's inner surface to beyond it (a ray that starts
  // outside the ring, or leaves through the finger hole, finds nothing). Returns the distance
  // along the ray, or -1.
  float probeMarch(vec3 p, vec3 d) {
    const int STEPS = 20;
    float dt = probeReach / float(STEPS);
    float t = dt * 0.5;
    bool inside = false;
    for (int i = 0; i < STEPS; i++) {
      vec3 q = p + d * t;
      float s = textureLod(probeMap, q, 0.0).a;
      // No surface that way (out through the finger hole): the ray has left the ring.
      if (s <= 0.0) inside = false;
      else if (length(q) < s) inside = true;
      else if (inside) {
        // It was inside the ring's inner surface and now is past it: narrow the crossing down
        // between the last two steps.
        float lo = t - dt, hi = t;
        for (int k = 0; k < 6; k++) {
          float mid = 0.5 * (lo + hi);
          vec3 qm = p + d * mid;
          float sm = textureLod(probeMap, qm, 0.0).a;
          if (sm > 0.0 && length(qm) > sm) hi = mid; else lo = mid;
        }
        return hi;
      }
      // Outside the ring and going further out: it will not come back.
      if (!inside && dot(q, d) > 0.0) break;
      t += dt;
    }
    return -1.0;
  }`;

export const METAL_TRACE = /* glsl */`
  #if defined( USE_ENVMAP )
  if (probeAmount > 0.0) {
    vec3 viewR = reflect(-geometryViewDir, geometryNormal);
    vec3 r = normalize(inverseTransformDirection(viewR, viewMatrix));
    vec3 p = probeTurn * vProbeWorld - probeCentre;
    vec3 d = probeTurn * r;
    float s0 = textureLod(probeSmooth, p, 0.0).a;
    if (s0 > 0.0) probeInner = probeAmount * (1.0 - smoothstep(1.01, 1.06, length(p) / s0));
    float t = probeMarch(p, d);
    if (t > 0.0) {
      vec3 at = p + d * t;
      float id = length(textureLod(probeMap, at, 0.0).rgb);
      vec3 seen;
      if (id < 0.5) seen = vec3(1.6);
      else {
        // The surface across the hole mirrors the tent in its own colour.
        vec3 n2 = transpose(probeTurn) * normalize(textureLod(probeSmooth, at, 0.0).rgb);
        vec3 r2 = reflect(r, n2);
        vec3 f0 = id < 1.5 ? probeMetals[0] : probeMetals[1];
        float c = clamp(dot(-r, n2), 0.0, 1.0);
        vec3 fres = f0 + (1.0 - f0) * pow(1.0 - c, 5.0);
        // A little softer than a first reflection: light that has bounced twice is never as crisp.
        seen = fres * textureCubeUV(envMap, envMapRotation * r2, max(material.roughness, 0.14)).rgb * envMapIntensity;
      }
      // What the ring mirrors of itself takes the place of the tent behind it.
      probeHit = probeAmount;
      radiance = mix(radiance, seen, probeHit);
    }
  }
  #endif`;

export const METAL_RICH = /* glsl */`
  {
    // Darker reflections in the metal's deeper colour (the same brightness).
    float level = dot(radiance, vec3(0.2126, 0.7152, 0.0722));
    float k = richness * (1.0 - smoothstep(0.1, 0.95, level));
    if (k > 0.0) {
      vec3 tint = pow(max(diffuseColor.rgb, vec3(1e-3)), vec3(k));
      vec3 s = reflectedLight.indirectSpecular;
      vec3 rich = s * tint;
      float a = dot(s, vec3(0.2126, 0.7152, 0.0722)), b = dot(rich, vec3(0.2126, 0.7152, 0.0722));
      reflectedLight.indirectSpecular = b > 1e-5 ? rich * (a / b) : s;
    }
  }`;
