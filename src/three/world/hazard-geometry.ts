/**
 * hazard-geometry.ts — the shape of a hazard, and why it has that shape.
 *
 * OWNER: hazards workstream.
 *
 * ## The one constraint that dictates everything here
 *
 * The camera is a long lens pitched a few degrees down. At that angle you see a
 * strip of the fairway's top face roughly `slabDepth * sin(pitch)` tall — under
 * a world unit — and, critically, **you cannot see anything that sits below the
 * terrain's top face**, because the terrain is one opaque extruded solid owned
 * by another workstream and we are not allowed to carve it.
 *
 * A literal sunken pond is therefore invisible: the uncarvable top face at
 * `terrainY` occludes every fragment beneath it. So the hazards are built the
 * other way round:
 *
 *  - **Every hazard surface sits slightly ABOVE `terrainY`**, so it occludes the
 *    terrain's top face instead of being occluded by it. Water sits in a basin
 *    whose rim is a raised bank — a golf-course pond edge, which is what real
 *    courses build anyway. Sand/ice/rough are thin skins laid over the authored
 *    surface, which is also what physics assumes (the ball rolls on the authored
 *    heightfield; only `water` teleports it back).
 *  - **The depth lives in the cut face.** The reference game's whole visual
 *    identity is a vertical slice through the earth, and the slab already
 *    presents a cross-section at z = +3.3. So each hazard also emits a strip
 *    just in front of that plane showing the material in section — the pond's
 *    full depth, the bunker's sand lens, the ice slab's blue interior. That
 *    strip is the hazard's largest on-screen element and it is where the
 *    volumetric shading work goes.
 *
 * Both pieces are emitted into a single BufferGeometry (one draw call) and told
 * apart in the shader by the `aFace` attribute.
 */
import * as THREE from "three";
import { FAIRWAY_HALF_DEPTH } from "./coords";

/**
 * ## The slab's cross-section, mirrored
 *
 * world/terrain.ts sweeps a 17-slot ring: a vertical wall at z = ±3.2, a
 * quarter-round fillet of radius 0.2 rolling onto the top, and a crowned top
 * surface that falls 0.1 from the centre line to the lip. A hazard surface laid
 * out as a flat plate across that cross-section reads exactly like a flat plate
 * — it hovers over the crown in the middle and cuts across the rounded lip at
 * the edges. So every hazard sheet is swept over the same profile, which is also
 * the reference's own trick: the material skin follows the contour, it does not
 * sit on top of it.
 *
 * These three numbers mirror private constants in terrain.ts. They are geometric
 * facts about the slab rather than art choices, but if the slab's cross-section
 * is ever reshaped they must move together.
 */
// Re-exported from coords.ts, which is the single home for the slab's geometric
// facts. These were previously duplicated here; a later change to terrain.ts
// would have silently desynced hazard surfaces from the ground under them.
export { SLAB_EDGE_ROLL, SLAB_CROWN_DROP } from "./coords";
import { SLAB_EDGE_ROLL, SLAB_CROWN_DROP } from "./coords";
export const SLAB_FRONT_Z = FAIRWAY_HALF_DEPTH;
/** Cut-face strip plane: in front of the slab wall so it is never z-fought. */
export const CUT_Z = SLAB_FRONT_Z + 0.03;
/** Drop from the surface at z = 0 to the top of the slab's front wall. */
export const FRONT_WALL_DROP = -(SLAB_CROWN_DROP + SLAB_EDGE_ROLL);
/** Front edge of the top sheet: just BEHIND the wall, so no overhang shows. */
export const SHEET_FRONT_Z = SLAB_FRONT_Z - 0.006;
/** Back edge of the top sheet: a hair past the slab so no sliver of grass shows. */
export const SHEET_BACK_Z = -SLAB_FRONT_Z + 0.006;

export interface RingSlot {
  z: number;
  /** Height of the slab's surface here, relative to its height at z = 0. */
  dy: number;
}

/**
 * Height of the slab's surface at a given z, relative to its height at z = 0.
 * Anything that has to sit a known distance above or below the fairway needs
 * this: the crown and the fillet put 0.3 of world unit between the middle of the
 * slab and its lip, which is three times a bunker's whole lift.
 */
export function crownOffset(z: number): number {
  const inner = FAIRWAY_HALF_DEPTH - SLAB_EDGE_ROLL;
  const az = Math.abs(z);
  if (az <= inner) {
    const t = az / inner;
    return -SLAB_CROWN_DROP * t * t;
  }
  const c = THREE.MathUtils.clamp((az - inner) / SLAB_EDGE_ROLL, 0, 1);
  const a = Math.acos(c);
  return -SLAB_CROWN_DROP - SLAB_EDGE_ROLL + SLAB_EDGE_ROLL * Math.sin(a);
}

