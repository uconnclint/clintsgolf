/**
 * harness.ts — `window.__golf`, the deterministic capture/debug API.
 *
 * The remaster is reviewed by automated critics that screenshot it. Screenshots
 * are only useful as evidence if they are reproducible, so the game exposes an
 * explicit control surface instead of leaving reviewers to catch whatever frame
 * rAF happened to produce. This is also the fastest manual debugging tool we have.
 *
 * Deliberately kept dependency-free and side-effect-light: it holds references
 * that the game supplies and does nothing on its own.
 */

export type CameraPreset = "tee" | "green" | "wide" | "orbit" | "follow";

export interface HarnessHooks {
  gotoHole: (globalIndex: number) => void;
  pause: () => void;
  resume: () => void;
  /** Advance simulated time by `seconds` with the loop stopped — deterministic. */
  step: (seconds: number) => void;
  camera: (preset: CameraPreset) => void;
  /**
   * Pin the animation clock so a capture is reproducible regardless of how many
   * frames were stepped before it. Call before capture(); see CRITIC_PROTOCOL.md.
   */
  setTime: (seconds: number) => void;
  /**
   * Show/hide a single layer by name. Isolating a layer is the only reliable way
   * to attribute an artefact to the system that actually produced it.
   */
  setLayerVisible: (name: string, visible: boolean) => void;
  hideHud: (hidden: boolean) => void;
  /** Snapshot of anything worth asserting on: hole index, ball state, fps, draw calls. */
  stats: () => Record<string, unknown>;
  /**
   * Render a fresh frame and write it to reference/captures/<name>.png via the
   * dev-server sink. Requires ?capture=1 (see CAPTURE_MODE in renderer.ts).
   * Resolves with the written path.
   */
  capture: (name: string) => Promise<string>;
}

export interface Harness extends HarnessHooks {
  /** Flips true after the first frame has actually been presented. */
  ready: boolean;
  /** Non-fatal problems worth failing a review over (shader warnings, missing textures). */
  warnings: string[];
}

declare global {
  interface Window {
    __golf?: Harness;
  }
}

export function installHarness(hooks: HarnessHooks): Harness {
  const harness: Harness = {
    ...hooks,
    ready: false,
    warnings: [],
  };
  window.__golf = harness;
  return harness;
}

/** Record a non-fatal issue. Reviewers treat a non-empty list as a defect. */
export function warn(message: string): void {
  const harness = window.__golf;
  if (harness && !harness.warnings.includes(message)) {
    harness.warnings.push(message);
    console.warn(`[golf] ${message}`);
  }
}
