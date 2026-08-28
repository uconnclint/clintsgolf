/**
 * backdrop-ranges.ts — the geometry kit the parallax backdrop is built from.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 *
 * THE IDEA
 * The 2D reference buys almost all of its depth with four hard-coded scroll
 * rates: 0x sky, 0.1x far mountains, 0.4x treeline, 1.0x play plane. We are in
 * 3D, so parallax is not a number we choose — it is a *distance* we choose. An
 * object at distance D moves across frame at `D_play / D` of the fairway's rate,
 * which means the reference's ratios translate directly into z positions and
 * come out physically exact and free:
 *
 *     play plane   z ~   0   D =  48   1.00x
 *     treeline     z = -72   D = 120   0.40x   <- the reference's 0.4 layer
 *     foothills    z = -105  D = 153   0.31x
 *     mid range    z = -190  D = 238   0.20x
 *     far range    z = -400  D = 448   0.11x   <- the reference's 0.1 layer
 *     sky dome     centred on the camera        0.00x
 *
 * Everything here is an unlit `ShaderMaterial`. That is deliberate and matches
 * ART_BRIEF 4.3: distance layers are *flat silhouettes shifted toward the sky
 * hue*, not lit surfaces. Lighting them would only pull them back toward the
 * foreground's contrast, which is the exact opposite of what atmosphere does.
 * Instead each band bakes its own haze amount, so the ladder from crisp fairway
 * to dissolved horizon is art-directable per layer rather than a single fog curve.
 */
import * as THREE from "three";
import { fbm1, fbm2, makeRandom, noise1, type FbmOptions } from "./backdrop-noise";
import { emitFlora, type FloraSpecies } from "./backdrop-flora";
import { linearColor } from "./sky-sun";

export interface BackdropPiece {
  object: THREE.Object3D;
  dispose: () => void;
}

/**
 * Shared tail of every backdrop fragment shader: haze hot-spot + output.
 *
 * Requires a `float hazeMix` (0..1) in scope — how much atmosphere sits between
 * the camera and this fragment.
 *
 * That scaling is not decoration, it is the whole point. In-scattered light is
 * proportional to the depth of air you are looking through, so a near-black
 * treeline 90 units away must pick up almost none of it while a range 470 units
 * away is half made of it. Adding the term flat, as the first pass did, dumped
 * the same additive cream onto the darkest surface in the frame — which on a
 * shadowed plain roughly TRIPLED its linear value and turned a deep green into
 * grey khaki. Every "why is my scene washed out" bug looks like this one.
 */
const GLOW_FRAG = /* glsl */ `
    // Every band brightens toward the same off-frame hot-spot the sky dome uses.
    // This is what welds the layers to the sky instead of leaving them looking
    // like cut-out cards standing in front of it.
    vec3 viewDir = normalize(vWorld - cameraPosition);
    float g = max(dot(viewDir, uGlowDir), 0.0);
    col += uGlow * pow(g, 3.0) * uGlowAmt * hazeMix;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
`;

/* ========================================================== ridge bands === */