/** The slab's cross-section, front lip to back lip, as (z, dy) pairs. */
export function slabRing(topSegments: number): RingSlot[] {
  const inner = FAIRWAY_HALF_DEPTH - SLAB_EDGE_ROLL;
  const arc = 4;
  const ring: RingSlot[] = [];
  const fillet = (a: number, sign: number) => ({
    z: sign * (inner + SLAB_EDGE_ROLL * Math.cos(a)),
    dy: -SLAB_CROWN_DROP - SLAB_EDGE_ROLL + SLAB_EDGE_ROLL * Math.sin(a),
  });
  for (let k = 0; k < arc; k += 1) ring.push(fillet((k / arc) * (Math.PI / 2), 1));
  const seg = Math.max(2, topSegments);
  for (let j = 0; j <= seg; j += 1) {
    const t = 1 - (2 * j) / seg;
    ring.push({ z: t * inner, dy: -SLAB_CROWN_DROP * t * t });
  }
  for (let k = arc - 1; k >= 0; k -= 1) ring.push(fillet((k / arc) * (Math.PI / 2), -1));
  // Pull the outermost slots a hair inside the wall so nothing pokes in front.
  ring[0].z = SHEET_FRONT_Z;
  ring[ring.length - 1].z = SHEET_BACK_Z;
  return ring;
}

export interface HazardColumn {
  /** World x. */
  x: number;
  /** Authored terrain surface at this x, world units. */
  terrY: number;
  /** Top of the hazard surface. Always >= terrY inside the hazard. */
  topY: number;
  /** Bottom of the cut-face section. Only meaningful where `plate` is true. */
  botY: number;
  /** 0..1 across the hazard footprint. */
  u: number;
  /** 0 at the material's centre, 1 at its outer boundary — drives foam/frost. */
  shore: number;
  /** Emit a cut-face section at this column? */
  plate: boolean;
}

export interface HazardGeometryOptions {
  /** Subdivisions across the flat top of the slab. Water wants more (2D shoreline). */
  zSegments: number;
  /** Per-vertex surface height. Defaults to the column's flat `topY`. */
  sheetY?: (x: number, z: number, column: HazardColumn) => number;
  /** Per-vertex bed height under the surface. Defaults to the column's `botY`. */
  sheetBed?: (x: number, z: number, column: HazardColumn) => number;
  /**
   * How much of the slab's crown-and-fillet profile the sheet follows.
   * 1 for a material skin laid on the fairway; 0 for water, which is level by
   * definition and would look wrong draped over a crown.
   */
  crown?: number;
  /** Vertical offset applied to the cut-face section only. */
  plateDropY?: number;
}

/**
 * Build the combined "top sheet + cut-face section" geometry for one hazard.
 *
 * Attribute contract consumed by every hazard material:
 *   aFace   0 = top sheet, 1 = cut-face section
 *   aU      0..1 along the hazard
 *   aShore  0 centre .. 1 outer boundary
 *   aTerrY  authored terrain height at this column
 *   aTopY   hazard surface height at this vertex
 *   aBotY   bed / lens bottom at this vertex
 *   aDepthT 0 at the top of the section, 1 at its bottom (0 on the sheet)
 */
