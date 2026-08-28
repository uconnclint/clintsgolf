/**
 * backdrop.ts — the parallax distance layers: plain, ranges, treeline, clouds.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 * Companions: backdrop-ranges.ts (geometry kit), backdrop-clouds.ts, sky-sun.ts.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS FOR
 * ---------------------------------------------------------------------------
 * ART_BRIEF 4.4 identifies extreme parallax — 0x sky / 0.1x / 0.4x / 1.0x — as
 * one of the reference's four load-bearing tricks, and 4.3 identifies ruthless
 * atmospheric perspective as another. In 2D both are hand-authored. In 3D they
 * are the same thing: put real geometry at real distances and both fall out for
 * free, exactly and without a scroll-rate table to keep in sync.
 *
 * So the layers here are placed by DISTANCE, and the parallax rates in the
 * header of backdrop-ranges.ts are consequences, not inputs.
 *
 * ---------------------------------------------------------------------------
 * THE STAGING, IN SCREEN FRACTIONS ABOVE FRAME CENTRE
 * ---------------------------------------------------------------------------
 * The play camera is a 20-degree lens pitched 4 degrees down with the ball
 * pushed to the lower third, which puts the eye ~6 units above the fairway and
 * true horizontal at +0.20 of frame height. Every height below was solved back
 * from where the band should LAND on screen, not guessed in world units:
 *
 *     +0.50 .. +0.36   open sky and the high cloud deck
 *     +0.36 .. +0.28   far range, snow-capped, nearly dissolved into the haze
 *     +0.28 .. +0.20   mid range
 *     +0.20 .. +0.06   treeline and foothills — the dark band that makes the
 *                      lit fairway pop, and the reference's darkest distance tone
 *     +0.06 .. -0.05   the distant plain the whole backdrop stands on
 *     -0.05 .. -0.50   fairway slab and soil (owned elsewhere)
 *
 * ---------------------------------------------------------------------------
 * WHY THERE IS A PLAIN AT ALL
 * ---------------------------------------------------------------------------
 * The 2D reference fills everything between the treeline and the grass with one
 * flat navy band, because it has no third dimension to put anything in. Copying
 * that literally would waste the one advantage we have. Instead a real ground
 * surface runs from just behind the slab out to 520 units, blended into the
 * authored fairway height at its near edge so it can never show a hard seam
 * behind the green, and hazed by world depth so it recedes. It gives the ranges
 * something to stand on, occludes their bases without any per-layer fiddling,
 * and turns the reference's flat band into actual receding ground.
 *
 * ---------------------------------------------------------------------------
 * WHAT DOES NOT HAPPEN HERE
 * ---------------------------------------------------------------------------
 * Nothing in this layer is lit, casts, or receives. Distance layers are flat
 * silhouettes shifted toward the sky hue (ART_BRIEF 4.3); running them through
 * the standard material would drag them back toward foreground contrast, which
 * is the precise opposite of atmosphere. All of it is behind
 * `FAIRWAY_HALF_DEPTH`, so it can never touch the play plane's readability.
 */
import * as THREE from "three";
import type { Layer, LayerContext, LayerFrame } from "../core/layer";
import { FAIRWAY_HALF_DEPTH, pxToWorldX } from "./coords";
import { deriveSun, mixHex, type SunSetup } from "./sky-sun";
import {
  buildPlain,
  buildRidgeBand,
  buildTreeBand,
  makePlainHeight,
  type BackdropPiece,
  type PlainConfig,
} from "./backdrop-ranges";
import { makeLadder } from "./backdrop-ladder";
import { buildClouds } from "./backdrop-clouds";
import { buildRays } from "./backdrop-rays";
import { floraFor } from "./backdrop-flora";

/** Distance from the play camera to the play plane. Mirrors play/camera.ts. */
const PLAY_DISTANCE = 45 * Math.cos(THREE.MathUtils.degToRad(4)) + FAIRWAY_HALF_DEPTH;
/** How far the eye sits above the fairway once framing bias and pitch are applied. */
const EYE_HEIGHT = 6.0;
/**
 * Widest aspect we size distance layers for. A band only has to be as wide as
 * the frame is at ITS distance plus the camera's travel, and that scales with
 * aspect; 2.2 covers everything up to an ultrawide window with margin.
 */
const MAX_ASPECT = 2.2;
const HALF_VIS = (distance: number): number =>
  distance * Math.tan(THREE.MathUtils.degToRad(10)) * MAX_ASPECT;

