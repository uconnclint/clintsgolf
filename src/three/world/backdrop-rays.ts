/**
 * backdrop-rays.ts — crepuscular light shafts.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 *
 * WHY THIS EXISTS AT ALL
 * The play lens is 20 degrees pitched 4 degrees down, so the visible sky is the
 * band -14deg..+6deg of elevation. There is no elevation in that band where a
 * sun disc can be drawn without reading as sunset on every hole (see the header
 * of sky-sun.ts). The frame therefore has a strong key light and no visible
 * source, which is the difference between "lit scene" and "scene with weather".
 * Shafts put the source back in frame without putting the sun in it.
 *
 * WHY IT IS CHEAP AND WHY IT IS RESTRAINED
 * Six additive quads, one draw call, no depth prepass and no radial blur — a
 * screen-space god-ray pass would cost several half-res blurs and, on a scene
 * built from bold flat colour, would mostly just fog it. Peak opacity is under
 * 0.1: at this strength the shafts are something you notice on the second look,
 * and that is the correct amount. Anything you notice on the first look is a
 * screensaver.
 *
 * Two details make them read as light rather than as geometry:
 *  - they are LOCKED to the camera in x, because the sun is at infinity and its
 *    shafts must not parallax against the mountains, and
 *  - depth testing stays ON, so the slab occludes them. Shafts fall through the
 *    sky and the distance; they never wash across the play plane.
 */
import * as THREE from "three";
import { makeRandom } from "./backdrop-noise";
import { linearColor } from "./sky-sun";

const RAY_VERT = /* glsl */ `
  attribute float aFade;
  attribute float aPhase;
  varying vec2 vUv;
  varying float vFade;
  varying float vPhase;
  void main() {
    vUv = uv;
    vFade = aFade;
    vPhase = aPhase;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RAY_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vFade;
  varying float vPhase;

  void main() {
    // Across the shaft: a soft lobe, brightest at the core. sin() rather than a
    // smoothstep pair so there is no hard edge anywhere to alias against.
    float across = sin(vUv.x * 3.14159265);
    across = pow(max(across, 0.0), 1.6);

    // Along the shaft: full strength up where it leaves the cloud deck, gone
    // before it reaches the ground. A shaft that touches the terrain reads as a
    // triangle of fog, not as light.
    float along = smoothstep(0.0, 0.32, vUv.y) * smoothstep(1.0, 0.62, vUv.y);

    // Slow breathing, driven by the deterministic frame clock. Cloud cover moves
    // across a sunbeam; a perfectly steady shaft is a decal.
    float breathe = 0.78 + 0.22 * sin(uTime * 0.19 + vPhase);

    gl_FragColor = vec4(uColor * uIntensity * across * along * vFade * breathe, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface RayConfig {
  /** World y of the camera's eye line. */
  eyeY: number;
  z: number;
  count: number;
  /** Lean from vertical, radians. Positive leans the tops toward -x. */
  tilt: number;
  minWidth: number;
  maxWidth: number;
  length: number;
  /** Half-width of the band the shafts are spread across, in world units. */
  spread: number;
  color: number;
  intensity: number;
  seed: number;
}

export interface RayLayer {
  object: THREE.Object3D;
  update: (time: number, camX: number) => void;
  dispose: () => void;
}

export function buildRays(cfg: RayConfig): RayLayer {
  const rand = makeRandom(cfg.seed >>> 0);
  const n = Math.max(1, Math.floor(cfg.count));

  const position = new Float32Array(n * 4 * 3);
  const uv = new Float32Array(n * 4 * 2);
  const aFade = new Float32Array(n * 4);
  const aPhase = new Float32Array(n * 4);
  const indices: number[] = [];

  const sin = Math.sin(cfg.tilt);
  const cos = Math.cos(cfg.tilt);

  for (let i = 0; i < n; i += 1) {
    const halfW = THREE.MathUtils.lerp(cfg.minWidth, cfg.maxWidth, rand()) * 0.5;
    const cx = THREE.MathUtils.lerp(-cfg.spread, cfg.spread, (i + rand() * 0.8) / n);
    // Shafts start above the top of frame and die out in the middle distance.
    const top = cfg.eyeY + cfg.length * 0.62;
    const bottom = top - cfg.length;
    const fade = 0.55 + rand() * 0.45;
    const phase = rand() * 6.2831;

    const corners: [number, number][] = [
      [-halfW, 0],
      [halfW, 0],
      [halfW, 1],
      [-halfW, 1],
    ];
    for (let c = 0; c < 4; c += 1) {
      const v = i * 4 + c;
      const [ox, t] = corners[c];
      const y = THREE.MathUtils.lerp(bottom, top, t);
      // Rotate the offset about the shaft axis so the whole beam leans.
      const dy = y - cfg.eyeY;
      position[v * 3] = cx + ox * cos - dy * sin;
      position[v * 3 + 1] = cfg.eyeY + dy * cos + ox * sin;
      position[v * 3 + 2] = cfg.z;
      uv[v * 2] = c === 1 || c === 2 ? 1 : 0;
      uv[v * 2 + 1] = t;
      aFade[v] = fade;
      aPhase[v] = phase;
    }
    const base = i * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("aFade", new THREE.BufferAttribute(aFade, 1));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(aPhase, 1));
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: linearColor(cfg.color) },
      uIntensity: { value: cfg.intensity },
      uTime: { value: 0 },
    },
    vertexShader: RAY_VERT,
    fragmentShader: RAY_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    // Depth TEST stays on: the slab must occlude the shafts so they never wash
    // over the play plane.
    depthTest: true,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "backdrop-rays";
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -5;

  return {
    object: mesh,
    update: (time: number, camX: number) => {
      material.uniforms.uTime.value = time;
      // Locked to the camera in x. The sun is at infinity, so its shafts have
      // zero parallax; letting them slide against the mountains would make the
      // light source look like it is standing 30 units behind the fairway.
      mesh.position.x = camX;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
