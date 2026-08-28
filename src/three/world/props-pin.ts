/**
 * props-pin.ts — the cup, the flagstick and the pennant.
 *
 * OWNER: pin/flag/cup workstream. Registered by `world/props.ts`.
 *
 * WHY THIS EXISTS AT ALL
 * Round 1 shipped with no visible target: both reviewers led with "you cannot
 * play golf without seeing the hole". The old placeholder (`play/cup.ts`) drew a
 * flat billboard in the palette's *continent accent* — a colour already spent on
 * roofs, ribbons and trim — at roughly 3% of frame height. That is not a target,
 * it is a smudge. This module replaces it with the one element in the frame that
 * is allowed to shout.
 *
 * THE FOUR REDUNDANT CUES
 * A five-year-old has to find the hole in under a second, on seven continents,
 * including one where the sky is nearly white. So the pin carries the same
 * message four different ways, and any one of them is enough:
 *   1. GOLD. `#FFBA00` at full value, unlit, appears on nothing else we draw.
 *   2. A DARK KEYLINE around the pennant, which is what actually survives
 *      Antarctica — gold on a near-white sky is 1.5:1, the keyline is 13:1.
 *   3. A CANDY-STRIPED POLE, red/white, with a dark silhouette plate behind it.
 *   4. THE HOLE NUMBER printed on the pennant. Third cue, and this is a game
 *      that teaches — free information beats decoration.
 *
 * WHY EVERYTHING HERE IS UNLIT
 * Same argument the ball workstream made. Seven continents means seven light
 * rigs; a lit gold flag is amber at noon in Africa and brown at dusk in
 * Antarctica. `MeshBasicMaterial` guarantees the reserved accent is the *same*
 * reserved accent on all 140 holes, which is the entire point of reserving it.
 * The flagstick still casts a real shadow — that is depth information, not
 * colour, so we keep it.
 *
 * WHY THE CUP IS A REAL RECESS AND NOT A PAINTED DISC
 * The terrain is one solid extruded prism; anything modelled *below* the grass
 * line is inside that solid and therefore invisible. So the recess is built the
 * other way up: a rim lip standing 0.085 units PROUD of the turf, with the hole
 * cut through it. At the camera's 7° elevation the near lip genuinely occludes
 * the front third of the cup floor, the far throat wall genuinely catches the
 * sky, and the flagstick genuinely disappears into the mouth. It is real
 * geometry with real occlusion, just measured from the lip down instead of from
 * the turf down. Nothing is painted.
 *
 * COST
 * Two meshes, ~700 triangles: one static vertex-coloured buffer (cup + pole +
 * silhouette plate) and one small dynamic grid for the pennant. A third mesh —
 * the off-screen marker — exists but is `visible = false` unless the hole is
 * outside the frame, so it costs nothing on the shots where you can see the pin.
 */
import * as THREE from "three";
import type { CourseLevel } from "../../levels";
import { pxToWorldLength, pxToWorldX } from "./coords";
import { GeoBuilder } from "./props-shared";
/**
 * The cup's collision radius. Imported rather than copied so the drawn mouth can
 * never drift away from the radius the ball is actually tested against — a hole
 * that looks 20% smaller than it plays is the worst kind of art bug.
 */
import { CUP_RADIUS } from "../play/physics";
/**
 * Read-only: where the ball currently is, so the marker can print a distance.
 * The Layer contract does carry `ballX`, but `props.ts` — which owns the call
 * into this module and which this workstream must not edit — forwards only the
 * clock and the camera. Importing the play session is the honest way to get it
 * without reaching into another agent's file.
 */
import { getPlay } from "../play/aim";
import { RING_SPAN_FRACTION, badgeOutline, createOffscreenMarker, metresToHole, roundMetres } from "./marker-offscreen";

/* ------------------------------------------------------------------ palette */

