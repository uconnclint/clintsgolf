/**
 * scatter-value.ts — the value ceiling for ground clutter.
 *
 * OWNER: legibility / value-staging workstream.
 *
 * THE DEFECT THIS EXISTS TO CLOSE
 * Round 1 washed out a frame of hole 65 and counted **six objects on the fairway
 * that could not be told apart from the ball**. They were pebbles, dune ripples
 * and drift caps: round, roughly the ball's size, and — the part that actually
 * did the damage — roughly the ball's VALUE. A player scanning a 200 px store
 * thumbnail sees value first, shape second and hue a distant third, so a pale
 * lump on the play strip is not clutter, it is a decoy.
 *
 * WHY THE FIX IS DOWNSTREAM OF THE ARTIST
 * Every scatter species composes its own colours: `shade(rock, 0.86 + rng * 0.5)`
 * inside `pebble`, a `snow` cap on top of that, a lighter lobe on a drift. Each
 * of those is a reasonable local decision and there are dozens of them, so
 * policing them one at a time is a losing game — the next species added quietly
 * reopens the hole. Clamping the BAKED GEOMETRY instead means the guarantee
 * holds for every species, including ones nobody has written yet.
 *
 * The colour attribute a `GeoBuilder` produces is already in the renderer's
 * linear working space, which is exactly the space WCAG relative luminance is
 * defined in — so the clamp is one dot product and one multiply per vertex, and
 * it is applied once at bake time, never per frame.
 *
 * Scaling, not clamping per channel: a per-channel clamp shifts hue toward
 * whichever channel escaped and turns a pale ochre pebble grey-green. A common
 * divisor is an exposure change and leaves hue and saturation exactly alone.
 */
import type * as THREE from "three";

/** WCAG luminance weights, applied to LINEAR components. */
const LR = 0.2126;
const LG = 0.7152;
const LB = 0.0722;

/* --------------------------------------------------------------- size ------ */

/**
 * Sine of the camera's elevation, used to turn a solid's DEPTH into the extra
 * screen HEIGHT it contributes. The play camera sits at ~7 degrees
 * (`play/camera.ts`), so a shape's footprint in z is foreshortened to about an
 * eighth of itself. Hard-coded rather than read from the rig because this number
 * is used at BAKE time, before any camera exists, and because a couple of
 * degrees either way changes nothing about which size class a shape lands in.
 */
const CAMERA_ELEVATION_SIN = 0.122;

/**
 * EQUIVALENT DIAMETER — the size number the review actually measures.
 *
 * "Ball-sized" is a statement about the blob a shape makes on screen, not about
 * any one of its axes, and the difference is not academic: a sand ripple is a
 * dome 1.9 wide, 0.5 tall and 0.9 deep. Judged on its widest axis it is nearly
 * four ball-diameters across and qualifies as a landform; judged on the ellipse
 * it actually draws it is 1.5 ball-diameters and is squarely a decoy. Round 2's
 * twelve "tan lozenges" were exactly that mistake, made at the call site by
 * hand: `ceilForSize(1.9 * 0.7, 1.9 * 1.1)`.
 *
 * So: width from x, height from y plus the foreshortened z, and the diameter of
 * the circle with the same area as that ellipse — which for an ellipse of axes
 * w and h is simply sqrt(w * h). A sphere gives back its own diameter, which is
 * the sanity check that matters, because the ball is a sphere.
 */
export function equivalentDiameter(size: THREE.Vector3, scale: number): number {
  const w = size.x * scale;
  const h = (size.y + size.z * CAMERA_ELEVATION_SIN) * scale;
  return Math.sqrt(Math.max(0, w) * Math.max(0, h));
}

/* -------------------------------------------------------------- the ball --- */

/**
 * The ball's on-screen luminance, MEASURED from real captures rather than
 * derived from its albedo — see `play/ball-look.ts`, which records
 * (252,250,248) L = 0.955 for the white ball and (249,220,172) L = 0.743 for
 * the polar cream one. Those are the values a decoy has to stay away from.
 */
export const BALL_PIXEL_LUMA_WHITE = 0.955;
export const BALL_PIXEL_LUMA_POLAR = 0.743;

