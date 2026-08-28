/**
 * water.ts — water, sand, ice and rough hazard surfaces.
 *
 * OWNER: hazards workstream.
 *
 * `level.hazards` are horizontal PIXEL-space spans `{x, width, kind}` with no
 * height; the surface under them comes from `ctx.surfaceAt()`. This layer turns
 * each span into a real surface with real thickness. The geometric reasoning —
 * in particular why nothing here is allowed to sit *below* the authored terrain
 * line — is written up in hazard-geometry.ts and is worth reading before
 * changing any of the profile numbers in this file.
 *
 * Two gameplay facts constrain the art and are easy to forget:
 *
 *  1. The ball rolls on the authored heightfield. Sand, ice and rough are
 *     playable lies (friction 510 / 25 / 290 against 150 on fairway), so their
 *     surfaces hug `surfaceAt()` within a couple of centimetres. A picturesque
 *     sunken bunker would leave the ball hovering.
 *  2. Water is not a lie at all — entering it teleports the ball back. So water
 *     is free to own a full basin, and it gets one: a bank, a bed, and a body
 *     with genuine depth.
 *
 * Cost: one draw call per hazard, plus one more per pond for its bank. No render
 * targets and no extra passes — see the header of water-material.ts for the
 * reflection trade-off that buys.
 */
import * as THREE from "three";
import type { Hazard, HazardKind } from "../../levels";
import type { Layer, LayerContext, LayerFrame } from "../core/layer";
import { pxToWorldX } from "./coords";
import {
  buildBankGeometry,
  buildHazardGeometry,
  crownOffset,
  CUT_Z,
  FRONT_WALL_DROP,
  SHEET_BACK_Z,
  SHEET_FRONT_Z,
  type HazardColumn,
} from "./hazard-geometry";
import {
  createBankMaterial,
  createIceMaterial,
  createRoughMaterial,
  createSandMaterial,
  readLightingRig,
  sunDirectionOf,
  type LightingRig,
} from "./hazard-materials";
import { createWaterMaterial } from "./water-material";

/**
 * Column spacing along x. ~4 px at play framing, which is finer than any
 * feature in the shoreline wobble and keeps a pond under ~6k triangles; at half
 * this it cost 18k for no visible gain.
 */
const COLUMN_STEP = 0.075;
/**
 * How far a material skin blends back into the terrain outside its span.
 * Set against the terrain workstream's own 46 px hazard feather, so this edge
 * lands inside their soft footprint rather than cutting across it.
 */
const TUCK_WIDTH = 0.55;
/** Width of a pond's earth bank, outside the hazard span. */
const BANK_WIDTH = 0.78;
/** How far a pond's bank crest stands above its water line. */
const BANK_RISE = 0.075;

/** Smooth bowl: 0 at both ends, 1 across the middle. Used for material lenses. */
function bowl(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  const s = Math.sin(u * Math.PI);
  return s * s * (3 - 2 * s);
}

/**
 * A pond bed, explicitly two-part: a wide shallow shelf around the rim, then a
 * rounded deep middle.
 *
 * The shelf is doing real work and its width is not a taste call. It is the only
 * place the water is thin enough to show its bed, grow a foam line, or read as
 * turquoise rather than navy, and the pond is only ~5 world units across. A
 * plain `sin` bowl gives a shelf about three pixels wide at play distance, which
 * is why the first version had no visible shoreline at all.
 */
const SHELF_SPAN = 0.3;
const SHELF_DEPTH = 0.22;
function pondBed(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  const edge = Math.min(u, 1 - u) * 2;
  if (edge < SHELF_SPAN) {
    const t = edge / SHELF_SPAN;
    return SHELF_DEPTH * t * t * (3 - 2 * t);
  }
  // Past the shelf, deepen fast and then flatten. A symmetric ease gives a
  // V-shaped section that reads as a ditch; a real pond has a broad flat floor.
  const t = (edge - SHELF_SPAN) / (1 - SHELF_SPAN);
  return SHELF_DEPTH + (1 - SHELF_DEPTH) * (1 - Math.pow(1 - t, 2.2));
}

