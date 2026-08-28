/**
 * camera.ts — the side-on camera rig.
 *
 * ---------------------------------------------------------------------------
 * THE PITCH / SKY TRADE-OFF, STATED PROPERLY
 *
 * The original note in this file said pitch is the only thing that reveals the
 * top face of the slab, and that every degree of pitch costs sky. The first
 * half is nearly right; the second half is right but for the wrong reason, and
 * the difference is what unlocks a better answer.
 *
 * What reveals the top face is the camera's ELEVATION above the play plane, not
 * the direction the lens points. And once the ball is pinned to a fixed height
 * in frame, the horizon and the ball are separated by exactly that elevation
 * angle — no framing trick compresses it, because the horizon is at infinity
 * and the ball is not. So the sky you lose is:
 *
 *     fraction of frame above the horizon  =  0.5 - elevation / FOV
 *
 * The numerator buys top face. The denominator is FREE. Widening the lens costs
 * no sky at all and buys headroom that can then be spent on elevation. This rig
 * is therefore a 27-degree lens at 7 degrees rather than 20 at 4. The exact
 * numbers, since this is a trade and should be quoted as one:
 *
 *                        top face (ndc)   sky above horizon
 *   20 deg / 4 deg  old      0.056              30.2%
 *   20 deg / 7 deg           0.098              15.2%   <- unaffordable
 *   27 deg / 7 deg  new      0.098              24.4%
 *
 * So: 74% more of the slab's top face for a 6-point loss of sky, where buying
 * the same top face on the old lens would have cost 15 points and left almost
 * none. It is not free — 24.4% is still less sky than the reference frames
 * carry — but it is the cheapest available version of that purchase.
 *
 * The price of the wider lens is perspective convergence across the slab's 6.4
 * units of depth: the far edge is now ~19% smaller than the near edge, against
 * ~13% before. On a solid earth slab that convergence reads as THICKNESS, which
 * is exactly the thing we are trying to prove. Good trade — but a trade. Past
 * about 30 degrees the fairway starts to bow and it looks amateur.
 *
 * FRAMING IS EXPRESSED AS SCREEN FRACTIONS. `SUBJECT_X_FRACTION = 0.40` means
 * the ball sits 40% across the frame and means exactly that. The previous
 * formulation (`halfW * (0.5 - LEAD_BIAS)`) was short by a factor of two, so a
 * nominal 0.34 lead actually framed at 0.42.
 *
 * ---------------------------------------------------------------------------
 * HOW THIS IS DRIVEN
 *
 * `main.ts` calls `jumpTo()` on hole load and `setAspect()` on resize, and
 * nothing else — the host loop has no per-frame camera hook and this workstream
 * may not add one. So the rig registers itself in a module-level set and
 * `core/post.ts` (same owner) ticks every registered rig once per presented
 * frame. A shot system that wants to drive the camera should call `follow()` or
 * `trackBall()` from its own update; doing so suppresses the automatic tick for
 * that frame so the two never double-step.
 */
import * as THREE from "three";
import { FAIRWAY_HALF_DEPTH } from "../world/coords";
import { createCameraDirector, type CameraDirector, type DirectorMode } from "./camera-director";

/** Vertical field of view in degrees. Coupled to CAMERA_ELEVATION — see header. */
export const CAMERA_FOV = 27;

/** Camera elevation above the play plane, in degrees. This is what shows the top face. */
const CAMERA_ELEVATION = 7;

/**
 * World-space height of the frame at the play plane. This, not the camera
 * distance, is the art control: it is "how much hole is on screen", and it
 * holds still when the lens changes, so a FOV experiment alters perspective
 * without also recomposing the shot.
 */
const FRAME_HEIGHT = 15.9;

/**
 * Never show less than this much fairway horizontally. With a fixed frame
 * height, a phone in portrait would otherwise leave barely a ball's length of
 * hole visible either side of the shot.
 */
const MIN_FRAME_WIDTH = 21;

/** Ball sits this far across the frame; < 0.5 leaves room ahead of the shot. */
const SUBJECT_X_FRACTION = 0.4;
/**
 * Ball sits this far DOWN the frame. The reference puts its ground line at
 * 63-65%: golf reads better with headroom, because the ball spends most of a
 * shot above its resting height and because that is where the sky goes.
 */
const SUBJECT_Y_FRACTION = 0.65;

/**
 * Distance below the slab floor that main.ts leaves in `bounds.minY`
 * (`bounds.minY = terrain.floorY + 4`). Used to recover the true floor so the
 * bottom of frame can be kept above it.
 */
const FLOOR_BOUND_MARGIN = 4;

/** Height above the tee that the establishing move starts from. */
const INTRO_RISE = 2.2;

