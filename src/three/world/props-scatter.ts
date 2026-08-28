/**
 * props-scatter.ts — instanced vegetation and ground clutter.
 *
 * OWNER: props workstream.
 *
 * This is what fills the empty middle ground between the tee and the landmark.
 * A hole is up to 2690 px (54 world units) long and the camera sees about half
 * of it at a time, so it takes hundreds of items to stop the fairway reading as
 * a bare green ribbon — which is exactly the case instancing exists for. One
 * draw call per species, a few hundred instances each.
 *
 * PLACEMENT RULES (all of them are about not lying to the player):
 *  - Nothing within |z| < 0.75 of the play line: the ball travels at z = 0 and
 *    the physics has no idea vegetation exists, so anything it could visibly
 *    pass through has to stay out of its way.
 *  - Trees and bushes go BEHIND the play line only. A tree in front of the ball
 *    is an occluder, and occluding the ball in a golf game is unforgivable.
 *  - Nothing on the green, on the tee, inside a water hazard, or inside an
 *    obstacle footprint.
 */
import * as THREE from "three";
import type { CourseLevel } from "../../levels";
import { SCALE } from "./coords";
import { treeKit } from "./landmark-models";
import type { Biome, PropColors, TreeSpecies } from "./props-palette";
import { createSink, makeRng, mixHex, shade, type PropSink } from "./props-shared";
import { deriveSurfacePalette } from "./materials";
import {
  BALL_PIXEL_LUMA_POLAR,
  BALL_PIXEL_LUMA_WHITE,
  ballSafeAlbedo,
  clampGeometryLuminance,
  equivalentDiameter,
} from "./scatter-value";
import { clearScatterAudit, collectInstances, latchAuditCamera, publishScatterAudit, type AuditInstance } from "./scatter-audit";

export interface ScatterOptions {
  level: CourseLevel;
  colors: PropColors;
  biome: Biome;
  surfaceAt: (worldX: number) => number;
  material: THREE.Material;
  seed: number;
}

export interface ScatterResult {
  meshes: THREE.InstancedMesh[];
  instances: number;
  triangles: number;
  dispose: () => void;
}

/** Minimal stand-in for a LandmarkContext so the tree builders can be reused. */
function kitContext(sink: PropSink, colors: PropColors, biome: Biome, rng: () => number) {
  return { sink, colors, biome, rng, ambient: false };
}

/**
 * A species' albedo ceiling: either a flat number, or a rule that gets to LOOK
 * at the baked geometry's real bounding box before deciding.
 *
 * The second form is the round-3 fix. Round 2's ceilings were chosen from
 * hand-written widths at the call site — `ceilForSize(1.9 * 0.7, 1.9 * 1.1)` —
 * and the hand-written number was the shape's LONGEST AXIS, which is not the
 * size anybody perceives. Measuring the bake removes the guess, and removes the
 * whole class of bug where somebody edits a species and forgets the call site.
 */
type SpeciesCeiling = number | ((size: THREE.Vector3) => number);

/**
 * Bake one species into a single geometry, base at y = 0 and 1.0 units tall.
 *
 * `ceiling` is the species' albedo luminance cap — see scatter-value.ts. It is
 * not optional by accident: every scatter species is a candidate ball decoy
 * until something proves otherwise, and the cheapest proof is a value budget.
 */
