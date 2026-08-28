/**
 * hazard-materials.ts — sand, ice and rough, plus the lighting rig they share.
 *
 * OWNER: hazards workstream.
 *
 * Each material shades two faces out of one draw call: the top sheet laid over
 * the authored terrain, and the cut-face section that shows the material's
 * thickness in the slab's cross-section (see hazard-geometry.ts for why the
 * geometry is built that way).
 *
 * Art-direction rule applied throughout: **value, not hue**. Every colour is
 * derived from `level.palette`, and depth reads come from lightness ramps and
 * crisp edges rather than from adding new hues or from soft blurs. That is the
 * discipline the reference wins on, and it is the easiest thing to lose when
 * writing procedural surfaces.
 */
import * as THREE from "three";
import type { CoursePalette } from "../../levels";
import { GLYPH_GLSL } from "./hazard-glyphs";
import {
  FRAGMENT_TAIL_GLSL,
  LIGHTING_GLSL,
  LOD_GLSL,
  NOISE_GLSL,
  VERTEX_TAIL_GLSL,
} from "./hazard-shaders";
import { deriveSurfacePalette } from "./materials";
import { colorOf, hexOf, relativeLuminance, setLuminance } from "./materials-luma";

/* ------------------------------------------------------------------ */
/* THE VALUE BUDGET                                                    */
/* ------------------------------------------------------------------ */

/**
 * Every hazard tone in this file now comes from `deriveSurfacePalette()`, the
 * same derivation the terrain shader uses.
 *
 * This file used to author its own: `palette.sand` lifted 16% toward white for
 * the bunker, a hard-coded `0xe4f6ff` for ice, `palette.ground` lifted 14% for
 * the pond bank. Every one of those was a reasonable colour chosen by eye, and
 * together they were the whole of the remaining contrast failure — the ball's
 * budget is a property of the FRAME, so it cannot be met by a file that decides
 * its own values, however carefully.
 *
 * The constants are already solved in materials.ts and are not re-derived here.
 * What this file still chooses is everything above the value: the ramps, the
 * relief, the specular character, and which of it lands on the play surface
 * versus in the cut face.
 */

/**
 * Luminance of the CUT-FACE SECTION, as a multiple of the play-surface clamp.
 *
 * The section is a vertical cross-section through the slab. Nothing rests on
 * it, so it is exempt from the ball's budget exactly the way terrain.ts's soil
 * strata are — and those are pinned at `ceil * 3.2`, i.e. 2.7x `playClamp`.
 * Sitting the hazard lenses in that same register is what keeps the bunker's
 * sand lens and the glacier's blue interior reading as the richest thing in the
 * frame while the surfaces the ball plays on stay quiet. If the section were
 * held to the play clamp too, the whole cross-section — "the money shot", per
 * hazard-geometry.ts — would go flat, and we would have traded the best part of
 * the layer for a number it never needed to satisfy.
 */
const SECTION_LUMA = 2.7;
/** The section's shaded/deep tone, same scale. */
const SECTION_DEEP_LUMA = 1.15;

/**
 * THIS LAYER'S SHARE OF materials.ts's PER-FRAGMENT PLAY CLAMP.
 *
 * `playClamp` is an ALBEDO ceiling solved against the terrain's own rig — three's
 * MeshStandardMaterial, its lights, its shadow pass. The hazards do not use that
 * rig; they replace the BRDF (see the header of hazard-shaders.ts for why), and
 * a replaced BRDF does not render an albedo to the same pixel. So adopting
 * `playClamp` as a literal is adopting the right idea with the wrong number, and
 * the difference is not academic: measured on hole 12, a fragment at exactly
 * `playClamp` came out of this shader at pixel L = 0.194, which is 4.14 : 1 —
 * a fail, from a constant that exists to prevent fails.
 *
 * Solved back from a measured frame, which is the procedure materials.ts
 * documents for its own constants:
 *
 *   • A white ball is not white on screen; it measures L = 0.96. The pixel
 *     ceiling for 4.5 : 1 against it is 1.01 / 4.5 - 0.05 = **0.1744**.
 *   • The brightest response measured across the verification set is hole 12
 *     (Africa): albedo 0.165 -> pixel 0.194, a gain of 1.18. Antarctica's weak
 *     sun renders the same albedo at 0.70, so Africa is the worst case and is
 *     what this is solved against.
 *   • 0.170 / 1.18 = 0.144 albedo, and 0.144 / 0.165 = **0.87**.
 *
 * Kept as a fraction of `playClamp` rather than as an absolute so the polar
 * correction materials.ts applies still comes through: on Antarctica this lands
 * at 0.127 albedo, which also clears 4.5 : 1 against the ORANGE polar ball
 * (L = 0.742, ceiling 0.126 pixel) with room to spare.
 *
 * If the hazard lighting model changes materially, re-measure. The arithmetic
 * above is the procedure, not the answer.
 */
const HAZARD_CLAMP_FRACTION = 0.79;

/** The albedo ceiling every play surface in this file answers to. */
const playCeil = (surface: { playClamp: number }): number =>
  surface.playClamp * HAZARD_CLAMP_FRACTION;

/**
 * RADIANCE that tone-maps to the pixel ceiling — the hard guarantee behind the
 * albedo ceiling. See `clampLit` in hazard-shaders.ts for why both exist.
 *
 * Solved by measurement, not by inverting three's ACES fit: the clamp was set
 * to a trial value, the worst fragment of every hazard surface on eight holes
 * spanning all seven continents was measured, and the constant was scaled by
 * the ratio to the target. Tone mapping is monotonic and identical on every
 * hole, so one number holds everywhere — that is the whole reason for enforcing
 * the budget here rather than on albedo.
 *
 * Target pixel is 0.170, against the ceiling of 0.1744 that 4.5 : 1 under a
 * ball measuring L = 0.96 actually implies. The margin is for the fact that a
 * reviewer samples a PNG, not a float buffer.
 *
 * Bracketed rather than guessed. At 0.125 the worst 99th-percentile fragment
 * across eight holes measured 4.75 : 1 — safe, but a fifth of a stop of
 * hazard contrast spent for nothing. At 0.14 the same fragment (the pond bank
 * on hole 85, the brightest rig in the set) measured 4.30 : 1 — a fail. 0.13
 * lands it at about 4.6 : 1, which is the margin the target asks for and no
 * more: brightness the ball does not need belongs to the hazards.
 */
const PIXEL_CEIL_RADIANCE = 0.13;

/**
 * ...and the polar correction on it, because the polar BALL is a different ball.
 *
 * Antarctica ships an orange ball (`0xffe9d0`, rendering as (249, 220, 172)),
 * which is the review's own answer to "white ball, white ice, white sky". It is
 * a genuinely better ball there — but it is also DARKER than a white one:
 * L = 0.743 against 0.96, so the surface ceiling that buys 4.5 : 1 under it is
 * 0.126 rather than 0.174. A polar hole tuned to the white-ball ceiling ships
 * its pond bank at 3.93 : 1 under the ball it actually uses.
 *
 * Measured: radiance 0.13 renders to pixel 0.152, and 0.126 / 0.152 = 0.83.
 * Driven off `surface.polar` rather than off the continent id, so an
 * Alpine ice patch on hole 66 — which is played with the white ball — keeps
 * the white-ball ceiling and stays a confident mid-tone.
 */
const polarPixelCeil = (polar: number): number =>
  PIXEL_CEIL_RADIANCE * THREE.MathUtils.lerp(1, 0.83, polar);

