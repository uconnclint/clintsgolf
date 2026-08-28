/**
 * props-obstacles.ts — the eight obstacle kinds, as solids that match their colliders.
 *
 * OWNER: props workstream.
 *
 * THE ONE RULE
 * Every obstacle's collider is authored in 2D pixel space and is frozen:
 *
 *   left = x, right = x + width
 *   top  = terrainY(midpoint) - height,  bottom = terrainY(midpoint) + 4
 *
 * `mound` has no collider at all (it is a lie modifier), and `pyramid` is a
 * triangle rather than a box. Everything else is that exact AABB, tested against
 * a 13 px ball. So:
 *
 *   **The XY silhouette of the mesh IS the collider. Character comes from Z.**
 *
 * Z is free — nothing in the physics knows the third dimension exists — so all
 * the silhouette-breaking detail (bark ridges, coral branches, proud brick
 * courses, crate battens) is pushed forward and back rather than up and out. A
 * ball that bounces off empty air, or rolls through a rock that looks solid, is
 * a worse bug than a plain-looking rock.
 */
import * as THREE from "three";
import type { CourseLevel, CourseObstacle } from "../../levels";
import { SCALE, sampleTerrainPx } from "./coords";
import { deriveSurfacePalette } from "./materials";
import { capLuminance, relativeLuminance, setLuminance } from "./materials-luma";
import type { PropColors } from "./props-palette";
import { boulderTriangles, mixHex, shade, type PropSink } from "./props-shared";
import {
  BALL_PIXEL_LUMA_POLAR,
  BALL_PIXEL_LUMA_WHITE,
  ballSafeAlbedo,
  equivalentDiameter,
} from "./scatter-value";

/** Bottom of the collider sits 4 px below the sampled ground — see `obstacleRect`. */
const COLLIDER_SINK_PX = 4;

/* ------------------------------------------------------------- decoy rule */

/**
 * THE BALL DECOY RULE, as it applies to the loose debris around an obstacle.
 *
 * A washed-screen scan of hole 125 counted objects on the play strip that a
 * child cannot tell from the ball, and layer isolation put most of them here —
 * not in the obstacles themselves, which are metres across and unmistakable,
 * but in the small stuff scattered at their feet: skirt pebbles, calved ice
 * spall, snow caps. Each of those is a reasonable local decision (a boulder
 * really does shed chips; ice really does spall) and together they put eight
 * pale, round, ball-sized objects along the line the player is scanning.
 *
 * props-scatter.ts already solved the same problem for scattered vegetation and
 * the reasoning is reproduced here rather than reinvented: an object is judged
 * by how big it is NEXT TO THE BALL.
 *
 *   under 0.45x the ball  — grit, too small to be mistaken for anything. Free.
 *   0.45x to 2.4x         — the decoy band. Hard value ceiling, no exceptions.
 *   over 2.4x             — a landform. Nobody has ever mistaken a three-metre
 *                           boulder for a golf ball.
 *
 * The ceiling itself comes from `deriveSurfacePalette().scatterCeil`, which is
 * the SAME number the scatter workstream holds its pebbles to. Two files
 * enforcing one number from one derivation is the only version of this that
 * stays true when a palette changes.
 */
const BALL_DIAMETER = 0.52;
const DECOY_MIN = BALL_DIAMETER * 0.45;
const DECOY_MAX = BALL_DIAMETER * 2.4;

/**
 * How far off the play line loose debris has to sit.
 *
 * Value alone is not the whole answer. The strongest fix for a decoy is for it
 * not to be where the player is looking, and z is free — nothing in the physics
 * knows the third dimension exists. The ball is 0.26 in radius and plays at
 * z = 0, so pushing debris past this keeps it out of the scan band entirely
 * while leaving it visible as part of the obstacle's footing.
 */
const DEBRIS_MIN_Z = 0.95;

/**
 * Clamp a colour if the piece it is painting falls in the ball's size band.
 *
 * `width` is the piece's widest world-space extent. Passing the real number
 * rather than guessing is the point: a chip that is genuinely grit keeps its
 * light, and a chip that is genuinely ball-sized does not, and neither outcome
 * depends on anyone remembering the rule at the call site.
 */
function decoySafe(ctx: ObstacleContext, color: number, width: number): number {
  if (width < DECOY_MIN || width > DECOY_MAX) return color;
  return capLuminance(color, deriveSurfacePalette(ctx.level.palette).scatterCeil);
}

/* ------------------------------------------------- the obstacle itself, on ice */

