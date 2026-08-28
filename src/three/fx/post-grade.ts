/**
 * post-grade.ts — tone mapping, colour grade, vignette and sRGB output.
 *
 * OWNER: camera / post workstream.
 *
 * This is the LAST pass in the chain and it does five jobs in one draw, because
 * every one of them is a couple of ALU ops and splitting them into separate
 * full-screen passes would cost four extra round trips to VRAM for nothing:
 *
 *   1. exposure                 (scene-referred, linear)
 *   2. vignette                 (linear, i.e. an exposure falloff — see below)
 *   3. tone map                 (linear -> display-referred 0..1)
 *   4. grade + sRGB encode      (display-referred)
 *
 * It is now the ONLY pass in the chain: DOF and bloom were both measured out in
 * round 2 and the bloom composite that used to sit at step 4 went with them.
 * The reasoning and the numbers live in `core/post.ts`; read them before adding
 * anything back here.
 *
 * ---------------------------------------------------------------------------
 * WHY THE VIGNETTE IS APPLIED BEFORE THE TONE MAP
 * A vignette multiplied onto the *encoded* image just makes the corners grey.
 * Multiplied onto the *linear* image it behaves like the real optical effect it
 * is imitating — less light reaching the corner of the sensor — so the corners
 * roll down the tone curve instead of sliding toward mid-grey. On a sky
 * gradient that difference is the whole game: the "grey corners" version reads
 * as a dirty lens, the linear version reads as a deeper sky.
 *
 * ---------------------------------------------------------------------------
 * TONE MAPPING — the actual decision, see the report
 * Four curves are compiled in and switchable at runtime (`window.__post.tone`)
 * so the choice could be A/B'd on real frames rather than argued about:
 *
 *   ACES     three's default. Filmic, safe, and *wrong here*: it desaturates
 *            and hue-rotates exactly the bold flat primaries this art direction
 *            is built on. A 0x7ec8ff sky comes out lavender.
 *   AgX      better hue stability than ACES in the highlights, but it is even
 *            more aggressive about pulling saturation out of bright colour, and
 *            it lifts and flattens the shadow end. Worst of the four for a
 *            flat-colour cartoon.
 *   NEUTRAL  Khronos PBR Neutral. Designed to leave in-gamut colour alone and
 *            only compress what is actually clipping. Very close to correct.
 *   PUNCH    the custom curve this ships with. Below a knee it is the IDENTITY:
 *            a colour the level author picked lands on screen as exactly that
 *            colour. Above the knee it compresses the max channel and scales
 *            all three together, so highlights roll off without ever shifting
 *            hue, and only genuinely over-range values (sun core, speculars)
 *            desaturate toward white. That last clause is what keeps the sun a
 *            white disc rather than a cream blob.
 */
import * as THREE from "three";
import { PostQuad, QUAD_VERT } from "./post-quad";

export type ToneMode = "none" | "aces" | "agx" | "neutral" | "punch";

const TONE_INDEX: Record<ToneMode, number> = { none: 0, aces: 1, agx: 2, neutral: 3, punch: 4 };

export interface GradeLook {
  /** Scene-referred exposure multiplier applied before the tone curve. */
  exposure: number;
  /**
   * Per-continent exposure trim, multiplied onto `exposure`. Kept separate so a
   * continent can ask for "a third of a stop brighter than whatever the global
   * exposure happens to be" instead of pinning an absolute value that the global
   * exposure control would then silently overwrite.
   */
  exposureTrim: number;
  /** S-curve strength in display space. 1 = off. */
  contrast: number;
  /** Flat saturation multiplier. */
  saturation: number;
  /** Extra saturation applied only to already-dull pixels — protects the flag/ball. */
  vibrance: number;
  /** -1 cool .. +1 warm. */
  temperature: number;
  /** -1 green .. +1 magenta. */
  tint: number;
  /** Added into the shadow end (display space). */
  lift: [number, number, number];
  /** Multiplied into the highlight end (display space). */
  gain: [number, number, number];
  /** 0 = off. Optical falloff, applied in linear. */
  vignette: number;
  /** Larger = the darkening starts further out from centre. */
  vignetteRadius: number;
}

