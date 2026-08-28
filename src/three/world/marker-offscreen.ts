/**
 * marker-offscreen.ts — the "the hole is that way" indicator.
 *
 * OWNER: pin/flag/cup workstream. Built and driven by `props-pin.ts`.
 *
 * WHAT WAS WRONG WITH THE OLD ONE
 * Round 2 drew a second, smaller PENNANT at the frame edge. Three independent
 * measurements said that was the wrong object:
 *
 *   - It was a 78 px hollow pennant with no pole and no cup, floating ~150 px
 *     above the ground and clipped 45 px into the frame edge. It looked like a
 *     pin, so a five-year-old could reasonably read it AS the pin — which means
 *     the game was pointing at a place the hole is not.
 *   - On one hole it landed on top of a wooden crate and read as planted there.
 *   - On the Antarctic holes it sat over a white iceberg at **1.08:1**, i.e.
 *     invisible, and 1.05:1 under a glare wash.
 *
 * The diagnosis the critic reached, and the one this file implements: **an
 * off-screen indicator must not look like the thing it is pointing at.** A
 * wayfinding sign and a target are different objects with different jobs, and
 * making them share a silhouette was the root error, not a tuning problem.
 *
 * WHAT THIS DRAWS INSTEAD
 * A signpost: a capsule with a pointed leading end, a distance in metres, and a
 * double chevron. Nothing about it is pin-shaped — no cloth, no pole, no
 * candy stripe, no cup. It keeps the reserved GOLD, because gold is how the
 * player has learned to spot the hole and throwing that association away would
 * cost more than it saves; what changes is the SHAPE, which is the channel that
 * says "this is a sign about the hole" rather than "this is the hole".
 *
 * THE CONTRAST GUARANTEE, and why it is structural rather than tuned
 * The badge is ringed twice: a near-black band immediately outside the gold, and
 * a near-white band outside that. Against a background of relative luminance Lb
 * the assembly's edge contrast is
 *
 *     max( (Lb + 0.05) / (Ldark + 0.05),  (Llight + 0.05) / (Lb + 0.05) )
 *
 * — one of the two rings always has the background beaten. The two curves cross
 * at Lb + 0.05 = sqrt((Ldark + 0.05) * (Llight + 0.05)), and with
 * Ldark = 0.0089 and Llight = 0.954 that worst case is **4.1:1**, at a mid-grey
 * background of Lb = 0.19. There is no background — white iceberg, bright polar
 * sky, dark treeline, anything — that can put this below 3:1, and no palette
 * change can move the number, because neither ring is derived from the palette.
 * The same trick is what the ball workstream used to restore its own floor.
 *
 * It is also an OVERLAY, not scenery: `depthTest` is off and it is drawn last,
 * so it can never be intersected by a crate, a pyramid or an iceberg. It draws
 * in front of them, which is what a sign does.
 */
import * as THREE from "three";

/* ------------------------------------------------------------------ palette */

/** The reserved accent, same value as the pennant. See props-pin.ts. */
const FILL = "#FFBA00";
const FILL_DEEP = "#E9A100";
/**
 * The inner ring. Relative luminance 0.0089 — the dark half of the guaranteed
 * pair. Not pure black for the same reason the ball's contour is not: an
 * absolutely neutral black next to a warm palette reads as a hole punched in
 * the image, and 0.0089 versus 0.0 is worth nothing to the arithmetic.
 */
const RING_DARK = "#14181C";
/** The outer ring. Relative luminance 0.954 — the light half of the pair. */
const RING_LIGHT = "#F7FAFF";
/** Ink for the numerals and the chevron. Same value as the dark ring. */
const INK = "#14181C";

/* ----------------------------------------------------------------- geometry */

/**
 * Canvas layout. Two rows so the badge can point either way without mirroring
 * the quad — a mirrored quad mirrors the NUMERALS too, and "185 m" backwards is
 * worse than no readout at all.
 */
const BADGE_W = 460;
const BADGE_H = 132;
/**
 * Padding around the badge inside its row. MUST exceed the total ring overhang
 * (`RING_DARK_PX + RING_LIGHT_PX` = 32) or the outer light ring is clipped by
 * the texture edge — which would silently delete one half of the contrast pair
 * along the top and bottom of the badge, i.e. the exact failure this design
 * exists to prevent.
 */
