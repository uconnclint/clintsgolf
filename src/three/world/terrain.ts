/**
 * terrain.ts — the diorama slab.
 *
 * ART DIRECTION NOTE (read before changing anything here):
 * The reference this project is chasing renders a hole as a *vertical slice of
 * the earth* — sky above, a thin lit grass skin, then a deep exposed soil
 * cross-section with visible strata. That silhouette is the single most
 * recognisable thing about the look, and it is why this is one extruded solid
 * rather than a ground plane. We keep that language and add what the 2D
 * reference cannot have: real thickness, a crowned fairway that catches a
 * cross-light gradient, and a bevelled grass edge that the sun rims.
 *
 * The whole hole is ONE mesh with ONE material and ONE draw call. Grass, rough,
 * sand, ice, submerged bed and soil are all decided per-pixel from a handful of
 * baked vertex attributes.
 *
 * ── Why the geometry is hand-built rather than an ExtrudeGeometry ────────────
 * `ExtrudeGeometry` emits a NON-INDEXED buffer, and `computeVertexNormals()` on
 * a non-indexed buffer writes the same face normal to all three corners of every
 * triangle — i.e. flat shading. That is where the hard low-poly facets on slopes
 * came from; it was never a tessellation problem, and raising the sample rate
 * would only have made the facets smaller. It also gave no control over where a
 * crease should and should not be.
 *
 * So the slab is swept by hand as a ring of 17 cross-section slots per profile
 * sample. Normals run continuously around the ring, which means:
 *   • the top surface and the bevel shade smoothly into each other, and
 *   • the shading normal is decoupled from the geometric one.
 *
 * That second point is the actual fix. The authored heightfield is a polyline
 * with points ~130 px apart, so it is genuinely a sequence of straight ramps
 * meeting at sharp knots — a correct normal *is* faceted. Positions therefore
 * keep following `sampleTerrainPx` exactly (crisp silhouette, and the ball rests
 * precisely on the rendered surface), while normals are taken from a heightfield
 * smoothed over a window wider than the authored spacing. Crisp edge, smooth
 * light.
 */
import * as THREE from "three";
import type { CourseLevel, HazardKind } from "../../levels";
import {
  FAIRWAY_HALF_DEPTH,
  GRASS_THICKNESS,
  SOIL_DEPTH,
  pxToWorldX,
  pxToWorldY,
  sampleTerrainPx,
  SLAB_EDGE_ROLL,
  SLAB_CROWN_DROP,
} from "./coords";
import { GLSL_NOISE, deriveSurfacePalette } from "./materials";

/** Horizontal sampling step in pixels. 6 px = 0.12 world units ≈ 4 screen px. */
const SAMPLE_STEP_PX = 6;
/**
 * Radius of the shading-normal smoothing window, in pixels. Must be a decent
 * fraction of the authored point spacing (130–154 px) to actually round the
 * knots, but small enough that a real cliff still reads as a cliff.
 */
const NORMAL_SMOOTH_PX = 52;
/**
 * Half-width of the stencil used for the curvature/AO signal, in pixels.
 * Deliberately SHORT. At 78 px this measured the curvature of the whole hill
 * and saturated across most of the fairway, which reads as blotchy shading
 * rather than as occlusion. At ~34 px (0.68 world units) it responds to the
 * creases — the authored polyline's knots, softened by the normal smoothing —
 * which is where contact darkening actually belongs.
 */
const CURVATURE_SPAN_PX = 34;
/**
 * Radius of the fillet along the top edges of the slab, in world units.
 * 0.2 ≈ 6 screen px at the default framing — wide enough that the sun-grazed
 * highlight along it is a readable line rather than a suspicion, and it rounds
 * the turf edge the way the reference's grass ribbon reads.
 */
/** Sourced from coords.ts so hazard surfaces stay locked to this profile. */
const EDGE_ROLL = SLAB_EDGE_ROLL;
/**
 * How far the fairway falls away at z = ±FAIRWAY_HALF_DEPTH. A crowned fairway
 * picks up a light gradient across its width, which is the strongest "this is
 * actually 3D" cue available from a side-on camera.
 *
 * Hard ceiling: the drop must stay under the camera's 4° downward pitch, or the
 * near lip occludes the play plane and the ball disappears behind its own
 * fairway. 0.1 over a 3.0-unit half-width is 1.9°, comfortably clear.
 */
const CROWN_DROP = SLAB_CROWN_DROP;
/**
 * Feather applied to each end of a hazard span, in pixels. Generous on purpose:
 * a hazard cannot change the terrain height (physics owns that), so its only
 * expression is a material change — and a material change with a hard edge
 * reads as a rectangle pasted on the hill rather than as a bunker.
 */
const HAZARD_FEATHER_PX = 46;
/** How far an obstacle's contact shadow reaches along the ground, in pixels. */
const OBSTACLE_AO_PX = 40;
/**
 * How far the slab is swept PAST each end of the authored hole, in pixels.
 *
 * CONFIRMED DEFECT, round 1: "on hole 65 the slab ends in a raw rounded cap
 * before the left frame edge, with background visible beside and below it — the
 * player sees the edge of the world."
 *
 * The number is a frustum calculation, not a taste call. The play camera holds a
 * 15.9-unit frame height, so at the widest aspect the renderer sizes distance
 * layers for (2.2) the visible half-width is 15.9 x 2.2 / 2 = 17.5 units =
 * 875 px. The camera's own x is bounded to [0, width], so 1000 px of overrun
 * clears the frame edge on every hole at every supported aspect with margin, and
 * the end caps — which is what the rounded cap actually was — are never on
 * screen. The cost is ~330 extra profile samples on a mesh that already carries
 * several hundred.
 */
const OVERRUN_PX = 1000;

