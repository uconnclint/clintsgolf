/**
 * backdrop-ladder.ts — the distance ladder, expressed as ONE function of depth.
 *
 * OWNER: legibility / value-staging workstream.
 *
 * ---------------------------------------------------------------------------
 * THE FINDING THIS ANSWERS
 * ---------------------------------------------------------------------------
 * Round 1, ranked #3 and named independently by both critics:
 *
 *   "Make the band behind the play line BLUE, not green. The moment the backdrop
 *    is blue, the lime line becomes unmissable and you stop fighting it. This is
 *    the highest-leverage single change available."
 *
 * Round 0 stacked three or four greens behind the fairway — a `palette.distant`
 * sage, a `palette.mid` canopy, a grass-derived plain — each desaturated a
 * little more than the last. The ladder was monotonic in SATURATION and VALUE
 * and the code enforced both. It was not monotonic in HUE, and hue is what the
 * eye uses to decide "that is the same stuff as the fairway". So the play strip
 * had no edge.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE REFERENCE ACTUALLY DOES — MEASURED, NOT ASSUMED
 * ---------------------------------------------------------------------------
 * ART_BRIEF 2.2 gives four sampled values. Converted to HSV they say something
 * more precise, and more useful, than "it gets hazier":
 *
 *   role         hex        hue     HSV S   HSV V
 *   treeline     #2F598A    212°    0.66    0.54
 *   mid range    #376CA9    212°    0.67    0.66
 *   far range    #539AD6    208°    0.61    0.84
 *   sky          #6ABBFF    207°    0.58    1.00
 *
 * The hue does not move — four bands within five degrees of each other. The
 * saturation barely moves. **The whole ladder is VALUE**, climbing 0.54 -> 1.00
 * toward the sky, and every band is the same blue. That is why the treeline
 * reads as distance rather than as forest, and why a lime ribbon in front of it
 * is unmissable.
 *
 * So this file is a one-parameter family: give it `t` — 0 at the band nearest
 * the play line, 1 at the sky — and it returns that band's colour. Reproducing
 * the reference's own four values to within a few units is the test it was
 * tuned against, and the hue comes from THIS hole's `palette.skyTop`, so all
 * seven continents get their own sky's blue rather than a hard-coded one.
 *
 * ---------------------------------------------------------------------------
 * WHY LOCAL COLOUR IS A TRICKLE, NOT A BLEND
 * ---------------------------------------------------------------------------
 * The obvious "keep some continental flavour" move is to rotate the hue toward
 * `palette.mid`. It does not survive contact with the palette set: Africa's
 * `mid` is a hot `#d89b56` at hue 32°, and rotating even 15% of the way there
 * from 207° goes the SHORT way round, through cyan, and lands the near band on
 * a colour that is in neither palette. Local flavour is therefore a small
 * bounded RGB mix — it can tint, it can never re-hue.
 */
import { relativeLuminance, setLuminance } from "./materials-luma";
import { mixHex, saturateHex } from "./sky-sun";

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Hue of an authored sRGB hex, in turns (0..1). Returns 0 for a neutral. */
function hueTurns(hex: number): number {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 1e-6) return 0;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h /= 6;
  return h < 0 ? h + 1 : h;
}

/** HSV -> authored sRGB hex. `h` in turns. */
function hsvHex(h: number, s: number, v: number): number {
  const hh = (((h % 1) + 1) % 1) * 6;
  const c = clamp01(v) * clamp01(s);
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = clamp01(v) - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) [r, g, b] = [c, x, 0];
  else if (hh < 2) [r, g, b] = [x, c, 0];
  else if (hh < 3) [r, g, b] = [0, c, x];
  else if (hh < 4) [r, g, b] = [0, x, c];
  else if (hh < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (n: number) => Math.round(clamp01(n + m) * 255);
  return (to(r) << 16) | (to(g) << 8) | to(b);
}

/**
 * A per-palette deformation of the near end of the ladder.
 *
 * THE ROUND-2 WIN AND ITS ONE CASUALTY
 * The blue band was the highest-leverage change of round 2 and it rescued six
 * frames. It broke the other two, for a reason that is obvious once stated: **a
 * blue band only creates an edge if the play line is not also blue.** On the
 * Antarctic holes the ground, the band behind it and the sky were all within one
 * degree of each other, so the band that gave Africa its hard edge gave
 * Antarctica a continuous field of one colour from the top of the frame to the
 * bottom.
 *
 * The answer is not to remove the band — it is to move it. The near rungs rotate
 * off the sky's own hue and drop in value, so the thing directly behind the play
 * line becomes a deep indigo: still a distance band, still monotonic, still the
 * darkest thing in the backdrop, but now 60+ degrees from a glacier-cyan fairway
 * instead of 0.
 *
 * It is deliberately a NEAR-END deformation. The far ranges keep the sky's blue,
 * so the backdrop reads as one atmosphere getting closer and darker rather than
 * as two unrelated palettes stacked; and nothing here can touch the six
 * continents that already work, because the deformation is only ever passed in
 * for a polar hole.
 */
