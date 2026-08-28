/**
 * physics.ts — the ball integrator, ported line-for-line from the shipping 2D game.
 *
 * ============================ READ THIS FIRST ==============================
 * This file is a PORT, not a rewrite. Every constant, every comparison and every
 * order-of-operations detail below is copied from `src/main.ts` (`stepBall`,
 * `handleObstacleCollisions`, `handlePyramidCollision`, `settleBallIfReady`,
 * `checkHole`). 140 holes were authored against it, `scripts/audit-levels.mjs`
 * gates the build on a re-implementation of it, and `scripts/ace-sim.mjs` tunes
 * the whole game's feel through it. If you change a number here you have changed
 * the difficulty of 140 hand-checked holes for six-year-olds.
 *
 * Two consequences you must respect:
 *
 * 1. **Everything is in PIXEL space** (+x right, +y DOWN). Rendering converts via
 *    world/coords.ts. Nothing in this file knows what Three.js is — which is also
 *    why `scripts/verify-physics-port.mjs` can bundle it for Node and diff it
 *    against the original integrator shot for shot.
 *
 * 2. **The substep size is part of the tuning.** The original ran three substeps
 *    per rendered frame of `min(delta/1000, 0.033)` seconds, i.e. 1/180 s per
 *    substep at 60 fps — and 1/180 is exactly what `ace-sim.mjs` hardcodes as the
 *    canonical step. Semi-implicit Euler is NOT step-size invariant (gravity
 *    accumulates ~g·h²/2 of error per step) and neither are the friction/sleep
 *    tests, which compare against `frictionAccel * dt`. So the new fixed 120 Hz
 *    loop must NOT simply run its own dt through the integrator. `advance()`
 *    accumulates loop time and replays exact 1/60 s "original frames", each one
 *    three 1/180 s substeps followed by settle + cup check, precisely as the
 *    Phaser `update()` did. 1/120 is exactly half of 1/60 in binary floating
 *    point, so two loop ticks sum to one frame with zero drift, forever.
 * ==========================================================================
 */
import type { CourseLevel, CourseObstacle, Hazard } from "../../levels";

/* ------------------------------------------------------------------ *
 * Constants — main.ts:19-30. Non-negotiable.
 * ------------------------------------------------------------------ */
export const VIEW_HEIGHT = 540;
export const BALL_RADIUS = 13;
export const GRAVITY = 980;
export const MAX_AIM_PULL = 170;
export const MIN_SHOT_PULL = 12;
export const SHOT_IMPULSE = 5.9;
export const AIR_DRAG = 0.9935;
export const CUP_RADIUS = 24;
export const CUP_CAPTURE_SPEED = 520;

/** Radius in pixels within which a pointerdown starts an aim instead of a pan (main.ts:798). */
export const AIM_GRAB_RADIUS = 76;

/** One original rendered frame at 60 fps. */
export const FRAME_DT = 1 / 60;
export const SUBSTEPS_PER_FRAME = 3;
/** The canonical substep — identical to ace-sim.mjs's `(1 / 60) / 3`. */
export const SUBSTEP_DT = FRAME_DT / SUBSTEPS_PER_FRAME;
/** Milliseconds of the timers (`resetGuard`, `bonkCooldown`) burned per frame. */
const FRAME_MS = 1000 / 60;
/** Never simulate more than this many frames in one `advance()` — no spiral of death. */
const MAX_FRAMES_PER_ADVANCE = 5;

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export type SurfaceLie = "fairway" | "sand" | "rough" | "ice";

/** Everything the presentation layer wants to know about a single simulated frame. */
export interface PhysicsEvents {
  /** A shot was released. `power` is 0..1. */
  onShot?: (power: number, impulse: number) => void;
  /** Ball entered the rough (transition only, never per-frame — main.ts:965-968). */
  onRough?: () => void;
  /**
   * Water / out-of-bounds penalty drop. Fires after strokes has been
   * incremented; `x`/`y` are where the ball was LOST, not where it is dropped,
   * because that is where the splash belongs.
   */
  onPenalty?: (
    reason: "water" | "right-edge" | "past-green" | "fell-out",
    x: number,
    y: number,
  ) => void;
  /** Terrain contact with real downward speed — the bounce/thud. `speed` is px/s along the normal. */
  onLand?: (x: number, y: number, speed: number, lie: SurfaceLie) => void;
  /** Obstacle impact hard enough to count as a "bonk" (main.ts:1148-1179). */
  onBonk?: (obstacle: CourseObstacle, repeatCount: number) => void;
  /** Ball sank. `terrainY` is the cup's surface height. */
  onHole?: (terrainY: number) => void;
}

