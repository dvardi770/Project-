/**
 * The diamond engine: how the stage (stage.mjs) draws stones. Plain math and shader text, no
 * three.js, so the physics can be tested in Node.
 *
 * Each pixel of a stone follows light through the stone's real facets (cuts.mjs):
 *
 * - Light enters and leaves by the exact Fresnel law of a dielectric (both polarisations), so
 *   a diamond's strong reflection at steep angles and its total internal reflection are right.
 * - Fire is real dispersion. While the ring moves, one trace per pixel splits into red, green and
 *   blue where light leaves the stone. When it stops, the still is built from many traces, each
 *   at one wavelength of visible light with the stone's refractive index at that wavelength
 *   (Cauchy's formula, fitted to the gem's index and dispersion), turned into colour with the
 *   CIE 1931 observer. Rainbow flecks come out the colours and sizes a camera sees.
 * - The girdle is frosted, as on a real diamond: light through it is scattered, not sharp.
 * - The stones sit in a photographer's light tent (DIAMOND_STUDIO) that stays put round the
 *   camera while the ring turns, as on a turntable: bright all round, with the dark lens, two dark
 *   rings round it and fine dark cards. Seen through the facets this gives a product photo's
 *   stone: bright white facets, a crisp dark star round the middle, fine dark slivers out to the
 *   edge, and little fire.
 * - Below the girdle a stone looks into its setting: that light comes back off the metal, in the
 *   metal's colour.
 */

/** Wavelengths of visible light the stills sample, in micrometres. */
export const VISIBLE = [0.38, 0.72];

/** Cauchy's formula n(λ) = A + B / λ² for a gem: its index at 589.3 nm and its dispersion. */
export function cauchy(ior, dispersion) {
  // The dispersion in materials.mjs is half the gem's B–G spread (431–687 nm): the shader takes
  // red and blue at ior ∓ dispersion.
  const B = (2 * dispersion) / (1 / 0.4308 ** 2 - 1 / 0.6867 ** 2);
  return { A: ior - B / 0.5893 ** 2, B };
}

/** The gem's refractive index at a wavelength (micrometres). */
export function indexAt(ior, dispersion, lambda) {
  const { A, B } = cauchy(ior, dispersion);
  return A + B / (lambda * lambda);
}

// The CIE 1931 2° observer, as fitted by Wyman, Sloan and Shirley (2013); λ in nanometres.
const lobe = (x, mu, s1, s2) => Math.exp(-0.5 * ((x - mu) / (x < mu ? s1 : s2)) ** 2);
function cieXYZ(nm) {
  return [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
  ];
}
/** Linear sRGB of one wavelength (micrometres), before normalising; never below zero. */
function rawRGB(lambda) {
  const [X, Y, Z] = cieXYZ(lambda * 1000);
  return [
    Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z),
    Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z),
    Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z),
  ];
}
// Each channel scaled so that light of every visible wavelength in equal measure averages to white.
const NORMAL = (() => {
  const sum = [0, 0, 0], n = 2000;
  for (let i = 0; i < n; i++) {
    const c = rawRGB(VISIBLE[0] + ((i + 0.5) / n) * (VISIBLE[1] - VISIBLE[0]));
    for (let k = 0; k < 3; k++) sum[k] += c[k] / n;
  }
  return sum;
})();

/** The colour one wavelength adds to a still (linear RGB; averaged over the visible range, white). */
export function wavelengthRGB(lambda) {
  const c = rawRGB(lambda);
  return [c[0] / NORMAL[0], c[1] / NORMAL[1], c[2] / NORMAL[2]];
}

/**
 * The three wavelengths of the n-th step of a still, one from each third of the visible range
 * (bluish, greenish, reddish), at a point of each third that moves on a golden-ratio sequence, so
 * however many steps a still gets they spread evenly. Their colours are balanced together to
 * white: light that every wavelength takes alike (most of a stone) comes out white after any
 * number of steps, and only real dispersion colours the picture.
 */