const RIDGE_VERT = /* glsl */ `
  attribute float aRidge;
  attribute float aSlope;
  attribute float aJitter;
  varying float vRidge;
  varying float vSlope;
  varying float vJitter;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vRidge = aRidge;
    vSlope = aSlope;
    vJitter = aJitter;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const RIDGE_FRAG = /* glsl */ `
  uniform vec3 uBody;
  uniform vec3 uFoot;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uSnow;
  uniform vec3 uGlow;
  uniform vec3 uGlowDir;
  uniform float uGlowAmt;
  uniform float uFootDepth;
  uniform float uSunSide;
  uniform float uFacetSharp;
  uniform float uFacetAmt;
  uniform float uFacetDepth;
  uniform float uSnowLine;
  uniform float uSnowSoft;
  uniform float uCapDepth;
  uniform float uSnowAmt;
  uniform float uRimAmt;
  uniform float uRimWidth;
  uniform float uHazeMix;

  varying float vRidge;
  varying float vSlope;
  varying float vJitter;
  varying vec3 vWorld;

  void main() {
    // Distance below this column's own crest. Every effect below is a function
    // of it, which is what makes them follow the silhouette instead of cutting
    // horizontally across it.
    float below = max(vRidge - vWorld.y, 0.0);

    // Haze pools in the valleys and at the foot of the range. Real ranges are
    // hazier at the bottom than at the top; skipping this is the single most
    // common reason procedural mountains read as flat paper.
    vec3 col = mix(uBody, uFoot, smoothstep(0.0, uFootDepth, below));

    // Sun-facing facets. The band is a 2D silhouette, so "which way does this
    // face point" is entirely carried by the sign of the ridge slope: a flank
    // rising to the right presents its face to a sun on the left. Faded out with
    // depth so only the peaks facet and the body stays flat and graphic.
    float facing = smoothstep(-1.0, 1.0, vSlope * uSunSide * uFacetSharp);
    float facetMask = 1.0 - smoothstep(uFacetDepth * 0.15, uFacetDepth, below);
    col = mix(col, mix(uShade, uLit, facing), facetMask * uFacetAmt);

    // Snow caps: a constant-thickness ribbon hugging the crest, present only on
    // peaks that clear the snowline and tapering to nothing as a peak approaches
    // it, with a per-column jitter so the cap line is lumpy rather than ruled.
    float capT = clamp((vRidge - uSnowLine) / uSnowSoft, 0.0, 1.0);
    float capDepth = uCapDepth * capT * (0.55 + 0.9 * vJitter);
    float snow = capT * (1.0 - smoothstep(capDepth * 0.5, capDepth + 1e-4, below));
    col = mix(col, uSnow, clamp(snow, 0.0, 1.0) * uSnowAmt);

    // A thin backlit rim exactly on the crest — the hot-spot behind the range
    // spilling over the top edge.
    col += uGlow * (1.0 - smoothstep(0.0, uRimWidth, below)) * uRimAmt;

    float hazeMix = uHazeMix;
${GLOW_FRAG}
  }
