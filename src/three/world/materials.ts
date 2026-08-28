/**
 * materials.ts — the shared procedural material library.
 *
 * Everything the world renders is generated in the shader. There are no texture
 * files anywhere in this project and there must not be: the reference art is
 * licensed for study only, a build step would have to be introduced to ship
 * atlases, and — the real reason — 140 holes across 7 continent palettes get
 * their surface treatment for free when the treatment is a function of the
 * palette rather than a painted image.
 *
 * Two things live here:
 *
 *  1. `GLSL_NOISE` — hashes, value noise and fbm as a string chunk, so terrain,
 *     props, water and fx all speckle with the *same* noise field. Two layers
 *     that use different hashes look like two pieces of art; two layers that
 *     share one look like one world.
 *
 *  2. `deriveSurfacePalette()` — turns the ten authored `CoursePalette` hexes
 *     into the ~20 related tones a believable ground needs. Derivation is done
 *     in HSL *before* the sRGB→linear conversion, because "same hue, lower
 *     value" is a statement about the artist's colour, not about photons. The
 *     ART_BRIEF is explicit that the reference's soil variety comes from value,
 *     not from new hues (§2.4), and that is exactly what a lightness multiplier
 *     on a fixed hue gives you.
 */
import * as THREE from "three";
import type { CoursePalette } from "../../levels";
import { hexOf, lumaCeilingForWhite, setLuminance } from "./materials-luma";

/* ------------------------------------------------------------------ */
/* GLSL                                                                */
/* ------------------------------------------------------------------ */

/**
 * Hash / value-noise / fbm chunk. Prefixed `g` so it can be injected into
 * three's own shaders without colliding with anything in ShaderChunk.
 *
 * The hashes are Dave Hoskins' well-known integer-free variants: cheap, stable
 * across drivers, and — critically for a world-locked texture — a pure function
 * of world position, so nothing swims when the camera moves.
 */
export const GLSL_NOISE = /* glsl */ `
  float gHash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float gHash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 gHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float gNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = gHash21(i);
    float b = gHash21(i + vec2(1.0, 0.0));
    float c = gHash21(i + vec2(0.0, 1.0));
    float d = gHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  /** 2 octaves — for slow, large shapes where a 4-octave sum would just cost ALU. */
  float gFbm2(vec2 p) {
    float v = 0.0;
    float a = 0.58;
    for (int i = 0; i < 2; i++) {
      v += a * gNoise(p);
      p = p * 2.07 + 17.3;
      a *= 0.5;
    }
    return v;
  }

  /** 4 octaves — for surface detail that has to hold up close to the ball. */
  float gFbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * gNoise(p);
      p = p * 2.03 + 11.7;
      a *= 0.5;
    }
    return v;
  }

  /**
   * Scattered round specks on a jittered lattice. One call gives pebbles in the
   * soil, grit in the sand and sparkle on the ice — the only difference is the
   * cell size and what the caller does with the result.
   *
   * Returns x = coverage 0..1, y = a per-speck random for tinting.
   */
  vec2 gSpecks(vec2 p, float density, float radius) {
    vec2 cell = floor(p);
    vec2 f = fract(p) - 0.5;
    vec2 jitter = (gHash22(cell) - 0.5) * 0.62;
    float d = length(f - jitter);
    float present = step(1.0 - density, gHash21(cell + 7.31));
    float cover = (1.0 - smoothstep(radius * 0.55, radius, d)) * present;
    return vec2(cover, gHash21(cell + 19.13));
  }
`;

/* ------------------------------------------------------------------ */
/* Palette derivation                                                  */
/* ------------------------------------------------------------------ */

const hsl = { h: 0, s: 0, l: 0 };

/**
 * COLOUR-SPACE CONTRACT — the single easiest thing to get wrong in this file.
 *
 * `ColorManagement` is enabled (three's default since r152), which means
 * `new THREE.Color(0x9b5a28)` has ALREADY decoded sRGB → linear and is storing
 * linear working-space components. Two consequences, both of which previously
 * bit this project:
 *
 *  • `getHSL()` / `setHSL()` default to the *working* space, so round-tripping
 *    through them without naming a space gives you the HSL of the linear
 *    values — where `#9b5a28` has lightness 0.17, not 0.38. Every "make this
 *    50% lighter" then lands somewhere else entirely.
 *  • Calling `.convertSRGBToLinear()` afterwards decodes a *second* time.
 *    `#9b5a28` lifted 1.5× came out as `#7d2708` — which is precisely the dark
 *    maroon void the soil used to render as.
 *
 * So: name `SRGBColorSpace` on both ends (artist-space HSL, which is what these
 * multipliers are tuned in), and never convert again on the way out.
 */
