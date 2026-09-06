/**
 * renderer.ts — WebGLRenderer bootstrap for the Three.js remaster.
 *
 * Two things here are load-bearing and easy to regress:
 *
 * 1. **Never size from `innerWidth`.** The embedded preview reports
 *    `window.innerWidth === 0` in some launch paths. A canvas that boots 0px wide
 *    throws `Framebuffer status: Incomplete Attachment` and the WebGL context is
 *    dead for the lifetime of the page — a permanently black screen that looks
 *    like an art bug. We measure the container and clamp to a sane floor.
 *
 * 2. **Colour pipeline is set once, here.** ACES tone mapping + sRGB output are
 *    what separate "flat WebGL demo" from a graded, filmic image. Material code
 *    downstream assumes linear-space colour inputs because of this.
 */
import * as THREE from "three";

/** Below this the context is not worth creating — see note 1 above. */
const MIN_DIMENSION = 64;
const FALLBACK_SIZE = { width: 1280, height: 720 };

/** Set by ?capture=1. Enables frame read-back for the automated review harness. */
export const CAPTURE_MODE =
  typeof location !== "undefined" && new URLSearchParams(location.search).has("capture");

export interface RenderTarget {
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  /** Current drawing-buffer size in CSS pixels. */
  size: { width: number; height: number };
  /** Re-measures the host and resizes. Safe to call every frame. */
  resize: () => boolean;
  dispose: () => void;
}

/**
 * Measure a host element, falling back to a usable size rather than ever
 * returning zero. Returns CSS pixels.
 */
export function measureHost(host: HTMLElement): { width: number; height: number } {
  const rect = host.getBoundingClientRect();
  // clientWidth and the bounding rect disagree in the preview harness; take the
  // most optimistic non-zero reading rather than trusting either one alone.
  const width = Math.max(rect.width, host.clientWidth, 0);
  const height = Math.max(rect.height, host.clientHeight, 0);
  if (width < MIN_DIMENSION || height < MIN_DIMENSION) return { ...FALLBACK_SIZE };
  return { width: Math.round(width), height: Math.round(height) };
}

export function createRenderer(host: HTMLElement): RenderTarget {
  const initial = measureHost(host);

  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = "none";

  const renderer = new THREE.WebGLRenderer({
    canvas,
    // Antialiasing is handled by the post chain's own 4x MSAA render target, not
    // here. This flag only affects the DEFAULT framebuffer, and the scene is
    // never drawn to it — the only thing that reaches the canvas is a fullscreen
    // quad, which has no interior edges to alias. Leaving it true allocated a
    // multisampled default framebuffer that was never resolved from.
    antialias: false,
    alpha: false,
    // The default 'default' hint lets some machines pick the integrated GPU and
    // silently halve the framerate on the shadow-heavy scenes.
    powerPreference: "high-performance",
    // Reading the frame back with toBlob() requires the drawing buffer to
    // survive compositing, which costs real bandwidth. It is therefore opt-in
    // via ?capture=1 and off for every player.
    preserveDrawingBuffer: CAPTURE_MODE,
  });

  renderer.setSize(initial.width, initial.height, false);
  // Retina is worth it up to 2x; beyond that it is pure cost on a device that is
  // usually a Chromebook or an iPad.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Tone mapping is done by the post chain (core/post.ts), not here. Three
  // compiles materials with NoToneMapping whenever the render target is not the
  // canvas, so setting a curve on the renderer while rendering through a
  // composer is dead code that only misleads the next reader. The shipped curve
  // is `punch` in post.ts — ACES was measured to strip ~25% of the saturation
  // off this game's deliberately bold palette.
  renderer.toneMapping = THREE.NoToneMapping;

  renderer.shadowMap.enabled = true;
  // PCF, not PCFSoft. three 0.185 deprecated PCFSoftShadowMap and silently
  // downgrades it to PCFShadowMap on the first shadow render, warning once —
  // which means the shadows were never actually soft, and every bias and
  // frustum value in sky.ts was tuned against PCF without anyone realising.
  // Setting it explicitly is therefore a visual no-op and removes the warning.
  // Switching to VSMShadowMap would give genuinely soft shadows but needs its
  // own bias tuning, so it is a deliberate change, not a drop-in.
  renderer.shadowMap.type = THREE.PCFShadowMap;

  host.appendChild(canvas);

  const size = { ...initial };

  const resize = (): boolean => {
    const next = measureHost(host);
    if (next.width === size.width && next.height === size.height) return false;
    size.width = next.width;
    size.height = next.height;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(size.width, size.height, false);
    return true;
  };

  // A ResizeObserver catches layout changes that never fire a window resize —
  // split-view, embedded previews, the on-screen keyboard on iPad.
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => resize());
    observer.observe(host);
  }
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);

  const dispose = () => {
    observer?.disconnect();
    window.removeEventListener("resize", resize);
    window.removeEventListener("orientationchange", resize);
    renderer.dispose();
    canvas.remove();
  };

  return { renderer, canvas, size, resize, dispose };
}
