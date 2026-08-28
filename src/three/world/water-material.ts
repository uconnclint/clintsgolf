/**
 * water-material.ts — the pond: an animated surface and a volumetric section.
 *
 * OWNER: hazards workstream.
 *
 * ## Reflection strategy — and why there is no extra render pass
 *
 * The obvious "expensive" answer is a planar-reflection render target: mirror
 * the camera about the water plane, re-render the scene, sample it. It was
 * costed and rejected, on evidence rather than laziness:
 *
 *  - The camera is pitched 4 degrees. The water surface therefore occupies a
 *    band about `6.6 * sin(4°) = 0.46` world units tall — roughly 23 px in a
 *    1280x800 frame. A reflection buffer would be squashed into 23 px of screen
 *    and almost none of its detail would survive.
 *  - At that grazing angle the Fresnel term is ~0.7 and the reflected ray leaves
 *    the surface only a few degrees above horizontal, so what it reflects is
 *    *the sky just above the horizon* — which we can evaluate analytically, and
 *    exactly, because `skyProbe()` is a copy of world/sky.ts's own gradient.
 *  - A second full-scene pass per water body would roughly double the frame's
 *    draw calls and shadow-map sampling for that 23 px.
 *
 * So: analytic sky reflection with the real sun lobes, a dark horizon band where
 * the reflected ray grazes the backdrop, and per-pixel GGX glint. Cost: zero
 * extra passes, zero render targets, one draw call per pond.
 *
 * Refraction is likewise analytic rather than screen-space: the shader knows the
 * pond's bed height at every column (it is a vertex attribute), so it can
 * integrate Beer-Lambert absorption along the real water column and pick up the
 * bed where the water is shallow. That is *more* accurate than sampling a
 * screen-space buffer here, because the bed is mostly hidden behind the slab's
 * cut face and would not be in the buffer at all.
 *
 * ## The anisotropy rule
 *
 * Everything on the surface varies fast in x and slow in z. At a 4-degree pitch
 * the whole 6.6-unit depth of the pond is squashed into ~23 px, so a wave train
 * that varies quickly in z lands several cycles inside one pixel and resolves as
 * static. The first version of this shader did exactly that and looked like
 * denim. The height field is therefore built from crests that run *across* the
 * pond, and the fine octaves are additionally faded out by `fwidth(z)` — a real
 * analytic LOD, not a fudge.
 */
import * as THREE from "three";
import type { ContinentId, CoursePalette } from "../../levels";
import {
  FRAGMENT_TAIL_GLSL,
  LIGHTING_GLSL,
  NOISE_GLSL,
  VERTEX_TAIL_GLSL,
} from "./hazard-shaders";
import { rigUniforms, type LightingRig } from "./hazard-materials";
import { deriveSurfacePalette } from "./materials";
import { setColorLuminance } from "./materials-luma";
import { DROPLET_GLSL, DROPLET_R, DROPLET_SPACING } from "./water-glyph";

/** Per-continent water character. Turquoise lagoon vs meltwater vs silty river. */
interface WaterCharacter {
  /** How far light gets through the water. Low = murky river, high = lagoon. */
  clarity: number;
  /** Absorption per world unit. Drives the shallow -> deep ramp. */
  absorb: number;
  /** Pulls the shallow colour toward green (algae/silt) or toward cyan. */
  green: number;
  /** Cold water: pale, desaturated, with frazil ice at the rim. */
  cold: number;
  /** Wave energy — sheltered pond vs open water. */
  chop: number;
}

const CHARACTER: Record<ContinentId, WaterCharacter> = {
  africa: { clarity: 0.4, absorb: 1.55, green: 0.45, cold: 0, chop: 0.8 },
  asia: { clarity: 0.55, absorb: 1.3, green: 0.3, cold: 0, chop: 0.95 },
  europe: { clarity: 0.64, absorb: 1.15, green: 0.2, cold: 0.15, chop: 1.0 },
  "north-america": { clarity: 0.7, absorb: 1.0, green: 0.14, cold: 0.2, chop: 1.1 },
  "south-america": { clarity: 0.32, absorb: 1.85, green: 0.6, cold: 0, chop: 0.75 },
  oceania: { clarity: 0.96, absorb: 0.58, green: 0.08, cold: 0, chop: 1.2 },
  antarctica: { clarity: 0.92, absorb: 0.72, green: 0.0, cold: 1.0, chop: 0.55 },
};

/**
 * Tweak a colour in ARTIST space and return it in linear working space.
 *
 * COLOUR-SPACE CONTRACT (this cost an iteration): `ColorManagement` is on, so
 * `new THREE.Color(0x2798bd)` has already decoded sRGB and holds linear
 * components. Two traps follow, and this project hit both:
 *  - `getHSL()`/`setHSL()` default to the *working* space, so an unqualified
 *    round-trip grades the linear values — `#2798bd` reads as lightness 0.21
 *    there, not 0.45, and every "make it 0.5 light" lands somewhere else.
 *  - Calling `.convertSRGBToLinear()` on the way out decodes a SECOND time,
 *    which is what turned this water's deep tone near-black, the raked sand
 *    rust-orange, the rough patch charcoal, and the Antarctic ice sheet violet.
 * Name SRGBColorSpace on both ends, and never convert again afterwards.
 */