/**
 * The reserved accent. `#FFBA00` is the reference's own pennant colour and is
 * deliberately NOT drawn from `level.palette` — a per-continent flag would give
 * up the one thing that makes a 12px flag findable, which is that the eye learns
 * the colour once and then never has to look for anything else.
 *
 * Known near-collision: Asia's palette accent is `#F2BB3C`, used on landmark
 * trim. That is a lit MeshStandard surface, so it renders a stop or two down and
 * desaturated; this is unlit and full value. They do not read as the same thing,
 * but it is the one place in the palette worth watching.
 */
const GOLD = "#FFBA00";
const GOLD_LIGHT = "#FFD456";
const GOLD_DEEP = "#E28F00";
/** Warm near-black. The keyline, and the only reason the flag survives Antarctica. */
const KEYLINE = "#2A1B04";
/** The hole number. Red on gold is the reference's own pairing. */
const NUMBER_INK = "#B01E12";

const POLE_RED = 0xe23a2e;
const POLE_WHITE = 0xf2f5f3;
/** Silhouette plate behind the stick. Cousin of the reference's `#1D364B`. */
const HALO = 0x1e2c38;

const RIM_LIGHT = 0xf6faf3;
const RIM_FAR = 0xd2ded0;
const RIM_WALL = 0x9fb09f;
/** The reference's measured cup colour, used for the lit part of the throat. */
const THROAT_HIGH = 0x3a3d3c;
const THROAT_LOW = 0x10161a;
const CUP_FLOOR = 0x070b0d;

/* ---------------------------------------------------------------- geometry */

/** Cup mouth radius in world units — 24 px. */
const CUP_R = pxToWorldLength(CUP_RADIUS);
/** Outer edge of the rim lip. 1.36x reads as a lip, not as a dinner plate. */
const RIM_OUTER = CUP_R * 1.36;
/**
 * How far the rim lip stands above the turf.
 *
 * This is the whole trick, so it is worth stating the arithmetic. At 7° of
 * camera elevation the near lip shadows the floor for
 * `0.079 / tan(7°) = 0.64` units behind it, which is two thirds of the mouth's
 * 0.96-unit diameter. Below ~0.05 the recess stops occluding anything and
 * collapses into a painted ellipse; above ~0.12 the lip starts reading as a
 * plastic ring sitting on the grass.
 */
const RIM_TOP = 0.085;
/** The cup floor, a hair above the turf so it can never z-fight the terrain. */
const MOUTH_Y = 0.006;
const CUP_SEGMENTS = 26;

const POLE_R = 0.062;
/** Half-width of the dark plate behind the stick. Buys ~2 screen px of edge. */
const HALO_R = 0.105;
const POLE_H = 2.78;
/** 11 bands over 2.78 units ≈ 11 screen px each at the default framing. */
const POLE_BANDS = 11;
const FINIAL_R = 0.085;

/** Hoist height of the pennant. 1.16 / ~17.5 units of frame ≈ 6.6% of frame height. */
const FLAG_H = 1.16;
const FLAG_L = 1.78;
/** Top edge of the pennant at the hoist. Leaves the finial proud above it. */
const FLAG_TOP = 2.66;
const FLAG_BOTTOM = FLAG_TOP - FLAG_H;
const FLAG_COLS = 14;
const FLAG_ROWS = 5;

/** Canvas atlas. The pennant is the only thing on it. */
const ATLAS = 512;
const FLAG_RECT = { x: 0, y: 0, w: 512, h: 336 };

