/**
 * scatter-audit.ts — the automated decoy counter.
 *
 * OWNER: legibility / value-staging workstream.
 *
 * WHY THIS EXISTS
 * Round 1 and round 2 both reported ball-decoy counts that were arrived at by a
 * human squinting at a washed-out screenshot: "six objects on the fairway that
 * could not be told apart from the ball", then twelve. Those numbers were right
 * — the defect was real both times — but a number produced by eye cannot be
 * regression-tested, cannot be compared across rounds, and cannot tell you WHICH
 * species is doing the damage. So the count is now mechanical.
 *
 * THE TEST, stated exactly
 * An instance counts as a DECOY when all three hold:
 *
 *   1. PLAY STRIP. Its projected screen position is within `PLAY_BAND_BALLS`
 *      ball-diameters of the projected play line directly beneath it. The play
 *      line is z = 0 at `surfaceAt(x)` — literally the path the ball rolls
 *      along — so an object sitting at z = 2.6 that perspective drops onto the
 *      fairway is counted, exactly as a player would see it.
 *   2. SIZE. Its projected equivalent diameter falls between 0.5x and 2.0x the
 *      ball's. Below that it is grit; above it is a landform.
 *   3. VALUE. The rendered pixel luminance where it sits is within
 *      `DECOY_CONTRAST` of the ball's. Round 2 measured the desert offenders at
 *      2.10-2.92:1 from the ball, so 3.0:1 is the line that reproduces that
 *      finding rather than a threshold picked to flatter the fix.
 *
 * Steps 1 and 2 are geometry and are computed here, in the page. Step 3 needs
 * the RENDERED frame, which the page cannot measure without shipping megabytes
 * of pixels back through the debug channel — so `probe()` emits screen-space
 * coordinates and the PNG is sampled offline. See `scripts/` usage in the
 * round-3 report.
 *
 * KNOWN LIMIT, stated rather than hidden: there is no depth test, so an instance
 * hidden behind a hill is still reported and the offline sampler reads the
 * hill's pixels at that spot. That inflates the count slightly in both the
 * before and the after run, which is the only property a before/after comparison
 * needs.
 */
import * as THREE from "three";
import type { CourseLevel } from "../../levels";
import { SCALE } from "./coords";
import { getPlay } from "../play/aim";
import { equivalentDiameter } from "./scatter-value";

/** Ball diameter in world units — 13 px radius at SCALE 0.02. */
const BALL_DIAMETER = 0.52;
/** How far off the play line an object may sit and still be "on the strip". */
const PLAY_BAND_BALLS = 2.5;

export interface AuditInstance {
  species: string;
  /** World-space centre of the instance. */
  x: number;
  y: number;
  z: number;
  /** World-space equivalent diameter at this instance's scale. */
  diameter: number;
}

/** The value budget the build actually used — reported so a review can check it. */
export interface AuditBudget {
  /** 0 = temperate, 1 = polar, from materials.ts `polarity()`. */
  polar: number;
  /** Albedo ceiling for anything inside the ball's size range. */
  ground: number;
  /** Albedo ceiling for standing vegetation. */
  foliage: number;
  /** Albedo ceiling for objects decisively bigger than the ball. */
  bedform: number;
  /** Albedo at which a lit solid still clears 3:1 against THIS hole's ball. */
  ballSafe: number;
  /** Which ball this hole is played with. */
  ballPixelLuma: number;
}

interface Registration {
  hole: number;
  biome: string;
  level: CourseLevel;
  surfaceAt: (worldX: number) => number;
  instances: AuditInstance[];
  budget: AuditBudget;
  /**
   * The built meshes, so the audit surface can turn the whole field off.
   *
   * ISOLATION, and why a raw blob count is not evidence. The offline blob
   * counter (`reference/blob-decoy-count.py`) scores every bright component in
   * the play strip — which on a polar hole includes the BALL itself and includes
   * long terrain shelf-lip bands chopped into sub-95px segments by whatever
   * happens to stand in front of them. Neither is scatter and neither can be
   * fixed from these files, so a before/after on the raw number measures mostly
   * noise. Differencing the same frame against one with the field hidden is the
   * only way to attribute a blob to this workstream, and it is exactly how the
   * obstacle workstream disproved that hole 133's boulder field was theirs.
   */
  meshes: THREE.Object3D[];
}

let current: Registration | null = null;
let lastCamera: THREE.PerspectiveCamera | null = null;

/**
 * Latch the camera the scene is actually being drawn with.
 *
 * Same trick `props-pin` uses and for the same reason: this module is not a
 * Layer, so it never sees a frame. Hanging the latch off one scatter mesh's
 * `onBeforeRender` costs a function call per frame and is always the camera of
 * the frame the reviewer is about to screenshot, including the extra frames the
 * capture harness presents outside the fixed-rate loop.
 */
export function latchAuditCamera(mesh: THREE.Object3D): void {
  mesh.onBeforeRender = (_r, _s, camera) => {
    lastCamera = camera as THREE.PerspectiveCamera;
  };
}

/** Read one instance's world transform out of a baked InstancedMesh. */
export function collectInstances(
  species: string,
  mesh: THREE.InstancedMesh,
  geometry: THREE.BufferGeometry,
): AuditInstance[] {
  const out: AuditInstance[] = [];
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  geometry.boundingBox?.getSize(size);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  for (let i = 0; i < mesh.count; i += 1) {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    out.push({
      species,
      x: position.x,
      y: position.y + (size.y * scale.y) / 2,
      z: position.z,
      diameter: equivalentDiameter(size, scale.x),
    });
  }
  return out;
}