function grade(hex: number, hue: number, sat: number, light: number): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, THREE.SRGBColorSpace);
  c.setHSL(
    (hsl.h + hue + 1) % 1,
    THREE.MathUtils.clamp(hsl.s * sat, 0, 1),
    THREE.MathUtils.clamp(light, 0, 1),
    THREE.SRGBColorSpace,
  );
  return c;
}

export interface WaterMaterialOptions {
  palette: CoursePalette;
  continent: ContinentId;
  rig: LightingRig;
  /** Deepest point of this pond, world units. Every depth cue is relative to it. */
  poolDepth: number;
}

/**
 * The height field, shared verbatim between vertex and fragment stages so the
 * geometric waterline and the shaded normals cannot drift apart — a surface
 * whose silhouette is flat while its shading ripples is the classic tell.
 */
const SWELL_GLSL = /* glsl */ `
  uniform float uWaveAmp;
  uniform float uChop;

  float swell(vec2 p) {
    float t = uTime * uChop;
    float h = sin(p.x * 3.1 + p.y * 0.26 + t * 1.05) * 0.55;
    h += sin(p.x * 5.9 - p.y * 0.19 - t * 1.55) * 0.32;
    h += sin(p.x * 11.3 + p.y * 0.37 + t * 2.35) * 0.17;
    return h * uWaveAmp;
  }
`;

const VERT = /* glsl */ `
  attribute float aFace;
  attribute float aU;
  attribute float aShore;
  attribute float aTerrY;
  attribute float aTopY;
  attribute float aBotY;
  attribute float aDepthT;

  varying float vFace;
  varying float vShore;
  varying float vTopY;
  varying float vBotY;
  varying float vDepthT;
  varying float vSurfY;
  varying vec3 vWorldPos;

  #include <fog_pars_vertex>

  ${NOISE_GLSL}
  ${LIGHTING_GLSL}
  ${SWELL_GLSL}

  void main() {
    vFace = aFace;
    vShore = aShore;
    vTopY = aTopY;
    vBotY = aBotY;
    vDepthT = aDepthT;

    vec3 transformed = position;
    float wave = swell(vec2(position.x, position.z));
    // The cut-face strip is displaced along its top edge only, so the waterline
    // in section rides the same swell as the surface it belongs to. Waves also
    // die out in the shallows, exactly as they do on a real beach.
    float shoreDamp = smoothstep(0.0, 0.18, aTopY - aBotY);
    float mask = (aFace < 0.5 ? 1.0 : (1.0 - aDepthT)) * shoreDamp;
    transformed.y += wave * mask;
    vSurfY = aTopY + wave * shoreDamp;

    ${VERTEX_TAIL_GLSL}
  }
`;

