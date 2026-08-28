/**
 * camera-director.ts — the cinematic state machine that sits on top of the rig.
 *
 * OWNER: camera / post workstream.
 *
 * The rig (camera.ts) knows how to FRAME a point. The director decides WHICH
 * point, how tightly, and how it should get there. Keeping them apart matters
 * because framing is geometry — lens, distance, clamping to the hole — and
 * direction is timing, and mixing the two produces a camera that is impossible
 * to retune without breaking the other half.
 *
 * EVERYTHING HERE IS FRAME-RATE INDEPENDENT. Two mechanisms, no others:
 *
 *  - `approach()`   exponential smoothing expressed as a per-second half-life.
 *  - `spring()`     the exact analytic solution for a critically damped spring.
 *                   Not a Euler step — a Euler spring with a stiffness high
 *                   enough to feel like a camera kick goes unstable somewhere
 *                   around 25 fps, which is precisely the framerate a school
 *                   Chromebook delivers.
 *
 * The loop is a fixed 120 Hz but `present()` is where this is ticked, so dt is
 * a real frame delta and can be anything. Hence the stability requirement.
 */

/** Per-second half-life smoothing. `t` is the fraction of the gap to close in one second. */
function approach(current: number, target: number, halfLife: number, dt: number): number {
  if (halfLife <= 0) return target;
  const k = 1 - Math.pow(0.5, dt / halfLife);
  return current + (target - current) * k;
}

/** Exact critically damped spring step. Unconditionally stable for any dt. */
function spring(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const d = x - target;
  const e = Math.exp(-omega * dt);
  const nx = target + (d + (v + omega * d) * dt) * e;
  const nv = (v - (v + omega * d) * omega * dt) * e;
  return [nx, nv];
}

const smootherstep = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
/**
 * Normalised impulse: zero at both ends, peaks at exactly 1.0 at u = 1/3.
 *
 * This exists because a critically damped spring CANNOT be made to overshoot
 * from a standing start — which is what the strike "snap through the rest
 * position" needs. Measured on the real rig: releasing the anticipation offset
 * (-0.54 units) into a spring with omega 9.5 and a +2.4 velocity impulse gave a
 * peak forward excursion of -0.018 units, i.e. it never crossed zero at all.
 * An explicit impulse curve gives a lunge whose peak, timing and duration are
 * all directly dialable instead of emerging from two coupled constants.
 */
const impulse = (u: number): number => (u <= 0 || u >= 1 ? 0 : 6.75 * u * (1 - u) * (1 - u));
const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export type DirectorMode = "idle" | "intro" | "aiming" | "flight" | "approach" | "holeout";

/** What the director hands back to the rig each frame. */
export interface DirectorFrame {
  /** Subject the rig should frame, in world units. */
  x: number;
  y: number;
  /** Multiplier on the framed view height. >1 is wider/further back. */
  dolly: number;
  /** Extra world-space offset on the framing point — kicks, anticipation, rise. */
  offsetX: number;
  offsetY: number;
  mode: DirectorMode;
}

