/**
 * cup.ts — RETIRED. The real cup, pin and pennant now live in
 * `world/props-pin.ts`, built by the props layer.
 *
 * WHY THIS FILE STILL EXISTS
 * It used to draw a stopgap flat-vector pin billboarded in front of the slab:
 * a ~3%-of-frame-height triangle in `level.palette.accent` — a colour already
 * spent on landmark trim, roofs and ribbons — over a dark blob that read as a
 * bucket standing on the grass rather than as a hole cut into it. Round 1's
 * reviewers led with "no flag, no pin, no cup renders anywhere", and while the
 * geometry was in fact being drawn, it was small enough, dull enough and (once
 * the `green` camera preset drifted back toward the ball) off-frame often enough
 * that "anywhere" was a fair summary.
 *
 * Replacing it meant it had to stop drawing, or the two pins would overlap. But
 * `play/aim.ts` builds, updates and disposes this marker, and aim.ts belongs to
 * another workstream and is being edited concurrently — deleting the module
 * would break its build. So the export survives as a no-op with a real
 * `THREE.Group`, honouring the same interface and costing zero draw calls.
 *
 * TO FINISH THE REMOVAL (aim.ts owner): drop the `createCup` import at
 * aim.ts:59, the `createCup(level)` call and `cup.object` from the `root.add`
 * at aim.ts:164-165, `cup.update(frame.camera)` in `update`, and `cup.dispose()`
 * in `dispose`. Then delete this file.
 */
import * as THREE from "three";
import type { CourseLevel } from "../../levels";

export interface CupMarker {
  object: THREE.Group;
  /** Kept for interface compatibility with `play/aim.ts`. Does nothing. */
  update: (camera: THREE.PerspectiveCamera) => void;
  dispose: () => void;
}

export function createCup(level: CourseLevel): CupMarker {
  // An empty group allocates no geometry, no material and no draw call. It is
  // added to the play root and transforms nothing.
  const group = new THREE.Group();
  group.name = `cup-retired:${level.id}`;
  return {
    object: group,
    update: () => {},
    dispose: () => {},
  };
}