export function stepWavelengths(n) {
  const u = (0.5 + n * 0.6180339887498949) % 1;
  const lambdas = [0, 1, 2].map((j) => VISIBLE[0] + ((j + u) / 3) * (VISIBLE[1] - VISIBLE[0]));
  const raw = lambdas.map(wavelengthRGB);
  const total = [0, 1, 2].map((k) => raw[0][k] + raw[1][k] + raw[2][k]);
  return lambdas.map((lambda, j) => ({ lambda, weight: raw[j].map((c, k) => (3 * c) / total[k]) }));
}

export const DIAMOND_VERTEX = /* glsl */`
  varying vec3 vLocalPos;
  varying vec3 vLocalCam;
  varying vec3 vLocalNormal;
  varying vec3 vW0;
  varying vec3 vW1;
  varying vec3 vW2;
  varying float vScale;
  varying vec3 vCentre;
  // The stones' studio turns with the camera, as a photographer's light tent does: a ring on a
  // turntable turns inside lights that stay put round the camera. vFacing takes a world direction
  // to the studio's: y towards the camera, z up the picture.
  varying mat3 vFacing;
  void main() {
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
    #endif
    gl_Position = projectionMatrix * viewMatrix * (m * vec4(position, 1.0));
    vCentre = m[3].xyz;
    vLocalCam = (inverse(m) * vec4(cameraPosition, 1.0)).xyz;
    vLocalPos = position;
    vLocalNormal = normal;
    vScale = length(m[0].xyz);
    vW0 = m[0].xyz / vScale;
    vW1 = m[1].xyz / vScale;
    vW2 = m[2].xyz / vScale;
    vec3 v = normalize(cameraPosition - m[3].xyz);
    // The picture's up: the camera's own up, in the world.
    vec3 up = transpose(mat3(viewMatrix)) * vec3(0.0, 1.0, 0.0);
    up = normalize(up - v * dot(up, v));
    vFacing = transpose(mat3(cross(v, up), v, up));
  }`;