const FRAG = /* glsl */ `
  varying float vFace;
  varying float vShore;
  varying float vTopY;
  varying float vBotY;
  varying float vDepthT;
  varying float vSurfY;
  varying vec3 vWorldPos;

  #include <fog_pars_fragment>

  uniform vec3 uShallow;
  uniform vec3 uDeep;
  uniform vec3 uBed;
  uniform vec3 uFoam;
  uniform vec3 uRind;
  uniform vec3 uWaterline;
  uniform vec3 uHorizonBand;
  uniform float uAbsorb;
  uniform float uClarity;
  uniform float uCold;
  uniform float uSparkle;
  uniform float uPoolDepth;

  ${NOISE_GLSL}
  ${LIGHTING_GLSL}
  ${SWELL_GLSL}
  // __POLAR_PRELUDE__

  /** Swell plus fine detail, with the detail faded by how compressed z is here. */
  float ripple(vec2 p, float detail) {
    float h = swell(p);
    h += (vnoise(vec2(p.x * 13.0, p.y * 2.4) + vec2(uTime * 0.5, 0.0)) - 0.5) * 0.0055 * detail;
    h += (vnoise(vec2(p.x * 27.0, p.y * 4.6) - vec2(uTime * 0.95, 0.0)) - 0.5) * 0.0022 * detail;
    return h;
  }

  /**
   * Caustic net. Two counter-rotating cellular fields multiplied together give
   * the pinched web without a texture, and the F2-F1 ridge keeps the lines thin
   * instead of blobby.
   */
  float caustics(vec2 p, float t) {
    vec2 a = worley(p * 3.1 + vec2(t * 0.21, t * 0.15));
    vec2 b = worley(p * 4.9 - vec2(t * 0.17, t * 0.29));
    // Thin ridges. A wide threshold here turns the web into crazed marble, which
    // is the single most common way procedural caustics give themselves away.
    float ridge = (1.0 - smoothstep(0.0, 0.15, a.y - a.x)) * (1.0 - smoothstep(0.0, 0.20, b.y - b.x));
    return pow(ridge, 1.6);
  }

  void main() {
    vec3 P = vWorldPos;
    vec3 V = normalize(cameraPosition - P);
    vec3 L = uSunDir;
    // Water column at this x. Zero exactly at the shoreline, which is what lets
    // the foam band hug the real water edge instead of a guessed one.
    float column = max(vTopY - vBotY, 0.0);
    vec3 outColor;
    float outAlpha = 1.0;

    // Exposure of the underwater volume, derived from the scene's own lights so
    // a retuned sun carries through.
    vec3 waterLight = (uSunColor * 0.6 + hemiIrradiance(vec3(0.0, 1.0, 0.0))) / HPI;

    if (vFace < 0.5) {
      // ================= TOP SURFACE =================
      // Analytic LOD: how many world units of z one pixel covers here. Near the
      // camera this is small and the ripples resolve; far away it approaches the
      // whole pond and the detail is faded out rather than aliased.
      float zPix = fwidth(P.z) + fwidth(P.x) * 0.25;
      float detail = 1.0 - smoothstep(0.05, 0.30, zPix);

      float e = max(0.012, fwidth(P.x) * 1.5);
      float h0 = ripple(P.xz, detail);
      float hx = ripple(P.xz + vec2(e, 0.0), detail);
      float hz = ripple(P.xz + vec2(0.0, e), detail);
      // The z slope is deliberately understated: it stretches the highlight into
      // the vertical streak that grazing-angle water actually produces.
      vec3 N = normalize(vec3(-(hx - h0) / e, 1.0, -(hz - h0) / e * 0.45));

      float fres = 0.02 + 0.98 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);

      // --- reflected radiance -------------------------------------------------
      vec3 R = reflect(-V, N);
      vec3 refl = skyProbe(R);
      // Anything reflected from just above the horizon is backdrop, not sky —
      // treeline, mountains, the far bank. Without this band the pond reads as a
      // chrome ball.
      float band = 1.0 - smoothstep(0.0, 0.16, R.y);
      refl = mix(refl, uHorizonBand, band * 0.42);
      // ...and a wave face tipped below horizontal sees the bank outright.
      refl = mix(refl, uHorizonBand * 0.8, smoothstep(0.0, -0.10, R.y) * 0.7);
      float glint = ggxSpec(N, V, L, 0.06);

      // --- transmitted radiance ----------------------------------------------
      // Depth is used NORMALISED by the pond's own depth, not in absolute
      // world units. Ponds here range from 0.7 to 1.6 units deep; an absolute
      // ramp makes the shallow ones read as one flat colour and drowns the deep
      // ones in navy. The absorption coefficient still sets the *shape* of the
      // curve, which is where the continent character lives.
      float rel = clamp(column / uPoolDepth, 0.0, 1.0);
      float caust = caustics(vec2(P.x, P.z * 0.55) * 1.5, uTime);
      vec3 bed = uBed * (0.6 + 1.1 * caust);
      vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 1.0, pow(rel, 0.65)));
      float bedShow = exp(-rel * (5.0 - 2.6 * uClarity));
      vec3 through = mix(body, bed, bedShow * (0.25 + 0.75 * uClarity)) * waterLight;

      // Fresnel is genuinely ~0.7 at this angle, but a 70% mirror stops reading
      // as *water*. Pulling it to 0.8x and tinting the reflection with the body
      // colour keeps the hue identity of the pond while leaving it luminous.
      refl = mix(refl, refl * (0.45 + uShallow * 1.5), 0.28);
      outColor = mix(through, refl, fres * 0.62);
      outColor += uSunColor * glint * uSparkle * 0.55;

      // --- shoreline foam -----------------------------------------------------
      // Two registers on purpose: a soft wet band and a hard lace edge. The
      // reference's world layer has no soft gradients anywhere, and the crisp
      // edge is what keeps this reading as art direction rather than as blur.
      // Foam is deliberately mean. A wide white ring reads as frost, and it
      // swallows the waterline — which is the most legible thing a body of water
      // has. One narrow lace band at the very edge, and nothing else.
      float lace = fbm(vec2(P.x * 13.0, P.z * 3.0) + vec2(uTime * 0.45, uTime * 0.12));
      float wet = smoothstep(0.13, 0.005, rel);
      float foam = smoothstep(0.66, 0.95, wet * 0.7 + lace * 0.45);
      foam = max(foam, smoothstep(0.035, 0.004, rel));
      outColor = mix(outColor, uFoam, clamp(foam, 0.0, 1.0) * 0.85);
      // A damp, darker fringe just inside the foam: real shorelines are darker
      // than the water, not lighter, and it stops the lace looking pasted on.
      outColor *= 1.0 - smoothstep(0.22, 0.05, rel) * 0.18 * (1.0 - foam);

      // Antarctic meltwater: a rind of frazil ice welded to the shore.
      //
      // This was a hard-coded near-white, and it was the last ball decoy left on
      // the Antarctic holes. Two things were wrong with it and they are the same
      // thing: it did not come from level.palette, so it could not know that
      // the polar ball is a pale orange-cream at L = 0.743 — and it rendered
      // BRIGHTER than that ball, in compact patches about the ball's size, on
      // the strip the player scans. Frazil ice is a SOLID welded to the shore,
      // not the water body, so unlike the pond it answers to the decoy rule.
      // uRind is derived and value-held; the read is unchanged because what
      // makes frazil legible is its ragged edge against the open water, not its
      // brightness.
      if (uCold > 0.5) {
        float rind = smoothstep(0.16, 0.04, rel) * smoothstep(0.4, 0.75, vnoise(vec2(P.x * 7.0, P.z * 2.0)));
        outColor = mix(outColor, uRind, rind * 0.8);
      }

      // Glitter. Note what is NOT here: a physically-placed sun highlight. The
      // sun sits ~50 degrees up while the camera sits almost in the water plane,
      // so the half-vector that would produce a real specular lobe needs a
      // 60-degree wave face — which no pond has. Instead the sparkle is keyed to
      // wave-crest steepness against the sky's brightness, which is where the
      // shimmer genuinely comes from at a grazing angle.
      float slopeMag = length(vec2(hx - h0, hz - h0)) / e;
      float crestSpark = smoothstep(0.16, 0.42, slopeMag)
                       * smoothstep(0.55, 0.95, vnoise(P.xz * vec2(38.0, 9.0) + uTime * 0.6));
      outColor += skyProbe(vec3(0.0, 1.0, 0.0)) * crestSpark * 0.55 * uSparkle * detail;
      // ...plus the sun's own forward-scatter lobe, which does reach us.
      outColor += uSunColor * pow(max(dot(R, L), 0.0), 22.0) * 0.16 * uSparkle;
      // __POLAR_SURFACE__
    } else {
      // ================= CUT-FACE SECTION =================
      // We are looking straight into the water body through the slab's cut
      // plane. What follows is a hand-rolled single-scattering model: light
      // enters from above, is absorbed with depth, bounces off the bed, and is
      // banded by the surface's own waves into shafts.
      float dv = max(vSurfY - P.y, 0.0);
      float above = max(P.y - vBotY, 0.0);

      // Perpendicular distance to the bed, from the bed's slope. Near the
      // shoreline the bed is steep, so the vertical gap badly overstates how
      // much water is actually in the way.
      float slope = dFdx(vBotY) / (abs(dFdx(P.x)) + 1e-5);
      float distBed = above * inversesqrt(1.0 + slope * slope);

      // Refraction wobble — the whole volume shimmers behind the surface.
      float wob = (vnoise(vec2(P.x * 5.5, P.y * 5.5 + uTime * 0.7)) - 0.5)
                * 0.045 * smoothstep(0.0, 0.5, dv);
      float dvw = max(dv + wob, 0.0);

      // Normalised depth again — the ramp must span whatever pond this is.
      float relD = clamp(dvw / uPoolDepth, 0.0, 1.0);
      float T = exp(-relD * uAbsorb * 1.55);
      vec3 col = mix(uDeep * 0.72, uShallow * 1.55, pow(T, 1.05));
      // A distinct bright shelf under the waterline. Without it the section is
      // one saturated blue mass and reads as a shape rather than as a volume.
      col = mix(col, uShallow * 2.1, smoothstep(0.34, 0.01, relD) * 0.62);

      // Bed showing through where the water is thin. Caustics dance on it.
      // Caustics live ON the bed, so they are sampled in the bed's own frame —
      // they follow the basin instead of sliding across it as a flat overlay.
      float caust = caustics(vec2(P.x * 1.5, (P.y - vBotY) * 1.1 + vBotY * 2.2), uTime);
      vec3 bedCol = uBed * (0.62 + 0.85 * caust);
      // Falls off fast: the bed should be a band hugging the basin floor, not a
      // wash over the lower half of the pool.
      float bedShow = exp(-(distBed / uPoolDepth) * (6.5 - 3.0 * uClarity));
      col = mix(col, bedCol, bedShow * (0.35 + 0.55 * uClarity));

      // God rays: shafts whose spacing comes from the surface swell and whose
      // slant follows the sun. They fade fast with depth — the single strongest
      // "this is a volume, not a shape" cue available in a cross-section.
      float shaftX = P.x - dvw * (uSunDir.x / max(uSunDir.y, 0.25));
      float band = sin(shaftX * 2.6 + uTime * 0.45 + sin(shaftX * 1.1 - uTime * 0.28) * 1.4);
      float shaft = pow(max(0.5 + 0.5 * band, 0.0), 2.0) * exp(-relD * 1.6);
      // Widened and softened deliberately: at a high frequency these stop
      // reading as light and start reading as scratches on the glass.
      col += uShallow * shaft * 0.26 * (0.35 + 0.65 * uClarity);

      // Suspended silt, drifting. Murky continents get more of it.
      float motes = smoothstep(0.9, 1.0, vnoise(vec2(P.x * 22.0, P.y * 22.0 - uTime * 0.3)));
      col += uShallow * motes * 0.14 * (1.2 - uClarity);

      col *= waterLight;

      // Bed contact shadow, so the pool sits IN the soil rather than on it.
      col *= 1.0 - smoothstep(0.09 * uPoolDepth, 0.0, above) * 0.32;

      // Reeds in the shallows. Absent on Antarctic holes.
      float reedZone = smoothstep(0.5, 0.92, vShore) * (1.0 - uCold);
      float reeds = smoothstep(0.66, 0.80, vnoise(vec2(P.x * 30.0, 0.5)))
                  * step(P.y, vBotY + 0.34 * uPoolDepth) * reedZone;
      col = mix(col, uBed * 0.28 * waterLight, reeds * 0.75);

      // Waterline. The reference draws a single pale wavy rule here and it is
      // the most recognisable thing about its pools; ours is the same idea with
      // a thin bright core over a soft sub-surface glow.
      col = mix(col, uWaterline * waterLight * 1.25, smoothstep(0.06 * uPoolDepth, 0.0, dv) * 0.6);
      col += uFoam * smoothstep(0.012 * uPoolDepth, 0.0, dv) * 0.6;

      vec3 N = vec3(0.0, 0.0, 1.0);
      col += uSunColor * ggxSpec(N, V, L, 0.32) * 0.1;

      outColor = col;
    }

    ${FRAGMENT_TAIL_GLSL}
  }
`;