/** Rescale a colour to an exact relative luminance, in artist sRGB. */
const atLuma = (c: THREE.Color, target: number): THREE.Color =>
  colorOf(setLuminance(hexOf(c), target));

/** Blend two derived tones, then pin the result's luminance. */
const mixAt = (a: THREE.Color, b: THREE.Color, t: number, target: number): THREE.Color =>
  atLuma(a.clone().lerp(b, t), target);

/* ------------------------------------------------------------------ */
/* THE HUE BUDGET — the channel this layer had not spent                */
/* ------------------------------------------------------------------ */

/**
 * HOW FAR THE ICE HAZARD'S HUE IS ROTATED OFF THE WALKABLE SHELF, in degrees.
 *
 * ## The measurement this exists to fix
 *
 * Isolated by layer diff with a 3 px erosion — the ice sheet ALONE, with its
 * own cut-face section hidden, which is the distinction that matters here
 * (`setLayerVisible('water', false)` hides ponds, banks, rough and sections
 * too, and on hole 125 the pond outweighs the ice sheet ten to one in the
 * mask). Sampled against the walkable shelf immediately AROUND the hazard
 * rather than under the ball, since that is the pair a child actually compares:
 *
 * | surface | L | hue |
 * |---|---|---|
 * | walkable shelf, beside the hazard | 0.299 | 192.5 deg |
 * | ice hazard, top sheet | 0.039 | 210.4 deg |
 *
 * So the VALUE break was already there — 3.8 : 1 on hole 133 and 4.8 : 1 on
 * 125, both over the review's 3 : 1 floor. What was not there was any hue
 * break: **17.9 degrees**, which is inside the range two patches of the SAME
 * material differ by under different light.
 *
 * And a value break alone is exactly the signal a classroom loses. Under the
 * review's glare model (gain 0.72, veiling offset +46) the same pair measured
 * **2.6 : 1** — below the 3 : 1 accessibility floor — because a veiling term
 * compresses the dark end of the scale hardest and the hazard lives at the dark
 * end by construction. That same transform is a gain and an offset applied to
 * all three channels, which leaves the hue ANGLE exactly where it was. Hue is
 * the one channel that comes through a washed-out screen intact, and it was the
 * one channel this surface was not spending.
 *
 * ## Why the rotation goes toward violet-blue, and not toward green
 *
 * The obvious direction is the other one. The shelf renders at 192; going down
 * from the sheet's 210 crosses THROUGH the shelf's own hue on the way, so a
 * small negative rotation makes the problem worse before it makes it better,
 * and only past about -55 does the gap reopen. -68 was built and captured: it
 * lands a vivid emerald on the play line. On an ice shelf that reads as moss,
 * and — worse for a K-4 game — green is the colour every other game in the
 * genre uses for SAFE. A hazard that reads "go" is a legibility loss even at 55
 * degrees of separation. Rejected on the frame, not on the number.
 *
 * +40 lands the rendered sheet at **238.7 deg**: a deep ultramarine, which is
 * both the honest colour of thick glacier ice seen into and unmistakably cold.
 * Measured separations on hole 133 at that angle:
 *
 * | against | hue gap |
 * |---|---|
 * | walkable shelf (192.5) | **45 deg** |
 * | the pond on the same hole (208) | 31 deg |
 * | warm strata under the slab (28) | 149 deg |
 *
 * 45 degrees, not the 60 the brief asked for, and that shortfall is real: 60 is
 * not reachable in this frame. Past about +55 the sheet arrives at the hue of
 * the backdrop ridge and the purple range behind it (252.9 and 254.5, measured
 * at L 0.010 and L 0.035 — the same value register the hazard has to live in),
 * which is round 2's blue-backdrop-band mistake with the colours swapped. The
 * frame has the shelf on one side of the hazard's hue and the backdrop on the
 * other, and 45 degrees is the widest gap that clears both.
 *
 * Applied as a fraction of `surface.polar` rather than switched on a continent
 * id, exactly as `polarPixelCeil` is, so a future alpine ice patch played with
 * the white ball over a green fairway keeps the blue it has now.
 */
const ICE_HAZARD_HUE_SHIFT = 40;

/**
 * ...and the chroma that has to come with it.
 *
 * A near-white hemisphere ambient adds a neutral term the palette cannot see,
 * and at the value an ice hazard is held to it flattens the surface toward
 * slate — materials.ts documents the same effect on the walkable ice and has to
 * correct for it there too. A rotation the ambient washes out is a rotation
 * that was not made.
 *
 * Measured: at x1.0 the rotated sheet renders chroma 0.32, at x1.3 it renders
 * **0.56**, against 0.31 before this change. That near-doubling is what carries
 * the hue through the glare model, which subtracts chroma as well as contrast —
 * the same sheet measures 0.39 chroma once veiled, still comfortably clear of
 * the shelf's 0.27.
 */
const ICE_HAZARD_CHROMA = 1.3;

const hslScratch = { h: 0, s: 0, l: 0 };

/**
 * Rotate a derived ice tone onto the hazard's own hue, at its original
 * luminance.
 *
 * Luminance is re-pinned AFTERWARDS and that is not optional: HSL lightness is
 * not relative luminance, so rotating 68 degrees at fixed HSL lightness moves
 * the rendered value by a third of a stop and would quietly re-open the ball's
 * contrast budget that the rest of this file is spending so carefully.
 *
 * Done here rather than in `deriveSurfacePalette()` because `iceLit` / `iceDeep`
 * have a second consumer: terrain.ts tints its own skin with them where a
 * hazard span crosses the fairway. That tint is the feather the sheet tucks
 * into, and it should stay in the shelf's family — the hazard is the thing
 * changing colour, not the ground around it.
 */
const castHazard = (c: THREE.Color, polar: number): THREE.Color => {
  if (polar <= 1e-4) return c.clone();
  const target = relativeLuminance(hexOf(c));
  const out = c.clone();
  out.getHSL(hslScratch, THREE.SRGBColorSpace);
  out.setHSL(
    (hslScratch.h + (ICE_HAZARD_HUE_SHIFT / 360) * polar + 1) % 1,
    THREE.MathUtils.clamp(
      hslScratch.s * THREE.MathUtils.lerp(1, ICE_HAZARD_CHROMA, polar),
      0,
      1,
    ),
    hslScratch.l,
    THREE.SRGBColorSpace,
  );
  return atLuma(out, target);
};

/** Scene lighting, sampled from the real lights so hazards never drift from the sky. */
export interface LightingRig {
  sunDir: THREE.Vector3;
  /** Linear colour already multiplied by intensity. */
  sunColor: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  sunTint: THREE.Color;
  /** The light itself, so `update()` can track it if the sky rig moves it. */
  light: THREE.DirectionalLight | null;
}

/**
 * Read the sun and hemisphere light out of the scene. Falls back to the values
 * world/sky.ts ships with, so a hazard still lights correctly if it is ever
 * built before the sky (or in a test harness with no lights at all).
 */
