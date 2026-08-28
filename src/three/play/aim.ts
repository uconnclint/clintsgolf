/**
 * aim.ts — the playable layer: physics ownership, the shot, and the aim UI.
 *
 * This is the only registered Layer that simulates rather than decorates, so it
 * owns the three things that have to agree with each other every frame:
 *
 *   1. the integrator (play/physics.ts) and the ball it drives,
 *   2. the slingshot aim UI, and
 *   3. the cues the camera director needs to shoot the shot.
 *
 * AIM UI DESIGN — from andys-golf/ART_BRIEF.md §1.5
 * The reference draws **no power meter**. Power is carried entirely by the
 * arrow's length and its alpha, backed by a 10%-white pull-back line drawn
 * *backwards* from the ball and two 10%-white ghost discs (one on the ball, one
 * under the finger). That is reproduced here, and then given the one thing a 2D
 * canvas could not do well: a trajectory preview produced by the REAL
 * integrator, obstacles and all. `physics.predict()` runs a second instance of
 * the same `stepBall` code the game runs, so the dots are not a model of the
 * shot — they are the shot. A preview that can lie teaches the wrong lesson,
 * and this one structurally cannot.
 *
 * CAMERA — WHO STEPS THE DIRECTOR, AND WHY IT IS NOT THIS FILE
 * `main.ts` already calls `cameraRig.follow(...)` once per fixed update, which
 * is the right place for it: one director step per simulation step, and the
 * post chain's wall-clock tick suppressed so captures stay deterministic. What
 * it feeds that call is `ballWorld`, which it assigns only on hole load. So the
 * subject it supplies is the TEE, for the whole hole.
 *
 * If this file ALSO called `follow()`/`trackBall()` the director would take two
 * exponential steps per frame — one toward the tee and one toward the ball —
 * and the subject settles almost exactly at their midpoint. Measured on hole 85
 * with the ball at world x 22.37 and the tee at 2.84, the camera framed 15.24;
 * the midpoint prediction is 15.15. The ball ends up near the edge of frame.
 *
 * So this file never steps the director. It only tells it WHAT to frame and
 * WHICH cinematic mode it is in (`setAim` / `strike` / `trackBall` /
 * `approachCup` / `settleBall` / `holeOut` — none of which advance time), and
 * lets main's single `follow()` supply the step. `main.ts`'s stale tee subject
 * is filtered out at the seam; see `installSubjectFilter`. All framing maths
 * stays in camera.ts.
 */
import * as THREE from "three";
import type { Layer, LayerContext, LayerFactory, LayerFrame } from "../core/layer";
import type { CourseLevel } from "../../levels";
import { FAIRWAY_HALF_DEPTH, pxToWorldLength, pxToWorldX, pxToWorldY } from "../world/coords";
import {
  AIM_GRAB_RADIUS,
  BALL_RADIUS,
  MAX_AIM_PULL,
  MIN_SHOT_PULL,
  SHOT_IMPULSE,
  createPhysics,
  type PhysicsWorld,
  type PredictedPath,
} from "./physics";
import { cameraRigs, type CameraRig } from "./camera";
import { getBall } from "./ball";
import { createVectorCanvas } from "./vector2d";
import { createCup } from "./cup";
import { createInput } from "./input";

/**
 * The aim UI is drawn on a plane IN FRONT of the terrain slab, not on the play
 * plane, because the slab is a solid prism whose front cap fills everything
 * below the grass line at z = +3.3. Left at z = 0, the slingshot's pull-back
 * line — which by definition points the opposite way to the shot, i.e. down
 * into the ground for any lofted shot — is swallowed by the terrain and the
 * player sees nothing at all of what their finger is doing.
 *
 * Moving it forward would normally shift it sideways in frame, but a uniform
 * scale about the camera position maps the whole z = 0 plane onto the
 * z = AIM_PLANE_Z plane while preserving every screen coordinate EXACTLY (a
 * pinhole camera cannot tell the two apart). See `projectCanvasToFront`.
 */
const AIM_PLANE_Z = FAIRWAY_HALF_DEPTH + 0.7;
/** Ball is "approaching the cup" inside this many pixels, which changes the framing. */
const APPROACH_RANGE_PX = 250;
/**
 * Minimum grab target in CSS pixels. AIM_GRAB_RADIUS (76 level px) was tuned
 * against the 2D game's fixed 1:1 camera, where it was also 76 CSS px. The 3D
 * camera dollies, so at the widest framing that same 76 level px shrinks to
 * well under a fingertip. This floor only ever makes the target bigger, never
 * smaller, so the authored behaviour is preserved and iPads stay playable.
 */