/** Timings and magnitudes, all in one place so the whole feel can be retuned from here. */
const TUNING = {
  /** Establishing move: hold at the green, then travel back to the tee. */
  introHold: 0.28,
  introTravel: 1.62,
  introDolly: 1.2,
  introRise: 2.2,

  /** Anticipation as the player winds up. */
  aimDollyAtFullPower: 0.11,
  aimDriftAtFullPower: 1.15,
  aimHalfLife: 0.22,

  // --- the strike itself ---
  /** Release velocity fed into the kick spring — snaps the anticipation offset back. */
  strikeKick: 2.4,
  /** Forward lunge amplitude in world units at full power, on top of the release. */
  strikeWhip: 0.62,
  /** Lunge duration. Peaks a third of the way in, so ~0.11s after impact. */
  strikeWhipDuration: 0.32,
  strikeDollyPunch: 0.075,
  kickOmega: 9.5,
  dollyOmega: 11,

  /** Shot follow. */
  flightLeadSeconds: 0.17,
  flightLeadMax: 5.5,
  /**
   * Dolly-out per unit of ball speed. Deliberately gentle: the original 1/46
   * put every full shot straight onto the 34% cap, so every stroke in the game
   * pulled back by exactly the same amount and the effect read as the camera
   * breathing rather than as the shot being big. Physics tops out near 20
   * units/sec (max pull 170px x 5.9), so 1/85 with a 20% cap means a putt gets
   * nothing, a mid iron gets ~10% and only a full drive reaches the cap.
   */
  flightDollyPerSpeed: 1 / 85,
  flightDollyMax: 0.2,
  flightHalfLifeFast: 0.1,
  flightHalfLifeSlow: 0.28,

  /** Ease-in to the cup on a made putt. */
  approachDolly: 0.86,
  approachHalfLife: 0.5,

  /** Hole-out celebration. */
  holeOutPunch: 0.76,
  holeOutIn: 0.16,
  holeOutHold: 0.62,
  holeOutRelease: 1.05,
  holeOutRise: 0.5,
} as const;

export interface CameraDirector {
  readonly mode: DirectorMode;
  readonly frame: DirectorFrame;
  /** True while a scripted move owns the camera and gameplay input should not fight it. */
  readonly busy: boolean;
  advance: (dt: number) => void;
  playIntro: (fromX: number, fromY: number, toX: number, toY: number) => void;
  setSubject: (x: number, y: number) => void;
  snapTo: (x: number, y: number) => void;
  setAim: (power: number, dirX: number, dirY: number) => void;
  strike: (power: number, dirX: number, dirY: number) => void;
  trackBall: (x: number, y: number, vx: number, vy: number) => void;
  settleBall: (x: number, y: number) => void;
  approachCup: (x: number, y: number) => void;
  holeOut: (x: number, y: number) => void;
  /** Finish whatever is running instantly. Used by the deterministic capture harness. */
  settle: () => void;
}