/**
 * THE OBSTACLE'S OWN VALUE, WHICH NOTHING IN THIS FILE WAS BOUNDING.
 *
 * `decoySafe` above governs the loose debris an obstacle sheds. It never
 * governed the obstacle, on the argument recorded three functions down: "big
 * ones are landforms and keep theirs". Measured, that argument does not survive
 * contact with a polar frame.
 *
 * ## What was measured
 *
 * Hole 125 at the tee, obstacle screen footprints isolated by differencing a
 * frame against the same frame with `buildObstacle` disabled, so every number
 * below describes obstacle pixels and nothing else. The ball on that hole
 * renders (249, 221, 175), L50 = 0.731 — CREAM, not white, and the wrong ball
 * to check against is one of the ways this project has got this wrong before.
 *
 * | obstacle | world eq. dia | on-screen eq. dia | its bright pixels |
 * |---|---:|---:|---:|
 * | "ice block", stone, 1.79 x 0.89 | 2.42 balls | **1.93 balls** | L50 0.563 |
 * | "ice block", stone, 1.40 x 1.03 | 2.30 balls | **1.96 balls** | L50 0.536 |
 * | "research crate", ice, 1.69 x 0.78 (h133) | 2.21 balls | **1.84 balls** | L95 0.799 |
 * | "research crate", crate x2 (h133) | 2.14 balls | **1.67 balls** | L50 0.554 |
 * | "glacier wall", ice, 3.80 x 1.92 | 5.19 balls | 3.86 balls | L50 0.586 |
 *
 * The rule this file answers to is: inside the play band, a prop's ON-SCREEN
 * equivalent diameter is outside 0.5x-2.0x the ball's, OR it is at least 3 : 1
 * from the ball. Four of those five are inside the band, and all five are
 * between 1.09 : 1 and 1.34 : 1 from the ball. They were the brightest, largest
 * ball-band objects anywhere on the two worst holes in the game.
 *
 * ## Why the size test kept passing
 *
 * Two separate reasons, and they compound:
 *
 *  1. `decoySafe` is handed `box.w`, a WIDTH. The rule is about equivalent
 *     diameter — `sqrt(w * h)` — which for a wide, low block is much smaller.
 *     A 1.79 x 0.89 block is 3.44 ball-widths and 2.42 ball-diameters.
 *  2. Even the equivalent diameter is measured in WORLD units, and every
 *     obstacle is down-course of the ball, so it renders SMALLER relative to
 *     the ball than its world ratio says. Measured across the polar set the
 *     factor runs 0.71 to 0.83. A world ratio of 2.42 arrives on screen at
 *     1.93, i.e. inside a band it was exempted from.
 *
 * The second one has no fix inside a build-time function: the obstacle's screen
 * size depends on where the camera is, and this code runs once per hole. Adding
 * a fudge factor to the world threshold would be inventing a constant to paper
 * over that, and the next framing would break it.
 *
 * ## What is done instead
 *
 * On a polar palette the size question is taken off the table entirely, by
 * adopting the two-tier ceiling props-scatter.ts already applies to every
 * object it places on the same holes, from the same derivation:
 *
 *   inside the decoy band  -> `min(scatterCeil, ballSafeCeil)`
 *   a landform             -> `playClamp * 1.5`
 *
 * The property that makes this the right answer rather than merely a tighter
 * one: on a polar palette BOTH tiers already sit under `ballSafeCeil`, the
 * albedo at which a lit solid still renders 3 : 1 from the cream ball. So every
 * obstacle clears the rule by CONTRAST, whatever its on-screen size turns out
 * to be, at any framing, with no foreshortening constant anywhere. The size
 * tier is then only deciding how much of the range an obstacle gets, not
 * whether it is safe.
 *
 * It also ends an inconsistency that was visible in the frame: a snow drift on
 * hole 133 is held at 0.246 albedo while the ice block beside it was at no
 * ceiling at all, which is why the obstacles were the brightest things on a
 * shelf otherwise full of dark shapes.
 *
 * ## Why polar only
 *
 * Because the argument is about the BALL and the ball is different there. A
 * cream ball at L 0.743 on a near-white shelf leaves no value register for a
 * pale prop to live in; a white ball at L 0.955 over a fairway graded to 0.085
 * leaves a large one, and the temperate obstacles are man-made set pieces —
 * walls, pyramids, crates, logs — whose authored value is doing real work.
 * Driven off `deriveSurfacePalette().polar` rather than a continent id, exactly
 * as `polarPixelCeil` and `castHazard` are in hazard-materials.ts.
 *
 * Stated plainly so nobody has to guess: this was ALSO the only scope in which
 * the change could be made under a regression set that requires holes 0, 12,
 * 45, 65, 85 and 110 to be byte-identical. Whether the temperate obstacles want
 * the same treatment is a real question and it is not this fix.
 */
const POLAR_LANDFORM_LIFT = 1.5;

/**
 * A single common exposure for one obstacle's whole tone family.
 *
 * SCALING, NOT CLAMPING, and the distinction is the whole reason this is a
 * closure rather than a call to `capLuminance` at each site. `capLuminance`
 * pins anything over the ceiling AT the ceiling, so two tones above it come
 * back identical — a boulder shaded from 0.62 to 1.12 collapses into one flat
 * lump, and a flat lump is a disc. hazard-shaders.ts makes the same argument
 * for `clampPlay` and puts it well: a common divisor is an exposure change and
 * leaves hue and saturation exactly alone, which is why a bunker at a tenth of
 * its authored value is still a rich ochre and not mud.
 *
 * So the caller passes the BRIGHTEST tone the piece will paint, the factor is
 * solved once from that, and every tone rides it down together. The obstacle
 * keeps all of its modelling and only loses level.
 */
type ValueHold = (hex: number) => number;

const KEEP_VALUE: ValueHold = (hex) => hex;

function valueHold(ctx: ObstacleContext, box: ObstacleBox, brightest: number): ValueHold {
  const surface = deriveSurfacePalette(ctx.level.palette);
  if (surface.polar <= 0.5) return KEEP_VALUE;

  const ballLuma =
    ctx.level.continent === "antarctica" ? BALL_PIXEL_LUMA_POLAR : BALL_PIXEL_LUMA_WHITE;
  const ballSafeCeil = ballSafeAlbedo(ballLuma, DECOY_CONTRAST, surface.polar);
  // The obstacle's own silhouette, judged the way props-scatter.ts judges a
  // baked species: width from x, height from y plus the foreshortened depth,
  // and the diameter of the circle with the same area. A sphere gives back its
  // own diameter, which is the sanity check that matters, because the ball is
  // a sphere.
  const size = new THREE.Vector3(box.w, box.h, box.depth);
  const landform = equivalentDiameter(size, 1) > DECOY_MAX;
  const ceiling = landform
    ? Math.min(surface.playClamp * POLAR_LANDFORM_LIFT, ballSafeCeil)
    : Math.min(surface.scatterCeil, ballSafeCeil);

  const top = relativeLuminance(brightest);
  if (top <= ceiling) return KEEP_VALUE;
  const k = ceiling / top;
  return (hex) => {
    const luma = relativeLuminance(hex);
    return luma <= 1e-5 ? hex : setLuminance(hex, luma * k);
  };
}

/** The review's own ball-legibility target, and props-scatter.ts's. */
const DECOY_CONTRAST = 3;