/* ------------------------------------------------------------------ *
 * Heightfield sampling — byte-identical to main.ts:80-105.
 * (world/coords.ts has the same lerp; this copy exists only so the module
 *  stays free of the Three.js import and can be bundled for Node.)
 * ------------------------------------------------------------------ */
export function sampleTerrain(points: { x: number; y: number }[], x: number): number {
  if (x <= points[0].x) {
    return points[0].y;
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (x >= a.x && x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return a.y + (b.y - a.y) * t;
    }
  }
  return points[points.length - 1].y;
}

export function sampleSlope(points: { x: number; y: number }[], x: number): number {
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    if (x >= a.x && x <= b.x) {
      return (b.y - a.y) / (b.x - a.x);
    }
  }
  return 0;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Phaser.Geom.Triangle.Contains, reproduced exactly (barycentric, `u+v < 1`,
 * degenerate triangles return false). The pyramid collider's inside-escape push
 * depends on this boundary behaviour.
 */
function triangleContains(
  x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  px: number, py: number,
): boolean {
  const v0x = x3 - x1;
  const v0y = y3 - y1;
  const v1x = x2 - x1;
  const v1y = y2 - y1;
  const v2x = px - x1;
  const v2y = py - y1;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const b = dot00 * dot11 - dot01 * dot01;
  const inv = b === 0 ? 0 : 1 / b;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v < 1;
}

/**
 * main.ts:1142-1146. NOTE the `Math.max(1, ab.lengthSq())` — it is a quirk (it
 * makes segments shorter than 1 px behave oddly) but it is the shipped
 * behaviour and the pyramid holes were tuned with it.
 */
function closestPointOnSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const abx = bx - ax;
  const aby = by - ay;
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / Math.max(1, abx * abx + aby * aby), 0, 1);
  return { x: ax + abx * t, y: ay + aby * t };
}

/** A single trajectory sample for the aim preview. */
export interface PredictedPoint {
  x: number;
  y: number;
  /** Seconds since launch — lets the renderer fade dots by time as well as index. */
  t: number;
}

export interface PredictedPath {
  points: PredictedPoint[];
  /** Where the flight ends: terrain contact, an obstacle, water, or out of bounds. */
  impact: { x: number; y: number; kind: "ground" | "obstacle" | "water" | "out" } | null;
}

export interface PhysicsWorld {
  readonly level: CourseLevel;
  readonly ball: BallState;
  /** State at the start of the most recent substep — the swept cup test needs it. */
  readonly previousBall: BallState;
  /** Where a penalty drop replays from: the lie the last shot was played from. */
  readonly lastLie: BallState;
  readonly strokes: number;
  readonly holeComplete: boolean;
  /** True while the player is dragging — physics is frozen (main.ts:688). */
  aiming: boolean;

  /** Interpolation source: ball position at the start of the current physics frame. */
  readonly renderPrev: { x: number; y: number };
  /** Interpolation target: ball position at the end of the last completed physics frame. */
  readonly renderNext: { x: number; y: number };
  /** 0..1 blend between renderPrev and renderNext for this render frame. */
  readonly renderAlpha: number;

