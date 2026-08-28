/**
 * ball.ts — the golf ball.
 *
 * It is 0.26 world units across and on screen for the entire game, so it gets
 * more care per pixel than anything else in the scene. What that care buys
 * changed after Round 1, and the change is worth stating plainly:
 *
 *   The ball used to be a dimpled, clearcoated, physically-lit sphere. It was a
 *   far better looking golf ball than the reference's flat white circle, and a
 *   far worse one. Measured: 1.01:1, 1.46:1 and 2.06:1 luminance contrast
 *   against the fairway it was sitting on, against a 3:1 accessibility floor —
 *   because scene light re-tinted it in every biome and its lower hemisphere
 *   fell into shadow, taking half the silhouette with it. A flat white circle
 *   has no shading to lose. Realism cost the ball its silhouette, which is the
 *   most important silhouette in the game.
 *
 * So the ball is now unlit and THREE-valued: a fixed-shaded core, a hard dark
 * contour, and a near-white halo outside that — each of the two bands held at a
 * constant SCREEN thickness. `ball-look.ts` carries the full argument, including
 * the proof that no background luminance can take that combination below 4.49:1
 * (3.22:1 under a classroom-glare simulation), for either the white ball or the
 * polar cream one. Round 2 shipped only the first two bands and the cream ball
 * measured 2.89:1 under glare — under the accessibility floor. The halo is what
 * closed that, and it closed it by widening the assembly's value RANGE, not by
 * adding weight: see the note on CONTOUR_CSS_PX for the measurement showing that
 * a thicker dark ring, on its own, moves no contrast number at all.
 *
 * THE SHADOW IS A GAMEPLAY INSTRUMENT, NOT DECORATION. In a near-side-on view a
 * ball 3 units up and a ball 3 units downrange occupy almost the same pixels;
 * the only cue that separates them is what happens on the ground beneath. So the
 * shadow is deliberately NOT a flat disc lying on the fairway: the camera sits at
 * a 4-degree pitch, and a flat disc at that angle projects to about two pixels
 * tall — invisible, i.e. useless. Instead it is a camera-facing ellipse squashed
 * to 0.34 of its width, anchored to the terrain line directly under the ball and
 * pushed just in front of the slab so it is never clipped by it, with its screen
 * position matched to the ball's so there is no depth parallax. It tightens and
 * darkens on contact and widens and lightens with height — and it keeps a hard
 * edge throughout, because the edge is the thing being read. It used to be a
 * radial-gradient sprite, and a critic correctly noted that the pebbles lying
 * beside the ball had better-defined contact shadows than the ball did.
 */
import * as THREE from "three";
import { pxToWorldLength, FAIRWAY_HALF_DEPTH } from "../world/coords";
import type { ContinentId } from "../../levels";
import {
  ballTintFor,
  createBallLook,
  createContactShadowMaterial,
  type BallLook,
} from "./ball-look";

/** Matches BALL_RADIUS = 13 px in the original physics. Do not diverge. */
export const BALL_RADIUS_PX = 13;

/** Ball height (px above the surface) at which the shadow reaches full spread. */
const SHADOW_FADE_HEIGHT_PX = 300;
/** Speed (px/s) at which the trail reaches full intensity. Mirrors the reference's N(500). */
const TRAIL_FULL_SPEED = 500;
const TRAIL_SAMPLES = 34;

