/**
 * post-quad.ts — the one primitive every screen-space pass needs.
 *
 * OWNER: camera / post workstream.
 *
 * Deliberately hand-rolled rather than pulled from `three/addons`: it is twelve
 * lines, it shares one geometry across every pass in the chain, and it keeps the
 * post chain free of addon version drift. A single full-screen TRIANGLE is used
 * instead of a quad — it rasterises without the diagonal seam where two
 * triangles meet, and interpolants stay exactly linear across the whole frame
 * rather than kinking along that diagonal, which is what puts a faint crease
 * down the middle of a full-screen gradient or vignette.
 *
 * The chain is down to a single pass (see `core/post.ts`), so `PostQuad` has one
 * user today. It stays a shared primitive rather than being folded into the
 * grade because the next screen-space pass, whatever it is, should not have to
 * re-derive the oversized-triangle trick.
 */
import * as THREE from "three";

/** Shared across every pass — a post chain never needs more than one. */
let sharedGeometry: THREE.BufferGeometry | null = null;

function getGeometry(): THREE.BufferGeometry {
  if (sharedGeometry) return sharedGeometry;
  const geometry = new THREE.BufferGeometry();
  // Oversized triangle: covers [-1,1]^2 after clipping, with uv following.
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  sharedGeometry = geometry;
  return geometry;
}

const QUAD_CAMERA = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export class PostQuad {
  private readonly scene = new THREE.Scene();
  private readonly mesh: THREE.Mesh;

  constructor(public material: THREE.RawShaderMaterial | THREE.ShaderMaterial) {
    this.mesh = new THREE.Mesh(getGeometry(), material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** Draw into `target`, or the canvas when `target` is null. */
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    renderer.setRenderTarget(target);
    // Passes own their whole surface, so clearing is wasted bandwidth.
    renderer.render(this.scene, QUAD_CAMERA);
  }

  dispose(): void {
    this.material.dispose();
  }
}

/** Boilerplate shared by every pass vertex shader. */
export const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;