export interface CameraRig {
  camera: THREE.PerspectiveCamera;
  /** Visible world width at the play plane, given the current aspect and dolly. */
  viewWidth: () => number;
  /** Visible world height at the play plane. */
  viewHeight: () => number;
  /** Snap instantly. On a NEW hole this instead starts the establishing move. */
  jumpTo: (worldX: number, worldY: number) => void;
  /** Ease toward a target. Frame-rate independent. Suppresses the auto-tick this frame. */
  follow: (worldX: number, worldY: number, dt: number) => void;
  setAspect: (aspect: number) => void;
  bounds: { minX: number; maxX: number; minY: number };

  // ---- cinematic surface, for whoever wires the shot loop -------------------
  /** Player is winding up. `power` 0..1, direction is the shot vector. */
  setAim: (power: number, dirX: number, dirY: number) => void;
  /** Ball struck. Releases the anticipation and fires the kick. */
  strike: (power: number, dirX: number, dirY: number) => void;
  /** Per-frame ball state during flight and roll, world units and units/sec. */
  trackBall: (x: number, y: number, vx: number, vy: number, dt: number) => void;
  /** Ball has come to rest. */
  settleBall: (x: number, y: number) => void;
  /** Ball is rolling at the cup — slow down, tighten, centre it. */
  approachCup: (x: number, y: number) => void;
  /** Ball is in. Punch in, hold, release. */
  holeOut: (x: number, y: number) => void;
  /** Replay the establishing move for the current hole. */
  playIntro: () => void;
  /** Finish any running move immediately. For deterministic capture. */
  settle: () => void;

  /** Distance from the camera to the FRONT face of the slab — the focal plane. */
  focusDistance: () => number;
  mode: () => DirectorMode;
  director: CameraDirector;
  /** Live tuning surface, used by the A/B harness. */
  tuning: { fov: number; elevation: number; frameHeight: number; introEnabled: boolean };
  /** One frame of camera integration. Called by the post chain. */
  tick: (dt: number) => void;
  dispose: () => void;
}

/**
 * Every live rig. `core/post.ts` ticks these from `present()` because the host
 * loop offers no per-frame camera hook and this workstream must not add one to
 * main.ts. In practice there is exactly one.
 */
const RIGS = new Set<CameraRig>();

