/**
 * props-shared.ts — the low-poly construction kit every prop is built from.
 *
 * OWNER: props workstream.
 *
 * WHY THIS EXISTS
 * A hole can carry 5 obstacles, 8 landmark props and several hundred scatter
 * items. Authored as individual `THREE.Mesh` objects that would be hundreds of
 * draw calls on a school Chromebook. Instead every static prop is *baked* into
 * one of a handful of merged, vertex-coloured buffers at build time:
 *
 *   solid  — flat-shaded opaque, the workhorse (rock, wood, masonry, terrain forms)
 *   smooth — smooth-shaded opaque (domes, foliage, rounded organic mass)
 *   glass  — ice and anything translucent
 *   glow   — falling water, lava, emissive accents (unlit-ish, double sided)
 *
 * Four materials, four draw calls, unlimited props. Scatter that repeats in the
 * hundreds (grass, pebbles, trees) uses InstancedMesh instead, one call per
 * species, because instancing wins once the same 40 triangles appear 200 times.
 *
 * COLOUR CONTRACT
 * Vertex colours are NOT passed through three's colour-management conversion the
 * way `material.color` is, so everything goes through `linear()` which reads the
 * runtime's ColorManagement flag and does the right thing either way. Get this
 * wrong and every prop is either washed out or two stops too dark.
 */
import * as THREE from "three";

/* ------------------------------------------------------------------ colour */

const scratchColor = new THREE.Color();

/**
 * Convert an authored sRGB hex to whatever linear value the vertex-colour
 * attribute needs. `setHex` already converts when ColorManagement is on; when
 * it is off we convert by hand so the file behaves identically either way.
 */
export function linear(hex: number, out: THREE.Color = new THREE.Color()): THREE.Color {
  out.setHex(hex);
  if (!THREE.ColorManagement.enabled) out.convertSRGBToLinear();
  return out;
}

/** Multiply a colour's value without shifting its hue — for cheap face shading. */
export function shade(hex: number, amount: number): number {
  scratchColor.setHex(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  scratchColor.getHSL(hsl, THREE.SRGBColorSpace);
  scratchColor.setHSL(hsl.h, hsl.s, THREE.MathUtils.clamp(hsl.l * amount, 0, 1), THREE.SRGBColorSpace);
  return scratchColor.getHex(THREE.SRGBColorSpace);
}

/** Blend two sRGB hexes. `t = 0` returns `a`. */
export function mixHex(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

/* --------------------------------------------------------------- randomness */

/**
 * mulberry32 — the same generator `levels.ts` uses. Props must be stable across
 * rebuilds (a hole is rebuilt on every resize and every hole revisit); a prop
 * grove that reshuffles itself when the window changes size looks broken.
 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable 32-bit hash of a string — turns a landmark name into a seed. */
export function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/* ------------------------------------------------------------- primitive cache */

export type ShapeKind =
  | "box"
  | "cyl6"
  | "cyl8"
  | "cyl12"
  | "cone5"
  | "cone6"
  | "cone8"
  | "cone12"
  | "sphere"
  | "blob"
  | "icosa"
  | "prism"
  | "pyr4"
  | "quad"
  | "dome";

interface RawShape {
  position: Float32Array;
  normal: Float32Array;
}

const shapeCache = new Map<ShapeKind, RawShape>();

function bake(geometry: THREE.BufferGeometry): RawShape {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const raw: RawShape = {
    position: new Float32Array(flat.getAttribute("position").array as ArrayLike<number>),
    normal: new Float32Array(flat.getAttribute("normal").array as ArrayLike<number>),
  };
  if (flat !== geometry) flat.dispose();
  geometry.dispose();
  return raw;
}

/** A triangular wedge: cross-section in XY (apex up), extruded through Z. */
function prismGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const a = [-0.5, -0.5];
  const b = [0.5, -0.5];
  const c = [0, 0.5];
  const zf = 0.5;
  const zb = -0.5;
  const v: number[] = [];
  const tri = (
    p: number[],
    q: number[],
    r: number[],
  ) => v.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]);
  // front / back caps
  tri([a[0], a[1], zf], [b[0], b[1], zf], [c[0], c[1], zf]);
  tri([b[0], b[1], zb], [a[0], a[1], zb], [c[0], c[1], zb]);
  // three quad sides
  const quad = (p: number[], q: number[]) => {
    tri([p[0], p[1], zb], [q[0], q[1], zb], [q[0], q[1], zf]);
    tri([p[0], p[1], zb], [q[0], q[1], zf], [p[0], p[1], zf]);
  };
  quad(a, b);
  quad(b, c);
  quad(c, a);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Square-based pyramid: base 1x1 in XZ at y = -0.5, apex at (0, 0.5, 0). */