export interface LadderNear {
  /** Hue rotation applied to the near rungs, in turns. */
  hueShift: number;
  /** How far the near rungs drop in HSV value. */
  valueDrop: number;
  /**
   * Extra slope on the value curve at the near end.
   *
   * Rotating the near rungs into indigo costs most of their luminance, and it
   * costs it from all of them at once — the ladder's 0.4-per-rung climb, worth a
   * clear step in blue, compresses into almost nothing down there. Without this
   * the two nearest bands and the plain behind them merge into one flat mass a
   * third of the frame high, which is the "dead flat mid-ground slab" round 1
   * named by that name. Steepening the curve below rung 0 pulls them apart again.
   */
  spread: number;
  /** Extra saturation on the near rungs — a dark band must not go grey. */
  chroma: number;
  /** Rung at which the deformation has fully faded out. */
  reach: number;
}

export interface Ladder {
  /**
   * Colour of a band at depth position `t`: 0 = the band immediately behind the
   * play line, 1 = the sky itself. Values outside 0..1 are allowed and useful —
   * the distant plain sits at a small negative `t` so it is the darkest thing in
   * the backdrop, exactly as the reference's near-black band is.
   */
  at: (t: number, local?: number, localAmount?: number) => number;
  /** The hue every band shares, in turns. */
  hue: number;
}

/**
 * Build the ladder for one hole.
 *
 * `skyTop` supplies the hue and nothing else. Its own saturation is deliberately
 * NOT used: Antarctica's `#a8d9ff` is a pale wash, and scaling the bands by it
 * would hand the worst-scoring frame in the set a backdrop with no colour in it
 * at all — which is precisely the "white ice, white sky, no accent" the review
 * failed hole 125 for. A polar hole gets the same confident blue ladder as
 * everywhere else, under its own paler sky. Cold, bright, deliberate.
 */
export function makeLadder(skyTop: number, near?: LadderNear): Ladder {
  const hue = hueTurns(skyTop);
  /** How much of the near-end deformation applies at rung `t`. 1 at and below 0. */
  const nearAmount = (t: number): number => {
    if (!near) return 0;
    if (t <= 0) return 1;
    return clamp01(1 - t / near.reach) ** 1.3;
  };
  return {
    hue,
    at(t: number, local?: number, localAmount = 0): number {
      const k = t < 0 ? t : Math.pow(t, 0.85);
      const n = nearAmount(t);
      // Value climbs toward the sky; saturation eases off slightly, matching the
      // measured 0.66 -> 0.58 the reference walks. The near end is the
      // reference's own #2F598A value, verified against its shipped frames: the
      // dark band under its treeline measures 0.094 relative luminance on screen
      // and its treeline 0.138, so rung 0 has to land near there and not lower.
      // An earlier 0.48 put our near band at 0.055 and the whole lower half of
      // the frame went heavy.
      const v = clamp01(0.54 + (0.4 + (near ? near.spread * n : 0)) * k - (near ? near.valueDrop * n : 0));
      const s = clamp01(0.68 - 0.18 * clamp01(t) + (near ? near.chroma * n : 0));
      const base = hsvHex(hue + (near ? near.hueShift * n : 0), s, v);
      if (!local || localAmount <= 0) return base;
      /**
       * Local flavour is a HUE nudge with the value held.
       *
       * Desaturating the local colour is not enough on its own. Africa's `mid`
       * is a light `#d89b56`; mixing 22% of it into rung 0 lifted the measured
       * band from 0.10 to 0.135 and closed the gap to the fairway from the
       * reference's 2.6 : 1 down to 1.3 : 1 — the tint quietly ate a third of
       * the contrast the whole ladder exists to create.
       *
       * Pinning the tint to the base's own luminance before mixing makes the
       * operation value-preserving by construction, so continental flavour is
       * free: it can shift the hue, and it can never move a rung.
       */
      const tint = setLuminance(saturateHex(local, 0.45), relativeLuminance(base));
      return mixHex(base, tint, clamp01(localAmount));
    },
  };
}