export function publishScatterAudit(registration: Registration): void {
  current = registration;
  window.__golfScatter = {
    hole: registration.hole,
    biome: registration.biome,
    instances: registration.instances.length,
    budget: registration.budget,
    probe,
    setVisible: (visible: boolean) => {
      for (const mesh of registration.meshes) mesh.visible = visible;
      return registration.meshes.length;
    },
    speciesVisible: (prefix: string, visible: boolean) => {
      let n = 0;
      for (const mesh of registration.meshes) {
        if (!mesh.name.startsWith(`scatter:${prefix}`)) continue;
        mesh.visible = visible;
        n += 1;
      }
      return n;
    },
  };
}

export function clearScatterAudit(hole: number): void {
  if (current?.hole !== hole) return;
  current = null;
  if (window.__golfScatter?.hole === hole) delete window.__golfScatter;
}

export interface ProbeHit {
  species: string;
  /** Normalised screen position, origin top-left, so the sampler can scale to any capture size. */
  u: number;
  v: number;
  /** Screen equivalent diameter as a FRACTION of frame width, for the same reason. */
  d: number;
  /** Size relative to the ball. 1.0 = exactly ball-sized on screen. */
  rel: number;
  /** Distance off the play line, in ball diameters. */
  band: number;
}

export interface ProbeResult {
  hole: number;
  biome: string;
  /** Ball's normalised screen position and diameter — the sampler needs its pixels too. */
  ball: { u: number; v: number; d: number; onScreen: boolean };
  /** Every instance that passes the play-strip and size tests. Value is judged offline. */
  candidates: ProbeHit[];
  /** Instances on the strip but outside the size window — reported for context, never counted. */
  offSize: number;
  /** Total instances considered. */
  total: number;
}

const projected = new THREE.Vector3();

function toScreen(camera: THREE.PerspectiveCamera, x: number, y: number, z: number): { u: number; v: number } {
  projected.set(x, y, z).project(camera);
  return { u: (projected.x + 1) / 2, v: (1 - projected.y) / 2 };
}

/**
 * Screen size of a world-space diameter at a given point, as a fraction of frame
 * width. Uses the camera's own distance to that point rather than a global
 * scale, because the hole is 54 units long and the near end is measurably closer
 * than the far end.
 */
function screenFraction(camera: THREE.PerspectiveCamera, diameter: number, x: number, y: number, z: number): number {
  const distance = Math.max(1e-3, camera.position.distanceTo(projected.set(x, y, z)));
  const frameHeight = 2 * Math.tan((camera.fov * Math.PI) / 360) * distance;
  const aspect = camera.aspect || 1;
  return diameter / (frameHeight * aspect);
}

function probe(): ProbeResult | null {
  const camera = lastCamera;
  if (!camera || !current) return null;
  const { level, surfaceAt, instances } = current;

  const ballPx = getPlay()?.physics.ball;
  const ballX = ballPx ? ballPx.x * SCALE : level.teeX * SCALE;
  const ballY = ballPx ? -ballPx.y * SCALE : surfaceAt(level.teeX * SCALE) + BALL_DIAMETER / 2;
  const ballScreen = toScreen(camera, ballX, ballY, 0);
  const ballD = screenFraction(camera, BALL_DIAMETER, ballX, ballY, 0);

  const candidates: ProbeHit[] = [];
  let offSize = 0;
  for (const item of instances) {
    const here = toScreen(camera, item.x, item.y, item.z);
    if (here.u < -0.02 || here.u > 1.02 || here.v < -0.02 || here.v > 1.02) continue;
    // The play line directly beneath this instance: same world x, z = 0, on the
    // ground. Comparing screen y against THAT is what makes a prop parked at
    // z = 2.6 count when perspective drops it onto the fairway.
    const line = toScreen(camera, item.x, surfaceAt(item.x), 0);
    const bandPx = Math.abs(here.v - line.v);
    // v is a fraction of frame HEIGHT, d a fraction of frame WIDTH. Convert.
    const ballDv = ballD * (camera.aspect || 1);
    const band = bandPx / Math.max(1e-6, ballDv);
    if (band > PLAY_BAND_BALLS) continue;
    const d = screenFraction(camera, item.diameter, item.x, item.y, item.z);
    const rel = d / Math.max(1e-9, ballD);
    if (rel < 0.5 || rel > 2.0) {
      offSize += 1;
      continue;
    }
    candidates.push({
      species: item.species,
      u: +here.u.toFixed(5),
      v: +here.v.toFixed(5),
      d: +d.toFixed(5),
      rel: +rel.toFixed(3),
      band: +band.toFixed(2),
    });
  }

  return {
    hole: current.hole,
    biome: current.biome,
    ball: {
      u: +ballScreen.u.toFixed(5),
      v: +ballScreen.v.toFixed(5),
      d: +ballD.toFixed(5),
      onScreen: ballScreen.u >= 0 && ballScreen.u <= 1 && ballScreen.v >= 0 && ballScreen.v <= 1,
    },
    candidates,
    offSize,
    total: instances.length,
  };
}

declare global {
  interface Window {
    /**
     * Verification surface for the capture harness. The game never calls it.
     * `probe()` returns every scatter instance that is on the play strip AND in
     * the ball's size window; the offline sampler then reads the captured PNG at
     * those coordinates and applies the value test.
     */
    __golfScatter?: {
      hole: number;
      biome: string;
      instances: number;
      budget: AuditBudget;
      probe: () => ProbeResult | null;
      /** Hide/show the entire scatter field. Returns the mesh count touched. */
      setVisible: (visible: boolean) => number;
      /** Hide/show one species by `scatter:<prefix>` match. Returns meshes touched. */
      speciesVisible: (prefix: string, visible: boolean) => number;
    };
  }
}
