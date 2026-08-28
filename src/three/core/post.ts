/**
 * post.ts — the effect composer.
 *
 * OWNER: camera / post workstream.
 *
 * main.ts calls `present()` once per frame instead of `renderer.render()`, so
 * the whole chain lives behind this one function and no other file changes.
 * The signature of `createPost` / `PostChain` is fixed by that contract.
 *
 * ---------------------------------------------------------------------------
 * THE CHAIN
 *
 *   scene  ->  [MSAA 4x half-float target]
 *          ->  GRADE      (1 pass: exposure, vignette, tone map, white balance,
 *                          lift/gain, contrast, vibrance, sRGB encode)
 *          ->  canvas
 *
 * ONE draw of post on top of the scene draw, and it is ALU-bound rather than
 * bandwidth-bound. This chain used to have seven; DOF and bloom were both
 * measured out of it in round 2. See "WHAT WAS REMOVED, AND THE MEASUREMENTS"
 * below — that section is the most useful thing in this file and should be read
 * before anyone adds a blur back.
 *
 * ---------------------------------------------------------------------------
 * WHAT WAS REMOVED, AND THE MEASUREMENTS
 *
 * Two independent critics scored our frames against the 2D reference and both
 * named post-processing as active damage. They were right on every count. The
 * A/B harness at the bottom of this file was used to check each claim against
 * captures from the same running build.
 *
 * --- DEPTH OF FIELD: DELETED ------------------------------------------------
 *
 * ROOT CAUSE OF THE STREAKING AND GHOSTING — and this is the part worth
 * keeping, because the same bug class will reappear in any future blur:
 *
 *   The gather kernel was catastrophically undersampled for the radius it was
 *   asked to cover. Twelve taps on two hexagonal rings, at a maximum circle of
 *   confusion of 7.5 CSS px = **15 device px** on a 2x display. Adjacent taps on
 *   a hexagonal ring of radius R are R apart (chord = 2R sin 30 deg = R), so at
 *   R = 15 the kernel was twelve delta functions spaced 15 px apart — not a
 *   disc. The scene's backdrop is built from flat silhouettes carrying 2-4 px
 *   pale rim-light lines. A 12-delta kernel does not *smear* a 3 px line, it
 *   *replicates* it: twelve offset ghost copies, and because the CoC ramps
 *   smoothly with depth the copies sweep into the arcs and combs that were
 *   reported as "horizontal white streaking" and "ghosted semi-transparent
 *   conifers". Sample density was 12 taps over a 707 px^2 disc = 0.017 taps/px^2.
 *
 *   Proven, not assumed, by holding the tap count at 12 and sweeping the radius
 *   (hole 85, tee, same frame, `dofr:`):
 *
 *       radius (device px)    ghosting        edge energy lost @2560   @200px
 *        4                    none            2.6%                     0.2%
 *        8                    visible         6.2%                     1.4%
 *       15  (shipped)         severe          7.9%                     4.4%
 *       30                    catastrophic    8.9%                     9.3%
 *
 *   Ghost onset tracks the radius exactly while the tap count is fixed. That is
 *   the signature of kernel undersampling and of nothing else. The "leak guard"
 *   in the tap weight was a secondary offender — a hard `tapCoc >= coc` branch
 *   puts a discontinuity in the weight field, which rings on its own — but it
 *   was not the cause.
 *
 * WHY IT WAS NOT WORTH FIXING. Fixing the sampling is easy (downsample, blur,
 * lerp by CoC). It would not have helped, because the effect fails a second,
 * structural test that no amount of sampling quality addresses:
 *
 *   1. THE 200 px THUMBNAIL GATE IS UNSATISFIABLE. To be *visible* at 200 px a
 *      blur must be >= 1 px there, i.e. >= 12.8 device px at 2560 — which is
 *      exactly the radius that destroys the silhouettes. A blur small enough to
 *      preserve them (4 device px) moves 0.2% of the thumbnail: nothing. There
 *      is no radius that is both artifact-free and worth having.
 *   2. IT INVERTS THE CUE IT EXISTS TO PROVIDE. A fixed-pixel blur is
 *      scale-invariant, but *legibility* is not: 15 px annihilates a 40 px
 *      conifer and barely dents a 700 px building. On hole 65 that is literally
 *      what happens — the furthest large object reads as the sharpest thing in
 *      the frame while the nearer treeline dissolves. The cue delivered is
 *      "big = sharp", not "near = sharp".
 *   3. IT SPENDS THE BUDGET ON THE INFORMATION WE MOST NEED. This art direction
 *      carries its depth in distant flat silhouettes. Averaged over 14 frames
 *      (7 holes x 2 presets) DOF removed 6.2% of full-resolution edge energy and
 *      3.6% at 200 px, so the damage is low-frequency and survives downscaling.
 *
 * Depth staging now comes from value and saturation in-material, which is where
 * the reference gets it and where it costs nothing.
 *
 * --- BLOOM: DELETED ---------------------------------------------------------
 *
 * The previous owner measured that at threshold 1.05 the A/B pair was
 * indistinguishable and shipped 0.95. That measurement was true when it was
 * taken and is no longer: the world got brighter. Re-measured (4 holes, tee,
 * strength 0.85, deltas in 8-bit levels against bloom off):
 *
 *   threshold   sky saturation lost   whole-frame delta   same delta @200px
 *   0.95 (ship)      9.6 - 16.3%           0.8 - 1.3           0.8 - 1.3
 *   1.25             2.0 -  3.7%           0.14 - 0.28         0.14 - 0.28
 *   1.60             0.0 -  0.1%           0.003 - 0.007       0.003 - 0.007
 *
 * Two things fall out of that table and they kill the pass between them.
 *
 *   1. AT 1.60 IT IS A MEASURED NO-OP. Nothing in a built hole is above 1.60 in
 *      scene-referred linear. Pushed to 8x strength to see what it fires on at
 *      all, the answer is: the upper sky, a rim on the water, and a little on
 *      the ball. There is no specular HDR content in this scene to bloom —
 *      everything is authored flat colour sitting just under display white.
 *      A pass with nothing legitimate to do is not a pass, it is five draws.
 *   2. AT 0.95 THE ONLY THING IT FINDS IS THE SKY, AND IT WASHES IT OUT. It
 *      removed 9.6-16.3% of the saturation of the top quarter of the frame
 *      (worst on Antarctica, the hole least able to afford it). Note that the
 *      whole-frame delta is *identical* before and after downscaling to 200 px
 *      — the effect is entirely low-frequency. That is the definition of haze,
 *      not of a glint, and it is why our frames turned to mud in a store grid.
 *
 * The clinching argument is one this file already made in another context: ACES
 * was rejected here for stripping ~25% of the saturation out of this palette.
 * Bloom at the shipped threshold was stripping 10-16% out of the sky. Same
 * crime, one pass earlier.
 *
 * IF A SUN DISC IS EVER ADDED (fix list item 8), it is the one element that
 * would justify bringing bloom back — but bring it back thresholded above the
 * sky, i.e. >= 1.6 as measured here, and re-run the 200 px gate. Do not restore
 * 0.95.
 *
 * --- WHAT THE TWO DELETIONS COST ---------------------------------------------
 *
 * Both passes re-run in isolation on an offscreen context at three resolutions,
 * 200-300 iterations each, forced to sync with a readPixels:
 *
 *      resolution     old chain     new chain     saved
 *      1280x800        0.163 ms      0.033 ms     0.130 ms
 *      2560x1600       0.605 ms      0.110 ms     0.495 ms
 *      3840x2160       1.248 ms      0.213 ms     1.035 ms
 *
 * The saving is 0.12-0.13 ms per megapixel at every resolution, which is what
 * confirms it is real fill-bound work rather than measurement noise. At our 2x
 * capture resolution the post chain is 5.5x cheaper and hands back 3% of a 60 Hz
 * frame; at 4K it hands back 6%. Six of the seven post draws are gone, along
 * with the full-resolution MSAA depth resolve, and roughly 70 MB of render
 * targets (a full-res half-float DOF buffer, a full-res depth texture, and the
 * four bloom pyramids).
 *
 * ---------------------------------------------------------------------------
 * THE GRADE — one structural fix, tuning still pending
 *
 * The look values in BASE_LOOK and CONTINENT_LOOKS are NOT retuned here. The
 * world's value staging is being rebuilt in-material right now and tuning a
 * grade against a moving palette is how you end up fighting it. They need one
 * more pass once that work settles.
 *
 * What WAS fixed is structural rather than a matter of taste, and it holds
 * whatever the palette becomes: the display-referred contrast and saturation
 * steps used to leave [0,1] and get hard-clamped at the very end. Measured on
 * the shipped look, that was destroying authored colour at both ends —
 * 98-100% of the sky had its blue channel pinned flat at 255, and 95% of hole
 * 110's soil band had blue crushed to exactly 0. See `fx/post-grade.ts` for the
 * gamut-safe contrast shoulder and saturation limiter that replaced them, and
 * for the before/after numbers.
 *
 * ---------------------------------------------------------------------------
 * TONE MAPPING — WHERE IT ACTUALLY HAPPENS NOW
 *
 * The scene renders into the half-float target, never to the canvas, and three
 * compiles materials with `NoToneMapping` whenever the render target is not the
 * canvas (WebGLPrograms.getParameters). So the scene always lands in the target
 * in scene-referred linear, exactly as post-processing wants it, and the tone
 * curve is chosen and applied by `fx/post-grade.ts`.
 *
 * That is not a workaround — it is the correct place for it, because a vignette
 * has to be applied before the tone curve to behave like an optical falloff
 * rather than grey corners. `renderer.ts` now correctly sets `NoToneMapping`,
 * so there is no longer a second, contradicting curve implied anywhere.
 *
 * (One thing left over in renderer.ts, for its owner, not for this file:
 * `antialias: true` on the WebGLRenderer is dead — it only affects the default
 * framebuffer, which the scene never draws to. Antialiasing comes from the
 * scene target's `samples: 4` below. Harmless, but misleading.)
 *
 * The curve that ships is `punch` (see post-grade.ts) at exposure 1.06. All four
 * curves were captured back to back on the same frame, and then measured
 * numerically on the authored palette swatches at this exposure:
 *
 *              sky #7ec8ff        lime #58ef26       soil #9b5a28
 *   ACES       #a7cfe3  -24% sat  #a1e05f  -27% sat  #ae5f23   +6% sat
 *   NEUTRAL    #73bcf2   +2% sat  #53ed17   +6% sat  #9b540a  +19% sat
 *   PUNCH      #7bc3f8   -0% sat  #59f126   +0% sat  #9f5d29   +0% sat
 *
 * ACES loses a quarter of the saturation of every bold colour in the game and
 * hue-rotates the sky toward lavender — it is a curve designed to tame exactly
 * the kind of image this art direction is built on. Neutral is the credible
 * runner-up but its black-point offset over-saturates mid-tones by 15-19% and
 * pushes soil's blue channel from 0x28 to 0x0a, which flattens the strata whose
 * whole design is closely-related warm values. Punch reproduces the palette to
 * within a rounding error and spends its entire budget on the highlight
 * shoulder, where it belongs.
 */
