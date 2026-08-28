/**
 * input.ts — pointer, touch and keyboard for the shot.
 *
 * This ships to iPads and Chromebooks, so touch is not an afterthought and
 * keyboard is not optional.
 *
 * Three details are load-bearing and were all learned the hard way in the 2D
 * game (main.ts:784-881), so they are reproduced here:
 *
 *  1. **One gesture surface serves two verbs.** A pointerdown within 76 px of
 *     the ball starts an aim; anywhere else starts a camera pan. Small fingers
 *     on a small ball need that grab radius, and a separate "pan mode" button
 *     would be one more thing for a six-year-old to get wrong.
 *  2. **The drag is tracked on `window`, not the canvas.** A child dragging a
 *     slingshot will absolutely drag off the edge of the canvas; if the release
 *     is missed there the ball never launches and the game looks broken.
 *  3. **`blur` cancels the drag with no stroke.** Alt-tabbing mid-pull must not
 *     cost a shot.
 *
 * Screen -> pixel-space conversion is a real raycast onto the z = 0 play plane,
 * not an approximation, so aim stays exact at any aspect ratio or zoom.
 */
import * as THREE from "three";
import { worldToPxX, worldToPxY } from "../world/coords";

export interface PointerPx {
  /** Level-space pixel coordinates (+y DOWN), the space physics runs in. */
  x: number;
  y: number;
  /** Raw CSS pixel position, for pan deltas that must not depend on the camera. */
  clientX: number;
  clientY: number;
}

export interface InputHandlers {
  /** True if a pointerdown here should begin an aim rather than a pan. */
  wantsAim: (point: PointerPx) => boolean;
  onAimStart: (point: PointerPx) => void;
  onAimMove: (point: PointerPx) => void;
  onAimEnd: (point: PointerPx) => void;
  onAimCancel: () => void;
  onPanStart: (point: PointerPx) => void;
  /** CSS-pixel drag distance since pan start. Positive = dragged right. */
  onPanMove: (clientDeltaX: number) => void;
  onPanEnd: () => void;
  /** Wheel / arrow-key pan, in LEVEL pixels. */
  onPanBy: (levelPixels: number) => void;
  /** Keyboard aim: adjust launch elevation, in degrees. */
  onAimAngle: (deltaDegrees: number) => void;
  /** Keyboard aim: adjust power, 0..1. */
  onAimPower: (delta: number) => void;
  /** Keyboard: take the shot. */
  onKeyShoot: () => void;
  onRestart: () => void;
  onNextHole: () => void;
  onPrevHole: () => void;
}

export interface InputBinding {
  dispose: () => void;
}

/** main.ts:658-659 — one arrow-key press pans this far. */
const KEY_PAN_PIXELS = 160;
const KEY_ANGLE_STEP = 2;
const KEY_POWER_STEP = 0.05;

export function createInput(
  canvas: HTMLCanvasElement,
  camera: THREE.PerspectiveCamera,
  handlers: InputHandlers,
): InputBinding {
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hit = new THREE.Vector3();
  const ndc = new THREE.Vector2();

  let mode: "idle" | "aim" | "pan" = "idle";
  let activePointerId: number | undefined;
  let panStartClientX = 0;

  const toPx = (clientX: number, clientY: number): PointerPx | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return { x: worldToPxX(hit.x), y: worldToPxY(hit.y), clientX, clientY };
  };

  const endGesture = () => {
    mode = "idle";
    activePointerId = undefined;
  };

  const onPointerDown = (event: PointerEvent) => {
    if (mode !== "idle") return;
    const point = toPx(event.clientX, event.clientY);
    if (!point) return;
    activePointerId = event.pointerId;
    // Keep receiving move/up even if the finger leaves the canvas. This throws
    // NotFoundError if the id is not an active pointer — which happens for
    // synthesised events and, more importantly, if the browser has already
    // retargeted the pointer. It must never take the shot down with it: the
    // window-level fallbacks below cover exactly this case.
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      /* capture is an optimisation, not a requirement */
    }
    if (handlers.wantsAim(point)) {
      mode = "aim";
      handlers.onAimStart(point);
    } else {
      mode = "pan";
      panStartClientX = event.clientX;
      handlers.onPanStart(point);
    }
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (mode === "idle") return;
    if (activePointerId !== undefined && event.pointerId !== activePointerId) return;
    if (mode === "aim") {
      const point = toPx(event.clientX, event.clientY);
      if (point) handlers.onAimMove(point);
    } else {
      handlers.onPanMove(event.clientX - panStartClientX);
    }
  };

  const onPointerUp = (event: PointerEvent) => {
    if (mode === "idle") return;
    if (activePointerId !== undefined && event.pointerId !== activePointerId) return;
    if (mode === "aim") {
      const point = toPx(event.clientX, event.clientY);
      if (point) handlers.onAimEnd(point);
      else handlers.onAimCancel();
    } else {
      handlers.onPanEnd();
    }
    endGesture();
  };

  const onPointerCancel = () => {
    if (mode === "aim") handlers.onAimCancel();
    else if (mode === "pan") handlers.onPanEnd();
    endGesture();
  };

  const onBlur = () => onPointerCancel();

  const onWheel = (event: WheelEvent) => {
    const delta = event.deltaX || event.deltaY;
    if (Math.abs(delta) < 1) return;
    handlers.onPanBy(delta);
    event.preventDefault();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    // Never steal keys from a focused control (the HUD's selects, for instance).
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    switch (event.key) {
      case "ArrowLeft":
        handlers.onPanBy(-KEY_PAN_PIXELS);
        break;
      case "ArrowRight":
        handlers.onPanBy(KEY_PAN_PIXELS);
        break;
      // Keyboard aiming. The 2D game had none — a child who cannot use a
      // trackpad simply could not play — so elevation and power get their own
      // keys rather than overloading the pan arrows the teacher guide documents.
      case "ArrowUp":
        handlers.onAimAngle(KEY_ANGLE_STEP);
        break;
      case "ArrowDown":
        handlers.onAimAngle(-KEY_ANGLE_STEP);
        break;
      case "=":
      case "+":
      case ".":
      case ">":
        handlers.onAimPower(KEY_POWER_STEP);
        break;
      case "-":
      case "_":
      case ",":
      case "<":
        handlers.onAimPower(-KEY_POWER_STEP);
        break;
      case " ":
      case "Enter":
        handlers.onKeyShoot();
        break;
      case "Escape":
        handlers.onAimCancel();
        break;
      case "r":
      case "R":
        handlers.onRestart();
        break;
      case "n":
      case "N":
        handlers.onNextHole();
        break;
      case "p":
      case "P":
        handlers.onPrevHole();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  // Belt and braces: pointer capture handles the common case, these catch a
  // release that arrives after the capture was broken (iPad gesture recognisers
  // do this).
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);
  window.addEventListener("blur", onBlur);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKeyDown);

  return {
    dispose() {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
    },
  };
}
