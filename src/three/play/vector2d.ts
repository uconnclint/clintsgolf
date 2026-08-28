/**
 * vector2d.ts — an immediate-mode 2D vector drawing surface that lives in 3D.
 *
 * The aim UI in the reference is pure flat vector art: a solid arrow, a 10%
 * white pull-back line, two 10% white discs, a row of dots. Building each of
 * those as its own mesh means a dozen objects to transform, scale and fade every
 * frame, and a dozen draw calls. Instead this is ONE mesh with ONE material and
 * ONE dynamic buffer that the aim code redraws each frame the way it would draw
 * into a 2D canvas.
 *
 * Per-vertex alpha comes from a 4-component colour attribute — three.js enables
 * USE_COLOR_ALPHA automatically when `color` has itemSize 4, so a stock
 * MeshBasicMaterial gives us per-vertex RGBA with no custom shader to maintain.
 *
 * Colours go in as sRGB and are converted to linear on the way into the buffer,
 * because the renderer converts back on output. `toneMapped: false` keeps the
 * gold from being crushed by ACES — this is UI, not a lit surface.
 */
import * as THREE from "three";

export interface VectorCanvas {
  object: THREE.Mesh;
  /** Start a frame. Everything drawn after this replaces the previous frame. */
  begin: () => void;
  /** Publish the frame. */
  end: () => void;
  disc: (x: number, y: number, radius: number, color: THREE.Color, alpha: number, segments?: number) => void;
  ring: (
    x: number, y: number, outer: number, inner: number,
    color: THREE.Color, alpha: number, segments?: number,
  ) => void;
  /** A capsule-capped line, so short strokes still read as strokes. */
  line: (
    x1: number, y1: number, x2: number, y2: number,
    width: number, color: THREE.Color, alpha: number,
  ) => void;
  /**
   * A quad that tapers from `width1` at the start to `width2` at the end —
   * how the arrow shaft gets its weight without a texture.
   */
  taper: (
    x1: number, y1: number, x2: number, y2: number,
    width1: number, width2: number, color: THREE.Color, alpha: number,
  ) => void;
  triangle: (
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
    color: THREE.Color, alpha: number,
  ) => void;
  dispose: () => void;
}

const scratch = new THREE.Color();

export function createVectorCanvas(maxVertices = 6000, z = 0): VectorCanvas {
  const positions = new Float32Array(maxVertices * 3);
  const colors = new Float32Array(maxVertices * 4);

  const geometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3);
  const colorAttribute = new THREE.BufferAttribute(colors, 4);
  positionAttribute.setUsage(THREE.DynamicDrawUsage);
  colorAttribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", positionAttribute);
  geometry.setAttribute("color", colorAttribute);
  geometry.setDrawRange(0, 0);

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  mesh.name = "vector2d";

  let cursor = 0;

  const vertex = (x: number, y: number, color: THREE.Color, alpha: number) => {
    if (cursor >= maxVertices) return;
    const p = cursor * 3;
    positions[p] = x;
    positions[p + 1] = y;
    positions[p + 2] = z;
    const c = cursor * 4;
    // sRGB in, linear out — the renderer re-encodes on present.
    scratch.copy(color).convertSRGBToLinear();
    colors[c] = scratch.r;
    colors[c + 1] = scratch.g;
    colors[c + 2] = scratch.b;
    colors[c + 3] = alpha;
    cursor += 1;
  };

  const tri = (
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
    color: THREE.Color, alpha: number,
  ) => {
    if (cursor + 3 > maxVertices) return;
    vertex(ax, ay, color, alpha);
    vertex(bx, by, color, alpha);
    vertex(cx, cy, color, alpha);
  };

  const quad = (
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number,
    color: THREE.Color, alpha: number,
  ) => {
    tri(ax, ay, bx, by, cx, cy, color, alpha);
    tri(ax, ay, cx, cy, dx, dy, color, alpha);
  };

  const disc = (
    x: number, y: number, radius: number, color: THREE.Color, alpha: number, segments = 14,
  ) => {
    let px = x + radius;
    let py = y;
    for (let i = 1; i <= segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      const nx = x + Math.cos(a) * radius;
      const ny = y + Math.sin(a) * radius;
      tri(x, y, px, py, nx, ny, color, alpha);
      px = nx;
      py = ny;
    }
  };

  return {
    object: mesh,

    begin() {
      cursor = 0;
    },

    end() {
      geometry.setDrawRange(0, cursor);
      positionAttribute.needsUpdate = true;
      colorAttribute.needsUpdate = true;
    },

    disc,

    ring(x, y, outer, inner, color, alpha, segments = 28) {
      let pox = x + outer;
      let poy = y;
      let pix = x + inner;
      let piy = y;
      for (let i = 1; i <= segments; i += 1) {
        const a = (i / segments) * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const ox = x + cos * outer;
        const oy = y + sin * outer;
        const ix = x + cos * inner;
        const iy = y + sin * inner;
        quad(pox, poy, ox, oy, ix, iy, pix, piy, color, alpha);
        pox = ox;
        poy = oy;
        pix = ix;
        piy = iy;
      }
    },

    line(x1, y1, x2, y2, width, color, alpha) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return;
      const half = width * 0.5;
      const nx = (-dy / len) * half;
      const ny = (dx / len) * half;
      quad(x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny, color, alpha);
      // Round caps: without them a 4 px stroke at a steep angle looks chipped.
      disc(x1, y1, half, color, alpha, 8);
      disc(x2, y2, half, color, alpha, 8);
    },

    taper(x1, y1, x2, y2, width1, width2, color, alpha) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return;
      const ux = -dy / len;
      const uy = dx / len;
      const h1 = width1 * 0.5;
      const h2 = width2 * 0.5;
      quad(
        x1 + ux * h1, y1 + uy * h1,
        x2 + ux * h2, y2 + uy * h2,
        x2 - ux * h2, y2 - uy * h2,
        x1 - ux * h1, y1 - uy * h1,
        color, alpha,
      );
    },

    triangle(ax, ay, bx, by, cx, cy, color, alpha) {
      tri(ax, ay, bx, by, cx, cy, color, alpha);
    },

    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
