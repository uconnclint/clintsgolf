/**
 * props.ts — 3D obstacles, vegetation and landmark set pieces.
 *
 * OWNER: props workstream.
 *
 * WHAT THIS LAYER PUTS IN THE WORLD
 *  1. The 8 obstacle kinds, built to match their authored 2D colliders exactly
 *     (see props-obstacles.ts for why that is non-negotiable).
 *  2. The vegetation that grows in a rough lie. The hazard *surfaces* belong to
 *     the hazards workstream (world/water.ts); the tussocks are ours.
 *  3. `level.props`: the geography. 93 distinct landmark names across the 140
 *     holes, built as procedural low-poly models (landmark-models.ts).
 *  4. Instanced vegetation and clutter driven by continent + environment
 *     (props-scatter.ts).
 *
 * HOW IT STAYS CHEAP
 * Everything static is baked into a handful of merged, vertex-coloured buffers
 * at build time, split into a NEAR bucket (obstacles, hazards, close landmarks —
 * casts and receives shadows) and a FAR bucket (distant landmarks — outside the
 * sun's shadow frustum, so shadow work on them would be pure cost). Repeated
 * scatter uses InstancedMesh, one call per species. A busy hole lands around a
 * dozen draw calls for several hundred objects.
 */
import * as THREE from "three";
import type { Layer, LayerContext, LayerFrame } from "../core/layer";
import { SCALE } from "./coords";
import { resolveLandmark, NAMED_LANDMARKS, type LandmarkContext } from "./landmark-models";
import { biomeFor, derivePropColors, type Biome, type PropColors } from "./props-palette";
import { buildObstacle, type ObstacleContext } from "./props-obstacles";
import { buildPin, type PinRig } from "./props-pin";
import { buildScatter, type ScatterResult } from "./props-scatter";
import {
  createSink,
  hashString,
  makeRng,
  setSinkHaze,
  setSinkTransform,
  shade,
  type PropSink,
} from "./props-shared";

/**
 * Distance from the camera to the play plane, mirrored from play/camera.ts
 * (CAMERA_DISTANCE 45 + FAIRWAY_HALF_DEPTH 3.2). Used to keep a landmark's
 * apparent size stable no matter how far back it is placed — a model pushed to
 * z = -50 has to be twice the size to read the same. camera.ts is owned by
 * another workstream so the constant is duplicated rather than imported.
 */
const CAMERA_PLANE_DISTANCE = 48.2;

/**
 * Landmarks stand on the hole's MEAN surface height, not on the terrain directly
 * under them.
 *
 * The fairway is a slab cut out of the surrounding countryside and its local
 * height swings by nearly 3 world units across a hole. Standing a mountain on
 * whatever the fairway happens to be doing at that x makes the horizon lurch as
 * the camera pans. The backdrop layer picks its own ground datum the same way
 * (mean of 64 samples), so this also keeps landmarks and backdrop on one
 * consistent ground plane instead of two that disagree.
 */
const HORIZON_SAMPLES = 64;

/**
 * Landmarks are bedded slightly INTO the ground rather than balanced on it.
 *
 * The backdrop's distant plain is what every landmark stands on, and that plain
 * rolls by roughly +/-1.3 units around the mean height. Sitting a model exactly
 * on the mean means half of them float over a dip; burying the bottom of the
 * model instead means the worst case is a slightly shorter mountain, which
 * nobody can see. Cheap insurance against a layer we do not own.
 */
const GROUND_BED = 0.9;

/**
 * How much of the frame a landmark is allowed to own.
 *
 * The 2D game draws a landmark `180 * scale` px tall against a 540 px viewport —
 * up to 58% of frame height. The 3D camera shows a taller slice of world (793 px
 * of level space), and more importantly the reference this project is chasing
 * keeps its distant layers to roughly a quarter of frame height with the play
 * area owning the bottom half. Reproducing the 2D number literally gave a Giza
 * group half a screen tall looming over the fairway; this is the correction.
 */
const LANDMARK_APPARENT_SCALE = 0.56;

/** Landmarks nearer than this get shadows; beyond it they are outside the sun's frustum. */
const SHADOW_DEPTH_LIMIT = 21;

/** The 21 ambient landform names — quieter, pushed back, never the hero. */
const AMBIENT_NAMES = new Set([
  "savanna ridge",
  "distant highland",
  "acacia plain",
  "distant mountain",
  "river hills",
  "bamboo ridge",
  "meadow hills",
  "village ridge",
  "coastal bluff",
  "park hills",
  "pine ridge",
  "canyon mesa",
  "rainforest ridge",
  "highland slope",
  "river basin",
  "island ridge",
  "coral coast",
  "harbor hills",
  "snow ridge",
  "ice shelf",
  "polar hills",
]);