function pyramid4Geometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const h = 0.5;
  const corners = [
    [-0.5, -h, -0.5],
    [0.5, -h, -0.5],
    [0.5, -h, 0.5],
    [-0.5, -h, 0.5],
  ];
  const apex = [0, h, 0];
  const v: number[] = [];
  // Winding is (corner, apex, nextCorner). The obvious (corner, next, apex)
  // order faces every side INWARD, which renders as an unlit black pyramid —
  // exactly the bug this comment exists to stop coming back.
  for (let i = 0; i < 4; i += 1) {
    const p = corners[i];
    const q = corners[(i + 1) % 4];
    v.push(p[0], p[1], p[2], apex[0], apex[1], apex[2], q[0], q[1], q[2]);
  }
  // base, wound so it faces down
  v.push(...corners[0], ...corners[1], ...corners[2]);
  v.push(...corners[0], ...corners[2], ...corners[3]);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function shapeFor(kind: ShapeKind): RawShape {
  let cached = shapeCache.get(kind);
  if (cached) return cached;
  let geometry: THREE.BufferGeometry;
  switch (kind) {
    case "box":
      geometry = new THREE.BoxGeometry(1, 1, 1);
      break;
    case "cyl6":
      geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1);
      break;
    case "cyl8":
      geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1);
      break;
    case "cyl12":
      geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1);
      break;
    case "cone5":
      geometry = new THREE.CylinderGeometry(0, 0.5, 1, 5, 1);
      break;
    case "cone6":
      geometry = new THREE.CylinderGeometry(0, 0.5, 1, 6, 1);
      break;
    case "cone8":
      geometry = new THREE.CylinderGeometry(0, 0.5, 1, 8, 1);
      break;
    case "cone12":
      geometry = new THREE.CylinderGeometry(0, 0.5, 1, 12, 1);
      break;
    case "sphere":
      geometry = new THREE.SphereGeometry(0.5, 12, 8);
      break;
    case "blob":
      geometry = new THREE.SphereGeometry(0.5, 7, 5);
      break;
    case "icosa":
      geometry = new THREE.IcosahedronGeometry(0.5, 0);
      break;
    case "dome":
      geometry = new THREE.SphereGeometry(0.5, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.5);
      break;
    case "quad":
      geometry = new THREE.PlaneGeometry(1, 1);
      break;
    case "prism":
      geometry = prismGeometry();
      break;
    case "pyr4":
      geometry = pyramid4Geometry();
      break;
    default:
      geometry = new THREE.BoxGeometry(1, 1, 1);
  }
  cached = bake(geometry);
  shapeCache.set(kind, cached);
  return cached;
}

/* ------------------------------------------------------------- GeoBuilder */

export interface Placement {
  /** Centre of the shape, except `pyr4`/`prism`/`cone*` where y is still the centre. */
  pos?: [number, number, number];
  size?: [number, number, number];
  /** Euler XYZ in radians. */
  rot?: [number, number, number];
}

