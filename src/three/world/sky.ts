/**
 * sky.ts — sky dome, key light, ambient and the atmospheric contract.
 *
 * The reference paints its sun and gradient into a static plate. We render it,
 * which buys us per-continent time-of-day for free (Antarctic low sun, Saharan
 * high sun) from the palette data the levels already carry. What the light is
 * doing on a given hole is decided once in `sky-sun.ts`; this file is the part
 * that puts it on screen. Read that file's header before changing anything here
 * — in particular it explains why the painted glow and the key light
 * deliberately point in different directions.
 *
 * Depth here is *atmospheric*, not geometric: distant layers desaturate toward
 * the horizon colour. That single trick is most of what makes a flat scene read
 * as deep, and it costs nothing. `backdrop.ts` consumes the same `SunSetup` so
 * the ranges and the sky agree.
 */
import * as THREE from "three";
import type { CoursePalette } from "../../levels";
import { deriveSun, fitShadowFrustum, linearColor, type SunSetup } from "./sky-sun";

/**
 * Dome radius. Must exceed the furthest backdrop layer (the far range sits ~450
 * units out) and stay inside the play camera's 600-unit far plane.
 */
const DOME_RADIUS = 520;
/** Key light standoff. Only the direction matters optically; this sets shadow depth range. */
const SUN_DISTANCE = 70;

/**
 * World-space box the shadow map must cover, centred on the point `main.ts`
 * aims the light at each frame. The play camera shows ~25x16 units at the slab
 * and the slab is 6.4 deep; the margin absorbs a wider aspect ratio and the
 * camera's lead bias.
 *
 * Width went 34 -> 38 when the sun came down to 27-58 degrees. The light comes
 * from -x, so shadows travel +x, and the casters that matter for the LEFT edge
 * of frame are off-screen ones — at Antarctica's 27 degrees a 4-unit hill
 * throws 5.7 units in x, and the frame is only 25.4 wide.
 *
 * Measured, not assumed: because `fitShadowFrustum` projects this box onto the
 * light basis rather than using it as a literal clip volume, the resulting
 * frustum is a generous superset, and a 34-wide box already reached an
 * off-screen caster at x = -24.5 from the aim point. 38 takes that to -26.5.
 * So this is 2 units of headroom for the tallest relief a hole carries, not a
 * fix for a shadow that was visibly clipping. It costs 5% of the shadow texel
 * density; at Antarctica that is absorbed by the clamp in the bias derivation
 * below, and at the other elevations it is under a thousandth of a unit.
 *
 * Verified at 27 degrees (hole 125, the lowest sun and the longest shadows):
 * all four frame corners at both slab faces, and an off-screen 4-unit caster
 * with its ground, land inside the fitted frustum. Tightest margin is 2.0 units
 * on the light's own up axis, at the bottom-left corner of the slab's back face.
 */
const SHADOW_BOX = { width: 38, height: 22, depth: 11 };

/**
 * Shadow map resolution, by sun elevation. A raking sun stretches every shadow
 * by 1/tan(elev) — Antarctica's 27 degrees is 1.96x, nearly twice the footprint
 * a mid-morning sun needs out of the same map — and the normal bias a
 * near-tangent surface needs to stay out of its own shadow scales linearly with
 * the world-space texel size. Buying resolution on the low-sun palettes is
 * cheaper, visually, than paying for it in peter-panning: the derivation below
 * asks for a 0.066-unit normal bias at 2048 against 0.044 at 3072, and normal
 * bias detaches a shadow from its caster by bias * cot(elev) — 0.13 world units
 * at the first figure, i.e. half a ball diameter of daylight under a resting
 * ball. Only Antarctica crosses this threshold today.
 */