const MIN_GRAB_CSS_PX = 46;

const GOLD = new THREE.Color(0xf4b63d);
const INK = new THREE.Color(0x17212b);
/**
 * A deeper ink reserved for the two marks that have to survive being drawn over
 * ICE. `INK` at 50-78% alpha over the polar palette composites to a mid grey
 * and reads as a smudge; this reads as a line.
 */
const DEEP_INK = new THREE.Color(0x080d13);
const WHITE = new THREE.Color(0xffffff);
const DANGER = new THREE.Color(0xff6b57);
const CAUTION = new THREE.Color(0xffc857);

/** Published so FX / HUD layers can read live ball state without touching main.ts. */
export interface PlaySession {
  physics: PhysicsWorld;
  level: CourseLevel;
  /** True while the player is dragging or keyboard-aiming. */
  isAiming: () => boolean;
  /** 0..1 draw strength of the current aim. */
  power: () => number;
}

let session: PlaySession | null = null;
export const getPlay = (): PlaySession | null => session;

declare global {
  interface Window {
    /** Debug / verification surface. The game itself never calls it. */
    __golfPlay?: {
      shoot: (power: number, angleDegrees: number) => boolean;
      aim: (power: number, angleDegrees: number) => void;
      cancelAim: () => void;
      restart: () => void;
      setBallTint: (hex: number) => void;
      setBallBands: (next: {
        contourCssPx?: number;
        haloCssPx?: number;
        contourHex?: number;
        haloHex?: number;
      }) => void;
      state: () => Record<string, unknown>;
    };
  }
}