export function readLightingRig(scene: THREE.Scene, palette: CoursePalette): LightingRig {
  // Held in an object because TypeScript's control-flow analysis cannot see
  // through the traverse callback and would narrow plain `let`s back to null.
  const found: { sun: THREE.DirectionalLight | null; hemi: THREE.HemisphereLight | null } = {
    sun: null,
    hemi: null,
  };
  scene.traverse((object) => {
    if (!found.sun && (object as THREE.DirectionalLight).isDirectionalLight) {
      found.sun = object as THREE.DirectionalLight;
    }
    if (!found.hemi && (object as THREE.HemisphereLight).isHemisphereLight) {
      found.hemi = object as THREE.HemisphereLight;
    }
  });

  const sunLight = found.sun;
  const hemiLight = found.hemi;

  const sunColor = sunLight
    ? sunLight.color.clone().multiplyScalar(sunLight.intensity)
    : new THREE.Color(0xfff4dd).multiplyScalar(3.1);
  const hemiSky = hemiLight
    ? hemiLight.color.clone().multiplyScalar(hemiLight.intensity)
    : new THREE.Color(palette.skyTop).multiplyScalar(1.15);
  const hemiGround = hemiLight
    ? hemiLight.groundColor.clone().multiplyScalar(hemiLight.intensity)
    : new THREE.Color(palette.soil).multiplyScalar(1.15);

  return {
    sunDir: sunDirectionOf(sunLight),
    sunColor,
    hemiSky,
    hemiGround,
    skyTop: new THREE.Color(palette.skyTop),
    skyHorizon: new THREE.Color(palette.skyBottom),
    sunTint: new THREE.Color(0xfff2d0),
    light: sunLight,
  };
}

/** Unit vector pointing at the sun, in world space. */
export function sunDirectionOf(light: THREE.DirectionalLight | null): THREE.Vector3 {
  if (!light) return new THREE.Vector3(-0.45, 0.78, 0.44).normalize();
  const dir = new THREE.Vector3().subVectors(light.position, light.target.position);
  if (dir.lengthSq() < 1e-6) return new THREE.Vector3(-0.45, 0.78, 0.44).normalize();
  return dir.normalize();
}

/**
 * The uniform block every hazard material starts from, fog included.
 *
 * `playClamp` defaults to 1 — i.e. no clamp — because water is genuinely exempt
 * (the ball cannot come to rest on it; entering it teleports the ball back) and
 * a pond darkened to satisfy a budget it is not subject to would be a pure
 * loss. Every material the ball CAN land on passes the real number.
 */
export function rigUniforms(
  rig: LightingRig,
  playClamp = 1,
  pixelCeil = PIXEL_CEIL_RADIANCE,
): Record<string, THREE.IUniform> {
  return {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uPlayClamp: { value: playClamp },
    uPixelCeil: { value: pixelCeil },
    uSunDir: { value: rig.sunDir.clone() },
    uSunColor: { value: rig.sunColor.clone() },
    uHemiSky: { value: rig.hemiSky.clone() },
    uHemiGround: { value: rig.hemiGround.clone() },
    uSkyTop: { value: rig.skyTop.clone() },
    uSkyHorizon: { value: rig.skyHorizon.clone() },
    uSunTint: { value: rig.sunTint.clone() },
    uTime: { value: 0 },
  };
}

/** Shared vertex program: hazards never displace except in water-material.ts. */
const SOLID_VERT = /* glsl */ `
  attribute float aFace;
  attribute float aU;
  attribute float aShore;
  attribute float aTerrY;
  attribute float aTopY;
  attribute float aBotY;
  attribute float aDepthT;

  varying float vFace;
  varying float vU;
  varying float vShore;
  varying float vTerrY;
  varying float vTopY;
  varying float vBotY;
  varying float vDepthT;
  varying vec3 vWorldPos;
  varying vec3 vNormal;

  #include <fog_pars_vertex>

  void main() {
    vFace = aFace;
    vU = aU;
    vShore = aShore;
    vTerrY = aTerrY;
    vTopY = aTopY;
    vBotY = aBotY;
    vDepthT = aDepthT;
    vNormal = normal;
    vec3 transformed = position;
    ${VERTEX_TAIL_GLSL}
  }
`;

const SOLID_VARYINGS = /* glsl */ `
  varying float vFace;
  varying float vU;
  varying float vShore;
  varying float vTerrY;
  varying float vTopY;
  varying float vBotY;
  varying float vDepthT;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  #include <fog_pars_fragment>
`;

function solidMaterial(
  name: string,
  fragBody: string,
  uniforms: Record<string, THREE.IUniform>,
): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SOLID_VERT,
    fragmentShader: /* glsl */ `
      ${SOLID_VARYINGS}
      ${NOISE_GLSL}
      ${LOD_GLSL}
      ${LIGHTING_GLSL}
      ${fragBody}
    `,
    fog: true,
    side: THREE.DoubleSide,
  });
  // A depth nudge toward the camera. The hazard sheet sits only a couple of
  // centimetres above the terrain it replaces, and near the hazard's outer edge
  // the two surfaces cross; without this they shimmer along that seam.
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  material.customProgramCacheKey = () => name;
  return material;
}

// ---------------------------------------------------------------------------
// SAND
// ---------------------------------------------------------------------------

/**
 * The bunker cannot be a real hole in the ground — the ball rolls on the
 * authored heightfield, so a sunken surface would leave it floating.
 *
 * ## Why the first version read as a raised cream plateau
 *
 * A critic scored our bunkers as "raised cream plateaus rather than pits", and
 * both halves of that phrase were the same defect. Sand rendered at L = 0.696
 * against a fairway at L = 0.153, and **the eye reads the lighter mass as the
 * nearer and higher one**. No amount of rake detail argues a viewer out of a
 * value cue that strong: a patch four times brighter than the ground around it
 * is a plateau, whatever is drawn on it.
 *
 * So the pit is now built the way an illustrator builds one, out of three
 * relationships rather than out of geometry we are not allowed to have:
 *
 *  1. **The dish is darker than the fairway**, not lighter. Landing sand on the
 *     value budget does this for free — it is the single change that flips the
 *     read from "mound" to "hole".
 *  2. **An asymmetric shadow crescent**, thrown from whichever lip is on the
 *     sun's side down into the bowl, with the opposite inner wall in full light.
 *     Symmetric shading reads as a dome; asymmetric shading is what says
 *     "concave" — and the side it falls on is derived from `uSunDir` so it stays
 *     correct across seven continents' sun positions.
 *  3. **A continuous occlusion line hugging the outline**, so the boundary reads
 *     as an edge you fall over rather than a colour change.
 *
 * ## Why it reads as SLOW
 *
 * A child cannot infer friction 510 from a colour. What they can read is
 * texture: deep rake troughs with real shadow in them, a coarse grain, and a
 * total absence of gloss. The relief is carried by the NORMAL, not by albedo —
 * a strong colour stripe reads as corrugated iron — and the rake now bites
 * about twice as hard as it did, which is affordable precisely because it costs
 * nothing in luminance.
 */