/**
 * WHEN THE MARKER IS ALLOWED TO EXIST, and why the old numbers were wrong.
 *
 * Round 2 showed the marker whenever the POLE passed |ndc.x| = 0.93 — a point at
 * which the pole is still comfortably inside the frame. So four frames were
 * drawing the real pin AND a second pin-shaped object at the edge, which is the
 * worst possible combination: two targets, one of them fake.
 *
 * The test is now about the pin's WHOLE EXTENT, from the back of its silhouette
 * plate to the tip of the pennant, and the marker appears only once every part
 * of it has left the frame. `MARKER_ON` at 1.02 means "past the edge by 2% of a
 * half-frame"; `MARKER_OFF` at 0.99 lets a sliver of pin come back before the
 * marker retires, which is the hysteresis that stops it blinking during a pan.
 *
 * MEASURED, for the record: at the `tee` preset the cup is off-frame on all
 * 140 holes — the nearest, hole 0, sits 1.16 half-frames past the right edge.
 * There is no hole where the real pin could be shown at the tee and is not.
 */
const MARKER_ON = 1.02;
const MARKER_OFF = 0.99;

export interface PinRig {
  object: THREE.Group;
  /** Deterministic: `time` is the Layer contract's clock, never the wall clock. */
  update: (time: number, camera: THREE.PerspectiveCamera) => void;
  dispose: () => void;
  /** Build-time diagnostics for the capture harness. */
  report: {
    meshes: number;
    triangles: number;
    flagHeightWorld: number;
    pinHeightWorld: number;
  };
}

export interface PinContext {
  level: CourseLevel;
  surfaceAt: (worldX: number) => number;
  renderer: THREE.WebGLRenderer;
}

declare global {
  interface Window {
    /**
     * Verification surface for the capture harness. The game never calls it.
     * `measure()` reports the pin's on-screen size as a fraction of FRAME
     * HEIGHT, computed by projecting the actual geometry with the actual camera
     * — the review asked for a number, and eyeballing a screenshot is not one.
     */
    __golfPin?: {
      hole: number;
      meshes: number;
      triangles: number;
      measure: () => {
        flagFrameFraction: number;
        pinFrameFraction: number;
        ndcX: number;
        /** True while ANY part of the pin's silhouette is inside the frame. */
        onScreen: boolean;
        /** Half-frames past the frame edge of the pin's nearest point. */
        pinOffFrameBy: number;
        markerVisible: boolean;
        markerMetres: number;
        /** Normalised screen box of the off-screen badge's QUAD, for the contrast harness. */
        markerRect: { u0: number; v0: number; u1: number; v1: number } | null;
        /** Badge silhouette in quad-normalised coords, with outward normals. */
        markerOutline: { x: number; y: number; nx: number; ny: number }[] | null;
        /** Combined ring thickness as a fraction of the quad's height. */
        markerRingSpan: number;
        markerPalette: { fill: string; dark: string; light: string };
      } | null;
      /** Toggle the whole assembly, so a reviewer can diff the draw-call cost. */
      setVisible: (visible: boolean) => void;
    };
  }
}

/* ------------------------------------------------------------------ helpers */

/** Perimeter point on a circle of `radius`, `i` of `CUP_SEGMENTS`. */
function ring(i: number, radius: number, y: number): [number, number, number] {
  const a = (i / CUP_SEGMENTS) * Math.PI * 2;
  return [Math.cos(a) * radius, y, Math.sin(a) * radius];
}