/**
 * Contour thickness, in CSS pixels, held constant as the camera dollies. A
 * contour measured in world units thins with distance, i.e. fails exactly when
 * the ball is smallest and hardest to find.
 *
 * WHY 4.2 AND NOT 2.8 — AND WHY THICKENING IT BUYS NO CONTRAST AT ALL.
 * At 2.8 the contour measured 5-6 device px on a 2560-wide capture, which is
 * **3 physical pixels** on a real 1366x768, 1x Chromebook (measured, not
 * extrapolated: forced devicePixelRatio to 1, resized to 1366x768, re-measured).
 * Three pixels is not a contour, it is an artifact of one.
 *
 * The important thing measured this round is what thickening does NOT do. Taking
 * the contour from 2.8 to 5.0 CSS px with no other change left the structural
 * floor at **3.95:1 normal / 2.89:1 under glare** on the polar ball — identical
 * to 2.8, to two decimal places. Contrast is a function of the VALUES
 * in the assembly, never of how many pixels each one occupies. So the contour's
 * width is not an accessibility number at all; it is purely a question of
 * whether the band survives being resampled onto a low-DPI panel. That reframes
 * the round-2 art critic's "black donut" complaint from a trade-off into a
 * straight cost: every pixel of extra black past the survivability threshold is
 * paid for and buys nothing.
 *
 * 4.2 CSS px is 8.5 device px at capture scale and 4 physical px on the
 * Chromebook — a third more than round 2 and clear of the ~3px floor with
 * margin. It is not pushed to 5.0 because 5.0 measured no better on any
 * contrast figure and costs another 2 device px of ink.
 *
 * What makes 4.2 affordable at all is the halo. Black's share of the ball's
 * footprint at 1366x768 goes 37.7% (round 2, 2.8/no halo) -> **31.8%** at
 * 4.2/1.9, because the halo enlarges the object the black is a fraction OF. The
 * contour is now half again as thick in absolute pixels and a SMALLER part of
 * the ball than what round 2 shipped. 5.0 CSS px with no halo, for comparison,
 * measures 52.1% black — that one really is a donut.
 */
const CONTOUR_CSS_PX = 4.2;
/**
 * Halo thickness, in CSS pixels. Same constant-on-screen rule as the contour.
 * 1.9 CSS px measures 4 device px at capture scale and 3 physical px at
 * 1366x768 — enough for a hard-edged band of pure white to survive resampling.
 *
 * Deliberately THINNER than the contour, and the contour is deliberately not
 * thinner than this. Pairing a slim 2.8 contour with the halo was the tempting
 * option — the halo restores the contrast floor on its own, so the black could
 * in principle stay where round 2 left it — and it was measured and rejected:
 * at 1366x768 the 2.8 contour and the 1.9 halo are adjacent 2-pixel bands and
 * resampling merges them, dropping the measured contour to **2 physical px**.
 * The halo fixes the contrast; it cannot fix the contour's pixel budget, because
 * it is competing for the same pixels.
 */
const HALO_CSS_PX = 1.9;
/**
 * Guard rails on the contour's scale factor. The lower bound keeps a hairline
 * contour on an extreme close-up; the upper bound stops a far-away ball from
 * turning into a black dot with a white pinprick in it.
 */
const CONTOUR_SCALE_MIN = 1.1;
const CONTOUR_SCALE_MAX = 1.58;
/**
 * The halo gets its own ceiling on total outer radius. Without it, a ball far
 * enough away for BOTH bands to hit their absolute thickness would end up mostly
 * rings — which is the failure the constant-screen-thickness rule exists to
 * avoid at the other end.
 */
const HALO_SCALE_MAX = 1.86;
/** The halo must always be visibly outside the contour, even on a huge close-up. */
const HALO_SCALE_MIN_STEP = 1.035;

/** Everything the ball needs to present one frame. All positions in WORLD units. */
export interface BallFrame {
  /** Render-interpolated ball centre. */
  x: number;
  y: number;
  /** Terrain surface height directly below the ball. */
  groundY: number;
  /** Ball speed in PIXELS per second — the physics unit, so thresholds match the original. */
  speed: number;
  /** Seconds since the previous presented frame. */
  dt: number;
  camera: THREE.PerspectiveCamera;
  /**
   * Drawing-buffer height in device pixels. Only used to hold the contour at a
   * constant on-screen thickness; a sane default is assumed if absent.
   */
  viewportHeightPx?: number;
  /** Device pixel ratio, so the contour is specified in CSS px rather than device px. */
  pixelRatio?: number;
}