export interface ObstacleBox {
  /** World-space collider extents. x0 < x1, y0 (bottom) < y1 (top). */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** How far the solid reaches through z. Free to choose: physics ignores z. */
  depth: number;
}

export function obstacleBox(level: CourseLevel, obstacle: CourseObstacle, depthScale = 0.85): ObstacleBox {
  const groundPx = sampleTerrainPx(level.terrain, obstacle.x + obstacle.width * 0.5);
  const x0 = obstacle.x * SCALE;
  const x1 = (obstacle.x + obstacle.width) * SCALE;
  const y1 = -(groundPx - obstacle.height) * SCALE;
  const y0 = -(groundPx + COLLIDER_SINK_PX) * SCALE;
  const w = x1 - x0;
  const h = y1 - y0;
  return {
    x0,
    x1,
    y0,
    y1,
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
    w,
    h,
    depth: THREE.MathUtils.clamp(w * depthScale, 1.25, 4.4),
  };
}

export interface ObstacleContext {
  level: CourseLevel;
  colors: PropColors;
  sink: PropSink;
  rng: () => number;
  /** World-space surface height, used to skirt the gap under a tilted obstacle. */
  surfaceAt: (worldX: number) => number;
}

/* ------------------------------------------------------------------ helpers */

/**
 * A square frustum with per-face colours, emitted as raw triangles.
 *
 * Used for pyramids and ziggurat steps because it lets the silhouette land
 * exactly on the authored triangle collider while still giving each course of
 * stone its own tone — the thing that stops a pyramid reading as a flat cone.
 */
function addFrustum(
  sink: PropSink,
  target: "solid" | "smooth",
  cx: number,
  cz: number,
  y0: number,
  y1: number,
  halfBottomX: number,
  halfTopX: number,
  halfBottomZ: number,
  halfTopZ: number,
  faceColors: { front: number; back: number; side: number; top?: number },
): void {
  const b = [
    [cx - halfBottomX, y0, cz - halfBottomZ],
    [cx + halfBottomX, y0, cz - halfBottomZ],
    [cx + halfBottomX, y0, cz + halfBottomZ],
    [cx - halfBottomX, y0, cz + halfBottomZ],
  ];
  const t = [
    [cx - halfTopX, y1, cz - halfTopZ],
    [cx + halfTopX, y1, cz - halfTopZ],
    [cx + halfTopX, y1, cz + halfTopZ],
    [cx - halfTopX, y1, cz + halfTopZ],
  ];
  const quad = (p: number[], q: number[], r: number[], s: number[], color: number) => {
    sink[target].addTriangles([...p, ...q, ...r, ...p, ...r, ...s], color);
  };
  quad(b[3], b[2], t[2], t[3], faceColors.front);
  quad(b[2], b[1], t[1], t[2], faceColors.side);
  quad(b[1], b[0], t[0], t[1], faceColors.back);
  quad(b[0], b[3], t[3], t[0], faceColors.side);
  if (faceColors.top !== undefined && (halfTopX > 1e-4 || halfTopZ > 1e-4)) {
    quad(t[0], t[3], t[2], t[1], faceColors.top);
  }
}

/**
 * Fill the wedge between the flat-bottomed collider and the sloping ground it
 * stands on. The collider bottom is sampled at the obstacle's midpoint only, so
 * on any slope one end floats; this buries that gap in dark soil rather than
 * letting daylight through under a boulder.
 */
function addFooting(ctx: ObstacleContext, box: ObstacleBox): void {
  const inset = Math.min(0.05, box.w * 0.08);
  let lowest = box.y0;
  const samples = 6;
  for (let i = 0; i <= samples; i += 1) {
    lowest = Math.min(lowest, ctx.surfaceAt(box.x0 + (box.w * i) / samples));
  }
  const drop = box.y0 - (lowest - 0.12);
  if (drop <= 0.02) return;
  const color = shade(ctx.colors.soil, 0.62);
  ctx.sink.solid.add("box", color, {
    pos: [box.cx, box.y0 - drop * 0.5, 0],
    size: [box.w - inset * 2, drop, box.depth * 0.86],
  });
}

/**
 * Scatter a few loose pebbles beside an obstacle.
 *
 * Three things keep these out of the decoy band, and all three are needed:
 * they sit past `DEBRIS_MIN_Z` so they are off the line the player scans, they
 * are pressed FLAT rather than left as round lumps (a chip spalled off a rock
 * lies down; a sphere is the one silhouette that reads as a ball), and any that
 * still land at the ball's size are held under the scatter ceiling.
 */
function addSkirtPebbles(
  ctx: ObstacleContext,
  box: ObstacleBox,
  color: number,
  count = 4,
  hold: ValueHold = KEEP_VALUE,
): void {
  const { rng, sink } = ctx;
  for (let i = 0; i < count; i += 1) {
    const side = i % 2 === 0 ? 1 : -1;
    const size = box.h * (0.1 + rng() * 0.12);
    const width = size * 1.9;
    const tone = i % 3 === 0 ? shade(color, 1.14) : shade(color, 0.86);
    sink.solid.add("icosa", hold(decoySafe(ctx, tone, width)), {
      pos: [
        box.x0 + box.w * (0.15 + rng() * 0.7),
        box.y0 + size * 0.22,
        side * Math.max(DEBRIS_MIN_Z, box.depth * 0.5 + 0.12 + rng() * 0.5),
      ],
      // Wide, long, and low. The aspect ratio is doing as much work as the
      // value: a 1.9 : 0.62 : 1.5 wedge is a shard, not a ball.
      size: [width, size * 0.62, size * 1.5],
      rot: [rng() * 0.4, rng() * 3, rng() * 0.4],
    });
  }
}

/* ------------------------------------------------------------------- stone */