export function buildHazardGeometry(
  columns: HazardColumn[],
  options: HazardGeometryOptions,
): THREE.BufferGeometry {
  const n = columns.length;
  const sheetY = options.sheetY ?? ((_x, _z, column) => column.topY);
  const sheetBed = options.sheetBed ?? ((_x, _z, column) => column.botY);
  const crown = options.crown ?? 1;
  const plateDrop = options.plateDropY ?? 0;
  const ring = slabRing(options.zSegments);
  const zSeg = ring.length - 1;

  const position: number[] = [];
  const normal: number[] = [];
  const aFace: number[] = [];
  const aU: number[] = [];
  const aShore: number[] = [];
  const aTerrY: number[] = [];
  const aTopY: number[] = [];
  const aBotY: number[] = [];
  const aDepthT: number[] = [];
  const index: number[] = [];

  const push = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    face: number,
    column: HazardColumn,
    topY: number,
    botY: number,
    depthT: number,
  ) => {
    position.push(x, y, z);
    normal.push(nx, ny, nz);
    aFace.push(face);
    aU.push(column.u);
    aShore.push(column.shore);
    aTerrY.push(column.terrY);
    aTopY.push(topY);
    aBotY.push(botY);
    aDepthT.push(depthT);
  };

  // ---- 1. Top sheet: the hazard surface, extruded through the slab depth ----
  for (let i = 0; i < n; i += 1) {
    const column = columns[i];
    for (const slot of ring) {
      const y = sheetY(column.x, slot.z, column) + slot.dy * crown;
      push(column.x, y, slot.z, 0, 1, 0, 0, column, y, sheetBed(column.x, slot.z, column), 0);
    }
  }
  const stride = zSeg + 1;
  for (let i = 0; i < n - 1; i += 1) {
    for (let j = 0; j < zSeg; j += 1) {
      const a = i * stride + j;
      const b = a + stride;
      // Wound so the +y normal faces the camera, which sits above the plane.
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  // Everything emitted from here on is the cut-face section, and it is emitted
  // AFTER the whole top sheet — which means the section is a contiguous tail of
  // the index buffer. Recorded so the capture harness can hide it with a
  // `setDrawRange`, at zero cost to the shipped frame. The two faces answer to
  // different value budgets (the sheet is a play surface, the section is not),
  // so a review that cannot separate them cannot check either.
  const sheetIndexCount = index.length;

  // ---- 2. Cut-face section: the money shot, one quad strip in x-y ----------
  // Emitted as contiguous runs so a hazard interrupted by a rise in the terrain
  // does not stretch a triangle across the gap.
  let runStart = -1;
  const flushRun = (endExclusive: number) => {
    if (runStart < 0) return;
    const count = endExclusive - runStart;
    if (count >= 2) {
      const base = position.length / 3;
      for (let i = runStart; i < endExclusive; i += 1) {
        const column = columns[i];
        const top = column.topY + plateDrop;
        const bot = column.botY + plateDrop;
        push(column.x, top, CUT_Z, 0, 0, 1, 1, column, top, bot, 0);
        push(column.x, bot, CUT_Z, 0, 0, 1, 1, column, top, bot, 1);
      }
      for (let i = 0; i < count - 1; i += 1) {
        const a = base + i * 2;
        index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    }
    runStart = -1;
  };
  for (let i = 0; i < n; i += 1) {
    const usable = columns[i].plate && columns[i].topY - columns[i].botY > 1e-4;
    if (usable && runStart < 0) runStart = i;
    if (!usable) flushRun(i);
  }
  flushRun(n);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("aFace", new THREE.Float32BufferAttribute(aFace, 1));
  geometry.setAttribute("aU", new THREE.Float32BufferAttribute(aU, 1));
  geometry.setAttribute("aShore", new THREE.Float32BufferAttribute(aShore, 1));
  geometry.setAttribute("aTerrY", new THREE.Float32BufferAttribute(aTerrY, 1));
  geometry.setAttribute("aTopY", new THREE.Float32BufferAttribute(aTopY, 1));
  geometry.setAttribute("aBotY", new THREE.Float32BufferAttribute(aBotY, 1));
  geometry.setAttribute("aDepthT", new THREE.Float32BufferAttribute(aDepthT, 1));
  geometry.setIndex(index);
  geometry.userData.sheetIndexCount = sheetIndexCount;
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Build the bank that holds a pond in — a genuine 2D surface in (x, z), not an
 * extruded trough.
 *
 * That distinction is the difference between a pond and a swimming pool. A
 * profile that only varies in x gives two dead-straight shorelines running away
 * from the camera and the water reads as a rectangular tank dropped into the
 * fairway. Letting the bank close around the back of the slab, with a little
 * lateral wobble, gives a curved waterline — and the waterline is the single
 * most legible thing about a body of water.
 */
export function buildBankGeometry(
  xs: number[],
  zSegments: number,
  yAt: (x: number, z: number) => number,
  wetnessAt: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const ring = slabRing(zSegments);
  const zSeg = ring.length - 1;
  const position: number[] = [];
  const aWet: number[] = [];
  const index: number[] = [];

  for (const x of xs) {
    for (const slot of ring) {
      // `yAt` is absolute: the pond's own field already folds in crownOffset(),
      // because its shoreline has to be computed in the same space the water
      // plane lives in.
      position.push(x, yAt(x, slot.z), slot.z);
      aWet.push(wetnessAt(x, slot.z));
    }
  }
  const stride = zSeg + 1;
  for (let i = 0; i < xs.length - 1; i += 1) {
    for (let j = 0; j < zSeg; j += 1) {
      const a = i * stride + j;
      const b = a + stride;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("aWet", new THREE.Float32BufferAttribute(aWet, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
