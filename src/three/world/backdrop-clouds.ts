/**
 * backdrop-clouds.ts — drifting cumulus.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 *
 * WHY NOT VOLUMETRICS
 * A raymarched cloud layer is affordable on a desktop GPU and completely wrong
 * for this art direction: it lands somewhere between "soft render" and "photo",
 * and ART_BRIEF's central warning is that muddy realism loses to bold flat art
 * instantly. The reference's clouds are lobed, flat, two-tone and graphic. So the
 * shape language here is the reference's, and the *rendering* is where we spend
 * what 3D buys us — real distance, real haze, per-continent tinting, and a soft
 * lobe-by-lobe top light instead of a single hard highlight.
 *
 * WHY ONE DRAW CALL
 * A four-shape atlas is baked once into a canvas and shared by every cloud on
 * every hole; all the quads live in a single buffer, sorted back-to-front once at
 * build time (the play camera translates but never rotates, so that order is
 * correct forever). Drift and horizontal wrapping happen entirely in the vertex
 * shader off the deterministic `time` the Layer contract hands us — no per-frame
 * CPU work, no wall-clock, and the scene is never completely still even between
 * shots, which is rubric item 9.
 */
import * as THREE from "three";
import { makeRandom } from "./backdrop-noise";
import { linearColor } from "./sky-sun";

const ATLAS_CELLS = 2;
const CELL_PX = 512;

let sharedAtlas: THREE.CanvasTexture | null = null;

/**
 * Bake the cloud shapes.
 *
 * RGB carries a lightness mask (belly -> lit top), alpha carries the silhouette.
 * Keeping colour out of the texture is what lets one atlas serve all seven
 * continent palettes: the shader remaps the mask between two authored colours,
 * so a Saharan cloud and an Antarctic one are the same 1 MB of VRAM.
 */