const tmpMatrix = new THREE.Matrix4();
const tmpNormalMatrix = new THREE.Matrix3();
const tmpQuat = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const tmpVec = new THREE.Vector3();
const tmpNormal = new THREE.Vector3();

/**
 * Accumulates transformed primitives into one big vertex-coloured buffer.
 *
 * Deliberately array-of-numbers rather than pre-sized typed arrays: prop counts
 * are data-driven and unknowable up front, and this runs once per hole load, not
 * per frame.
 */
export class GeoBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private transform: THREE.Matrix4 | null = null;
  private composed = new THREE.Matrix4();
  private hazeHex = 0xffffff;
  private hazeAmount = 0;

  /**
   * Model builders author in a convenient local space (base at y = 0, height 1);
   * the layer sets the placement matrix once and everything appended after that
   * lands in world space. Saves every builder from doing its own arithmetic and
   * saves an object per prop.
   */
  setTransform(matrix: THREE.Matrix4 | null): void {
    this.transform = matrix;
  }

  /**
   * Aerial perspective, applied at bake time. Distant props are pushed toward
   * the horizon haze before their colours are written, so a model can be
   * authored in its true colours and still recede correctly.
   */
  setHaze(hex: number, amount: number): void {
    this.hazeHex = hex;
    this.hazeAmount = amount;
  }

  get triangles(): number {
    return this.positions.length / 9;
  }

  get isEmpty(): boolean {
    return this.positions.length === 0;
  }

  /** Place one cached primitive. The workhorse — everything routes through here. */
  add(kind: ShapeKind, color: number, place: Placement = {}): this {
    const pos = place.pos ?? [0, 0, 0];
    const size = place.size ?? [1, 1, 1];
    const rot = place.rot;
    tmpPos.set(pos[0], pos[1], pos[2]);
    tmpScale.set(size[0], size[1], size[2]);
    if (rot) {
      tmpEuler.set(rot[0], rot[1], rot[2]);
      tmpQuat.setFromEuler(tmpEuler);
    } else {
      tmpQuat.identity();
    }
    tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
    return this.addShapeMatrix(kind, color, tmpMatrix);
  }

  addShapeMatrix(kind: ShapeKind, color: number, matrix: THREE.Matrix4): this {
    return this.addRaw(shapeFor(kind), color, matrix);
  }

  /**
   * Triangle soup with a baked vertical gradient: `low` at the bottom of the
   * soup's own bounding box, `high` at the top.
   *
   * The sun in this scene sits at ~68 degrees, which is physically right for a
   * midday hole but throws almost no visible shadow off a knee-high rock. Baking
   * a value ramp into the mesh gives the mass back its form and darkens where it
   * meets the ground, which is what actually reads as "sitting on" the fairway.
   * It is shading, not a fake shadow blob — nothing is drawn on the ground.
   */
  addTrianglesGraded(vertices: Float32Array, low: number, high: number, matrix?: THREE.Matrix4): this {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < vertices.length; i += 3) {
      if (vertices[i] < minY) minY = vertices[i];
      if (vertices[i] > maxY) maxY = vertices[i];
    }
    const span = maxY - minY || 1;
    const normals = new Float32Array(vertices.length);
    computeFlatNormals(vertices, normals);
    const m = matrix ?? tmpMatrix.identity();
    for (let i = 0; i < vertices.length; i += 9) {
      const centroid = (vertices[i + 1] + vertices[i + 4] + vertices[i + 7]) / 3;
      const t = (centroid - minY) / span;
      const tri = vertices.subarray(i, i + 9);
      const nrm = normals.subarray(i, i + 9);
      this.addRaw({ position: tri as Float32Array, normal: nrm as Float32Array }, mixHex(low, high, t), m);
    }
    return this;
  }

  /** Append arbitrary triangle soup — used by the bespoke obstacle builders. */
  addTriangles(vertices: ArrayLike<number>, color: number, matrix?: THREE.Matrix4): this {
    const raw: RawShape = {
      position: vertices instanceof Float32Array ? vertices : new Float32Array(vertices),
      normal: new Float32Array(vertices.length),
    };
    computeFlatNormals(raw.position, raw.normal);
    return this.addRaw(raw, color, matrix ?? tmpMatrix.identity());
  }

  private addRaw(raw: RawShape, color: number, matrix: THREE.Matrix4): this {
    const tinted = this.hazeAmount > 0 ? mixHex(color, this.hazeHex, this.hazeAmount) : color;
    const c = linear(tinted, scratchColor);
    const r = c.r;
    const g = c.g;
    const b = c.b;
    if (this.transform) {
      this.composed.multiplyMatrices(this.transform, matrix);
      matrix = this.composed;
    }
    tmpNormalMatrix.getNormalMatrix(matrix);
    const { position, normal } = raw;
    for (let i = 0; i < position.length; i += 3) {
      tmpVec.set(position[i], position[i + 1], position[i + 2]).applyMatrix4(matrix);
      this.positions.push(tmpVec.x, tmpVec.y, tmpVec.z);
      tmpNormal.set(normal[i], normal[i + 1], normal[i + 2]).applyMatrix3(tmpNormalMatrix).normalize();
      this.normals.push(tmpNormal.x, tmpNormal.y, tmpNormal.z);
      this.colors.push(r, g, b);
    }
    return this;
  }

  build(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function computeFlatNormals(position: Float32Array, out: Float32Array): void {
  const ax = new THREE.Vector3();
  const bx = new THREE.Vector3();
  const cx = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const cb = new THREE.Vector3();
  for (let i = 0; i < position.length; i += 9) {
    ax.set(position[i], position[i + 1], position[i + 2]);
    bx.set(position[i + 3], position[i + 4], position[i + 5]);
    cx.set(position[i + 6], position[i + 7], position[i + 8]);
    cb.subVectors(cx, bx);
    ab.subVectors(ax, bx);
    cb.cross(ab).normalize();
    for (let k = 0; k < 3; k += 1) {
      out[i + k * 3] = cb.x;
      out[i + k * 3 + 1] = cb.y;
      out[i + k * 3 + 2] = cb.z;
    }
  }
}

/**
 * The four bake targets a prop can write into. Passed to every model builder so
 * a single landmark can mix flat rock, smooth foliage and a translucent ice cap
 * while still costing four draw calls for the entire hole.
 */
export interface PropSink {
  solid: GeoBuilder;
  smooth: GeoBuilder;
  glass: GeoBuilder;
  glow: GeoBuilder;
}

export function createSink(): PropSink {
  return {
    solid: new GeoBuilder(),
    smooth: new GeoBuilder(),
    glass: new GeoBuilder(),
    glow: new GeoBuilder(),
  };
}

/** Apply one placement matrix to every bake target. Pass null to go back to world space. */
export function setSinkTransform(sink: PropSink, matrix: THREE.Matrix4 | null): void {
  sink.solid.setTransform(matrix);
  sink.smooth.setTransform(matrix);
  sink.glass.setTransform(matrix);
  sink.glow.setTransform(matrix);
}

/** Apply the same aerial-perspective tint to every bake target. */
export function setSinkHaze(sink: PropSink, hex: number, amount: number): void {
  sink.solid.setHaze(hex, amount);
  sink.smooth.setHaze(hex, amount);
  sink.glass.setHaze(hex, amount);
  // Falling water and emissive accents keep their punch — hazing them out is
  // what makes a distant waterfall look like grey concrete.
  sink.glow.setHaze(hex, amount * 0.35);
}

/* ------------------------------------------------------------ shared helpers */

/**
 * A convex low-poly boulder that EXACTLY fills the given box.
 *
 * Obstacle colliders are axis-aligned boxes and the ball is a 13 px circle, so a
 * rock that is merely "roughly box shaped" produces bounces off empty air. This
 * jitters an icosahedron and then rescales the result so its bounding box is the
 * collider to the last decimal: every face of the box is touched, nothing pokes
 * out, and the silhouette still reads as a rock rather than a crate.
 */
export function boulderTriangles(rng: () => number, roughness = 0.24): Float32Array {
  const source = shapeFor("icosa");
  const out = new Float32Array(source.position.length);
  // Deform per unique vertex position, not per triangle corner, or the mesh
  // tears into confetti.
  const map = new Map<string, [number, number, number]>();
  for (let i = 0; i < source.position.length; i += 3) {
    const x = source.position[i];
    const y = source.position[i + 1];
    const z = source.position[i + 2];
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let moved = map.get(key);
    if (!moved) {
      const k = 1 + (rng() - 0.5) * roughness * 2;
      moved = [x * k, y * (1 + (rng() - 0.5) * roughness), z * k];
      map.set(key, moved);
    }
    out[i] = moved[0];
    out[i + 1] = moved[1];
    out[i + 2] = moved[2];
  }
  normaliseToUnitBox(out);
  return out;
}

/** Rescale triangle soup so its bounding box is exactly -0.5..0.5 on every axis. */
export function normaliseToUnitBox(vertices: Float32Array): void {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k], vertices[i + k]);
      max[k] = Math.max(max[k], vertices[i + k]);
    }
  }
  for (let i = 0; i < vertices.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      const span = max[k] - min[k] || 1;
      vertices[i + k] = (vertices[i + k] - min[k]) / span - 0.5;
    }
  }
}