export const NEUTRAL_LOOK: GradeLook = {
  exposure: 1,
  exposureTrim: 1,
  contrast: 1,
  saturation: 1,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  lift: [0, 0, 0],
  gain: [1, 1, 1],
  vignette: 0,
  vignetteRadius: 0.72,
};

/**
 * Per-continent signature grades.
 *
 * The rule these follow: a grade may push a scene's *existing* bias further, it
 * may never invent a hue the palette does not already contain. Africa is warm
 * in the level data, so Africa's grade is warm. Antarctica is cold and high-key
 * in the level data, so its grade is cold and high-key. Nothing here is allowed
 * to reduce contrast — the reference wins on bold clean colour and every one of
 * these is a contrast-positive move.
 */
export const CONTINENT_LOOKS: Record<string, Partial<GradeLook>> = {
  africa: {
    // Late-afternoon savanna: warm, dusty, high sun.
    temperature: 0.16,
    saturation: 1.14,
    vibrance: 0.16,
    contrast: 1.16,
    lift: [0.012, 0.005, -0.004],
    gain: [1.02, 1.0, 0.955],
  },
  asia: {
    // Humid, hazy, slightly cool. Softer contrast so the haze reads as depth.
    temperature: -0.05,
    tint: 0.02,
    saturation: 1.1,
    vibrance: 0.14,
    contrast: 1.12,
    gain: [0.99, 1.0, 1.03],
  },
  europe: {
    // Crisp temperate light: the cleanest, most neutral, highest contrast look.
    temperature: -0.02,
    saturation: 1.12,
    vibrance: 0.12,
    contrast: 1.2,
    lift: [-0.004, -0.002, 0.004],
    gain: [1.0, 1.01, 1.0],
  },
  "north-america": {
    // Big-sky punch. The most saturated of the temperate grades.
    temperature: 0.05,
    saturation: 1.18,
    vibrance: 0.16,
    contrast: 1.18,
    gain: [1.01, 1.0, 0.995],
  },
  "south-america": {
    // Rainforest: green-leaning, deeply saturated, warm shadows.
    tint: -0.045,
    temperature: 0.03,
    saturation: 1.22,
    vibrance: 0.18,
    contrast: 1.14,
    lift: [0.006, 0.008, -0.002],
    gain: [0.985, 1.02, 0.985],
  },
  oceania: {
    // Reef light — cool, turquoise-biased, very saturated.
    temperature: -0.1,
    saturation: 1.22,
    vibrance: 0.18,
    contrast: 1.14,
    gain: [0.97, 1.01, 1.045],
  },
  antarctica: {
    // Low sun, high key, near-monochrome blue. Saturation comes DOWN and
    // contrast goes UP, which is the only way ice reads as ice and not as
    // washed-out grass.
    temperature: -0.2,
    saturation: 0.98,
    vibrance: 0.1,
    contrast: 1.24,
    exposureTrim: 1.03,
    lift: [-0.006, -0.001, 0.01],
    gain: [0.985, 1.0, 1.03],
  },
};

export function resolveLook(continent: string | null, base: GradeLook): GradeLook {
  const override = continent ? CONTINENT_LOOKS[continent] : undefined;
  if (!override) return { ...base };
  return {
    ...base,
    ...override,
    lift: (override.lift ?? base.lift).slice() as [number, number, number],
    gain: (override.gain ?? base.gain).slice() as [number, number, number],
  };
}