const PAD = 46;
const TEX_W = BADGE_W + PAD * 2;
const ROW_H = BADGE_H + PAD * 2;
const TEX_H = ROW_H * 2;
const PAD_X = PAD;
const PAD_Y = PAD;
/** How far the pointed end juts. 0.62 of the height reads as an arrow, not a bevel. */
const TIP = BADGE_H * 0.62;

/**
 * Ring thicknesses, in canvas pixels.
 *
 * WIDTH BUYS NOTHING IN CONTRAST — that is a value property, and the values are
 * fixed above. Width buys exactly one thing: SURVIVAL THROUGH RESAMPLING. So the
 * number is set by the smallest place the frame has to hold up, and the
 * arithmetic is written out rather than left to be discovered later. The badge
 * is a fixed fraction of frame HEIGHT (it does not dolly), so ring thickness in
 * output pixels is `RING / BADGE_H * FRAME_FRACTION * outputHeight`:
 *
 *   2560 x 1600 review capture   badge 109 px tall   ring 15.6 px per band
 *   1366 x 768 Chromebook, DPR 1 badge  52 px tall   ring  7.5 px per band
 *   200 px store thumbnail       badge   8 px tall   ring  1.2 px per band
 *
 * The thumbnail case is why this is 19 and not 12: at 12 the light band lands on
 * 0.8 px and box-filters away into the background, which deletes half of the
 * guaranteed pair exactly where the guarantee matters most. Round 2's ball
 * contour made the opposite mistake — 5 px at capture scale, 2.7 physical px on
 * a Chromebook — and carried the whole structural claim on it.
 */
const RING_DARK_PX = 19;
const RING_LIGHT_PX = 19;

/**
 * BADGE height as a fraction of FRAME height — the badge, not the padded quad.
 *
 * The real pennant is 6.6% and the pin assembly 16%. At 6.8% the badge is a
 * comparable weight to the pin without out-shouting it, and — the constraint
 * that actually set the number — its numerals land at ~32 CSS px, which is
 * legible on a classroom projector at the back of the room.
 */
const FRAME_FRACTION = 0.068;
/**
 * The quad carries the padding as well, and it must be drawn at the CANVAS
 * aspect or the badge is stretched. Deriving both from the same two constants
 * means the shape on screen is the shape in the atlas, which is also what lets
 * `badgeOutline()` map exactly onto rendered pixels for the contrast harness.
 */
const QUAD_ASPECT = TEX_W / ROW_H;
const QUAD_OVER_BADGE = ROW_H / BADGE_H;
/** Half-width of the drawn silhouette (badge + rings) as a fraction of the quad. */
const VISIBLE_FRACTION = (BADGE_W + 2 * (RING_DARK_PX + RING_LIGHT_PX)) / TEX_W;

/**
 * Where the badge sits in the frame, in NDC.
 *
 * FIXED, not following the pin's own screen height. The round-2 marker tracked
 * the pin's ndc.y, which is how it ended up sitting on a crate on one hole and
 * on an iceberg on another: it went wherever the terrain happened to put the
 * cup. A sign belongs in the same place every time, and above the play strip,
 * so it can never be read as an object standing on the ground.
 */
const NDC_Y = 0.56;
/** Gutter between the badge's outer edge and the frame edge, in NDC x. */
const GUTTER = 0.035;
/** Plane the badge is projected onto — in front of the slab's front face (3.2). */
const PLANE_Z = 3.7;

/** Metres per pixel of authored level space. */
const PX_PER_METRE = 10;

export interface OffscreenMarker {
  object: THREE.Mesh;
  /**
   * Solve the badge's transform for `camera`. `sign` is +1 when the hole is off
   * the right edge. `metres` is the distance shown; `scale` is the spring-in
   * factor, 0 collapsing the badge to nothing.
   */
  place: (camera: THREE.PerspectiveCamera, sign: number, metres: number, scale: number) => void;
  dispose: () => void;
  /** Debug surface: the badge's screen-space box, for the contrast harness. */
  rect: (camera: THREE.PerspectiveCamera) => { u0: number; v0: number; u1: number; v1: number } | null;
  readonly palette: { fill: string; dark: string; light: string };
}