/** Weathered sedimentary block — courses of slabs, flat top, exact box fill. */
function addLayeredStone(
  ctx: ObstacleContext,
  box: ObstacleBox,
  base: number,
  hold: ValueHold = KEEP_VALUE,
): void {
  const layers = THREE.MathUtils.clamp(Math.round(box.h / 0.34), 2, 7);
  let y = box.y0;
  for (let i = 0; i < layers; i += 1) {
    const t = i / layers;
    const slabH = box.h / layers;
    // Alternate the z-depth so the courses catch the sun differently and the
    // stack reads as stratified rather than as one extruded rectangle.
    const dz = box.depth * (i % 2 === 0 ? 1 : 0.86);
    const tone = shade(base, 0.82 + t * 0.34 + (i % 2) * 0.06);
    ctx.sink.solid.add("box", hold(tone), {
      pos: [box.cx, y + slabH * 0.5, (i % 2 === 0 ? 0 : 0.03)],
      size: [box.w, slabH * 1.02, dz],
    });
    y += slabH;
  }
  // Cap the very top with the lightest course so the sun-facing plane pops.
  ctx.sink.solid.add("box", hold(shade(base, 1.2)), {
    pos: [box.cx, box.y1 - box.h * 0.035, 0],
    size: [box.w * 0.995, box.h * 0.07, box.depth * 1.02],
  });
}

function addStone(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const name = obstacle.name.toLowerCase();
  const icy = name.includes("ice") || name.includes("glacier");
  const base = icy
    ? mixHex(ctx.colors.rock, ctx.colors.ice, 0.55)
    : name.includes("volcanic")
      ? shade(ctx.colors.rockDark, 0.85)
      : name.includes("coral") || name.includes("reef")
        ? mixHex(ctx.colors.rock, ctx.colors.coral, 0.35)
        : ctx.colors.rock;

  // 1.22 is the brightest multiplier either branch below reaches — the layered
  // stack's top course and the boulder's lit cap. Passing the real brightest
  // tone is the point: the exposure is solved from it once, and every other
  // tone rides it down keeping the relationship the art chose.
  const hold = valueHold(ctx, box, shade(base, 1.22));

  if (/cliff|basalt|terrace|ledge|step|wall|column|pier|cairn|marker|temple/.test(name)) {
    addLayeredStone(ctx, box, base, hold);
  } else {
    // A jittered icosahedron rescaled so its bounding box IS the collider:
    // every face of the box is touched and nothing pokes out.
    const rock = boulderTriangles(ctx.rng, 0.3);
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(box.cx, box.cy, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(box.w, box.h, box.depth),
    );
    // A small pale boulder IS a ball decoy — the "ice block" obstacles on the
    // Antarctic holes are exactly that, and the collider is what fixes their
    // size, so the only lever is value. Big ones are landforms and keep theirs.
    ctx.sink.solid.addTrianglesGraded(
      rock,
      hold(decoySafe(ctx, shade(base, 0.62), box.w)),
      hold(decoySafe(ctx, shade(base, 1.12), box.w)),
      matrix,
    );
    // Lit cap: a flattened second rock that sits on the top plane, inside the
    // silhouette, giving a two-tone read without changing the collider.
    const cap = boulderTriangles(ctx.rng, 0.34);
    const capH = box.h * 0.2;
    ctx.sink.solid.addTriangles(
      cap,
      hold(decoySafe(ctx, shade(base, icy ? 1.18 : 1.22), box.w * 0.82)),
      new THREE.Matrix4().compose(
        new THREE.Vector3(box.cx, box.y1 - capH * 0.5, 0),
        new THREE.Quaternion(),
        new THREE.Vector3(box.w * 0.82, capH, box.depth * 0.82),
      ),
    );
  }
  addFooting(ctx, box);
  addSkirtPebbles(ctx, box, base, 3, hold);
}

/* -------------------------------------------------------------------- wall */

function addWall(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const name = obstacle.name.toLowerCase();
  const isGreatWall = name.includes("great wall");
  const base = isGreatWall
    ? mixHex(ctx.colors.masonry, ctx.colors.rock, 0.35)
    : name.includes("inca") || name.includes("mayan") || name.includes("terrace")
      ? ctx.colors.masonryDark
      : name.includes("cobble") || name.includes("castle")
        ? ctx.colors.masonry
        : name.includes("sand")
          ? ctx.colors.sand
          : ctx.colors.brick;

  const rows = 3;
  const rowH = box.h / rows;
  // Fixed-ish brick length rather than a fraction of the wall: a 4-unit Great
  // Wall crossing with proportional bricks ends up with three enormous blocks
  // and stops reading as masonry at all.
  const nominal = THREE.MathUtils.clamp(box.w * 0.3, 0.3, 0.55);
  for (let row = 0; row < rows; row += 1) {
    const y = box.y0 + row * rowH;
    const offset = row % 2 === 0 ? 0 : nominal * 0.5;
    for (let x = box.x0 - offset; x < box.x1 - 1e-4; x += nominal) {
      // Trim end bricks so the course never overhangs the collider.
      const left = Math.max(x, box.x0);
      const right = Math.min(x + nominal * 0.94, box.x1);
      if (right - left < 0.02) continue;
      const proud = ((row * 7 + Math.round(x * 37)) % 3) * 0.045;
      ctx.sink.solid.add("box", shade(base, 0.9 + ((row * 5 + Math.round(x * 53)) % 5) * 0.055), {
        pos: [(left + right) * 0.5, y + rowH * 0.5, 0],
        size: [right - left, rowH * 0.94, box.depth + proud],
      });
    }
  }
  // Mortar shadow line between courses — a thin dark slab recessed in z.
  for (let row = 1; row < rows; row += 1) {
    ctx.sink.solid.add("box", shade(base, 0.6), {
      pos: [box.cx, box.y0 + row * rowH, 0],
      size: [box.w, rowH * 0.1, box.depth * 0.96],
    });
  }
  if (isGreatWall || box.w > 2.6) {
    // Crenellations as Z relief, never as height: the collider top is flat, so
    // merlons that stuck up would be exactly the "bounce off air" bug.
    const merlons = Math.max(3, Math.round(box.w / 0.44));
    for (let i = 0; i < merlons; i += 1) {
      if (i % 2 === 1) continue;
      const mw = box.w / merlons;
      ctx.sink.solid.add("box", shade(base, 1.1), {
        pos: [box.x0 + mw * (i + 0.5), box.y1 - box.h * 0.14, box.depth * 0.5 + 0.09],
        size: [mw * 0.92, box.h * 0.28, 0.2],
      });
    }
  }
  // Coping course, flush with the collider top.
  ctx.sink.solid.add("box", shade(base, 1.16), {
    pos: [box.cx, box.y1 - box.h * 0.045, 0],
    size: [box.w, box.h * 0.09, box.depth * 1.1],
  });
  addFooting(ctx, box);
}