const SAND_FRAG = /* glsl */ `
  uniform vec3 uSand;
  uniform vec3 uSandShade;
  uniform vec3 uSandLip;
  uniform vec3 uSandDamp;
  uniform vec3 uSandLens;
  uniform vec3 uSandLensDeep;
  uniform vec3 uSoil;

  void main() {
    vec3 P = vWorldPos;
    vec3 V = normalize(cameraPosition - P);
    vec3 L = uSunDir;
    vec3 outColor;
    float outAlpha = 1.0;
    float bowl = 1.0 - vShore;   // 1 in the middle of the bunker, 0 at the lip

    if (vFace < 0.5) {
      // ---- raked top ------------------------------------------------------
      // Rake arcs: a straight comb bent slightly through z so it reads as swept
      // by hand rather than printed.
      float lod = detailLod(P);
      float sweep = P.x + 0.055 * sin(P.z * 1.15 + P.x * 0.6);
      float rake = sin(sweep * 9.5);
      float rakeAmp = smoothstep(0.0, 0.4, bowl);
      float grain = (fbm(P.xz * 11.0) - 0.5) * (0.35 + 0.65 * lod);

      vec3 N = normalize(vec3(
        -cos(sweep * 9.5) * 0.40 * rakeAmp - grain * 0.22,
        1.0,
        -grain * 0.16
      ));

      // The raised lip, read straight off the geometry: aTopY - aTerrY is the
      // profile's own lift, so the shader never has to duplicate the numbers
      // water.ts picked. ~0.02 in the dish, ~0.095 on the rim.
      float lift = vTopY - vTerrY;
      float lipT = smoothstep(0.030, 0.078, lift);

      // --- the pit, in light rather than in geometry -----------------------
      // Which end of the bunker this fragment is on, and whether that end is
      // the one the sun is behind. +1 = sun side (its own lip throws a shadow
      // down into the bowl), -1 = far side (that inner wall faces the sun).
      // Smoothed rather than a hard sign() so a high sun fades the effect out
      // instead of flipping it, and read off uSunDir so it stays correct on all
      // seven continents rather than being baked for one sun position.
      float endSide = clamp((vU - 0.5) * 6.0, -1.0, 1.0);
      float sunSide = endSide * clamp(uSunDir.x * 3.0, -1.0, 1.0);
      float innerWall = smoothstep(0.34, 0.92, vShore) * (1.0 - lipT);

      // EVERY tonal move happens in ALBEDO, above the clamp, so that the clamp
      // is a hard guarantee rather than an approximation. Nothing below it may
      // brighten a fragment — an earlier version put the sunlit inner wall in
      // as a x1.16 on the shaded colour and quietly pushed the brightest sand
      // 16% past a ceiling the rest of the file was carefully respecting.
      vec3 albedo = mix(uSandShade, uSand, 0.62 + 0.14 * rake + grain * 0.3);
      // Dry, wind-blown sand piles ON the lip and catches the light: this is
      // the brightest sand anywhere and it sits exactly on the ceiling, which
      // is the headroom materials.ts left by pinning sandLit below playClamp.
      albedo = mix(albedo, uSandLip, lipT * 0.85);
      // The lit inner wall reaches for the same tone; the shadowed one falls
      // away toward damp sand. Together they are the concavity.
      albedo = mix(albedo, uSandLip, max(-sunSide, 0.0) * innerWall * 0.5);
      albedo = mix(albedo, uSandDamp, max(sunSide, 0.0) * innerWall * 0.75);
      albedo = mix(albedo, uSandDamp, smoothstep(0.35, 1.0, bowl) * 0.3);

      albedo = clampPlay(albedo);
      outColor = wrapLit(albedo, N, 0.35);

      // Below the clamp: darkening only.
      // Continuous occlusion line hugging the outline, just INSIDE the lip, so
      // the boundary reads as an edge you fall over rather than a change of
      // paint. Kept off the lip itself — shading the rim as well would flatten
      // the whole thing back into a disc.
      outColor *= 1.0 - smoothstep(0.50, 0.86, vShore) * (1.0 - lipT) * 0.42;
      // A hard contour where the sheet tucks back into the fairway. This runs
      // the WHOLE perimeter, including the parts that curve away through z that
      // vShore knows nothing about (it is a coordinate in x only), so the
      // bunker gets a closed outline instead of two shaded ends. A crisp dark
      // contour is the reference's own way of saying "this is cut into the
      // ground", and it costs nothing but a darkening.
      outColor *= 1.0 - (1.0 - smoothstep(0.006, 0.028, lift)) * 0.38;
      // Rake troughs hold real shadow. This is the "slow" cue: a child cannot
      // read friction 510 off a colour, but they can read it off texture.
      outColor *= 0.86 + 0.14 * smoothstep(-0.7, 0.7, rake);
      outColor = clampLit(outColor);
    } else {
      // ---- sand lens in section -------------------------------------------
      // Exempt from the play clamp and deliberately the brightest thing the
      // bunker owns: a thick, warm lens of ochre cutting through the strata is
      // the clearest possible statement that the sand has DEPTH, which is the
      // other half of "this is a pit".
      float t = vDepthT;
      vec3 albedo = mix(uSandLens, uSandLensDeep, smoothstep(0.25, 1.0, t));
      // Bedding lines: thin, irregular, closely-related values — the same
      // geological language as the soil strata they sit inside.
      float bed = vnoise(vec2(P.x * 3.1, P.y * 26.0));
      albedo *= 0.94 + 0.12 * step(0.55, bed);
      float peb = vnoise(vec2(P.x * 90.0, P.y * 90.0));
      albedo = mix(albedo, uSoil, smoothstep(0.94, 0.995, peb) * 0.45);

      vec3 N = vec3(0.0, 0.0, 1.0);
      outColor = wrapLit(albedo, N, 0.5);
      // Bright rim right under the surface, damp contact against the soil.
      outColor *= 1.0 + smoothstep(0.12, 0.0, t) * 0.26;
      outColor *= 1.0 - smoothstep(0.8, 1.0, t) * 0.3;
    }

    ${FRAGMENT_TAIL_GLSL}
  }
`;

export function createSandMaterial(palette: CoursePalette, rig: LightingRig): THREE.ShaderMaterial {
  const surface = deriveSurfacePalette(palette);
  // THE INTERNAL RANGE IS THE WHOLE POINT.
  //
  // materials.ts pins `sandLit` at 0.9 of the play ceiling rather than on it,
  // and says so explicitly: sand is "the lightest thing the ball is ever
  // allowed to sit on". That gap is not slack, it is the budget for modelling —
  // the dish sits at and below `sandLit`, the dry lip reaches all the way up to
  // `playClamp`, and the resulting 2.3 : 1 range inside one bunker is what
  // draws a pit. A single flat tone at any value is a disc.
  const ceil = playCeil(surface);
  return solidMaterial("golf-hazard-sand-v3", SAND_FRAG, {
    ...rigUniforms(rig, ceil, polarPixelCeil(surface.polar)),
    uSand: { value: surface.sandLit.clone() },
    uSandShade: { value: mixAt(surface.sandLit, surface.sandDeep, 0.55, ceil * 0.5) },
    uSandLip: { value: atLuma(surface.sandLit, ceil) },
    uSandDamp: { value: surface.sandDeep.clone() },
    // Section tones. The sand lens gets MORE than the shared section value, and
    // it is the one place in this file that asks for an exception: pinned at
    // SECTION_LUMA it rendered L = 0.086, which is exactly where the soil strata
    // beside it render, so the lens vanished into the cut face and the bunker
    // lost the one cue that says it has DEPTH. A bunker in section is genuinely
    // much paler than the ground it is cut into. Nothing rests on a vertical
    // face, so the only cost is that the cross-section gets more interesting.
    uSandLens: { value: atLuma(surface.sandLit, surface.playClamp * SECTION_LUMA * 1.5) },
    uSandLensDeep: {
      value: atLuma(surface.sandDeep, surface.playClamp * SECTION_DEEP_LUMA),
    },
    uSoil: { value: surface.soilDeep.clone() },
  });
}

// ---------------------------------------------------------------------------
// ICE
// ---------------------------------------------------------------------------