/**
 * Lightness is moved as a fraction of the REMAINING HEADROOM, not multiplied.
 *
 * `lift = +0.4` means "40% of the way from here to white", `-0.4` means "40% of
 * the way to black". A plain multiplier looks fine on Africa's `#9b5a28`
 * (l = 0.38) and destroys Antarctica's `#9dc2c8` (l = 0.70), where ×1.5 clips
 * to flat white and the entire strata stack disappears. Every one of these
 * constants has to work on all seven authored palettes, so none of them may be
 * a raw scale.
 */
function relight(l: number, lift: number): number {
  const next = lift >= 0 ? l + (1 - l) * lift : l * (1 + lift);
  return THREE.MathUtils.clamp(next, 0.02, 0.97);
}

function regrade(c: THREE.Color, lift: number, saturation: number, hueShift: number): THREE.Color {
  c.getHSL(hsl, THREE.SRGBColorSpace);
  c.setHSL(
    (hsl.h + hueShift + 1) % 1,
    THREE.MathUtils.clamp(hsl.s * saturation, 0, 1),
    relight(hsl.l, lift),
    THREE.SRGBColorSpace,
  );
  return c;
}

function shade(hex: number, lift: number, saturation = 1, hueShift = 0): THREE.Color {
  return regrade(new THREE.Color().setHex(hex, THREE.SRGBColorSpace), lift, saturation, hueShift);
}

/** Blend two authored hexes, then regrade. Returns linear working space. */
function blend(a: number, b: number, t: number, lift = 0, saturation = 1, hueShift = 0): THREE.Color {
  const c = new THREE.Color().setHex(a, THREE.SRGBColorSpace);
  c.lerp(new THREE.Color().setHex(b, THREE.SRGBColorSpace), t);
  return regrade(c, lift, saturation, hueShift);
}

/**
 * Hex-space twins of the two above.
 *
 * The luminance budget composes as `grade -> pin value`, and pinning has to
 * happen LAST or the grade undoes it. Doing the grade in hex keeps the whole
 * chain in authored sRGB and leaves exactly one conversion, at the end.
 */
const gradeHex = (hex: number, lift: number, saturation = 1, hueShift = 0): number =>
  hexOf(shade(hex, lift, saturation, hueShift));

const blendHex = (a: number, b: number, t: number, lift = 0, saturation = 1, hueShift = 0): number =>
  hexOf(blend(a, b, t, lift, saturation, hueShift));

/** Sun colour used for grazed edges. Warm, not white — a white rim reads as CG. */
const SUNLIGHT = new THREE.Color(0xfff1cf);

/* ------------------------------------------------------------------ */
/* THE VALUE BUDGET                                                    */
/* ------------------------------------------------------------------ */

/**
 * Contrast the ball must clear against anything it can come to rest on.
 * 3:1 is the WCAG floor for a non-text graphic; the review sets 4.5:1 because a
 * golf ball is small, moving, and the only thing in the frame the player tracks.
 */
export const BALL_CONTRAST_TARGET = 4.5;

/**
 * Rendered-pixel luminance ceiling implied by that target for a white ball.
 * `1.05 / 4.5 - 0.05 = 0.1833`. Quoted here so the number in the review and the
 * number in the code are provably the same number.
 */
export const PLAY_SURFACE_PIXEL_CEIL = lumaCeilingForWhite(BALL_CONTRAST_TARGET);

/**
 * ALBEDO luminance ceiling for every play surface — the number this file can
 * actually control.
 *
 * Albedo is not what the reviewer measures; the reviewer measures pixels, and
 * between the two sit the key light, the ambient fill and ACES tone mapping.
 * Solved back from a measured frame rather than guessed:
 *
 *   • Round 0 fairway: albedo L = 0.527 rendered to pixel L = 0.681.
 *   • ACES maps radiance 0.615 -> 0.681, so the scene gain is 0.615 / 0.527 = 1.17.
 *   • The pixel ceiling 0.1833 is ACES of radiance 0.132, i.e. albedo 0.113.
 *
 * Solved against the BRIGHTEST hole in the verification set rather than the
 * mean, because "every surface it can rest on" is a worst-case claim. At 0.125
 * the brightest measured fairway (hole 12) rendered at 0.153 against a 0.183
 * ceiling; 0.145 spent that headroom and put hole 12 at 4.4954 : 1, which is a
 * fail by half a thousandth. 0.140 is the same trade with the rounding error
 * bought back.
 *
 * For scale, the same measurement run on the REFERENCE's own screen pixels puts
 * its fairway at (27, 156, 19) = 0.241, i.e. 3.61 : 1 under a white ball. The
 * reference does not meet this target and never did; it wins the ball read by
 * silhouetting against its dark band instead. We are asked to do both.
 *
 * If the lighting rig changes materially this constant has to be re-solved, not
 * re-guessed — the arithmetic above is the procedure.
 */