/** Called once per presented frame by the post chain. */
export function tickCameraRigs(dt: number): void {
  for (const rig of RIGS) rig.tick(dt);
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function createCameraRig(): CameraRig {
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 16 / 10, 0.5, 600);
  const bounds = { minX: -Infinity, maxX: Infinity, minY: -Infinity };
  const director = createCameraDirector();

  const tuning = {
    fov: CAMERA_FOV,
    elevation: CAMERA_ELEVATION,
    frameHeight: FRAME_HEIGHT,
    introEnabled: true,
  };

  /**
   * Snapshot of `bounds` at the last `jumpTo`. A change means main.ts loaded a
   * new hole and the establishing move should play; unchanged means it was a
   * `__golf.camera(preset)` move, which must stay an instant cut so captures
   * remain deterministic.
   */
  let lastMinX = NaN;
  let lastMaxX = NaN;
  let lastMinY = NaN;

  /** Where the establishing move lands: the tee, as supplied by `jumpTo`. */
  let restX = 0;
  let restY = 0;

  /** Set by follow()/trackBall() so the post chain's auto-tick skips this frame. */
  let externallyDriven = false;

  const frameHeight = (): number => {
    const aspect = camera.aspect || 1.6;
    let fh = Math.max(tuning.frameHeight, MIN_FRAME_WIDTH / aspect) * director.frame.dolly;
    // Never let a dolly-out show more than the hole is long. The tutorial hole
    // is 33 units and the resting frame is already 25 wide, so the pull-back on
    // a big drive would otherwise put both cut ends of the slab on screen at
    // once — measured: without this the frame reached 34 units on hole 0.
    const span = bounds.maxX - bounds.minX;
    if (Number.isFinite(span) && span > 0) fh = Math.min(fh, span / aspect);
    return fh;
  };
  const frameWidth = (): number => frameHeight() * (camera.aspect || 1.6);

  const place = () => {
    const fh = frameHeight();
    const half = fh / 2;
    const halfW = (fh * (camera.aspect || 1.6)) / 2;
    const f = director.frame;
    const elevation = THREE.MathUtils.degToRad(tuning.elevation);

    // Distance follows from the lens and the frame height, so changing the FOV
    // re-lenses the shot without recomposing it.
    const distance = fh / (2 * Math.tan(THREE.MathUtils.degToRad(tuning.fov) / 2));

    // --- horizontal: clamp the FRAME CENTRE, not the subject ----------------
    // Clamping the subject and then offsetting the centre (the old behaviour)
    // lets the visible edge run past the end of the hole and show the cut face
    // of the slab. Clamping the centre pins the frame to the hole and lets the
    // ball drift across it near the ends, which is the correct behaviour.
    let framedX = f.x + f.offsetX + (1 - 2 * SUBJECT_X_FRACTION) * halfW;
    const minCentre = bounds.minX + halfW;
    const maxCentre = bounds.maxX - halfW;
    framedX =
      maxCentre >= minCentre
        ? clamp(framedX, minCentre, maxCentre)
        // Frame is wider than the hole (a very short hole on a very wide
        // viewport). Centre on it rather than pinning to one end, so if a cut
        // face has to show it shows symmetrically instead of only on the right.
        : (bounds.minX + bounds.maxX) / 2;

    // --- vertical -----------------------------------------------------------
    let subjectY = f.y + f.offsetY;
    if (Number.isFinite(bounds.minY)) {
      subjectY = Math.max(subjectY, bounds.minY);
      // Tighter guard: keep the BOTTOM of frame above the slab floor so the
      // camera can never frame the void beneath the diorama. The rig only ever
      // looks downward, so the unlit underside itself is geometrically
      // unreachable; this is about the empty space beside it.
      const floorY = bounds.minY - FLOOR_BOUND_MARGIN;
      const lowestSubject = floorY + 0.3 + half - (SUBJECT_Y_FRACTION - 0.5) * fh;
      subjectY = Math.max(subjectY, lowestSubject);
    }
    const framedY = subjectY + (2 * SUBJECT_Y_FRACTION - 1) * half;

    camera.position.set(
      framedX,
      framedY + distance * Math.sin(elevation),
      distance * Math.cos(elevation) + FAIRWAY_HALF_DEPTH,
    );
    camera.lookAt(framedX, framedY, 0);
  };

  const step = (dt: number) => {
    director.advance(dt);
    place();
  };

  const rig: CameraRig = {
    camera,
    bounds,
    director,
    tuning,
    viewWidth: frameWidth,
    viewHeight: frameHeight,

    setAspect(aspect: number) {
      camera.aspect = aspect;
      camera.fov = tuning.fov;
      camera.updateProjectionMatrix();
      place();
    },

    jumpTo(worldX: number, worldY: number) {
      restX = worldX;
      restY = worldY;
      const newHole = bounds.minX !== lastMinX || bounds.maxX !== lastMaxX || bounds.minY !== lastMinY;
      lastMinX = bounds.minX;
      lastMaxX = bounds.maxX;
      lastMinY = bounds.minY;

      if (newHole && tuning.introEnabled && Number.isFinite(bounds.maxX)) {
        rig.playIntro();
        return;
      }
      director.settle();
      director.snapTo(worldX, worldY);
      place();
    },

    playIntro() {
      // Start at the far (green) end of the hole and travel back to the tee.
      // Short, costs nothing, and it tells the player what they are about to
      // play before handing them the ball.
      const halfW = frameWidth() / 2;
      const fromX = Math.max(bounds.minX + halfW, bounds.maxX - halfW);
      director.playIntro(fromX, restY + INTRO_RISE, restX, restY);
      // Place immediately so the FIRST presented frame of a hole is already the
      // establishing shot, not one frame of the tee followed by a jump.
      place();
    },

    follow(worldX: number, worldY: number, dt: number) {
      externallyDriven = true;
      if (!director.busy) director.setSubject(worldX, worldY);
      step(dt);
    },

    trackBall(x, y, vx, vy, dt) {
      externallyDriven = true;
      director.trackBall(x, y, vx, vy);
      step(dt);
    },

    setAim: (power, dirX, dirY) => director.setAim(power, dirX, dirY),
    strike: (power, dirX, dirY) => director.strike(power, dirX, dirY),
    settleBall: (x, y) => director.settleBall(x, y),
    approachCup: (x, y) => director.approachCup(x, y),
    holeOut: (x, y) => director.holeOut(x, y),

    settle() {
      director.settle();
      place();
    },

    tick(dt: number) {
      if (externallyDriven) {
        externallyDriven = false;
        return;
      }
      step(dt);
    },

    mode: () => director.mode,

    focusDistance() {
      // The play plane is at z = 0 and the slab's front face at
      // z = +FAIRWAY_HALF_DEPTH. Focus on the front face: it fills the bottom
      // of frame and carries the most detail of any surface in the shot.
      return camera.position.z - FAIRWAY_HALF_DEPTH;
    },

    dispose() {
      RIGS.delete(rig);
    },
  };

  RIGS.add(rig);
  place();
  return rig;
}

/** Every live rig, for the post chain's debug surface. In practice there is one. */
export function cameraRigs(): CameraRig[] {
  return [...RIGS];
}

/**
 * The rig, without the array copy. `cameraRigs()[0]` is fine for a debug call
 * but this is read once per presented frame by the post chain, and allocating a
 * throwaway array 120 times a second is exactly the kind of thing that shows up
 * later as a GC sawtooth nobody can find.
 */
export function primaryCameraRig(): CameraRig | null {
  for (const rig of RIGS) return rig;
  return null;
}