/**
 * Distances of each band, in world units from the camera, and the parallax rate
 * each one therefore has relative to the fairway:
 *
 *     92 -> 0.52   135 -> 0.36   200 -> 0.24   305 -> 0.16   470 -> 0.10
 *
 * The near treeline is deliberately close. Pushed further back its FOOT climbs
 * up the frame and leaves a wide, flat, featureless wedge of distant ground
 * between the forest and the fairway — which is exactly the mistake the first
 * pass made. Close in, the dark forest band lands just above the grass line and
 * does the job the reference's near-black treeline does: it is the dark value
 * the lit fairway reads against.
 */
/**
 * A NEAR SILHOUETTE BAND, and the thing it replaces.
 *
 * Round 1 measured a "dead flat mid-ground slab" at 12-18% of frame height, one
 * of which "contains literally zero information across the full width". That was
 * the distant plain, seen between the grass line and the treeline: real receding
 * ground, correctly hazed, and completely inert.
 *
 * The fix the review asks for is 2-3 overlapping flat silhouette bands, each
 * lower in contrast than the one in front. This is the first of them, and it is
 * placed at 70 units for a specific reason: a band's crest sits at
 * `(height - eye) / distance` radians off horizontal, so a 1.8-3.6 unit ridge at
 * 70 units draws a line that ROLLS between roughly 37% and 55% down the frame —
 * a hill line with real shape, not a horizontal edge. Push it further back and
 * the line flattens toward the horizon and you have rebuilt the slab.
 */
const D_LOW_RIDGE = 54;
const D_NEAR_RIDGE = 70;
const D_TREE_NEAR = 96;
const D_TREE_FAR = 142;
const D_FOOTHILL = 205;
const D_MID = 320;
const D_FAR = 480;
const PLAIN_FAR_Z = 520;

/**
 * Where each band sits on the value ladder — see backdrop-ladder.ts.
 * 0 is the darkest band, immediately behind the play line; 1 is the sky.
 */
const T_LOW_RIDGE = -0.28;
const T_NEAR_RIDGE = 0.0;
const T_TREE_NEAR = 0.26;
const T_TREE_FAR = 0.4;
const T_FOOTHILL = 0.55;
const T_MID = 0.72;
const T_FAR = 0.88;

const zAt = (distance: number): number => -(distance - PLAY_DISTANCE);