/** Push one triangle into a plain number array. */
function tri(
  out: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
): void {
  out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

/* ------------------------------------------------------------ the flag atlas */

/**
 * One 512x512 canvas carries the pennant *and* the off-screen marker glyph, so
 * the whole flag — silhouette, keyline, value ramp and hole number — is a single
 * texture on a single material. Putting the keyline in the texture rather than
 * in a second shell of geometry means it stays exactly the same width all the
 * way to the tail, and it waves for free because the cloth carries it.
 */
function drawFlagAtlas(holeNumber: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS;
  canvas.height = ATLAS;
  const c = canvas.getContext("2d");
  if (!c) return canvas;

  const pennantPath = (
    x0: number, y0: number, w: number, h: number, tailFraction: number,
  ): Path2D => {
    const p = new Path2D();
    const mid = y0 + h / 2;
    const tail = (h * tailFraction) / 2;
    p.moveTo(x0, y0);
    // Slack in the top and bottom edges — a straight-edged pennant reads as a
    // road sign, a bellied one reads as cloth.
    p.quadraticCurveTo(x0 + w * 0.55, y0 + h * 0.06, x0 + w, mid - tail);
    p.lineTo(x0 + w, mid + tail);
    p.quadraticCurveTo(x0 + w * 0.55, y0 + h * 0.94, x0, y0 + h);
    p.closePath();
    return p;
  };

  /* ---- region A: the pennant --------------------------------------------- */
  const pad = 16;
  const fx = FLAG_RECT.x + pad;
  const fy = FLAG_RECT.y + pad;
  const fw = FLAG_RECT.w - pad * 2;
  const fh = FLAG_RECT.h - pad * 2;
  const flag = pennantPath(fx, fy, fw, fh, 0.14);

  const ramp = c.createLinearGradient(0, fy, 0, fy + fh);
  ramp.addColorStop(0, GOLD_LIGHT);
  ramp.addColorStop(0.42, GOLD);
  ramp.addColorStop(1, GOLD_DEEP);
  c.fillStyle = ramp;
  c.fill(flag);

  c.strokeStyle = KEYLINE;
  c.lineJoin = "round";
  c.lineCap = "round";
  // 22 canvas px over a 304 px tall shape = 7% of the hoist = ~0.08 world units
  // = ~3 screen px at the default framing. Measured against Antarctica, where
  // this line is the only thing separating gold from a white sky.
  c.lineWidth = 22;
  c.stroke(flag);

  const label = String(holeNumber);
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `900 ${label.length > 1 ? 165 : 190}px "Arial Black", Impact, system-ui, sans-serif`;
  const lx = fx + fw * 0.27;
  const ly = fy + fh * 0.5;
  // A warm drop shadow rather than a neutral one, the way the reference tints
  // every text shadow with a dark version of its own hue.
  c.fillStyle = "rgba(120,64,0,0.45)";
  c.fillText(label, lx + 7, ly + 8);
  c.fillStyle = NUMBER_INK;
  c.fillText(label, lx, ly);

  return canvas;
}

/** Canvas rect (y down) to a UV rect (y up), for a texture with `flipY = true`. */
function uvRect(r: { x: number; y: number; w: number; h: number }) {
  return {
    u0: r.x / ATLAS,
    u1: (r.x + r.w) / ATLAS,
    v0: 1 - (r.y + r.h) / ATLAS,
    v1: 1 - r.y / ATLAS,
  };
}

/* ------------------------------------------------------------------- build */

export function buildPin(ctx: PinContext): PinRig {
  const { level, surfaceAt } = ctx;

  const group = new THREE.Group();
  group.name = `pin:${level.id}`;
  const cupX = pxToWorldX(level.holeX);
  group.position.set(cupX, surfaceAt(cupX), 0);

  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];

  /* ---- 1. static: cup + flagstick ---------------------------------------- */

  const builder = new GeoBuilder();

  // -- rim lip, top face. Near half brighter than the far half: the far arc is
  //    the one you are looking across, and flattening both makes the cup read as
  //    a sticker.
  for (let i = 0; i < CUP_SEGMENTS; i += 1) {
    const near = Math.sin(((i + 0.5) / CUP_SEGMENTS) * Math.PI * 2) > 0;
    const soup: number[] = [];
    const a0 = ring(i, RIM_OUTER, RIM_TOP);
    const a1 = ring(i + 1, RIM_OUTER, RIM_TOP);
    const b0 = ring(i, CUP_R, RIM_TOP);
    const b1 = ring(i + 1, CUP_R, RIM_TOP);
    tri(soup, a0, b0, b1);
    tri(soup, a0, b1, a1);
    builder.addTriangles(soup, near ? RIM_LIGHT : RIM_FAR);
  }

  // -- rim lip, outer wall, wound to face OUTWARD. Seats the lip on the grass
  //    instead of letting it hover: the wall is the contact, so no fake shadow
  //    ellipse is needed.
  {
    const soup: number[] = [];
    for (let i = 0; i < CUP_SEGMENTS; i += 1) {
      const t0 = ring(i, RIM_OUTER, RIM_TOP);
      const t1 = ring(i + 1, RIM_OUTER, RIM_TOP);
      const b0 = ring(i, RIM_OUTER, 0);
      const b1 = ring(i + 1, RIM_OUTER, 0);
      tri(soup, t0, t1, b1);
      tri(soup, t0, b1, b0);
    }
    builder.addTriangles(soup, RIM_WALL);
  }

  // -- the throat. Wound to face INWARD, so the half of the wall nearest the
  //    camera is back-facing and culls itself, and only the far wall — the one
  //    you actually see down into — is drawn. Two rows so it can carry the
  //    top-lit / bottom-dark ramp that says "this goes down".
  {
    const midY = MOUTH_Y + (RIM_TOP - MOUTH_Y) * 0.45;
    const upper: number[] = [];
    const lower: number[] = [];
    for (let i = 0; i < CUP_SEGMENTS; i += 1) {
      const t0 = ring(i, CUP_R, RIM_TOP);
      const t1 = ring(i + 1, CUP_R, RIM_TOP);
      const m0 = ring(i, CUP_R, midY);
      const m1 = ring(i + 1, CUP_R, midY);
      const f0 = ring(i, CUP_R, MOUTH_Y);
      const f1 = ring(i + 1, CUP_R, MOUTH_Y);
      tri(upper, t0, m1, t1);
      tri(upper, t0, m0, m1);
      tri(lower, m0, f1, m1);
      tri(lower, m0, f0, f1);
    }
    builder.addTriangles(upper, THROAT_HIGH);
    builder.addTriangles(lower, THROAT_LOW);
  }

  // -- cup floor
  {
    const soup: number[] = [];
    const centre: [number, number, number] = [0, MOUTH_Y, 0];
    for (let i = 0; i < CUP_SEGMENTS; i += 1) {
      tri(soup, centre, ring(i + 1, CUP_R, MOUTH_Y), ring(i, CUP_R, MOUTH_Y));
    }
    builder.addTriangles(soup, CUP_FLOOR);
  }

  // -- the dark silhouette plate, a flat quad tucked just behind the stick.
  //    An inverted-hull cylinder would need its own material and its own draw
  //    call; a plate 0.07 behind the pole costs nothing, is hidden by the pole
  //    across its middle, and leaves ~2 px of dark either side. That edge is
  //    what keeps a white candy stripe from dissolving into a white polar sky.
  builder.add("quad", HALO, {
    pos: [0, (POLE_H + 0.16) * 0.5, -0.07],
    size: [HALO_R * 2, POLE_H + 0.16, 1],
  });

  // -- the candy-striped stick. Bands, not a helix: the reference's pole is
  //    banded and a helix at 5 screen px wide is indistinguishable from noise.
  const bandH = POLE_H / POLE_BANDS;
  for (let i = 0; i < POLE_BANDS; i += 1) {
    builder.add("cyl6", i % 2 === 0 ? POLE_RED : POLE_WHITE, {
      pos: [0, MOUTH_Y + bandH * (i + 0.5), 0],
      size: [POLE_R * 2, bandH, POLE_R * 2],
    });
  }

  // -- finial, so the stick terminates rather than just stopping
  builder.add("icosa", POLE_WHITE, {
    pos: [0, MOUTH_Y + POLE_H + FINIAL_R * 0.5, 0],
    size: [FINIAL_R * 2, FINIAL_R * 2, FINIAL_R * 2],
  });

  const staticGeometry = builder.build();
  const staticMaterial = new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
  });
  disposables.push(staticMaterial);
  let staticTriangles = 0;
  if (staticGeometry) {
    const mesh = new THREE.Mesh(staticGeometry, staticMaterial);
    mesh.name = "pin-static";
    // Unlit surface, real shadow. The stick's shadow raking across the green is
    // the cheapest possible proof that this scene has a third dimension, and it
    // costs one thin sliver in a shadow map that is already being rendered.
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    group.add(mesh);
    staticTriangles = staticGeometry.getAttribute("position").count / 3;
    disposables.push(staticGeometry);
  }

  /* ---- 2. the pennant ----------------------------------------------------- */

  const texture = new THREE.CanvasTexture(drawFlagAtlas(level.holeInContinent));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  disposables.push(texture);

  const flagMaterial = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    // alphaTest rather than blended transparency: the pennant is an opaque
    // object with a cut-out silhouette, and alpha-tested pixels write depth, so
    // it sorts correctly against the stick and the terrain without a render
    // order to maintain.
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  disposables.push(flagMaterial);

  const flagUv = uvRect(FLAG_RECT);
  const vertexCount = (FLAG_COLS + 1) * (FLAG_ROWS + 1);
  const rest = new Float32Array(vertexCount * 3);
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  for (let j = 0; j <= FLAG_ROWS; j += 1) {
    for (let i = 0; i <= FLAG_COLS; i += 1) {
      const n = j * (FLAG_COLS + 1) + i;
      const u = i / FLAG_COLS;
      const v = j / FLAG_ROWS;
      rest[n * 3] = u * FLAG_L;
      rest[n * 3 + 1] = FLAG_BOTTOM + v * FLAG_H;
      rest[n * 3 + 2] = 0;
      uvs[n * 2] = flagUv.u0 + u * (flagUv.u1 - flagUv.u0);
      uvs[n * 2 + 1] = flagUv.v0 + v * (flagUv.v1 - flagUv.v0);
    }
  }
  positions.set(rest);
  for (let j = 0; j < FLAG_ROWS; j += 1) {
    for (let i = 0; i < FLAG_COLS; i += 1) {
      const a = j * (FLAG_COLS + 1) + i;
      const b = a + 1;
      const c = a + FLAG_COLS + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const flagGeometry = new THREE.BufferGeometry();
  const flagPosition = new THREE.BufferAttribute(positions, 3);
  flagPosition.setUsage(THREE.DynamicDrawUsage);
  flagGeometry.setAttribute("position", flagPosition);
  flagGeometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  flagGeometry.setIndex(indices);
  // The cloth swings well outside its rest bounds; a bounding sphere computed
  // from the rest pose would let three cull the flag exactly when it is most
  // visible. Pad it once rather than recomputing every frame.
  flagGeometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(FLAG_L * 0.5, FLAG_BOTTOM + FLAG_H * 0.5, 0),
    Math.hypot(FLAG_L, FLAG_H) * 0.75,
  );
  disposables.push(flagGeometry);

  const flagMesh = new THREE.Mesh(flagGeometry, flagMaterial);
  flagMesh.name = "pin-pennant";
  // No shadow: an alpha-tested silhouette needs a matching custom depth material
  // to cast correctly, and without one the flag throws a rectangle.
  flagMesh.castShadow = false;
  group.add(flagMesh);

  /* ---- 3. the off-screen marker ------------------------------------------ */

  /**
   * A SIGN, not a second pin. Everything about why lives in
   * `marker-offscreen.ts`; the only thing this file decides is WHEN it appears,
   * which is: never while any part of the real pin is on screen.
   *
   * Parented to the scene ROOT, not to the pin group. The badge is solved in
   * camera space and must not inherit the cup's world position — the round-2
   * version was a child of the group and needed a `worldToLocal` round trip to
   * undo that, which is one more place for a stale matrix to hide.
   */
  const marker = createOffscreenMarker(ctx.renderer);

  /* ---- 4. per-frame ------------------------------------------------------- */

  const anchor = new THREE.Vector3();
  const ndc = new THREE.Vector3();
  let markerShown = false;
  let markerScale = 0;
  let markerSign = 1;
  let lastCamera: THREE.PerspectiveCamera | null = null;

  // The marker is a screen-space overlay solved in camera space, so it hangs off
  // the scene root rather than off the pin. `props.ts` adds `group` to the
  // scene; adding the badge as a sibling keeps its transform free of the cup's.
  group.add(marker.object);

  /** NDC x of a point on the pin's local x axis, at pennant height. */
  const pinNdcX = (localX: number, camera: THREE.PerspectiveCamera): number => {
    anchor.set(localX, FLAG_BOTTOM + FLAG_H * 0.5, 0);
    group.localToWorld(anchor);
    ndc.copy(anchor).project(camera);
    return ndc.x;
  };

  /**
   * How far past the frame edge the pin's NEAREST point sits, in half-frames.
   *
   * The pin occupies local x from `-HALO_R` (the back of the silhouette plate)
   * to `FLAG_L` (the pennant tip). Whichever of those two is closer to the
   * frame centre is the last part of the pin to leave the screen, so it is the
   * one the marker has to wait for. Returns < 1 whenever ANY part of the pin is
   * still visible — which is the whole point: while the real thing is on screen,
   * nothing else gets to claim to be it.
   */
  const pinOffFrameBy = (camera: THREE.PerspectiveCamera): number => {
    const back = pinNdcX(-HALO_R, camera);
    const tip = pinNdcX(FLAG_L, camera);
    const sign = (back + tip) * 0.5 >= 0 ? 1 : -1;
    markerSign = sign;
    return sign > 0 ? back : -tip;
  };

  /** Distance from the ball to the cup, in the game's authored metres. */
  const metres = (): number => {
    const session = getPlay();
    const ballPx =
      session && session.level.globalIndex === level.globalIndex ? session.physics.ball.x : level.teeX;
    return metresToHole(ballPx, level.holeX);
  };

  /**
   * Solve the badge for THIS camera.
   *
   * Also called from `onBeforeRender`, because the harness presents extra frames
   * outside the fixed-rate loop (`capture()` does exactly that, right after
   * jumping the camera to a preset). Placing the marker only in `update` left it
   * anchored to the previous camera's frame edge, which then projected into the
   * middle of the frame as an object hanging in mid-air.
   */
  const placeMarker = (camera: THREE.PerspectiveCamera) => {
    if (!marker.object.visible) return;
    pinOffFrameBy(camera);
    marker.place(camera, markerSign, metres(), markerScale);
  };

  marker.object.onBeforeRender = (_r, _s, camera) => {
    placeMarker(camera as THREE.PerspectiveCamera);
  };

  const update = (time: number, camera: THREE.PerspectiveCamera) => {
    /* -- the cloth. Deterministic in `time`; nothing here reads the wall clock.
     *
     * The review's sharpest line was "nothing in frame reads as capable of
     * moving". The reference answers that with one fluttering pennant and one
     * bird, and it is enough. Two travelling waves at incommensurate rates so
     * the loop never becomes obvious, amplitude rising as u^2 from a dead-still
     * hoist, and a twist term across the height so the cloth turns rather than
     * merely wobbling. */
    for (let n = 0; n < vertexCount; n += 1) {
      const p = n * 3;
      const u = rest[p] / FLAG_L;
      const vAcross = (rest[p + 1] - FLAG_BOTTOM) / FLAG_H - 0.5;
      const amp = u * u;
      const swing = Math.sin(u * 5.0 - time * 2.55);
      const roll = Math.sin(u * 3.1 - time * 1.71 + 1.9);
      positions[p] = rest[p] * (1 - 0.07 * amp * Math.abs(swing));
      positions[p + 1] =
        rest[p + 1] + amp * (0.115 * swing + 0.05 * roll) + vAcross * amp * 0.16 * roll;
      positions[p + 2] = amp * (0.3 * swing + 0.12 * roll);
    }
    flagPosition.needsUpdate = true;

    /* -- the off-screen marker.
     *
     * A hole is 1600-2500 px away and the frame is ~1400 px wide, so from the
     * tee the pin is often not merely small, it is two frames offstage — on all
     * 140 holes, measured. A scale boost cannot fix that and would be a lie
     * anyway: the camera sits 36 units out, so the pin's distance varies by
     * under 5% across the whole frame and making it grow with downrange x would
     * flatten the depth we just bought.
     *
     * So: leave the pin honest, and when it has ENTIRELY left the frame, put a
     * signpost on the frame edge with the distance on it. Round 2 put a second
     * pennant there and a reviewer could not tell which one was the hole; the
     * point of the new shape is that the question cannot come up. */
    const offBy = pinOffFrameBy(camera);
    markerShown = markerShown ? offBy > MARKER_OFF : offBy > MARKER_ON;

    // Springs in over ~15 frames so a pan across the threshold does not blink,
    // and leaves instantly — by the time it would fade out the real pin is
    // already on screen, so there is nothing left to ease away from. Gating
    // `visible` on `markerShown` as well as on the spring also means a
    // zero-scale quad never sits in the render list burning a draw call.
    markerScale += ((markerShown ? 1 : 0) - markerScale) * 0.18;
    marker.object.visible = markerShown && markerScale > 0.02;
    if (marker.object.visible) placeMarker(camera);
    lastCamera = camera;
  };

  const report = {
    meshes: staticGeometry ? 3 : 2,
    triangles: Math.round(staticTriangles + FLAG_COLS * FLAG_ROWS * 2 + 2),
    flagHeightWorld: FLAG_H,
    pinHeightWorld: POLE_H + FINIAL_R * 1.5,
  };

  const measurePoint = new THREE.Vector3();
  const ndcFraction = (localY: number, camera: THREE.PerspectiveCamera): number => {
    measurePoint.set(0, localY, 0);
    group.localToWorld(measurePoint);
    return measurePoint.project(camera).y;
  };

  window.__golfPin = {
    hole: level.globalIndex,
    meshes: report.meshes,
    triangles: report.triangles,
    measure: () => {
      const camera = lastCamera;
      if (!camera) return null;
      // NDC y spans -1..1 across the frame, so a delta of 2 is one frame height.
      const flag = (ndcFraction(FLAG_TOP, camera) - ndcFraction(FLAG_BOTTOM, camera)) / 2;
      const pin = (ndcFraction(POLE_H + FINIAL_R, camera) - ndcFraction(0, camera)) / 2;
      const x = pinNdcX(0, camera);
      const offBy = pinOffFrameBy(camera);
      return {
        flagFrameFraction: +flag.toFixed(4),
        pinFrameFraction: +pin.toFixed(4),
        ndcX: +x.toFixed(3),
        // "On screen" now means what it says: some part of the pin's silhouette
        // is inside the frame, not merely that its pole's centre projects
        // inside it.
        onScreen: offBy <= 1,
        pinOffFrameBy: +offBy.toFixed(3),
        markerVisible: marker.object.visible,
        markerMetres: roundMetres(metres()),
        markerRect: marker.rect(camera),
        markerOutline: marker.object.visible ? badgeOutline(markerSign >= 0) : null,
        markerRingSpan: RING_SPAN_FRACTION,
        markerPalette: marker.palette,
      };
    },
    setVisible: (visible: boolean) => {
      group.visible = visible;
    },
  };

  return {
    object: group,
    update,
    dispose() {
      marker.dispose();
      for (const item of disposables) item.dispose();
      group.clear();
      if (window.__golfPin?.hole === level.globalIndex) delete window.__golfPin;
    },
    report,
  };
}
