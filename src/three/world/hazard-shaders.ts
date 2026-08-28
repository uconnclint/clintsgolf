/**
 * hazard-shaders.ts — GLSL building blocks shared by every hazard surface.
 *
 * OWNER: hazards workstream (water.ts and friends).
 *
 * Why raw ShaderMaterial instead of MeshStandardMaterial + onBeforeCompile:
 * water, ice and raked sand all need to *replace* the BRDF rather than tint it —
 * analytic sky reflection, Beer-Lambert absorption through a body of water,
 * anisotropic ice glint. Patching those into the standard shader would mean
 * fighting three's chunk order for very little gain. Instead we reproduce the
 * three pieces of the pipeline that must match the rest of the scene exactly:
 *
 *   1. LIGHTING UNITS. `diffuseLit()` is three's own physically-correct maths —
 *      `albedo / PI * (sunColour * NdotL + hemisphereIrradiance)` — with the
 *      light values read off the real lights in the scene at build time. If the
 *      sky workstream retunes the sun, the hazards follow.
 *   2. FOG. The scene fog blends ~15% at play distance. A surface that skipped
 *      it would read as too contrasty against the terrain sitting right next to
 *      it, which looks like a lighting bug rather than a fog bug.
 *   3. TONE MAP + OUTPUT COLOUR SPACE, in three's exact order
 *      (tonemapping -> colorspace -> fog), so the grade matches.
 *
 * Everything here is pure GLSL text; no module in this file touches the scene.
 */

/** Hash / noise / cell-noise toolkit. Cheap, stable, no texture fetches. */
export const NOISE_GLSL = /* glsl */ `
  #define HPI 3.141592653589793

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    return fract((p + p) * p);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
  }

  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i += 1) {
      s += a * vnoise(p);
      p = p * 2.03 + 17.31;
      a *= 0.5;
    }
    return s;
  }

  /** Worley/cellular noise. x = distance to nearest seed, y = second nearest. */
  vec2 worley(vec2 p) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float f1 = 8.0;
    float f2 = 8.0;
    for (int j = -1; j <= 1; j += 1) {
      for (int i = -1; i <= 1; i += 1) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = hash22(n + g);
        float d = length(g + o - f);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
      }
    }
    return vec2(f1, f2);
  }
`;

/**
 * FRAGMENT-ONLY chunk. `fwidth` is a derivative instruction and exists only in
 * the fragment stage — putting this in the shared noise block compiled fine for
 * every solid hazard (their vertex shaders do not include it) and silently took
 * the *water* material out of the build, because that one shares its noise with
 * the vertex stage for wave displacement. Symptom: ponds vanished entirely while
 * their banks kept drawing. Never add a derivative to a shared chunk.
 */
export const LOD_GLSL = /* glsl */ `
  /**
   * How much fine detail this pixel can resolve, 1 near / 0 far.
   *
   * At play framing one pixel covers roughly 0.01 world units, so anything
   * above ~25 cycles per unit lands below Nyquist and moires. Raked sand at 40
   * cycles produced textbook corrugated-iron banding, and a blade field at 58
   * turned its own finite-difference normal into white noise, which shaded half
   * the patch black. Multiply high-frequency terms by this.
   */
  float detailLod(vec3 P) {
    return 1.0 - smoothstep(0.007, 0.024, fwidth(P.x) + fwidth(P.y) * 0.5);
  }

`;

/**
 * Scene-lighting uniforms and the two helpers that consume them.
 *
 * `uSunColor` and `uHemiSky`/`uHemiGround` arrive pre-multiplied by their light
 * intensities so the shader never has to know three's intensity conventions.
 */