/**
 * Ice carries a gameplay contract, not just a look: friction on ice is 25
 * against 150 on fairway, so a ball that skates across it must have looked
 * skate-able beforehand or the mechanic feels arbitrary.
 *
 * ## The version that had to be thrown away, and why
 *
 * The old sheet chased "slippery" the physical way — Fresnel-weighted sky
 * reflection at 0.8, a GGX lobe at 2.6x, a travelling white sheen — and it
 * worked, in the sense that it looked like polished ice. It also rendered at
 * L = 0.712 on hole 125, which is **1.38 : 1 under a white ball and 1.03 : 1
 * under the orange one**: the ball was, measurably, invisible. And the reason
 * was structural rather than a matter of degree. At a 4-degree camera pitch the
 * Fresnel term is near 1 across the whole sheet, and what a mirror at that angle
 * reflects is the sky just above the horizon — which on a polar hole is
 * `#f4fbff`. The sheet was not bright because it was authored bright; it was
 * bright because it was a mirror pointed at a white sky.
 *
 * ## What replaces it: a DARK polish, not a bright one
 *
 * The insight the old version missed is that gloss is a matter of CONTRAST, not
 * of level. Wet asphalt at night reads as unmistakably slippery and is one of
 * the darkest things in the frame. So the sheet is now a confident mid-tone
 * glacier blue — the value materials.ts already solved for it — and the entire
 * "slippery" read is carried by high-contrast structure INSIDE that budget:
 *
 *  - **Stretched highlights.** The specular lobe is squashed hard in z and
 *    stretched in x, which is what a polished plane does at a grazing angle and
 *    what an illustrator draws as a long thin slash. Anisotropy costs no
 *    luminance; it is a shape, not a level.
 *  - **A hard-edged sky reflection with a floor.** The reflection is kept, and
 *    it still tracks the real sky, but it is exposed down to the sheet's own
 *    band and thresholded so it lands as distinct bright ribbons separated by
 *    dark ice rather than as a uniform wash. Ribbon-and-gap reads as reflective;
 *    a wash reads as matte white snow, which is the opposite signal.
 *  - **Crack network at full contrast.** Fractures are the one thing on the
 *    sheet allowed near the top of the band, because they are lines a few pixels
 *    wide and they say "hard, brittle, no grip" better than any highlight.
 *  - **Frost only at the rim**, so the middle stays visibly slick — and frost is
 *    now the DARKEST-textured part rather than the brightest, since dry snow on
 *    ice is what you get traction on.
 *
 * The section keeps everything it had. Nothing rests on a vertical cross-section,
 * so the glacier's interior, its trapped bubbles and its light piping are
 * exempt — and they are the brightest, most saturated ice in the frame, which is
 * where that budget belongs.
 *
 * ## What that version still did not do: say WHERE the ice is
 *
 * Everything above is about making one patch of ice look like ice. It left the
 * separate question of telling that patch apart from the sheet of walkable ice
 * it is cut into, and measured, the sheet was carrying that on a single channel:
 * 3.8-4.8 : 1 in value, **17.9 degrees** in hue, and nothing else. Value alone
 * is the channel a classroom takes away — the same pair measures 2.6 : 1 through
 * the review's glare model. So the sheet now spends two more:
 *
 *  - **Hue.** See ICE_HAZARD_HUE_SHIFT. The hazard is rotated 40 degrees off the
 *    derivation the shelf shares, landing at a deep ultramarine 45 degrees from
 *    the ground it sits in. Hue is unaffected by a veiling term, so it is the
 *    channel that survives the washed-out screen.
 *  - **Shape.** A closed dark contour hugging the whole perimeter, which is the
 *    device the bunker already uses and the most reliable legibility tool in the
 *    genre; and a repeating snowflake glyph on the play line, which is the one
 *    signal that also survives colour-vision deficiency and says *which* hazard
 *    this is rather than only that something is here. See hazard-glyphs.ts.
 *
 * Neither costs the value budget anything: the contour only darkens, and the
 * glyph is drawn in `uGlint`, a tone the sheet already owns and which sits on
 * the clamp rather than above it.
 */