/* -------------------------------------------------------------------- wood */

function addWood(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const name = obstacle.name.toLowerCase();
  const { colors, sink, rng } = ctx;
  const radius = box.h * 0.5;

  if (name.includes("bamboo")) {
    // A bundle of vertical culms. Each pole spans the full collider height and
    // the outer poles touch x0 / x1, so the silhouette is still the box.
    const poles = Math.max(3, Math.round(box.w / 0.22));
    const pr = box.w / poles;
    for (let i = 0; i < poles; i += 1) {
      const x = box.x0 + pr * (i + 0.5);
      const z = (rng() - 0.5) * box.depth * 0.55;
      const tone = shade(0xa8c15a, 0.86 + rng() * 0.3);
      sink.smooth.add("cyl8", tone, { pos: [x, box.cy, z], size: [pr * 1.02, box.h, pr * 1.02] });
      for (let k = 1; k < 4; k += 1) {
        sink.smooth.add("cyl8", shade(tone, 0.78), {
          pos: [x, box.y0 + (box.h * k) / 4, z],
          size: [pr * 1.12, box.h * 0.03, pr * 1.12],
        });
      }
    }
    addFooting(ctx, box);
    return;
  }

  const painted = name.includes("torii");
  const bark = painted ? 0xc4362b : colors.bark;
  const core = painted ? 0xd9503f : mixHex(colors.wood, colors.bark, 0.35);

  // A cylinder lying along X with radius = half the collider height fills the
  // box in Y and touches x0/x1 with its end caps — which is exactly the surface
  // an incoming ball meets.
  sink.smooth.add("cyl12", bark, {
    pos: [box.cx, box.cy, 0],
    size: [box.h, box.w, box.h],
    rot: [0, 0, Math.PI * 0.5],
  });
  // End grain: concentric discs inset a hair so they cannot overhang.
  for (const side of [-1, 1]) {
    const x = box.cx + side * (box.w * 0.5 - 0.012);
    sink.smooth.add("cyl12", core, { pos: [x, box.cy, 0], size: [box.h * 0.94, 0.02, box.h * 0.94], rot: [0, 0, Math.PI * 0.5] });
    sink.smooth.add("cyl12", shade(core, 1.22), { pos: [x + side * 0.004, box.cy, 0], size: [box.h * 0.5, 0.02, box.h * 0.5], rot: [0, 0, Math.PI * 0.5] });
  }
  // Branch stubs and roots: pushed through Z only, where they cost nothing.
  const stubs = painted ? 0 : 3;
  for (let i = 0; i < stubs; i += 1) {
    const side = i % 2 === 0 ? 1 : -1;
    const x = box.x0 + box.w * (0.2 + rng() * 0.6);
    const len = radius * (0.9 + rng() * 1.1);
    sink.smooth.add("cyl6", shade(bark, 0.86), {
      pos: [x, box.cy + (rng() - 0.5) * radius * 0.5, side * (box.depth * 0.35 + len * 0.4)],
      size: [radius * 0.4, len, radius * 0.4],
      rot: [side * Math.PI * 0.42, 0, (rng() - 0.5) * 0.7],
    });
  }
  if (!painted) {
    // Moss on the camera-facing flank — the log's only saturated accent.
    for (let i = 0; i < 3; i += 1) {
      sink.smooth.add("blob", shade(colors.leafDark, 0.95 + rng() * 0.3), {
        pos: [box.x0 + box.w * (0.15 + rng() * 0.7), box.cy + radius * 0.35, radius * 0.62],
        size: [box.w * 0.2, radius * 0.34, radius * 0.5],
      });
    }
  } else {
    // Torii rail gets its lacquered black end bands.
    for (const side of [-1, 1]) {
      sink.smooth.add("cyl12", 0x2b2118, {
        pos: [box.cx + side * box.w * 0.42, box.cy, 0],
        size: [box.h * 1.0, box.w * 0.06, box.h * 1.0],
        rot: [0, 0, Math.PI * 0.5],
      });
    }
  }
  addFooting(ctx, box);
}

/* ------------------------------------------------------------------- crate */