const LOW_SUN_DEG = 38;
const SHADOW_MAP_LOW = 3072;
const SHADOW_MAP_DEFAULT = 2048;

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    // Pass the raw world position and normalise per-FRAGMENT. Interpolating an
    // already-normalised per-vertex direction across a 500-unit dome with 32
    // height segments produces visible hard bands where the triangles meet —
    // it looks exactly like a broken gradient.
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const SKY_FRAG = /* glsl */ `
  varying vec3 vWorldPos;
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uBelow;
  uniform vec3 uGlow;
  uniform vec3 uGlowDir;
  uniform float uGlowStrength;
  uniform float uHigh;
  uniform float uDepth;

  void main() {
    vec3 dir = normalize(vWorldPos - cameraPosition);

    // The ramp is anchored at TRUE horizontal (dir.y == 0) and spans only the
    // elevation the play lens can actually see. This is a 27-degree lens pitched
    // 7 degrees down, so the visible sky is the band -20.5deg..+6.5deg — and the
    // half above the horizon, which is all this ramp covers, is barely a
    // fifteenth of a hemisphere. A ramp spread over a full hemisphere would show
    // as one flat colour here; uHigh compresses the whole zenith-to-horizon
    // ladder into the band that is on screen, and three stops rather than two
    // keep it from reading as a linear wash.
    float t = clamp(dir.y / uHigh, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.45, t));
    col = mix(col, uTop, smoothstep(0.40, 1.0, t));

    // Below eye level the plate keeps darkening, as the reference's does. Almost
    // all of this is covered by the distant plain, but it is what stops a low
    // camera on a deep hole from showing a flat band under the horizon.
    float d = clamp(-dir.y / uDepth, 0.0, 1.0);
    col = mix(col, uBelow, smoothstep(0.0, 1.0, d));

    // Backlit haze hot-spot. THREE lobes: a very broad forward-scatter wash
    // that tints a third of the sky, a mid bloom, and a tight core (half-angle
    // 6.9 degrees) that concentrates into a readable pool near the top-left
    // corner. No disc term — see sky-sun.ts. The tight lobe is what the disc
    // experiment was actually reaching for: on a temperate palette the two-lobe
    // version was a near-white glow on a near-white sky and the frame had no
    // focal element at all, which is the honest half of that 7/10. A soft pool
    // gives the eye something to land on without committing to a hard edge
    // sitting 4 degrees above the horizon while every shadow says 46.
    float g = max(dot(dir, uGlowDir), 0.0);
    col += uGlow * (pow(g, 3.0) * 0.30 + pow(g, 14.0) * 0.45 + pow(g, 90.0) * 0.55)
         * uGlowStrength;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface SkyRig {
  sky: THREE.Mesh;
  sun: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
  fog: THREE.Fog;
  /**
   * Unit vector from the aim point toward the sun, derived per-continent from
   * the palette (Africa high and hot at 58 degrees, temperate 46, Antarctica
   * raking at 27). Behind the slab in z on every hole, so shadows fall toward
   * the camera — see sky-sun.ts. main.ts decides WHERE the light aims; this
   * decides FROM WHAT ANGLE.
   */
  sunDir: THREE.Vector3;
  /** How far back along `sunDir` to place the light, matched to its shadow frustum. */
  sunDistance: number;
  /** Place the light for a given aim point. main.ts calls this once per frame. */
  aimSun: (targetX: number, targetY: number, targetZ?: number) => void;
  dispose: () => void;
}

export function buildSky(palette: CoursePalette): SkyRig {
  const setup: SunSetup = deriveSun(palette);

  const geometry = new THREE.SphereGeometry(DOME_RADIUS, 48, 32);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: linearColor(setup.skyTop) },
      uMid: { value: linearColor(setup.skyMid) },
      uHorizon: { value: linearColor(setup.skyHorizon) },
      uBelow: { value: linearColor(setup.skyBelow) },
      uGlow: { value: linearColor(setup.glowColor) },
      uGlowDir: { value: setup.glowDir.clone() },
      uGlowStrength: { value: setup.glowStrength },
      // Anchored at the top of frame, which for the current rig (fov 27, pitch
      // 7) is 0.5 - 7/27 = 24.4% of the frame above the horizon, i.e. 6.5
      // degrees: sin(6.5deg) = 0.113. The distance ranges sit at dir.y ~0.05, so
      // the ONLY sky the player ever sees is the sliver 0.05..0.113. Spreading
      // the ramp any wider than that hands most of the visible sky to the
      // horizon stop, and on a palette like Africa's (#ffd48a) that paints two
      // thirds of the picture hot cream. Anchoring uHigh at the top of frame
      // puts the full zenith-to-mid ladder inside the band that is actually on
      // screen and leaves the warm stop where it belongs: at the horizon, as
      // haze behind the mountains.
      uHigh: { value: 0.113 },
      uDepth: { value: 0.26 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(geometry, material);
  sky.name = "sky";
  // The dome is centred on the camera every frame, so it must never be culled
  // by its (stale) bounding sphere. renderOrder pins it behind every backdrop
  // layer regardless of how the opaque sort happens to shake out.
  sky.frustumCulled = false;
  sky.renderOrder = -1000;

  const sun = new THREE.DirectionalLight(setup.lightColor, setup.lightIntensity);
  sun.castShadow = true;
  const mapSize = setup.elevationDeg < LOW_SUN_DEG ? SHADOW_MAP_LOW : SHADOW_MAP_DEFAULT;
  sun.shadow.mapSize.set(mapSize, mapSize);
  sun.position.copy(setup.dir).multiplyScalar(SUN_DISTANCE);
  const fit = fitShadowFrustum(sun, setup.dir, SUN_DISTANCE, SHADOW_BOX);

  /* ---------------------------------------------------------------- bias ---
   * Bias values are geometry-scale dependent, so they are DERIVED rather than
   * typed in — the old hand-tuned pair was correct for a 56-degree sun and
   * wrong by 4x for a 27-degree one, and there is no single constant that is
   * right for both.
   *
   * The acne condition on a flat surface is: depth varies by one texel's worth
   * of horizontal distance times cot(elev) across a single shadow texel.
   * `normalBias` pushes the sample along the surface normal, which buys back
   * sin(elev) of that per unit — hence texel * cos / sin^2. That is the
   * slope-scaled bias three does not otherwise expose, and it is why normalBias
   * (not `bias`) has to do the heavy lifting on the slab's near-tangent grass.
   *
   * Both ends are clamped, and the multiplier is 1.0 rather than the ~1.5 the
   * formula wants on paper, because PCFSoftShadowMap's variable-radius filter
   * already smears an acne fringe below the visible threshold. That was checked
   * both ways on hole 125's flat ice, which is the worst case in the game: at
   * the paper value the ball detached from its shadow by 0.098 units (38% of a
   * ball diameter, plainly visible), and at 0.032 the shadow reattaches with no
   * acne anywhere on the ice.
   *
   * The floor keeps a high Saharan sun from dropping below what the terrain's
   * own smoothed shading normals need — they are deliberately decoupled from
   * the geometric normal in terrain.ts, which is its own small source of
   * self-shadowing error that no elevation-derived figure knows about.
   *
   * Resulting values: Africa 0.018 (floored), temperate 0.021, Antarctica 0.032
   * (clamped).
   */
  const elevation = THREE.MathUtils.degToRad(setup.elevationDeg);
  const sinE = Math.sin(elevation);
  const texel = (2 * fit.halfRight) / mapSize;
  sun.shadow.normalBias = THREE.MathUtils.clamp(
    (texel * Math.cos(elevation)) / (sinE * sinE),
    0.018,
    0.032,
  );
  // Constant depth bias, expressed in world units and converted: `shadowCoord.z`
  // spans 0..1 over the frustum's whole near-to-far range, which is
  // 2 * halfForward world units. A flat half-texel is enough here because
  // normalBias already carries the slope term.
  sun.shadow.bias = -((texel * 0.5) / Math.max(0.35, sinE) / (2 * fit.halfForward));

  /**
   * Place the sun for a given aim point.
   *
   * The elevation is a per-continent art decision that lives here; the aim point
   * is a framing decision that lives in main.ts (it tracks the visible slice so
   * the shadow frustum is not wasted on off-screen ground). Keeping those two
   * concerns in the files that own them is why this is a method rather than a
   * fixed offset baked into either side.
   */
  const aimSun = (targetX: number, targetY: number, targetZ = 0): void => {
    sun.target.position.set(targetX, targetY, targetZ);
    sun.position.copy(sun.target.position).addScaledVector(setup.dir, SUN_DISTANCE);
    sun.target.updateMatrixWorld();
  };

  // Sky-to-ground bounce. Without this the shadowed underside of the slab goes
  // to pure black and the whole image reads as harsh and cheap.
  const ambient = new THREE.HemisphereLight(
    setup.ambientSky,
    setup.ambientGround,
    setup.ambientIntensity,
  );

  /**
   * The front-face key — cool, shadowless, aimed at the camera's side.
   *
   * The sun is behind the slab (that is what makes shadows visible; see
   * sky-sun.ts), so this is the ONLY directional light reaching the strata cut
   * face, the front fillet along the grass edge, and the camera-facing side of
   * every prop. A hemisphere light alone lights those flatly from straight
   * above, so a vertical face gets almost nothing and reads as a black hole in
   * the silhouette; this gives them a directional, sky-coloured lift — the
   * difference between "in shadow" and "unlit". Parented to the ambient light
   * (which never moves) because `main.ts` only adds four objects from this rig
   * to the scene and this module must not change that list.
   */
  const fill = new THREE.DirectionalLight(setup.fillColor, setup.fillIntensity);
  fill.position.copy(setup.fillDir).multiplyScalar(100);
  fill.castShadow = false;
  ambient.add(fill);

  /**
   * Fog is a safety net, not the depth cue — every backdrop layer bakes its own
   * atmospheric perspective so it can be art-directed per band.
   *
   * The near plane matters more than it looks: the play slab sits ~48 units from
   * a camera that is 45 units back, so a fog `near` below ~55 tints the FAIRWAY.
   * The previous value of 26 was washing the play plane by ~15%, which is exactly
   * the "muddy realism" failure the art brief warns about. Gameplay must stay the
   * crispest, highest-contrast thing in the frame.
   */
  const fog = new THREE.Fog(setup.haze, 62, 470);

  return {
    sky,
    sunDir: setup.dir.clone(),
    sunDistance: SUN_DISTANCE,
    aimSun,
    sun,
    ambient,
    fog,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      ambient.remove(fill);
      fill.dispose();
      sun.shadow.dispose();
      sun.dispose();
    },
  };
}

/** Re-exported so `backdrop.ts` lights its ranges from the same decision. */
export { deriveSun } from "./sky-sun";
export type { SunSetup } from "./sky-sun";