  /** Feed the fixed-rate loop delta. Internally replays whole 1/60 s original frames. */
  advance: (dt: number) => void;
  /**
   * Release a shot. `pullX`/`pullY` are the slingshot vector measured FROM the
   * pointer TO the ball, in pixels. Returns true if a stroke was actually played.
   */
  shoot: (pullX: number, pullY: number) => boolean;
  /** Reset to the tee with strokes zeroed. */
  restart: () => void;
  /** main.ts:1259-1264 — the "can I start aiming?" test. */
  isBallStill: () => boolean;
  /** main.ts:1266-1281, exposed because pointerdown force-settles a nearly-stopped ball. */
  settleBallIfReady: (force?: boolean) => boolean;
  /** Terrain height at a pixel x. */
  terrainAt: (x: number) => number;
  /** The lie the ball is currently sitting on, for trail/impact colouring. */
  lieAt: (x: number, y: number) => SurfaceLie;
  /** Run the REAL integrator forward from the current lie to produce the aim preview. */
  predict: (vx: number, vy: number) => PredictedPath;
}

/**
 * Internal simulation core. One instance drives the live game; a second, silent
 * instance drives the aim preview, which is what guarantees the dots cannot lie:
 * they are produced by this exact code path, obstacles and all.
 */
function createSim(level: CourseLevel, events: PhysicsEvents, silent: boolean) {
  const ball: BallState = { x: 0, y: 0, vx: 0, vy: 0 };
  const previousBall: BallState = { x: 0, y: 0, vx: 0, vy: 0 };
  const lastLie: BallState = { x: 0, y: 0, vx: 0, vy: 0 };

  let strokes = 0;
  let holeComplete = false;
  let resetGuard = 0;
  let bonkCooldown = 0;
  let lastHazardKind: Hazard["kind"] | undefined;
  let bonkObstacle: CourseObstacle | undefined;
  let bonkCount = 0;
  /** Set by the silent (preview) instance when the shot would end this substep. */
  let terminated: PredictedPath["impact"] = null;

  const hazardAtX = (x: number): Hazard | undefined =>
    level.hazards.find((hazard) => x >= hazard.x && x <= hazard.x + hazard.width);

  const terrainAt = (x: number) => sampleTerrain(level.terrain, x);

  /** main.ts:1740 — the fall-out-of-world floor. VIEW_HEIGHT is the design height. */
  const visibleWorldHeight = () => VIEW_HEIGHT;

  const currentHazard = (): Hazard | undefined => {
    const terrainY = terrainAt(ball.x);
    if (ball.y + BALL_RADIUS < terrainY - 10) return undefined;
    return hazardAtX(ball.x);
  };

  const currentPlayableObstacle = (): CourseObstacle | undefined => {
    const terrainY = terrainAt(ball.x);
    if (Math.abs(ball.y + BALL_RADIUS - terrainY) > 38) return undefined;
    return level.obstacles.find(
      (obstacle) =>
        obstacle.kind === "mound" &&
        ball.x >= obstacle.x - BALL_RADIUS &&
        ball.x <= obstacle.x + obstacle.width + BALL_RADIUS,
    );
  };

  const obstacleRect = (obstacle: CourseObstacle) => {
    const groundY = terrainAt(obstacle.x + obstacle.width * 0.5);
    return {
      left: obstacle.x,
      right: obstacle.x + obstacle.width,
      top: groundY - obstacle.height,
      bottom: groundY + 4,
      groundY,
    };
  };

  function resetBall(withPenalty: boolean, reason: "water" | "right-edge" | "past-green" | "fell-out") {
    if (silent) {
      terminated = { x: ball.x, y: ball.y, kind: reason === "water" ? "water" : "out" };
      return;
    }
    // Where the ball was lost, captured before it is teleported to the drop.
    const lostX = ball.x;
    const lostY = ball.y;
    const groundY = terrainAt(level.teeX);
    ball.x = withPenalty ? lastLie.x : level.teeX;
    ball.y = withPenalty ? lastLie.y : groundY - BALL_RADIUS - 2;
    ball.vx = 0;
    ball.vy = 0;
    previousBall.x = ball.x;
    previousBall.y = ball.y;
    previousBall.vx = 0;
    previousBall.vy = 0;
    lastLie.x = ball.x;
    lastLie.y = ball.y;
    lastLie.vx = 0;
    lastLie.vy = 0;
    if (withPenalty) {
      strokes += 1;
      events.onPenalty?.(reason, lostX, lostY);
    }
  }

  function registerBonk(obstacle: CourseObstacle) {
    if (silent || bonkCooldown > 0) return;
    bonkCooldown = 550;
    if (bonkObstacle === obstacle) {
      bonkCount += 1;
    } else {
      bonkObstacle = obstacle;
      bonkCount = 1;
    }
    events.onBonk?.(obstacle, bonkCount);
  }

  function handlePyramidCollision(obstacle: CourseObstacle) {
    const rect = obstacleRect(obstacle);
    const ax = rect.left;
    const ay = rect.bottom;
    const bx = rect.left + obstacle.width * 0.5;
    const by = rect.top;
    const cx = rect.right;
    const cy = rect.bottom;
    const isInside = triangleContains(ax, ay, bx, by, cx, cy, ball.x, ball.y);

    let closest = closestPointOnSegment(ball.x, ball.y, ax, ay, bx, by);
    let closestDistance = Math.hypot(ball.x - closest.x, ball.y - closest.y);
    const edges: [number, number, number, number][] = [
      [bx, by, cx, cy],
      [cx, cy, ax, ay],
    ];
    for (const [ex1, ey1, ex2, ey2] of edges) {
      const candidate = closestPointOnSegment(ball.x, ball.y, ex1, ey1, ex2, ey2);
      const distance = Math.hypot(ball.x - candidate.x, ball.y - candidate.y);
      if (distance < closestDistance) {
        closest = candidate;
        closestDistance = distance;
      }
    }

    if (!isInside && closestDistance >= BALL_RADIUS) return;

    const outwardX = isInside ? closest.x - ball.x : ball.x - closest.x;
    const outwardY = isInside ? closest.y - ball.y : ball.y - closest.y;
    const normalLength = Math.max(0.001, Math.hypot(outwardX, outwardY));
    const nx = outwardX / normalLength;
    const ny = outwardY / normalLength;
    const pushDistance = (isInside ? BALL_RADIUS + closestDistance : BALL_RADIUS - closestDistance) + 0.5;
    ball.x += nx * pushDistance;
    ball.y += ny * pushDistance;

    const velocityAlongNormal = ball.vx * nx + ball.vy * ny;
    if (silent && velocityAlongNormal < 0) {
      terminated = { x: ball.x, y: ball.y, kind: "obstacle" };
    }
    if (velocityAlongNormal < -60) registerBonk(obstacle);
    if (velocityAlongNormal < 0) {
      ball.vx -= 1.34 * velocityAlongNormal * nx;
      ball.vy -= 1.34 * velocityAlongNormal * ny;
    }
    ball.vx *= ny < -0.55 ? 0.86 : 0.74;
    ball.vy *= 0.88;
  }

  function handleObstacleCollisions() {
    for (const obstacle of level.obstacles) {
      // Mounds are a LIE MODIFIER, never a collider (main.ts:1028-1030).
      if (obstacle.kind === "mound") continue;
      if (obstacle.kind === "pyramid") {
        handlePyramidCollision(obstacle);
        continue;
      }

      const rect = obstacleRect(obstacle);
      const closestX = clamp(ball.x, rect.left, rect.right);
      const closestY = clamp(ball.y, rect.top, rect.bottom);
      let dx = ball.x - closestX;
      let dy = ball.y - closestY;
      let distance = Math.sqrt(dx * dx + dy * dy);
      if (distance >= BALL_RADIUS) continue;

      // Ball centre is inside the box: pick the shallowest face to escape through.
      if (distance < 0.001) {
        const overlapLeft = Math.abs(ball.x - rect.left);
        const overlapRight = Math.abs(rect.right - ball.x);
        const overlapTop = Math.abs(ball.y - rect.top);
        const smallest = Math.min(overlapLeft, overlapRight, overlapTop);
        if (smallest === overlapTop) {
          dx = 0;
          dy = -1;
        } else {
          dx = overlapLeft < overlapRight ? -1 : 1;
          dy = 0;
        }
        distance = 1;
      }

      const nx = dx / distance;
      const ny = dy / distance;
      ball.x += nx * (BALL_RADIUS - distance + 0.5);
      ball.y += ny * (BALL_RADIUS - distance + 0.5);

      const velocityAlongNormal = ball.vx * nx + ball.vy * ny;
      if (silent && velocityAlongNormal < 0) {
        terminated = { x: ball.x, y: ball.y, kind: "obstacle" };
      }
      if (velocityAlongNormal < -60) registerBonk(obstacle);
      if (velocityAlongNormal < 0) {
        const bounce = obstacle.kind === "wood" ? 0.32 : obstacle.kind === "ice" ? 0.46 : 0.38;
        ball.vx -= (1 + bounce) * velocityAlongNormal * nx;
        ball.vy -= (1 + bounce) * velocityAlongNormal * ny;
      }

      const slowdown = obstacle.kind === "wood" ? 0.78 : obstacle.kind === "reef" ? 0.7 : 0.9;
      if (ny < -0.55) {
        ball.vx *= slowdown;
        if (Math.abs(ball.vy) < 45) ball.vy = 0;
      } else {
        ball.vx *= obstacle.kind === "ice" ? 0.96 : 0.72;
        ball.vy *= 0.86;
      }
    }
  }

  /** main.ts:935-1024, in order. Do not reorder anything in here. */
  function stepBall(dt: number) {
    previousBall.x = ball.x;
    previousBall.y = ball.y;
    previousBall.vx = ball.vx;
    previousBall.vy = ball.vy;

    const airDrag = Math.pow(AIR_DRAG, dt * 60);
    ball.vx *= airDrag;
    ball.vy *= airDrag;
    ball.vy += GRAVITY * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    if (ball.x < 18) {
      ball.x = 18;
      ball.vx = Math.abs(ball.vx) * 0.35;
    }

    if (ball.x > level.width - BALL_RADIUS - 2 && resetGuard <= 0) {
      resetGuard = 800;
      resetBall(true, "right-edge");
      return;
    }

    const terrainY = terrainAt(ball.x);
    const slope = sampleSlope(level.terrain, ball.x);
    const hazard = currentHazard();
    const playableObstacle = currentPlayableObstacle();
    const isBunkerLie = hazard?.kind === "sand" || playableObstacle?.kind === "mound";
    const ballBottom = ball.y + BALL_RADIUS;

    if (hazard?.kind === "rough" && lastHazardKind !== "rough" && !silent) {
      events.onRough?.();
    }
    lastHazardKind = hazard?.kind;

    if (hazard?.kind === "water" && ballBottom >= terrainY - 7 && resetGuard <= 0) {
      resetGuard = 800;
      resetBall(true, "water");
      return;
    }

    if (ball.x > level.holeX + 150 && ballBottom >= terrainY - 4 && resetGuard <= 0) {
      resetGuard = 800;
      resetBall(true, "past-green");
      return;
    }

    if (ball.y > visibleWorldHeight() + 180 && resetGuard <= 0) {
      resetGuard = 800;
      resetBall(true, "fell-out");
      return;
    }

    if (ballBottom >= terrainY) {
      ball.y = terrainY - BALL_RADIUS;
      // Phaser's Vector2.normalize(): divide by hypot, leave a zero vector alone.
      const normalLength = Math.hypot(-slope, -1);
      const normalX = -slope / normalLength;
      const normalY = -1 / normalLength;
      const tangentLength = Math.hypot(1, slope);
      const tangentX = 1 / tangentLength;
      const tangentY = slope / tangentLength;
      const normalSpeed = ball.vx * normalX + ball.vy * normalY;
      const tangentSpeed = ball.vx * tangentX + ball.vy * tangentY;
      const bounce = isBunkerLie ? 0.05 : hazard?.kind === "rough" ? 0.1 : hazard?.kind === "ice" ? 0.16 : 0.26;
      const slopeAccel = GRAVITY * tangentY;
      const frictionAccel = isBunkerLie ? 510 : hazard?.kind === "rough" ? 290 : hazard?.kind === "ice" ? 25 : 150;
      let nextNormalSpeed = 0;
      let nextTangentSpeed = tangentSpeed + slopeAccel * dt;

      if (normalSpeed < -34) {
        nextNormalSpeed = -normalSpeed * bounce;
      }

      if (Math.abs(nextTangentSpeed) <= frictionAccel * dt && Math.abs(slopeAccel) < frictionAccel * 0.72) {
        nextTangentSpeed = 0;
      } else if (nextTangentSpeed !== 0) {
        nextTangentSpeed -= Math.sign(nextTangentSpeed) * frictionAccel * dt;
      }

      ball.vx = tangentX * nextTangentSpeed + normalX * nextNormalSpeed;
      ball.vy = tangentY * nextTangentSpeed + normalY * nextNormalSpeed;

      // THE SLEEP RULE. carveGreen() and the audit's 6.3-degree cup-slope
      // invariant are both derived from these three thresholds.
      if (Math.abs(nextTangentSpeed) < 6 && Math.abs(nextNormalSpeed) < 4 && Math.abs(slopeAccel) < frictionAccel * 0.72) {
        ball.vx = 0;
        ball.vy = 0;
        ball.y = terrainY - BALL_RADIUS;
      }

      // Preview: stop at the first REAL landing (a bounce), not at the first
      // grazing contact — otherwise a putt previews as a single dot, which is
      // exactly the weakness the 2D version had.
      if (silent && normalSpeed < -34) {
        terminated = { x: ball.x, y: ball.y, kind: hazard?.kind === "water" ? "water" : "ground" };
      } else if (!silent && normalSpeed < -34) {
        const lie: SurfaceLie = isBunkerLie
          ? "sand"
          : hazard?.kind === "rough"
            ? "rough"
            : hazard?.kind === "ice"
              ? "ice"
              : "fairway";
        events.onLand?.(ball.x, ball.y, -normalSpeed, lie);
      }
    }

    handleObstacleCollisions();
  }

  /** main.ts:1266-1281. Called once per frame, after the three substeps. */
  function settleBallIfReady(force = false): boolean {
    const terrainY = terrainAt(ball.x);
    const ballBottom = ball.y + BALL_RADIUS;
    const surfaceGap = terrainY - ballBottom;
    const speed = Math.hypot(ball.vx, ball.vy);
    const hazard = hazardAtX(ball.x);
    const playableObstacle = currentPlayableObstacle();
    const isSoftLie = hazard?.kind === "sand" || hazard?.kind === "rough" || playableObstacle?.kind === "mound";
    const snapDistance = isSoftLie ? 36 : 18;
    const speedLimit = force ? 95 : isSoftLie ? 62 : 34;

    if (surfaceGap >= -6 && surfaceGap <= snapDistance && speed <= speedLimit) {
      ball.y = terrainY - BALL_RADIUS;
      ball.vx = 0;
      ball.vy = 0;
      return true;
    }
    return false;
  }

  /** main.ts:1181-1198 — two independent capture tests, both speed-gated. */
  function checkHole() {
    const terrainY = terrainAt(level.holeX);
    const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
    const ballBottomY = ball.y + BALL_RADIUS;
    const bottomDistance = Math.hypot(ball.x - level.holeX, ballBottomY - terrainY);
    const minCupX = Math.min(previousBall.x, ball.x);
    const maxCupX = Math.max(previousBall.x, ball.x);
    // Swept test: a fast roll must not tunnel straight past the cup.
    const crossedCup =
      minCupX <= level.holeX + CUP_RADIUS &&
      maxCupX >= level.holeX - CUP_RADIUS &&
      minCupX <= level.holeX &&
      maxCupX >= level.holeX;
    const closeToCupSurface =
      Math.abs(ballBottomY - terrainY) < 22 || Math.abs(previousBall.y + BALL_RADIUS - terrainY) < 22;

    if ((bottomDistance < CUP_RADIUS || (crossedCup && closeToCupSurface)) && speed < CUP_CAPTURE_SPEED) {
      holeComplete = true;
      ball.x = level.holeX;
      ball.y = terrainY - BALL_RADIUS + 9;
      ball.vx = 0;
      ball.vy = 0;
      events.onHole?.(terrainY);
    }
  }

  /** Exactly one iteration of the original Phaser `update()` physics block. */
  function runFrame() {
    for (let step = 0; step < SUBSTEPS_PER_FRAME; step += 1) {
      stepBall(SUBSTEP_DT);
      if (holeComplete) return;
    }
    settleBallIfReady();
    checkHole();
  }

  function placeAtTee() {
    const groundY = terrainAt(level.teeX);
    ball.x = level.teeX;
    ball.y = groundY - BALL_RADIUS - 2;
    ball.vx = 0;
    ball.vy = 0;
    previousBall.x = ball.x;
    previousBall.y = ball.y;
    previousBall.vx = 0;
    previousBall.vy = 0;
    lastLie.x = ball.x;
    lastLie.y = ball.y;
    lastLie.vx = 0;
    lastLie.vy = 0;
  }

  return {
    ball,
    previousBall,
    lastLie,
    terrainAt,
    hazardAtX,
    currentPlayableObstacle,
    runFrame,
    stepBall,
    settleBallIfReady,
    placeAtTee,
    get strokes() {
      return strokes;
    },
    set strokes(value: number) {
      strokes = value;
    },
    get holeComplete() {
      return holeComplete;
    },
    set holeComplete(value: boolean) {
      holeComplete = value;
    },
    get terminated() {
      return terminated;
    },
    set terminated(value: PredictedPath["impact"]) {
      terminated = value;
    },
    decayTimers() {
      resetGuard = Math.max(0, resetGuard - FRAME_MS);
      bonkCooldown = Math.max(0, bonkCooldown - FRAME_MS);
    },
    resetTransientState() {
      resetGuard = 0;
      bonkCooldown = 0;
      lastHazardKind = undefined;
      bonkObstacle = undefined;
      bonkCount = 0;
      terminated = null;
    },
  };
}