function addCrate(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const name = obstacle.name.toLowerCase();
  const { colors, sink } = ctx;
  if (/boulder|rock|stone/.test(name)) {
    addStone(ctx, obstacle, box);
    return;
  }
  const polar = ctx.level.continent === "antarctica" || /polar|research|supply/.test(name);
  // A crate is legible only through the contrast between its boards and its
  // frame. The first pass used near-identical tones and rendered as a plain
  // cardboard box on the fairway.
  const body = polar ? 0xd9542f : mixHex(colors.wood, colors.woodDark, 0.35);
  const batten = polar ? 0xf1f4f6 : shade(colors.woodDark, 0.7);
  // On a polar hole the batten frame is `#f1f4f6` — a near-white ladder of bars
  // drawn on the camera-facing face of a crate standing on the play line, and
  // measured, the only obstacle-attributable decoy left on hole 133 (a 13 x 11
  // px blob at L 0.554 against a cream ball at 0.731). It is also the brightest
  // thing this function paints, so it is what the exposure is solved from.
  const hold = valueHold(ctx, box, batten);

  sink.solid.add("box", hold(body), { pos: [box.cx, box.cy, 0], size: [box.w, box.h, box.depth] });
  // Planks as shallow relief on the faces that the camera can see.
  const planks = Math.max(3, Math.round(box.w / 0.28));
  for (let i = 0; i < planks; i += 1) {
    const pw = box.w / planks;
    sink.solid.add("box", hold(shade(body, i % 2 === 0 ? 1.22 : 0.88)), {
      pos: [box.x0 + pw * (i + 0.5), box.cy, box.depth * 0.5 + 0.018],
      size: [pw * 0.9, box.h * 0.98, 0.036],
    });
  }
  // Corner battens and a diagonal brace — the crate's signature read.
  for (const side of [-1, 1]) {
    sink.solid.add("box", hold(batten), {
      pos: [box.cx + side * (box.w * 0.5 - box.w * 0.06), box.cy, box.depth * 0.5 + 0.03],
      size: [box.w * 0.12, box.h, 0.06],
    });
  }
  sink.solid.add("box", hold(batten), { pos: [box.cx, box.y1 - box.h * 0.07, box.depth * 0.5 + 0.03], size: [box.w, box.h * 0.14, 0.06] });
  sink.solid.add("box", hold(batten), { pos: [box.cx, box.y0 + box.h * 0.07, box.depth * 0.5 + 0.03], size: [box.w, box.h * 0.14, 0.06] });
  const diag = Math.atan2(box.h, box.w);
  sink.solid.add("box", hold(shade(batten, 0.92)), {
    pos: [box.cx, box.cy, box.depth * 0.5 + 0.026],
    size: [Math.hypot(box.w, box.h) * 0.94, box.h * 0.1, 0.05],
    rot: [0, 0, diag],
  });
  if (polar) {
    sink.solid.add("box", hold(0x1d2a35), { pos: [box.cx, box.cy + box.h * 0.02, box.depth * 0.5 + 0.05], size: [box.w * 0.42, box.h * 0.16, 0.04] });
  }
  addFooting(ctx, box);
}

/* --------------------------------------------------------------------- ice */

/**
 * A block of glacier ice.
 *
 * ## The spall was the decoy
 *
 * The washed-screen scan of hole 125 found roughly eight pale, ball-sized
 * objects on the play strip, and the two ice obstacles on that hole were
 * shedding four each: `icosa` chunks at `box.h * (0.12..0.28)` — which on a
 * two-unit glacier wall is 0.34 to 0.78 world units wide, dead centre of the
 * ball's 0.52 — painted `mixHex(ice, snow, ...)`, i.e. near white, and placed
 * about a fifth of a unit off the play line.
 *
 * Round, ball-sized, near-white, and on the line the player is scanning. That
 * is not "some ice chips", it is eight decoys, and the fix is all three axes at
 * once: they lie FLAT like calved plates instead of standing round, they move
 * out past `DEBRIS_MIN_Z`, and their value is held under the scatter ceiling.
 * The polar ball is orange now, which helps by hue, but hue is the channel a
 * washed-out screen destroys first — the shape and the value have to carry it.
 *
 * ## What is kept
 *
 * Everything that makes the block read as ICE rather than as rock: the angular
 * crystal filling the collider exactly, the denser core read through the shell,
 * the wind-packed cap. The block itself is metres across and no more mistakable
 * for a ball than the pyramid on hole 12 is.
 */