/**
 * How much brighter a lit scatter solid renders than its albedo suggests —
 * MEASURED off real captures, per palette, because the two ends of the range are
 * a factor of three apart and a single number is wrong at both.
 *
 * Method: bake a species at a known albedo ceiling, capture, and read the 90th
 * percentile luminance inside each instance's screen footprint. The 90th
 * percentile rather than the median because the decoy risk lives in the sunlit
 * crown of a dome, not in its average.
 *
 *   palette    species   albedo ceiling   p90 rendered   gain
 *   desert     ripple        0.248            0.355       1.43
 *   desert     ripple        0.091            0.142       1.56
 *   polar      drift         0.466            0.199       0.43   <- STALE
 *
 * Antarctica's weak, low sun is worth barely a quarter of a temperate key — the
 * same asymmetry `materials.ts` records for flat surfaces (0.78 vs 1.12) and for
 * the same reason. The first version of this constant used one temperate figure
 * everywhere, which quietly held polar ice chips to 0.12 albedo and produced
 * the scatter of near-black grit on an ice shelf that
 * `POLAR_SCATTER_CEIL_FRACTION` exists specifically to prevent.
 *
 * ## RE-SOLVED, and the reason 0.43 was never a property of the palette
 *
 * This file said "re-solve, do not re-guess, if the lighting rig moves". The rig
 * did not move; the SHAPE did, and that turns out to matter just as much. Four
 * fresh isolations — each species differenced against a frame with only that
 * species hidden, mask eroded by 3 px so no silhouette pixel is counted:
 *
 *   hole  species            shading   ceiling   p90 rendered   gain
 *    125  drift              smooth     0.248        0.226       0.91
 *    133  drift              smooth     0.248        0.231       0.93
 *    125  shard + snowtuft   faceted    0.148        0.100       0.68
 *    133  shard + snowtuft   faceted    0.148        0.119       0.81
 *
 * The old 0.43 is not reproducible on the current build at any shape, and it was
 * taken before round 3 rebuilt the ice and re-derived the polar key — it is
 * stale, and a stale gain is a silently WRONG ceiling, because
 * `ballSafeAlbedo()` divides by it. At 0.55 the polar drift was licensed to
 * 0.375 albedo, which measures **2.3 : 1 from the cream ball**: the guarantee
 * this file exists to make was not being made.
 *
 * The split is systematic rather than noise, and it is worth stating because it
 * predicts the next surprise: a SMOOTH convex solid always contains a fragment
 * whose normal points straight at the key, so it collects the full lighting
 * response. A FACETED one only samples it, and a low sun over a handful of large
 * flat facets usually misses. Domes therefore run half a stop hotter than
 * icosahedra at the same albedo, on the same hole, in the same frame.
 *
 * The constant is the WORST of those, rounded up: this number's job is a
 * guarantee, and a guarantee taken from the average of a bimodal sample is not
 * one. 1.05 leaves the polar drift measuring 3.4 : 1 rather than 3.05 : 1, which
 * is the margin a per-hole variation of the key can move through without
 * reopening the defect.
 */
const GAIN_TEMPERATE = 1.6;
const GAIN_POLAR = 1.05;

/** Worst-case albedo-to-pixel gain for a palette. `polar` is `SurfacePalette.polar`. */
export function scatterLightGain(polar: number): number {
  const t = Math.min(1, Math.max(0, polar));
  return GAIN_TEMPERATE + (GAIN_POLAR - GAIN_TEMPERATE) * t;
}

/**
 * The albedo ceiling that guarantees `ratio`:1 against a ball rendering at
 * `ballPixelLuma`, once the worst-case lighting gain is paid for.
 *
 * This is the piece round 2 was missing. Every existing ceiling in this codebase
 * is expressed relative to the FAIRWAY — "no scattered object may out-value the
 * ground it stands on" — which is a fine rule and is not the rule the review is
 * applying. The review's test is against the BALL, and on a pale desert palette
 * the fairway is bright enough that a comfortable fraction of it is still inside
 * the ball's value register. Both rules now apply, and the tighter one wins.
 */
export function ballSafeAlbedo(ballPixelLuma: number, ratio: number, polar: number): number {
  const pixel = (ballPixelLuma + 0.05) / ratio - 0.05;
  return Math.max(0, pixel) / scatterLightGain(polar);
}

/**
 * Clamp every vertex colour in a baked geometry to a maximum relative
 * luminance. Returns the same geometry for chaining. No-op if it has no colour
 * attribute or is already under the ceiling.
 */
export function clampGeometryLuminance(
  geometry: THREE.BufferGeometry | null,
  ceiling: number,
): THREE.BufferGeometry | null {
  if (!geometry) return geometry;
  const attr = geometry.getAttribute("color");
  if (!attr) return geometry;
  const a = attr.array as Float32Array;
  let touched = false;
  for (let i = 0; i < a.length; i += 3) {
    const luma = LR * a[i] + LG * a[i + 1] + LB * a[i + 2];
    if (luma <= ceiling || luma <= 1e-6) continue;
    const k = ceiling / luma;
    a[i] *= k;
    a[i + 1] *= k;
    a[i + 2] *= k;
    touched = true;
  }
  if (touched) attr.needsUpdate = true;
  return geometry;
}