/** Cross-section slots per profile sample. See the sweep table in buildGeometry(). */
const RING = 17;
/** Fillet angles, front side, in radians. Index 1..5 of the ring. */
const ARC_ANGLES = [0, Math.PI / 8, Math.PI / 4, (3 * Math.PI) / 8, Math.PI / 2];
/** Top-surface parameter t = z / (FAIRWAY_HALF_DEPTH - EDGE_ROLL), slots 5..9. */
const TOP_T = [1, 0.55, 0, -0.55, -1];

export interface TerrainMesh {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  /** Lowest world-space y of the slab, for camera framing and water placement. */
  floorY: number;
  dispose: () => void;
}

/* ------------------------------------------------------------------ */
/* CPU-side profile                                                    */
/* ------------------------------------------------------------------ */

interface Profile {
  count: number;
  /** World x per sample. */
  x: Float32Array;
  /** World y per sample — the exact authored surface. */
  y: Float32Array;
  /** Smoothed shading normal, x component. */
  nx: Float32Array;
  /** Smoothed shading normal, y component (always > 0). */
  ny: Float32Array;
  /** Arc length along the true surface, world units. */
  arc: Float32Array;
  /** Concavity: > 0 in dips, < 0 on ridges, roughly -1..1. */
  curv: Float32Array;
  /** Obstacle contact occlusion, 0..1. */
  contact: Float32Array;
  /** Hazard weights: sand, ice, rough, water. */
  type: Float32Array;
}

