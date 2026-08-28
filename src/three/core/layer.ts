/**
 * layer.ts — the module contract that lets the scene be built in parallel.
 *
 * The remaster is assembled by many independent workstreams. If each one wired
 * itself into `main.ts` we would spend all our time resolving conflicts in a
 * single file, so instead every visual or simulation system implements this one
 * interface and is registered exactly once.
 *
 * RULES FOR LAYER AUTHORS:
 *  - Own your own file. Never edit `main.ts` or another layer's file.
 *  - `build()` is called on every hole change. Return everything you allocate so
 *    `dispose()` can free it — 140 holes of leaked GPU buffers is a real crash.
 *  - `update()` runs at the fixed physics rate. Do not read wall-clock time;
 *    use the `time` argument so captures stay deterministic.
 */
import type * as THREE from "three";
import type { CourseLevel } from "../../levels";

export interface LayerContext {
  level: CourseLevel;
  /** Lowest world-space y of the terrain slab — floor for water, roots, caves. */
  floorY: number;
  /** Surface height in WORLD units at a given world x. Already accounts for the y flip. */
  surfaceAt: (worldX: number) => number;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
}

export interface LayerFrame {
  /** Fixed simulation delta in seconds. */
  dt: number;
  /** Deterministic seconds since boot. Drive all animation from this. */
  time: number;
  camera: THREE.PerspectiveCamera;
  /** Ball position in world units, for effects that track it. */
  ballX: number;
  ballY: number;
}

export interface Layer {
  /** Added to the scene automatically when present. */
  object?: THREE.Object3D;
  update?: (frame: LayerFrame) => void;
  dispose?: () => void;
}

export type LayerFactory = (ctx: LayerContext) => Layer;

/** A layer that renders nothing — the starting point for an unimplemented system. */
export const emptyLayer: Layer = {};