import * as THREE from "three";
import {
  createGradePass,
  resolveLook,
  NEUTRAL_LOOK,
  type GradeLook,
  type GradePass,
  type ToneMode,
} from "../fx/post-grade";
import { detectContinent } from "../fx/post-look";
import type { CourseLevel } from "../../levels";
import { cameraRigs, tickCameraRigs } from "../play/camera";

export interface PostChain {
  /** Draw one frame to the screen. Replaces renderer.render(). */
  present: () => void;
  /** Called when the drawing buffer changes size. */
  setSize: (width: number, height: number) => void;
  /**
   * Tell the chain which hole is loaded, so the per-continent grade is driven by
   * authored data instead of being inferred from the scene. Called by main.ts on
   * every hole change.
   */
  setLevel: (level: CourseLevel) => void;
  dispose: () => void;
}

/**
 * Global grade applied on every hole, before the continent's signature look is
 * layered on top. Every value here is a contrast-positive move — the reference
 * wins on bold clean colour and nothing in this chain is allowed to soften it.
 */
const BASE_LOOK: GradeLook = {
  ...NEUTRAL_LOOK,
  exposure: 1.06,
  // Contrast and saturation were both raised by a notch after an A/B against
  // the reference stills: the first pass at 1.09/1.08 was safe and slightly
  // limp, and the whole point of this art direction is bold clean colour. At
  // 1.14/1.12 the sky separates from the ranges, the ranges separate from the
  // treeline and the fairway separates from all three. Past ~1.25 the shadow
  // end of the soil strata starts collapsing into one value, which is the first
  // thing that goes.
  contrast: 1.14,
  saturation: 1.12,
  vibrance: 0.14,
  vignette: 0.3,
  vignetteRadius: 0.8,
};