/** 1 inside the span, falling through 0 and tucking under the terrain outside. */
function tuck(distOutside: number): number {
  if (distOutside <= 0) return 1;
  const t = Math.min(distOutside / TUCK_WIDTH, 1);
  return 1 - t * t * (3 - 2 * t) * 2.6;
}

/** Deterministic per-hazard jitter — rough must not look extruded from a ruler. */
function jitter(seed: number, x: number): number {
  const v = Math.sin(x * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

interface HazardSpan {
  kind: HazardKind;
  x0: number;
  x1: number;
  seed: number;
}

/**
 * Normalise the authored hazard list: clamp to the hole, drop degenerate spans,
 * and merge same-kind overlaps. Two Antarctic holes ship overlapping ice spans
 * (125 and 135); rendering them as separate sheets would double the surface
 * along the overlap and z-fight.
 */
function prepareSpans(hazards: Hazard[], levelWidth: number): HazardSpan[] {
  const spans = hazards
    .map((hazard, index) => ({
      kind: hazard.kind,
      x0: pxToWorldX(Math.max(0, hazard.x)),
      x1: pxToWorldX(Math.min(levelWidth, hazard.x + hazard.width)),
      seed: index + 1,
    }))
    .filter((span) => span.x1 - span.x0 > 0.35)
    .sort((a, b) => a.x0 - b.x0);

  const merged: HazardSpan[] = [];
  for (const span of spans) {
    const previous = merged[merged.length - 1];
    if (previous && previous.kind === span.kind && span.x0 <= previous.x1) {
      previous.x1 = Math.max(previous.x1, span.x1);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

interface BuiltHazard {
  meshes: THREE.Mesh[];
  geometries: THREE.BufferGeometry[];
  materials: THREE.ShaderMaterial[];
}

/**
 * Build-time diagnostics for the capture harness. Not used by the game.
 *
 * `setLayerVisible('water', false)` hides this whole layer, which is enough to
 * ATTRIBUTE a measurement to it but not enough to say *which* hazard it came
 * from — a hole with a pond and a bunker gives one mask for both. Per-kind
 * toggles let a reviewer difference two frames and get the exact screen
 * footprint of the sand, the ice or the rough, which is the only way to sample
 * "the sand pixels" without hand-picking coordinates out of a screenshot.
 *
 * Mirrors `window.__golfProps` in props.ts, which exists for the same reason.
 */
/**
 * "bank" is not an authored hazard kind — it is the earth rim this file builds
 * around a pond — but it IS a surface the ball comes to rest on, so a review
 * has to be able to isolate and measure it separately from the water it holds.
 */
export type HazardProbeKind = HazardKind | "bank";

export interface HazardsReport {
  hole: number;
  spans: { kind: HazardKind; x0: number; x1: number }[];
  /** Show/hide every mesh of one hazard kind. Returns how many it touched. */
  setKindVisible: (kind: HazardProbeKind, visible: boolean) => number;
  /**
   * Show/hide just the CUT-FACE SECTION of one kind, leaving the top sheet
   * drawn. The two faces answer to different value budgets — the sheet is a
   * surface the ball rests on, the section is a vertical slice nothing can rest
   * on — so measuring the layer without separating them measures nothing.
   * Implemented as a draw-range trim (the section is a contiguous tail of the
   * index buffer), which costs the shipped frame nothing.
   */
  setSectionVisible: (kind: HazardProbeKind, visible: boolean) => number;
}

declare global {
  interface Window {
    __golfHazards?: HazardsReport;
  }
}

/**
 * A pond.
 *
 * The bank surface and the pond bed are one continuous field over (x, z). It is
 * evaluated from a single radial coordinate `s`: 0 at the deepest point, 1 where
 * the bank crest stands, and beyond 1 out into the blend back to the fairway.
 * The waterline is then not authored at all — it falls out as the contour where
 * that field crosses the water plane, which is why it curves, wobbles, and sits
 * exactly where the bank geometry actually is.
 */
function buildPond(span: HazardSpan, ctx: LayerContext, rig: LightingRig): BuiltHazard {
  const width = span.x1 - span.x0;

  let minTerr = Infinity;
  let maxTerr = -Infinity;
  for (let x = span.x0; x <= span.x1 + 1e-6; x += COLUMN_STEP) {
    const y = ctx.surfaceAt(x);
    minTerr = Math.min(minTerr, y);
    maxTerr = Math.max(maxTerr, y);
  }

  // The water plane sits a fixed hair above the LOWEST ground in the span, and
  // the pond then exists wherever the fairway is below it. That is both what
  // water does and what the renderer needs: the surface is guaranteed to clear
  // the terrain's uncarvable top face everywhere it is drawn.
  //
  // The earlier version chased `maxTerr` so the pond would fill the whole
  // authored span. On a sloped span that put the plane up to half a unit over
  // the low end, which needed an absurd bank to hold in, and clamping it back
  // produced ponds whose surface was hidden under the fairway while their
  // cross-section still showed — a slab of water with no top.
  // Reach for the top of the span so the pond fills the authored hazard — the
  // terrain workstream tints that whole footprint as submerged bed, and a pond
  // narrower than the tint leaves a dark stain beside the water. But cap the
  // reach: on a steep span chasing `maxTerr` puts the plane a third of a unit
  // over the low end, which needs an absurd bank to hold in. Past the cap the
  // pond simply shores out, and the section below is clipped to match.
  const waterLevel = Math.max(minTerr + 0.06, Math.min(maxTerr + 0.02, minTerr + 0.42));
  const crest = waterLevel + BANK_RISE;
  const poolDepth = THREE.MathUtils.clamp(width * 0.26, 0.68, 1.5);
  const drop = poolDepth + BANK_RISE;

  /**
   * Radial coordinate. 0 at the pond's centre, 1 on the bank crest, >1 out in
   * the blend. Lateral distance and "how far back in the slab" are combined with
   * a soft max so the corners round off instead of forming a rectangle, and a
   * low-frequency wobble keeps the resulting waterline from looking machined.
   */
  const shoreField = (x: number, z: number): number => {
    const u = (x - span.x0) / width;
    const lateral =
      x < span.x0
        ? 1 + (span.x0 - x) / BANK_WIDTH
        : x > span.x1
          ? 1 + (x - span.x1) / BANK_WIDTH
          : Math.abs(2 * u - 1);
    // Front of the slab is open (it is the cut face); the pond closes off toward
    // the back, giving a far shore instead of a channel running off the edge.
    const zt = THREE.MathUtils.clamp((z - SHEET_BACK_Z) / (SHEET_FRONT_Z - SHEET_BACK_Z), 0, 1);
    const t = THREE.MathUtils.clamp(zt / 0.42, 0, 1);
    const backness = 1 - t * t * (3 - 2 * t);
    const soft = Math.pow(Math.pow(lateral, 5) + Math.pow(backness, 5), 1 / 5);
    const wobble =
      0.055 * Math.sin(z * 1.7 + span.seed * 2.3) + 0.045 * Math.sin(x * 1.9 + span.seed * 5.1);
    return Math.max(0, soft + wobble * Math.min(1, soft * 1.6));
  };

  /**
   * Ground height at a point: basin inside the crest, blend to fairway outside.
   * Absolute world y, INCLUDING the slab's crown — the fairway falls 0.3 from
   * its centre line to its lip, which is three times the bank's whole rise. An
   * earlier version left the crown out and the shoreline test was wrong by more
   * than the bank was tall, which painted a foam ring around the entire pond.
   */
  const groundAt = (x: number, z: number): number => {
    const s = shoreField(x, z);
    const crown = crownOffset(z);
    if (s <= 1) return crest - drop * pondBed(0.5 * (1 - s)) + crown;
    const t = Math.min(s - 1, 1);
    return THREE.MathUtils.lerp(crest, ctx.surfaceAt(x) - 0.1, t * t * (3 - 2 * t)) + crown;
  };

  // Where the bank crosses the water plane, in `s`. Everything outside this is
  // dry, and the water sheet dives under the bank past it.
  let shoreS = 1;
  for (let i = 0; i <= 128; i += 1) {
    const s = i / 128;
    if (crest - drop * pondBed(0.5 * (1 - s)) >= waterLevel) {
      shoreS = s;
      break;
    }
  }

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.ShaderMaterial[] = [];
  const meshes: THREE.Mesh[] = [];

  const from = span.x0 - BANK_WIDTH - 0.25;
  const to = span.x1 + BANK_WIDTH + 0.25;
  const xs: number[] = [];
  for (let x = from; x <= to + 1e-6; x += COLUMN_STEP) xs.push(x);

  // ---- bank / bed -----------------------------------------------------------
  /**
   * Wetness, in the bank's own radial coordinate: 0 at the waterline, positive
   * under water, negative on dry land.
   *
   * The second term is not optional. Where the fairway rises above the water
   * plane the pond is clipped away, but the bank underneath still thinks it is
   * submerged and paints wet bed — which showed up as a large tan wedge of
   * riverbed sitting on a dry hillside beside the pond.
   */
  const wetnessAt = (x: number, z: number) =>
    Math.min(
      (shoreS - shoreField(x, z)) / Math.max(shoreS, 0.05),
      (waterLevel - ctx.surfaceAt(x)) * 6,
    );
  const bankGeometry = buildBankGeometry(xs, 8, groundAt, wetnessAt);
  const bankMaterial = createBankMaterial(ctx.level.palette, rig);
  const bank = new THREE.Mesh(bankGeometry, bankMaterial);
  bank.name = "hazard-bank";
  bank.receiveShadow = false;
  bank.castShadow = false;
  geometries.push(bankGeometry);
  materials.push(bankMaterial);
  meshes.push(bank);

  // ---- the water ------------------------------------------------------------
  const columns: HazardColumn[] = xs.map((x) => {
    // The cut-face section is sampled at the cut plane, where the pond is open.
    //
    // Its extent is decided by the shore field, NOT by "is the ground below the
    // water plane here". The fairway is crowned: at the slab's lip it sits 0.3
    // below its centre line, which is deeper than the bank is tall, so a height
    // test says the pond floods the whole hole and paints blue wings out along
    // the front edge. The shore field is the same coordinate the surface sheet
    // dives on, so both edges land in exactly the same place.
    const s = shoreField(x, CUT_Z);
    const bedY = groundAt(x, CUT_Z);
    // Close the section's silhouette at the waterline instead of leaving a
    // vertical blue lip where the crowned bed drops away under the shore.
    const close = THREE.MathUtils.smoothstep(s, shoreS * 0.82, shoreS);
    return {
      x,
      terrY: ctx.surfaceAt(x),
      topY: waterLevel,
      botY: THREE.MathUtils.lerp(Math.min(bedY, waterLevel), waterLevel, close),
      u: THREE.MathUtils.clamp((x - span.x0) / width, 0, 1),
      shore: THREE.MathUtils.clamp(s, 0, 1),
      // ...and only where the fairway itself is under water. Without this the
      // section paints water up a hillside, because the slab's crowned lip sits
      // 0.3 below its centre line and is technically "below the plane" there.
      plate: s <= shoreS && ctx.surfaceAt(x) < waterLevel + 0.04,
    };
  });

  const geometry = buildHazardGeometry(columns, {
    zSegments: 12,
    // Water is level: it must not be draped over the fairway's crown.
    crown: 0,
    // Past the shoreline the sheet dives under the ground rather than being
    // clipped to a polygon. Cheaper than generating a curved boundary, and it
    // makes the water's silhouette a genuine geometric intersection with the
    // bank rather than an approximation of one.
    //
    // It must dive HARD. The fairway falls 0.3 from its centre line to its lip,
    // so a gentle ramp leaves the sheet above the ground out at z = ±3.2 and
    // the pond grows blue wings along the front and back edges of the slab.
    sheetY: (x, z) => {
      const s = shoreField(x, z);
      if (s <= shoreS) return waterLevel;
      return Math.min(waterLevel - (s - shoreS) * 6, groundAt(x, z) - 0.02);
    },
    sheetBed: (x, z) => Math.min(groundAt(x, z), waterLevel),
  });
  const material = createWaterMaterial({
    palette: ctx.level.palette,
    continent: ctx.level.continent,
    rig,
    poolDepth,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "hazard-water";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  geometries.push(geometry);
  materials.push(material);
  meshes.push(mesh);

  return { meshes, geometries, materials };
}

/** Sand, ice and rough: a skin over the authored surface plus a section lens. */
function buildSkin(span: HazardSpan, ctx: LayerContext, rig: LightingRig): BuiltHazard {
  const width = span.x1 - span.x0;

  // Per-kind profile. `lift` is how far the skin stands proud of the authored
  // surface — it must stay positive inside the span so the skin occludes the
  // terrain's top face rather than being swallowed by it — and `thickness` is
  // the depth of the lens shown in the cut face.
  const profile = (u: number, x: number): { lift: number; thickness: number } => {
    const b = bowl(u);
    switch (span.kind) {
      case "sand": {
        // Raised lip at the mouth, shallow dish inside — the silhouette of a
        // bunker without moving the playing surface more than 2 cm.
        const rim = Math.max(0, 1 - Math.pow(Math.abs(2 * u - 1) * 1.25 - 1, 2) * 4);
        return { lift: 0.02 + 0.075 * rim, thickness: 0.3 + 0.34 * b };
      }
      case "ice":
        return { lift: 0.032 + 0.016 * b, thickness: 0.16 + 0.26 * b };
      default: {
        const scruff = jitter(span.seed, x * 7.3) * 0.028 + jitter(span.seed + 5, x * 21.7) * 0.016;
        return { lift: 0.046 + 0.02 * b + scruff, thickness: 0.38 + 0.12 * b };
      }
    }
  };

  /**
   * Distance outside the material's footprint, at a given depth into the slab.
   *
   * Two things stop the patch reading as a rectangular sticker, which is what a
   * plain `x0..x1` test gives: the boundary is pulled in toward the slab's lips
   * so the footprint is a lens rather than a plank, and it is jittered so no
   * edge is ever a straight line. The terrain workstream feathers its own hazard
   * tint over 46 px, so this edge lands inside their soft footprint.
   */
  const distOutside = (x: number, z: number): number => {
    const zt = Math.min(Math.abs(z) / SHEET_FRONT_Z, 1);
    const inset = width * 0.06 * zt * zt;
    const wiggle =
      (jitter(span.seed, x * 3.1 + z * 0.7) - 0.5) * 0.09 +
      (jitter(span.seed + 3, z * 2.3) - 0.5) * 0.07;
    const left = span.x0 + inset - x;
    const right = x - (span.x1 - inset);
    return Math.max(0, Math.max(left, right) + wiggle);
  };

  const columns: HazardColumn[] = [];
  const from = span.x0 - TUCK_WIDTH - 0.05;
  const to = span.x1 + TUCK_WIDTH + 0.05;
  for (let x = from; x <= to + 1e-6; x += COLUMN_STEP) {
    const terrY = ctx.surfaceAt(x);
    const u = THREE.MathUtils.clamp((x - span.x0) / width, 0, 1);
    const { lift, thickness } = profile(u, x);
    const cutFade = tuck(distOutside(x, CUT_Z));
    const topY = terrY + lift * cutFade;
    columns.push({
      x,
      terrY,
      topY,
      botY: topY - thickness,
      u,
      shore: THREE.MathUtils.clamp(Math.abs(2 * u - 1), 0, 1),
      plate: cutFade > 0.06,
    });
  }

  const geometry = buildHazardGeometry(columns, {
    zSegments: 4,
    sheetY: (x, z, column) => column.terrY + liftFor(column, x, z),
    // The section hangs off the top of the slab's front wall, not off the
    // surface at z = 0 — the crown and the fillet put 0.3 between them.
    plateDropY: FRONT_WALL_DROP,
  });

  function liftFor(column: HazardColumn, x: number, z: number): number {
    const u = column.u;
    const { lift } = profile(u, x);
    return lift * tuck(distOutside(x, z));
  }

  const material =
    span.kind === "sand"
      ? createSandMaterial(ctx.level.palette, rig)
      : span.kind === "ice"
        ? createIceMaterial(ctx.level.palette, rig)
        : createRoughMaterial(ctx.level.palette, rig);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `hazard-${span.kind}`;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return { meshes: [mesh], geometries: [geometry], materials: [material] };
}

export const buildWater = (ctx: LayerContext): Layer => {
  const group = new THREE.Group();
  group.name = "hazards";

  const spans = prepareSpans(ctx.level.hazards, ctx.level.width);
  if (spans.length === 0) {
    window.__golfHazards = {
      hole: ctx.level.globalIndex,
      spans: [],
      setKindVisible: () => 0,
      setSectionVisible: () => 0,
    };
    return { object: group };
  }

  const rig = readLightingRig(ctx.scene, ctx.level.palette);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.ShaderMaterial[] = [];
  const byKind = new Map<HazardProbeKind, THREE.Mesh[]>();

  for (const span of spans) {
    const built =
      span.kind === "water" ? buildPond(span, ctx, rig) : buildSkin(span, ctx, rig);
    for (const mesh of built.meshes) group.add(mesh);
    for (const mesh of built.meshes) {
      const key: HazardProbeKind = mesh.name === "hazard-bank" ? "bank" : span.kind;
      const bucket = byKind.get(key) ?? [];
      bucket.push(mesh);
      byKind.set(key, bucket);
    }
    geometries.push(...built.geometries);
    materials.push(...built.materials);
  }

  window.__golfHazards = {
    hole: ctx.level.globalIndex,
    spans: spans.map((s) => ({ kind: s.kind, x0: s.x0, x1: s.x1 })),
    setKindVisible: (kind, visible) => {
      const meshes = byKind.get(kind) ?? [];
      for (const mesh of meshes) mesh.visible = visible;
      return meshes.length;
    },
    setSectionVisible: (kind, visible) => {
      let touched = 0;
      for (const mesh of byKind.get(kind) ?? []) {
        const count = mesh.geometry.userData.sheetIndexCount as number | undefined;
        if (count === undefined) continue;
        mesh.geometry.setDrawRange(0, visible ? Infinity : count);
        touched += 1;
      }
      return touched;
    },
  };

  const sunDir = new THREE.Vector3();

  return {
    object: group,
    update: (frame: LayerFrame) => {
      // main.ts re-aims the sun at the camera every render, so re-read it rather
      // than trusting the direction captured at build time.
      sunDir.copy(sunDirectionOf(rig.light));
      for (const material of materials) {
        material.uniforms.uTime.value = frame.time;
        (material.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      }
    },
    dispose: () => {
      if (window.__golfHazards?.hole === ctx.level.globalIndex) delete window.__golfHazards;
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      group.clear();
    },
  };
};