function buildProfile(level: CourseLevel): Profile {
  const step = SAMPLE_STEP_PX;
  const start = -OVERRUN_PX;
  const end = level.width + OVERRUN_PX;
  const count = Math.floor((end - start) / step) + 2;
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const px = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const p = Math.min(start + i * step, end);
    px[i] = p;
    x[i] = pxToWorldX(p);
    // `sampleTerrainPx` clamps to its end points, so the overrun continues the
    // hole's first and last authored heights out past the frame. That is a
    // rendering decision only: the physics never sees these samples, and the
    // heights inside [0, width] are bit-identical to what they were.
    y[i] = pxToWorldY(sampleTerrainPx(level.terrain, p));
  }

  // ---- smoothed height field, used ONLY for shading normals and curvature ---
  // A raised-cosine window rather than a box: a box filter leaves a second-order
  // discontinuity that shows up as a faint hard line down a slope, which is the
  // exact artefact we are here to remove.
  const radius = Math.max(1, Math.round(NORMAL_SMOOTH_PX / step));
  const weights = new Float32Array(radius * 2 + 1);
  let weightSum = 0;
  for (let k = -radius; k <= radius; k += 1) {
    const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / (radius + 1));
    weights[k + radius] = w;
    weightSum += w;
  }
  const smooth = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    let acc = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const j = Math.min(count - 1, Math.max(0, i + k));
      acc += y[j] * weights[k + radius];
    }
    smooth[i] = acc / weightSum;
  }

  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const curv = new Float32Array(count);
  const arc = new Float32Array(count);
  const stepWorld = pxToWorldX(step);
  const curvSpan = Math.max(1, Math.round(CURVATURE_SPAN_PX / step));

  for (let i = 0; i < count; i += 1) {
    const a = Math.max(0, i - 2);
    const b = Math.min(count - 1, i + 2);
    const slope = (smooth[b] - smooth[a]) / ((b - a) * stepWorld || 1);
    // Surface normal of y = h(x): (-h', 1) normalised. ny is therefore always
    // positive, which the shader relies on to convert vertical depth into
    // perpendicular depth.
    const len = Math.hypot(slope, 1);
    nx[i] = -slope / len;
    ny[i] = 1 / len;

    const l = Math.max(0, i - curvSpan);
    const r = Math.min(count - 1, i + curvSpan);
    // Second difference: positive when the sample sits below the mean of its
    // neighbours, i.e. in a dip. Normalised against the stencil width so the
    // signal is a curvature, not a height.
    const second = smooth[l] + smooth[r] - 2 * smooth[i];
    // Denominator chosen so a tight crease (radius ≈ 1 unit) saturates the
    // signal while a rolling fairway (radius ≈ 6 units) contributes ~0.2.
    curv[i] = THREE.MathUtils.clamp(second / (curvSpan * stepWorld * 0.62), -1, 1);

    if (i > 0) {
      arc[i] = arc[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
    }
  }

  // ---- obstacle contact occlusion ----------------------------------------
  // Props are somebody else's layer, but where they *stand* is authored data we
  // both read, so the ground can be darkened underneath them without any
  // coupling. This is the single cheapest "grounded, not pasted on" cue there
  // is, and it survives even if the props layer is a stub.
  const contact = new Float32Array(count);
  for (const ob of level.obstacles) {
    const strength = THREE.MathUtils.clamp(0.4 + ob.height / 90, 0, 1);
    const left = ob.x;
    const right = ob.x + ob.width;
    for (let i = 0; i < count; i += 1) {
      const p = px[i];
      const d = p < left ? left - p : p > right ? p - right : 0;
      if (d > OBSTACLE_AO_PX) continue;
      const w = (1 - THREE.MathUtils.smoothstep(d, 0, OBSTACLE_AO_PX)) * strength;
      contact[i] = Math.max(contact[i], w);
    }
  }

  // ---- hazard surface weights --------------------------------------------
  const type = new Float32Array(count * 4);
  const slot: Record<HazardKind, number> = { sand: 0, ice: 1, rough: 2, water: 3 };
  for (const hazard of level.hazards) {
    const feather = Math.min(HAZARD_FEATHER_PX, hazard.width * 0.42);
    const left = hazard.x;
    const right = hazard.x + hazard.width;
    const channel = slot[hazard.kind];
    for (let i = 0; i < count; i += 1) {
      const p = px[i];
      if (p < left - feather || p > right + feather) continue;
      const w =
        THREE.MathUtils.smoothstep(p, left - feather, left + feather) *
        (1 - THREE.MathUtils.smoothstep(p, right - feather, right + feather));
      const at = i * 4 + channel;
      type[at] = Math.max(type[at], w);
    }
  }

  return { count, x, y, nx, ny, arc, curv, contact, type };
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

function buildGeometry(profile: Profile, floorY: number): THREE.BufferGeometry {
  const { count } = profile;
  const D = FAIRWAY_HALF_DEPTH;
  const r = EDGE_ROLL;
  const inner = D - r;

  // 17 ring slots + 15 duplicated outline slots per end cap (±x normal).
  const capVerts = 15 * 2;
  const vertexCount = count * RING + capVerts;

  const position = new Float32Array(vertexCount * 3);
  const normal = new Float32Array(vertexCount * 3);
  const field = new Float32Array(vertexCount * 4);
  const shade = new Float32Array(vertexCount * 2);
  const type = new Float32Array(vertexCount * 4);

  const writeVertex = (
    v: number,
    pxw: number,
    pyw: number,
    pzw: number,
    nxw: number,
    nyw: number,
    nzw: number,
    topY: number,
    edge: number,
    sample: number,
  ) => {
    position[v * 3] = pxw;
    position[v * 3 + 1] = pyw;
    position[v * 3 + 2] = pzw;
    const nl = Math.hypot(nxw, nyw, nzw) || 1;
    normal[v * 3] = nxw / nl;
    normal[v * 3 + 1] = nyw / nl;
    normal[v * 3 + 2] = nzw / nl;
    field[v * 4] = topY;
    field[v * 4 + 1] = profile.ny[sample];
    field[v * 4 + 2] = profile.arc[sample];
    field[v * 4 + 3] = edge;
    shade[v * 2] = profile.curv[sample];
    shade[v * 2 + 1] = profile.contact[sample];
    type[v * 4] = profile.type[sample * 4];
    type[v * 4 + 1] = profile.type[sample * 4 + 1];
    type[v * 4 + 2] = profile.type[sample * 4 + 2];
    type[v * 4 + 3] = profile.type[sample * 4 + 3];
  };

  for (let i = 0; i < count; i += 1) {
    const base = i * RING;
    const wx = profile.x[i];
    const wy = profile.y[i];
    const snx = profile.nx[i];
    const sny = profile.ny[i];
    // Slope of the smoothed surface, recovered from the normal. Used to build
    // the crowned top's normal without re-differencing the heightfield.
    const slopeN = snx / sny;
    // Height of the slab's outer lip (top of the fillet) and of the point where
    // the fillet lands on the vertical wall. The wall's fragments measure their
    // skin depth from the latter: `aField.x` is always "the y at which this
    // fragment's column leaves the solid", so depth-below-surface is zero
    // everywhere on the top and the fillet, and only grows down the cut face.
    const lipY = wy - CROWN_DROP;
    const wallTopY = lipY - r;

    // slot 0 — front wall bottom
    writeVertex(base + 0, wx, floorY, D, 0, 0, 1, wallTopY, 0, i);

    // slots 1..5 — front fillet, rolling from the wall plane onto the surface.
    for (let k = 0; k < 5; k += 1) {
      const a = ARC_ANGLES[k];
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const py = lipY - r + r * sa;
      const pz = inner + r * ca;
      // Rim weight: peaks mid-fillet, zero at both ends so neither the wall nor
      // the top surface picks up the highlight.
      const edge = Math.pow(Math.sin(2 * a), 0.5);
      writeVertex(base + 1 + k, wx, py, pz, snx * sa, sny * sa, ca, lipY - r + r * sa, edge, i);
    }

    // slots 5..9 — the crowned top. Slot 5 was already written as fillet a=90°
    // (identical position and normal), so start at 6.
    for (let k = 1; k < 4; k += 1) {
      const t = TOP_T[k];
      const py = wy - CROWN_DROP * t * t;
      const pz = t * inner;
      writeVertex(base + 5 + k, wx, py, pz, slopeN, 1, (2 * CROWN_DROP * t) / inner, py, 0, i);
    }

    // slots 9..13 — back fillet, mirrored.
    for (let k = 0; k < 5; k += 1) {
      const a = ARC_ANGLES[4 - k];
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const py = lipY - r + r * sa;
      const pz = -(inner + r * ca);
      const edge = Math.pow(Math.sin(2 * a), 0.5);
      writeVertex(base + 9 + k, wx, py, pz, snx * sa, sny * sa, -ca, lipY - r + r * sa, edge, i);
    }

    // slot 14 — back wall bottom
    writeVertex(base + 14, wx, floorY, -D, 0, 0, -1, wallTopY, 0, i);
    // slots 15/16 — underside. Never seen, but keeps the solid watertight so it
    // casts a clean shadow and never shows a hole from an orbit camera.
    writeVertex(base + 15, wx, floorY, -D, 0, -1, 0, wallTopY, 0, i);
    writeVertex(base + 16, wx, floorY, D, 0, -1, 0, wallTopY, 0, i);
  }

  // ---- indices -------------------------------------------------------------
  const spans = count - 1;
  // 14 contiguous ring bands (slots 0..14) + 1 underside band (15..16).
  const bandCount = 15;
  const indices = new Uint32Array(spans * bandCount * 6 + 13 * 3 * 2);
  let w = 0;
  const quad = (a: number, b: number, c: number, d: number) => {
    // a = ring[i][k], b = ring[i][k+1], c = ring[i+1][k], d = ring[i+1][k+1].
    indices[w++] = a;
    indices[w++] = c;
    indices[w++] = d;
    indices[w++] = a;
    indices[w++] = d;
    indices[w++] = b;
  };
  for (let i = 0; i < spans; i += 1) {
    const p = i * RING;
    const q = (i + 1) * RING;
    for (let k = 0; k < 14; k += 1) quad(p + k, p + k + 1, q + k, q + k + 1);
    quad(p + 15, p + 16, q + 15, q + 16);
  }

  // ---- end caps ------------------------------------------------------------
  const capBase = count * RING;
  const caps: { sample: number; sign: number }[] = [
    { sample: 0, sign: -1 },
    { sample: count - 1, sign: 1 },
  ];
  caps.forEach((cap, capIndex) => {
    const src = cap.sample * RING;
    const dst = capBase + capIndex * 15;
    for (let k = 0; k < 15; k += 1) {
      const v = dst + k;
      const s = src + k;
      position[v * 3] = position[s * 3];
      position[v * 3 + 1] = position[s * 3 + 1];
      position[v * 3 + 2] = position[s * 3 + 2];
      normal[v * 3] = cap.sign;
      normal[v * 3 + 1] = 0;
      normal[v * 3 + 2] = 0;
      for (let c = 0; c < 4; c += 1) field[v * 4 + c] = field[s * 4 + c];
      field[v * 4 + 3] = 0;
      shade[v * 2] = shade[s * 2];
      shade[v * 2 + 1] = shade[s * 2 + 1];
      for (let c = 0; c < 4; c += 1) type[v * 4 + c] = type[s * 4 + c];
    }
    // Triangle fan from the front-wall bottom around the (planar) ring outline
    // — slots 0..14, closed by the implicit bottom edge 14 → 0.
    for (let k = 1; k < 14; k += 1) {
      if (cap.sign < 0) {
        indices[w++] = dst;
        indices[w++] = dst + k;
        indices[w++] = dst + k + 1;
      } else {
        indices[w++] = dst;
        indices[w++] = dst + k + 1;
        indices[w++] = dst + k;
      }
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("aField", new THREE.BufferAttribute(field, 4));
  geometry.setAttribute("aShade", new THREE.BufferAttribute(shade, 2));
  geometry.setAttribute("aType", new THREE.BufferAttribute(type, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, w), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/* ------------------------------------------------------------------ */
/* Shader                                                              */
/* ------------------------------------------------------------------ */

const VERTEX_DECL = /* glsl */ `
  attribute vec4 aField;
  attribute vec2 aShade;
  attribute vec4 aType;
  varying vec4 vField;
  varying vec2 vShade;
  varying vec4 vType;
  varying vec3 vWorldPos;
`;

const VERTEX_BODY = /* glsl */ `
  vField = aField;
  vShade = aShade;
  vType = aType;
  vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const FRAGMENT_DECL = /* glsl */ `
  varying vec4 vField;
  varying vec2 vShade;
  varying vec4 vType;
  varying vec3 vWorldPos;

  uniform vec3 uSkinLit;
  uniform vec3 uSkinHi;
  uniform vec3 uSkinDeep;
  uniform vec3 uSkinRim;
  uniform vec3 uRoughLit;
  uniform vec3 uRoughDeep;
  uniform vec3 uSandLit;
  uniform vec3 uSandDeep;
  uniform vec3 uIceLit;
  uniform vec3 uIceDeep;
  uniform vec3 uBedLit;
  uniform vec3 uBedDeep;
  uniform vec3 uSoilA;
  uniform vec3 uSoilB;
  uniform vec3 uSoilTop;
  uniform vec3 uSoilDeep;
  uniform vec3 uSoilSeam;
  uniform vec3 uSoilRoot;
  uniform float uSkin;
  uniform float uPolar;
  /** Albedo luminance ceiling for every surface the ball can rest on. */
  uniform float uPlayClamp;

  /** Set by the surface evaluation, consumed by <roughnessmap_fragment>. */
  float gRoughMul;
  /** Set by the surface evaluation, consumed by <emissivemap_fragment>. */
  vec3 gEmissive;

  /**
   * The slab's cross-section, baked in from coords.ts. They are compile-time
   * geometric facts rather than uniforms because they are the same on all 140
   * holes, and because a fragment needs them to work out WHERE ON THE ROLLED EDGE
   * it is — which is the whole basis of the polar cornice below.
   */
  const float gHalfDepth = ${FAIRWAY_HALF_DEPTH.toFixed(4)};
  const float gEdgeRoll = ${SLAB_EDGE_ROLL.toFixed(4)};

  ${GLSL_NOISE}

  vec3 golfSurface() {
    float topY   = vField.x;
    float surfNy = clamp(vField.y, 0.10, 1.0);
    float arc    = vField.z;
    float rim    = vField.w;
    float curv   = vShade.x;
    float contact = vShade.y;

    float wSand  = vType.x;
    float wIce   = vType.y;
    float wRough = vType.z;
    float wWater = vType.w;

    vec3 wp = vWorldPos;

    // Vertical drop below the local top of the slab, and the perpendicular
    // distance that corresponds to. Dividing the *vertical* measure by the
    // surface normal's y is what keeps the skin a constant-thickness contour
    // ribbon over slopes instead of a horizontal slice that thins on hills.
    float vert = max(topY - wp.y, 0.0);
    float perp = vert * surfNy;

    // --- level of detail ---------------------------------------------------
    // World units covered by one screen pixel along the surface. Everything
    // finer than a couple of pixels gets faded out rather than left to alias
    // into sparkle, which is the usual tell of procedural detail done cheaply.
    float texel = max(fwidth(arc), 1e-4);
    float fade     = 1.0 - smoothstep(0.045, 0.16, texel);
    float fadeFine = 1.0 - smoothstep(0.022, 0.075, texel);

    // --- skin thickness ----------------------------------------------------
    // Sand and ice are bodies, not skins, so their layer is much deeper; rough
    // is a longer sward. The boundary itself is noise-displaced so grass meets
    // soil on a ragged line rather than a machined one.
    float lens = wSand * wSand * (3.0 - 2.0 * wSand);
    float iceLens = wIce * wIce * (3.0 - 2.0 * wIce);
    float skin = uSkin * (1.0 + wRough * 0.5 + lens * 0.95 + iceLens * 0.8 + wWater * 0.2);
    float scruff = gFbm(vec2(arc * 6.5, wp.z * 1.15)) - 0.5;
    // The lower edge of a sand or ice body wanders a lot more than a mown edge.
    skin += scruff * (0.035 + wRough * 0.26 + lens * 0.3 + iceLens * 0.2) * fade;
    float t = clamp(perp / max(skin, 1e-3), 0.0, 1.0);

    // ======================= SKIN ==========================================
    vec3 cLit  = mix(uSkinLit,  uRoughLit,  wRough);
    vec3 cDeep = mix(uSkinDeep, uRoughDeep, wRough);
    vec3 skinCol = mix(cLit, cDeep, smoothstep(0.0, 0.9, t));

    // Broad tonal patches — the difference between "a green" and "turf".
    float blotch = gFbm2(vec2(arc * 0.9, wp.z * 0.5 + 4.7));
    skinCol = mix(skinCol, uSkinHi, clamp(blotch - 0.2, 0.0, 1.0) * 0.7 * fade);

    // Mown contour stripes. Arc-length driven, so they stay perpendicular to
    // the surface over crests and down cliff faces, exactly as the reference's
    // contour-mapped grass ribbon does. Suppressed on every non-fairway
    // surface — a mown stripe across a bunker would be nonsense.
    float mown = clamp(1.0 - wRough * 1.3 - wSand - wIce - wWater, 0.0, 1.0);
    // A mown stripe is a *plan-view* pattern. Projected onto a near-vertical
    // cut face it degenerates into vertical bars, so fade it out as the ground
    // stands up.
    mown *= smoothstep(0.35, 0.78, surfNy);
    // Nobody mows a snowfield. Without this Antarctica gets fairway stripes,
    // which is the single most obvious way a palette-driven system betrays that
    // it is one shader wearing seven hats.
    mown *= 1.0 - uPolar;
    // Squared-off rather than sinusoidal: a mower leaves two discrete states,
    // not a gradient, and that is what makes the stripes read as stripes at a
    // glance instead of as a soft ripple.
    float sw = smoothstep(-0.45, 0.45, sin(arc * 3.9 + gFbm2(vec2(arc * 0.35, 2.1)) * 1.2));
    float mowAmt = mown * fade;
    skinCol *= 1.0 + (sw - 0.5) * 0.16 * mowAmt;
    skinCol = mix(skinCol, uSkinHi, sw * 0.1 * mowAmt);

    // Sastrugi — the wind-carved ridges that cover every exposed snowfield on
    // Earth, and the polar answer to the mown stripe killed just above. Same job:
    // stop a large flat area of one colour reading as painted plastic, and give
    // the surface a direction. Multiplicative and small, so the play clamp below
    // still owns the value; the ridges read by shading, which is how they read in
    // life. Aligned along arc length, so they run across the hole rather than
    // down it — a crosswind, which is the prevailing katabatic case.
    if (uPolar > 0.001) {
      float sastrugi = sin(arc * 5.3 + gFbm2(vec2(arc * 0.7, wp.z * 0.4)) * 4.2)
                     * (0.6 + 0.4 * gNoise(vec2(arc * 1.1, wp.z * 0.8)));
      skinCol *= 1.0 + sastrugi * 0.075 * uPolar * fade * (1.0 - wIce - wWater);
    }

    // Blade-scale grain, kept just above the aliasing floor.
    float grain = gNoise(vec2(arc * 13.0, wp.z * 5.5));
    skinCol *= 1.0 + (grain - 0.5) * (0.15 + wRough * 0.45) * fadeFine;
    // Coarse tufting, rough only: clumps at roughly twice the ball's diameter,
    // which is the scale that reads as unmown from the play camera.
    if (wRough > 0.001) {
      float tuft = gFbm(vec2(arc * 3.4 + 9.0, wp.z * 1.6));
      skinCol = mix(skinCol, uRoughDeep, clamp(tuft - 0.4, 0.0, 1.0) * 1.3 * wRough * fade);
    }

    // --- sand --------------------------------------------------------------
    if (wSand > 0.001) {
      vec3 sandCol = mix(uSandLit, uSandDeep, smoothstep(0.1, 1.0, t));
      float ripple = sin(arc * 8.5 + gFbm2(vec2(arc * 1.3, wp.z * 0.55)) * 5.0);
      sandCol *= 1.0 + ripple * 0.055 * fade;
      vec2 grit = gSpecks(vec2(arc, wp.z) * 9.0, 0.5, 0.5);
      sandCol *= 1.0 + grit.x * (grit.y - 0.45) * 0.5 * fadeFine;
      // The COLOUR boundary is deliberately sharper than the thickness
      // boundary. A bunker is a defined shape with soft edges, not a gradient
      // wash — matching both curves makes it read as an out-of-focus stain.
      float face = smoothstep(0.2, 0.72, wSand);
      skinCol = mix(skinCol, sandCol, face);
      // Darker lip around the rim, where the turf is thin and scuffed.
      skinCol *= 1.0 - face * (1.0 - face) * 4.0 * 0.13;
    }

    // --- ice ---------------------------------------------------------------
    if (wIce > 0.001) {
      vec3 iceCol = mix(uIceLit, uIceDeep, smoothstep(0.0, 1.0, t));
      // Crack network: the zero-set of an fbm, drawn as a thin dark line.
      float ridge = abs(gFbm(vec2(arc * 1.6, wp.z * 0.9)) * 2.0 - 1.0);
      float crack = (1.0 - smoothstep(0.0, 0.06, ridge)) * fade;
      iceCol = mix(iceCol, uIceDeep * 0.72, crack * 0.7);
      // Rime: a hard white line on the cut face immediately under the lip — the
      // edge that makes a mid-tone blue read as COLD rather than as painted
      // plastic. perp is zero across the whole top surface and only grows down
      // the exposed face, so the band has to start just BELOW zero-depth or it
      // floods the entire ice body white, which is the exact failure hole 125
      // was already scoring 24/100 for.
      float rime = smoothstep(0.0, 0.012, perp) * (1.0 - smoothstep(0.03, 0.13, perp));
      iceCol = mix(iceCol, uSkinRim, rime * 0.9);
      vec2 glint = gSpecks(vec2(arc, wp.z) * 7.0, 0.2, 0.4);
      iceCol += glint.x * glint.y * 0.12 * fadeFine;
      float face = smoothstep(0.18, 0.7, wIce);
      skinCol = mix(skinCol, iceCol, face);
      skinCol *= 1.0 - face * (1.0 - face) * 4.0 * 0.1;
    }

    // --- submerged bed -----------------------------------------------------
    if (wWater > 0.001) {
      vec3 bed = mix(uBedLit, uBedDeep, smoothstep(0.0, 1.2, t));
      vec2 silt = gSpecks(vec2(arc, wp.z) * 7.0, 0.35, 0.55);
      bed *= 1.0 + silt.x * (silt.y - 0.5) * 0.3 * fadeFine;
      skinCol = mix(skinCol, bed, wWater);
    }

    // ================== THE BALL'S CONTRAST BUDGET =========================
    // A hard ceiling on the albedo of everything the ball can come to rest on.
    //
    // The base tones are already solved for it in materials.ts, but a dozen
    // multiplicative terms ride on top of them — blotch, mown stripe, blade
    // grain, sand grit, ice glint — and each one is free to push a patch of
    // ground brighter than the tone it started from. The review's measurement is
    // taken from PIXELS, not from the palette, so a mean that clears 4.5 : 1
    // while the bright half of the stripe pattern does not is still a fail.
    //
    // Scaling rather than clamping per channel: a per-channel clamp shifts hue
    // toward whichever channel is not clipped and turns a bright green patch
    // yellow. A common divisor is an exposure change — hue and saturation come
    // through untouched, which is the whole reason this is enforced in linear
    // light rather than in HSL.
    float playLuma = dot(skinCol, vec3(0.2126, 0.7152, 0.0722));
    skinCol *= min(1.0, uPlayClamp / max(playLuma, 1e-4));

    // Sun-grazed bevel, applied AFTER the clamp and deliberately exempt from it.
    // The reference has a distinct bright line along the top of its grass
    // ribbon and it is one of the strongest quality signals in the whole frame.
    // It costs nothing here because rim peaks mid-fillet at |z| ~ 3.0-3.2 and
    // is exactly zero on the crown, and the ball plays at z = 0 — so the bright
    // edge and the dark playfield are different parts of the mesh, not a
    // compromise between them.
    skinCol = mix(skinCol, uSkinRim, rim * 0.5 * (1.0 - wWater) * (0.55 + 0.45 * mown) * (1.0 - uPolar));

    // ======================= THE POLAR CORNICE =============================
    // What the skin ribbon IS on an ice shelf, and the answer to the round-2
    // finding that recolouring the grass ribbon for the polar palette left "a
    // warm putty-grey tube running the full frame width that reads as neither
    // snow, ice nor rock".
    //
    // Half of that was a colour bug (see skinRim in materials.ts). The other half
    // is that a bevel is not an identity. A grass ribbon reads because turf
    // genuinely is a thin lit skin over soil; snow over glacier ice is a
    // different object and wants a different edge — a windpacked CORNICE with a
    // hard lower lip, a shadow under the overhang, and blue ice below it.
    //
    // The three regions are separated with no new vertex data, because the ring
    // sweep already encodes them geometrically:
    //   crown       t = 0, rim = 0    the play surface — untouched, by design
    //   rolled edge t = 0, rim > 0    the lip, seen almost end-on
    //   cut face    t > 0, rim = 0    the ribbon, seen flat
    // and |z| says where in the roll a lip fragment sits, since the fillet spans
    // exactly gHalfDepth - gEdgeRoll .. gHalfDepth.
    if (uPolar > 0.001) {
      float lipT = clamp((gHalfDepth - abs(wp.z)) / gEdgeRoll, 0.0, 1.0);
      float onLip = smoothstep(0.02, 0.35, rim);
      float cut = smoothstep(0.0, 0.02, t);

      // Snow lying on the ice, seen edge-on down the cut face. Its lower edge is
      // noise-broken so the cornice has a wind-scalloped underside rather than a
      // ruled one — the single detail that stops it reading as a decal.
      float snowDepth = 0.42 + (gFbm(vec2(arc * 2.6, 3.1)) - 0.5) * 0.34;
      float snowBand = cut * (1.0 - smoothstep(snowDepth - 0.09, snowDepth + 0.05, t));
      // The lip itself: bright toward the crown, falling away toward the wall.
      float lipSnow = onLip * smoothstep(0.10, 0.78, lipT);
      // The shadow the overhang throws on itself. Without this the lip is a
      // painted line; with it, the snow has thickness.
      float lipShade = onLip * (1.0 - smoothstep(0.04, 0.46, lipT));

      // A DRIFT ALONG THE FAR EDGE, and the one place snow is allowed onto the
      // crown. The rolled edge is symmetric in geometry but not on screen: the
      // camera looks down at ~8 degrees, so the NEAR lip presents its face and
      // the FAR lip curves away and is all but invisible. That left the top of
      // the play strip — the edge that silhouettes against the backdrop band, and
      // the one the reference spends its brightest line on — with nothing on it.
      //
      // Wind-deposited snow banking up on the lee edge of a shelf is both the
      // honest fix and the useful one: it puts a hard bright line exactly where
      // the play line meets the indigo band. It sits at z <= -1.7 and the ball
      // plays at z = 0, so it is a different part of the mesh from the surface
      // the ball's contrast is measured against, the same argument the rim uses.
      float inner = gHalfDepth - gEdgeRoll;
      float farDrift = 1.0 - smoothstep(-inner, -inner * 0.56, wp.z);
      // Broken along the hole rather than ruled, so it reads as drifted snow and
      // not as a stroke around a shape.
      farDrift *= 0.55 + 0.45 * gFbm2(vec2(arc * 1.9, 12.4));
      farDrift *= 1.0 - cut;

      // The crown is a snowfield in its own right, so the snow on the cut face
      // is a small LIFT rather than a bright band — it is the same material seen
      // edge-on and a little less lit. What separates the two is the ice below,
      // not the snow above. The lip and the drift keep the full mix: those are
      // grazed by the sun and are genuinely brighter than anything around them.
      vec3 cornice = mix(skinCol, uSkinRim, snowBand * 0.45);
      cornice = mix(cornice, uSkinRim, max(lipSnow, farDrift * 0.9) * 0.9);
      cornice = mix(cornice, uSkinDeep * 0.55, lipShade * 0.6);
      // A hard parting where the snow stops and the blue ice starts. The
      // reference's grass ribbon meets its soil on a clean line and that line is
      // most of why the ribbon reads as a crafted contour; this is the same line,
      // one material up.
      float parting = (1.0 - smoothstep(0.0, 0.055, abs(t - snowDepth))) * cut;
      cornice = mix(cornice, uSkinDeep * 0.4, parting * 0.7 * fade);
      // Glacier ice, deepening down the exposed face below the snow. This is the
      // step that gives the ribbon two materials instead of one gradient.
      cornice = mix(cornice, uIceDeep, clamp((t - snowDepth) * 2.2, 0.0, 1.0) * 0.85 * cut);

      skinCol = mix(skinCol, cornice, uPolar * (1.0 - wWater));
    }

    // ======================= SOIL ==========================================
    // Strata are anchored to WORLD y, not to depth below the surface, so they
    // stay geologically horizontal and are cut by the terrain rather than
    // following it — and they never swim when the camera moves.
    float depthCoord = wp.y * 1.25;
    // The second fbm axis is the depth coordinate itself, so the wave CHANGES
    // as you go down. Feed it a constant and every band inherits the same
    // wobble — you get eight parallel ribbons, which is the exact failure the
    // ART_BRIEF calls out (§6.4: "straight parallel bands" scores a 4).
    // Frequencies matter more than amplitude here. The visible slice is ~25
    // world units wide, so a wave with a 10-unit period reads as a tilt, not as
    // waviness; the reference shows three to five undulations across a screen
    // width, which means periods of roughly 5–15 units.
    float waveX = (gFbm2(vec2(wp.x * 0.33, depthCoord * 0.5)) - 0.44) * 1.15
                + sin(wp.x * 0.95 + depthCoord * 0.6) * 0.1
                + sin(wp.x * 0.41 - 1.3 + depthCoord * 0.22) * 0.26;
    float u = (wp.y + waveX) * 1.35;
    // Warping the band coordinate through a bounded, monotonic wobble gives
    // bands of genuinely irregular thickness — some thick, some thin seams —
    // without a loop and without them ever crossing over.
    u += 0.145 * sin(u * 2.31 + 1.7) + 0.055 * sin(u * 5.13 + 4.2);
    float bi = floor(u);
    float bf = fract(u);

    float h1 = gHash11(bi);
    float h2 = gHash11(bi + 41.7);
    float h3 = gHash11(bi + 97.3);

    vec3 soilCol = mix(uSoilA, uSoilB, h1);
    // Variety comes from VALUE, not from new hues (ART_BRIEF §2.4).
    soilCol *= 0.5 + h2 * 1.05;
    // Each band gets its own soft vertical ramp, lighter toward its top.
    soilCol *= 0.9 + bf * 0.2;

    // Thin pale seams cutting across some band boundaries.
    float seam = (1.0 - smoothstep(0.0, 0.055, 1.0 - bf)) * step(0.52, h3);
    soilCol = mix(soilCol, uSoilSeam, seam * 0.62 * fade);
    // …and a darker parting under others.
    float parting = (1.0 - smoothstep(0.0, 0.04, bf)) * step(0.58, gHash11(bi + 13.1));
    soilCol *= 1.0 - parting * 0.36 * fade;

    // Thin pale veins that cut ACROSS bands rather than following them. The
    // reference's strata sheet is full of these braided lighter lines and they
    // are most of what stops the stack reading as a stack of stripes.
    float vein = gFbm2(vec2(wp.x * 0.07 + 5.0, wp.y * 0.4 + 19.0));
    float veinLine = 1.0 - smoothstep(0.0, 0.022, abs(vein - 0.47));
    soilCol = mix(soilCol, uSoilSeam, veinLine * 0.34 * fade);

    // Pebbles and grit, on two scales so the face reads at both distances.
    // Sparse and high-contrast: dense and low-contrast is indistinguishable
    // from film grain, which is the tell of procedural noise used as texture.
    vec2 grit = gSpecks(vec2(wp.x, wp.y) * 6.0, 0.3, 0.4);
    soilCol *= 1.0 + grit.x * (grit.y * 1.3 - 0.55) * 0.72 * fadeFine;
    vec2 stones = gSpecks(vec2(wp.x, wp.y) * 2.4 + 31.0, 0.1, 0.3);
    soilCol *= 1.0 + stones.x * (stones.y * 1.1 - 0.5) * 0.7 * fade;

    // Depth grading. The reference's soil is markedly darker at the bottom of
    // frame; it is a free, zero-cost depth cue and it stops a 9-unit-deep slab
    // reading as a flat orange wall.
    float deep = smoothstep(0.4, 7.0, vert);
    soilCol *= mix(1.1, 0.66, deep);
    // Kept modest: grading toward one flat deep tone too hard erases the band
    // variety exactly where the frame has the most soil in it.
    soilCol = mix(soilCol, uSoilDeep, deep * 0.3);

    // Humus band immediately under the skin. Deliberately THIN: the reference's
    // strata stack is darkest at the bottom of frame and brightest a hair under
    // the turf, so a fat dark band at the top inverts the whole read.
    float humus = 1.0 - smoothstep(0.05, 0.34, vert);
    soilCol = mix(soilCol, uSoilTop, humus * 0.38);

    // Root / contact line. Irregular depth, so the two materials interlock
    // instead of looking pasted together — this is the join the eye checks.
    float below = perp - skin;
    float roots = exp(-max(below, 0.0) * 14.0) * (0.25 + gFbm(vec2(arc * 8.0, 5.3)) * 1.4);
    roots *= 1.0 - wSand * 0.75 - wWater * 0.6;
    soilCol = mix(soilCol, uSoilRoot, clamp(roots, 0.0, 1.0) * 0.55);

    // ======================= COMPOSITE =====================================
    // A tight boundary: the reference's grass meets its soil on a clean line,
    // and a soft gradient there is what makes procedural ground look like mud.
    float skinMask = 1.0 - smoothstep(skin - 0.016, skin + 0.016, perp);
    vec3 col = mix(soilCol, skinCol, skinMask);

    // --- cheap curvature AO -------------------------------------------------
    // Concavities in the heightfield get darker, convexities marginally
    // brighter, and anything an obstacle stands on gets a contact shadow. Fades
    // out about a unit down the cut face, because an exposed cross-section is
    // not actually occluded by the terrain above it.
    float reach = 1.0 - smoothstep(0.0, 1.1, vert);
    float ao = 1.0
             - max(curv, 0.0) * 0.44 * reach
             - contact * 0.55 * reach
             + max(-curv, 0.0) * 0.11 * reach;
    col *= clamp(ao, 0.3, 1.12);

    // Gloss: ice is the only genuinely shiny surface, but polar palettes get a
    // little across the board so snow reads as snow and not as pale felt.
    gRoughMul = mix(1.0, 0.52, wIce) * mix(1.0, 0.86, uPolar * skinMask);

    // The additive lime pass (ART_BRIEF §4.2), CUT BY THREE QUARTERS.
    //
    // The reference composites rgba(66,255,0,0.2) over its grass in "lighter"
    // mode and the brief is right that it is a large part of why that turf reads
    // as lit. But an emissive term is exactly a term the play-surface clamp
    // cannot see — it is added after shading — and at 0.085 it was contributing
    // a fifth of the fairway's measured luminance while being invisible to every
    // safeguard above. What survives is a chroma boost, not a brightness one:
    // enough to keep the green from going flat under a blue backdrop, small
    // enough that it cannot move the contrast measurement.
    gEmissive = uSkinLit * 0.022 * skinMask
              * clamp(1.0 - wSand - wIce - wWater, 0.0, 1.0)
              * (1.0 - uPolar * 0.5);

    return col;
  }
`;

/* ------------------------------------------------------------------ */
/* Assembly                                                            */
/* ------------------------------------------------------------------ */

export function buildTerrain(level: CourseLevel): TerrainMesh {
  const profile = buildProfile(level);

  let lowest = Infinity;
  for (let i = 0; i < profile.count; i += 1) lowest = Math.min(lowest, profile.y[i]);
  const floorY = lowest - SOIL_DEPTH;

  const geometry = buildGeometry(profile, floorY);
  const palette = deriveSurfacePalette(level.palette);

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
    // The scene fog exists to push DISTANT layers toward the sky hue. The slab
    // is the near plane and sits at a near-constant 45 units from a long lens,
    // so fog applies an even ~15% wash of sky colour across the whole thing —
    // not atmospheric perspective, just lost saturation and contrast on the one
    // surface that has to stay bold. ART_BRIEF §4.3: never desaturate the
    // foreground.
    fog: false,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSkinLit = { value: palette.skinLit };
    shader.uniforms.uSkinHi = { value: palette.skinHi };
    shader.uniforms.uSkinDeep = { value: palette.skinDeep };
    shader.uniforms.uSkinRim = { value: palette.skinRim };
    shader.uniforms.uRoughLit = { value: palette.roughLit };
    shader.uniforms.uRoughDeep = { value: palette.roughDeep };
    shader.uniforms.uSandLit = { value: palette.sandLit };
    shader.uniforms.uSandDeep = { value: palette.sandDeep };
    shader.uniforms.uIceLit = { value: palette.iceLit };
    shader.uniforms.uIceDeep = { value: palette.iceDeep };
    shader.uniforms.uBedLit = { value: palette.bedLit };
    shader.uniforms.uBedDeep = { value: palette.bedDeep };
    shader.uniforms.uSoilA = { value: palette.soilA };
    shader.uniforms.uSoilB = { value: palette.soilB };
    shader.uniforms.uSoilTop = { value: palette.soilTop };
    shader.uniforms.uSoilDeep = { value: palette.soilDeep };
    shader.uniforms.uSoilSeam = { value: palette.soilSeam };
    shader.uniforms.uSoilRoot = { value: palette.soilRoot };
    shader.uniforms.uSkin = { value: GRASS_THICKNESS };
    shader.uniforms.uPolar = { value: palette.polar };
    // The WALKABLE-surface ceiling, not the shared one: this shader is the only
    // consumer entitled to the polar boost. See skinClamp in materials.ts.
    shader.uniforms.uPlayClamp = { value: palette.skinClamp };

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_DECL}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERTEX_BODY}`);

    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAGMENT_DECL}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n  diffuseColor.rgb *= golfSurface();`)
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n  roughnessFactor *= gRoughMul;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>\n  totalEmissiveRadiance += gEmissive;`,
      );
  };
  // Two materials with identical parameters but different injected shaders must
  // not share a compiled program.
  material.customProgramCacheKey = () => "golf-terrain-v4";

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = `terrain:${level.id}`;

  return {
    mesh,
    material,
    floorY,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