/* ------------------------------------------------------------------ */
/* THE POLAR POND — a hazard signal, on a hole where hue cannot give one */
/* ------------------------------------------------------------------ */

/**
 * WHAT WAS MEASURED, and which two quantities it is a ratio between.
 *
 * Hole 125 at the tee, per-kind eroded mask (`__ice.measure(125, 'tee',
 * 'water')`), the pond's TOP SHEET alone with its cut-face section excluded:
 *
 * | surface | L | hue | L under glare |
 * |---|---:|---:|---:|
 * | walkable shelf, under the ball | 0.393 | 193.2 | 0.382 |
 * | pond, top sheet | 0.267 | 208.4 | 0.290 |
 * | pond, cut-face section | 0.318 | 199.0 | 0.322 |
 * | ice hazard, top sheet | 0.044 | 237.6 | 0.085 |
 *
 * Shelf against pond sheet is **1.40 : 1 with 15 degrees of hue**, falling to
 * **1.27 : 1** through the review's glare model. The bowl silhouette and a
 * two-pixel foam lace were carrying the entire "this costs you a stroke"
 * message, and a child scanning by lightness — about one boy in twelve — was
 * getting nothing at all.
 *
 * ## This is NOT the ball's contrast budget, and the difference matters
 *
 * Water is genuinely exempt from the 4.5 : 1 ball rule: the ball never comes to
 * rest on water, it is a penalty replayed from `lastLie`, and `rigUniforms`
 * documents why the pond passes `playClamp = 1`. Nothing here changes that.
 * What is enforced below is a different measurement with a different target —
 * SURFACE against SURFACE, hazard against the shelf it is cut into — and the
 * two were conflated once already in this project's history at the cost of a
 * whole round.
 *
 * ## Why polar only
 *
 * Because the defect is polar only, and the reason is the review's own central
 * insight: legibility here is carried by HUE first and luminance second. A
 * Congolese river sits 100+ degrees from a green fairway and is read instantly
 * whatever its value. Antarctica is the one frame where the shelf (193 deg),
 * the pond (208 deg) and the sea behind them are all the same blue, so hue has
 * nothing left to give and the luminance channel has to carry the message
 * alone. Driven off `deriveSurfacePalette().polar` rather than a continent id,
 * exactly as `polarPixelCeil` and `castHazard` are in hazard-materials.ts, so a
 * re-graded palette gets the right answer without editing this file.
 *
 * It is also, deliberately, the only scope in which this change is safe to
 * make right now: holes 45, 65, 85 and 110 all carry ponds and are part of the
 * byte-identical regression set for this workstream. Extending the treatment to
 * the other six continents is a real question and it is not this fix.
 */