`;

export interface RidgeColors {
  /** Silhouette colour AFTER haze has been applied. */
  body: number;
  /** Colour the band settles toward further down — haze pooling in the valleys. */
  foot: number;
  lit: number;
  shade: number;
  snow: number;
  glow: number;
}

export interface RidgeConfig {
  z: number;
  xStart: number;
  xEnd: number;
  samples: number;
  /** World y the ridge heights are measured from. */
  baseY: number;
  /** Fill down to here; anything below is hidden behind the plain or the slab. */
  floorY: number;
  minHeight: number;
  maxHeight: number;
  /** Noise cycles per world unit. Smaller = broader, calmer peaks. */
  frequency: number;
  seed: number;
  fbm?: FbmOptions;
  colors: RidgeColors;
  glowDir: THREE.Vector3;
  glowAmt: number;
  sunSide: number;
  footDepth: number;
  facetSharp: number;
  facetAmt: number;
  facetDepth: number;
  /** Height ABOVE baseY at which snow starts. Set above maxHeight to disable. */
  snowLine: number;
  snowSoft: number;
  capDepth: number;
  snowAmt: number;
  rimAmt: number;
  rimWidth: number;
  /** How much atmosphere sits in front of this band, 0..1. Scales in-scatter. */
  hazeMix: number;
}

export function buildRidgeBand(cfg: RidgeConfig): BackdropPiece {
  const n = Math.max(8, Math.floor(cfg.samples));
  const step = (cfg.xEnd - cfg.xStart) / n;

  // ---- 1. profile ---------------------------------------------------------
  const raw = new Float32Array(n + 1);
  for (let i = 0; i <= n; i += 1) {
    const x = cfg.xStart + i * step;
    raw[i] = fbm1(x * cfg.frequency, cfg.seed, cfg.fbm);
  }
  // Ridged fbm has no fixed output range — it clusters low and spikes rarely, so
  // a fixed remap would give one hole a dramatic skyline and the next a flat
  // smear. Normalising the sampled window guarantees every hole spends its full
  // height budget while staying completely deterministic.
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= n; i += 1) {
    if (raw[i] < lo) lo = raw[i];
    if (raw[i] > hi) hi = raw[i];
  }
  const span = Math.max(hi - lo, 1e-4);

  const height = new Float32Array(n + 1);
  for (let i = 0; i <= n; i += 1) {
    const t = (raw[i] - lo) / span;
    height[i] = cfg.baseY + cfg.minHeight + (cfg.maxHeight - cfg.minHeight) * t;
  }

  // ---- 2. mesh ------------------------------------------------------------
  const positions = new Float32Array((n + 1) * 2 * 3);
  const aRidge = new Float32Array((n + 1) * 2);
  const aSlope = new Float32Array((n + 1) * 2);
  const aJitter = new Float32Array((n + 1) * 2);

  for (let i = 0; i <= n; i += 1) {
    const x = cfg.xStart + i * step;
    const prev = height[Math.max(0, i - 1)];
    const next = height[Math.min(n, i + 1)];
    const slope = (next - prev) / (step * 2);
    const jitter = noise1(x * 0.7, cfg.seed + 991);

    const top = i * 6;
    positions[top] = x;
    positions[top + 1] = height[i];
    positions[top + 2] = cfg.z;
    positions[top + 3] = x;
    positions[top + 4] = cfg.floorY;
    positions[top + 5] = cfg.z;

    aRidge[i * 2] = height[i];
    aRidge[i * 2 + 1] = height[i];
    aSlope[i * 2] = slope;
    aSlope[i * 2 + 1] = slope;
    aJitter[i * 2] = jitter;
    aJitter[i * 2 + 1] = jitter;
  }

  const indices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aRidge", new THREE.BufferAttribute(aRidge, 1));
  geometry.setAttribute("aSlope", new THREE.BufferAttribute(aSlope, 1));
  geometry.setAttribute("aJitter", new THREE.BufferAttribute(aJitter, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uBody: { value: linearColor(cfg.colors.body) },
      uFoot: { value: linearColor(cfg.colors.foot) },
      uLit: { value: linearColor(cfg.colors.lit) },
      uShade: { value: linearColor(cfg.colors.shade) },
      uSnow: { value: linearColor(cfg.colors.snow) },
      uGlow: { value: linearColor(cfg.colors.glow) },
      uGlowDir: { value: cfg.glowDir.clone() },
      uGlowAmt: { value: cfg.glowAmt },
      uFootDepth: { value: cfg.footDepth },
      uSunSide: { value: cfg.sunSide },
      uFacetSharp: { value: cfg.facetSharp },
      uFacetAmt: { value: cfg.facetAmt },
      uFacetDepth: { value: cfg.facetDepth },
      uSnowLine: { value: cfg.baseY + cfg.snowLine },
      uSnowSoft: { value: cfg.snowSoft },
      uCapDepth: { value: cfg.capDepth },
      uSnowAmt: { value: cfg.snowAmt },
      uRimAmt: { value: cfg.rimAmt },
      uRimWidth: { value: cfg.rimWidth },
      uHazeMix: { value: cfg.hazeMix },
    },
    vertexShader: RIDGE_VERT,
    fragmentShader: RIDGE_FRAG,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `backdrop-ridge-${cfg.z.toFixed(0)}`;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  return {
    object: mesh,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ================================================================ plain === */

const PLAIN_VERT = /* glsl */ `
  attribute float aTone;
  varying float vTone;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vTone = aTone;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const PLAIN_FRAG = /* glsl */ `
  uniform vec3 uNear;
  uniform vec3 uFar;
  uniform vec3 uGlow;
  uniform vec3 uGlowDir;
  uniform float uGlowAmt;
  uniform float uNearZ;
  uniform float uFarZ;
  uniform float uToneZ;
  uniform float uToneAmt;
  varying float vTone;
  varying vec3 vWorld;

  void main() {
    // Haze by WORLD depth, not by camera distance: the plain must not change
    // colour as the camera pans along the hole.
    float t = smoothstep(uNearZ, uFarZ, -vWorld.z);
    vec3 col = mix(uNear, uFar, t);
    // Field-scale value variation, on its OWN short falloff rather than the haze
    // curve's. Hundreds of units of far ground land inside two percent of frame
    // height, so any value variation surviving out there compresses into
    // horizontal ripples that read as a shimmering lake behind the treeline.
    float toneFade = 1.0 - smoothstep(uNearZ, uToneZ, -vWorld.z);
    col *= 1.0 + (vTone - 0.5) * uToneAmt * toneFade;

    float hazeMix = t;
${GLOW_FRAG}
  }
`;