/** Distance from the ball to the cup, in the game's authored metres. */
export function metresToHole(ballPx: number, holePx: number): number {
  return Math.abs(holePx - ballPx) / PX_PER_METRE;
}

/**
 * Round the readout so it does not flicker digit-by-digit while the ball rolls.
 * Every change costs a canvas redraw and a texture upload, so this is a
 * performance decision as much as a legibility one.
 */
export function roundMetres(metres: number): number {
  return Math.max(5, Math.round(metres / 5) * 5);
}

/* ------------------------------------------------------------------ drawing */

/** The signpost outline: capsule at the tail, point at the head. */
function badgePath(x0: number, y0: number, pointRight: boolean): Path2D {
  const p = new Path2D();
  const r = BADGE_H / 2;
  const y1 = y0 + BADGE_H;
  const mid = y0 + r;
  if (pointRight) {
    p.moveTo(x0 + r, y0);
    p.lineTo(x0 + BADGE_W - TIP, y0);
    p.lineTo(x0 + BADGE_W, mid);
    p.lineTo(x0 + BADGE_W - TIP, y1);
    p.lineTo(x0 + r, y1);
    p.arc(x0 + r, mid, r, Math.PI / 2, -Math.PI / 2);
  } else {
    p.moveTo(x0 + BADGE_W - r, y1);
    p.lineTo(x0 + TIP, y1);
    p.lineTo(x0, mid);
    p.lineTo(x0 + TIP, y0);
    p.lineTo(x0 + BADGE_W - r, y0);
    p.arc(x0 + BADGE_W - r, mid, r, -Math.PI / 2, Math.PI / 2);
  }
  p.closePath();
  return p;
}

/** A bold double chevron, drawn as strokes so it keeps its weight at any size. */
function chevron(c: CanvasRenderingContext2D, x: number, yMid: number, dir: number): void {
  const arm = BADGE_H * 0.17;
  c.strokeStyle = INK;
  c.lineWidth = BADGE_H * 0.115;
  c.lineCap = "round";
  c.lineJoin = "round";
  for (const offset of [0, arm * 1.25]) {
    const tipX = x + dir * offset;
    c.beginPath();
    c.moveTo(tipX - dir * arm * 0.62, yMid - arm);
    c.lineTo(tipX + dir * arm * 0.62, yMid);
    c.lineTo(tipX - dir * arm * 0.62, yMid + arm);
    c.stroke();
  }
}

function drawRow(c: CanvasRenderingContext2D, rowY: number, pointRight: boolean, label: string): void {
  const x0 = PAD_X;
  const y0 = rowY + PAD_Y;
  const path = badgePath(x0, y0, pointRight);
  const mid = y0 + BADGE_H / 2;

  // THE ORDER IS THE GUARANTEE. Strokes are centred on the path, so stroking
  // light at 2*(dark+light) then dark at 2*dark then filling leaves exactly:
  // gold inside the path, a `dark` band immediately outside it, and a `light`
  // band outside that. Any other order collapses one of the two rings.
  c.lineJoin = "round";
  c.lineCap = "round";
  c.strokeStyle = RING_LIGHT;
  c.lineWidth = 2 * (RING_DARK_PX + RING_LIGHT_PX);
  c.stroke(path);
  c.strokeStyle = RING_DARK;
  c.lineWidth = 2 * RING_DARK_PX;
  c.stroke(path);

  const ramp = c.createLinearGradient(0, y0, 0, y0 + BADGE_H);
  ramp.addColorStop(0, FILL);
  ramp.addColorStop(1, FILL_DEEP);
  c.fillStyle = ramp;
  c.fill(path);

  // Numerals toward the tail, chevron toward the point: the eye reads the
  // number first and is then carried out of the frame in the right direction.
  const dir = pointRight ? 1 : -1;
  const tailX = pointRight ? x0 + BADGE_H * 0.26 : x0 + BADGE_W - BADGE_H * 0.26;
  c.fillStyle = INK;
  c.textBaseline = "middle";
  c.textAlign = pointRight ? "left" : "right";
  c.font = `900 ${Math.round(BADGE_H * 0.55)}px "Arial Black", Impact, system-ui, sans-serif`;
  c.fillText(label, tailX, mid + BADGE_H * 0.02);

  // Chevron pushed toward the point and the numerals pulled toward the tail: at
  // the previous spacing the leading chevron touched the "m" and the two merged
  // into one blob at capture scale.
  const headX = pointRight ? x0 + BADGE_W - TIP - BADGE_H * 0.16 : x0 + TIP + BADGE_H * 0.16;
  chevron(c, headX, mid + BADGE_H * 0.02, dir);
}