export const PLAY_ALBEDO_CEIL = 0.14;

/**
 * Per-palette correction on that ceiling, and it only applies to polar.
 *
 * ON A POLAR HOLE THE CEILING IS NOT A CEILING, IT IS A TARGET.
 *
 * `PLAY_ALBEDO_CEIL` above is solved for a pure white ball, where contrast is
 * monotonic: the darker the ground, the better the ball reads, so a ceiling is
 * the right shape of rule and lower is always safer. Two things make that false
 * on Antarctica.
 *
 * First, the polar ball is not white. It is cream — measured on screen at
 * (249, 219, 171), relative luminance 0.735 — inside a near-black contour ring
 * measured at 0.0014, and now inside a light outer halo as well. A ball built
 * light / dark / light reads against ANY background, because whatever the ground
 * does, one of its two boundaries is a strong light-dark pair. Measured by the
 * ball workstream on this palette: 11.95 : 1 against ice, 4.60 : 1 against the
 * fairway, 3.25 : 1 against the fairway under glare. The ball is not the
 * constraint on this continent and holding the ground down for it buys nothing.
 *
 * Second, holding it down cost a great deal. At the shipped 0.88 the rendered
 * polar play surface was 0.081 against a background band at 0.088 and a cut face
 * at 0.068 — 1.06 : 1 and 1.11 : 1, with one degree of hue across all three. A
 * child was being asked to putt on a blue surface with no visible edge anywhere
 * on it. Contrast at the dark end of the scale is extremely expensive: the 0.05
 * term in the WCAG ratio dominates below about 0.1, so two surfaces both under
 * 0.09 can differ by 30% in albedo and still measure 1.1 : 1. The only way a
 * ground plane gets a 3 : 1 break against a dark band AND a dark rock face is to
 * stop being dark itself.
 *
 * So the polar surface is lifted to a genuine snowfield value. Measured on hole
 * 125 it renders (89, 188, 213) — a pale glacier cyan at luminance 0.429 — and
 * everything it must separate from now only has to fit under
 * (0.429 + 0.05) / 3 - 0.05 = 0.110, which is easy rather than impossible. The
 * shipped ratios are 7.2 : 1 against the background band and 6.7 : 1 against the
 * cut face, against 1.06 and 1.11 before.
 *
 * It also fixes the hazard read for free: an ice hazard pinned at the
 * conservative white-ball ceiling is now unmistakably DARKER than the shelf it is
 * cut into (1.9 : 1 on hole 125, 4.8 : 1 on 133), where before it was slightly
 * brighter than the ground and 6 degrees away from it in hue.
 *
 * If this number is ever revisited: isolate the layer first
 * (`__golf.setLayerVisible('water', false)`), and measure the ball's OUTER
 * boundary as well as its core. Every wrong value this constant has held came
 * from measuring one surface and one edge.
 */
const polarCeilScale = (polar: number): number => THREE.MathUtils.lerp(1, 4.35, polar);

/**
 * The colour of the rock under an ice sheet, and the single most important hex
 * in this file.
 *
 * `levels.ts` authors Antarctica's `soil` as `#9dc2c8` — a pale blue-grey, which
 * is a defensible reading of "glacier ice seen in cross-section" and is also the
 * root cause of the worst-scoring frames in the set. With it, the polar holes
 * measured play surface 210 deg, background 210 deg, underground 203 deg: one
 * hue for the ground, the sea behind it and the rock beneath it, at 1.06 : 1 and
 * 1.11 : 1. A six-year-old was being asked to putt on a blue surface, and blue
 * means water.
 *
 * Every other continent gets its vertical break for free because its soil is
 * warm: a lime fairway over an orange cut face is 60-90 deg of hue apart and the
 * eye separates them instantly even though the two are within a stop of each
 * other in value. The reference game's crudest frame reads at 1.40 : 1 for
 * exactly this reason. Antarctica had spent that budget on plausibility.
 *
 * So the polar palette's soil is REPLACED here rather than in `levels.ts` (which
 * is authored data and is not ours to re-author): dark dolerite brown, hue 26
 * deg, which is both the honest colour of Transantarctic bedrock and the one
 * change that gives the polar holes the same vertical hue break the other six
 * continents already have.
 */