export interface PlainConfig {
  xStart: number;
  xEnd: number;
  cols: number;
  rows: number;
  nearZ: number;
  farZ: number;
  /** Height of the fairway surface at a world x — used to tuck the near edge away. */
  surfaceAt: (x: number) => number;
  /** Height the plain settles to once it is clear of the slab. */
  plainY: number;
  roll: number;
  seed: number;
  near: number;
  far: number;
  glow: number;
  glowDir: THREE.Vector3;
  glowAmt: number;
  toneAmt: number;
  /**
   * Depth scale of the haze ramp — NOT the mesh depth.
   *
   * This has to be tuned against the RIDGE BANDS' haze ladder, not chosen for
   * the plain alone. Wherever a low saddle in one range fails to cover the base
   * of the range behind it, a sliver of plain shows between them; if the plain
   * at 300 units is fully hazed while the range at 305 units is only a third
   * hazed, that sliver is a bright pale stripe along the horizon that reads as a
   * lake. Matching the curves makes the same sliver invisible.
   */
  hazeZ: number;
  /** Depth over which field-scale value variation fades out. Much shorter than hazeZ. */
  toneZ: number;
}

/**
 * Height of the distant plain. Exported so treelines and scatter can stand on it
 * instead of floating above it or sinking into it.
 */
export function makePlainHeight(cfg: PlainConfig): (x: number, z: number) => number {
  return (x: number, z: number): number => {
    const d = -z;
    // Near the slab the plain matches the authored fairway height (minus a hair,
    // so it is always hidden behind the slab's own back edge) and only becomes an
    // independent landscape further back. Without that blend you get a hard
    // horizontal line sitting behind the green on every hole with a dip in it.
    const blend = THREE.MathUtils.smoothstep(d, 4, 30);
    // Roll flattens out fast with distance. Past ~120 units the camera is looking
    // along this surface at a fraction of a degree and hundreds of units of depth
    // land inside two percent of frame height, so even half a unit of undulation
    // folds rows over each other into shimmering horizontal ripples along the
    // horizon. No amount of colour tuning fixes it — ground that far away has to
    // be geometrically flat to read as ground.
    const relief = 1 - THREE.MathUtils.smoothstep(d, 30, 120);
    const rolled = cfg.plainY + (fbm2(x * 0.011, z * 0.009, cfg.seed) - 0.5) * cfg.roll * relief;
    return THREE.MathUtils.lerp(cfg.surfaceAt(x) - 0.45, rolled, blend);
  };
}