/**
 * Radiance the pool interior is exposed DOWN to, as a multiple of what it
 * rendered before.
 *
 * A single common scale, not a per-channel clamp and not a re-authored deep
 * tone. That is the whole point: the layered swell, the depth-graded
 * transmission, the caustic net on the bed and the per-continent character are
 * the best work in this layer, and a clamp would flatten every one of them into
 * one tone the moment they crossed the ceiling. Scaling is an exposure change —
 * it leaves hue, saturation and every internal contrast ratio in the pool
 * exactly where the art put them, and only moves the level.
 *
 * Solved by measurement and bracketed, not guessed. The review asks for L <=
 * 0.10 in the interior; the sheet measured L50 = 0.261 before any of this.
 *
 *   0.27 -> interior L 0.052. Clears the review's target by a wide margin and
 *           measures 4.36 : 1 against the shelf. Under the glare model it is
 *           **2.79 : 1**, still under the 3 : 1 accessibility floor, because a
 *           veiling term compresses the dark end of the scale hardest and a
 *           hazard lives at the dark end by construction.
 *   0.21 -> interior L 0.040, which is where the glare ratio crosses 3 : 1.
 *
 * 0.21 is chosen, and the cost is worth stating plainly: it puts the pond in
 * the same value register as the ice hazard on the same hole (L 0.044). They
 * are still 29 degrees apart in hue, the pond alone carries a foam rim, a
 * bright cut-face section and a droplet, and — the part that decides it —
 * mistaking one hazard for the other costs a child nothing, because both cost
 * a stroke. Mistaking a hazard for the shelf costs a stroke. Spending the
 * pond/ice separation to buy the pond/shelf one is the right way round, and it
 * leaves the polar frame with a single learnable rule: dark on the ice shelf
 * means it will cost you.
 */