export function createCameraDirector(): CameraDirector {
  const frame: DirectorFrame = { x: 0, y: 0, dolly: 1, offsetX: 0, offsetY: 0, mode: "idle" };

  let mode: DirectorMode = "idle";

  // Smoothed subject.
  let subjectX = 0;
  let subjectY = 0;
  let desiredX = 0;
  let desiredY = 0;
  let halfLife = 0.16;

  // Dolly is a spring so the pull-back at full power has weight instead of
  // arriving like a linear tween.
  let dolly = 1;
  let dollyVel = 0;
  let dollyTarget = 1;

  // Kick offsets, also sprung.
  let kickX = 0;
  let kickY = 0;
  let kickVelX = 0;
  let kickVelY = 0;

  // Slow drift, used for anticipation. Separate from the kick so a strike
  // during a wind-up does not cancel the wind-up's offset.
  let driftX = 0;
  let driftY = 0;
  let driftTargetX = 0;
  let driftTargetY = 0;

  // Strike lunge — an explicit impulse rather than spring state. See `impulse`.
  let whipClock = Infinity;
  let whipAmpX = 0;
  let whipAmpY = 0;

  // Scripted-move state.
  let clock = 0;
  let introFromX = 0;
  let introFromY = 0;
  let introToX = 0;
  let introToY = 0;
  let holeOutRise = 0;

  const resetTransient = () => {
    dollyTarget = 1;
    driftTargetX = 0;
    driftTargetY = 0;
  };

  const publish = () => {
    const whip = impulse(whipClock / TUNING.strikeWhipDuration);
    frame.x = subjectX;
    frame.y = subjectY;
    frame.dolly = dolly;
    frame.offsetX = kickX + driftX + whipAmpX * whip;
    frame.offsetY = kickY + driftY + holeOutRise + whipAmpY * whip;
    frame.mode = mode;
  };

  const advance = (dt: number) => {
    if (dt <= 0) {
      publish();
      return;
    }
    clock += dt;
    if (whipClock < TUNING.strikeWhipDuration) whipClock += dt;

    if (mode === "intro") {
      const travelT = clamp((clock - TUNING.introHold) / TUNING.introTravel, 0, 1);
      // smootherstep for the travel: zero velocity at BOTH ends. An ease-out
      // alone starts the establishing move with a lurch, which reads as a cut.
      const e = smootherstep(travelT);
      desiredX = introFromX + (introToX - introFromX) * e;
      desiredY = introFromY + (introToY - introFromY) * e;
      subjectX = desiredX;
      subjectY = desiredY;
      dollyTarget = 1 + (TUNING.introDolly - 1) * (1 - easeOutCubic(travelT));
      if (travelT >= 1) {
        mode = "idle";
        resetTransient();
      }
    } else if (mode === "holeout") {
      const t = clock;
      if (t < TUNING.holeOutIn) {
        const e = easeOutCubic(t / TUNING.holeOutIn);
        dollyTarget = 1 + (TUNING.holeOutPunch - 1) * e;
        holeOutRise = TUNING.holeOutRise * e;
      } else if (t < TUNING.holeOutIn + TUNING.holeOutHold) {
        dollyTarget = TUNING.holeOutPunch;
        holeOutRise = TUNING.holeOutRise;
      } else {
        const e = clamp((t - TUNING.holeOutIn - TUNING.holeOutHold) / TUNING.holeOutRelease, 0, 1);
        const s = smootherstep(e);
        dollyTarget = TUNING.holeOutPunch + (1 - TUNING.holeOutPunch) * s;
        holeOutRise = TUNING.holeOutRise * (1 - s);
        if (e >= 1) {
          mode = "idle";
          resetTransient();
        }
      }
    }

    if (mode !== "intro") {
      subjectX = approach(subjectX, desiredX, halfLife, dt);
      subjectY = approach(subjectY, desiredY, halfLife, dt);
    }

    [dolly, dollyVel] = spring(dolly, dollyVel, dollyTarget, TUNING.dollyOmega, dt);
    [kickX, kickVelX] = spring(kickX, kickVelX, 0, TUNING.kickOmega, dt);
    [kickY, kickVelY] = spring(kickY, kickVelY, 0, TUNING.kickOmega, dt);
    driftX = approach(driftX, driftTargetX, TUNING.aimHalfLife, dt);
    driftY = approach(driftY, driftTargetY, TUNING.aimHalfLife, dt);

    publish();
  };

  const settle = () => {
    if (mode === "intro") {
      desiredX = introToX;
      desiredY = introToY;
    }
    mode = "idle";
    clock = 0;
    resetTransient();
    subjectX = desiredX;
    subjectY = desiredY;
    dolly = 1;
    dollyVel = 0;
    kickX = kickY = kickVelX = kickVelY = 0;
    driftX = driftY = 0;
    holeOutRise = 0;
    whipClock = Infinity;
    whipAmpX = whipAmpY = 0;
    halfLife = 0.16;
    publish();
  };

  publish();

  return {
    get mode() {
      return mode;
    },
    get frame() {
      return frame;
    },
    get busy() {
      return mode === "intro" || mode === "holeout";
    },
    advance,
    settle,
    playIntro(fromX, fromY, toX, toY) {
      mode = "intro";
      clock = 0;
      introFromX = fromX;
      introFromY = fromY;
      introToX = toX;
      introToY = toY;
      desiredX = toX;
      desiredY = toY;
      subjectX = fromX;
      subjectY = fromY;
      dolly = TUNING.introDolly;
      dollyVel = 0;
      dollyTarget = TUNING.introDolly;
      kickX = kickY = kickVelX = kickVelY = 0;
      driftX = driftY = 0;
      holeOutRise = 0;
      whipClock = Infinity;
      whipAmpX = whipAmpY = 0;
      halfLife = 0.16;
      publish();
    },
    setSubject(x, y) {
      desiredX = x;
      desiredY = y;
    },
    snapTo(x, y) {
      desiredX = x;
      desiredY = y;
      subjectX = x;
      subjectY = y;
      publish();
    },
    setAim(power, dirX, dirY) {
      if (mode === "intro" || mode === "holeout") return;
      mode = "aiming";
      const p = clamp(power, 0, 1);
      // Pull back as power builds — the frame opens up for the shot that is
      // coming — and drift AGAINST the aim direction. That backwards drift is
      // textbook anticipation: the camera loads in the opposite direction to
      // the motion it is about to follow.
      dollyTarget = 1 + TUNING.aimDollyAtFullPower * p;
      const len = Math.hypot(dirX, dirY) || 1;
      driftTargetX = (-dirX / len) * TUNING.aimDriftAtFullPower * p;
      driftTargetY = (-dirY / len) * TUNING.aimDriftAtFullPower * p * 0.45;
    },
    strike(power, dirX, dirY) {
      const p = clamp(power, 0, 1);
      const len = Math.hypot(dirX, dirY) || 1;
      mode = "flight";
      // Release the anticipation instantly and convert it into velocity on the
      // kick spring, so the camera snaps THROUGH the rest position rather than
      // easing back to it. That overshoot is what makes a strike feel struck.
      kickX += driftX;
      kickY += driftY;
      driftX = driftY = driftTargetX = driftTargetY = 0;
      kickVelX += (dirX / len) * TUNING.strikeKick * p;
      kickVelY += (dirY / len) * TUNING.strikeKick * p * 0.5;
      // The lunge itself. Separate from the release above so that a putt (which
      // has almost no anticipation to release) still gets a proportional punch.
      whipClock = 0;
      whipAmpX = (dirX / len) * TUNING.strikeWhip * p;
      whipAmpY = (dirY / len) * TUNING.strikeWhip * p * 0.4;
      dolly -= TUNING.strikeDollyPunch * p;
      dollyTarget = 1;
      halfLife = TUNING.flightHalfLifeFast;
    },
    trackBall(x, y, vx, vy) {
      if (mode === "intro" || mode === "holeout") return;
      if (mode !== "approach") mode = "flight";
      const speed = Math.hypot(vx, vy);
      // Lead the ball by where it will be in a sixth of a second, capped so a
      // rocketing drive does not throw the ball off the back of frame. Leading
      // rather than chasing is the difference between "I can see where this is
      // going" and motion sickness.
      let leadX = vx * TUNING.flightLeadSeconds;
      let leadY = vy * TUNING.flightLeadSeconds * 0.6;
      const leadLen = Math.hypot(leadX, leadY);
      if (leadLen > TUNING.flightLeadMax) {
        leadX *= TUNING.flightLeadMax / leadLen;
        leadY *= TUNING.flightLeadMax / leadLen;
      }
      desiredX = x + leadX;
      desiredY = y + leadY;
      if (mode === "flight") {
        dollyTarget = 1 + Math.min(speed * TUNING.flightDollyPerSpeed, TUNING.flightDollyMax);
        // Tight tracking while it is moving, loose once it is trickling, so the
        // last few centimetres of roll do not make the whole frame twitch.
        const blend = clamp(speed / 26, 0, 1);
        halfLife = TUNING.flightHalfLifeSlow + (TUNING.flightHalfLifeFast - TUNING.flightHalfLifeSlow) * blend;
      }
    },
    settleBall(x, y) {
      if (mode === "intro" || mode === "holeout") return;
      mode = "idle";
      desiredX = x;
      desiredY = y;
      halfLife = 0.3;
      resetTransient();
    },
    approachCup(x, y) {
      if (mode === "intro" || mode === "holeout") return;
      mode = "approach";
      desiredX = x;
      desiredY = y;
      dollyTarget = TUNING.approachDolly;
      halfLife = TUNING.approachHalfLife;
    },
    holeOut(x, y) {
      mode = "holeout";
      clock = 0;
      desiredX = x;
      desiredY = y;
      halfLife = 0.14;
      driftTargetX = 0;
      driftTargetY = 0;
    },
  };
}