export function buildPlain(cfg: PlainConfig): BackdropPiece {
  const heightAt = makePlainHeight(cfg);
  const cols = Math.max(2, Math.floor(cfg.cols));
  const rows = Math.max(2, Math.floor(cfg.rows));

  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const tone = new Float32Array((cols + 1) * (rows + 1));

  for (let r = 0; r <= rows; r += 1) {
    // Rows bunch up near the camera, where a world unit is worth many more
    // pixels. A uniform grid spends most of its triangles on ground that is 400
    // units away and three pixels tall.
    const rt = r / rows;
    const z = -(cfg.nearZ + (cfg.farZ - cfg.nearZ) * Math.pow(rt, 2.4));
    for (let c = 0; c <= cols; c += 1) {
      const x = cfg.xStart + ((cfg.xEnd - cfg.xStart) * c) / cols;
      const i = (r * (cols + 1) + c) * 3;
      positions[i] = x;
      positions[i + 1] = heightAt(x, z);
      positions[i + 2] = z;
      // Two scales: broad valley-sized value drift plus a field-sized break-up.
      // A single octave here reads as a gradient; two read as countryside.
      // Two scales, both tuned to the ~40-unit-deep sliver of plain that is
      // actually on screen: a broad valley-sized drift and a field-sized break-up.
      tone[r * (cols + 1) + c] =
        fbm2(x * 0.045, z * 0.05, cfg.seed + 77) * 0.55 +
        fbm2(x * 0.19, z * 0.16, cfg.seed + 233) * 0.45;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = a + (cols + 1);
      const e = d + 1;
      // Winding matters here and is easy to get backwards: rows run AWAY from
      // the camera (z decreasing), so `a, d, b` yields a downward normal and the
      // whole plain is back-face culled — invisible, while everything it was
      // supposed to occlude shows through. It looks like a shading bug, not a
      // topology one. `a, b, d` puts the normal up.
      indices.push(a, b, d, b, e, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aTone", new THREE.BufferAttribute(tone, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uNear: { value: linearColor(cfg.near) },
      uFar: { value: linearColor(cfg.far) },
      uGlow: { value: linearColor(cfg.glow) },
      uGlowDir: { value: cfg.glowDir.clone() },
      uGlowAmt: { value: cfg.glowAmt },
      uNearZ: { value: cfg.nearZ },
      uFarZ: { value: cfg.hazeZ },
      uToneZ: { value: cfg.toneZ },
      uToneAmt: { value: cfg.toneAmt },
    },
    vertexShader: PLAIN_VERT,
    fragmentShader: PLAIN_FRAG,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "backdrop-plain";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  return {
    object: mesh,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ============================================================= treeline === */

const TREE_VERT = /* glsl */ `
  attribute float aTone;
  attribute float aTip;
  varying float vTone;
  varying float vTip;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vTone = aTone;
    vTip = aTip;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const TREE_FRAG = /* glsl */ `
  uniform vec3 uBody;
  uniform vec3 uSnow;
  uniform vec3 uGlow;
  uniform vec3 uGlowDir;
  uniform float uGlowAmt;
  uniform float uToneAmt;
  uniform float uSnowAmt;
  uniform float uTipStart;
  uniform float uHazeMix;
  varying float vTone;
  varying float vTip;
  varying vec3 vWorld;

  void main() {
    vec3 col = uBody * (1.0 + (vTone - 0.5) * uToneAmt);
    col = mix(col, uSnow, smoothstep(uTipStart, 1.0, vTip) * uSnowAmt);
    float hazeMix = uHazeMix;
${GLOW_FRAG}
  }
`;

export interface TreeBandConfig {
  z: number;
  xStart: number;
  xEnd: number;
  count: number;
  /** Height of the ground this band stands on. */
  groundAt: (x: number, z: number) => number;
  /** What grows here. Driven off the hole's authored environment — see backdrop-flora.ts. */
  species: FloraSpecies;
  minHeight: number;
  maxHeight: number;
  /** Silhouette width as a fraction of height. */
  aspect: number;
  /** Depth jitter so a band is a thicket, not a picket fence. */
  zSpread: number;
  seed: number;
  body: number;
  snow: number;
  snowAmt: number;
  glow: number;
  glowDir: THREE.Vector3;
  glowAmt: number;
  toneAmt: number;
  /** How much atmosphere sits in front of this band, 0..1. Scales in-scatter. */
  hazeMix: number;
  /** Lighter copy nudged toward the light, drawn behind — the reference's pale ridge rim. */
  rim?: { color: number; offsetX: number; offsetY: number };
}

/**
 * A band of conifer silhouettes.
 *
 * Trees are flat, outline-free, same-colour triangles, exactly as in the
 * reference (ART_BRIEF 1.4): overlapping them reads as one continuous forest
 * silhouette rather than as individual trees, which is the whole point — the
 * treeline is a *shape*, not a collection of props.
 *
 * The `rim` copy is the one flourish: the same silhouette in a lighter tint,
 * nudged toward the light and pushed slightly further back so depth sorting puts
 * it behind, which produces the pale broken edge along the top of the forest
 * that the reference bakes into `s_treeline`. One extra draw call, and it is
 * most of what stops the band reading as a flat sticker.
 */
export function buildTreeBand(cfg: TreeBandConfig): BackdropPiece {
  const rand = makeRandom(cfg.seed >>> 0);
  const count = Math.max(0, Math.floor(cfg.count));

  const positions: number[] = [];
  const tones: number[] = [];
  const tips: number[] = [];

  /**
   * PLACEMENT: clustered, not stratified.
   *
   * Round 1: "stamped repeats in straight lines ... clustered rather than evenly
   * spaced." The previous scheme was a stratified stride jittered by 1.7 strata,
   * which cannot cluster — every plant is confined to its own slot, so the
   * spacing has a floor and the band reads as a picket fence however much each
   * plant is nudged.
   *
   * This draws candidates uniformly and accepts them against a low-frequency
   * density field, so plants pile up in stands and thin out between them, which
   * is what vegetation does. The bounded retry loop is what keeps it honest: the
   * band still gets its `count`, so density never becomes a lottery, and the
   * accept threshold is deliberately generous (0.24) so a thin patch is thin
   * rather than empty. A hole in a treeline is a hole you can see the sky
   * through.
   */
  const span = cfg.xEnd - cfg.xStart;
  const placed: number[] = [];
  for (let i = 0; i < count; i += 1) {
    let x = cfg.xStart + span * rand();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const density = fbm1(x * 0.075, cfg.seed + 61, { octaves: 2, gain: 0.6 });
      if (density > 0.24 + rand() * 0.5) break;
      x = cfg.xStart + span * rand();
    }
    placed.push(x);
  }

  for (let i = 0; i < count; i += 1) {
    const x = placed[i];
    const z = cfg.z + (rand() - 0.5) * cfg.zSpread;
    // Height is a NOISE FIELD along x times a per-tree roll, not a flat random.
    // Real vegetation grows in stands: mature blocks, then scrub, then mature
    // again. Independent per-plant heights average out into one ruled line at
    // this apparent size, which is the other half of the picket-fence look.
    const stand = 0.66 + 0.68 * fbm1(x * 0.055, cfg.seed + 5, { octaves: 2, gain: 0.55 });
    // ...and an explicit +/-25% per-plant roll on top of the stand field, which
    // is the figure the review asks for by name.
    const jitter = 0.75 + 0.5 * rand();
    const h = THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(cfg.minHeight, cfg.maxHeight, rand()) * stand * jitter,
      cfg.minHeight * 0.5,
      cfg.maxHeight * 1.4,
    );
    const w = h * cfg.aspect;
    // Vertical offset. Every plant standing exactly on the ground surface makes
    // the BASE line ruled even when the canopy is not, and on a band this
    // shallow the two lines are only a few pixels apart. Sinking each plant by
    // up to 9% of its own height also plants the front of a thicket lower than
    // the back, which is most of what makes it read as a thicket.
    const base = cfg.groundAt(x, z) - h * rand() * 0.09;
    const tone = rand();
    // Three silhouettes per species, chosen per plant — see backdrop-flora.ts.
    const variant = Math.floor(rand() * 3);

    emitFlora(cfg.species, h, w, rand, (ax, ay, bx, by, cx, cy) => {
      positions.push(x + ax, base + ay, z, x + bx, base + by, z, x + cx, base + cy, z);
      tones.push(tone, tone, tone);
      // `aTip` is simply normalised height within the plant, so the snow-cap
      // term in the shader works for every silhouette without each one having
      // to know about it.
      const t = (v: number) => THREE.MathUtils.clamp(v / h, 0, 1);
      tips.push(t(ay), t(by), t(cy));
    }, variant);
  }

  const makeMesh = (offsetX: number, offsetY: number, offsetZ: number, body: number, snowAmt: number) => {
    const geometry = new THREE.BufferGeometry();
    const pos = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      pos[i] = positions[i] + offsetX;
      pos[i + 1] = positions[i + 1] + offsetY;
      pos[i + 2] = positions[i + 2] + offsetZ;
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute("aTone", new THREE.BufferAttribute(new Float32Array(tones), 1));
    geometry.setAttribute("aTip", new THREE.BufferAttribute(new Float32Array(tips), 1));
    geometry.computeBoundingSphere();

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uBody: { value: linearColor(body) },
        uSnow: { value: linearColor(cfg.snow) },
        uGlow: { value: linearColor(cfg.glow) },
        uGlowDir: { value: cfg.glowDir.clone() },
        uGlowAmt: { value: cfg.glowAmt },
        uToneAmt: { value: cfg.toneAmt },
        uSnowAmt: { value: snowAmt },
        uTipStart: { value: 0.55 },
        uHazeMix: { value: cfg.hazeMix },
      },
      vertexShader: TREE_VERT,
      fragmentShader: TREE_FRAG,
      side: THREE.DoubleSide,
      fog: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return { mesh, geometry, material };
  };

  const group = new THREE.Group();
  group.name = `backdrop-trees-${cfg.z.toFixed(0)}`;
  const built: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = [];

  if (cfg.rim) {
    const rim = makeMesh(cfg.rim.offsetX, cfg.rim.offsetY, -0.8, cfg.rim.color, 0);
    rim.mesh.name = "backdrop-trees-rim";
    group.add(rim.mesh);
    built.push(rim);
  }
  const body = makeMesh(0, 0, 0, cfg.body, cfg.snowAmt);
  body.mesh.name = "backdrop-trees-body";
  group.add(body.mesh);
  built.push(body);

  group.matrixAutoUpdate = false;
  group.updateMatrix();

  return {
    object: group,
    dispose: () => {
      for (const b of built) {
        b.geometry.dispose();
        b.material.dispose();
      }
    },
  };
}