function addIce(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const { colors, sink, rng } = ctx;
  // `colors.snow` is the brightest tone anything below paints — the wind-packed
  // cap, and the far end of the calved plates' mix. See valueHold: on a polar
  // palette the whole block rides one exposure down from it, which is what
  // stops a glacier reading as the light source in a frame whose ball is cream.
  const hold = valueHold(ctx, box, colors.snow);
  // Angular crystal that fills the collider exactly. Ice is the one kind where
  // the 2D game drew a triangle while the collider stayed a box — the triangle
  // is the bug, so this is a block.
  const shard = boulderTriangles(rng, 0.16);
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(box.cx, box.cy, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(box.w, box.h, box.depth),
  );
  sink.glass.addTrianglesGraded(shard, hold(mixHex(colors.ice, colors.iceDeep, 0.72)), hold(mixHex(colors.ice, colors.snow, 0.3)), matrix);

  // A denser core read through the shell, plus a wind-packed snow cap flush
  // with the collider top.
  sink.glass.addTriangles(
    boulderTriangles(rng, 0.3),
    hold(colors.iceDeep),
    new THREE.Matrix4().compose(
      new THREE.Vector3(box.cx, box.cy - box.h * 0.1, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(box.w * 0.55, box.h * 0.55, box.depth * 0.5),
    ),
  );
  const capH = box.h * 0.16;
  sink.solid.addTriangles(
    boulderTriangles(rng, 0.26),
    hold(decoySafe(ctx, colors.snow, box.w * 0.9)),
    new THREE.Matrix4().compose(
      new THREE.Vector3(box.cx, box.y1 - capH * 0.5, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(box.w * 0.9, capH, box.depth * 0.9),
    ),
  );
  // Calved plates around the base. Wide and thin, well back in Z, and held
  // under the value ceiling — see the note above; this was the single biggest
  // source of ball decoys in the game.
  for (let i = 0; i < 4; i += 1) {
    const side = i % 2 === 0 ? 1 : -1;
    const size = box.h * (0.12 + rng() * 0.16);
    const width = size * 2.3;
    sink.glass.add("icosa", hold(decoySafe(ctx, mixHex(colors.ice, colors.snow, rng() * 0.6), width)), {
      pos: [
        box.x0 + box.w * (0.1 + rng() * 0.8),
        box.y0 + size * 0.18,
        side * Math.max(DEBRIS_MIN_Z, box.depth * 0.5 + 0.15 + rng() * 0.4),
      ],
      size: [width, size * 0.4, size * 1.7],
      // Tipped, not tumbled: a calved plate lands on its face and leans.
      rot: [rng() * 0.5, rng() * 3, (rng() - 0.5) * 0.6],
    });
  }
  addFooting(ctx, box);
}

/* -------------------------------------------------------------------- reef */

function addReef(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const { colors, sink, rng } = ctx;
  const base = obstacle.name.toLowerCase().includes("volcanic") ? shade(colors.rockDark, 0.9) : mixHex(colors.coral, colors.rock, 0.4);
  // Solid coral head filling the collider...
  sink.smooth.addTrianglesGraded(
    boulderTriangles(rng, 0.2),
    shade(base, 0.6),
    shade(base, 1.1),
    new THREE.Matrix4().compose(
      new THREE.Vector3(box.cx, box.cy, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(box.w, box.h, box.depth * 0.85),
    ),
  );
  // ...with the branching, bumpy character living in Z where it is free.
  const lobes = 5;
  for (let i = 0; i < lobes; i += 1) {
    const side = i % 2 === 0 ? 1 : -1;
    const r = box.h * (0.24 + rng() * 0.22);
    // Keep every lobe's full extent inside the collider in x. A lobe that
    // overhangs is a piece of coral the ball passes straight through, and a
    // collider audit caught exactly that on ten reefs.
    const halfLobe = r * 0.8;
    const span = Math.max(0, box.w - halfLobe * 2);
    sink.smooth.add("blob", i % 3 === 0 ? colors.coralAlt : shade(colors.coral, 0.92 + rng() * 0.3), {
      pos: [
        box.x0 + halfLobe + rng() * span,
        box.y0 + box.h * (0.2 + rng() * 0.55),
        side * (box.depth * 0.4 + r * 0.5),
      ],
      size: [r * 1.6, r * 1.5, r * 1.6],
    });
  }
  for (let i = 0; i < 4; i += 1) {
    const side = i % 2 === 0 ? 1 : -1;
    const h = Math.min(box.h * (0.4 + rng() * 0.5), box.h * 0.82);
    const stalk = box.h * 0.14;
    // Branches lean through Z only; leaning them in X would push past the
    // collider edge exactly like the lobes did.
    sink.smooth.add("cyl6", shade(colors.coralAlt, 1.05), {
      pos: [
        THREE.MathUtils.clamp(box.x0 + box.w * (0.2 + rng() * 0.6), box.x0 + stalk, box.x1 - stalk),
        box.y0 + h * 0.5,
        side * (box.depth * 0.45 + 0.14),
      ],
      size: [stalk, h, stalk],
      rot: [side * 0.32, 0, 0],
    });
  }
  addFooting(ctx, box);
  addSkirtPebbles(ctx, box, colors.sand, 4);
}

/* ------------------------------------------------------------------- mound */

/**
 * A mound has NO collider — the ball rolls straight along the terrain through
 * it, and it only changes the lie (bunker friction). So the solid part is built
 * strictly *behind* the play plane, tangent to z = 0, and the part that crosses
 * the fairway is a flat apron of sand lying on the ground. The player sees a
 * dune with soft footing in front of it, which is exactly what the physics does.
 */
function addMound(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const { colors, sink, rng } = ctx;
  const name = obstacle.name.toLowerCase();
  const termite = name.includes("termite") || name.includes("anthill");
  const rocky = /rock|stone|cairn|ridge|inca|mayan|terrace/.test(name);
  const base = rocky ? ctx.colors.rock : name.includes("salt") ? 0xeef2f2 : colors.sand;
  const hold = valueHold(ctx, box, shade(base, 1.22));
  const crest = box.h * 0.86;
  const depth = Math.max(2.2, box.w * 0.5);
  // The dune's near edge must clear the BALL, not just the play line: the ball
  // is 0.26 units in radius, so anything nearer than about -0.4 in z can be
  // seen to intersect it as it rolls past. Verified by the collider audit.
  const cz = -(depth * 0.5 + 0.55);

  if (termite) {
    for (let i = 0; i < 3; i += 1) {
      const s = 1 - i * 0.24;
      sink.solid.add("cone8", hold(shade(base, 0.9 + i * 0.12)), {
        pos: [box.cx + (i - 1) * box.w * 0.26, box.y0 + crest * s * 0.5, cz + (rng() - 0.5) * 0.6],
        size: [box.w * 0.46 * s, crest * s * 1.15, depth * 0.5 * s],
      });
    }
  } else {
    sink.smooth.add("dome", hold(base), { pos: [box.cx, box.y0, cz], size: [box.w * 1.15, crest * 2, depth] });
    sink.smooth.add("dome", hold(shade(base, 1.13)), {
      pos: [box.cx - box.w * 0.18, box.y0, cz - depth * 0.18],
      size: [box.w * 0.7, crest * 1.5, depth * 0.7],
    });
    if (rocky) {
      for (let i = 0; i < 4; i += 1) {
        const s = box.h * (0.16 + rng() * 0.2);
        sink.solid.add("icosa", hold(decoySafe(ctx, shade(base, 0.82 + rng() * 0.4), s * 1.6)), {
          pos: [box.cx + (rng() - 0.5) * box.w * 0.8, box.y0 + crest * rng() * 0.7, cz + (rng() - 0.5) * depth * 0.5],
          size: [s * 1.6, s * 1.3, s * 1.5],
          rot: [rng() * 3, rng() * 3, rng() * 3],
        });
      }
    }
  }

  // The soft-lie apron: a terrain-hugging patch the ball actually rolls across.
  // Kept close in value to the ground it sits on — a bright yellow strip across
  // the fairway reads as a decal, not as loose footing.
  addGroundPatch(ctx, box.x0 - 0.1, box.x1 + 0.1, mixHex(shade(base, 0.94), colors.sand, 0.3), 2.6, 0.016);
}

/**
 * A thin terrain-following patch — bunker sand, rough grass, an ice glaze.
 * Follows the heightfield rather than being a flat disc, so it never floats off
 * a crest or sinks into a dip.
 */
export function addGroundPatch(
  ctx: ObstacleContext,
  x0: number,
  x1: number,
  color: number,
  halfDepth: number,
  lift: number,
  target: "solid" | "smooth" | "glass" = "smooth",
): void {
  // This patch lies ON the fairway and the ball rolls straight across it — it
  // is a play surface in every sense that matters to the contrast budget, and
  // a pale sand apron laid over a budgeted fairway would undo the budget for
  // the width of the dune. Held to the same per-fragment ceiling terrain.ts
  // enforces, from the same derivation.
  const surface = deriveSurfacePalette(ctx.level.palette);
  const tone = capLuminance(color, surface.playClamp);
  const steps = Math.max(4, Math.round((x1 - x0) / 0.12));
  const v: number[] = [];
  for (let i = 0; i < steps; i += 1) {
    const xa = x0 + ((x1 - x0) * i) / steps;
    const xb = x0 + ((x1 - x0) * (i + 1)) / steps;
    // Taper the ends and the sides so the patch reads as a soft edge, not a decal.
    const fa = Math.sin((i / steps) * Math.PI);
    const fb = Math.sin(((i + 1) / steps) * Math.PI);
    const za = halfDepth * (0.55 + 0.45 * fa);
    const zb = halfDepth * (0.55 + 0.45 * fb);
    const ya = ctx.surfaceAt(xa) + lift;
    const yb = ctx.surfaceAt(xb) + lift;
    // Wound for an upward normal — see ridgeTriangles for the derivation.
    v.push(xa, ya, -za, xa, ya, za, xb, yb, zb);
    v.push(xa, ya, -za, xb, yb, zb, xb, yb, -zb);
  }
  ctx.sink[target].addTriangles(v, tone);
}

/* ----------------------------------------------------------------- pyramid */

function addPyramid(ctx: ObstacleContext, obstacle: CourseObstacle, box: ObstacleBox): void {
  const { colors, sink } = ctx;
  const mayan = obstacle.name.toLowerCase().includes("mayan");
  const stone = mayan ? mixHex(colors.masonryDark, colors.rock, 0.4) : mixHex(0xd7a64f, colors.sand, 0.35);
  const halfZ = box.depth * 0.5;
  const halfAt = (y: number) => (box.w * 0.5 * (box.y1 - y)) / box.h;
  const zAt = (y: number) => (halfZ * (box.y1 - y)) / box.h;

  if (mayan) {
    // Inscribed steps: each step's TOP outer corner sits exactly on the authored
    // triangle, so a ball climbing the face always meets stone on the collider.
    const steps = 6;
    for (let i = 0; i < steps; i += 1) {
      const ya = box.y0 + (box.h * i) / steps;
      const yb = box.y0 + (box.h * (i + 1)) / steps;
      if (i === steps - 1) {
        addFrustum(sink, "solid", box.cx, 0, ya, yb, halfAt(ya), 0.0001, zAt(ya), 0.0001, {
          front: shade(stone, 1.12),
          back: shade(stone, 0.8),
          side: shade(stone, 0.95),
          top: shade(stone, 1.2),
        });
        continue;
      }
      const hx = halfAt(yb);
      const hz = zAt(yb);
      addFrustum(sink, "solid", box.cx, 0, ya, yb, hx, hx, hz, hz, {
        front: shade(stone, 1.08 - i * 0.02),
        back: shade(stone, 0.78),
        side: shade(stone, 0.9),
        top: shade(stone, 1.24),
      });
      // Staircase, in Z: it never widens the silhouette.
      const stairW = box.w * 0.16;
      sink.solid.add("box", shade(stone, 1.16), {
        pos: [box.cx, (ya + yb) * 0.5, hz + 0.04],
        size: [stairW, (yb - ya) * 1.02, 0.08],
      });
    }
    return;
  }

  // Smooth limestone pyramid in courses. Bands share the exact triangle profile;
  // only their tone changes, which is what gives the mass its weathered read.
  const bands = 9;
  for (let i = 0; i < bands; i += 1) {
    const ya = box.y0 + (box.h * i) / bands;
    const yb = box.y0 + (box.h * (i + 1)) / bands;
    const t = i / (bands - 1);
    const tone = shade(stone, 0.88 + t * 0.3);
    addFrustum(
      sink,
      "solid",
      box.cx,
      0,
      ya,
      yb,
      halfAt(ya),
      halfAt(yb),
      zAt(ya),
      zAt(yb),
      {
        front: shade(tone, 1.1),
        back: shade(tone, 0.74),
        // One face keeps its polished casing stone — the pale streak that makes
        // a pyramid look built rather than piled.
        side: i > bands - 4 ? shade(tone, 1.26) : shade(tone, 0.9),
        top: undefined,
      },
    );
  }
  addFooting(ctx, box);
}

/* ------------------------------------------------------------------ export */

export function buildObstacle(ctx: ObstacleContext, obstacle: CourseObstacle): void {
  switch (obstacle.kind) {
    case "pyramid":
      addPyramid(ctx, obstacle, obstacleBox(ctx.level, obstacle, 0.62));
      break;
    case "wall":
      addWall(ctx, obstacle, obstacleBox(ctx.level, obstacle, 0.55));
      break;
    case "wood":
      addWood(ctx, obstacle, obstacleBox(ctx.level, obstacle, 0.5));
      break;
    case "crate":
      addCrate(ctx, obstacle, obstacleBox(ctx.level, obstacle, 0.95));
      break;
    case "ice":
      addIce(ctx, obstacle, obstacleBox(ctx.level, obstacle, 0.9));
      break;
    case "reef":
      addReef(ctx, obstacle, obstacleBox(ctx.level, obstacle, 1.0));
      break;
    case "mound":
      addMound(ctx, obstacle, obstacleBox(ctx.level, obstacle, 1.0));
      break;
    case "stone":
    default:
      addStone(ctx, obstacle, obstacleBox(ctx.level, obstacle, 0.9));
      break;
  }
}