const GRADE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D tDiffuse;

  uniform float uExposure;
  uniform int   uTone;
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uVibrance;
  uniform vec3  uWhiteBalance;
  uniform vec3  uLift;
  uniform vec3  uGain;
  uniform float uVignette;
  uniform float uVignetteRadius;
  uniform float uAspect;

  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

  // ---- ACES (three.js' fitted RRT+ODT, for A/B only) -----------------------
  vec3 rrtAndOdtFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }
  vec3 toneAces(vec3 color) {
    const mat3 inMat = mat3(
      vec3(0.59719, 0.07600, 0.02840),
      vec3(0.35458, 0.90834, 0.13383),
      vec3(0.04823, 0.01566, 0.83777));
    const mat3 outMat = mat3(
      vec3( 1.60475, -0.10208, -0.00327),
      vec3(-0.53108,  1.10813, -0.07276),
      vec3(-0.07367, -0.00605,  1.07602));
    color = inMat * (color / 0.6);
    color = rrtAndOdtFit(color);
    return clamp(outMat * color, 0.0, 1.0);
  }

  // ---- AgX (three.js' Filament-derived implementation, for A/B only) -------
  const mat3 REC2020_TO_SRGB = mat3(
    vec3( 1.6605, -0.1246, -0.0182),
    vec3(-0.5876,  1.1329, -0.1006),
    vec3(-0.0728, -0.0083,  1.1187));
  const mat3 SRGB_TO_REC2020 = mat3(
    vec3(0.6274, 0.0691, 0.0164),
    vec3(0.3293, 0.9195, 0.0880),
    vec3(0.0433, 0.0113, 0.8956));
  vec3 agxContrast(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x
         + 0.4298 * x2 + 0.1191 * x - 0.00232;
  }
  vec3 toneAgx(vec3 color) {
    const mat3 inset = mat3(
      vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
      vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
      vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const mat3 outset = mat3(
      vec3( 1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
      vec3(-0.11060664309660323,  1.157823702216272, -0.11060664309660294),
      vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    const float minEv = -12.47393;
    const float maxEv = 4.026069;
    color = inset * (SRGB_TO_REC2020 * color);
    color = log2(max(color, 1e-10));
    color = clamp((color - minEv) / (maxEv - minEv), 0.0, 1.0);
    color = agxContrast(color);
    color = pow(max(vec3(0.0), outset * color), vec3(2.2));
    return clamp(REC2020_TO_SRGB * color, 0.0, 1.0);
  }

  // ---- Khronos PBR Neutral -------------------------------------------------
  vec3 toneNeutral(vec3 color) {
    const float startCompression = 0.8 - 0.04;
    const float desaturation = 0.15;
    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < startCompression) return color;
    float d = 1.0 - startCompression;
    float newPeak = 1.0 - d * d / (peak + d - startCompression);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
    return mix(color, vec3(newPeak), g);
  }

  // ---- PUNCH: identity below the knee, hue-locked shoulder above it --------
  vec3 tonePunch(vec3 color) {
    const float knee = 0.78;
    float peak = max(color.r, max(color.g, color.b));
    if (peak <= 1e-5) return color;
    float mapped = peak;
    if (peak > knee) {
      float over = (peak - knee) / (1.0 - knee);
      // exponential shoulder: continuous value AND slope at the knee, so there
      // is never a visible terminator line across a smooth sky gradient.
      mapped = knee + (1.0 - knee) * (1.0 - exp(-over));
    }
    vec3 scaled = color * (mapped / peak);
    // Only things genuinely over range are allowed to lose their hue. This is
    // what turns the sun core white while leaving a bright lime fairway lime.
    float blowout = smoothstep(1.0, 3.2, peak) * 0.9;
    return clamp(mix(scaled, vec3(mapped), blowout), 0.0, 1.0);
  }

  vec3 toneMap(vec3 color) {
    if (uTone == 1) return toneAces(color);
    if (uTone == 2) return toneAgx(color);
    if (uTone == 3) return clamp(toneNeutral(color), 0.0, 1.0);
    if (uTone == 4) return tonePunch(color);
    return clamp(color, 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(0.41666)) - 0.055, step(0.0031308, c));
  }

  // ---- gamut-safe contrast --------------------------------------------------
  //
  // A plain \`(x - p) * c + p\` leaves the display range at BOTH ends and is then
  // hard-clamped, which does not "add contrast" out there — it deletes the
  // gradient. Measured on the shipped look before this was fixed: the sky's blue
  // channel was pinned at 255 across 98-100% of the top of every frame (so the
  // sky ramp had no blue component left at all), and 95% of hole 110's soil band
  // had its blue channel crushed to exactly 0, flattening the strata whose whole
  // design is closely-related warm values.
  //
  // This keeps the linear slope through the middle of the range — so the tuned
  // look is untouched for anything between 0.20 and 0.80 — and replaces the
  // clip at each end with a rational roll-off that is monotonic everywhere,
  // matches the linear slope at the join, and lands EXACTLY on 0 and 1 at the
  // ends. Black stays black, white stays white, and nothing in between is lost.
  //
  // Measured after (holes 0/45/65/110/125, tee, same run, versus grade off):
  //   channel samples newly clipped to 255   8.3-21.6%  ->  0.5-7.0%
  //   channel samples newly crushed to 0     0.9-10.2%  ->  0.00-0.11%
  //   sky blue std-dev, hole 110                  1.35  ->  10.92 (source 24.2)
  //   soil blue mean, hole 110                     0.3  ->  3.7
  // and overall frame saturation moved by under 3% on four of the five holes,
  // so the look is preserved — what went away was clipping, not colour.
  //
  // g(u) = u / (1 + (1/R - 1)u):  g(0)=0, g'(0)=1, g(1)=R, g'>0 for all R>0.
  float rollOff(float u, float R) {
    return u / (1.0 + (1.0 / max(R, 1e-4) - 1.0) * u);
  }

  float contrastChannel(float x, float c, float p) {
    const float SHOULDER = 0.80;
    const float TOE      = 0.20;
    float v = (x - p) * c + p;
    float hi = (1.0 - p) * c + p;   // where x = 1 lands under the straight line
    float lo = -p * c + p;          // where x = 0 lands
    // A contrast BELOW 1 pulls both ends inward and cannot clip, so it needs no
    // roll-off — and compressing a range that is already inside [0,1] would
    // flatten the highlights instead of protecting them.
    if (v > SHOULDER && hi > 1.0) {
      float span = hi - SHOULDER;
      return SHOULDER + span * rollOff((v - SHOULDER) / span, (1.0 - SHOULDER) / span);
    }
    if (v < TOE && lo < 0.0) {
      float span = TOE - lo;
      return TOE - span * rollOff((TOE - v) / span, TOE / span);
    }
    return v;
  }

  // ---- gamut-safe saturation ------------------------------------------------
  //
  // \`mix(luma, color, amount)\` with amount up to 1.37 (global 1.12 x a continent
  // look up to 1.22, plus vibrance) walks channels straight out of [0,1]. The
  // final clamp then catches ONE channel before the others, which is not a
  // saturation boost — it is a hue rotation plus a lost gradient. Instead, work
  // out how far this particular pixel can be pushed before its first channel
  // reaches the gamut boundary, and ease into that limit.
  //
  // Because the input is already in gamut, the limit is always >= 1, so this can
  // only ever reduce a boost — it can never desaturate a pixel below its
  // authored colour.
  float chromaHeadroom(float channel, float luma) {
    float d = channel - luma;
    if (d > 1e-5) return (1.0 - luma) / d;
    if (d < -1e-5) return luma / -d;
    return 1e6;
  }

  vec3 saturateGamut(vec3 color, float luma, float amount) {
    float limit = min(chromaHeadroom(color.r, luma),
                  min(chromaHeadroom(color.g, luma),
                      chromaHeadroom(color.b, luma)));
    // Linear up to 90% of the limit, then asymptotic to it, so the transition
    // never draws a visible edge across a smooth ramp.
    float knee = 0.9 * limit;
    float s = amount <= knee
      ? amount
      : knee + (limit - knee) * (1.0 - exp(-(amount - knee) / max(limit - knee, 1e-4)));
    return luma + (color - luma) * s;
  }

  void main() {
    vec3 color = texture2D(tDiffuse, vUv).rgb;

    color *= uExposure;

    // --- optical vignette (linear, pre-tone-map). See the header note.
    if (uVignette > 0.0) {
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
      float r = length(d) / max(uVignetteRadius, 1e-3);
      float falloff = 1.0 - uVignette * smoothstep(0.55, 1.35, r);
      color *= falloff;
    }

    color = toneMap(color);
    color = linearToSrgb(color);

    // --- display-referred grade ------------------------------------------
    color *= uWhiteBalance;
    // ASC-CDL-flavoured lift/gain: lift acts on the shadow end only, gain on
    // the highlight end only, so neither one shifts mid-grey.
    color = color * uGain + uLift * (1.0 - color);
    // White balance and gain are small (<= ~4.5%) but they can still nudge a
    // near-white out of range. Bring it back before the contrast curve, whose
    // toe and shoulder are derived from a [0,1] input domain.
    color = clamp(color, 0.0, 1.0);

    if (uContrast != 1.0) {
      // Pivot at 0.42 rather than 0.5: the frame is ~60% sky, so pivoting at
      // mid-grey would push the whole image dark as contrast rises.
      color = vec3(
        contrastChannel(color.r, uContrast, 0.42),
        contrastChannel(color.g, uContrast, 0.42),
        contrastChannel(color.b, uContrast, 0.42));
    }

    float luma = dot(color, LUMA);
    float lo = min(color.r, min(color.g, color.b));
    float hi = max(color.r, max(color.g, color.b));
    float chroma = hi - lo;
    // Vibrance targets the dull pixels only, so a saturated flag or a white
    // ball is never pushed into clipping by a global saturation lift.
    float amount = uSaturation + uVibrance * (1.0 - clamp(chroma, 0.0, 1.0));
    color = saturateGamut(color, luma, amount);

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

export interface GradePass {
  quad: PostQuad;
  setLook: (look: GradeLook) => void;
  setTone: (mode: ToneMode) => void;
  setInputs: (color: THREE.Texture) => void;
  setAspect: (aspect: number) => void;
  dispose: () => void;
}

export function createGradePass(): GradePass {
  const uniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1 },
    uTone: { value: TONE_INDEX.punch },
    uContrast: { value: 1 },
    uSaturation: { value: 1 },
    uVibrance: { value: 0 },
    uWhiteBalance: { value: new THREE.Vector3(1, 1, 1) },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uVignette: { value: 0 },
    uVignetteRadius: { value: 0.72 },
    uAspect: { value: 1.6 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERT,
    fragmentShader: GRADE_FRAG,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const quad = new PostQuad(material);

  return {
    quad,
    setLook(look) {
      uniforms.uExposure.value = look.exposure;
      uniforms.uContrast.value = look.contrast;
      uniforms.uSaturation.value = look.saturation;
      uniforms.uVibrance.value = look.vibrance;
      // Temperature and tint as simple opposed channel gains. A full Bradford
      // chromatic adaptation is not worth the ALU at this strength — nobody can
      // tell the difference at +/-0.2 and this is one mad/mul.
      const t = look.temperature;
      const g = look.tint;
      uniforms.uWhiteBalance.value.set(1 + t * 0.09 + g * 0.03, 1 - g * 0.045, 1 - t * 0.09 + g * 0.03);
      uniforms.uLift.value.fromArray(look.lift);
      uniforms.uGain.value.fromArray(look.gain);
      uniforms.uVignette.value = look.vignette;
      uniforms.uVignetteRadius.value = look.vignetteRadius;
    },
    setTone(mode) {
      uniforms.uTone.value = TONE_INDEX[mode] ?? TONE_INDEX.punch;
    },
    setInputs(color) {
      uniforms.tDiffuse.value = color;
    },
    setAspect(aspect) {
      uniforms.uAspect.value = aspect;
    },
    dispose() {
      quad.dispose();
    },
  };
}