function drawAtlas(canvas: HTMLCanvasElement, label: string): void {
  const c = canvas.getContext("2d");
  if (!c) return;
  c.clearRect(0, 0, TEX_W, TEX_H);
  drawRow(c, 0, true, label);
  drawRow(c, ROW_H, false, label);
}

/**
 * The badge silhouette, as points on its edge with outward unit normals, in
 * QUAD-NORMALISED coordinates (0..1, y down).
 *
 * Exported so the verification harness can walk outward from the real edge into
 * the real background and inward across the real rings, instead of measuring a
 * bounding box and hoping. A bounding box would sample sky at the pointed end
 * and at the rounded tail and report an edge contrast of 1:1 that does not
 * exist.
 */
export function badgeOutline(pointRight: boolean): { x: number; y: number; nx: number; ny: number }[] {
  const x0 = PAD_X;
  const y0 = PAD_Y;
  const y1 = y0 + BADGE_H;
  const r = BADGE_H / 2;
  const mid = y0 + r;
  const poly: [number, number][] = [];
  if (pointRight) {
    poly.push([x0 + r, y0], [x0 + BADGE_W - TIP, y0], [x0 + BADGE_W, mid], [x0 + BADGE_W - TIP, y1], [x0 + r, y1]);
    for (let i = 1; i < 12; i += 1) {
      const a = Math.PI / 2 + (i / 12) * Math.PI;
      poly.push([x0 + r + Math.cos(a) * r, mid + Math.sin(a) * r]);
    }
  } else {
    poly.push([x0 + BADGE_W - r, y1], [x0 + TIP, y1], [x0, mid], [x0 + TIP, y0], [x0 + BADGE_W - r, y0]);
    for (let i = 1; i < 12; i += 1) {
      const a = -Math.PI / 2 + (i / 12) * Math.PI;
      poly.push([x0 + BADGE_W - r + Math.cos(a) * r, mid + Math.sin(a) * r]);
    }
  }
  const cx = x0 + BADGE_W / 2;
  const cy = mid;
  const out: { x: number; y: number; nx: number; ny: number }[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    // Walk each edge rather than only its midpoint: the long top and bottom runs
    // are where a background gradient can slide under the rings unnoticed.
    const steps = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 22));
    for (let k = 0; k < steps; k += 1) {
      const t = (k + 0.5) / steps;
      const px = a[0] + (b[0] - a[0]) * t;
      const py = a[1] + (b[1] - a[1]) * t;
      let nx = b[1] - a[1];
      let ny = -(b[0] - a[0]);
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      if ((px - cx) * nx + (py - cy) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      out.push({
        x: +(px / TEX_W).toFixed(5),
        y: +(py / ROW_H).toFixed(5),
        nx: +nx.toFixed(4),
        ny: +ny.toFixed(4),
      });
    }
  }
  return out;
}

/** Ring thicknesses expressed as a fraction of the quad, for the same harness. */
export const RING_SPAN_FRACTION = (RING_DARK_PX + RING_LIGHT_PX) / ROW_H;

/* -------------------------------------------------------------------- build */