function speciesGeometry(build: (sink: PropSink) => void, ceiling: SpeciesCeiling): THREE.BufferGeometry | null {
  const sink = createSink();
  build(sink);
  const parts = [sink.solid, sink.smooth, sink.glass, sink.glow]
    .map((b) => b.build())
    .filter((g): g is THREE.BufferGeometry => g !== null);
  if (parts.length === 0) return null;
  if (parts.length === 1) return clampGeometryLuminance(parts[0], resolveCeiling(parts[0], ceiling));
  // Concatenate by hand rather than pulling in BufferGeometryUtils: everything
  // here is non-indexed with the same three attributes, so it is a memcpy.
  const total = parts.reduce((n, g) => n + g.getAttribute("position").count, 0);
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const color = new Float32Array(total * 3);
  let offset = 0;
  for (const part of parts) {
    position.set(part.getAttribute("position").array as Float32Array, offset * 3);
    normal.set(part.getAttribute("normal").array as Float32Array, offset * 3);
    color.set(part.getAttribute("color").array as Float32Array, offset * 3);
    offset += part.getAttribute("position").count;
    part.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  merged.computeBoundingSphere();
  return clampGeometryLuminance(merged, resolveCeiling(merged, ceiling));
}

const measured = new THREE.Vector3();

/** Apply a `SpeciesCeiling` to a baked geometry, measuring it if the rule asks. */
function resolveCeiling(geometry: THREE.BufferGeometry, ceiling: SpeciesCeiling): number {
  if (typeof ceiling === "number") return ceiling;
  geometry.computeBoundingBox();
  geometry.boundingBox?.getSize(measured);
  return ceiling(measured);
}

/* ------------------------------------------------------- ground-cover species */

function grassTuft(sink: PropSink, colors: PropColors, rng: () => number): void {
  const blades = 6;
  for (let i = 0; i < blades; i += 1) {
    const a = (i / blades) * Math.PI * 2 + rng();
    const lean = 0.25 + rng() * 0.4;
    sink.solid.add("cone5", shade(colors.leaf, 0.8 + rng() * 0.5), {
      pos: [Math.cos(a) * 0.1, 0.4 + rng() * 0.2, Math.sin(a) * 0.08],
      size: [0.11, 0.9 + rng() * 0.3, 0.06],
      rot: [Math.sin(a) * lean, a, -Math.cos(a) * lean],
    });
  }
}

function reedTuft(sink: PropSink, colors: PropColors, rng: () => number): void {
  for (let i = 0; i < 5; i += 1) {
    const a = rng() * Math.PI * 2;
    sink.solid.add("cone5", shade(colors.leafLight, 0.85 + rng() * 0.4), {
      pos: [Math.cos(a) * 0.07, 0.5, Math.sin(a) * 0.06],
      size: [0.05, 1.0 + rng() * 0.3, 0.04],
      rot: [Math.sin(a) * 0.18, a, -Math.cos(a) * 0.18],
    });
  }
}

function scrubTuft(sink: PropSink, tint: number, rng: () => number): void {
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    sink.solid.add("cone5", shade(tint, 0.75 + rng() * 0.45), {
      pos: [Math.cos(a) * 0.16, 0.34, Math.sin(a) * 0.12],
      size: [0.13, 0.72, 0.09],
      rot: [Math.sin(a) * 0.6, a, -Math.cos(a) * 0.6],
    });
  }
}

/**
 * SASTRUGI — a wind-carved snow ridge, and the fix for hole 133.
 *
 * ## What was measured
 *
 * Rendering hole 133's tee frame twice, once with this species hidden, isolates
 * exactly what it contributes: **179,740 pixels, 24% of the play strip**, laid
 * end to end across the whole shelf. The ice it covered renders at L 0.445; the
 * drifts themselves rendered at L 0.111. That is **3.07 : 1 DARK on bright** —
 * the strongest figure-ground pair in the play area after the ball itself. Sixty
 * of them in a row is not snow texture, it is a boulder field, and it is what
 * three rounds of review kept calling one.
 *
 * ## Why it went grey, which is the part worth remembering
 *
 * `clampGeometryLuminance` is a UNIFORM scale — that is its whole design, so
 * that a ceiling cannot shift hue. The corollary nobody wrote down is that a
 * hue-preserving scale applied to WHITE preserves NEUTRAL: `colors.snow`
 * (0xf4fbff) has no chroma to preserve, so it clamps to grey at any ceiling.
 * Measured, the drift rendered at RGB (78, 95, 117) — chroma 0.15, hue 214 —
 * against ice at (100, 189, 217), chroma 0.46, hue 194. A low-chroma grey lump
 * on saturated cyan is a rock. It could not have been anything else.
 *
 * So the tone starts well inside the ice's own blue, which gives the clamp
 * something to preserve. Same device `sandRipple` uses twenty lines down, and
 * for the same reason: a clamped solid inherits its hue from its source, so the
 * source has to be authored for the value it will end up at, not for the value
 * it is written at.
 *
 * ## Shape
 *
 * Long, LOW and narrow in z. Real sastrugi are wind-parallel: the ridge runs
 * with the wind and is a few centimetres proud of the surface, not a metre. At
 * the scales the `snow` case uses this bakes to a 2.89 x 0.15 x 0.70 box, so
 * 2.6-4.9 units long, 0.14-0.26 tall and 0.63-1.19 deep — a quarter to a half of
 * a ball diameter in height, so it cannot present a domed crown at the ball's
 * size whatever it is doing in x.
 *
 * RE-MEASURED after the change, same isolation: L 0.176 median, 0.190 at p90,
 * 0.211 at the single brightest pixel, against a cream ball at 0.750. That is
 * **3.54 : 1 median and 3.07 : 1 at the worst pixel in the field** — every
 * fragment of every drift clears the decoy floor, so the size question genuinely
 * does not arise, which is the point of holding it to `bedformCeil` rather than
 * to a size test.
 */
function snowDrift(sink: PropSink, colors: PropColors, rng: () => number): void {
  const tone = mixHex(colors.snow, colors.iceDeep, 0.62);
  sink.smooth.add("dome", shade(tone, 0.96 + rng() * 0.08), { pos: [0, -0.05, 0], size: [2.8, 0.30, 0.70] });
  sink.smooth.add("dome", shade(tone, 1.08), { pos: [0.62, -0.035, 0.05], size: [1.7, 0.22, 0.44] });
  sink.smooth.add("dome", shade(tone, 0.86), { pos: [-0.82, -0.04, -0.07], size: [1.2, 0.16, 0.34] });
}