const POLAR_BEDROCK = 0x8a5a22;

/**
 * The white snow is allowed to be. Faintly cyan rather than neutral, so the
 * cornice reads as lit snow over blue ice instead of as a grey stripe, and so it
 * stays on the cold side of the cream ball it has to sit near.
 */
const POLAR_SNOW = 0xeaf7ff;

/**
 * Ceiling for loose ground clutter — pebbles, drifts, tufts, ripples — as a
 * fraction of the play surface's own clamp.
 *
 * A washed-screen simulation of hole 65 found SIX objects on the fairway that a
 * player could not tell from the ball. They were not the wrong shape; they were
 * the wrong VALUE. Holding every scattered object below the surface it sits on
 * means clutter can only ever read as texture, never as a target. 0.55x is about
 * a stop and a half down, which is unambiguous even at thumbnail size.
 */
export const SCATTER_CEIL_FRACTION = 0.55;
/**
 * Polar palettes get a much softer version of the same rule, and the reason is
 * that the rule is about the BALL, not about tidiness.
 *
 * A clutter ceiling at 0.55x makes sense against a lit green fairway, where
 * anything approaching the ground's own value is also approaching the ball's.
 * Against Antarctica's mid-tone blue it puts ice chips at 0.064 albedo — near
 * black — and a scatter of black grit on an ice shelf is its own kind of wrong.
 * At 0.9x they sit level with the ice and read by form and shading alone, which
 * is exactly what a chip of ice on ice does, and nothing ground-coloured has
 * ever been mistaken for a golf ball.
 *
 * NOTE, since the reasoning has moved under it: clutter is now scaled off
 * `playClamp`, which no longer tracks the polar shelf, so polar chips sit about
 * half the shelf's value rather than level with it. That turns out to be the
 * better picture as well as the safer one — a chip with a value of its own reads
 * as a chip, where one that matched the ice read as a smudge on it.
 */
export const POLAR_SCATTER_CEIL_FRACTION = 0.9;
/** Standing vegetation is large and unmistakably tree-shaped, so it gets more room. */
export const FOLIAGE_CEIL_FRACTION = 0.8;

export interface SurfacePalette {
  /* grass / snow skin */
  skinLit: THREE.Color;
  skinHi: THREE.Color;
  skinDeep: THREE.Color;
  skinRim: THREE.Color;
  /* long, unmown grass */
  roughLit: THREE.Color;
  roughDeep: THREE.Color;
  /* hazard surfaces */
  sandLit: THREE.Color;
  sandDeep: THREE.Color;
  iceLit: THREE.Color;
  iceDeep: THREE.Color;
  bedLit: THREE.Color;
  bedDeep: THREE.Color;
  /* soil cross-section */
  soilA: THREE.Color;
  soilB: THREE.Color;
  soilTop: THREE.Color;
  soilDeep: THREE.Color;
  soilSeam: THREE.Color;
  soilRoot: THREE.Color;
  /**
   * 0 = temperate (Africa..Oceania), 1 = polar. Drives gloss and the amount of
   * blue that gets pushed into shadow, so Antarctica reads as compacted snow
   * over glacial ice rather than as very pale grass over very pale mud.
   */
  polar: number;
  /**
   * Per-fragment albedo luminance ceiling for everything the ball can come to
   * rest on OTHER than the terrain's own walkable skin — hazard bodies, ground
   * clutter, the submerged bed. Solved for a pure white ball and identical on all
   * seven palettes, so a consumer that just wants "the safe ceiling" can take
   * this one and stop thinking.
   */
  playClamp: number;
  /**
   * The terrain's own walkable surface ceiling. Equal to `playClamp` on the six
   * temperate palettes; on polar it is deliberately much higher, because the
   * polar ball is cream inside a black ring and its structural floor is
   * maximised by a MID-VALUE ground rather than by the darkest one available —
   * see polarCeilScale for the arithmetic. Only terrain.ts should use this.
   */
  skinClamp: number;
  /** Ceiling for loose ground clutter on this palette. */
  scatterCeil: number;
  /** Ceiling for standing vegetation on this palette. */
  foliageCeil: number;
}