type Sim = ReturnType<typeof createSim>;

/** How often the preview records a dot, in substeps. 13 matched the 2D original's spacing. */
const PREVIEW_SAMPLE_EVERY = 13;
const PREVIEW_MAX_SUBSTEPS = 900;
const PREVIEW_MAX_POINTS = 26;

export function createPhysics(level: CourseLevel, events: PhysicsEvents = {}): PhysicsWorld {
  const sim: Sim = createSim(level, events, false);
  // A second, silent instance of the SAME code drives the aim preview. This is
  // the whole reason the preview cannot lie: it is not an approximation of the
  // integrator, it IS the integrator.
  const preview: Sim = createSim(level, {}, true);

  sim.placeAtTee();

  let accumulator = 0;
  let aiming = false;
  const renderPrev = { x: sim.ball.x, y: sim.ball.y };
  const renderNext = { x: sim.ball.x, y: sim.ball.y };
  let renderAlpha = 0;

  const lieAt = (x: number, y: number): SurfaceLie => {
    const terrainY = sim.terrainAt(x);
    if (y + BALL_RADIUS < terrainY - 10) return "fairway";
    const hazard = sim.hazardAtX(x);
    const mound = sim.currentPlayableObstacle();
    if (hazard?.kind === "sand" || mound?.kind === "mound") return "sand";
    if (hazard?.kind === "rough") return "rough";
    if (hazard?.kind === "ice") return "ice";
    return "fairway";
  };

  return {
    level,
    ball: sim.ball,
    previousBall: sim.previousBall,
    lastLie: sim.lastLie,
    get strokes() {
      return sim.strokes;
    },
    get holeComplete() {
      return sim.holeComplete;
    },
    get aiming() {
      return aiming;
    },
    set aiming(value: boolean) {
      aiming = value;
    },
    renderPrev,
    renderNext,
    get renderAlpha() {
      return renderAlpha;
    },

    advance(dt: number) {
      // Physics is frozen during a drag — the original simply skipped the block,
      // so no time is banked either.
      if (sim.holeComplete || aiming) {
        renderPrev.x = sim.ball.x;
        renderPrev.y = sim.ball.y;
        renderNext.x = sim.ball.x;
        renderNext.y = sim.ball.y;
        renderAlpha = 0;
        accumulator = 0;
        return;
      }

      accumulator += dt;
      let frames = 0;
      // The +1e-9 absorbs nothing in practice (1/120 halves exactly into 1/60)
      // but keeps an odd harness step from stalling a frame behind forever.
      while (accumulator + 1e-9 >= FRAME_DT && frames < MAX_FRAMES_PER_ADVANCE) {
        renderPrev.x = sim.ball.x;
        renderPrev.y = sim.ball.y;
        sim.decayTimers();
        sim.runFrame();
        renderNext.x = sim.ball.x;
        renderNext.y = sim.ball.y;
        accumulator -= FRAME_DT;
        frames += 1;
        if (sim.holeComplete) break;
      }
      if (frames >= MAX_FRAMES_PER_ADVANCE) accumulator = 0;
      renderAlpha = Math.min(1, Math.max(0, accumulator / FRAME_DT));
    },

    shoot(pullX: number, pullY: number) {
      if (sim.holeComplete) return false;
      const length = clamp(Math.sqrt(pullX * pullX + pullY * pullY), 0, MAX_AIM_PULL);
      if (length < MIN_SHOT_PULL) return false;
      const nx = pullX / Math.max(1, length);
      const ny = pullY / Math.max(1, length);
      const impulse = length * SHOT_IMPULSE;
      // Snapshot BEFORE launch — this is where a penalty drop replays from.
      sim.lastLie.x = sim.ball.x;
      sim.lastLie.y = sim.ball.y;
      sim.lastLie.vx = 0;
      sim.lastLie.vy = 0;
      sim.ball.vx = nx * impulse;
      sim.ball.vy = ny * impulse;
      sim.strokes += 1;
      renderPrev.x = sim.ball.x;
      renderPrev.y = sim.ball.y;
      renderNext.x = sim.ball.x;
      renderNext.y = sim.ball.y;
      accumulator = 0;
      events.onShot?.(length / MAX_AIM_PULL, impulse);
      return true;
    },

    restart() {
      sim.holeComplete = false;
      sim.strokes = 0;
      sim.resetTransientState();
      sim.placeAtTee();
      accumulator = 0;
      renderPrev.x = sim.ball.x;
      renderPrev.y = sim.ball.y;
      renderNext.x = sim.ball.x;
      renderNext.y = sim.ball.y;
      renderAlpha = 0;
    },

    isBallStill() {
      const speed = Math.hypot(sim.ball.vx, sim.ball.vy);
      const terrainY = sim.terrainAt(sim.ball.x);
      const surfaceGap = Math.abs(terrainY - (sim.ball.y + BALL_RADIUS));
      return (speed < 1 && surfaceGap < 28) || (speed < 8 && surfaceGap < 18);
    },

    settleBallIfReady(force = false) {
      return sim.settleBallIfReady(force);
    },

    terrainAt: sim.terrainAt,
    lieAt,

    predict(vx: number, vy: number): PredictedPath {
      preview.resetTransientState();
      preview.holeComplete = false;
      preview.ball.x = sim.ball.x;
      preview.ball.y = sim.ball.y;
      preview.ball.vx = vx;
      preview.ball.vy = vy;
      preview.terminated = null;

      const points: PredictedPoint[] = [{ x: preview.ball.x, y: preview.ball.y, t: 0 }];
      for (let step = 1; step <= PREVIEW_MAX_SUBSTEPS; step += 1) {
        preview.stepBall(SUBSTEP_DT);
        // A ball that has gone to sleep has finished its shot — show the rest spot.
        const asleep = preview.ball.vx === 0 && preview.ball.vy === 0;
        const done =
          preview.terminated ??
          (asleep ? ({ x: preview.ball.x, y: preview.ball.y, kind: "ground" } as const) : null);
        const sample = step % PREVIEW_SAMPLE_EVERY === 0;
        if ((sample || done) && points.length < PREVIEW_MAX_POINTS) {
          points.push({ x: preview.ball.x, y: preview.ball.y, t: step * SUBSTEP_DT });
        }
        if (done) return { points, impact: done };
        if (preview.ball.x < 18 || preview.ball.x > level.width) {
          return { points, impact: { x: preview.ball.x, y: preview.ball.y, kind: "out" } };
        }
        if (points.length >= PREVIEW_MAX_POINTS) break;
      }
      return { points, impact: null };
    },
  };
}