export function createOffscreenMarker(renderer: THREE.WebGLRenderer): OffscreenMarker {
  const canvas = document.createElement("canvas");
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  let label = "";

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const geometry = new THREE.PlaneGeometry(1, 1);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;

  /** Point the quad at row 0 (right) or row 1 (left) of the atlas. */
  let uvRow = -1;
  const setRow = (row: number) => {
    if (uvRow === row) return;
    uvRow = row;
    // Canvas y is down, texture v is up, so row 0 is the TOP half = v 0.5..1.
    const v0 = row === 0 ? 0.5 : 0;
    const v1 = row === 0 ? 1 : 0.5;
    uv.setXY(0, 0, v1);
    uv.setXY(1, 1, v1);
    uv.setXY(2, 0, v0);
    uv.setXY(3, 1, v0);
    uv.needsUpdate = true;
  };
  setRow(0);

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    // Alpha-tested rather than blended: the badge is an opaque object with a
    // cut-out silhouette, and a hard alpha edge is what keeps the outer light
    // ring a ring rather than a fading glow.
    alphaTest: 0.5,
    // An OVERLAY, not scenery. This one line is what stops the marker ever
    // appearing to sit on a crate: nothing in the world can occlude it and it
    // cannot intersect anything, so it reads as drawn over the scene.
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "pin-offscreen-marker";
  mesh.renderOrder = 20;
  mesh.frustumCulled = false;
  mesh.visible = false;
  // The transform is solved at draw time (see props-pin.ts), so three must not
  // recompute it from the scene-graph pass.
  mesh.matrixAutoUpdate = false;

  const ray = new THREE.Vector3();
  const point = new THREE.Vector3();
  let lastWidth = 0;
  let lastHeight = 0;

  const place = (camera: THREE.PerspectiveCamera, sign: number, metres: number, scale: number) => {
    const next = `${roundMetres(metres)} m`;
    if (next !== label) {
      label = next;
      drawAtlas(canvas, label);
      texture.needsUpdate = true;
    }
    setRow(sign >= 0 ? 0 : 1);

    // Frame extents at the marker plane, in world units.
    const along = Math.abs(PLANE_Z - camera.position.z);
    const frameHeight = 2 * Math.tan((camera.fov * Math.PI) / 360) * along;
    const frameWidth = frameHeight * (camera.aspect || 1);
    // The QUAD carries the badge plus its padding, and is drawn at the canvas
    // aspect so nothing is stretched.
    const height = frameHeight * FRAME_FRACTION * QUAD_OVER_BADGE * scale;
    const width = height * QUAD_ASPECT;
    lastWidth = width;
    lastHeight = height;

    // Anchor by the badge's OUTER EDGE, not its centre, and by the edge of the
    // drawn SILHOUETTE rather than of the padded quad. The round-2 marker put
    // its centre at |ndc.x| = 0.93 and let the glyph fall where it may, which is
    // why the review measured it clipped 45 px into the frame boundary. Solving
    // for the visible edge means the gutter is the same on every hole and at
    // every aspect ratio, and nothing is ever cut off.
    const halfSpanNdc = (width * VISIBLE_FRACTION) / frameWidth;
    const ndcX = Math.sign(sign || 1) * Math.max(0, 1 - GUTTER - halfSpanNdc);

    ray.set(ndcX, NDC_Y, 1).unproject(camera).sub(camera.position).normalize();
    const t = (PLANE_Z - camera.position.z) / (ray.z || -1);
    point.copy(camera.position).addScaledVector(ray, t);

    mesh.position.copy(point);
    mesh.scale.set(width, height, 1);
    mesh.quaternion.copy(camera.quaternion);
    mesh.updateMatrix();
    mesh.matrixWorld.copy(mesh.matrix);
  };

  const projected = new THREE.Vector3();
  /**
   * The QUAD's normalised screen box. The harness maps `badgeOutline()`'s canvas
   * coordinates through this to land exactly on the drawn silhouette, so the
   * contrast measurement reads the real ring pixels rather than guessing where
   * they are from a bounding box.
   */
  const rect = (camera: THREE.PerspectiveCamera) => {
    if (!mesh.visible || lastWidth <= 0) return null;
    projected.copy(mesh.position).project(camera);
    const along = Math.abs(PLANE_Z - camera.position.z);
    const frameHeight = 2 * Math.tan((camera.fov * Math.PI) / 360) * along;
    const frameWidth = frameHeight * (camera.aspect || 1);
    const du = lastWidth / frameWidth;
    const dv = lastHeight / frameHeight;
    const u = (projected.x + 1) / 2;
    const v = (1 - projected.y) / 2;
    return {
      u0: +(u - du / 2).toFixed(5),
      v0: +(v - dv / 2).toFixed(5),
      u1: +(u + du / 2).toFixed(5),
      v1: +(v + dv / 2).toFixed(5),
    };
  };

  return {
    object: mesh,
    place,
    rect,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
    palette: { fill: FILL, dark: RING_DARK, light: RING_LIGHT },
  };
}