export const buildBackdrop = (ctx: LayerContext): Layer => {
  const { level } = ctx;
  const setup: SunSetup = deriveSun(level.palette);
  const seed = 0x9e37 + level.globalIndex * 2654435761;
  const worldWidth = pxToWorldX(level.width);

  // The plain sits at the hole's mean surface height so it reads as the same
  // countryside the fairway was cut out of, whatever the terrain does locally.
  let sum = 0;
  const SAMPLES = 64;
  for (let i = 0; i <= SAMPLES; i += 1) sum += ctx.surfaceAt((worldWidth * i) / SAMPLES);
  const horizonY = sum / (SAMPLES + 1);
  const eyeY = horizonY + EYE_HEIGHT;
  // Bands fill down to below the slab's own floor, so no camera position or
  // terrain shape can ever reveal the bottom edge of one.
  const floorY = ctx.floorY - 6;

  const spanFor = (distance: number): { xStart: number; xEnd: number } => {
    const margin = HALF_VIS(distance) + 10;
    return { xStart: -margin, xEnd: worldWidth + margin };
  };

  /* ------------------------------------------------------------- palette -- */

  const haze = setup.haze;
  const distant = level.palette.distant;
  const mid = level.palette.mid;
  const icy = setup.icy;
  const warm = setup.warm;

  /**
   * ONE BAND'S COLOUR SET, and the only place the depth ladder is decided.
   *
   * Round 0 took three knobs — `dark`, `hazeAmt`, `desat` — applied to whichever
   * palette entry seemed closest, and guaranteed a monotonic ladder in value and
   * saturation. It did not, and could not, guarantee one in HUE, because the
   * inputs were a sage `palette.distant`, a sand `palette.mid` and a grass-
   * derived plain. Three greens and a tan behind a green fairway is a stack with
   * no edge in it, which is exactly what both critics reported.
   *
   * Now a band is addressed by DEPTH ALONE. `t` is its rung; the ladder decides
   * the colour, in the sky's own hue, and the monotonic guarantee covers hue,
   * value and saturation at once because there is only one degree of freedom
   * left to author. `local` is a bounded tint for continental flavour and cannot
   * change the hue family — see backdrop-ladder.ts for why rotating toward
   * `palette.mid` was tried and abandoned.
   */
  /**
   * WHAT GROWS HERE. Driven off the hole's authored `environment` string, with
   * `continent` only as a fallback — see backdrop-flora.ts for why this is a
   * content-correctness decision and not an art one. Egypt gets acacia, the
   * Amazon gets broadleaf, an ice shelf and a salt flat get nothing at all.
   *
   * Resolved before the ladder because the ladder needs to know whether this is a
   * polar hole: the near rungs are deformed on polar and only on polar.
   */
  const flora = floraFor(level.continent, level.environment);
  const vegetated = flora.species !== "none" && flora.density > 0;

  /**
   * Antarctica has no treeline. Rather than pale-green conifers on an ice shelf,
   * the polar holes get jagged, heavily snow-capped low ridges in the same
   * slots — same silhouette job, right material language. Gated off the authored
   * continent, not off a palette heuristic.
   */
  const polar = level.continent === "antarctica" || (icy > 0.5 && !vegetated);

  /**
   * THE POLAR DEFORMATION — see LadderNear in backdrop-ladder.ts for the full
   * reasoning. Short version: the blue band stays on all seven continents, but on
   * the two polar ones it swings 43 degrees toward indigo and drops two thirds of
   * a stop, because a blue band behind a blue fairway is not an edge.
   *
   * The numbers are solved, not chosen. terrain.ts renders the polar play surface
   * at hue 191-192, so 60 degrees of separation needs the band at or beyond 252 —
   * which is what sets `hueShift`, and nothing else does. Value is no longer the
   * binding constraint now that the shelf is a snowfield, but the band still goes
   * dark: it is the thing the play line silhouettes against, and the reference's
   * own darkest band measures 0.033, so this is not an unusual place for a
   * distance band to sit.
   *
   * `valueDrop` is nearly ZERO, which looks like an oversight and is not.
   * Rotating a band from 206 deg to 257 deg is itself a large darkening, because
   * luminance is 71% green and 7% blue: the same HSV value reads four times
   * darker once the green has been rotated out of it. A first pass dropped the
   * value by 0.235 as well and landed rung 0 at 0.005 — a black void a quarter of
   * the frame high, with every near rung crushed to the same nothing. The hue
   * does the work; the value curve keeps almost all of its range so the rungs
   * still separate from each other.
   *
   * Measured with these numbers, hole 125: band (36, 21, 90), luminance 0.017,
   * hue 253 — 61 deg off the play surface, which reads 7.2 : 1 above it.
   */
  const ladder = makeLadder(
    level.palette.skyTop,
    polar
      ? { hueShift: 0.153, valueDrop: 0.035, chroma: 0.06, spread: 0.55, reach: 0.52 }
      : undefined,
  );

  const bandColors = (t: number, local?: number, localAmount = 0) => {
    const body = ladder.at(t, local, localAmount);
    return {
      body,
      /**
       * What happens as you look further DOWN a band, below its crest.
       *
       * Held to ONE rung of the ladder in either direction, and no more. The
       * review is explicit that these bands must be flat shapes at different
       * values — "no gradients, no texture, no lighting" — so this is a hint of
       * grounding, not a ramp. A near band darkens toward its foot (a close
       * hill is in its own shadow); a distant one lifts, because that is haze
       * pooling in the valley, and lifting a NEAR band's foot paints a pale wall
       * across the bottom of the backdrop exactly where the fairway needs
       * contrast behind it.
       */
      foot: t < 0.4 ? ladder.at(t - 0.09) : ladder.at(t + 0.05),
      lit: ladder.at(t + 0.1),
      shade: ladder.at(t - 0.07),
      // Snow caps stay white near the front and dissolve into the ladder with
      // distance, so the far range's caps never out-punch the near treeline.
      snow: mixHex(0xf6fbff, ladder.at(Math.min(1, t + 0.18)), 0.1 + 0.55 * t),
      glow: setup.glowColor,
    };
  };

  const sunSide = Math.sign(-setup.dir.x) || 1;

  const pieces: BackdropPiece[] = [];
  const group = new THREE.Group();
  group.name = "backdrop";

  const add = (piece: BackdropPiece) => {
    pieces.push(piece);
    group.add(piece.object);
  };

  /* --------------------------------------------------------------- plain -- */

  const plainSpan = spanFor(PLAIN_FAR_Z + PLAY_DISTANCE);
  const plainConfig: PlainConfig = {
    xStart: plainSpan.xStart,
    xEnd: plainSpan.xEnd,
    cols: 150,
    rows: 26,
    nearZ: 4,
    farZ: PLAIN_FAR_Z,
    surfaceAt: ctx.surfaceAt,
    plainY: horizonY,
    roll: 2.6,
    seed: seed + 31,
    /**
     * DARK, AND BLUE. This is the single most important colour in the backdrop.
     *
     * The 2D reference fills everything between its treeline and its grass with
     * near-black navy (#1D364B), and that dark mass is *why* its lime fairway
     * looks lit. Round 0 derived this from the level's own grass instead, two
     * stops down — which kept it in the fairway's hue family and left the play
     * strip with no edge. It now sits BELOW the bottom rung of the distance
     * ladder, so it is both the darkest thing in the backdrop and unmistakably
     * not made of the same stuff as the fairway.
     *
     * Almost all of it is now occluded by the near ridge band in front; what
     * survives is the sliver directly behind the grass line, which is precisely
     * the sliver that has to be dark.
     */
    near: ladder.at(-0.16),
    /**
     * Far end: the FOOTHILL BAND's own rung, not the raw haze target.
     *
     * Wherever a low saddle in one range fails to cover the base of the range
     * behind it, a sliver of this surface shows through between them. Those
     * slivers land at foothill depth, so matching the foothill rung is what
     * makes them vanish. Matching a pure haze colour instead made them a pale
     * stripe along the horizon that read as a lake.
     */
    far: ladder.at(T_FOOTHILL),
    glow: setup.glowColor,
    glowDir: setup.glowDir,
    glowAmt: 0.3,
    // Field-scale value variation, cut from 0.34 to a trace. "No gradients, no
    // texture" applies to the ground behind the play line as much as to the
    // bands standing on it; what is left is just enough to stop a large flat
    // area banding in 8-bit.
    toneAmt: 0.07,
    // Chosen so the plain's haze at a given depth tracks the ridge bands':
    // ~24% at 300 units against the mid range's 34%, ~50% out at the far range.
    hazeZ: 930,
    toneZ: 105,
  };
  add(buildPlain(plainConfig));
  const plainHeight = makePlainHeight(plainConfig);

  /* -------------------------------------------------------------- ranges -- */

  /**
   * SCALE IS A PROPERTY OF THE BAND, NOT OF THE OBJECT.
   *
   * Round 1: "one scale system per depth band — do not put house-sized hills
   * with readable individual trees in a band that also contains mountains", with
   * the specific observation that a single conifer was ~90% the height of the
   * mountain behind it.
   *
   * That was true and it was arithmetic, not art. Apparent height is `h / d`, so
   * the round-0 stack read as one size for everything:
   *
   *   treeline  4.2 / 92  = 0.046      foothills  8 / 178 = 0.045
   *   mid range 14 / 305  = 0.046      far range 30 / 470 = 0.064
   *
   * Four bands, four all-but-identical angular sizes. Nothing in the frame told
   * the eye which was further away except its colour, which is half a depth cue
   * doing the work of two. The heights below are solved as SHARE OF FRAME HEIGHT
   * above the horizon — `(h - eye) / d` against the lens's half-angle — and step
   * cleanly instead:
   *
   *   treeline 4.0%   foothills 7.2%   mid range 13.3%   far range 15.0%
   *
   * Mountains now read as mountains because they are nearly four times the
   * angular size of a tree, which is the only reason anything ever reads as
   * enormous.
   */
  const rangeBands = [
    {
      // Far range: nearly dissolved, snow-capped, and the only band that reads
      // as genuinely enormous. Broad peaks — three octaves, not five, because a
      // high-frequency skyline 480 units out is a saw blade, not a mountain.
      distance: D_FAR,
      t: T_FAR,
      minHeight: 14,
      maxHeight: 40,
      frequency: 0.0115,
      sampleStep: 1.6,
      fbm: { octaves: 3, gain: 0.42, lacunarity: 2.2, ridge: 1.15 },
      seedOffset: 101,
      hazeAmt: 0.5,
      footDepth: 30,
      facetSharp: 1.1,
      facetAmt: 0.42,
      facetDepth: 20,
      snowLine: 27,
      snowSoft: 7,
      capDepth: 6.5,
      snowScale: 0.9,
      rimAmt: 0.14,
      rimWidth: 0.6,
      glowAmt: 0.4,
    },
    {
      distance: D_MID,
      t: T_MID,
      minHeight: 9,
      maxHeight: 26,
      frequency: 0.021,
      sampleStep: 1.1,
      fbm: { octaves: 4, gain: 0.45, lacunarity: 2.1, ridge: 1.0 },
      seedOffset: 211,
      hazeAmt: 0.34,
      footDepth: 18,
      facetSharp: 1.0,
      facetAmt: 0.36,
      facetDepth: 11,
      snowLine: 19,
      snowSoft: 4.5,
      capDepth: 3.4,
      snowScale: 0.7,
      rimAmt: 0.14,
      rimWidth: 0.4,
      glowAmt: 0.34,
    },
    {
      distance: D_FOOTHILL,
      t: T_FOOTHILL,
      minHeight: 5,
      maxHeight: 13,
      frequency: 0.036,
      sampleStep: 0.8,
      fbm: { octaves: 4, gain: 0.46, lacunarity: 2.05, ridge: 0.8 },
      seedOffset: 331,
      hazeAmt: 0.2,
      footDepth: 11,
      facetSharp: 1.0,
      facetAmt: 0.28,
      facetDepth: 6,
      snowLine: 999,
      snowSoft: 1,
      capDepth: 1,
      snowScale: 0,
      rimAmt: 0.1,
      rimWidth: 0.3,
      glowAmt: 0.28,
    },
  ];

  for (const band of rangeBands) {
    const span = spanFor(band.distance);
    add(
      buildRidgeBand({
        z: zAt(band.distance),
        ...span,
        samples: Math.round((span.xEnd - span.xStart) / band.sampleStep),
        baseY: horizonY,
        floorY,
        minHeight: band.minHeight,
        maxHeight: band.maxHeight,
        frequency: band.frequency,
        seed: seed + band.seedOffset,
        fbm: band.fbm,
        colors: bandColors(band.t, distant, 0.22 * Math.max(0, 1 - band.t)),
        glowDir: setup.glowDir,
        glowAmt: band.glowAmt,
        hazeMix: band.hazeAmt,
        sunSide,
        footDepth: band.footDepth,
        facetSharp: band.facetSharp,
        facetAmt: band.facetAmt,
        facetDepth: band.facetDepth,
        snowLine: band.snowLine,
        snowSoft: band.snowSoft,
        capDepth: band.capDepth,
        // A snow line in the Sahara is a stretch; warm palettes get a pale rock
        // cap instead of a white one.
        snowAmt: band.snowScale * (1 - warm * 0.55),
        rimAmt: band.rimAmt,
        rimWidth: band.rimWidth,
      }),
    );
  }

  /* --------------------------------------------------- silhouette bands -- */

  /**
   * What the ridge a band stands on is made of, as a LOCAL TINT only. Where
   * nothing much grows — savanna, steppe, salt flat, ice — it leans toward the
   * palette's sand so a desert hole does not get a green hill with three lonely
   * trees on it. It can shift the band a few units; it cannot re-hue it, because
   * a distance band's hue belongs to the ladder.
   */
  const localTint = flora.bare ? mixHex(mid, level.palette.sand, 0.4) : mixHex(mid, level.palette.groundDark, 0.5);

  interface BandOpts {
    /** Rung on the distance ladder. */
    t: number;
    hazeAmt: number;
    hillMin: number;
    hillMax: number;
    hillFreq: number;
    /** 0 = rolling, 1 = a real skyline. */
    ridge: number;
    facetAmt: number;
    seedOffset: number;
    rimAmt: number;
    /** Omit to leave the ridge bare — a hill line with no crest on it. */
    trees?: { spacing: number; minHeight: number; maxHeight: number; zSpread: number };
  }

  const silhouetteBand = (distance: number, opts: BandOpts) => {
    const span = spanFor(distance);
    // Local tint fades out with distance: a near band may carry a hint of the
    // continent, a 480-unit range may not.
    const colors = bandColors(opts.t, localTint, 0.22 * Math.max(0, 1 - opts.t));

    if (polar) {
      add(
        buildRidgeBand({
          z: zAt(distance),
          ...span,
          samples: Math.round((span.xEnd - span.xStart) / 0.6),
          baseY: horizonY,
          floorY,
          minHeight: opts.hillMin,
          maxHeight: opts.hillMax * 1.5,
          // Much broader than the temperate treeline it replaces. Pressure ridges
          // and seracs are metres apart in reality but they are 70-142 units from
          // the lens here; at that scale a high-frequency ridge is not "detailed",
          // it is a two-pixel saw that aliases into white noise.
          frequency: 0.05,
          seed: seed + opts.seedOffset,
          fbm: { octaves: 3, gain: 0.44, lacunarity: 2.05, ridge: 1.35 },
          colors,
          glowDir: setup.glowDir,
          glowAmt: 0.28,
          hazeMix: opts.hazeAmt,
          sunSide,
          footDepth: 9,
          facetSharp: 0.9,
          // Facets carry the near polar bands now that their snow caps are gone.
          // A pressure ridge with no cap and no facet is a flat black cut-out,
          // which is the "dead flat mid-ground slab" round 1 named; the same
          // ridge with sun and shade sides is a shape at a value, which is what a
          // distance band is supposed to be.
          facetAmt: opts.facetAmt * (2.6 - 1.6 * Math.min(1, Math.max(0, opts.t / 0.3))),
          facetDepth: 3.4,
          snowLine: 1.4,
          snowSoft: 2.0,
          capDepth: 2.4,
          /**
           * SNOW CAPS COME OFF THE TWO NEAREST BANDS, and this is the other half
           * of the polar band fix.
           *
           * Round 2 capped every polar ridge at 0.92, which put a near-white
           * crest immediately behind the play line — the exact "white ice, white
           * sky, no accent" that scored hole 125 twenty-four out of a hundred,
           * and it undid the value drop the ladder had just applied. Whatever the
           * band's body colour is, a white cap on top of it is what the eye
           * actually measures against the fairway.
           *
           * Antarctica does not need the caps to read as Antarctica: open leads
           * of dark water and shadowed sea ice in the foreground, sunlit shelf
           * beyond, is both the truer picture and the one with an edge in it. So
           * caps fade in with distance instead of being uniform, which also
           * restores the depth cue they were flattening.
           */
          snowAmt: 0.92 * THREE.MathUtils.smoothstep(opts.t, -0.12, 0.3),
          // A thin lit crest survives on the near bands even with the caps gone:
          // light catching the top of a pressure ridge is the one highlight that
          // reads as ice rather than as snow, and it keeps the band's edge legible
          // against the one behind it.
          rimAmt: 0.1 + 0.12 * THREE.MathUtils.smoothstep(opts.t, 0.0, 0.3),
          rimWidth: 0.22,
        }),
      );
      return;
    }

    // The hill itself. Flat, low-facet, and the whole point: a shape at a value,
    // which is all the reference's distance layers ever are.
    add(
      buildRidgeBand({
        z: zAt(distance) - (opts.trees ? 1.4 : 0),
        ...span,
        samples: Math.round((span.xEnd - span.xStart) / 0.55),
        baseY: horizonY,
        floorY,
        // A band's ridge has to stay high enough to hide the BASE of the band
        // behind it. Geometrically that floor is eye height x (1 - dNear/dFar):
        // drop below it and a sliver of distant ground shows through every
        // saddle, which is where the pale horizon stripe came from.
        minHeight: opts.hillMin,
        maxHeight: opts.hillMax,
        frequency: opts.hillFreq,
        seed: seed + opts.seedOffset,
        fbm: { octaves: 3, gain: 0.5, lacunarity: 2.05, ridge: opts.ridge },
        colors,
        glowDir: setup.glowDir,
        glowAmt: 0.24,
        hazeMix: opts.hazeAmt,
        sunSide,
        // Long falloff, small amount: the band has to stay FLAT. A short
        // footDepth turns a 20%-of-frame silhouette into a vertical gradient,
        // and "no gradients" is half of what the review asked for here.
        footDepth: 16,
        facetSharp: 2.4,
        facetAmt: opts.facetAmt,
        facetDepth: 3,
        snowLine: 999,
        snowSoft: 1,
        capDepth: 1,
        snowAmt: 0,
        rimAmt: opts.rimAmt,
        rimWidth: 0.2,
      }),
    );

    // "Nothing grows here" is a real answer and a correct one for a salt flat or
    // an ice shelf: leave the ridge bare rather than inventing a forest.
    if (!opts.trees || !vegetated) return;

    // Canopy sits a rung BELOW its own hill. Trees are darker than the bare
    // ground they stand on at every distance, and that step is what stops the
    // crest reading as a texture painted onto the hill. Sized against the
    // reference: its treeline measures 0.138 against a 0.094 band below it, a
    // ratio of 1.47, which is a bigger step than "slightly darker" suggests.
    const body = ladder.at(opts.t - 0.09, localTint, 0.14);
    add(
      buildTreeBand({
        z: zAt(distance),
        ...span,
        // Base spacing is a little under one plant width, so bases merge into a
        // continuous ridge — a treeline is a SHAPE, not a row of props — while
        // the tips stay individually readable, which is what the reference's
        // `s_treeline` sprite does. Density then scales that per biome: a
        // savanna is a few trees in a lot of grass and MUST NOT be drawn as
        // closed woodland, so the divisor grows as density falls.
        count: Math.round(((span.xEnd - span.xStart) * flora.density) / opts.trees.spacing),
        groundAt: (x, z) => plainHeight(x, z),
        species: flora.species,
        minHeight: opts.trees.minHeight * flora.heightScale,
        maxHeight: opts.trees.maxHeight * flora.heightScale,
        aspect: flora.aspect,
        zSpread: opts.trees.zSpread,
        seed: seed + opts.seedOffset + 96,
        body,
        snow: mixHex(0xf2f9ff, ladder.at(opts.t + 0.2), 0.35),
        snowAmt: 0,
        glow: setup.glowColor,
        glowDir: setup.glowDir,
        glowAmt: 0.24,
        hazeMix: opts.hazeAmt,
        toneAmt: 0.14,
        // The reference bakes a pale broken rim along the top of its treeline
        // sprite. Same idea, generated: a lighter copy nudged toward the light —
        // and taken from the ladder, so the rim is the NEXT RUNG BACK rather
        // than an arbitrary lightening. A pale edge that is already a colour in
        // the stack reads as air between the bands; one that is not reads as a
        // stroke around a sticker.
        rim: {
          color: ladder.at(opts.t + 0.16),
          offsetX: -0.14,
          offsetY: 0.17,
        },
      }),
    );
  };

  /**
   * The near ridge — the band the review calls for by name.
   *
   * "The band IMMEDIATELY above the fairway becomes a desaturated blue-green in
   * the #2F598A-#376CA9 family, NOT a green." That is rung 0 of the ladder, and
   * this is what stands on it. Its crest rolls between roughly 37% and 55% down
   * the frame, so it replaces the dead flat slab with a shape, and everything
   * behind it now has something to be occluded by.
   *
   * `hillMin` of 1.8 is not a look, it is the geometric floor that hides the
   * base of the treeline at 96 units: 6 x (1 - 70/96) = 1.63.
   */
  /**
   * The LOW ridge — the second edge inside the dead zone.
   *
   * One band was not enough. With only the 70-unit ridge in place the region
   * between its crest and the grass line measured 23% of frame height of
   * unbroken flat colour: bluer than round 0's olive, and no less dead. The
   * reference's equivalent band is about 10%.
   *
   * A band at 54 units with a 0.5-1.8 unit ridge draws its crest between the
   * grass line and the 70-unit band's foot — geometrically it has to, since
   * screen height goes as (h - eye) / d — so it splits that 23% into two shapes
   * one rung apart in value. Overlapping flat silhouettes, which is what was
   * asked for. No trees on it: this close, a plant would be bigger than the
   * band it stands on.
   */
  silhouetteBand(D_LOW_RIDGE, {
    t: T_LOW_RIDGE,
    hazeAmt: 0.01,
    hillMin: 0.5,
    hillMax: 1.8,
    hillFreq: 0.17,
    ridge: 0,
    facetAmt: 0.08,
    seedOffset: 953,
    // Bare ridges get almost no rim. The reference's pale broken edge is on its
    // TREELINE, where it reads as light catching a canopy; put the same line on
    // a bare hill and it reads as surf on a shoreline, which is exactly what the
    // first version of these bands looked like.
    rimAmt: 0.03,
  });

  silhouetteBand(D_NEAR_RIDGE, {
    t: T_NEAR_RIDGE,
    hazeAmt: 0.02,
    hillMin: 1.5,
    hillMax: 3.4,
    // HIGH frequency for a near band, which is the opposite of the intuition.
    // Round 2 shipped 0.055 here and the band read as a LAKE: a ruled horizontal
    // edge from frame edge to frame edge. The cause is arithmetic — the profile
    // is normalised across the band's whole span (~120 units) while the camera
    // sees ~54 of them, so a 18-unit period spends most of the visible window
    // inside a fraction of its height range. At 0.13 the eye gets six or seven
    // crests across the frame and the edge reads as a hill line.
    hillFreq: 0.13,
    ridge: 0,
    facetAmt: 0.1,
    seedOffset: 811,
    rimAmt: 0.04,
    // A scattered crest, not closed woodland: the ridge LINE is the information
    // here, and a solid hedge of silhouettes would bury it. This also replaces
    // the round-0 "sparse stand on the plain", which was the same idea placed
    // where nothing could occlude it.
    // Taller than the hill they stand on, and that is a requirement rather than
    // a preference: both heights are measured from the same `horizonY`, so a
    // crest of 1.4-2.6 unit plants on a 1.5-3.4 unit ridge is a crest of plants
    // buried inside the ridge. The first version of this band shipped exactly
    // that and the trees were invisible.
    trees: { spacing: 2.2, minHeight: 2.8, maxHeight: 4.6, zSpread: 7 },
  });

  silhouetteBand(D_TREE_NEAR, {
    t: T_TREE_NEAR,
    hazeAmt: 0.05,
    hillMin: 2.0,
    hillMax: 4.4,
    hillFreq: 0.1,
    ridge: 0,
    facetAmt: 0.16,
    seedOffset: 607,
    rimAmt: 0.08,
    trees: { spacing: 1.35, minHeight: 2.6, maxHeight: 4.2, zSpread: 6 },
  });

  silhouetteBand(D_TREE_FAR, {
    t: T_TREE_FAR,
    hazeAmt: 0.17,
    hillMin: 2.4,
    hillMax: 6.5,
    hillFreq: 0.085,
    ridge: 0.35,
    facetAmt: 0.2,
    seedOffset: 447,
    rimAmt: 0.1,
    trees: { spacing: 1.15, minHeight: 3.0, maxHeight: 5.2, zSpread: 5 },
  });

  /* -------------------------------------------------------------- clouds -- */

  /**
   * Cloud colour, straight off the reference's own values: its cloud body is
   * #83C9F0 against a #6ABBFF sky and its top lobe is #A9D9FF. Clouds there are
   * NOT white — they are the sky, one value step in each direction. White clouds
   * on a coloured sky are the amateur tell, and on the warm African horizon they
   * would be the brightest thing in the frame competing with the ball.
   */
  const cloudLit = mixHex(mixHex(0xffffff, setup.skyTop, 0.28), setup.glowColor, 0.3);
  const cloudShade = mixHex(setup.skyTop, 0x5d8ab8, 0.42);
  const clouds = buildClouds({
    // Three decks. The deep one sits BEHIND the far range so peaks occlude it,
    // which is a depth cue you simply cannot fake in a 2D parallax stack.
    bands: [
      {
        distance: 505,
        count: 11,
        minWidth: 46,
        maxWidth: 86,
        minScreenY: 0.27,
        maxScreenY: 0.45,
        haze: 0.5,
        alpha: 0.8,
        speed: 3.0,
      },
      {
        distance: 250,
        count: 16,
        minWidth: 22,
        maxWidth: 46,
        minScreenY: 0.26,
        maxScreenY: 0.45,
        haze: 0.2,
        alpha: 0.96,
        speed: 1.7,
      },
      {
        distance: 145,
        count: 7,
        minWidth: 12,
        maxWidth: 26,
        minScreenY: 0.35,
        maxScreenY: 0.48,
        haze: 0.06,
        alpha: 0.92,
        speed: 1.1,
      },
    ],
    eyeY,
    playDistance: PLAY_DISTANCE,
    span: 520,
    seed: seed + 811,
    lit: cloudLit,
    shade: cloudShade,
    haze,
    glow: setup.glowColor,
    glowDir: setup.glowDir,
    glowAmt: 0.16,
  });
  group.add(clouds.object);

  /* ---------------------------------------------------------------- rays -- */

  const rays = buildRays({
    eyeY,
    // In front of every distance layer, behind the slab. Depth testing then does
    // the rest: shafts fall across the sky and the backdrop and are cut off by
    // the fairway, which is where they would stop looking like light.
    z: -30,
    count: 6,
    // Tops lean toward the hot-spot's screen side, so the shafts read as coming
    // from the same place the haze glow does.
    tilt: THREE.MathUtils.degToRad(17) * (setup.glowDir.x < 0 ? 1 : -1),
    minWidth: 3.5,
    maxWidth: 9,
    length: 62,
    spread: 26,
    color: setup.glowColor,
    // Polar air is clear and the sun is weak; tropical air is dusty and the sun
    // is overhead. Shafts are made of the dust, not of the sun.
    intensity: (0.055 + warm * 0.045) * (1 - icy * 0.45),
    seed: seed + 977,
  });
  group.add(rays.object);

  return {
    object: group,
    update: (frame: LayerFrame) => {
      // Deterministic time only — see core/layer.ts. Wall-clock drift would make
      // every review capture a different frame.
      clouds.update(frame.time, frame.camera.position.x);
      rays.update(frame.time, frame.camera.position.x);
    },
    dispose: () => {
      for (const piece of pieces) piece.dispose();
      clouds.dispose();
      rays.dispose();
      group.clear();
    },
  };
};