export interface Ball {
  group: THREE.Group;
  mesh: THREE.Mesh;
  /** Added to the scene by whoever owns the ball; holds the trail and contact shadow. */
  fx: THREE.Group;
  /** Position in world units. Driven from pixel-space physics each frame. */
  setPosition: (worldX: number, worldY: number) => void;
  /** Rolling rotation, derived from travel so it never looks like it is sliding. */
  roll: (worldDeltaX: number) => void;
  /** Full per-frame presentation: roll, flight spin, trail and contact shadow. */
  update: (frame: BallFrame) => void;
  /** Drop the trail history — call on a new shot, a penalty drop or a hole change. */
  resetTrail: (worldX: number) => void;
  /**
   * Pick the ball's core colour for this continent. White everywhere except the
   * polar holes, which get a high-visibility winter CREAM — see ball-look.ts for
   * why it is cream and not the saturated orange the name suggests.
   */
  setContinent: (continent: ContinentId) => void;
  /** Set the core colour directly. Used by `setContinent` and by verification. */
  setTint: (hex: number) => void;
  /**
   * Outer radius of the whole assembly as a multiple of the core radius, for the
   * current frame. The aim UI needs it so its "ready" ring can be held clear of
   * the halo instead of guessing a gap that was correct before the halo existed.
   */
  outerScale: () => number;
  /**
   * VERIFICATION ONLY — retune the two bands live, so alternatives can be
   * measured against the SAME frame of the same hole in one page session,
   * instead of one edit-and-reload per candidate. Any field left `undefined`
   * keeps its current value; a reload restores the shipped ones. Nothing in the
   * game calls this.
   */
  setBands: (next: {
    contourCssPx?: number;
    haloCssPx?: number;
    contourHex?: number;
    haloHex?: number;
  }) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * The ball is constructed once at boot by main.ts, but the gameplay layer is
 * rebuilt on every hole and needs to drive it. Rather than require a change to
 * main.ts, the most recently created ball is published here.
 */
let activeBall: Ball | null = null;
export const getBall = (): Ball | null => activeBall;

export function createBall(): Ball {
  const radius = pxToWorldLength(BALL_RADIUS_PX);
  const group = new THREE.Group();

  const geometry = new THREE.IcosahedronGeometry(radius, 4);
  const look: BallLook = createBallLook();

  const mesh = new THREE.Mesh(geometry, look.body);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;

  // The contour is an inverted shell: the same sphere a little larger, drawn
  // back-faces-only so the core punches through the middle of it and only the
  // rim survives. One extra draw call, no silhouette extraction, and it is
  // correct from every angle for free because a sphere has no angle.
  const contour = new THREE.Mesh(geometry, look.contour);
  contour.castShadow = false;
  contour.receiveShadow = false;
  contour.scale.setScalar(1.24);

  // The halo is the same trick one step further out: a third inverted shell, so
  // reading outward the assembly is core -> ink -> white -> world. Ordinary depth
  // testing does the compositing — the contour's back faces are nearer than the
  // halo's, so they punch through it and only the outer rim survives. It must not
  // cast a shadow or the ball's contact shadow grows by the halo's width.
  const halo = new THREE.Mesh(geometry, look.halo);
  halo.castShadow = false;
  halo.receiveShadow = false;
  halo.scale.setScalar(1.4);

  group.add(halo, contour, mesh);
  group.name = "ball";

  /* ---------------------------- contact shadow ---------------------------- */
  const shadowGeometry = new THREE.PlaneGeometry(1, 1);
  const shadowMaterial = createContactShadowMaterial();
  const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
  shadow.renderOrder = 2;
  shadow.frustumCulled = false;

  /* -------------------------------- trail --------------------------------- */
  // A tapered ribbon through recorded past positions, additive so it fades to
  // nothing rather than to grey. Intensity tracks speed exactly as the reference
  // does: a full drive gets a comet, a putt gets almost nothing.
  const trailPositions = new Float32Array(TRAIL_SAMPLES * 2 * 3);
  const trailColors = new Float32Array(TRAIL_SAMPLES * 2 * 3);
  const trailIndex: number[] = [];
  for (let i = 0; i < TRAIL_SAMPLES - 1; i += 1) {
    const a = i * 2;
    trailIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const trailGeometry = new THREE.BufferGeometry();
  trailGeometry.setAttribute("position", new THREE.BufferAttribute(trailPositions, 3));
  trailGeometry.setAttribute("color", new THREE.BufferAttribute(trailColors, 3));
  trailGeometry.setIndex(trailIndex);
  trailGeometry.setDrawRange(0, 0);
  const trailMaterial = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const trail = new THREE.Mesh(trailGeometry, trailMaterial);
  trail.frustumCulled = false;
  trail.renderOrder = 1;

  const fx = new THREE.Group();
  fx.name = "ball-fx";
  fx.add(trail, shadow);

  /* ------------------------------- state ---------------------------------- */
  const history: { x: number; y: number; intensity: number }[] = [];
  const spinAxisZ = new THREE.Vector3(0, 0, 1);
  const spinAxisX = new THREE.Vector3(1, 0, 0);
  const spinQuat = new THREE.Quaternion();
  const ndc = new THREE.Vector3();
  const ndcBall = new THREE.Vector3();
  const ndcEdge = new THREE.Vector3();
  const rayTarget = new THREE.Vector3();
  const WORLD_PER_PX = pxToWorldLength(1);
  let lastX = 0;
  /** Live band metrics. Shipped values; `setBands` exists for verification only. */
  const bands = { contourCssPx: CONTOUR_CSS_PX, haloCssPx: HALO_CSS_PX };

  const pushTrailSample = (x: number, y: number, intensity: number) => {
    history.push({ x, y, intensity });
    if (history.length > TRAIL_SAMPLES) history.shift();
  };

  const rebuildTrail = () => {
    const count = history.length;
    if (count < 2) {
      trailGeometry.setDrawRange(0, 0);
      return;
    }
    // Head width scales with the head sample's intensity so a slow ball has a
    // thin thread and a fast one has a real streak. Deliberately kept well
    // UNDER the ball's own diameter: a trail wider than the object it comes off
    // stops reading as motion and starts reading as a paper aeroplane.
    const headWidth = radius * (0.34 + history[count - 1].intensity * 0.62);

    // THE BALL IS CUT OUT OF ITS OWN TRAIL, for the same reason it is cut out of
    // its own shadow — and this one was doing real damage.
    //
    // The trail is ADDITIVE and its head sits exactly on the ball. Measured on
    // hole 85, 25 frames into a full drive: every pixel from the ball's centre
    // out to 36px on the trailing side read (247,255,246). Saturated white. The
    // contour and the halo on that half of the ball did not exist — a horizontal
    // scan found no dark band at all on the trailing side while the leading side
    // showed a textbook core -> (0,3,4) -> (247,255,246) -> sky. So the entire
    // structural-contrast argument was silently false for half the silhouette
    // during the fastest, hardest-to-track part of every shot.
    //
    // The trail is additive, so it can only ever brighten; there is no blend
    // mode that makes it respect a dark contour. It has to not be there. Samples
    // are faded out inside the assembly's outer edge and back to full a little
    // beyond it, which costs nothing visually — the streak now starts at the rim
    // instead of under the ball, so the head reads as a hard edge with a comet
    // behind it rather than as a white smear the ball is embedded in.
    const headX = group.position.x;
    const headY = group.position.y;
    const clearInner = radius * halo.scale.x;
    const clearOuter = clearInner * 1.55;
    for (let i = 0; i < count; i += 1) {
      const p = history[i];
      const prev = history[Math.max(0, i - 1)];
      const next = history[Math.min(count - 1, i + 1)];
      let dx = next.x - prev.x;
      let dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      // Age 0 at the tail, 1 at the head.
      const age = i / (count - 1);
      const width = headWidth * Math.pow(age, 1.5);
      const nx = -dy * width;
      const ny = dx * width;
      const o = i * 6;
      trailPositions[o + 0] = p.x + nx;
      trailPositions[o + 1] = p.y + ny;
      trailPositions[o + 2] = 0;
      trailPositions[o + 3] = p.x - nx;
      trailPositions[o + 4] = p.y - ny;
      trailPositions[o + 5] = 0;
      // Additive white: the colour IS the alpha.
      const clear = THREE.MathUtils.smoothstep(
        Math.hypot(p.x - headX, p.y - headY),
        clearInner,
        clearOuter,
      );
      const glow = p.intensity * Math.pow(age, 2.2) * 0.5 * clear;
      for (let v = 0; v < 2; v += 1) {
        const c = o + v * 3;
        trailColors[c + 0] = glow;
        trailColors[c + 1] = glow * 0.99;
        trailColors[c + 2] = glow * 0.96;
      }
    }
    trailGeometry.attributes.position.needsUpdate = true;
    trailGeometry.attributes.color.needsUpdate = true;
    trailGeometry.setDrawRange(0, (count - 1) * 6);
  };

  /**
   * Grow the contour shell so its rim is `CONTOUR_CSS_PX` wide on screen no
   * matter how far away the camera is. worldPerPixel at the ball's depth is
   * 2*d*tan(fov/2) / viewportHeight, so the shell scale that yields a given
   * screen thickness is 1 + thicknessWorld / radius.
   */
  const bandScalesFor = (camera: THREE.PerspectiveCamera, x: number, y: number, frame: BallFrame) => {
    const viewportHeight = frame.viewportHeightPx ?? 1600;
    const dpr = frame.pixelRatio ?? 2;
    const dx = camera.position.x - x;
    const dy = camera.position.y - y;
    const dz = camera.position.z;
    const distance = Math.hypot(dx, dy, dz);
    const worldPerDevicePx =
      (2 * distance * Math.tan(((camera.fov * Math.PI) / 180) / 2)) / Math.max(1, viewportHeight);
    const contourWorld = worldPerDevicePx * bands.contourCssPx * dpr;
    const haloWorld = worldPerDevicePx * bands.haloCssPx * dpr;
    const contourScale = THREE.MathUtils.clamp(
      1 + contourWorld / radius,
      CONTOUR_SCALE_MIN,
      CONTOUR_SCALE_MAX,
    );
    const haloScale = THREE.MathUtils.clamp(
      contourScale + haloWorld / radius,
      contourScale * HALO_SCALE_MIN_STEP,
      Math.max(contourScale * HALO_SCALE_MIN_STEP, HALO_SCALE_MAX),
    );
    return { contourScale, haloScale };
  };

  const ball: Ball = {
    group,
    mesh,
    fx,
    setPosition(worldX: number, worldY: number) {
      group.position.set(worldX, worldY, 0);
      lastX = worldX;
    },
    roll(worldDeltaX: number) {
      // Rolling without slipping: theta = distance / radius. Applied as a
      // world-space quaternion premultiply so it composes with flight tumble
      // instead of fighting it through Euler order.
      spinQuat.setFromAxisAngle(spinAxisZ, -worldDeltaX / radius);
      mesh.quaternion.premultiply(spinQuat);
    },

    setContinent(continent: ContinentId) {
      look.setTint(ballTintFor(continent));
    },

    setTint(hex: number) {
      look.setTint(hex);
    },

    outerScale() {
      return halo.scale.x;
    },

    setBands(next) {
      if (next.contourCssPx !== undefined) bands.contourCssPx = next.contourCssPx;
      if (next.haloCssPx !== undefined) bands.haloCssPx = next.haloCssPx;
      look.setBandColours(next.contourHex, next.haloHex);
      // A zero-width halo is how the no-halo alternative is measured; hiding the
      // mesh is cleaner than trying to scale it to exactly the contour and
      // fighting z-fighting on the shared geometry.
      halo.visible = bands.haloCssPx > 0;
    },

    update(frame: BallFrame) {
      const { x, y, groundY, speed, dt, camera } = frame;
      group.position.set(x, y, 0);

      const heightPx = Math.max(0, (y - groundY) / WORLD_PER_PX - BALL_RADIUS_PX);
      const airborne = heightPx > 1.5;

      // --- rotation ---------------------------------------------------------
      ball.roll(x - lastX);
      if (airborne) {
        // A ball in flight keeps spinning about its launch axis and tumbles
        // slightly out of plane; a purely in-plane spin looks like a decal.
        const tumble = Math.min(1, speed / 700) * dt * 2.6;
        spinQuat.setFromAxisAngle(spinAxisX, tumble);
        mesh.quaternion.premultiply(spinQuat);
      }
      lastX = x;

      // --- contour + halo ---------------------------------------------------
      const scales = bandScalesFor(camera, x, y, frame);
      contour.scale.setScalar(scales.contourScale);
      halo.scale.setScalar(scales.haloScale);

      // --- trail ------------------------------------------------------------
      const intensity = Math.min(1, speed / TRAIL_FULL_SPEED);
      if (intensity > 0.04) {
        pushTrailSample(x, y, intensity);
      } else if (history.length > 0) {
        // Decay rather than snap, so a ball rolling to a stop does not lose its
        // streak in a single frame.
        history.shift();
      }
      rebuildTrail();

      // --- contact shadow ---------------------------------------------------
      // Tight and near-opaque on the deck; wider, lighter and only slightly
      // softer in the air. Opacity falls as ~1/spread rather than the
      // physically-conserving 1/spread^2: a correct falloff makes a high ball's
      // shadow vanish exactly when the player most needs it to judge the drop.
      const t = Math.min(1, heightPx / SHADOW_FADE_HEIGHT_PX);
      const width = radius * (2.9 + t * 4.6);
      const height = width * 0.34;
      shadow.scale.set(width, height, 1);
      shadowMaterial.uniforms.uOpacity.value = 0.88 - t * 0.5;
      shadowMaterial.uniforms.uSoft.value = 0.08 + t * 0.2;
      shadow.visible = group.visible;

      if (shadow.visible) {
        // Match the ground point's SCREEN position exactly, then place the quad
        // just in front of the slab. Without this the 3.3-unit depth offset
        // shears the shadow away from the ball toward the edges of frame.
        ndc.set(x, groundY, 0).project(camera);
        rayTarget.set(ndc.x, ndc.y, 1).unproject(camera).sub(camera.position).normalize();
        const zPlane = FAIRWAY_HALF_DEPTH + 0.16;
        const along = (zPlane - camera.position.z) / (rayTarget.z || -1);
        shadow.position.copy(camera.position).addScaledVector(rayTarget, along);
        shadow.quaternion.copy(camera.quaternion);

        // Tell the shadow where the ball is in the quad's own coordinates so it
        // can cut the ball out of itself — see the fragment shader.
        const viewportHeight = frame.viewportHeightPx ?? 1600;
        const viewportWidth = viewportHeight * camera.aspect;
        const tanHalfFov = Math.tan(((camera.fov * Math.PI) / 180) / 2);
        const shadowDistance = camera.position.distanceTo(shadow.position);
        const pxPerWorldAtQuad = viewportHeight / Math.max(1e-6, 2 * shadowDistance * tanHalfFov);

        ndcBall.set(x, y, 0).project(camera);
        // Cut out the OUTER edge of the assembly, not the contour's. The halo is
        // the widest band; measuring the hole from the contour leaves a ring of
        // shadow painted across the halo's lower rim, which is precisely the
        // white band the whole change exists to protect.
        ndcEdge.set(x, y + radius * halo.scale.x, 0).project(camera);
        const dxPx = (ndcBall.x - ndc.x) * 0.5 * viewportWidth;
        const dyPx = (ndcBall.y - ndc.y) * 0.5 * viewportHeight;
        const ballRadiusPx = Math.abs(ndcEdge.y - ndcBall.y) * 0.5 * viewportHeight;
        const halfWidthPx = (width / 2) * pxPerWorldAtQuad;
        const halfHeightPx = (height / 2) * pxPerWorldAtQuad;
        shadowMaterial.uniforms.uBallCentre.value.set(dxPx / halfWidthPx, dyPx / halfHeightPx);
        shadowMaterial.uniforms.uBallRadii.value.set(
          ballRadiusPx / halfWidthPx,
          ballRadiusPx / halfHeightPx,
        );
      }
    },

    resetTrail(worldX: number) {
      history.length = 0;
      trailGeometry.setDrawRange(0, 0);
      lastX = worldX;
    },

    setVisible(visible: boolean) {
      group.visible = visible;
      fx.visible = visible;
    },

    dispose() {
      geometry.dispose();
      look.dispose();
      trailGeometry.dispose();
      trailMaterial.dispose();
      shadowGeometry.dispose();
      shadowMaterial.dispose();
      if (activeBall === ball) activeBall = null;
    },
  };

  activeBall = ball;
  return ball;
}