function buildCloudAtlas(): THREE.CanvasTexture {
  if (sharedAtlas) return sharedAtlas;

  const size = ATLAS_CELLS * CELL_PX;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable — cannot bake the cloud atlas");

  ctx.clearRect(0, 0, size, size);

  for (let cell = 0; cell < ATLAS_CELLS * ATLAS_CELLS; cell += 1) {
    const ox = (cell % ATLAS_CELLS) * CELL_PX;
    const oy = Math.floor(cell / ATLAS_CELLS) * CELL_PX;
    const rand = makeRandom(0x51f0 + cell * 7919);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, CELL_PX, CELL_PX);
    ctx.clip();

    const baseline = oy + CELL_PX * 0.70;
    const lobes: { x: number; y: number; r: number }[] = [];
    const lobeCount = 6 + Math.floor(rand() * 4);
    for (let i = 0; i < lobeCount; i += 1) {
      const t = (i + 0.5) / lobeCount;
      // Radii swell toward the middle of the cloud so the silhouette is a
      // shoulder rather than a sausage.
      const swell = Math.sin(t * Math.PI);
      const r = CELL_PX * (0.055 + 0.115 * swell) * (0.72 + rand() * 0.56);
      const x = ox + CELL_PX * (0.10 + 0.80 * t) + (rand() - 0.5) * CELL_PX * 0.05;
      const y = baseline - r * (0.45 + rand() * 0.75) * (0.55 + swell * 0.7);
      lobes.push({ x, y, r });
    }

    // ---- silhouette ------------------------------------------------------
    for (const l of lobes) {
      const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
      g.addColorStop(0, "rgba(255,255,255,1)");
      // A long opaque core and a very short falloff. This is a graphic cloud,
      // not a fog volume: a big cumulus fills ~40% of frame width, so a falloff
      // of even a quarter of the lobe radius magnifies into a soft grey smear
      // with no readable silhouette. 12% keeps the edge soft-but-drawn.
      g.addColorStop(0.88, "rgba(255,255,255,1)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // ---- flat bottom -----------------------------------------------------
    // Cumulus condense at one altitude, so their bases are level. Rounded
    // bottoms are the classic tell of clouds drawn as circles.
    ctx.globalCompositeOperation = "destination-out";
    const cut = ctx.createLinearGradient(0, baseline - CELL_PX * 0.02, 0, baseline + CELL_PX * 0.055);
    cut.addColorStop(0, "rgba(0,0,0,0)");
    cut.addColorStop(1, "rgba(0,0,0,1)");
    ctx.fillStyle = cut;
    ctx.fillRect(ox, baseline - CELL_PX * 0.02, CELL_PX, CELL_PX);

    // ---- shading ---------------------------------------------------------
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = "rgb(128,128,128)";
    ctx.fillRect(ox, oy, CELL_PX, CELL_PX);

    // Lit crowns: the same lobes, shrunk and lifted, so each lobe gets its own
    // highlight and the cloud reads as a stack of masses rather than one blob
    // with a gradient over it.
    for (const l of lobes) {
      const lit = ctx.createRadialGradient(
        l.x, l.y - l.r * 0.34, 0,
        l.x, l.y - l.r * 0.34, l.r * 0.95,
      );
      lit.addColorStop(0, "rgba(255,255,255,1)");
      lit.addColorStop(0.55, "rgba(255,255,255,0.9)");
      lit.addColorStop(0.9, "rgba(255,255,255,0.06)");
      lit.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = lit;
      ctx.beginPath();
      ctx.arc(l.x, l.y - l.r * 0.34, l.r * 0.95, 0, Math.PI * 2);
      ctx.fill();
    }

    // Belly shadow.
    const belly = ctx.createLinearGradient(0, baseline - CELL_PX * 0.26, 0, baseline);
    belly.addColorStop(0, "rgba(0,0,0,0)");
    belly.addColorStop(1, "rgba(0,0,0,0.62)");
    ctx.fillStyle = belly;
    ctx.fillRect(ox, oy, CELL_PX, CELL_PX);

    ctx.restore();
    ctx.globalCompositeOperation = "source-over";
  }

  const texture = new THREE.CanvasTexture(canvas);
  // The RGB here is a MASK, not a colour. Tagging it sRGB would push it through
  // the colour-management transform and quietly reshape the lighting ramp.
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  sharedAtlas = texture;
  return texture;
}

const CLOUD_VERT = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec2 aCell;
  attribute float aSpeed;
  attribute float aHaze;
  attribute float aAlpha;
  attribute float aTone;
  uniform float uDrift;
  uniform float uCamX;
  uniform float uSpan;
  varying vec2 vUv;
  varying float vHaze;
  varying float vAlpha;
  varying float vTone;
  varying vec3 vWorld;

  void main() {
    vec3 p = aCenter;
    // Drift and wrap entirely on the GPU, in a window that follows the camera.
    // The reference drifts clouds at a constant rate independent of the camera;
    // this reproduces that and additionally gives an endless sky on a 33-unit
    // hole without ever respawning anything on the CPU.
    float rel = p.x - uCamX + uDrift * aSpeed;
    rel = mod(rel + uSpan * 0.5, uSpan) - uSpan * 0.5;
    p.x = uCamX + rel;
    p.xy += position.xy;

    vUv = uv * 0.5 + aCell;
    vHaze = aHaze;
    vAlpha = aAlpha;
    vTone = aTone;
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uHaze;
  uniform vec3 uGlow;
  uniform vec3 uGlowDir;
  uniform float uGlowAmt;
  varying vec2 vUv;
  varying float vHaze;
  varying float vAlpha;
  varying float vTone;
  varying vec3 vWorld;

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    if (tex.a < 0.004) discard;

    vec3 col = mix(uShade, uLit, tex.r) * vTone;
    // Distance haze: far clouds lose contrast into the sky exactly as the
    // mountains do, which is what keeps a two-band sky from reading as two
    // stickers at different sizes.
    col = mix(col, uHaze, vHaze);

    vec3 viewDir = normalize(vWorld - cameraPosition);
    float g = max(dot(viewDir, uGlowDir), 0.0);
    col += uGlow * pow(g, 4.0) * uGlowAmt;

    gl_FragColor = vec4(col, tex.a * vAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface CloudBand {
  /** Distance from the camera, used for sizing, haze and screen placement. */
  distance: number;
  count: number;
  minWidth: number;
  maxWidth: number;
  /** Screen height above frame centre, 0..0.5, that this band occupies. */
  minScreenY: number;
  maxScreenY: number;
  haze: number;
  alpha: number;
  speed: number;
}

export interface CloudConfig {
  bands: CloudBand[];
  /** World y of the camera's eye line — clouds are placed relative to it. */
  eyeY: number;
  /** Play-plane distance, so a band's z can be derived from its distance. */
  playDistance: number;
  span: number;
  seed: number;
  lit: number;
  shade: number;
  haze: number;
  glow: number;
  glowDir: THREE.Vector3;
  glowAmt: number;
}

/** Vertical FOV and downward pitch of the play camera, in radians. */
const FOV = THREE.MathUtils.degToRad(20);
const PITCH = THREE.MathUtils.degToRad(4);

export interface CloudLayer {
  object: THREE.Object3D;
  update: (time: number, camX: number) => void;
  dispose: () => void;
}

export function buildClouds(cfg: CloudConfig): CloudLayer {
  const rand = makeRandom(cfg.seed >>> 0);
  const atlas = buildCloudAtlas();

  interface Quad {
    x: number;
    y: number;
    z: number;
    hw: number;
    hh: number;
    cell: [number, number];
    speed: number;
    haze: number;
    alpha: number;
    tone: number;
  }
  const quads: Quad[] = [];

  for (const band of cfg.bands) {
    const z = -(band.distance - cfg.playDistance);
    for (let i = 0; i < band.count; i += 1) {
      const width = THREE.MathUtils.lerp(band.minWidth, band.maxWidth, rand());
      const screenY = THREE.MathUtils.lerp(band.minScreenY, band.maxScreenY, rand());
      // Place by where the cloud should LAND on screen, then solve for world y.
      // Authoring clouds in world units means every change of camera framing
      // silently re-composes the sky.
      const y = cfg.eyeY + (screenY * FOV - PITCH) * band.distance;
      quads.push({
        x: rand() * cfg.span,
        y,
        z,
        hw: width * 0.5,
        hh: width * (0.30 + rand() * 0.12) * 0.5,
        cell: [(i % 2) * 0.5, (Math.floor(i / 2) % 2) * 0.5],
        speed: band.speed * (0.65 + rand() * 0.7),
        haze: band.haze,
        alpha: band.alpha * (0.82 + rand() * 0.18),
        tone: 0.94 + rand() * 0.12,
      });
    }
  }

  // Back to front. The camera translates but never rotates, so this ordering is
  // correct for the life of the hole and buys correct alpha compositing inside a
  // single draw call.
  quads.sort((a, b) => a.z - b.z);

  const n = quads.length;
  const position = new Float32Array(n * 4 * 3);
  const uv = new Float32Array(n * 4 * 2);
  const aCenter = new Float32Array(n * 4 * 3);
  const aCell = new Float32Array(n * 4 * 2);
  const aSpeed = new Float32Array(n * 4);
  const aHaze = new Float32Array(n * 4);
  const aAlpha = new Float32Array(n * 4);
  const aTone = new Float32Array(n * 4);
  const indices: number[] = [];

  const corners = [
    [-1, -1, 0, 0],
    [1, -1, 1, 0],
    [1, 1, 1, 1],
    [-1, 1, 0, 1],
  ];

  quads.forEach((q, qi) => {
    for (let c = 0; c < 4; c += 1) {
      const v = qi * 4 + c;
      position[v * 3] = corners[c][0] * q.hw;
      position[v * 3 + 1] = corners[c][1] * q.hh;
      position[v * 3 + 2] = 0;
      uv[v * 2] = corners[c][2];
      uv[v * 2 + 1] = corners[c][3];
      aCenter[v * 3] = q.x;
      aCenter[v * 3 + 1] = q.y;
      aCenter[v * 3 + 2] = q.z;
      aCell[v * 2] = q.cell[0];
      aCell[v * 2 + 1] = q.cell[1];
      aSpeed[v] = q.speed;
      aHaze[v] = q.haze;
      aAlpha[v] = q.alpha;
      aTone[v] = q.tone;
    }
    const base = qi * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("aCenter", new THREE.BufferAttribute(aCenter, 3));
  geometry.setAttribute("aCell", new THREE.BufferAttribute(aCell, 2));
  geometry.setAttribute("aSpeed", new THREE.BufferAttribute(aSpeed, 1));
  geometry.setAttribute("aHaze", new THREE.BufferAttribute(aHaze, 1));
  geometry.setAttribute("aAlpha", new THREE.BufferAttribute(aAlpha, 1));
  geometry.setAttribute("aTone", new THREE.BufferAttribute(aTone, 1));
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: atlas },
      uLit: { value: linearColor(cfg.lit) },
      uShade: { value: linearColor(cfg.shade) },
      uHaze: { value: linearColor(cfg.haze) },
      uGlow: { value: linearColor(cfg.glow) },
      uGlowDir: { value: cfg.glowDir.clone() },
      uGlowAmt: { value: cfg.glowAmt },
      uDrift: { value: 0 },
      uCamX: { value: 0 },
      uSpan: { value: cfg.span },
    },
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "backdrop-clouds";
  // The vertex shader moves the quads out from under their bounding sphere.
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // Transparent, but must still sit behind anything the play layers draw.
  mesh.renderOrder = -10;

  return {
    object: mesh,
    update: (time: number, camX: number) => {
      material.uniforms.uDrift.value = time;
      material.uniforms.uCamX.value = camX;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
      // `sharedAtlas` is deliberately NOT disposed: it is immutable, palette
      // independent and rebuilt on every one of 140 hole loads otherwise.
    },
  };
}