export const buildAim: LayerFactory = (ctx: LayerContext): Layer => {
  const { level, camera } = ctx;
  const W = pxToWorldLength;
  const rig: CameraRig | undefined = cameraRigs()[0];

  /**
   * The gameplay moments the 2D game hung its SFX and juice off. Broadcast as
   * window events rather than exposed as a subscription API so the particle,
   * audio and HUD workstreams can consume them without this file knowing they
   * exist, and without anyone editing main.ts.
   */
  const emit = (name: string, detail: Record<string, unknown>) => {
    window.dispatchEvent(new CustomEvent(`golf:${name}`, { detail }));
  };

  const physics = createPhysics(level, {
    onShot: (power, impulse) => emit("shot", { power, impulse, x: physics.ball.x, y: physics.ball.y }),
    onRough: () => emit("rough", { x: physics.ball.x, y: physics.ball.y }),
    onLand: (x, y, speed, lie) => emit("land", { x, y, speed, lie }),
    onBonk: (obstacle, count) => emit("bonk", { kind: obstacle.kind, name: obstacle.name, count }),
    onPenalty: (reason, lostX, lostY) => {
      // Mark where the ball was LOST — a splash ring back at the drop point
      // would tell the player nothing about the mistake they just made.
      flash = { x: lostX, y: lostY, t: 0, kind: "penalty" };
      ball?.resetTrail(pxToWorldX(physics.ball.x));
      emit("penalty", { reason, x: lostX, y: lostY, strokes: physics.strokes });
    },
    onHole: (terrainY) => {
      flash = { x: level.holeX, y: terrainY, t: 0, kind: "hole" };
      rig?.holeOut(pxToWorldX(level.holeX), pxToWorldY(terrainY));
      emit("hole-complete", {
        hole: level.globalIndex,
        strokes: physics.strokes,
        par: level.par,
        x: level.holeX,
        y: terrainY,
      });
    },
  });

  const ball = getBall();
  const root = new THREE.Group();
  root.name = "play";

  const canvas = createVectorCanvas(9000, 0);
  const cup = createCup(level);
  root.add(canvas.object, cup.object);
  // The trail and contact shadow are world-space, so they cannot live under the
  // ball's own transform. The ball itself is created once by main.ts and
  // outlives every hole; only its fx group is parented here and re-parented on
  // the next build.
  if (ball) {
    root.add(ball.fx);
    ball.setVisible(true);
    ball.setContinent(level.continent);
    ball.resetTrail(pxToWorldX(physics.ball.x));
  }

  /* ----------------------------- aim state ------------------------------- */
  let dragging = false;
  let keyboardAiming = false;
  let aimPxX = 0;
  let aimPxY = 0;
  let keyAngle = 38;
  let keyPower = 0.62;
  let predicted: PredictedPath | null = null;
  let predictedKey = "";
  let flash: { x: number; y: number; t: number; kind: "hole" | "penalty" } | null = null;

  /* ---------------------------- camera state ----------------------------- */
  /** Manual pan suspends ball-follow until the next shot (main.ts:809-814). */
  let manualCamera = false;
  const panFocus = { x: pxToWorldX(physics.ball.x), y: pxToWorldY(physics.ball.y) };
  let panStartFocusX = 0;
  let panWorldPerClientPx = 0;
  let wasMoving = false;

  const director = rig?.director;
  /** The unpatched setter, so this file's own subject updates bypass the filter. */
  const setSubject = director ? director.setSubject.bind(director) : null;

  /**
   * Where main.ts's stale per-frame subject sits: the ball's resting position at
   * the tee, computed exactly as `main.ts`'s `restingPosition(level.teeX)`.
   */
  const teeSubjectX = pxToWorldX(level.teeX);
  const teeSubjectY = pxToWorldY(physics.terrainAt(level.teeX)) + W(BALL_RADIUS);

  /**
   * Drop main.ts's per-frame `setSubject(ballWorld)` on the floor — but ONLY
   * while that value is still the hole's tee, i.e. only while it is stale. Any
   * other value is a deliberate framing request (the capture harness holding
   * `camera('wide')`, for instance) and is passed straight through.
   *
   * This is deliberately self-cancelling: the day `main.ts` assigns `ballWorld`
   * per frame from the live ball, its argument stops matching the tee, the
   * filter becomes a pure pass-through, and this shim can simply be deleted
   * along with the subject calls in `driveCamera`.
   */
  const installSubjectFilter = () => {
    if (!director || !setSubject) return () => {};
    const filtered = (x: number, y: number) => {
      const stale = Math.abs(x - teeSubjectX) < 1e-6 && Math.abs(y - teeSubjectY) < 1e-6;
      if (!stale) setSubject(x, y);
    };
    director.setSubject = filtered;
    return () => {
      if (director.setSubject === filtered) director.setSubject = setSubject;
    };
  };
  const removeSubjectFilter = installSubjectFilter();

  const isAiming = () => dragging || keyboardAiming;
  const ballSpeedPx = () => Math.hypot(physics.ball.vx, physics.ball.vy);

  /** Level pixels per CSS pixel at the current dolly — the on-screen scale. */
  const levelPerCssPx = () => {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    if (!rig || rect.width === 0) return 1;
    return rig.viewWidth() / rect.width / W(1);
  };

  const grabRadiusPx = () => Math.max(AIM_GRAB_RADIUS, MIN_GRAB_CSS_PX * levelPerCssPx());

  /** Slingshot vector, measured FROM the pointer TO the ball (main.ts:910-912). */
  const currentPull = () => {
    if (!isAiming()) return null;
    const dx = physics.ball.x - aimPxX;
    const dy = physics.ball.y - aimPxY;
    const raw = Math.hypot(dx, dy);
    if (raw < 1e-6) return { x: 0, y: 0, length: 0 };
    const length = Math.min(raw, MAX_AIM_PULL);
    return { x: (dx / raw) * length, y: (dy / raw) * length, length };
  };

  const setKeyboardAim = () => {
    keyboardAiming = true;
    dragging = false;
    const radians = (keyAngle * Math.PI) / 180;
    const length = keyPower * MAX_AIM_PULL;
    aimPxX = physics.ball.x - Math.cos(radians) * length;
    aimPxY = physics.ball.y + Math.sin(radians) * length;
    physics.aiming = true;
  };

  const cancelAim = () => {
    dragging = false;
    keyboardAiming = false;
    physics.aiming = false;
    predicted = null;
    predictedKey = "";
  };

  const takeShot = () => {
    const pull = currentPull();
    if (!pull) {
      cancelAim();
      return false;
    }
    const power = pull.length / MAX_AIM_PULL;
    const dirX = pull.x / Math.max(1e-6, pull.length);
    const dirY = -pull.y / Math.max(1e-6, pull.length);
    cancelAim();
    const fired = physics.shoot(pull.x, pull.y);
    if (fired) {
      manualCamera = false;
      wasMoving = true;
      ball?.resetTrail(pxToWorldX(physics.ball.x));
      rig?.strike(power, dirX, dirY);
    }
    return fired;
  };

  const resetToTee = () => {
    cancelAim();
    physics.restart();
    manualCamera = false;
    flash = null;
    ball?.setVisible(true);
    ball?.resetTrail(pxToWorldX(physics.ball.x));
    rig?.settleBall(pxToWorldX(physics.ball.x), pxToWorldY(physics.ball.y));
  };

  /* ------------------------------- input --------------------------------- */
  const input = createInput(ctx.renderer.domElement as HTMLCanvasElement, camera, {
    wantsAim: (point) => {
      if (physics.holeComplete) return false;
      // main.ts:790-795 — a nearly-stopped ball is force-settled so a child
      // never has to wait out the last millimetre of roll before aiming.
      if (!physics.isBallStill()) physics.settleBallIfReady(true);
      if (!physics.isBallStill()) return false;
      return Math.hypot(point.x - physics.ball.x, point.y - physics.ball.y) <= grabRadiusPx();
    },
    onAimStart: (point) => {
      dragging = true;
      keyboardAiming = false;
      physics.aiming = true;
      aimPxX = point.x;
      aimPxY = point.y;
    },
    onAimMove: (point) => {
      aimPxX = point.x;
      aimPxY = point.y;
    },
    onAimEnd: (point) => {
      aimPxX = point.x;
      aimPxY = point.y;
      takeShot();
    },
    onAimCancel: cancelAim,
    onPanStart: () => {
      manualCamera = true;
      panFocus.x = pxToWorldX(physics.ball.x);
      panFocus.y = pxToWorldY(physics.ball.y);
      panStartFocusX = panFocus.x;
      const rect = ctx.renderer.domElement.getBoundingClientRect();
      panWorldPerClientPx = rect.width > 0 && rig ? rig.viewWidth() / rect.width : 0;
    },
    onPanMove: (clientDeltaX) => {
      panFocus.x = panStartFocusX - clientDeltaX * panWorldPerClientPx;
    },
    onPanEnd: () => {},
    onPanBy: (levelPixels) => {
      if (!manualCamera) {
        panFocus.x = pxToWorldX(physics.ball.x);
        panFocus.y = pxToWorldY(physics.ball.y);
        manualCamera = true;
      }
      panFocus.x += W(levelPixels);
    },
    onAimAngle: (delta) => {
      if (physics.holeComplete || !physics.isBallStill()) return;
      keyAngle = THREE.MathUtils.clamp(keyAngle + delta, 2, 88);
      setKeyboardAim();
    },
    onAimPower: (delta) => {
      if (physics.holeComplete || !physics.isBallStill()) return;
      keyPower = THREE.MathUtils.clamp(keyPower + delta, MIN_SHOT_PULL / MAX_AIM_PULL, 1);
      setKeyboardAim();
    },
    onKeyShoot: () => {
      if (physics.holeComplete || !physics.isBallStill()) return;
      // First press arms the keyboard aim, second press plays it — so Space is
      // never a blind shot for someone who cannot see the arrow yet.
      if (!keyboardAiming) setKeyboardAim();
      else takeShot();
    },
    onRestart: resetToTee,
    onNextHole: () => window.__golf?.gotoHole(level.globalIndex + 1),
    onPrevHole: () => window.__golf?.gotoHole(level.globalIndex - 1),
  });

  /**
   * Slide the aim canvas from the play plane onto the front-of-slab plane
   * without moving a single pixel of it. P' = C + (P - C) * s with
   * s = 1 - AIM_PLANE_Z / C.z sends every z = 0 point to z = AIM_PLANE_Z along
   * its own view ray, so the projection is unchanged and nothing can occlude it.
   */
  function projectCanvasToFront(cam: THREE.PerspectiveCamera) {
    const s = 1 - AIM_PLANE_Z / (cam.position.z || 1);
    canvas.object.scale.setScalar(s);
    canvas.object.position.copy(cam.position).multiplyScalar(1 - s);
  }

  /* ------------------------------- camera -------------------------------- */
  /**
   * Tell the director what to frame and what mode it is in. Never advances it —
   * see the header. Safe to call every fixed update.
   */
  function driveCamera() {
    if (!rig || !director || !setSubject) return;
    // The establishing move and the hole-out punch own the frame outright.
    if (director.busy) return;

    const worldX = pxToWorldX(physics.ball.x);
    const worldY = pxToWorldY(physics.ball.y);
    const speed = ballSpeedPx();

    if (physics.holeComplete) {
      setSubject(pxToWorldX(level.holeX), worldY);
      wasMoving = false;
      return;
    }

    if (manualCamera) {
      setSubject(panFocus.x, panFocus.y);
      wasMoving = speed > 0;
      return;
    }

    if (isAiming()) {
      const pull = currentPull();
      if (pull && pull.length > 0) {
        rig.setAim(
          pull.length / MAX_AIM_PULL,
          pull.x / Math.max(1e-6, pull.length),
          -pull.y / Math.max(1e-6, pull.length),
        );
      }
      setSubject(worldX, worldY);
      wasMoving = false;
      return;
    }

    if (speed > 0) {
      const grounded = Math.abs(physics.ball.y + BALL_RADIUS - physics.terrainAt(physics.ball.x)) < 32;
      if (grounded && Math.abs(physics.ball.x - level.holeX) < APPROACH_RANGE_PX) {
        // Slow down, tighten and centre for the putt.
        director.approachCup(worldX, worldY);
      } else {
        // The director leads the ball rather than chasing it; feed it real
        // world-unit velocity so the lead is correct.
        director.trackBall(worldX, worldY, W(physics.ball.vx), -W(physics.ball.vy));
      }
      wasMoving = true;
      return;
    }

    if (wasMoving) director.settleBall(worldX, worldY);
    wasMoving = false;
    setSubject(worldX, worldY);
  }

  /* -------------------------------- draw --------------------------------- */
  function drawAim(time: number) {
    const pull = currentPull();
    const bx = pxToWorldX(physics.ball.x);
    const by = pxToWorldY(physics.ball.y);

    if (!pull || pull.length < 0.5) {
      // "You can shoot now" affordance — a slow breath around the ball.
      //
      // This used to be a thin 10%-white ring, which Round 1 measured at very
      // nearly the same luminance as the fairway underneath it: it read as UI
      // chrome sitting on the grass rather than as anything to do with the
      // ball, and on the polar holes it was invisible. It is now a SOLID DARK
      // ring, ~3 CSS px thick at any dolly, held far enough out that it never
      // touches the ball's own dark contour. Dark is the right choice and not
      // an arbitrary flip: every surface the ball can rest on — fairway, sand,
      // ice, rough — is light, so ink separates from all of them, and it can
      // never compete with the ball because the ball is the bright thing.
      if (!physics.holeComplete && physics.isBallStill()) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 2.1);
        const thickness = Math.max(3, 3.2 * levelPerCssPx());
        // Held clear of the ball's OWN outer edge rather than of a fixed radius.
        // The assembly now ends at the halo, which at a wide framing reaches
        // 1.86x the core radius — past the old constant +12px gap — and a dark
        // ring landing on the white halo would eat exactly the band that keeps
        // the ball legible. Measured from the live outer scale so it stays clear
        // at every dolly.
        //
        // The gap is kept TIGHT on purpose. The first version cleared the halo by
        // 9 level px and the affordance grew about a quarter, which turned the
        // ball into a target reticle in close-up frames — a worse problem than
        // the one it solved. 5 level px is ~9 device px of clear space at capture
        // scale, unmistakably separate, and lands the ring within a pixel or two
        // of where round 2 drew it.
        const gap = Math.max(5, 3.2 * levelPerCssPx());
        const outer = BALL_RADIUS * (ball?.outerScale() ?? 1.5) + gap + thickness + pulse * 3;
        canvas.ring(bx, by, W(outer), W(outer - thickness), DEEP_INK, 0.62 + pulse * 0.3, 34);
      }
      return;
    }

    const power = pull.length / MAX_AIM_PULL;
    // Pull is in pixel space (+y down); world y is flipped.
    const dirX = pull.x / Math.max(1e-6, pull.length);
    const dirY = -pull.y / Math.max(1e-6, pull.length);

    // --- trajectory preview, straight out of the real integrator -----------
    if (pull.length >= MIN_SHOT_PULL) {
      const impulse = pull.length * SHOT_IMPULSE;
      const vx = (pull.x / Math.max(1, pull.length)) * impulse;
      const vy = (pull.y / Math.max(1, pull.length)) * impulse;
      // Re-simulating up to 900 substeps on every pointermove is wasteful; the
      // path only actually changes when the pull or the lie does.
      const key = `${vx.toFixed(2)}|${vy.toFixed(2)}|${physics.ball.x.toFixed(2)}|${physics.ball.y.toFixed(2)}`;
      if (key !== predictedKey) {
        predictedKey = key;
        predicted = physics.predict(vx, vy);
      }
    } else {
      predicted = null;
      predictedKey = "";
    }

    if (predicted) {
      const points = predicted.points;
      for (let i = 1; i < points.length; i += 1) {
        const p = points[i];
        const t = i / Math.max(1, points.length - 1);
        // Dots shrink and fade downrange: the near end is a promise, the far
        // end is an estimate, and it should look like one.
        const dx = pxToWorldX(p.x);
        const dy = pxToWorldY(p.y);
        const r = W(4.6 - t * 2.0);
        const fade = Math.max(0.1, (0.72 - t * 0.36) * (0.5 + power * 0.5));
        // Dark halo first: a white dot alone vanishes against sand and sky,
        // and this preview is a teaching aid, not decoration.
        canvas.disc(dx, dy, r * 1.75, INK, fade * 0.34, 10);
        canvas.disc(dx, dy, r, WHITE, fade, 10);
      }
      const impact = predicted.impact;
      if (impact) {
        // White ground / amber obstacle / red water is a good code and stays.
        // What it lacked was a floor under its own contrast. Measured on hole
        // 85: the red water ring came out at relative luminance 0.222 sitting on
        // grass at 0.278 — **1.20:1**, i.e. carried entirely by hue, which is
        // exactly the thing a colour-blind child does not have. Red cannot be
        // made light enough to fix that without ceasing to be red, so the fix is
        // to stop asking it to.
        //
        // Each ring is now SANDWICHED in ink: a solid dark ring wide enough to
        // show on both sides of the colour band. The colour is then always read
        // against near-black (>=3.9:1 for the worst of the three) and the ink
        // against the world, so the mark's legibility no longer depends on what
        // it happens to be drawn over. Same trick as the ball's contour, and the
        // same reason.
        const colour =
          impact.kind === "water" || impact.kind === "out" ? DANGER : impact.kind === "obstacle" ? CAUTION : WHITE;
        const ix = pxToWorldX(impact.x);
        const iy = pxToWorldY(impact.y);
        canvas.ring(ix, iy, W(19.5), W(8), DEEP_INK, 0.85, 28);
        canvas.ring(ix, iy, W(16.5), W(11), colour, 1, 28);
        // Radius matches the backing ring's INNER edge so the two meet. At 5.4
        // they did not, and a 2.6px ring of bare fairway showed through between
        // the centre dot and the band, which read as a third colour.
        canvas.disc(ix, iy, W(8.2), DEEP_INK, 0.85, 14);
        canvas.disc(ix, iy, W(3.2), colour, 1, 12);
      }
    }

    // --- reverse ghost line + ghost discs (ART_BRIEF §1.5) -----------------
    const anchorX = bx - dirX * W(pull.length);
    const anchorY = by - dirY * W(pull.length);
    canvas.line(bx, by, anchorX, anchorY, W(5), INK, 0.09);
    canvas.line(bx, by, anchorX, anchorY, W(4), WHITE, 0.14);
    // The reference draws a 10%-white ghost disc ON the ball here. We do not,
    // and this is a deliberate deviation rather than an omission: the aim canvas
    // composites in front of everything, so any wash over the ball lifts its
    // black contour toward grey — measured at 25%-grey in a drag capture, which
    // is the contour's entire value gone at the exact moment the player is
    // staring hardest at it. The mark existed to say "this is the anchor"; the
    // contour and the pull-back line already say it, louder. The ghost disc
    // under the FINGER, which is the half that carries information the player
    // does not otherwise have, is kept below.
    canvas.disc(anchorX, anchorY, W(BALL_RADIUS + 5), INK, 0.1, 20);
    canvas.disc(anchorX, anchorY, W(BALL_RADIUS + 4), WHITE, 0.16, 20);

    // --- the arrow: length AND alpha carry the power. No meter. ------------
    const arrowLength = 28 + pull.length * 0.96;
    const headSize = 13 + power * 9;
    const shaftLength = Math.max(0, arrowLength - headSize * 0.72);
    const alpha = 0.34 + power * 0.64;
    const tipX = bx + dirX * W(arrowLength);
    const tipY = by + dirY * W(arrowLength);
    const shaftX = bx + dirX * W(shaftLength);
    const shaftY = by + dirY * W(shaftLength);

    // Dark backing first — the reference outlines every flat shape so it holds
    // up against a bright sky.
    canvas.taper(bx, by, shaftX, shaftY, W(11), W(13), INK, 0.3 * alpha);
    canvas.taper(bx, by, shaftX, shaftY, W(6.4), W(8.2), GOLD, alpha);

    const sideX = -dirY;
    const sideY = dirX;
    const backX = tipX - dirX * W(headSize);
    const backY = tipY - dirY * W(headSize);
    const wing = W(headSize * 0.62);
    canvas.triangle(
      tipX, tipY,
      backX + sideX * wing, backY + sideY * wing,
      backX - sideX * wing, backY - sideY * wing,
      GOLD, alpha,
    );

    // Four tick marks across the shaft (main.ts:1420-1432) — the one piece of
    // literal power read-out the 2D game had, kept because it is what a child
    // uses to repeat a shot they liked.
    for (let i = 1; i <= 4; i += 1) {
      const d = W((arrowLength * i) / 5);
      const tx = bx + dirX * d;
      const ty = by + dirY * d;
      canvas.line(tx - sideX * W(6), ty - sideY * W(6), tx + sideX * W(6), ty + sideY * W(6), W(2), WHITE, 0.8 * alpha);
    }
  }

  function drawFlash(dt: number) {
    if (!flash) return;
    flash.t += dt;
    const life = flash.kind === "hole" ? 1.1 : 0.7;
    if (flash.t >= life) {
      flash = null;
      return;
    }
    const t = flash.t / life;
    const x = pxToWorldX(flash.x);
    const y = pxToWorldY(flash.y);
    const colour = flash.kind === "hole" ? GOLD : DANGER;
    const radius = W(18 + t * (flash.kind === "hole" ? 130 : 70));
    const thickness = W(6 + (1 - t) * 8);
    // Same sandwich as the impact ring: the penalty flash is red, red is dark,
    // and a dark ring expanding across a mid-green fairway is a ring nobody
    // sees. The ink shell is drawn first and slightly wider on both sides.
    canvas.ring(x, y, radius + W(3), radius - thickness - W(3), DEEP_INK, (1 - t) * 0.6, 34);
    canvas.ring(x, y, radius, radius - thickness, colour, (1 - t) * 0.95, 34);
    if (flash.kind === "hole") {
      const inner = W(10 + t * 70);
      canvas.ring(x, y, inner, inner - W(4), WHITE, (1 - t) * 0.6, 30);
    }
  }

  session = {
    physics,
    level,
    isAiming,
    power: () => (currentPull()?.length ?? 0) / MAX_AIM_PULL,
  };

  /**
   * VERIFICATION ONLY — where the ball lands on screen, in device pixels of a
   * `__golf.capture()` PNG, plus its projected radius. Contrast auditing needs
   * to sample the exact pixels the ball occupies and the exact pixels of the
   * surface it is resting on; searching an image for "the white blob" is
   * circular reasoning when the whole question is whether the blob is findable.
   * Nothing in the game reads this.
   */
  const ballScreen = () => {
    const cam = ctx.camera;
    const el = ctx.renderer.domElement;
    const dpr = ctx.renderer.getPixelRatio();
    const centre = new THREE.Vector3(pxToWorldX(physics.ball.x), pxToWorldY(physics.ball.y), 0);
    const edge = centre.clone().add(new THREE.Vector3(0, W(BALL_RADIUS), 0));
    centre.project(cam);
    edge.project(cam);
    const w = el.width;
    const h = el.height;
    const toPx = (v: THREE.Vector3) => ({ x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h });
    const c = toPx(centre);
    const e = toPx(edge);
    return { x: c.x, y: c.y, r: Math.hypot(e.x - c.x, e.y - c.y), w, h, dpr };
  };

  /**
   * VERIFICATION ONLY — every distinct surface the ball can come to rest on for
   * this hole, projected to capture-PNG device pixels. Lets the audit measure
   * ball-vs-sand and ball-vs-ice without having to first land a shot there.
   *
   * It walks the whole playable span rather than sampling two fairway points and
   * each hazard's midpoint, because "the ball's contrast against this hole" is a
   * claim about the WORST surface on it, and the worst surface is rarely the one
   * at a hazard's centre. Every sample is classified by the same `lieAt` the
   * physics uses, so a surface that appears here is a surface the ball can
   * genuinely come to rest on. Off-frame samples are dropped by the caller.
   */
  const surfaceScreens = () => {
    const cam = ctx.camera;
    const el = ctx.renderer.domElement;
    const project = (levelX: number) => {
      const v = new THREE.Vector3(pxToWorldX(levelX), pxToWorldY(physics.terrainAt(levelX)), 0);
      v.project(cam);
      return { x: ((v.x + 1) / 2) * el.width, y: ((1 - v.y) / 2) * el.height };
    };
    const out: { kind: string; levelX: number; screen: { x: number; y: number } }[] = [];
    const from = Math.max(0, Math.min(level.teeX, level.holeX) - 200);
    const to = Math.min(level.width, Math.max(level.teeX, level.holeX) + 200);
    const stride = 24;
    for (let x = from; x <= to; x += stride) {
      const kind = physics.lieAt(x, physics.terrainAt(x) - BALL_RADIUS);
      out.push({ kind, levelX: x, screen: project(x) });
    }
    for (const h of level.hazards) {
      out.push({ kind: h.kind, levelX: h.x + h.width / 2, screen: project(h.x + h.width / 2) });
    }
    return out;
  };

  window.__golfPlay = {
    shoot(power: number, angleDegrees: number) {
      const radians = (angleDegrees * Math.PI) / 180;
      const length = THREE.MathUtils.clamp(power, 0, 1) * MAX_AIM_PULL;
      cancelAim();
      aimPxX = physics.ball.x - Math.cos(radians) * length;
      aimPxY = physics.ball.y + Math.sin(radians) * length;
      keyboardAiming = true;
      return takeShot();
    },
    aim(power: number, angleDegrees: number) {
      keyAngle = angleDegrees;
      keyPower = THREE.MathUtils.clamp(power, 0, 1);
      setKeyboardAim();
    },
    cancelAim,
    restart: resetToTee,
    /**
     * VERIFICATION ONLY — probe a candidate core colour without a page reload.
     * The post grade is a full-screen pass with contrast 1.14 / saturation 1.12
     * / vibrance 0.14 on top of the punch tone curve, so an authored hex and the
     * hex that actually reaches the player are two different numbers. This is
     * how the polar ball's colour was solved for rather than guessed.
     */
    setBallTint: (hex: number) => ball?.setTint(hex),
    /**
     * VERIFICATION ONLY — retune the contour and halo live. The alternatives
     * behind the shipped 3.6 / 1.9 CSS-px pair were all measured through this in
     * a single page session, which is the only way to compare them against the
     * same frame of the same hole rather than against two different edits.
     */
    setBallBands: (next) => ball?.setBands(next),
    state: () => ({
      hole: level.globalIndex,
      holeId: level.id,
      ball: { x: physics.ball.x, y: physics.ball.y, vx: physics.ball.vx, vy: physics.ball.vy },
      speed: ballSpeedPx(),
      heightAboveGround: physics.terrainAt(physics.ball.x) - (physics.ball.y + BALL_RADIUS),
      terrainY: physics.terrainAt(physics.ball.x),
      lie: physics.lieAt(physics.ball.x, physics.ball.y),
      strokes: physics.strokes,
      holeComplete: physics.holeComplete,
      aiming: isAiming(),
      power: (currentPull()?.length ?? 0) / MAX_AIM_PULL,
      cupPx: level.holeX,
      teePx: level.teeX,
      widthPx: level.width,
      par: level.par,
      cameraMode: rig?.mode() ?? "none",
      cameraSubject: director ? { x: director.frame.x, y: director.frame.y } : null,
      ballScreen: ballScreen(),
      surfaceScreens: surfaceScreens(),
    }),
  };

  return {
    object: root,

    update(frame: LayerFrame) {
      physics.advance(frame.dt);

      // Render-interpolated position: the simulation ticks at the original
      // 60 Hz, the loop presents at 120 Hz, so half the frames land between two
      // physics states.
      const a = physics.renderAlpha;
      const px = physics.renderPrev.x + (physics.renderNext.x - physics.renderPrev.x) * a;
      const py = physics.renderPrev.y + (physics.renderNext.y - physics.renderPrev.y) * a;

      if (ball) {
        // The 2D game hides the ball on capture so it reads as dropping in.
        ball.setVisible(!physics.holeComplete);
        if (!physics.holeComplete) {
          ball.update({
            x: pxToWorldX(px),
            y: pxToWorldY(py),
            groundY: pxToWorldY(physics.terrainAt(px)),
            speed: ballSpeedPx(),
            dt: frame.dt,
            camera: frame.camera,
            // The ball holds its contour at a constant thickness in CSS pixels,
            // which it cannot work out without knowing how tall the drawing
            // buffer is.
            viewportHeightPx: ctx.renderer.domElement.height,
            pixelRatio: ctx.renderer.getPixelRatio(),
          });
        }
      }

      driveCamera();
      cup.update(frame.camera);
      projectCanvasToFront(frame.camera);

      canvas.begin();
      drawAim(frame.time);
      drawFlash(frame.dt);
      canvas.end();
    },

    dispose() {
      input.dispose();
      removeSubjectFilter();
      canvas.dispose();
      cup.dispose();
      // The ball is owned by main.ts and survives the hole change; detach only
      // its fx so the next build can re-parent them.
      if (ball) {
        root.remove(ball.fx);
        ball.resetTrail(0);
      }
      if (session?.physics === physics) session = null;
      if (window.__golfPlay) delete window.__golfPlay;
    },
  };
};