const SETTINGS = {
  tone: "punch" as ToneMode,
  exposure: 1.06,
  /**
   * Hardware multisampling on the scene target. This matters MORE now that DOF
   * and bloom are gone, not less: with no blur anywhere in the chain, every
   * silhouette edge in the frame is a hard one, and long clean edges against
   * flat colour are exactly the case MSAA handles better and cheaper than any
   * post-process AA. It is baked into the target at construction, so it can only
   * be changed via `?golf=msaa:N` before the page loads.
   */
  msaa: 4,
  vignette: true,
  grade: true,
  continentGrade: true,
};

declare global {
  interface Window {
    /** Post-chain debug surface. Owned by the camera/post workstream. */
    __post?: {
      settings: typeof SETTINGS;
      set: (patch: Partial<typeof SETTINGS>) => typeof SETTINGS;
      tone: (mode: ToneMode) => void;
      /** Turn every effect off except the named one — the A/B harness. */
      only: (effect: "none" | "all" | "vignette" | "grade") => void;
      look: () => string | null;
      scene: () => THREE.Scene;
      /** Stamp the live post state into the corner of the page. Capture aid only. */
      badge: (on: boolean) => void;
      stats: () => Record<string, unknown>;
    };
    /** Camera debug surface. Owned by the camera/post workstream. */
    __cam?: Record<string, unknown>;
  }
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
): PostChain {
  // Capture overrides are read BEFORE anything is allocated, because `msaa` is
  // baked into the scene target at construction and cannot be toggled later.
  const overrides = readUrlOverrides();
  if (overrides.has("msaa")) SETTINGS.msaa = Number(overrides.get("msaa")) || 0;

  const bufferSize = renderer.getDrawingBufferSize(new THREE.Vector2());
  let width = Math.max(2, Math.floor(bufferSize.x));
  let height = Math.max(2, Math.floor(bufferSize.y));

  // Scene target. MSAA lives HERE rather than as an SMAA pass at the end:
  // the renderer's own `antialias: true` does nothing once we stop rendering to
  // the canvas, and this scene is all long clean silhouette edges — a grass
  // ribbon against a flat sky — which is precisely the case hardware
  // multisampling handles better and cheaper than any post-process AA.
  const sceneTarget = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples: SETTINGS.msaa,
  });
  sceneTarget.texture.generateMipmaps = false;
  // No pass reads depth any more (DOF was the only consumer), so there is no
  // depthTexture attached and three has nothing to resolve. Saying so
  // explicitly skips the per-frame multisample depth blit — a full-resolution
  // copy every frame that was pure waste the moment DOF came out. `depthBuffer`
  // stays true: the SCENE still needs to depth-test against itself.
  sceneTarget.resolveDepthBuffer = false;

  const grade: GradePass = createGradePass();

  let continent: string | null = null;

  /** Continent supplied by main.ts via setLevel(); takes priority over sniffing. */

  let declaredContinent: string | null = null;
  let lastLook: GradeLook = BASE_LOOK;
  let lastFrameMs = 0;

  /**
   * Live state stamped into the corner of the page, opt-in via
   * `__post.badge(true)`. Declared up here rather than beside the rest of the
   * debug surface because `applyLook()` refreshes it and runs during setup.
   */
  let badge: HTMLDivElement | null = null;
  const updateBadge = () => {
    if (!badge) return;
    const s = SETTINGS;
    badge.textContent =
      `tone:${s.tone} exp:${s.exposure.toFixed(2)} grade:${s.grade ? 1 : 0}` +
      `${s.continentGrade ? "/" + (continent ?? "none") : ""} vig:${s.vignette ? 1 : 0} ` +
      `msaa:${sceneTarget.samples} ` +
      `fov:${cameraRigs()[0]?.tuning.fov ?? "?"} elev:${cameraRigs()[0]?.tuning.elevation ?? "?"}`;
  };

  const applyLook = () => {
    // Three layers, outermost wins: neutral -> global base grade -> continent.
    let look: GradeLook = SETTINGS.grade ? { ...BASE_LOOK } : { ...NEUTRAL_LOOK };
    if (SETTINGS.grade && SETTINGS.continentGrade) look = resolveLook(continent, look);

    // Exposure and vignette are framing, not grading: they stay under their own
    // switches so that A/B-ing the grade alone does not also change how bright
    // or how composed the shot is.
    look.exposure = SETTINGS.exposure * look.exposureTrim;
    look.vignette = SETTINGS.vignette ? BASE_LOOK.vignette : 0;
    look.vignetteRadius = BASE_LOOK.vignetteRadius;

    lastLook = look;
    grade.setLook(look);
    grade.setTone(SETTINGS.tone);
    updateBadge();
  };

  const applySize = () => {
    sceneTarget.setSize(width, height);
    grade.setAspect(width / Math.max(1, height));
  };

  applySize();
  applyLook();

  // `renderer.info` resets itself on every `render()` call, so with a composer
  // in place `stats()` in main.ts would report the cost of the final grade quad
  // (one draw, one triangle) instead of the frame. Take manual control and
  // reset once per presented frame, so the numbers cover the scene AND the post
  // chain — which is the number anyone asking is actually after.
  renderer.info.autoReset = false;

  const present = () => {
    renderer.info.reset();

    // ---- camera integration -------------------------------------------------
    // The host loop has no per-frame camera hook (see play/camera.ts). This is
    // the one place that runs exactly once per presented frame, so the rig is
    // stepped here. Wall-clock delta, clamped: a backgrounded tab must not
    // deliver a two-second step to the cinematic state machine.
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const dt = lastFrameMs === 0 ? 1 / 60 : Math.min((now - lastFrameMs) / 1000, 1 / 15);
    lastFrameMs = now;
    tickCameraRigs(dt);

    // ---- per-hole grade ------------------------------------------------------
    // main.ts now pushes the level in via setLevel(), so `declaredContinent` is
    // authoritative. detectContinent() remains only as a fallback for the case
    // where a frame is presented before the first setLevel() call.
    const detected = declaredContinent ?? detectContinent(scene);
    if (detected !== continent) {
      continent = detected;
      applyLook();
    }

    // ---- scene ---------------------------------------------------------------
    renderer.setRenderTarget(sceneTarget);
    renderer.render(scene, camera);

    grade.setInputs(sceneTarget.texture);

    // ---- tone map + grade + vignette + sRGB ----------------------------------
    // Renders to `null`, i.e. the canvas, which also leaves the renderer bound
    // to the default framebuffer for whatever runs next.
    grade.quad.render(renderer, null);
  };

  const setSize = (cssWidth: number, cssHeight: number) => {
    const ratio = renderer.getPixelRatio();
    width = Math.max(2, Math.floor(cssWidth * ratio));
    height = Math.max(2, Math.floor(cssHeight * ratio));
    applySize();
  };

  const dispose = () => {
    renderer.info.autoReset = true;
    sceneTarget.dispose();
    grade.dispose();
    if (typeof window !== "undefined") {
      delete window.__post;
      delete window.__cam;
    }
  };

  // -------------------------------------------------------------------------
  // Debug surfaces. These exist so every claim in the report is backed by an
  // A/B capture taken from the same running build rather than by two builds
  // that might differ in some other way.
  //
  // The badge is the important one and it is not vanity: half a dozen
  // workstreams are hot-reloading this page while it is being photographed, and
  // a module reload silently resets these settings to their defaults. Stamping
  // the live state into the frame makes every capture self-verifying — if the
  // badge says `aces | grade:0` then that is what the pixels are, whatever
  // happened between the setup call and the shutter.
  // -------------------------------------------------------------------------
  if (typeof window !== "undefined") {
    window.__post = {
      settings: SETTINGS,
      set(patch) {
        Object.assign(SETTINGS, patch);
        applyLook();
        return SETTINGS;
      },
      tone(mode) {
        SETTINGS.tone = mode;
        applyLook();
      },
      only(effect) {
        SETTINGS.vignette = effect === "vignette" || effect === "all";
        SETTINGS.grade = effect === "grade" || effect === "all";
        applyLook();
      },
      look: () => continent,
      scene: () => scene,
      badge(on: boolean) {
        if (on && !badge) {
          badge = document.createElement("div");
          badge.style.cssText =
            "position:fixed;left:0;bottom:0;z-index:99999;font:11px/1.4 ui-monospace,monospace;" +
            "background:rgba(0,0,0,0.72);color:#7CFC5A;padding:3px 7px;pointer-events:none;white-space:pre;";
          document.body.appendChild(badge);
        } else if (!on && badge) {
          badge.remove();
          badge = null;
        }
        updateBadge();
      },
      stats: () => ({
        continent,
        tone: SETTINGS.tone,
        look: lastLook,
        buffer: { width, height, samples: sceneTarget.samples },
        pixelRatio: renderer.getPixelRatio(),
      }),
    };

    window.__cam = {
      rig: () => cameraRigs()[0],
      set(patch: Record<string, number | boolean>) {
        const rig = cameraRigs()[0];
        if (!rig) return null;
        Object.assign(rig.tuning, patch);
        rig.setAspect(camera.aspect);
        return rig.tuning;
      },
      settle: () => cameraRigs()[0]?.settle(),
      intro: () => cameraRigs()[0]?.playIntro(),
      /**
       * Advance the rig by an explicit delta. `present()` normally drives it off
       * the wall clock, which does not move while the capture harness is
       * stepping frames in a tight loop — so a cinematic move can never be
       * photographed mid-flight without this.
       */
      advance: (seconds: number) => cameraRigs()[0]?.tick(seconds),
      frame: () => {
        const d = cameraRigs()[0]?.director;
        return d ? { ...d.frame } : null;
      },
      aim: (power: number, dx = -1, dy = -0.6) => cameraRigs()[0]?.setAim(power, dx, dy),
      strike: (power: number, dx = 1, dy = 0.6) => cameraRigs()[0]?.strike(power, dx, dy),
      track: (x: number, y: number, vx: number, vy: number, dt = 1 / 60) =>
        cameraRigs()[0]?.trackBall(x, y, vx, vy, dt),
      holeOut: (x: number, y: number) => cameraRigs()[0]?.holeOut(x, y),
      state: () => {
        const rig = cameraRigs()[0];
        if (!rig) return null;
        return {
          mode: rig.mode(),
          tuning: { ...rig.tuning },
          position: rig.camera.position.toArray(),
          frameHeight: rig.viewHeight(),
          frameWidth: rig.viewWidth(),
          focus: rig.focusDistance(),
          bounds: { ...rig.bounds },
        };
      },
    };
  }

  // -------------------------------------------------------------------------
  // URL-driven capture state.
  //
  // Verification happens against a dev server that half a dozen workstreams are
  // editing at once, and every hot reload wipes anything set from the console
  // mid-session. Encoding the A/B state in the query string is the only form of
  // it that survives a reload, because vite reloads the same URL.
  //
  // Completely inert without the parameter. Example:
  //   /three.html?golf=hole:45,tone:aces,grade:0,vig:0,badge:1
  //
  // `dof:`, `dofr:`, `bloom:`, `bthr:` and friends were removed along with the
  // passes they drove. Unknown keys fall through `default: break`, so an old
  // capture URL carrying `dof:0,bloom:0` still loads — and still gets a frame
  // with no DOF and no bloom, which is now simply what the renderer does.
  // -------------------------------------------------------------------------
  applyUrlOverrides();

  return { present, setSize, setLevel, dispose };

  function setLevel(level: CourseLevel): void {
    declaredContinent = level.continent;
  }

  function applyUrlOverrides(): void {
    if (overrides.size === 0) return;

    const num = (v: string, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
    const bool = (v: string) => v !== "0" && v !== "false";
    let hole: number | null = null;
    let settleCamera = false;

    for (const [key, value] of overrides) {
      switch (key) {
        case "tone": SETTINGS.tone = value as ToneMode; break;
        case "exp": SETTINGS.exposure = num(value, SETTINGS.exposure); break;
        case "grade": SETTINGS.grade = bool(value); break;
        case "cgrade": SETTINGS.continentGrade = bool(value); break;
        case "vig": SETTINGS.vignette = bool(value); break;
        case "sat": BASE_LOOK.saturation = num(value, BASE_LOOK.saturation); break;
        case "con": BASE_LOOK.contrast = num(value, BASE_LOOK.contrast); break;
        case "fov": rigTuning("fov", num(value, 27)); break;
        case "elev": rigTuning("elevation", num(value, 7)); break;
        case "fh": rigTuning("frameHeight", num(value, 15.9)); break;
        case "intro": rigTuning("introEnabled", bool(value)); break;
        case "badge": if (bool(value)) window.__post?.badge(true); break;
        case "hud": if (!bool(value)) queueMicrotask(() => window.__golf?.hideHud(true)); break;
        case "hole": hole = num(value, 0); break;
        case "settle": settleCamera = bool(value); break;
        default: break;
      }
    }
    applyLook();

    // main.ts installs the harness after this function has already returned, so
    // anything that needs it has to wait one microtask.
    if (hole !== null || settleCamera) {
      const target = hole;
      queueMicrotask(() => {
        if (target !== null) window.__golf?.gotoHole(target);
        if (settleCamera) cameraRigs()[0]?.settle();
      });
    }
  }

  function rigTuning(key: "fov" | "elevation" | "frameHeight" | "introEnabled", value: number | boolean): void {
    const rig = cameraRigs()[0];
    if (!rig) return;
    (rig.tuning as Record<string, number | boolean>)[key] = value;
    rig.setAspect(camera.aspect);
  }
}

/**
 * Parse the `?golf=` capture parameter into a key/value map.
 *
 * Verification runs against a dev server that several workstreams are editing
 * at once, and every hot reload wipes anything set from the console. The query
 * string is the only carrier of A/B state that survives a reload, because vite
 * reloads the same URL. Entirely inert when the parameter is absent.
 *
 *   /three.html?golf=hole:45,tone:aces,grade:0,vig:0,badge:1
 *
 * Recognised keys: tone, exp, grade, cgrade, vig, sat, con, msaa, fov, elev,
 * fh, intro, badge, hud, hole, settle. Anything else is ignored.
 */
function readUrlOverrides(): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof window === "undefined" || !window.location) return map;
  const raw = new URLSearchParams(window.location.search).get("golf");
  if (!raw) return map;
  for (const entry of raw.split(",")) {
    if (!entry) continue;
    const [key, value = "1"] = entry.split(":");
    map.set(key.trim(), value.trim());
  }
  return map;
}