export const DIAMOND_FRAGMENT = /* glsl */`
  #define SETTING_LIGHT 0.6
  // The studio's white balance: a touch cool, as a clean white diamond photographs.
  #define STUDIO_TINT vec3(0.98, 0.995, 1.02)
  uniform vec4 planes[PLANES];
  uniform samplerCube envMap;
  uniform float ior;
  uniform float dispersion;
  uniform vec3 absorption;
  uniform float brightness;
  uniform int bounces;
  // 0: moving (fire added where light leaves); 1: one wavelength of a still, at index eta,
  // weighted by its colour.
  uniform int spectral;
  uniform float eta;
  uniform vec3 weight;
  // How much the camera and the photographer behind it darken the light from their direction.
  uniform float cameraShade;
  // How frosted the girdle is (0: polished).
  uniform float frost;
  // The colour of the metal the stone is set in.
  uniform vec3 setting;
  varying vec3 vCentre;
  varying vec3 vLocalPos;
  varying vec3 vLocalCam;
  varying vec3 vLocalNormal;
  varying vec3 vW0;
  varying vec3 vW1;
  varying vec3 vW2;
  varying float vScale;
  varying mat3 vFacing;

  // A heart (MIRROR) is traced in its right half only: light reaching the mirror between the
  // halves (planes[0]) carries on into the left half, which is the right half mirrored. flipX
  // says whether the ray being followed is the mirror image of the real one.
  float flipX = 1.0;

  vec3 toWorld(vec3 localDir) {
    localDir.x *= flipX;
    return normalize(mat3(vW0, vW1, vW2) * localDir);
  }

  // Light from a direction, as the stone sees it; blur > 0 reads it softened (a frosted surface).
  vec3 studio(vec3 localDir, float blur) {
    vec3 w = toWorld(localDir);
    float toCamera = dot(w, normalize(cameraPosition - vCentre));
    // The lens: a sharp-edged dark patch about 8 degrees round, as a lens in a tent is.
    float shade = 1.0 - cameraShade * smoothstep(0.988, 0.991, toCamera) * (1.0 - min(blur / 4.0, 1.0));
    vec3 light = textureLod(envMap, vFacing * w, blur).rgb * shade * STUDIO_TINT;
    // Below the girdle the stone looks into its setting: the studio's light comes back off the
    // metal, dimmer and in the metal's colour (a stone in yellow gold warms in its pavilion).
    float under = smoothstep(-0.2, -0.6, localDir.y);
    return light * mix(vec3(1.0), SETTING_LIGHT * setting, under);
  }

  // The facet a ray inside the stone leaves through is the nearest plane ahead of it.
  float leave(vec3 p, vec3 d, out vec3 n, out int hit) {
    float best = 1e6;
    n = -d;
    hit = -1;
    for (int i = 0; i < PLANES; i++) {
      vec4 pl = planes[i];
      float nd = dot(pl.xyz, d);
      if (nd > 1e-5) {
        float t = (pl.w - dot(pl.xyz, p)) / nd;
        if (t < best) { best = t; n = -pl.xyz; hit = i; }
      }
    }
    return max(best, 0.0);
  }

  // Unpolarised Fresnel reflectance of a dielectric boundary: c = cosine of the angle of
  // incidence, k = (index beyond the boundary) / (index on this side). 1 at total reflection.
  float fresnel(float c, float k) {
    float g2 = k * k + c * c - 1.0;
    if (g2 <= 0.0) return 1.0;
    float g = sqrt(g2);
    float a = (g - c) / (g + c);
    float b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
    return clamp(0.5 * a * a * (1.0 + b * b), 0.0, 1.0);
  }

  // Light through the stone. n: refractive index for this trace. spread > 0 adds fire at exits.
  vec3 trace(vec3 pos, vec3 dir, float n, float spread) {
    float travelled = 0.0;
    vec3 light = vec3(0.0);
    float carried = 1.0;
    for (int i = 0; i < BOUNCES; i++) {
      if (i >= bounces) break;
      vec3 nrm;
      int hit;
      float dist = leave(pos, dir, nrm, hit);
      travelled += dist;
      pos += dir * dist;
      #ifdef MIRROR
        // Into the other half: follow the mirror image instead, still in this half.
        if (hit == 0) {
          dir.x = -dir.x;
          flipX = -flipX;
          pos.x = max(pos.x, 0.0) + 1e-5;
          continue;
        }
      #endif
      float c = clamp(-dot(dir, nrm), 0.0, 1.0);
      float F = fresnel(c, 1.0 / n);
      if (F < 1.0) {
        vec3 outDir = refract(dir, nrm, n);
        vec3 col;
        // The girdle's facets are the only upright ones.
        if (frost > 0.0 && abs(nrm.y) < 1e-3) {
          // A frosted girdle scatters what passes through it.
          col = studio(outDir, 4.0 + 2.0 * frost) * (1.0 - 0.35 * frost);
        } else if (spread > 0.0) {
          vec3 outR = refract(dir, nrm, n - spread);
          vec3 outB = refract(dir, nrm, n + spread);
          // Where blue light cannot leave this facet it goes on inside and leaves near by; the
          // green ray's colour stands in for it (counting it as lost tints the stone yellow).
          vec3 g = studio(outDir, 0.0);
          col = vec3(studio(outR, 0.0).r, g.g, dot(outB, outB) > 0.0 ? studio(outB, 0.0).b : g.b);
        } else {
          col = studio(outDir, 0.0);
        }
        light += carried * (1.0 - F) * col * exp(-absorption * (travelled * vScale + 0.8));
        carried *= F;
        if (carried < 0.02) return light;
      }
      dir = reflect(dir, nrm);
      pos += nrm * 0.0004;
    }
    // Light still inside after the last bounce: what it would most likely meet, the studio dimly.
    return light + carried * 0.5 * studio(dir, 2.0) * exp(-absorption * (travelled * vScale + 0.8));
  }

  void main() {
    vec3 V = normalize(vLocalPos - vLocalCam);
    vec3 N = normalize(vLocalNormal);
    if (dot(N, V) > 0.0) N = -N;
    float n = spectral == 1 ? eta : ior;
    bool frosted = frost > 0.0 && abs(N.y) < 1e-3;
    float F = fresnel(clamp(dot(-V, N), 0.0, 1.0), n);
    vec3 reflected = studio(reflect(V, N), frosted ? 3.0 + 2.0 * frost : 0.0);
    vec3 start = vLocalPos - N * 0.0006;
    #ifdef MIRROR
      // A point on the left half: trace its mirror image in the right half.
      if (start.x < 0.0) { start.x = -start.x; V.x = -V.x; N.x = -N.x; flipX = -1.0; }
    #endif
    vec3 inside;
    if (spectral == 1) {
      inside = trace(start, refract(V, N, 1.0 / n), n, 0.0) * weight;
      reflected *= weight;
    } else {
      inside = trace(start, refract(V, N, 1.0 / n), n, dispersion);
    }
    if (frosted) inside *= 1.0 - 0.45 * frost;
    gl_FragColor = vec4((inside * (1.0 - F) + reflected * F) * brightness, 1.0);
  }`;

