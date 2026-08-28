/**
 * materials-luma.ts — WCAG luminance arithmetic, so contrast is a NUMBER.
 *
 * OWNER: legibility / value-staging workstream.
 *
 * WHY THIS FILE EXISTS
 * Round 1 of the review measured the ball at **1.01 : 1** against its own
 * fairway. Nobody chose that; it is what you get when every surface colour is
 * authored by eye, in hue, one file at a time. The fix is not "make the grass a
 * bit darker" — it is to make *value* a budget that the code enforces, the same
 * way the coordinate contract makes geometry a budget.
 *
 * Everything here is defined on **relative luminance** as WCAG 2.x defines it:
 * decode sRGB to linear, then `0.2126 R + 0.7152 G + 0.0722 B`. Contrast is
 * `(L1 + 0.05) / (L2 + 0.05)`.
 *
 * THE ONE NUMBER THAT MATTERS
 * A pure white ball has L = 1.0, so the ball clears a contrast ratio `k` against
 * a surface if and only if that surface's luminance is at or below
 * `1.05 / k - 0.05`. For k = 4.5 that is **0.1833**. Every surface the ball can
 * come to rest on — fairway, rough, sand, ice — is held under that ceiling by
 * construction rather than by taste.
 *
 * SCALING IN LINEAR SPACE, NOT IN HSL
 * `setLuminance` multiplies the three LINEAR components by a common factor.
 * That is a pure exposure change: hue is exactly preserved and the ratio between
 * channels — i.e. saturation — is exactly preserved too. Dropping lightness in
 * HSL instead would compress chroma toward black and produce the muddy,
 * desaturated result the ART_BRIEF names as the failure mode. This is how the
 * fairway can lose two thirds of its luminance and stay a confident green.
 */
import * as THREE from "three";

const srgbToLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

const linearToSrgb = (c: number): number =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Linear-light RGB of an authored sRGB hex, each component 0..1. */
export function linearRgb(hex: number): [number, number, number] {
  return [
    srgbToLinear(((hex >> 16) & 255) / 255),
    srgbToLinear(((hex >> 8) & 255) / 255),
    srgbToLinear((hex & 255) / 255),
  ];
}

/** Pack linear-light RGB back into an authored sRGB hex. */
export function hexFromLinear(r: number, g: number, b: number): number {
  const to = (v: number) => Math.round(clamp01(linearToSrgb(clamp01(v))) * 255);
  return (to(r) << 16) | (to(g) << 8) | to(b);
}

/** WCAG relative luminance of an authored sRGB hex, 0..1. */
export function relativeLuminance(hex: number): number {
  const [r, g, b] = linearRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two authored sRGB hexes. Always >= 1. */
export function contrastRatio(a: number, b: number): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * The luminance ceiling a surface must sit at or below for a PURE WHITE object
 * (L = 1) to reach the given contrast ratio against it.
 */
export function lumaCeilingForWhite(ratio: number): number {
  return 1.05 / ratio - 0.05;
}

/**
 * Rescale a colour to an exact relative luminance, preserving hue and chroma.
 *
 * Brightening can clip: once a component reaches 1.0 the remaining headroom is
 * gone and a single multiply undershoots the target. Two corrective passes get
 * within a fraction of a percent, and there is no case in this project where
 * more would help — anything needing a third pass is a colour that physically
 * cannot reach that luminance at that saturation.
 */
export function setLuminance(hex: number, target: number): number {
  let [r, g, b] = linearRgb(hex);
  for (let pass = 0; pass < 3; pass += 1) {
    const current = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (current <= 1e-6) return hexFromLinear(target, target, target);
    const k = target / current;
    if (Math.abs(k - 1) < 1e-4) break;
    r = clamp01(r * k);
    g = clamp01(g * k);
    b = clamp01(b * k);
  }
  return hexFromLinear(r, g, b);
}

/** Darken to `max` if the colour is brighter than that; never brightens. */
export function capLuminance(hex: number, max: number): number {
  return relativeLuminance(hex) <= max ? hex : setLuminance(hex, max);
}

/** Brighten to `min` if the colour is darker than that; never darkens. */
export function floorLuminance(hex: number, min: number): number {
  return relativeLuminance(hex) >= min ? hex : setLuminance(hex, min);
}

/* ------------------------------------------------------------------ */
/* THREE.Color bridges                                                 */
/* ------------------------------------------------------------------ */

/**
 * `THREE.Color` stores LINEAR working-space components once ColorManagement is
 * on (r152+), and everything in this project authors in sRGB. Both bridges name
 * `SRGBColorSpace` explicitly so they behave identically whether or not colour
 * management is enabled — the class of bug materials.ts documents at length.
 */
export const hexOf = (c: THREE.Color): number => c.getHex(THREE.SRGBColorSpace);

export const colorOf = (hex: number, out = new THREE.Color()): THREE.Color =>
  out.setHex(hex, THREE.SRGBColorSpace);

/** In-place: rescale a colour to an exact relative luminance. */
export function setColorLuminance(c: THREE.Color, target: number): THREE.Color {
  return colorOf(setLuminance(hexOf(c), target), c);
}

/** In-place: darken if above the ceiling, otherwise leave alone. */
export function capColorLuminance(c: THREE.Color, max: number): THREE.Color {
  return colorOf(capLuminance(hexOf(c), max), c);
}