const ICE_FRAG = /* glsl */ `
  ${GLYPH_GLSL}

  uniform vec3 uIce;
  uniform vec3 uIceDeep;
  uniform vec3 uFrost;
  uniform vec3 uGlint;
  uniform vec3 uLens;
  uniform vec3 uLensDeep;
  uniform vec3 uLensLight;

  /**
   * Snowflake size and spacing, in world units, against a ball of radius 0.26.
   *
   * ONE glyph would be better typography and is the wrong call here: the polar
   * play line is the most cluttered in the game — hole 133 carries a field of
   * ice boulders straight across the hazard — so a single centred icon is one
   * rock away from not existing. A repeat at 1.7 units puts two or three on a
   * typical 2.8-3.9 unit span, which is redundancy rather than decoration, and
   * still reads as a marked surface rather than as a pattern.
   */
  #define GLYPH_R 0.46
  #define GLYPH_SPACING 1.7

  /**
   * Fracture network: cell borders, thin and bright.
   *
   * Cell size matters more than anything else here. The first version ran at
   * more than twice this frequency and the sheet read as crazed pottery — a
   * fine even web, which is a glaze, not a fracture. Real lake ice breaks into
   * a few big plates with long straight seams, and a few long lines say
   * "brittle, hard, no grip" far better than a hundred short ones.
   */
  float cracks(vec2 p) {
    vec2 w = worley(p);
    float edge = 1.0 - smoothstep(0.0, 0.05, w.y - w.x);
    vec2 w2 = worley(p * 2.1 + 31.0);
    float edge2 = 1.0 - smoothstep(0.0, 0.07, w2.y - w2.x);
    return max(edge, edge2 * 0.5);
  }

  void main() {
    vec3 P = vWorldPos;
    vec3 V = normalize(cameraPosition - P);
    vec3 L = uSunDir;
    vec3 outColor;
    float outAlpha = 1.0;

    if (vFace < 0.5) {
      float undulate = fbm(P.xz * 3.4);
      vec3 N = normalize(vec3(
        (fbm(P.xz * 3.4 + vec2(0.06, 0.0)) - undulate) * -2.4,
        1.0,
        (fbm(P.xz * 3.4 + vec2(0.0, 0.06)) - undulate) * -2.4
      ));

      float lod = detailLod(P);
      float crack = cracks(vec2(P.x * 1.15, P.z * 0.72)) * lod;
      float frost = smoothstep(0.62, 1.0, vShore)
                  * smoothstep(0.35, 0.8, vnoise(P.xz * 22.0));

      // --- the snowflake ---------------------------------------------------
      // Placed on a fixed world lattice and centred on z = 0, which is the line
      // the ball rolls along and the line the camera is pointed at. Kept off
      // the rim (where the sheet is already busy with frost and with its own
      // contour) and off the far distance, where a shape this size lands under
      // a pixel and would only alias.
      vec2 glyphQ = screenRound(P, vec2((floor(P.x / GLYPH_SPACING) + 0.5) * GLYPH_SPACING, 0.0));
      float glyphFade = smoothstep(0.62, 0.30, vShore) * lod;
      float glyph = frostStar(glyphQ, GLYPH_R) * glyphFade;
      // The same star drawn 16% larger: the difference is a halo hugging the
      // shape, and it is darkened below the clamp. Light core inside a dark
      // ring is the ball's own assembly and it works for the same reason — one
      // of the two boundaries is a strong light/dark pair whatever the ice
      // under it happens to be doing.
      float glyphHalo = clamp(frostStar(glyphQ, GLYPH_R * 1.16) * glyphFade - glyph, 0.0, 1.0);

      // Thickness varies, so the blue depth is not a flat wash. The pull
      // toward the deep tone is deliberately gentle: measured, a hard pull put
      // the sheet's median at L = 0.059 — a 9 : 1 ball contrast, i.e. twice the
      // margin the budget asks for, bought by making Antarctica murky. The
      // review's words are "confident mid-tone blue", and there is no reason to
      // spend headroom the ball does not need.
      float thick = 0.35 + 0.65 * smoothstep(0.0, 0.6, 1.0 - vShore) * (0.6 + 0.4 * undulate);
      vec3 albedo = mix(uIce, uIceDeep, thick * 0.42);

      // --- the polish, built INSIDE the value band ------------------------
      // A grazing-angle mirror reflects the sky just above the horizon. Keeping
      // the real direction keeps the reflection responding to the real sky; the
      // exposure is what stops it swamping the sheet. Thresholded into ribbons:
      // reflective surfaces show hard-edged bands, matte ones show a gradient.
      float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
      vec3 sky = skyProbe(reflect(-V, N));
      float skyKey = dot(sky, vec3(0.2126, 0.7152, 0.0722));
      float ribbon = smoothstep(0.42, 0.72, fres * (0.55 + 0.45 * undulate));
      albedo = mix(albedo, uGlint, ribbon * 0.85 * clamp(skyKey, 0.0, 1.0) * (1.0 - frost * 0.8));

      // Anisotropic sweep: long in x, thin in z. A polished plane smears its
      // highlight along the direction it is stretched in, and this is the
      // cheapest possible statement of "this surface is flat and hard". Two
      // sweeps at different rates, so the sheet never resolves into one moving
      // stripe — a single travelling band reads as an animation, two reading
      // against each other read as light moving over a mirror.
      float sweep = pow(0.5 + 0.5 * sin(P.x * 0.9 - uTime * 0.5 + undulate * 2.4), 5.0)
                  * (0.4 + 0.6 * smoothstep(0.9, 0.0, abs(P.z) * 0.42));
      sweep = max(sweep, pow(0.5 + 0.5 * sin(P.x * 2.3 + 1.7 - uTime * 0.22), 12.0) * 0.7);
      albedo = mix(albedo, uGlint, sweep * 0.9 * (1.0 - frost));

      // Cracks last: a bright fracture plane, and the highest-value thing the
      // sheet is allowed. Still inside the budget, because the budget is
      // enforced below.
      // Cracks are held off the glyph AND off its halo: a fracture running
      // through a snowflake turns two clear shapes into one unclear one, and
      // the halo is the only thing giving the star an outline.
      albedo = mix(albedo, uGlint, crack * 0.95 * (1.0 - frost) * (1.0 - clamp(glyph + glyphHalo, 0.0, 1.0)));
      // Dry frost at the rim reads MATTE — the one part of the sheet that would
      // give the ball grip, and therefore the one part that must not shine.
      albedo = mix(albedo, uFrost, frost * 0.8);
      // The glyph goes on LAST, and it goes on in ALBEDO — above the clamp, so
      // it can reach the top of the sheet's band without being able to breach
      // it. A mark drawn below the clamp would be a mark the budget does not
      // bound, which is the exact class of bug the header of this file records.
      albedo = mix(albedo, uGlint, glyph * 0.92);

      albedo = clampPlay(albedo);
      outColor = wrapLit(albedo, N, 0.3);

      // Anisotropic specular: stretched along x by squashing the half-vector's
      // z, which is what a polished plane does at a grazing angle. It is folded
      // in as a MIX toward the already-clamped glint tone rather than added,
      // because an additive highlight is exactly how the old sheet climbed to
      // L = 0.712 — below the clamp, this material only ever darkens.
      vec3 H = normalize(V + L);
      vec3 Ha = normalize(vec3(H.x, H.y, H.z * 4.5));
      float aniso = pow(max(dot(N, Ha), 0.0), 180.0) * (1.0 - frost) * (1.0 - glyph * 0.75);
      outColor = mix(outColor, wrapLit(clampPlay(uGlint), N, 0.3), clamp(aniso * 2.2, 0.0, 1.0));

      // Crack cores stay crisp after lighting: a fracture is a discontinuity,
      // and softening it is what made the sheet read as frosted glass.
      outColor *= 1.0 - smoothstep(0.55, 1.0, crack) * 0.35 * (1.0 - frost);
      // A hard contour where the sheet tucks back into the shelf. Read off the
      // geometry — aTopY - aTerrY is the profile's own lift, ~0.032-0.048 in the
      // body and falling through zero as the sheet tucks under — so the line
      // runs the WHOLE perimeter, including the parts that curve away through z
      // that vShore knows nothing about, and the hazard gets a closed outline
      // instead of two shaded ends. Same device as the bunker's, and it is the
      // answer to this sheet reading as a smudge that fades out under the
      // boulder field rather than as a shape someone drew.
      outColor *= 1.0 - (1.0 - smoothstep(0.005, 0.026, vTopY - vTerrY)) * 0.5;
      // The glyph's dark halo, below the clamp, where only darkening is allowed.
      outColor *= 1.0 - glyphHalo * 0.55;
      outColor = clampLit(outColor);
    } else {
      float t = vDepthT;
      // Glacier ice in section: pale at the surface, deepening to glacial blue.
      // Exempt from the play clamp, and deliberately the most luminous ice
      // anywhere in the frame — a cross-section through a glacier is the one
      // place this palette gets to be spectacular.
      vec3 albedo = mix(uLens, uLensDeep, smoothstep(0.0, 1.0, t) * 0.95);
      // Trapped air bubbles.
      vec2 b = worley(vec2(P.x * 26.0, P.y * 26.0));
      albedo += uLensLight * smoothstep(0.22, 0.03, b.x) * 0.28 * (0.4 + 0.6 * t);
      // Compression banding, faint and horizontal.
      albedo *= 0.96 + 0.08 * step(0.5, vnoise(vec2(P.x * 1.3, P.y * 26.0)));
      // Vertical fractures reaching down from the surface.
      float fissure = 1.0 - smoothstep(0.0, 0.05, abs(vnoise(vec2(P.x * 6.0, 0.3)) - 0.5));
      albedo = mix(albedo, uLensLight, fissure * (1.0 - t) * 0.4);

      vec3 N = vec3(0.0, 0.0, 1.0);
      outColor = wrapLit(albedo, N, 0.45);
      // Light piping down from the surface edge.
      outColor += uLensLight * smoothstep(0.14, 0.0, t) * 0.5;
      outColor *= 1.0 - smoothstep(0.88, 1.0, t) * 0.18;
      outColor += uSunColor * ggxSpec(N, V, L, 0.2) * 0.35;
    }

    ${FRAGMENT_TAIL_GLSL}
  }
`;