/**
 * A wind ripple on sand. Long, low, and — the whole point of round 3 — nowhere
 * near the ball's size class.
 *
 * The round-2 shape was a 1.9 x 0.5 x 0.9 dome placed at scale 0.7-1.1, which is
 * an equivalent diameter of 0.75-1.18 world units against a 0.52 ball: 1.4x to
 * 2.3x, the exact middle of the decoy range. It was also handed the landform
 * value exemption on the strength of its longest axis. Twelve of them on one
 * play line is what round 2 measured.
 *
 * This is a RIDGE, not a lump: nearly twice as long, a third lower, and placed
 * at a scale that cannot produce anything under 2.4 ball-diameters. It gives
 * more sand texture than the old one, not less — it just cannot be a golf ball.
 */
function sandRipple(sink: PropSink, colors: PropColors, rng: () => number, ground: number): void {
  // Hue pulled a third of the way toward the fairway it lies on. The value comes
  // from the clamp and the clamp is a uniform scale, so a sand hex darkened to
  // the ground ceiling is a deep ochre — correct on a dune, and a mud smear on
  // hole 12's green fairway. Mixing toward the ground keeps the ridge inside the
  // hole's own colour family on all seven continents without unpicking the
  // value work.
  const tone = mixHex(colors.sand, ground, 0.34);
  sink.smooth.add("dome", shade(tone, 0.92 + rng() * 0.16), { pos: [0, -0.05, 0], size: [3.4, 0.34, 1.0] });
  sink.smooth.add("dome", shade(tone, 1.04), { pos: [-0.55, -0.03, 0.08], size: [2.0, 0.24, 0.62] });
  sink.smooth.add("dome", shade(tone, 0.84), { pos: [1.0, -0.04, -0.1], size: [1.3, 0.18, 0.46] });
}

function pebble(sink: PropSink, colors: PropColors, rng: () => number, snowy = false): void {
  // Loose stones are always greyer than bedrock. Using the continent's saturated
  // rock colour straight put a scatter of orange fruit across Oceania's fairways.
  const stone = mixHex(colors.rock, 0x8a8578, 0.4);
  sink.solid.add("icosa", shade(stone, 0.86 + rng() * 0.5), { pos: [0, 0.28, 0], size: [1.3, 0.6, 1.1], rot: [rng(), rng() * 3, rng()] });
  sink.solid.add("icosa", shade(stone, 1.2), { pos: [0.22, 0.16, 0.18], size: [0.6, 0.32, 0.55], rot: [rng(), rng() * 3, rng()] });
  // A rock sitting in snow keeps a cap; without it the moraine reads as litter.
  if (snowy) sink.solid.add("icosa", colors.snow, { pos: [-0.05, 0.5, -0.05], size: [1.0, 0.24, 0.85], rot: [0, rng() * 3, 0] });
}

function iceShard(sink: PropSink, colors: PropColors, rng: () => number): void {
  sink.glass.add("icosa", shade(colors.ice, 0.94 + rng() * 0.14), { pos: [0, 0.4, 0], size: [0.9, 0.85, 0.8], rot: [rng() * 0.4, rng() * 3, rng() * 0.4] });
  sink.solid.add("icosa", colors.snow, { pos: [0, 0.68, 0], size: [0.6, 0.3, 0.55], rot: [0, rng() * 3, 0] });
}

function bushClump(sink: PropSink, colors: PropColors, rng: () => number, snowy: boolean): void {
  const tone = shade(colors.leafDark, 0.9 + rng() * 0.35);
  sink.smooth.add("blob", tone, { pos: [0, 0.36, 0], size: [0.95, 0.7, 0.85] });
  sink.smooth.add("blob", shade(tone, 1.18), { pos: [-0.22, 0.5, 0.16], size: [0.55, 0.44, 0.5] });
  sink.smooth.add("blob", shade(tone, 0.86), { pos: [0.28, 0.28, -0.1], size: [0.5, 0.4, 0.46] });
  if (snowy) sink.solid.add("blob", colors.snow, { pos: [0, 0.62, 0], size: [0.66, 0.2, 0.6] });
}

function cactus(sink: PropSink, colors: PropColors): void {
  const green = shade(colors.leaf, 0.86);
  sink.smooth.add("cyl8", green, { pos: [0, 0.44, 0], size: [0.2, 0.9, 0.2] });
  sink.smooth.add("sphere", shade(green, 1.1), { pos: [0, 0.88, 0], size: [0.2, 0.2, 0.2] });
  for (const sx of [-1, 1]) {
    sink.smooth.add("cyl8", green, { pos: [sx * 0.2, 0.42, 0], size: [0.13, 0.26, 0.13], rot: [0, 0, sx * 1.4] });
    sink.smooth.add("cyl8", green, { pos: [sx * 0.26, 0.6, 0], size: [0.13, 0.34, 0.13] });
    sink.smooth.add("sphere", shade(green, 1.1), { pos: [sx * 0.26, 0.77, 0], size: [0.13, 0.13, 0.13] });
  }
}