const POOL_INTERIOR_EXPOSURE = 0.21;

/**
 * ...and the hard ceiling that exposure alone cannot give.
 *
 * The pond's brightest fragments are not its body, they are the crest sparkle,
 * the GGX glint and the sun's forward-scatter lobe — all ADDITIVE, all applied
 * after the body colour, and the measured Lmax on the sheet was 0.608 against a
 * median of 0.261. Scaling the whole surface by enough to bring 0.608 under the
 * target would take the median to near black and throw the pond away.
 *
 * So the interior gets both: an exposure that sets the LEVEL and a ceiling that
 * bounds the SPIKES. Same division of labour, and for the same reason, as
 * `clampPlay` and `clampLit` in hazard-shaders.ts — an albedo ceiling does not
 * bound a pixel, and a level does not bound an additive highlight.
 *
 * In radiance, before tone mapping, because that is where a ceiling is
 * enforceable on all 140 holes at once: tone mapping is monotonic and identical
 * everywhere, so one constant holds whatever the sun is doing.
 */
const POOL_INTERIOR_CEIL = 0.081;

/**
 * Where the interior starts, in normalised water depth.
 *
 * `rel` is the water column over the pond's own depth, so it is 0 exactly at
 * the waterline and 1 at the deepest point. The bed's shelf runs to `rel` 0.22
 * (see SHELF_SPAN / SHELF_DEPTH in water.ts), and the band between the
 * waterline and here is the RIM — the transition the review asked to carry the
 * break. Reaching full interior at 0.24 keeps that rim narrow and hard-edged,
 * which is the read the reference wins on, rather than fading the pond out over
 * its whole width like a vignette.
 */
const POOL_RIM_END = 0.24;

/**
 * ...and how bright the rim itself is allowed to be. In radiance.
 *
 * A WIDER foam rim is the review's suggestion and it is right; a wider WHITE
 * one is a new defect, and it was measured before it was argued about. The
 * first build of this block took the rim to `uFoam` (near white, rendering
 * L 0.94 at its peak) and the widened band promptly registered as TWO new
 * ball-band decoys on hole 125's wide framing — compact bright blobs of 83 x 74
 * and 47 x 86 pixels where the rim turns a corner, against a cream ball whose
 * own footprint is 91 px. Round 2's bunkers made exactly this mistake: the
 * brightest surface in the play strip ends up being the one that was widened
 * to help.
 *
 * So the polar rim is held to about the value of the SHELF it laps against
 * rather than to white. That is the better picture as well as the safer number:
 * a polar shelf is itself near-white, so foam whiter than the shelf reads as a
 * specular highlight, while foam level with it reads as the ice edge the water
 * is lapping at. It is still five times the interior beside it, which is where
 * the rim's whole job is done.
 *
 * Solved against the measurement, and bracketed rather than guessed. The shelf
 * under the ball renders L 0.393 and the decoy counter's threshold is 0.45, so
 * the rim wants to sit clearly under both. At 0.42 the rim's brightest pixel
 * measured 0.562 — still over the threshold, because three's ACES fit divides
 * by 0.6 before the curve and this part of the range comes out at about 1.34x
 * the radiance rather than at parity. 0.30 lands the peak near 0.40, level with
 * the shelf and under the threshold, and still five times the interior beside
 * it, which is where the rim's whole job is done.
 */
const POOL_RIM_RADIANCE = 0.3;

/**
 * Rescale a colour to an exact LINEAR luminance, keeping its chromaticity.
 *
 * Not `setColorLuminance`, and the difference is the colour-space trap this
 * file's header is about. That helper grades in ARTIST sRGB, which is right for
 * a tone that will be used as an albedo. `uRimFoam` is used as RADIANCE — it is
 * mixed straight into `outColor`, a linear value on its way to the tone mapper
 * — so the number that has to be exact is the linear one.
 */
