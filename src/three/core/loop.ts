/**
 * loop.ts — fixed-timestep game loop.
 *
 * Golf is decided by millimetres: whether a ball creeps over a lip or rolls back
 * is a physics-determinism question. A variable timestep makes that outcome
 * depend on the player's framerate, which is both unfair and untestable. So
 * physics runs at a fixed rate and rendering interpolates between the two most
 * recent physics states.
 */

/** Physics ticks per second. 120 keeps thin-lip collisions honest. */
export const PHYSICS_HZ = 120;
const FIXED_DT = 1 / PHYSICS_HZ;
/**
 * Cap on catch-up work per frame. Without this, a backgrounded tab returning to
 * focus tries to simulate the whole gap at once and locks the main thread —
 * the "spiral of death".
 */
const MAX_SUBSTEPS = 8;

export interface LoopHandlers {
  /** Fixed-rate simulation. `dt` is always exactly FIXED_DT. */
  update: (dt: number) => void;
  /** Render. `alpha` is the 0..1 blend between the previous and current state. */
  render: (alpha: number) => void;
}

export interface Loop {
  start: () => void;
  stop: () => void;
  /** Advance deterministically by `seconds` without waiting for rAF — used by the capture harness. */
  step: (seconds: number) => void;
  readonly running: boolean;
  /** Seconds of simulated time since start. Deterministic; safe to drive animation from. */
  readonly elapsed: number;
  /**
   * Force the animation clock to an absolute value.
   *
   * Everything time-driven — waves, cloud drift, ice sheen — reads `elapsed`,
   * which normally only accumulates. That makes a capture depend on how many
   * frames happened to be stepped before it, so two review rounds that stepped
   * different numbers of holes are not comparable and a genuinely neutral change
   * looks like a regression. Pinning the clock makes captures reproducible.
   *
   * Simulation-only: does not rewind physics or camera state.
   */
  setTime: (seconds: number) => void;
}

export function createLoop({ update, render }: LoopHandlers): Loop {
  let rafId = 0;
  let running = false;
  let lastMs = 0;
  let accumulator = 0;
  let elapsed = 0;

  const advance = (frameSeconds: number) => {
    accumulator += frameSeconds;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      update(FIXED_DT);
      elapsed += FIXED_DT;
      accumulator -= FIXED_DT;
      steps += 1;
    }
    // Whatever we could not simulate is discarded rather than banked, so a long
    // stall shows up as a small skip instead of a burst of fast-forward.
    if (steps >= MAX_SUBSTEPS) accumulator = 0;
    render(accumulator / FIXED_DT);
  };

  const tick = (nowMs: number) => {
    if (!running) return;
    rafId = requestAnimationFrame(tick);
    // Clamp the frame delta: a tab restored after minutes must not deliver a
    // multi-second dt to the integrator.
    const frameSeconds = Math.min((nowMs - lastMs) / 1000, 0.25);
    lastMs = nowMs;
    advance(frameSeconds);
  };

  return {
    start() {
      if (running) return;
      running = true;
      lastMs = performance.now();
      accumulator = 0;
      rafId = requestAnimationFrame(tick);
    },
    stop() {
      running = false;
      cancelAnimationFrame(rafId);
    },
    step(seconds: number) {
      advance(seconds);
    },
    get running() {
      return running;
    },
    get elapsed() {
      return elapsed;
    },
    setTime(seconds: number) {
      elapsed = seconds;
      accumulator = 0;
    },
  };
}