/**
 * How "polar" a palette is, measured off the authored ground colour rather than
 * hard-coded per continent — a new continent, or a re-graded Antarctica, gets
 * the right treatment without touching this file.
 */
function polarity(groundHex: number): number {
  // Read straight off the authored hex — these are artist-space sRGB bytes, and
  // going through THREE.Color would only add a conversion to undo.
  const r = ((groundHex >> 16) & 255) / 255;
  const g = ((groundHex >> 8) & 255) / 255;
  const b = (groundHex & 255) / 255;
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  // Chroma, not HSL saturation: `#d8f3f7` is a near-white, yet its HSL
  // saturation is 0.66, because HSL saturation blows up near the top of the
  // lightness range. Max-minus-min is the honest measure of "how much colour is
  // in this", and it is what actually separates snow from grass.
  const pale = THREE.MathUtils.smoothstep((hi + lo) * 0.5, 0.6, 0.85);
  const washed = 1 - THREE.MathUtils.smoothstep(hi - lo, 0.1, 0.35);
  return Math.min(pale, washed);
}

export function deriveSurfacePalette(p: CoursePalette): SurfacePalette {
  const polar = polarity(p.ground);
  /**
   * TWO CEILINGS, and the distinction is the whole reason the polar boost is
   * safe to apply at all.
   *
   * `skinCeil` governs the WALKABLE surface this file's terrain draws — the one
   * whose value is solved against the ball's two boundaries in polarCeilScale.
   * `ballCeil` is the conservative white-ball ceiling and governs everything
   * else: hazard bodies, ground clutter, submerged bed. They are the same number
   * on the six temperate palettes and diverge only on polar.
   *
   * Handing the polar boost to every consumer was tried and measured: the ice
   * hazard tracks `playClamp`, so it rose with the shelf and ended up BRIGHTER
   * than the ground it is cut into — 0.233 against 0.177, ten degrees apart. A
   * hazard that out-values the fairway is not a hazard, it is a highlight.
   *
   * Keeping the two apart is what turns the lift into a hazard fix as well as a
   * legibility fix: the shelf climbs to a snowfield value while everything cut
   * into it stays at the conservative one, so a crevasse now reads as a hole.
   */
  const skinCeil = PLAY_ALBEDO_CEIL * polarCeilScale(polar);
  const ballCeil = PLAY_ALBEDO_CEIL;
  const ceil = skinCeil;
  const playClamp = ballCeil * 1.18;
  const skinClamp = skinCeil * 1.18;
  const color = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

  /**
   * The cut face is rock on every palette now — see POLAR_BEDROCK. Blending
   * rather than switching keeps this a continuous function of `polarity()`, so a
   * future re-graded palette that lands half-polar still gets a sensible answer
   * instead of falling off a cliff at some threshold.
   */
  const soilSource = blendHex(p.soil, POLAR_BEDROCK, polar);

  /**
   * Absolute albedo luminance for the strata, NOT a multiple of `ceil`.
   *
   * On temperate palettes the two are tied on purpose: the reference's soil is
   * level with its grass in value and sings entirely on chroma, and `ceil * 3.2`
   * reproduces that. On polar the ceiling is now high — it describes a bright ice
   * sheet — and tying the rock to it would drag the cut face up with the ice and
   * throw away the value break at the same moment the hue break arrives.
   *
   * The polar numbers are solved backwards from the review's target: the play
   * surface renders near 0.17, so 3 : 1 against it needs the strata under 0.023
   * ON SCREEN. The cut face is a vertical plane under a low sun and returns about
   * a third of its albedo, so the albedo ladder below lands the visible mean
   * there. It is genuinely dark — a rock shelf in the shadow of its own ice
   * cliff — and all of its warmth is bought with chroma, exactly the trade the
   * reference makes with its own strata.
   */
  const strata = (temperate: number, polarAbs: number): number =>
    THREE.MathUtils.lerp(ballCeil * temperate, polarAbs, polar);

  // Which way "deeper" moves the hue. Warm earth gets redder with depth — and
  // now that the polar cut face is rock rather than ice, that is true on every
  // palette, so the sign no longer flips.
  const deepHue = -0.018;

  /**
   * THE PLAY SURFACE, IN ONE PLACE.
   *
   * Round 0 lifted the authored ground by +0.26 lightness and x1.55 saturation
   * and then added an emissive pass on top, which is how a leaf green became a
   * near-neon (74-155, 247-253, 51-95). In luminance that is almost white, and a
   * white ball on it measured 1.01 : 1.
   *
   * The hue work is kept — a fairway should be a confident, saturated green, not
   * a sad olive — but the VALUE is no longer an opinion. Chroma is pushed first,
   * value is pinned last, and because pinning is a multiply in linear light the
   * saturation survives the drop intact.
   *
   * The polar case needs one extra move. Antarctica's authored ground is
   * `#d8f3f7`, a near-neutral: scale that to a tenth of its luminance and you get
   * grey, which is the "grey and sad" outcome the review explicitly rules out.
   * So chroma is IMPORTED from the palette's own water before the value is
   * pinned, which turns snow-over-ice into a deliberate mid-tone glacier blue —
   * and then `skinRim` puts the white back where it belongs, on the top edge.
   */
  const skinBase = blendHex(
    p.ground,
    // Nearly all the way to the water hue on a polar palette, so the ice takes
    // its colour from the sea it is floating on rather than from the authored
    // near-white `ground`, which carries no usable chroma at all.
    p.water,
    0.95 * polar,
    0,
    /**
     * SATURATION AND VALUE TRADE, and the polar figure inverted when the value
     * did. At an albedo near 0.12 the polar ice needed x1.95 just to keep any
     * colour at all — a near-white hemisphere ambient adds a neutral term the
     * palette cannot see, and it flattens a dark cold surface to slate. Lifted to
     * a snowfield value the same x1.95 rendered (28, 195, 217): chroma 0.74, a
     * tropical lagoon turquoise, which fails the brief in the opposite direction
     * from grey and sad. Snow and glacier ice are PALE — a white with a cold
     * cast — and the review asks for exactly that: "near-white or pale cyan".
     * The polar figure has to go a long way down, and the reason is the pinning
     * step rather than the multiplier: `setLuminance` scales linear components,
     * and lifting a saturated cyan to a snowfield value CLIPS its blue channel,
     * after which the correction passes push red and green up to compensate. The
     * clip re-saturates whatever the multiplier just took out: x0.9 and x1.95
     * differed by less than a tenth of a unit of rendered chroma. x0.5 leaves
     * enough headroom that the pin is a small scale rather than a clipping one,
     * and the ice arrives at albedo `#86d5ce`, chroma 0.31 — a colour, and ice.
     */
    THREE.MathUtils.lerp(1.34, 0.5, polar),
    /**
     * Hue rotation, and the two palettes want it in opposite directions.
     *
     * Temperate: a touch toward yellow — the reference's fairway sits at roughly
     * 95 deg (lime), the authored `ground` hexes at ~106 deg (leaf green).
     *
     * Polar: a real rotation OFF the water. Antarctica's `water` is `#3aa6d4` at
     * hue 198 and its `skyTop` is hue 206, so a play surface derived from the
     * water rendered at 210 — the same hue as the hazard it must be told apart
     * from, the same hue as the band behind it, and the same hue as the sky. The
     * -25 deg here lands the walkable ice near 191 on screen: a glacier cyan,
     * which is both the honest colour of compacted blue ice and far enough off
     * the sea and the sky for a child to see where the ground stops.
     *
     * Rotate it and the SATURATION together or not at all — the two interact.
     * Desaturating pulls the rendered hue several degrees toward the ambient, so
     * the pass that took the ice from chroma 0.62 to 0.50 also walked it from 189
     * to 194 and quietly spent five of the sixty degrees this rotation exists to
     * protect.
     */
    THREE.MathUtils.lerp(-0.02, -0.0695, polar),
  );
  const skinShadeBase = blendHex(p.groundDark, p.water, 0.86 * polar, 0, 1.2, -0.055 * polar);

  return {
    // Fairway sits a shade under the ceiling so sand — which a player expects to
    // read as the lighter surface — can sit ON it without either breaking the
    // ball's contrast budget.
    skinLit: color(setLuminance(skinBase, ceil * 0.95)),
    // The broad tonal patches. Same value, LESS chroma — at a fixed luminance a
    // desaturated version reads as the lighter one, so the turf still varies
    // without any of it climbing toward the ball.
    skinHi: color(setLuminance(gradeHex(skinBase, 0, 0.8, -0.016 * (1 - polar)), ceil * 1.02)),
    skinDeep: color(setLuminance(skinShadeBase, ceil * 0.44)),
    /**
     * The sun-grazed bevel, and the one place the value budget is deliberately
     * spent: this is the reference's bright line along the top of its grass
     * ribbon, and it is most of why that ribbon reads as a crafted contour
     * rather than as a coloured band.
     *
     * It costs nothing in ball contrast because of where it lives. `rim` peaks
     * mid-fillet at |z| ~ 3.0-3.2 and is exactly zero on the crown; the ball
     * plays at z = 0. A bright edge and a dark playfield are not in conflict —
     * they are two different parts of the mesh.
     *
     * On polar palettes it goes nearly white, which is the "mid-tone blue ice
     * with a white top edge" the review asks for, expressed as geometry.
     */
    /**
     * POLAR TAKES A DIFFERENT WHITE, and the old one was the single most
     * conspicuous defect in the set.
     *
     * `SUNLIGHT` is `#fff1cf`, a warm key. Mixing 80% of it into the ice and
     * pinning the result produced `#c6c6ba` — hue 60 deg, chroma 0.047. A warm
     * putty grey, drawn as a ribbon the full width of the frame along the top of
     * the slab, reading as neither snow nor ice nor rock. A critic called it "the
     * most obviously unfinished element in any of the eleven frames" and was
     * right: it is the one colour in the polar palette that is not a decision.
     *
     * Snow under a low sun IS slightly warm, but it is a WHITE with a warm cast,
     * not a beige. So the polar rim mixes toward a cold near-white and takes only
     * a trace of the sun's warmth on top, then sits high enough to be the
     * brightest ground in the frame. terrain.ts spends it as a snow cornice with
     * a hard lower edge rather than as a soft bevel — see the polar branch there.
     *
     * It has to stay clear of the crown, which is itself a snowfield now: at 0.80
     * against a 0.571 surface the lip is still a distinct catch of light, where
     * at the old 0.56 it would have been DARKER than the ground it edges.
     */
    skinRim: color(
      setLuminance(
        blendHex(
          blendHex(skinBase, POLAR_SNOW, 0.88 * polar),
          SUNLIGHT.getHex(THREE.SRGBColorSpace),
          THREE.MathUtils.lerp(0.4, 0.14, polar),
        ),
        THREE.MathUtils.lerp(0.4, 0.8, polar),
      ),
    ),

    // Rough is longer and unmown: darker, duller, and pushed away from the
    // fairway's hue so the two never read as the same material at a distance.
    // Rough cannot be modelled as taller geometry — the rendered surface has to
    // stay exactly on the physics heightfield or the ball floats — so the whole
    // "this is longer grass" read has to come from colour and texture.
    roughLit: color(setLuminance(blendHex(skinBase, skinShadeBase, 0.72, 0, 0.82), ceil * 0.58)),
    roughDeep: color(setLuminance(skinShadeBase, ceil * 0.3)),

    // Sand keeps its authored hue and gains chroma, then lands ON the ceiling —
    // the lightest thing the ball is ever allowed to sit on, and still 4.5 : 1
    // under a white ball. An `#e3c169` beach at its authored value measures 0.55
    // and puts the ball at 1.6 : 1; the same hue at 0.10 is a rich ochre.
    sandLit: color(setLuminance(gradeHex(p.sand, 0, 1.3), ballCeil * 0.9)),
    sandDeep: color(setLuminance(gradeHex(p.sand, 0, 1.5, 0.006), ballCeil * 0.46)),

    // Ice is a MID-TONE BLUE, not bleached white. Hole 125 scored 24/100 with a
    // white ball on white ice under a white sky; the single move that fixes it is
    // giving the ice a value of its own. Derived from the palette's water so an
    // alpine ice hazard and an Antarctic shelf both stay in their own family.
    //
    // On polar it is now pinned WELL BELOW the walkable surface rather than just
    // above it. An ice HAZARD is a hole in the shelf, and the shelf itself is the
    // brightest ground in the frame; when the two were within 2% of each other in
    // value and 5 deg in hue there was nothing to tell a player that one of them
    // swallows the ball. Dark and deep is also what a crevasse looks like.
    iceLit: color(setLuminance(blendHex(p.water, p.distant, 0.22, 0, 1.15), ballCeil * THREE.MathUtils.lerp(1.02, 0.72, polar))),
    iceDeep: color(setLuminance(blendHex(p.water, p.accent, 0.4, 0, 1.2, 0.01), ballCeil * THREE.MathUtils.lerp(0.44, 0.3, polar))),

    // Submerged bed: no grass, silt and wet soil tinted by the water above it —
    // and on polar that is now wet ROCK, which is the same change as the strata.
    bedLit: color(setLuminance(blendHex(soilSource, p.water, 0.36, 0, 0.85), ballCeil * THREE.MathUtils.lerp(0.52, 0.34, polar))),
    bedDeep: color(setLuminance(blendHex(soilSource, p.water, 0.52, 0, 0.9), ballCeil * THREE.MathUtils.lerp(0.28, 0.17, polar))),

    // --- soil strata ------------------------------------------------------
    // Two closely-related band colours plus a value ladder in the shader is what
    // produces the reference's 7-9 bands "close in hue, varied in value".
    // Saturation is pushed hard here: the authored soils carry a real blue
    // component (`#9b5a28` → b = 40) and the hemisphere fill adds more, so
    // straight-through they land near `#8f5535` on screen against a reference
    // that measures `#924413` — same value, visibly less colour.
    //
    // THE VALUE IS TIED TO THE FAIRWAY'S, and that is the change that matters.
    // Round 0 lifted `soilA` by +0.44 lightness, landing it at albedo 0.436 —
    // nearly five times the fairway's new value. A cut face five times brighter
    // than the play line owns the frame, and the eye goes to the biggest
    // brightest shape every time.
    //
    // The multipliers themselves come from measuring the REFERENCE, which turns
    // out to be the single most counter-intuitive number in this whole pass. Its
    // soil looks like hot orange and reads as the brightest mass in the picture;
    // sampled, it is (153, 66, 15) = **luminance 0.108**, which is the same
    // value as its dark navy band (0.094) and less than half its grass (0.241).
    // The soil is not bright, it is SATURATED — all of that read is hue and
    // chroma against a desaturated blue neighbour, none of it is value.
    //
    // So the strata are pinned near 0.10 rendered, matching the reference almost
    // exactly, and every drop of "warm and cheerful" is bought with saturation
    // instead. An earlier version of this pass had them at 0.026, which is the
    // opposite mistake to round 0's and just as wrong.
    //
    // POLAR RUNS THE SAME LADDER ON DIFFERENT ROCK, AT ITS OWN ABSOLUTE VALUES.
    // The hue break arrives from POLAR_BEDROCK; the value break arrives from
    // `strata()`, which stops pinning the cut face to a ceiling that now
    // describes a bright ice sheet. Saturation is pushed harder on polar than on
    // temperate for the reason the paragraph above gives: a near-white polar
    // ambient adds a neutral term the palette cannot see, so the rock has to
    // start further out to arrive anywhere.
    soilA: color(setLuminance(gradeHex(soilSource, 0, THREE.MathUtils.lerp(1.5, 1.75, polar)), strata(3.2, 0.088))),
    soilB: color(setLuminance(gradeHex(soilSource, 0, THREE.MathUtils.lerp(1.6, 1.85, polar), deepHue * 0.6), strata(1.45, 0.052))),
    // A humus band immediately under the skin — cooler and darker than the rock.
    // On an ice shelf it is frozen till: the dirty, gritty line where the ice has
    // been dragging the bedrock along with it.
    soilTop: color(setLuminance(gradeHex(soilSource, 0, 1.0, -deepHue * 0.4), strata(1.3, 0.038))),
    soilDeep: color(setLuminance(gradeHex(soilSource, 0, 1.25, deepHue), strata(0.7, 0.017))),
    // Thin pale seams cutting across bands. The only soil tone allowed above the
    // play surface's value, because it is a line a few pixels wide and the
    // reference's strata sheet is full of them.
    soilSeam: color(setLuminance(gradeHex(soilSource, 0, 0.9), strata(5.4, 0.2))),
    soilRoot: color(setLuminance(gradeHex(soilSource, 0, 1.15, -deepHue * 0.5), strata(0.48, 0.03))),

    polar,
    playClamp,
    skinClamp,
    scatterCeil: playClamp * THREE.MathUtils.lerp(SCATTER_CEIL_FRACTION, POLAR_SCATTER_CEIL_FRACTION, polar),
    foliageCeil: playClamp * FOLIAGE_CEIL_FRACTION,
  };
}