export const LIGHTING_GLSL = /* glsl */ `
  uniform vec3 uSunDir;      // unit vector pointing AT the sun
  uniform vec3 uSunColor;    // linear colour * intensity
  uniform vec3 uHemiSky;     // linear colour * intensity
  uniform vec3 uHemiGround;  // linear colour * intensity
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSunTint;
  uniform float uTime;
  uniform float uPlayClamp;
  uniform float uPixelCeil;

  /**
   * THE BALL'S CONTRAST BUDGET, for surfaces this layer draws ON TOP of the
   * fairway.
   *
   * The terrain workstream solved every play surface to a 4.5 : 1 luminance
   * budget and then this layer painted over it: measured on hole 12, terrain's
   * own sand rendered L = 0.199 and the sand sheet drawn above it rendered
   * L = 0.696 — a white ball at 1.41 : 1. Same story for rough (0.121 -> 0.276)
   * and for the Antarctic ice sheet (0.712, i.e. 1.38 : 1).
   *
   * uPlayClamp is deriveSurfacePalette().playClamp — the SAME number the
   * terrain shader enforces, read from the same derivation rather than
   * re-guessed here, so the two surfaces agree by construction. Applied to
   * ALBEDO, before lighting, and applied last so no multiplicative decoration
   * (rake contrast, blade grain, ice crack, frost) can push a fragment back
   * over it.
   *
   * Scaling, not per-channel clamping: a common divisor is an exposure change
   * and leaves hue and saturation exactly alone, which is the whole reason a
   * bunker at a tenth of its authored value is still a rich ochre and not mud.
   *
   * NOT applied to the cut-face SECTION. The ball cannot come to rest on a
   * vertical cross-section any more than it can rest on the soil strata beside
   * it — and terrain.ts pins those at 2.7x this ceiling for exactly the same
   * reason. The section is where the hazard gets to be beautiful.
   */
  vec3 clampPlay(vec3 albedo) {
    float luma = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    return albedo * min(1.0, uPlayClamp / max(luma, 1e-4));
  }

  /**
   * THE HARD GUARANTEE, and why an albedo ceiling is not one.
   *
   * clampPlay() expresses the ART relationship: it follows materials.ts, so a
   * palette change carries into the hazards for free. But it is a ceiling on
   * ALBEDO, and the review measures PIXELS, and between the two sit a
   * per-continent sun, a hemisphere fill, the surface normal, and ACES. Three
   * separate things proved that gap is not academic:
   *
   *   • a bunker facet turned toward the sun collects ~1.16x a flat one;
   *   • South America's key renders the same albedo 6% brighter than Africa's;
   *   • and, decisively, materials.ts's polar correction moved from 0.88 to 1.9
   *     while this work was in flight — a legitimate change for the terrain's
   *     own rig, which silently took this layer's Antarctic ice from 8.5 : 1 to
   *     4.4 : 1 without a line of hazard code changing.
   *
   * So the budget is also enforced where it is actually defined: on RADIANCE,
   * immediately before tone mapping. uPixelCeil is the radiance that maps to
   * the pixel ceiling, and tone mapping is monotonic and the same for every
   * hole, so one constant holds on all 140 of them no matter what the sun, the
   * palette or another workstream's constants are doing.
   *
   * Below the ceiling this is the identity, so every surface keeps all of its
   * modelling; only the very top of the range rolls off. Scaling all three
   * channels, as everywhere else, so hue and saturation come through untouched.
   */
  vec3 clampLit(vec3 lit) {
    float luma = dot(lit, vec3(0.2126, 0.7152, 0.0722));
    return lit * min(1.0, uPixelCeil / max(luma, 1e-4));
  }

  vec3 hemiIrradiance(vec3 N) {
    return mix(uHemiGround, uHemiSky, 0.5 + 0.5 * N.y);
  }

  vec3 diffuseLit(vec3 albedo, vec3 N) {
    float ndl = max(dot(N, uSunDir), 0.0);
    return albedo * (uSunColor * ndl + hemiIrradiance(N)) / HPI;
  }

  /**
   * Wrapped diffuse. The reference has no real-time lighting at all, and its
   * world layer holds together because nothing in it ever falls into a dark
   * hole. A plain N.L on a bank or a bunker wall drops to hemisphere-only and
   * reads as a black wedge; wrapping the terminator keeps the form while
   * staying inside that flat, graphic register.
   */
  vec3 wrapLit(vec3 albedo, vec3 N, float wrap) {
    float ndl = max((dot(N, uSunDir) + wrap) / (1.0 + wrap), 0.0);
    return albedo * (uSunColor * ndl + hemiIrradiance(N)) / HPI;
  }

  /** Trowbridge-Reitz specular, already multiplied by NdotL. */
  float ggxSpec(vec3 N, vec3 V, vec3 L, float rough) {
    vec3 H = normalize(V + L);
    float a = max(rough * rough, 0.0015);
    float a2 = a * a;
    float ndh = max(dot(N, H), 0.0);
    float ndl = max(dot(N, L), 0.0);
    float ndv = max(dot(N, V), 1e-4);
    float d = ndh * ndh * (a2 - 1.0) + 1.0;
    d = a2 / (HPI * d * d);
    float k = a * 0.5;
    float gv = ndv / (ndv * (1.0 - k) + k);
    float gl = ndl / (ndl * (1.0 - k) + k);
    return d * gv * gl / max(4.0 * ndv * ndl, 1e-4) * ndl;
  }

  /**
   * Analytic sky probe. Mirrors world/sky.ts exactly (same elevation band, same
   * two sun lobes) so a reflection in the water agrees with the sky above it.
   * This is what replaces a planar-reflection render target — see the note in
   * water-material.ts about why that trade is the right one here.
   */
  vec3 skyProbe(vec3 dir) {
    float e = clamp((dir.y + 0.30) / 0.56, 0.0, 1.0);
    vec3 c = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 1.0, e));
    float sd = max(dot(dir, uSunDir), 0.0);
    c += uSunTint * pow(sd, 6.0) * 0.22;
    c += uSunTint * pow(sd, 220.0) * 1.4;
    return c;
  }
`;

/**
 * Vertex-shader tail. Declares the varyings every hazard fragment shader wants
 * and the fog plumbing three expects. Callers set `transformed` (object space)
 * before including this.
 */
export const VERTEX_TAIL_GLSL = /* glsl */ `
  vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = worldPos.xyz;
  vec4 mvPosition = viewMatrix * worldPos;
  #include <fog_vertex>
  gl_Position = projectionMatrix * mvPosition;
`;

/**
 * Fragment-shader tail, in three's own chunk order. `outColor` must be a vec3
 * in linear space; alpha is passed separately so translucent decals can share it.
 */
export const FRAGMENT_TAIL_GLSL = /* glsl */ `
  gl_FragColor = vec4(outColor, outAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
`;