/** Build-time diagnostics, read by the capture harness. Not used by the game. */
export interface PropsReport {
  hole: number;
  obstacles: number;
  landmarks: number;
  genericLandmarks: string[];
  scatterInstances: number;
  meshes: number;
  triangles: number;
}

declare global {
  interface Window {
    __golfProps?: PropsReport;
  }
}

/* --------------------------------------------------------------- materials */

interface Materials {
  solid: THREE.MeshStandardMaterial;
  smooth: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  glow: THREE.MeshStandardMaterial;
  time: { value: number };
  dispose: () => void;
}

function createMaterials(): Materials {
  const time = { value: 0 };

  const solid = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
  const smooth = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: false, roughness: 0.84, metalness: 0 });

  const glass = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    flatShading: true,
    // Ice wants to look wet, not mirror-polished. There is no environment map in
    // this scene, so a near-zero roughness with a full clearcoat has nothing to
    // reflect: the specular layer eats the energy and every ice block renders as
    // a dark grey lump. These values keep a crisp highlight while leaving the
    // diffuse where it belongs.
    roughness: 0.24,
    metalness: 0,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
    ior: 1.31,
    // A trace of self-illumination stands in for the subsurface scattering that
    // makes real ice glow from within, and stops shadowed faces going to slate.
    emissive: new THREE.Color(0x9fd4ea),
    emissiveIntensity: 0.16,
    transparent: true,
    opacity: 0.92,
    // Convex ice blocks with depth-write on sort correctly against each other
    // and against the terrain; turning it off produces the classic transparency
    // pop as the camera pans.
    depthWrite: true,
  });

  const glow = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.35,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  // Falling water and lagoon shallows get a scrolling band so the scene is never
  // completely still — the reference achieves the same "alive at rest" feeling
  // with drifting clouds and an idling bird.
  glow.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\n varying vec3 vFlowPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n vFlowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n varying vec3 vFlowPos;\n uniform float uTime;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         float flow = sin(vFlowPos.y * 9.0 + vFlowPos.x * 1.7 - uTime * 5.5) * 0.5 + 0.5;
         float chop = sin(vFlowPos.x * 3.1 + uTime * 1.7) * 0.5 + 0.5;
         diffuseColor.rgb *= mix(0.84, 1.2, flow * 0.7 + chop * 0.3);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
         totalEmissiveRadiance += diffuseColor.rgb * 0.2;`,
      );
  };
  glow.customProgramCacheKey = () => "golf-props-glow-v1";

  return {
    solid,
    smooth,
    glass,
    glow,
    time,
    dispose: () => {
      solid.dispose();
      smooth.dispose();
      glass.dispose();
      glow.dispose();
    },
  };
}

/* --------------------------------------------------------------- the layer */

export const buildProps: (ctx: LayerContext) => Layer = (ctx: LayerContext) => {
  const { level, surfaceAt } = ctx;
  const group = new THREE.Group();
  group.name = `props:${level.id}`;

  const colors = derivePropColors(level);
  const biome = biomeFor(level);
  const materials = createMaterials();
  const disposables: THREE.BufferGeometry[] = [];

  // NEAR casts and receives shadows; FAR is beyond the sun's shadow frustum, so
  // shadow work on it would render a lot of triangles for no visible pixels.
  const near = createSink();
  const far = createSink();

  const genericLandmarks: string[] = [];
  let obstacleCount = 0;

  // The countryside datum every landmark stands on — see HORIZON_SAMPLES.
  const worldWidth = level.width * SCALE;
  let heightSum = 0;
  for (let i = 0; i <= HORIZON_SAMPLES; i += 1) heightSum += surfaceAt((worldWidth * i) / HORIZON_SAMPLES);
  const horizonY = heightSum / (HORIZON_SAMPLES + 1);

  /* ---- 1. hazards the ball can feel but the terrain does not draw ---------- */

  const obstacleCtx: ObstacleContext = {
    level,
    colors,
    sink: near,
    rng: makeRng(level.globalIndex * 7919 + 13),
    surfaceAt,
  };

  // The hazard SURFACES (sand, rough, ice, water) belong to the hazards
  // workstream in world/water.ts — painting them here too would z-fight. What
  // props adds is the vegetation that grows in rough: tussocks read as a lie you
  // have to play out of, which a flat colour patch alone never does.
  for (const hazard of level.hazards) {
    if (hazard.kind !== "rough") continue;
    const x0 = hazard.x * SCALE;
    const x1 = (hazard.x + hazard.width) * SCALE;
    const rng = makeRng(hashString(level.id) + Math.round(hazard.x));
    const tufts = Math.max(4, Math.round(hazard.width / 24));
    for (let i = 0; i < tufts; i += 1) {
      const x = x0 + (x1 - x0) * ((i + rng() * 0.8) / tufts);
      const z = (rng() < 0.5 ? -1 : 1) * (0.85 + rng() * 1.9);
      const h = 0.1 + rng() * 0.09;
      for (let k = 0; k < 4; k += 1) {
        const a = (k / 4) * Math.PI * 2 + rng();
        near.solid.add("cone5", shade(colors.leaf, 0.7 + rng() * 0.4), {
          pos: [x + Math.cos(a) * h * 0.3, surfaceAt(x) + h * 0.45, z + Math.sin(a) * h * 0.25],
          size: [h * 0.32, h, h * 0.22],
          rot: [Math.sin(a) * 0.5, a, -Math.cos(a) * 0.5],
        });
      }
    }
  }

  /* ---- 2. obstacles -------------------------------------------------------- */

  for (const obstacle of level.obstacles) {
    buildObstacle(obstacleCtx, obstacle);
    obstacleCount += 1;
  }

  /* ---- 3. landmarks -------------------------------------------------------- */

  const sails: { group: THREE.Group; speed: number }[] = [];

  for (let index = 0; index < level.props.length; index += 1) {
    const prop = level.props[index];
    const ambient = AMBIENT_NAMES.has(prop.name);
    const spec = resolveLandmark(prop.name, biome);
    if (!spec.specific && !genericLandmarks.includes(prop.name)) genericLandmarks.push(prop.name);

    const depth = spec.depth * (ambient ? 1.12 : 1);
    const sink = depth <= SHADOW_DEPTH_LIMIT ? near : far;

    // Keep apparent size independent of depth: the authored scale means "this
    // many pixels tall on screen", so a model pushed back has to grow to match.
    const perspective = (CAMERA_PLANE_DISTANCE + depth) / CAMERA_PLANE_DISTANCE;
    const apparentHeight =
      180 * prop.scale * SCALE * LANDMARK_APPARENT_SCALE * (spec.boost ?? 1) * (ambient ? 0.85 : 1);
    const modelScale = apparentHeight * perspective;

    const worldX = prop.x * SCALE;
    const baseY = horizonY - GROUND_BED;
    const haze = ambient ? 0.07 : 0;

    const rng = makeRng(hashString(`${level.id}:${prop.name}:${index}`));
    const landmarkCtx: LandmarkContext = { sink, colors, biome, rng, ambient };


    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(worldX, baseY, -depth),
      new THREE.Quaternion(),
      new THREE.Vector3(modelScale, modelScale, modelScale),
    );
    setSinkTransform(sink, matrix);
    setSinkHaze(sink, colors.skyHaze, hazeFor(depth) + haze);
    spec.build(landmarkCtx);
    setSinkTransform(sink, null);
    setSinkHaze(sink, colors.skyHaze, 0);

    if (/windmill/i.test(prop.name)) {
      sails.push(...buildWindmillSails(matrix, materials.solid, colors, disposables, index));
    }
  }

  /* ---- 4. bake the merged buckets ----------------------------------------- */

  let triangles = 0;
  let meshCount = 0;

  const emit = (sink: PropSink, bucket: "near" | "far") => {
    const entries: [THREE.BufferGeometry | null, THREE.Material, boolean][] = [
      [sink.solid.build(), materials.solid, true],
      [sink.smooth.build(), materials.smooth, true],
      [sink.glass.build(), materials.glass, true],
      [sink.glow.build(), materials.glow, false],
    ];
    for (const [geometry, material, casts] of entries) {
      if (!geometry) continue;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `props-${bucket}-${material.type}`;
      mesh.castShadow = casts && bucket === "near";
      mesh.receiveShadow = bucket === "near";
      group.add(mesh);
      disposables.push(geometry);
      triangles += geometry.getAttribute("position").count / 3;
      meshCount += 1;
    }
  };
  emit(near, "near");
  emit(far, "far");

  /* ---- 5. instanced scatter ------------------------------------------------ */

  let scatter: ScatterResult | null = null;
  try {
    scatter = buildScatter({
      level,
      colors,
      biome,
      surfaceAt,
      material: materials.solid,
      seed: level.globalIndex * 2654435761 + 909,
    });
    for (const mesh of scatter.meshes) group.add(mesh);
    triangles += scatter.triangles;
    meshCount += scatter.meshes.length;
  } catch (error) {
    console.error("[golf] scatter failed", error);
  }

  for (const sail of sails) group.add(sail.group);

  /* ---- 6. the pin, the pennant and the cup --------------------------------- */

  /**
   * Last in, deliberately. This is the only object in the layer that is allowed
   * to be loud — everything above is scenery whose job is to stay quiet enough
   * for the gold to be found in under a second. Kept in its own module because
   * it is the target of the game's only verb, not decoration.
   */
  let pin: PinRig | null = null;
  try {
    pin = buildPin({ level, surfaceAt, renderer: ctx.renderer });
    group.add(pin.object);
    triangles += pin.report.triangles;
    meshCount += pin.report.meshes;
  } catch (error) {
    console.error("[golf] pin failed", error);
  }

  window.__golfProps = {
    hole: level.globalIndex,
    obstacles: obstacleCount,
    landmarks: level.props.length,
    genericLandmarks,
    scatterInstances: scatter?.instances ?? 0,
    meshes: meshCount + sails.length,
    triangles: Math.round(triangles),
  };

  return {
    object: group,
    update(frame: LayerFrame) {
      materials.time.value = frame.time;
      for (const sail of sails) sail.group.rotation.z = frame.time * sail.speed;
      // Deterministic clock, never the wall clock — see core/layer.ts.
      pin?.update(frame.time, frame.camera);
    },
    dispose() {
      for (const geometry of disposables) geometry.dispose();
      scatter?.dispose();
      pin?.dispose();
      materials.dispose();
      group.clear();
      if (window.__golfProps?.hole === level.globalIndex) delete window.__golfProps;
    },
  };
};

/* ------------------------------------------------------------------ helpers */

/** Aerial perspective strength for a given depth. Scene fog does part of this. */
function hazeFor(depth: number): number {
  return Math.min(0.5, Math.max(0, (depth - 8) / 90) * 0.85);
}

/**
 * Windmill sails, the one thing here that moves under its own power. Two small
 * meshes on the four Netherlands holes; everything else stays baked.
 */
function buildWindmillSails(
  placement: THREE.Matrix4,
  material: THREE.Material,
  colors: PropColors,
  disposables: THREE.BufferGeometry[],
  index: number,
): { group: THREE.Group; speed: number }[] {
  // Hub positions in the windmill model's local space (see landmark-models.ts).
  const hubs = [
    { x: -0.72, y: 0.594, z: -0.22, s: 0.9 },
    { x: 0.55, y: 0.66, z: 0.28, s: 1.0 },
  ];
  const out: { group: THREE.Group; speed: number }[] = [];
  for (let i = 0; i < hubs.length; i += 1) {
    const hub = hubs[i];
    const sink = createSink();
    const s = hub.s;
    for (let blade = 0; blade < 4; blade += 1) {
      const angle = (blade / 4) * Math.PI * 2;
      const len = 0.46 * s;
      sink.solid.add("box", shade(colors.wood, 0.9), {
        pos: [Math.cos(angle) * len * 0.5, Math.sin(angle) * len * 0.5, 0],
        size: [len, 0.026 * s, 0.02 * s],
        rot: [0, 0, angle],
      });
      for (let r = 1; r <= 3; r += 1) {
        const t = (r / 3.4) * len;
        sink.solid.add("box", 0xf2ece0, {
          pos: [Math.cos(angle) * t, Math.sin(angle) * t, 0.012 * s],
          size: [0.055 * s, 0.1 * s, 0.008 * s],
          rot: [0, 0, angle],
        });
      }
    }
    const geometry = sink.solid.build();
    if (!geometry) continue;
    disposables.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const holder = new THREE.Group();
    holder.name = `windmill-sails-${index}-${i}`;
    holder.add(mesh);
    holder.applyMatrix4(placement);
    holder.position.add(new THREE.Vector3(hub.x, hub.y, hub.z).applyMatrix4(placement).sub(new THREE.Vector3().setFromMatrixPosition(placement)));
    out.push({ group: holder, speed: 0.35 + i * 0.12 });
  }
  return out;
}

/**
 * How many of the 93 authored prop names resolve to a hand-built model rather
 * than to a generic category. Currently all of them; kept as an export so a
 * regression here is visible rather than silent.
 */
export const MODELLED_LANDMARK_COUNT = NAMED_LANDMARKS.length;

export type { Biome };