function fern(sink: PropSink, colors: PropColors, rng: () => number): void {
  sink.solid.add("cyl6", colors.bark, { pos: [0, 0.24, 0], size: [0.11, 0.48, 0.11] });
  for (let i = 0; i < 7; i += 1) {
    const a = (i / 7) * Math.PI * 2;
    sink.smooth.add("blob", shade(colors.leaf, 0.85 + rng() * 0.35), {
      pos: [Math.cos(a) * 0.26, 0.56, Math.sin(a) * 0.2],
      size: [0.62, 0.09, 0.2],
      rot: [0, -a, -0.28],
    });
  }
}

function eucalypt(sink: PropSink, colors: PropColors, rng: () => number): void {
  sink.solid.add("cyl6", shade(colors.bark, 1.35), { pos: [0, 0.3, 0], size: [0.08, 0.62, 0.08], rot: [0, 0, 0.05] });
  sink.solid.add("cyl6", shade(colors.bark, 1.35), { pos: [0.08, 0.55, 0], size: [0.05, 0.34, 0.05], rot: [0, 0, -0.4] });
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    sink.smooth.add("blob", shade(0x87a887, 0.85 + rng() * 0.35), {
      pos: [Math.cos(a) * 0.18, 0.74 + (i % 2) * 0.08, Math.sin(a) * 0.14],
      size: [0.44, 0.3, 0.38],
    });
  }
}

/* ------------------------------------------------------------------ placement */

interface Spot {
  px: number;
  z: number;
  scale: number;
  rotY: number;
}