/**
 * The stones' studio: a photographer's light tent. Its directions are the camera's (+y towards
 * the camera, +z up the picture: see vFacing), so the lights stay put while the ring turns, as on
 * a turntable, and every view of a stone is lit as a product photo is. Bright round the camera,
 * dimmer towards the tent's far side; the lens dark (in the shader); two dark rings round the
 * lens, which the facets turn into the star of dark arrows round a stone's middle; and fine dark
 * cards, which become crisp slivers in the outer facets. The bright parts are bright enough to
 * show pure white, and the edges are sharp: soft edges or grey walls read as a milky haze.
 * Sizes are half widths across and along (sine of the angle); elevations are measured from the
 * plane across the camera's line (90: towards the camera).
 */
export const DIAMOND_STUDIO = {
  top: 1.6, horizon: 0.8, floor: 0.5,
  // Large lights: direction, half size [across, along], brightness added, softness of the edge (0 hard … 1 soft).
  lights: [],
  // A few large bright panels round the camera (placed by a fixed random sequence): pure white facets.
  panels: { count: 24, seed: 7, elevation: [20, 80], across: [0.06, 0.2], along: [0.15, 0.4], power: [2, 4], soft: 0.05 },
  // Fine dark cards (how much darker, 0 … 1) 25–85 degrees from the camera, where a stone's outer
  // facets look: crisp dark slivers in bright facets.
  cards: { count: 250, seed: 11, elevation: [5, 65], across: [0.004, 0.018], along: [0.05, 0.25], power: [0.8, 0.97], soft: 0.05 },
  // Darker seams and cards placed by hand: direction, half size, how much darker (0 … 1), softness.
  flags: [],
  // Dark rings round the camera: angle from it and width in degrees, how much darker.
  rings: [{ radius: 25, width: 5, power: 0.95 }, { radius: 55, width: 6, power: 0.92 }],
  // Small lamps: glints, and a little fire where their light splits into colours.
  sparkles: { count: 20, size: [0.006, 0.012], power: [10, 30], elevation: [10, 80] },
  size: 1024,
};