/**
 * A ridge / hill silhouette as a solid, extruded through z.
 *
 * `heights` are sampled left to right across `width`, so one function covers
 * escarpments, mesas, dune crests and the low skirts that stop a background
 * landmark from floating in mid-air.
 */
export function ridgeTriangles(heights: number[], width: number, depth: number, drop: number): Float32Array {
  const n = heights.length;
  const v: number[] = [];
  const zf = depth * 0.5;
  const zb = -depth * 0.5;
  const xAt = (i: number) => -width * 0.5 + (width * i) / (n - 1);
  const push = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, x3: number, y3: number, z3: number) =>
    v.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);

  // Winding matters and is easy to get backwards: outward normal for a triangle
  // (A,B,C) is (B-A)x(C-A). Every quad below was derived that way; a flipped one
  // renders as a black slab lit from underneath.
  for (let i = 0; i < n - 1; i += 1) {
    const x0 = xAt(i);
    const x1 = xAt(i + 1);
    const y0 = heights[i];
    const y1 = heights[i + 1];
    // top surface, normal +y
    push(x0, y0, zb, x0, y0, zf, x1, y1, zf);
    push(x0, y0, zb, x1, y1, zf, x1, y1, zb);
    // front wall, normal +z
    push(x0, y0, zf, x0, -drop, zf, x1, -drop, zf);
    push(x0, y0, zf, x1, -drop, zf, x1, y1, zf);
    // back wall, normal -z
    push(x0, y0, zb, x1, y1, zb, x1, -drop, zb);
    push(x0, y0, zb, x1, -drop, zb, x0, -drop, zb);
  }
  // end caps
  const lx = xAt(0);
  const rx = xAt(n - 1);
  const ly = heights[0];
  const ry = heights[n - 1];
  push(lx, ly, zb, lx, -drop, zb, lx, -drop, zf);
  push(lx, ly, zb, lx, -drop, zf, lx, ly, zf);
  push(rx, ry, zb, rx, ry, zf, rx, -drop, zf);
  push(rx, ry, zb, rx, -drop, zf, rx, -drop, zb);
  return new Float32Array(v);
}

/** Smooth 0..1 bell used all over the landmark builders for hill profiles. */
export function bell(t: number, power = 2): number {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return Math.pow(Math.sin(x * Math.PI), power);
}
