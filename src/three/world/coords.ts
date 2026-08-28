/**
 * coords.ts — THE SHARED SPATIAL CONTRACT. Every module must import from here.
 *
 * The existing game is authored in 2D screen pixels: +x right, **+y DOWN**, with
 * all 140 holes, every hand-tuned set piece and the fairness audit expressed in
 * that space. None of that is being re-authored, so the 3D world is a *view* of
 * the same numbers rather than a replacement for them.
 *
 * The mapping is deliberately trivial and lossless:
 *
 *     world.x =  px.x * SCALE
 *     world.y = -px.y * SCALE      // y flips: screen-down becomes world-up
 *     world.z =  0                 // play happens on a single plane
 *
 * Physics keeps running in raw pixel space (see play/physics.ts) so it stays
 * bit-identical to the tuned original and `ace-sim.mjs` remains valid. Only
 * rendering converts. If you ever find yourself tuning a physics constant to fix
 * something visual, you have crossed the boundary — fix the view instead.
 */
import * as THREE from "three";

/** World units per pixel. 1 unit = 50 px, so a 1650 px hole is 33 units long. */
export const SCALE = 0.02;

/** Half-depth of the playable slab in world units — the fairway is 2x this wide in z. */
export const FAIRWAY_HALF_DEPTH = 3.2;

/**
 * How far the soil cross-section extends below the lowest terrain point.
 * The exposed strata face is a core part of the look, not filler.
 */
export const SOIL_DEPTH = 9;

/** Grass ribbon thickness measured *normal to the surface*, in world units. */
export const GRASS_THICKNESS = 0.34;

export const pxToWorldX = (x: number): number => x * SCALE;
/** Note the sign flip — this is the single most common source of upside-down bugs. */
export const pxToWorldY = (y: number): number => -y * SCALE;
export const pxToWorldLength = (v: number): number => v * SCALE;

export const worldToPxX = (x: number): number => x / SCALE;
export const worldToPxY = (y: number): number => -y / SCALE;

/** Convert a pixel-space point to a world position on the play plane. */
export function pxToWorld(x: number, y: number, z = 0, target = new THREE.Vector3()): THREE.Vector3 {
  return target.set(pxToWorldX(x), pxToWorldY(y), z);
}

/**
 * Sample the terrain heightfield in PIXEL space with linear interpolation.
 *
 * This must stay numerically identical to the original `sampleTerrain` in
 * levels.ts — the ball rests where this says the ground is, and `carveGreen`
 * flattens a plateau at every cup on the assumption of exactly this lerp.
 */
export function sampleTerrainPx(points: { x: number; y: number }[], x: number): number {
  if (points.length === 0) return 0;
  if (x <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (x >= last.x) return last.y;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (x <= b.x) {
      const span = b.x - a.x;
      const t = span === 0 ? 0 : (x - a.x) / span;
      return a.y + (b.y - a.y) * t;
    }
  }
  return last.y;
}

/**
 * ---------------------------------------------------------------------------
 * The slab's cross-section. These are GEOMETRIC FACTS, not art choices.
 * ---------------------------------------------------------------------------
 *
 * world/terrain.ts sweeps the hole as a solid whose top is crowned and whose
 * edges roll off into a fillet. Anything that must sit ON that surface — hazard
 * skins, water banks, decals — has to reproduce the same profile exactly or it
 * will float above the ground or sink into it.
 *
 * They live here rather than in terrain.ts because two workstreams need them and
 * a mirrored copy is a silent drift waiting to happen: the hazards workstream
 * duplicated all three, and a later change to one file would have desynced the
 * hazard surfaces from the ground they sit on with no compile error to catch it.
 */

/** Radius of the rolled fillet at each edge of the top surface. */
export const SLAB_EDGE_ROLL = 0.2;

/** How far the crowned top falls from the centre line to the start of the fillet. */
export const SLAB_CROWN_DROP = 0.1;

/** Total drop from the crown's centre line down to the top of the front wall. */
export const SLAB_FRONT_WALL_DROP = -(SLAB_CROWN_DROP + SLAB_EDGE_ROLL);

/**
 * Height offset of the slab's top surface at a given z, relative to the authored
 * terrain height at the centre line. Always <= 0.
 */
export function slabCrownOffset(z: number): number {
  const inner = FAIRWAY_HALF_DEPTH - SLAB_EDGE_ROLL;
  const az = Math.abs(z);
  if (az <= inner) {
    const t = inner === 0 ? 0 : az / inner;
    return -SLAB_CROWN_DROP * t * t;
  }
  // Circular arc, NOT a cosine ease. Both share the same endpoints, so an
  // eased version looks correct at a glance and is wrong by a few millimetres
  // through the middle of the fillet — enough to lift a hazard skin off the
  // ground it is supposed to be lying on. sin(acos(c)) === sqrt(1 - c*c).
  const c = Math.min(Math.max((az - inner) / SLAB_EDGE_ROLL, 0), 1);
  return -SLAB_CROWN_DROP - SLAB_EDGE_ROLL + SLAB_EDGE_ROLL * Math.sqrt(1 - c * c);
}