function atRadiance(c: THREE.Color, target: number): THREE.Color {
  const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return c.clone().multiplyScalar(target / Math.max(luma, 1e-4));
}

/**
 * Built on first use rather than at module scope.
 *
 * A module-scope template literal reads its imported chunks during this
 * module's own evaluation, which under Vite's HMR can run before the module
 * they come from has been re-evaluated. It shows up as `X is not defined` with
 * every pond in the game gone, which is how this one was found. A shader string
 * assembled when a material is actually created cannot be caught by that.
 */
const polarPrelude = (): string => /* glsl */ `
  uniform float uPoolExpose;
  uniform float uPoolCeil;
  uniform vec3 uRimFoam;
  uniform float uRimCeil;

  ${DROPLET_GLSL}

  /**
   * The pond's radiance ceiling. Scales all three channels by a common divisor,
   * so a pinned fragment keeps its hue and its saturation and only loses level
   * — which is what stops the pool going grey at the exact moment it goes dark.
   */
  vec3 clampPool(vec3 c, float ceiling) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return c * min(1.0, ceiling / max(luma, 1e-4));
  }
`;

const polarSurface = (): string => /* glsl */ `
      // ================= POLAR POND: THE HAZARD SIGNAL =================
      //
      // A wider, harder foam rim first. The base band is deliberately mean —
      // "a wide white ring reads as frost" — and that judgement was made when
      // the water behind it was a mid-tone. Against an interior three stops
      // darker the rim is no longer competing with the water, it is the
      // TRANSITION between two values that are now far apart, and a transition
      // has to be wide enough to see. It is still built from the same two
      // registers: a soft wet band and a hard lace edge over it.
      float wetRim = smoothstep(0.30, 0.010, rel);
      float rimFoam = smoothstep(0.55, 0.90, wetRim * 0.75 + lace * 0.45);
      rimFoam = max(rimFoam, smoothstep(0.085, 0.006, rel));
      rimFoam = clamp(max(rimFoam, foam), 0.0, 1.0);
      // Weight 1.0, not 0.9: this REPLACES the base band rather than adding to
      // it, so the near-white uFoam already mixed in a few lines above cannot
      // leak through at the core and re-create the blob this tone exists to
      // remove.
      outColor = mix(outColor, uRimFoam, rimFoam);

      // The interior: everything past the rim, minus the foam itself.
      float interior = smoothstep(0.045, ${POOL_RIM_END.toFixed(3)}, rel) * (1.0 - rimFoam);

      // Expose it down. One scale for the whole pool, so nothing the art does
      // inside it is flattened — see POOL_INTERIOR_EXPOSURE.
      outColor *= mix(1.0, uPoolExpose, interior);

      // --- the droplet ------------------------------------------------------
      // Same lattice device as the ice sheet's snowflake, same reasons, and the
      // same screen-round space imported from hazard-glyphs.ts. Centred on
      // z = 0 — the line the ball rolls along and the line the camera points
      // at — and faded out where a shape this size would land under a pixel.
      vec2 dropQ = glyphSpace(P, vec2((floor(P.x / ${DROPLET_SPACING.toFixed(3)}) + 0.5) * ${DROPLET_SPACING.toFixed(3)}, 0.0));
      float dropFade = interior * detail;
      float drop = droplet(dropQ, ${DROPLET_R.toFixed(3)}) * dropFade;
      // The same droplet drawn 22% larger; the difference is a contour hugging
      // the shape. Light core inside a dark ring is the ball's own assembly and
      // it works here for the same reason — one of the two boundaries is a
      // strong light/dark pair whatever the water under it is doing.
      float dropHalo = clamp(droplet(dropQ, ${(DROPLET_R * 1.22).toFixed(3)}) * dropFade - drop, 0.0, 1.0);

      // The mark REACHES for the top of the pool's band and is bounded by it,
      // exactly as the snowflake reaches for the ice sheet's glint tone. A glyph
      // drawn past the ceiling would be a glyph the budget does not bound, which
      // is the class of bug this whole layer's history is made of.
      outColor = mix(outColor, uWaterline * waterLight * 2.0, drop * 0.95);
      // ...and its contour, which may only darken.
      outColor *= 1.0 - dropHalo * 0.55;

      // ONE ceiling over the whole polar sheet, in two tiers, applied last so
      // nothing after the body colour can breach it.
      //
      // The first build clamped the INTERIOR only and left the rim uncapped,
      // on the reasoning that sparkle belongs at the shore. Measured, that was
      // wrong twice over: the frazil rind is mixed in at 0.62 luminance and the
      // crest sparkle and sun lobe are added on top of it, so the rim corners
      // came out at L 0.80 — bright enough that the widened band registered as
      // two fresh ball-band decoys on the wide framing. The band is not the
      // problem; an unbounded band is. Same division of labour as everywhere
      // else in this layer: a level sets the look, a ceiling bounds the spikes.
      outColor = clampPool(outColor, mix(uRimCeil, uPoolCeil, interior));
`;