export function createIceMaterial(palette: CoursePalette, rig: LightingRig): THREE.ShaderMaterial {
  const surface = deriveSurfacePalette(palette);
  // Ice is not the water palette entry — it is its own material, and it is the
  // one materials.ts documents at length: a MID-TONE BLUE, not bleached white,
  // because hole 125 scored 24/100 with a white ball on white ice under a white
  // sky. Taking these from the shared derivation is also what lets that file's
  // polar correction come back off — its comment records that it is compromised
  // to 0.88 purely because this sheet was drawn over the top of it at 3.64 : 1.
  const ceil = playCeil(surface);
  // THE HAZARD'S OWN HUE. See ICE_HAZARD_HUE_SHIFT: the value break against the
  // shelf was already there and the hue break was not, and hue is the only one
  // of the two that survives a washed-out classroom screen. Everything the
  // hazard owns takes the rotation together — sheet, frost, glint AND the
  // section — because a jade sheet over a blue cross-section would read as two
  // materials stacked rather than as one body of ice seen from two sides.
  const iceLit = castHazard(surface.iceLit, surface.polar);
  const iceDeep = castHazard(surface.iceDeep, surface.polar);
  const glint = atLuma(iceLit, ceil);
  return solidMaterial("golf-hazard-ice-v3", ICE_FRAG, {
    ...rigUniforms(rig, ceil, polarPixelCeil(surface.polar)),
    // THE SHEET'S BASE TONE IS DELIBERATELY WELL UNDER THE CEILING.
    //
    // Gloss is a matter of CONTRAST, not of level — wet asphalt at night reads
    // as unmistakably slippery and is one of the darkest things in frame. At
    // 0.86 of the ceiling the base sat only 1.16 : 1 below the glint tone, and
    // measured that way the sheet had no internal range left to spend: the
    // fracture network and the polish ribbons were both technically present and
    // neither was visible. At 0.6 the same structure ran a 1.7 : 1 range inside
    // the budget, and the ice stopped reading as a flat blue rectangle.
    //
    // 0.6 -> 0.48, and it is worth being clear that this is NOT the "just darken
    // it" fix the brief warns against, because the direction is the opposite of
    // the one that broke it. The failure at 0.86 was the base climbing TOWARD
    // the glint and squeezing the range shut from below; the glint is pinned on
    // the ceiling, so moving the base down widens the same range rather than
    // collapsing it. Measured across the sweep, the sheet's own 5th-to-95th
    // percentile spread is 1.73 : 1 at 0.6 and 1.72 : 1 at 0.48 — unchanged to
    // within the noise — while the shelf comparison goes 4.01 -> 4.27 : 1 and,
    // the number this was spent on, **2.90 -> 3.03 : 1 under the glare model**,
    // which is the 3 : 1 accessibility floor the pair was failing.
    uIce: { value: atLuma(iceLit, ceil * 0.48) },
    uIceDeep: { value: iceDeep },
    // Frost is snow lying ON ice: lighter in hue than the deep tone, but held
    // low, because it is the one part of the sheet that has grip. It keeps a
    // share of the shelf's own near-white rim, so the rim of the hazard reads
    // as the shelf broken open rather than as a second material.
    uFrost: { value: mixAt(iceLit, surface.skinRim, 0.5, ceil * 0.66) },
    // The reflective ribbon tone. Sits exactly ON the clamp, so the sheet's
    // internal contrast runs the full width of the budget and no wider. It is
    // also what the snowflake is drawn in, which is why the glyph costs the
    // budget nothing: it is a shape cut out of a tone the sheet already owns.
    uGlint: { value: glint },
    // Section: the glacier's interior, exempt and spectacular.
    uLens: { value: atLuma(iceLit, surface.playClamp * SECTION_LUMA) },
    uLensDeep: { value: atLuma(iceDeep, surface.playClamp * SECTION_DEEP_LUMA) },
    uLensLight: { value: atLuma(surface.skinRim, surface.playClamp * SECTION_LUMA * 1.5) },
  });
}

// ---------------------------------------------------------------------------
// ROUGH
// ---------------------------------------------------------------------------

/**
 * Rough is the only hazard that reads primarily as *height*: taller, scruffier,
 * darker than the mown ribbon beside it. Its outline is jittered on the CPU so
 * the silhouette against the sky is ragged, and the blades sway.
 *
 * It measured L = 0.276 (3.22 : 1) against terrain's own 0.121 (6.15 : 1) for
 * the same span, which is the whole defect: the patch was being drawn LIGHTER
 * than the fairway it is supposed to be deeper than. Taking `roughLit` /
 * `roughDeep` from the shared derivation both fixes the budget and fixes the
 * read, because "longer grass" and "darker grass" are the same statement — the
 * surface cannot be modelled as taller geometry (it has to stay on the physics
 * heightfield or the ball floats), so value is the only channel it has.
 *
 * The blade tips keep their light. `roughLit` is at 0.58 of the play ceiling,
 * which leaves most of a stop of headroom underneath the clamp — enough for a
 * genuine 3 : 1 range between shaded root and sunlit tip, and that internal
 * range is what makes a flat surface read as a field of blades.
 */
const ROUGH_FRAG = /* glsl */ `
  uniform vec3 uBlade;
  uniform vec3 uBladeDeep;
  uniform vec3 uTip;
  uniform vec3 uThatch;
  uniform vec3 uThatchDeep;

  void main() {
    vec3 P = vWorldPos;
    vec3 V = normalize(cameraPosition - P);
    vec3 L = uSunDir;
    vec3 outColor;
    float outAlpha = 1.0;

    // Wind: a slow travelling shear that offsets the blade field.
    float wind = sin(P.x * 1.7 - uTime * 1.1) * 0.012 + sin(P.x * 3.9 + uTime * 0.7) * 0.006;

    if (vFace < 0.5) {
      // Blade frequency is kept well inside what a play-distance pixel can
      // resolve. At 58 cycles per world unit the field aliased to noise and the
      // finite-difference normal came out random, which turned the whole patch
      // black on half its pixels.
      float lod = detailLod(P);
      vec2 q = vec2(P.x + wind, P.z * 0.5);
      float blades = fbm(q * 8.0);
      float clumps = fbm(vec2(P.x, P.z) * 3.6);

      vec3 N = normalize(vec3(
        (fbm((q + vec2(0.05, 0.0)) * 8.0) - blades) * -0.6 * (0.4 + 0.6 * lod),
        1.0,
        (clumps - fbm((vec2(P.x, P.z) + vec2(0.0, 0.07)) * 3.6)) * 0.5
      ));

      vec3 albedo = mix(uBladeDeep, uBlade, 0.4 + 0.4 * clumps + 0.28 * blades);
      // Blade tips catch light and read almost translucent — the cheapest way
      // to make grass look tall instead of painted. Pushed harder than before
      // because the base tone dropped further: the LOOK of long grass is the
      // root-to-tip range, not the absolute level.
      albedo = mix(albedo, uTip, smoothstep(0.52, 0.86, blades) * 0.7);
      albedo = clampPlay(albedo);
      outColor = wrapLit(albedo, N, 0.5);
      // Self-shadowing between clumps — deeper now, so the patch reads as a
      // surface with things standing up out of it. Tops out at exactly 1.0:
      // below the clamp this file only ever darkens, so the clamp is a hard
      // guarantee and not an approximation.
      outColor *= 0.78 + 0.22 * smoothstep(0.3, 0.8, clumps);
      outColor = clampLit(outColor);
    } else {
      // Thatch in section: a dense mat of stems over the soil. Exempt from the
      // play clamp like every other cut face, so the rough's own depth is
      // visible in the cross-section instead of being a dark smear.
      float t = vDepthT;
      vec3 albedo = mix(uThatch, uThatchDeep, smoothstep(0.0, 0.85, t));
      float strands = vnoise(vec2((P.x + wind) * 22.0, P.y * 7.0));
      albedo = mix(albedo, uThatch * 1.35, smoothstep(0.68, 0.94, strands) * (1.0 - t) * 0.5);
      float roots = smoothstep(0.74, 1.0, t) * step(0.55, vnoise(vec2(P.x * 34.0, 0.7)));
      vec3 N = vec3(0.0, 0.0, 1.0);
      outColor = wrapLit(albedo, N, 0.5) * (1.0 - roots * 0.3);
      outColor *= 1.0 + smoothstep(0.14, 0.0, t) * 0.2;
    }

    ${FRAGMENT_TAIL_GLSL}
  }
`;