export function buildScatter(options: ScatterOptions): ScatterResult {
  const { level, colors, biome, surfaceAt, material, seed } = options;
  const rng = makeRng(seed);
  const meshes: THREE.InstancedMesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const audit: AuditInstance[] = [];

  /**
   * THE VALUE BUDGET FOR EVERYTHING THAT SITS ON THE PLAY SURFACE.
   *
   * Read from the same palette derivation the terrain shader uses, so the
   * relationship is a fact rather than two files agreeing by coincidence: no
   * scattered object may out-value the ground it stands on, on any of the seven
   * continents, whatever the fairway is currently graded to.
   */
  const surface = deriveSurfacePalette(level.palette);

  /**
   * THE BALL, and why round 2's clamp missed the desert.
   *
   * Every ceiling above is expressed against the FAIRWAY: "no scattered object
   * may out-value the ground it stands on". That is a good rule and it is not
   * the rule the review applies. The review's rule is about the BALL, and on a
   * green fairway the two coincide closely enough that nobody noticed the
   * difference — a dark-green-relative ceiling is automatically far from white.
   * On a pale desert palette they come apart, and the gap is exactly where the
   * twelve tan lozenges lived.
   *
   * So the budget now carries a second, independent number: the albedo at which
   * a lit solid still renders `DECOY_CONTRAST`:1 away from the ball THIS
   * continent is played with. Antarctica's cream ball (249,220,172, L 0.743)
   * is dimmer than the white one (L 0.955), so it needs the tighter ceiling —
   * checking decoys against the wrong ball is its own way to get this wrong.
   */
  const DECOY_CONTRAST = 3;
  const ballLuma = level.continent === "antarctica" ? BALL_PIXEL_LUMA_POLAR : BALL_PIXEL_LUMA_WHITE;
  const ballSafeCeil = ballSafeAlbedo(ballLuma, DECOY_CONTRAST, surface.polar);

  /** Anything inside the decoy band answers to BOTH rules; the tighter one wins. */
  const groundCeil = Math.min(surface.scatterCeil, ballSafeCeil);
  const foliageCeil = Math.min(surface.foliageCeil, ballSafeCeil);

  /**
   * THE DECOY BAND, and why the value ceiling is a function of SIZE.
   *
   * The review's test is not "pale", it is "ball-sized and pale": the six
   * objects it could not tell from the ball on hole 65 were round and about half
   * a world unit across, which is the ball's diameter. Clamping *everything*
   * below the fairway obeys the letter of that and fails the spirit — it turned
   * hole 125's snow drifts into brown lumps that read as animals lying on the
   * ice, which is worse than what it fixed.
   *
   * So an object is judged by how big it is next to the ball:
   *
   *   up to 2.4x  — DECOY RANGE. Ground ceiling, no exceptions, no arguments.
   *                 Grit smaller than the ball gets no discount either: a dark
   *                 pebble is correct anyway, and the round-2 rule that handed
   *                 the exemption to anything *small* was one more way for a
   *                 pale object to escape.
   *   over 2.4x   — a landform, not an object.
   *
   * The exemption is still paid for with placement: anything taking it is pushed
   * off the strip the ball actually travels on.
   *
   * NOTE, since this test now has exactly one caller. `sandRipple` is the only
   * species still routed through `sizeCeil`, and it passes on geometry rather
   * than on argument — 2.4 ball-diameters at its SMALLEST instance. The polar
   * drift used to be the second caller and is not any more: see the `snow` case
   * below. A size test can only ever say which of two ceilings applies, and both
   * ceilings are ball-safe now, so it decides an art question and not a
   * legibility one.
   */
  const BALL_DIAMETER = 0.52;
  const DECOY_MAX = BALL_DIAMETER * 2.4;

  /**
   * THE LANDFORM EXEMPTION IS A POLAR EXEMPTION. This is the other half of the
   * desert fix, and it is one line because the argument for the exemption was
   * only ever a polar argument:
   *
   *   "Snow has to be lighter than the ice it lies on or it is not snow."
   *
   * True. A sand ripple is under no such obligation — a dune is read by its
   * SHADOW, not by being brighter than the sand around it, and the reference's
   * own desert art draws ripples as dark crescents. Round 2 gave every biome the
   * polar exemption, which put desert ripples at 1.5x the fairway clamp, i.e.
   * 0.248 albedo, i.e. the 2.10-2.92:1 the review measured.
   *
   * Off a polar palette there is now NO exemption at all: a bedform answers to
   * the same ceiling as every other piece of ground clutter. That is the whole
   * of the "make the clamp reach the desert palette" fix, and stating it as one
   * ternary rather than as a second tunable fraction is deliberate — a fraction
   * is a number somebody will nudge, and this is a rule.
   */
  const landformCeil = surface.polar > 0.5 ? surface.playClamp * 1.5 : groundCeil;

  /**
   * BOTH TIERS ARE BALL-SAFE. `landformCeil` already lands under `ballSafeCeil`
   * on every temperate palette and, at `playClamp * 1.5` = 0.248 against a
   * ball-safe 0.375, on the polar one too — so this `min` is measurably a no-op
   * today on all seven continents and is written unconditionally anyway.
   *
   * It used to be keyed on `biome.arid`, as a backstop for the one palette where
   * the relationship had actually been observed to come apart. Making it
   * universal is what lets the SIZE question stop mattering: once no tier can
   * out-value the ball by more than the decoy threshold at ANY size, a species
   * no longer has to prove it is bigger than the ball to be allowed its colour,
   * and nobody has to re-derive an equivalent diameter every time a shape is
   * edited. That derivation is where the last two defects came from — round 2's
   * twelve desert lozenges took the exemption on their longest axis, and the
   * polar drift's scale floor was set from a hand-computed diameter that used
   * the dome's `size` argument (0.34) instead of its baked bounding-box height
   * (0.17), so the floor it chose was 1.98 ball-diameters, not the 2.5 its
   * comment claimed.
   */
  const bedformCeil = Math.min(landformCeil, ballSafeCeil);

  /**
   * Ceiling for a species, measured off the geometry it actually baked.
   *
   * Only a species whose SMALLEST instance is decisively bigger than the ball
   * gets the landform exemption. Round 2 asked whether the range overlapped,
   * which let a species with a 0.7-to-1.1 scale spread take the exemption on the
   * strength of its largest instance while its smallest sat squarely in the
   * band. Judging a species by its worst instance is the only version of this
   * test that cannot be gamed by widening a scale range.
   */
  const sizeCeil = (scaleMin: number, scaleMax: number) => (size: THREE.Vector3): number =>
    equivalentDiameter(size, Math.min(scaleMin, scaleMax)) > DECOY_MAX ? bedformCeil : groundCeil;

  /**
   * The other half of the decoy problem is SIZE. The ball is 0.52 world units
   * across; a pebble at scale 0.42 on a 1.3-unit geometry is 0.55. Same size,
   * same roundness, and until now a similar value.
   *
   * So loose stones near the play line are held to a third of a ball and the
   * big ones are pushed out past |z| = 1.8, where perspective and the fairway's
   * own crown separate them from anything the player is tracking.
   */
  const NEAR_STONE_MAX = 0.28;
  const FAR_STONE_MIN_Z = 1.8;

  // ---- blocked spans, in pixel space ---------------------------------------
  const blocked: [number, number][] = [
    [level.teeX - 80, level.teeX + 60],
    [level.holeX - 150, level.holeX + 150],
  ];
  for (const hazard of level.hazards) {
    if (hazard.kind === "water") blocked.push([hazard.x - 26, hazard.x + hazard.width + 26]);
  }
  for (const obstacle of level.obstacles) blocked.push([obstacle.x - 24, obstacle.x + obstacle.width + 24]);
  const isBlocked = (px: number) => blocked.some(([a, b]) => px >= a && px <= b);

  /** Lay out instances along the hole with jitter, skipping blocked spans. */
  function spots(count: number, minZ: number, maxZ: number, scaleMin: number, scaleMax: number): Spot[] {
    const out: Spot[] = [];
    if (count <= 0) return out;
    const from = 90;
    const to = level.width - 90;
    const step = (to - from) / count;
    for (let i = 0; i < count; i += 1) {
      const px = from + step * (i + rng());
      if (isBlocked(px)) continue;
      const side = rng() < 0.62 ? -1 : 1;
      const z = side * (minZ + rng() * (maxZ - minZ));
      out.push({ px, z, scale: scaleMin + rng() * (scaleMax - scaleMin), rotY: rng() * Math.PI * 2 });
    }
    return out;
  }

  function emit(name: string, geometry: THREE.BufferGeometry | null, list: Spot[], sink = 0.02): void {
    if (!geometry || list.length === 0) {
      geometry?.dispose();
      return;
    }
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    mesh.name = `scatter:${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    for (let i = 0; i < list.length; i += 1) {
      const spot = list[i];
      const worldX = spot.px * SCALE;
      position.set(worldX, surfaceAt(worldX) - sink * spot.scale, spot.z);
      euler.set(0, spot.rotY, 0);
      quaternion.setFromEuler(euler);
      scale.set(spot.scale, spot.scale, spot.scale);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    // Bounding sphere from instance extents; the default one is computed from
    // the source geometry only and would cull the whole field at the wrong time.
    mesh.computeBoundingSphere();
    meshes.push(mesh);
    geometries.push(geometry);
    // Decoy counting is mechanical now — see scatter-audit.ts. The cost is one
    // decomposed matrix per instance at BUILD time and nothing per frame.
    for (const item of collectInstances(name, mesh, geometry)) audit.push(item);
  }

  // ---- ground cover ---------------------------------------------------------
  // Densities are per-hole totals across a course up to 54 world units long, so
  // these numbers look large and read as sparse. Under-scattering is the single
  // most common way a 3D scene ends up looking like a grey-box test level.
  const coverCount = Math.round(430 * biome.coverDensity);
  switch (biome.cover) {
    case "snow": {
      /**
       * THE DRIFT FIELD IS A ROW, NOT A FIELD — and that is why counting it as
       * a fraction of `coverCount` was always going to end here.
       *
       * The slab is 6.4 units deep and the play camera is pitched about 7
       * degrees, so EVERYTHING on it projects onto the play line: the audit's
       * own numbers put drifts parked at z = 3.0 at 0.75-1.17 ball-diameters
       * off it. There is no "back of the fairway" to hide a drift in. And a
       * drift is 0.6-1.2 units deep, so at most one fits across the strip
       * behind the play band anyway.
       *
       * The number that governs how a row of ridges READS is therefore linear
       * coverage — how much of the hole's length carries drift — not a density
       * per unit of anything. Hole 133 was running about 60 drifts of ~4.2
       * units on a 50.7-unit hole: **five times covered**, which is not a
       * scatter of drifts, it is a pavement, and a pavement of the darkest
       * solids in the frame laid over the brightest surface in it.
       *
       * Derived rather than dialled, so it cannot drift out of true when
       * somebody edits the shape or the scale range. The figure is coverage
       * BEFORE blocked spans; a polar hole's tee, green, hazards and obstacles
       * typically take about half the lanes back out, and the drifts that
       * survive are jittered, so 0.9 lands as a broken row with real gaps in it
       * rather than as a continuous bank. Measured on the frame that named the
       * defect: hole 133's drifts now cover **1.3% of the play strip's pixels**,
       * against 24% before.
       */
      const DRIFT_COVER = 0.9; // pre-blocking fraction of hole length carrying drift
      const DRIFT_SCALE_MIN = 0.9;
      const DRIFT_SCALE_MAX = 1.7;
      const holeUnits = level.width * SCALE;
      const driftLength = 2.8 * ((DRIFT_SCALE_MIN + DRIFT_SCALE_MAX) / 2);
      const driftCount = Math.max(1, Math.round((DRIFT_COVER * holeUnits) / driftLength));

      /**
       * BEHIND THE PLAY LINE ONLY, which this file's own header has required of
       * anything that could occlude the ball since it was written, and which
       * `sandRipple` and every tree already obey. The drift did not: 38% of
       * them landed at +z, between the camera and the ball, sitting on the near
       * lip of the slab and cantilevered out over the soil cross-section — the
       * identical fault round 3 fixed on the desert ripple and did not carry
       * across to the species one case-arm above it.
       *
       * The z window is closed at the top as well as the bottom. A drift is up
       * to 1.19 units deep, so a centre at 2.6 puts its far edge at 3.2, which
       * is exactly `FAIRWAY_HALF_DEPTH`. Past that it hangs off the back of the
       * slab into the sky band, which is what the old 3.05 ceiling was doing.
       *
       * FLAT CEILING, NO SIZE TEST. `bedformCeil` is ball-safe unconditionally
       * now (see above), so this species does not have to buy its colour by
       * proving it is bigger than the ball, and its scale range is free to be
       * chosen on art grounds. That is the whole point of moving both tiers
       * under `ballSafeCeil`: the fragile step in the old rule was an
       * equivalent diameter computed in WORLD units and then compared against
       * an on-screen band, when the same object renders at 0.71-0.83x that
       * ratio further down the course.
       */
      emit(
        "drift",
        speciesGeometry((s) => snowDrift(s, colors, rng), bedformCeil),
        spots(driftCount, 1.9, 2.6, DRIFT_SCALE_MIN, DRIFT_SCALE_MAX).map((spot) => ({
          ...spot,
          z: -Math.abs(spot.z),
        })),
        0.05,
      );
      // Grit goes UP, not down. The instruction was never to strip the hole
      // bare — a shard is 0.09-0.22 units, a fifth to a half of a ball, and it
      // is held at `groundCeil`, so it reads as texture on the ice at any
      // framing and has never been a candidate for anything.
      emit("snowtuft", speciesGeometry((s) => iceShard(s, colors, rng), groundCeil), spots(Math.round(coverCount * 0.26), 0.85, 3.05, 0.1, 0.24), 0.03);
      break;
    }
    case "sand":
      // Dry tufts carry the cover; ripples are the occasional accent. Sand blobs
      // scattered across a green fairway just look like a rendering fault.
      emit(
        "dry",
        speciesGeometry((s) => scrubTuft(s, mixHex(colors.sand, colors.leafLight, 0.4), rng), groundCeil),
        spots(Math.round(coverCount * 0.7), 0.8, 3.05, 0.11, 0.28),
      );
      // Ripples only on genuinely sandy ground, and only along the outer edges
      // of the slab. On a tropical coast the fairway is still green grass, and
      // sand blobs sprinkled across it read as a rendering fault, not as beach.
      //
      // THE TWELVE LOZENGES LIVED HERE. Three things changed, and all three are
      // needed — any one of them alone leaves a weaker version of the defect:
      //   SHAPE   a 3.4-unit ridge instead of a 1.9-unit dome, so the smallest
      //           instance is 1.25 units = 2.4 ball-diameters, out of the range
      //           by geometry rather than by argument.
      //   VALUE   `sizeCeil` measures the bake, and off a polar palette the
      //           landform ceiling is 0.85x the fairway clamp, not 1.5x. Desert
      //           ripples bake at 0.140 albedo instead of 0.248.
      //   PLACE   BEHIND the play line only, the same rule trees answer to.
      //           At |z| 2.2 with a mix of sides, half of them landed on the
      //           front lip of the slab and read as pale shelves cantilevered
      //           over the soil cross-section. Behind the line they read as
      //           what they are: a dune field the fairway is cut through.
      // Count goes UP, not down. The instruction was not to strip the desert
      // bare, and a bedform that cannot be mistaken for a ball is free to be
      // plentiful — texture and scale were never the problem.
      if (biome.key === "desert" || biome.key === "salt" || biome.key === "outback") {
        emit(
          "ripple",
          speciesGeometry((s) => sandRipple(s, colors, rng, level.palette.ground), sizeCeil(1.0, 1.6)),
          spots(Math.round(coverCount * 0.18), 1.8, 3.05, 1.0, 1.6).map((spot) => ({
            ...spot,
            z: -Math.abs(spot.z),
          })),
          0.05,
        );
      }
      break;
    case "rock":
      emit("rubble", speciesGeometry((s) => pebble(s, colors, rng, biome.snowy), groundCeil), spots(coverCount, 0.85, 3.05, 0.1, NEAR_STONE_MAX), 0.03);
      break;
    case "scrub":
      emit("scrub", speciesGeometry((s) => scrubTuft(s, colors.leafLight, rng), groundCeil), spots(coverCount, 0.8, 3.05, 0.12, 0.32));
      break;
    case "reed":
      emit("reed", speciesGeometry((s) => reedTuft(s, colors, rng), groundCeil), spots(coverCount, 0.8, 3.05, 0.16, 0.36));
      break;
    default:
      emit("grass", speciesGeometry((s) => grassTuft(s, colors, rng), groundCeil), spots(coverCount, 0.78, 3.08, 0.11, 0.28));
      break;
  }

  // A second, sparser cover pass adds variety without another species.
  if (biome.cover === "grass" && biome.coverDensity > 0.5) {
    emit("reed", speciesGeometry((s) => reedTuft(s, colors, rng), groundCeil), spots(90, 0.9, 3.0, 0.18, 0.36));
  }

  // ---- rocks ----------------------------------------------------------------
  // Two passes with different jobs: small stones anywhere on the strip, and
  // ball-sized-and-up boulders only out past the value break.
  const rockCount = Math.round(80 * biome.rockDensity);
  if (biome.key === "polar" && biome.rockDensity < 0.5) {
    emit("shard", speciesGeometry((s) => iceShard(s, colors, rng), groundCeil), spots(38, 0.95, 3.0, 0.14, 0.22), 0.04);
    emit("shard-far", speciesGeometry((s) => iceShard(s, colors, rng), groundCeil), spots(22, FAR_STONE_MIN_Z, 3.0, 0.3, 0.6), 0.04);
  } else {
    const stone = speciesGeometry((s) => pebble(s, colors, rng, biome.snowy), groundCeil);
    emit("rock", stone, spots(Math.round(rockCount * 0.6), 0.9, 3.0, 0.12, NEAR_STONE_MAX), 0.04);
    emit(
      "boulder",
      speciesGeometry((s) => pebble(s, colors, rng, biome.snowy), groundCeil),
      spots(Math.round(rockCount * 0.4), FAR_STONE_MIN_Z, 3.0, 0.34, 0.62),
      0.04,
    );
  }

  // ---- bushes ---------------------------------------------------------------
  const bushCount = Math.round(72 * biome.bushDensity);
  if (bushCount > 0) {
    emit(
      "bush",
      speciesGeometry((s) => bushClump(s, colors, rng, biome.snowy), foliageCeil),
      spots(bushCount, 1.15, 3.0, 0.24, 0.6),
      0.03,
    );
  }

  // ---- trees ----------------------------------------------------------------
  const treeBudget = Math.round(46 * biome.treeDensity);
  const species = biome.trees;
  for (let s = 0; s < species.length; s += 1) {
    const kind = species[s];
    const share = s === 0 ? 0.6 : s === 1 ? 0.28 : 0.12;
    const count = Math.max(0, Math.round(treeBudget * share));
    if (count === 0) continue;
    const geometry = speciesGeometry((sink) => treeFor(sink, kind, colors, biome, rng), foliageCeil);
    // Trees live strictly behind the play line so they can never occlude the ball.
    // Scale is in world units and 1 unit is roughly 4 m at the ball's own scale,
    // so a believable conifer is 1.6-3.2 units. The first pass used 0.7-1.5 and
    // produced a fairway lined with shrubs.
    const small = kind === "cactus" || kind === "fern" || kind === "bamboo";
    const list = spots(count, 1.35, 3.0, small ? 0.8 : 1.5, small ? 1.7 : 3.1).map((spot) => ({
      ...spot,
      z: -Math.abs(spot.z),
    }));
    emit(`tree-${kind}`, geometry, list, 0.05);
  }

  const triangles = meshes.reduce((n, mesh) => n + (mesh.geometry.getAttribute("position").count / 3) * mesh.count, 0);
  const instances = meshes.reduce((n, mesh) => n + mesh.count, 0);

  // Hand the field to the audit surface. Costs one `onBeforeRender` on a single
  // mesh and nothing else per frame; see scatter-audit.ts for the test itself.
  if (meshes.length > 0) latchAuditCamera(meshes[0]);
  publishScatterAudit({
    hole: level.globalIndex,
    biome: biome.key,
    level,
    surfaceAt,
    instances: audit,
    meshes,
    budget: {
      polar: +surface.polar.toFixed(3),
      ground: +groundCeil.toFixed(4),
      foliage: +foliageCeil.toFixed(4),
      bedform: +bedformCeil.toFixed(4),
      ballSafe: +ballSafeCeil.toFixed(4),
      ballPixelLuma: ballLuma,
    },
  });

  return {
    meshes,
    instances,
    triangles,
    dispose: () => {
      clearScatterAudit(level.globalIndex);
      for (const geometry of geometries) geometry.dispose();
      for (const mesh of meshes) mesh.dispose();
    },
  };
}

function treeFor(sink: PropSink, kind: TreeSpecies, colors: PropColors, biome: Biome, rng: () => number): void {
  const ctx = kitContext(sink, colors, biome, rng);
  const leaf = shade(colors.leaf, 0.9);
  switch (kind) {
    case "conifer":
      treeKit.conifer(ctx, 0, 0, 0, 1, shade(colors.leafDark, 1.05));
      if (biome.snowy) {
        sinkSnow(sink, colors, 0.62, 0.34);
      }
      break;
    case "palm":
      treeKit.palm(ctx, 0, 0, 0, 1, leaf);
      break;
    case "acacia":
      treeKit.acacia(ctx, 0, 0, 0, 1, leaf);
      break;
    case "baobab":
      treeKit.baobab(ctx, 0, 0, 0, 1, colors);
      break;
    case "bamboo":
      treeKit.bamboo(ctx, 0, 0, 0, 1);
      break;
    case "cactus":
      cactus(sink, colors);
      break;
    case "fern":
      fern(sink, colors, rng);
      break;
    case "eucalypt":
      eucalypt(sink, colors, rng);
      break;
    case "broadleaf":
    default:
      treeKit.broadleaf(ctx, 0, 0, 0, 1, leaf);
      break;
  }
}

/** Snow load on a conifer — the detail that makes an alpine hole read as cold. */
function sinkSnow(sink: PropSink, colors: PropColors, y: number, width: number): void {
  for (let i = 0; i < 3; i += 1) {
    sink.solid.add("cone6", colors.snow, {
      pos: [0, y + i * 0.14, 0],
      size: [width * (1 - i * 0.24), 0.07, width * (1 - i * 0.24)],
    });
  }
}