export function createWaterMaterial(options: WaterMaterialOptions): THREE.ShaderMaterial {
  const { palette, continent, rig, poolDepth } = options;
  const character = CHARACTER[continent] ?? CHARACTER.africa;
  /**
   * Read from the shared derivation rather than from `character.cold`, which is
   * 0.15 on Europe and 0.20 on North America — both of which ship ponds on
   * holes in the regression set. `polar` is 0 on all six temperate palettes and
   * ~0.98 on Antarctica, which is the switch this actually wants.
   */
  const polar = deriveSurfacePalette(palette).polar > 0.5;

  // Shallow water is the palette hue pushed light and saturated (toward cyan, or
  // toward green where the continent is silty); deep water collapses to a
  // near-black navy. Deriving both from `palette.water` is what makes a
  // Micronesian lagoon and a Congolese river obviously different bodies of water
  // without hand-authoring 140 holes.
  const shallow = grade(
    palette.water,
    -0.010 + character.green * 0.05,
    1.35,
    0.42 + character.clarity * 0.14 + character.cold * 0.04,
  );
  const deep = grade(
    palette.water,
    0.03 - character.green * 0.02,
    1.4 - character.cold * 0.35,
    0.135 + character.clarity * 0.05 + character.cold * 0.1,
  );
  const bed = grade(palette.sand, character.green * 0.05, 0.5, 0.52);
  const waterline = grade(palette.water, -0.018, 1.1, 0.70);
  const foam = new THREE.Color(0xffffff).lerp(new THREE.Color(palette.water), 0.12);
  /**
   * Frazil rind on a polar shore: palette-derived, and held below the ball.
   *
   * 0.62 relative luminance sits a clear step under the polar ball's own 0.743
   * and two steps over the water beside it, which is the relationship that
   * makes it read as a crust of ice rather than as a highlight — and it takes
   * the last compact, ball-sized bright patch off the Antarctic play strip.
   */
  const rind = setColorLuminance(grade(palette.ground, 0, 0.6, 0.86).lerp(new THREE.Color(palette.water), 0.35), 0.62);
  // What a grazing reflection actually lands on: backdrop, not sky. Kept
  // light — at 0.24 lightness this alone dragged whole ponds to slate.
  const horizonBand = grade(palette.mid, 0, 0.6, 0.44);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...rigUniforms(rig),
      uShallow: { value: shallow },
      uDeep: { value: deep },
      uBed: { value: bed },
      uFoam: { value: foam },
      uRind: { value: rind },
      uWaterline: { value: waterline },
      uHorizonBand: { value: horizonBand },
      uAbsorb: { value: character.absorb },
      uClarity: { value: character.clarity },
      uCold: { value: character.cold },
      uWaveAmp: { value: 0.04 * (0.7 + character.chop * 0.45) },
      uChop: { value: character.chop },
      uSparkle: { value: 1.0 + character.cold * 0.5 },
      uPoolDepth: { value: Math.max(poolDepth, 0.15) },
      /**
       * Present only on the polar variant. Adding them unconditionally would
       * be harmless at runtime — three skips uniforms the program does not
       * declare — but the point of this whole split is that a temperate pond
       * takes literally the same code path it took yesterday, and "literally"
       * is the standard the regression set is checked against.
       */
      ...(polar
        ? {
            uPoolExpose: { value: POOL_INTERIOR_EXPOSURE },
            uPoolCeil: { value: POOL_INTERIOR_CEIL },
            uRimFoam: { value: atRadiance(foam, POOL_RIM_RADIANCE) },
            uRimCeil: { value: POOL_RIM_RADIANCE },
          }
        : {}),
    },
    vertexShader: VERT,
    /**
     * TWO PROGRAMS, and why this is a `.replace()` rather than a uniform.
     *
     * The obvious build is one shader with a `uPolar` uniform multiplying every
     * new term, so a temperate pond gets `mix(x, y, 0.0)` and comes out
     * unchanged. It is unchanged in exact arithmetic, and that is not the
     * claim being made: the acceptance test here is a SHA-256 over the rendered
     * PNG on holes 45, 65, 85 and 110, and adding terms to a shader gives the
     * driver's optimiser a different expression tree to schedule. One
     * differently-rounded fragment fails that test.
     *
     * So the temperate program's source is byte-for-byte what it was — the two
     * insertion points are comments, which the GLSL preprocessor removes before
     * anything else sees them — and the polar behaviour exists only in a second
     * program built by substituting into them.
     */
    fragmentShader: polar
      ? FRAG.replace("// __POLAR_PRELUDE__", polarPrelude()).replace(
          "// __POLAR_SURFACE__",
          polarSurface(),
        )
      : FRAG,
    fog: true,
    side: THREE.DoubleSide,
  });
  material.customProgramCacheKey = () => (polar ? "golf-hazard-water-polar-v1" : "golf-hazard-water-v2");
  return material;
}