export function createRoughMaterial(palette: CoursePalette, rig: LightingRig): THREE.ShaderMaterial {
  const surface = deriveSurfacePalette(palette);
  const ceil = playCeil(surface);
  return solidMaterial("golf-hazard-rough-v2", ROUGH_FRAG, {
    ...rigUniforms(rig, ceil, polarPixelCeil(surface.polar)),
    uBlade: { value: surface.roughLit.clone() },
    uBladeDeep: { value: surface.roughDeep.clone() },
    // Sunlit tips, sitting on the ceiling. Chroma is pushed toward the
    // fairway's own hue rather than toward white: a white-tipped grass reads as
    // frost, and six of the seven continents are not frozen.
    uTip: { value: mixAt(surface.roughLit, surface.skinHi, 0.55, ceil) },
    // Thatch stays the darkest section in the game — a dense mat of stems over
    // soil is genuinely dark — but not black: at 0.62 it rendered L = 0.016 and
    // read as a hole cut in the slab rather than as a material.
    uThatch: { value: atLuma(surface.roughLit, surface.playClamp * SECTION_LUMA * 1.0) },
    uThatchDeep: { value: atLuma(surface.roughDeep, surface.playClamp * SECTION_DEEP_LUMA * 0.8) },
  });
}

// ---------------------------------------------------------------------------
// POND BANK
// ---------------------------------------------------------------------------

/**
 * The earth bank that holds a pond in.
 *
 * This deliberately does NOT borrow the terrain's own material. That was the
 * first design and it was wrong twice over: the terrain workstream owns a
 * private vertex-attribute contract that changes as they iterate, and their
 * shader is already busy tinting the fairway skin per hazard span. Instead the
 * bank derives its greens from the same `level.palette` entries the terrain
 * does, so the two agree by construction rather than by coupling, and it adds
 * the one thing only the bank needs: a wet, darker shoreline band that tracks
 * the water plane.
 */
const BANK_VERT = /* glsl */ `
  attribute float aWet;
  varying float vWet;
  varying vec3 vWorldPos;
  varying vec3 vNormal;

  #include <fog_pars_vertex>

  void main() {
    vWet = aWet;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec3 transformed = position;
    ${VERTEX_TAIL_GLSL}
  }
`;

const BANK_FRAG = /* glsl */ `
  varying float vWet;
  varying vec3 vWorldPos;
  varying vec3 vNormal;

  #include <fog_pars_fragment>

  uniform vec3 uGrass;
  uniform vec3 uGrassDeep;
  uniform vec3 uWetEarth;
  uniform vec3 uBed;

  ${NOISE_GLSL}
  ${LOD_GLSL}
  ${LIGHTING_GLSL}

  void main() {
    vec3 P = vWorldPos;
    vec3 N = normalize(vNormal);
    vec3 outColor;
    float outAlpha = 1.0;

    // vWet is signed distance from the waterline measured along the bank's own
    // radial coordinate, not a height difference. That distinction matters: the
    // bank's outer slope runs *below* the water plane in absolute y while being
    // perfectly dry ground, and a height test paints the whole thing mud.
    float blades = fbm(vec2(P.x * 34.0, P.z * 11.0));
    float clumps = fbm(vec2(P.x, P.z) * 5.0);
    vec3 grass = mix(uGrassDeep, uGrass, 0.82 + 0.2 * clumps + 0.14 * blades);

    // A damp fringe just above the line, then submerged bed below it. Both are
    // narrow: a wide mud ring reads as a puddle, not a pond.
    float wet = smoothstep(0.0, 1.0, vWet) * smoothstep(1.6, 0.6, vWet);
    float sunk = smoothstep(0.02, 0.28, vWet);
    vec3 albedo = mix(grass, uWetEarth, clamp(wet, 0.0, 1.0) * 0.85);
    albedo = mix(albedo, uBed, sunk);

    // The reference gets its luminous grass from an additive pass over the
    // texture, not from the texture itself. Same trick — but done in ALBEDO,
    // above the clamp. It used to be added to the shaded colour, and that one
    // line was most of why the bank measured 3.93 : 1 while the fairway it
    // continues measured 6.2 : 1: a x1.28 applied after a ceiling is not a
    // ceiling. Doing it here keeps the lift where it does visible good (it
    // opens up the shaded flanks) and lets the clamp bound the result.
    albedo *= 1.0 + 0.5 * (1.0 - clamp(wet + sunk, 0.0, 1.0)) * max(N.y, 0.0);

    // The bank IS a play surface — the ball rolls over the authored heightfield
    // right across it — so it answers to the same ceiling as the fairway it
    // continues.
    albedo = clampPlay(albedo);

    vec3 shaded = wrapLit(albedo, N, 0.55);
    // Damp ground is glossier than dry ground, and that gloss is what says
    // "edge of water" from across the hole. Expressed as a MIX toward a
    // clamped wet-earth tone rather than as an additive highlight: an additive
    // specular on a bank produced single fragments at L = 0.69, i.e. 1.36 : 1,
    // which is a ball-coloured hotspot sitting on the exact strip the player
    // scans. Gloss is a shape, not a level — the sharp falloff of the lobe
    // reads as wet whether or not it is allowed to blow out.
    float gloss = ggxSpec(N, normalize(cameraPosition - P), uSunDir, 0.4) * wet;
    shaded = mix(shaded, wrapLit(clampPlay(uGrass), N, 0.55), clamp(gloss * 1.4, 0.0, 0.75));

    // The bank is the surface that most needs the radiance clamp: it is a
    // genuine dome in (x, z) rather than a skin laid flat on the fairway, so a
    // facet turned toward the sun collects about 1.16x the light a flat one
    // does. Measured, that alone was the difference between a median of
    // 4.9 : 1 (fine) and a 99th percentile of 3.99 : 1 (not fine).
    outColor = clampLit(shaded);

    ${FRAGMENT_TAIL_GLSL}
  }
`;

export function createBankMaterial(palette: CoursePalette, rig: LightingRig): THREE.ShaderMaterial {
  const surface = deriveSurfacePalette(palette);
  const ceil = playCeil(surface);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...rigUniforms(rig, ceil, polarPixelCeil(surface.polar)),
      // Taken from the shared derivation, not lifted off the palette by hand.
      // The previous values were `palette.ground` pushed 14% toward white,
      // chosen to match a fairway that has since been solved to a value budget —
      // so the bank was quietly the brightest grass on any water hole.
      uGrass: { value: surface.skinLit.clone() },
      uGrassDeep: { value: surface.skinDeep.clone() },
      // Wet earth at the waterline: the darkest tone on the bank, which is what
      // makes the shoreline read as a hard edge rather than a fade.
      uWetEarth: { value: atLuma(surface.bedDeep, ceil * 0.34) },
      uBed: { value: surface.bedLit.clone() },
    },
    vertexShader: BANK_VERT,
    fragmentShader: BANK_FRAG,
    fog: true,
    side: THREE.DoubleSide,
  });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  material.customProgramCacheKey = () => "golf-hazard-bank-v3";
  return material;
}