/** A unit direction from an angle round (degrees from +z towards +x) and an elevation. */
function fromAngles(azimuth, elevation) {
  const a = (azimuth * Math.PI) / 180, e = (elevation * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
}

/** Every light of the studio as [direction, [across, along], brightness, softness]. */
export function studioLights(o = DIAMOND_STUDIO) {
  const s = o.sparkles, out = [...o.lights];
  if (o.panels) out.push(...scatter(o.panels));
  for (let i = 0; i < s.count; i++) {
    const t = (i + 0.5) / s.count;
    const el = s.elevation[0] + t * (s.elevation[1] - s.elevation[0]);
    const r = s.size[0] + ((i * 0.618034) % 1) * (s.size[1] - s.size[0]);
    const p = s.power[0] + ((i * 0.381966 + 0.3) % 1) * (s.power[1] - s.power[0]);
    out.push([fromAngles(i * 137.50776, el), [r, r], p, 0.15]);
  }
  return out;
}

/** The studio's darker seams and cards as [direction, [across, along], darkening, softness]. */
export function studioFlags(o = DIAMOND_STUDIO) {
  return [...(o.flags ?? []), ...(o.rings ?? []).flatMap(ringCards), ...(o.cards ? scatter(o.cards) : [])];
}

/** A dark ring round the camera (the studio's +y) as cards end to end: radius and width in degrees. */
function ringCards({ radius, width, power, soft = 0.05 }) {
  const DEG = Math.PI / 180, n = Math.max(12, Math.ceil(radius * 1.2));
  const along = Math.sin(radius * DEG) * Math.tan(Math.PI / n) * 1.15, across = Math.sin((width / 2) * DEG);
  return Array.from({ length: n }, (_, i) => [fromAngles((i * 360) / n, 90 - radius), [along, across], power, soft]);
}

/**
 * Lights or cards placed by a small fixed random sequence (mulberry32), so the studio is the same
 * on every device: evenly over the sphere between two elevations, sizes and strengths in ranges.
 */
function scatter(q) {
  let seed = q.seed >>> 0;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lerp = ([lo, hi], t) => lo + t * (hi - lo);
  const sin = (deg) => Math.sin((deg * Math.PI) / 180);
  const out = [];
  for (let i = 0; i < q.count; i++) {
    const el = (Math.asin(lerp([sin(q.elevation[0]), sin(q.elevation[1])], rand())) * 180) / Math.PI;
    out.push([fromAngles(rand() * 360, el), [lerp(q.across, rand()), lerp(q.along, rand())], lerp(q.power, rand()), q.soft]);
  }
  return out;
}

/** The studio's walls, ceiling and table, drawn once into the stones' environment map. */
export const STUDIO_DOME = /* glsl */`
  uniform float top; uniform float horizon; uniform float ground;
  varying vec3 vDir;
  void main() {
    float y = normalize(vDir).y;
    float c = y > 0.0 ? mix(horizon, top, smoothstep(0.0, 0.9, y)) : mix(horizon, ground, smoothstep(0.0, 0.5, -y));
    gl_FragColor = vec4(vec3(c), 1.0);
  }`;

/**
 * One light or card of the studio, drawn as a small square facing the centre of the studio
 * (instanced: direction, half size, strength, softness each). Lights add to what is behind them;
 * with MULTIPLY defined, cards darken it.
 */
export const STUDIO_PIECE_VERTEX = /* glsl */`
  attribute vec3 dir; attribute vec2 size; attribute float power; attribute float soft;
  varying vec3 vDir; varying vec3 vD; varying vec3 vT; varying vec3 vU; varying vec2 vSize; varying float vPower; varying float vSoft;
  void main() {
    vec3 d = normalize(dir);
    vec3 t = abs(d.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), d));
    vec3 u = cross(d, t);
    // Wide enough to hold the piece: half sizes are sines of angles, the square is tangent to the studio.
    vec2 reach = tan(asin(min(size, vec2(0.95)))) * 1.08 + 0.002;
    vDir = 60.0 * (d + t * position.x * reach.x + u * position.y * reach.y);
    vD = d; vT = t; vU = u; vSize = size; vPower = power; vSoft = soft;
    gl_Position = projectionMatrix * viewMatrix * vec4(vDir, 1.0);
  }`;

export const STUDIO_PIECE_FRAGMENT = /* glsl */`
  varying vec3 vDir; varying vec3 vD; varying vec3 vT; varying vec3 vU; varying vec2 vSize; varying float vPower; varying float vSoft;
  void main() {
    vec3 v = normalize(vDir);
    // A rounded rectangle, as a softbox or a card is, softened at its edge.
    vec2 a = abs(vec2(dot(v, vT) / vSize.x, dot(v, vU) / vSize.y));
    a *= a; a *= a;
    float k = vPower * (1.0 - smoothstep(1.0 - vSoft, 1.0, sqrt(sqrt(a.x + a.y))));
    #ifdef MULTIPLY
      gl_FragColor = vec4(vec3(1.0 - k), 1.0);
    #else
      gl_FragColor = vec4(vec3(k), 1.0);
    #endif
  }`;
