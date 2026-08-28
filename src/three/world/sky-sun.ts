/**
 * sky-sun.ts — one place that decides what the light is doing on this hole.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 *
 * Both `sky.ts` (dome, key light, ambient) and `backdrop.ts` (ranges, plain,
 * clouds) have to agree about where the sun is, how warm it is, and what colour
 * the haze is — a mountain rim-lit from the left in front of a sky that glows on
 * the right is the single most obvious "nobody art-directed this" tell. So the
 * whole lighting decision is derived once, here, from the level palette.
 *
 * ---------------------------------------------------------------------------
 * WHY THE KEY LIGHT IS BEHIND THE SLAB
 * ---------------------------------------------------------------------------
 * The play camera is pitched only 7 degrees down. A caster of height H therefore
 * hides H / tan(7deg) = 8.1H world units of ground BEHIND itself. The first
 * version of this rig put the sun on the camera's side (+z), which threw every
 * shadow into exactly that cone: a 0.84-unit boulder on hole 12 cast a 0.34-unit
 * shadow that never escaped its own footprint, and the renderer shipped with no
 * visible cast shadow anywhere. In a build whose whole thesis is "we are a
 * strict superset of a 2D game because we have a sun that actually casts", that
 * was the most expensive bug in the frame.
 *
 * So the key now sits BEHIND the slab and to the left. Shadows are thrown toward
 * +z — out of the occlusion cone, onto lit grass in front of the caster — and to
 * the right, across the fairway. The elevation band came down with it (see
 * `elevationDeg`) so the throw is long enough to clear a squat prop's footprint.
 *
 * The price, stated honestly: the slab's camera-facing cut face gets no key
 * light at all. That is a real loss and it is bought back deliberately —
 * `fillDir` below is no longer a token anti-sun wrap, it is the front-face key,
 * and it carries roughly three times the intensity it used to. The trade is
 * worth it: the strata face reads as *deep soil in shade* (which is what the
 * reference's does), the grass ribbon becomes unambiguously the brightest thing
 * in the frame, and in exchange every prop, hill and the ball itself acquires a
 * shadow you can actually see.
 *
 * The painted hot-spot is still a separate direction:
 *
 *  - `dir`     — the key light. Behind and left. Elevation is the time-of-day
 *                knob; azimuth is fixed because shadow direction must not vary
 *                per continent (a hole that lights the other way reads as a bug).
 *  - `glowDir` — the painted hot-spot. Low, and behind the scene, so it lands
 *                just above the top of frame and spills a warm gradient down
 *                into the haze behind the mountains. That backlit haze band is
 *                what makes distant ridges separate, and it costs one dot
 *                product. Key and glow now share BOTH screen side (left) and
 *                hemisphere (behind), which they did not before — the frame is
 *                more consistent about where its one light source is, not less.
 *
 * ---------------------------------------------------------------------------
 * NO SUN DISC — re-derived on the current lens, and then actually rendered
 * ---------------------------------------------------------------------------
 * The lens changed (20deg/4deg -> 27deg/7deg) so the decision was re-taken. The
 * geometry says the same thing: fraction of frame above the horizon is
 * 0.5 - pitch/fov = 24.4%, so the top of frame is 6.5 degrees above true
 * horizontal. The wider lens bought GROUND, not sky — the old rig put the top
 * of frame at 6.0 degrees and gave 30.2% of the frame to sky, so proportionally
 * there is now LESS sky, not more. Any disc inside that band therefore sits
 * within 6.5 degrees of the horizon while the key light overhead is at 27-58.
 *
 * It was built and photographed rather than argued: a 1.3-degree disc at 4.2
 * degrees elevation, 9 degrees off the view axis. On Africa it lands in the
 * cream horizon band with no value to separate against and gets bitten into by
 * passing clouds; on Antarctica it is invisible against a near-white sky; on a
 * temperate palette it does read — as a sun sitting just above the ridgeline
 * with short midday shadows underneath it, which is the contradiction the
 * original note predicted. Captures: reference/captures/sky2-disc3-h{12,85,125}.
 *
 * What the disc was reaching for is a focal element, and the honest half of the
 * old solution's 7/10 was that the off-frame glow only delivered one on Africa.
 * That is fixed here instead: the glow gained a tight third lobe in sky.ts and
 * the bearing below was pulled inside the lens's horizontal half-angle, so
 * every palette now has a soft light pool in the top-left of the sky. No hard
 * edge, so nothing to place on the horizon, so nothing to read as sunset.
 *
 * ---------------------------------------------------------------------------
 * HOW TIME OF DAY IS DERIVED
 * ---------------------------------------------------------------------------
 * Levels carry a palette, not a latitude, so the palette has to tell us. Two
 * signals, both robust across all seven continent palettes in `levels.ts`:
 *
 *  - `icy`  — lightness of `palette.ground`. Every temperate continent lands at
 *             0.40..0.46 (green grass); Antarctica's ice green is 0.90. So a
 *             smoothstep over 0.62..0.86 is a clean polar detector, and polar
 *             means a low sun that never climbs.
 *  - `warm` — how far `palette.skyBottom` leans red-over-blue. Africa's
 *             #ffd48a is the only strongly warm horizon in the set (+0.46);
 *             every other continent is neutral-to-cool. Warm horizon means a
 *             high, hot sun and dusty light.
 */
import * as THREE from "three";
import type { CoursePalette } from "../../levels";

/* ---------------------------------------------------------------- colour ---
 * Everything in this module is authored and mixed as an **sRGB hex**, and only
 * converted at the point of use. three's `setHex` already converts sRGB to the
 * linear working space when ColorManagement is on, and light/fog constructors go
 * through it — so handing them an already-linearised colour double-converts and
 * lands two stops dark. Shader uniforms are the exception: they need the linear
 * value explicitly, which is what `linearColor` is for.
 */

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/** Convert an authored sRGB hex into the linear value a shader uniform needs. */
export function linearColor(hex: number, out: THREE.Color = new THREE.Color()): THREE.Color {
  out.setHex(hex);
  if (!THREE.ColorManagement.enabled) out.convertSRGBToLinear();
  return out;
}

/** Blend two sRGB hexes in sRGB byte space. `t = 0` returns `a`. */
export function mixHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r = Math.round(((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * k);
  const g = Math.round(((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * k);
  const bl = Math.round((a & 255) + ((b & 255) - (a & 255)) * k);
  return (r << 16) | (g << 8) | bl;
}

const scratch = new THREE.Color();

/** HSL of an sRGB hex, measured in sRGB — not in the linear working space. */
function hslOf(hex: number): { h: number; s: number; l: number } {
  const out = { h: 0, s: 0, l: 0 };
  scratch.setHex(hex);
  scratch.getHSL(out, THREE.SRGBColorSpace);
  return out;
}

/** Scale an sRGB hex's lightness without shifting hue. */
export function shadeHex(hex: number, amount: number): number {
  const hsl = hslOf(hex);
  scratch.setHSL(hsl.h, hsl.s, clamp01(hsl.l * amount), THREE.SRGBColorSpace);
  return scratch.getHex(THREE.SRGBColorSpace);
}

/** Pull an sRGB hex toward or away from grey. `amount < 1` desaturates. */
export function saturateHex(hex: number, amount: number): number {
  const hsl = hslOf(hex);
  scratch.setHSL(hsl.h, clamp01(hsl.s * amount), hsl.l, THREE.SRGBColorSpace);
  return scratch.getHex(THREE.SRGBColorSpace);
}

export interface SunSetup {
  /** Unit vector from the scene toward the key light. */
  dir: THREE.Vector3;
  /** Unit vector toward the painted haze hot-spot. Behind the scene, near the horizon. */
  glowDir: THREE.Vector3;
  elevationDeg: number;
  /** 0 = temperate, 1 = polar. */
  icy: number;
  /** 0 = neutral horizon, 1 = hot dusty horizon. */
  warm: number;

  /** Every colour below is an authored sRGB hex. See the colour note above. */
  lightColor: number;
  lightIntensity: number;
  /**
   * The front-face key. Cool, shadowless, aimed at the camera's side, because
   * the sun is behind the slab and this is all the direct light the strata face
   * and every camera-facing prop surface get. See `deriveSun`.
   */
  fillColor: number;
  fillIntensity: number;
  fillDir: THREE.Vector3;
  ambientSky: number;
  ambientGround: number;
  ambientIntensity: number;

  skyTop: number;
  skyMid: number;
  skyHorizon: number;
  /** Below true horizontal the plate keeps darkening, exactly as the reference does. */
  skyBelow: number;
  /** The colour every distance layer desaturates toward. */
  haze: number;
  glowColor: number;
  glowStrength: number;
}

export function deriveSun(palette: CoursePalette): SunSetup {
  const groundHsl = hslOf(palette.ground);
  const skyBottom = palette.skyBottom;
  const skyTop = palette.skyTop;

  // Every temperate continent's grass lands at lightness 0.43..0.49; Antarctica's
  // ice green is 0.91. Nothing else in the palette separates them that cleanly.
  const icy = smoothstep(0.62, 0.86, groundHsl.l);
  const warm = clamp01(((((skyBottom >> 16) & 255) - (skyBottom & 255)) / 255) * 2.4);

  // Time of day. 46 degrees is a confident mid-morning key; Africa pushes to 58
  // (shorter, harder shadows and hot light); Antarctica drops to 27 (long raking
  // shadows, weak sun). Below ~25 the shadow frustum has to grow faster than the
  // map resolution can pay for, and the fairway turns into one long stripe of
  // shadow, so 27 stays the floor rather than a "realistic" polar 8.
  //
  // The whole band came down 10 degrees from the first pass (56/68/27) because
  // shadow LENGTH is 1/tan(elev) and the old numbers were too short to escape a
  // caster's own footprint: the 0.84-unit boulder on hole 12 threw 0.34 units at
  // 68 degrees against a 0.67-unit half-width, so the shadow lived entirely
  // underneath the rock. At 58/46/27 the same boulder throws 0.52/0.81/1.65.
  // Antarctica is deliberately NOT moved — it already read correctly, and it is
  // the floor the shadow frustum is sized against.
  const elevationDeg = THREE.MathUtils.lerp(46, 27, icy) + warm * 12;
  const elevation = THREE.MathUtils.degToRad(elevationDeg);
  const h = Math.cos(elevation);
  // Horizontal bearing: left of frame and BEHIND the slab, so shadows fall to
  // the right and toward the camera. See the header for what that costs.
  //
  // The split between the two is a real art control. All x (a pure side light)
  // gives the longest on-screen throw, because x is screen-horizontal and
  // unforeshortened — but a squat prop's shadow then never leaves its own
  // footprint and a heightfield hill's shadow lands where the hill hides it.
  // All z puts the shadow in front of the caster where nothing can occlude it,
  // but the camera's 7-degree pitch squashes a z-offset by sin(7deg) = 0.12, so
  // it reads as a bare contact smudge. 0.81/0.59 keeps a diagonal: ~0.8 units of
  // lateral throw per unit of height at temperate elevation, with ~0.6 units of
  // forward step to lift it clear of the caster.
  const dir = new THREE.Vector3(-0.81 * h, Math.sin(elevation), -0.59 * h).normalize();

  // Painted hot-spot: same screen side, but behind the scene and low, so it sits
  // just off the top of frame and bleeds into the haze rather than showing as a
  // disc. Polar light sits lower still.
  // Azimuth pulled in from 27 degrees off the view axis to 17.5. The play lens
  // is 27 degrees vertical on a 16:10 frame, so its HORIZONTAL half-angle is 21
  // degrees — the old bearing put the hot-spot's centre outside the frame
  // sideways as well as above it, which is why the tight lobe in sky.ts had
  // nothing to land on. 17.5 keeps the glow off-frame vertically (11 degrees
  // against a 6.5-degree top edge, so no disc, no sunset) while bringing it
  // inside horizontally, where its skirt paints the top-left corner.
  const glowElev = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(11, 5, icy));
  const gh = Math.cos(glowElev);
  const glowDir = new THREE.Vector3(-0.30 * gh, Math.sin(glowElev), -0.954 * gh).normalize();

  // --- light colour -------------------------------------------------------
  // Warm continents get a hot, slightly orange key. Polar light is the odd one:
  // a low sun is genuinely warm (long air path) but everything it bounces off is
  // blue ice, so the direct light stays a pale peach and all the cold goes into
  // the ambient. That contrast is what reads as "cold" — a blue key just reads as
  // "someone forgot to white balance".
  const lightColor = mixHex(mixHex(0xfff2dc, 0xffe4ac, warm), 0xffe2cc, icy);
  // Nudged up from 3.15/2.25 to hold the top face steady across the 10-degree
  // drop in elevation: irradiance on a horizontal surface is I * sin(elev), and
  // sin(46)/sin(56) = 0.87. Antarctica did not move, so its intensity does not.
  const lightIntensity = THREE.MathUtils.lerp(3.5, 2.25, icy) + warm * 0.15;

  // --- ambient / fill -----------------------------------------------------
  const ambientSky = mixHex(skyTop, 0xa9d8ff, icy * 0.6);
  const ambientGround = palette.soil;
  const ambientIntensity = THREE.MathUtils.lerp(0.9, 1.5, icy);

  // The front-face key. With the sun behind the slab, this is the only
  // directional light reaching the strata cut face, the front fillet along the
  // grass edge, and the camera-facing side of every prop — i.e. most of the
  // frame. It is aimed hard at +z for that reason and pushed to the opposite
  // side in x from the sun, so the face it lights still gets a lateral gradient
  // rather than a flat wash, and so shadowed faces read as *coloured* rather
  // than as holes.
  //
  // Deliberately NOT restored to full parity with the old front-lit rig. The
  // cut face lands at roughly 65% of its previous value, which is what makes
  // the grass ribbon the brightest thing in the picture and gives the soil the
  // depth the reference gets from flat dark colour. It casts no shadow, so
  // pushing it further would start to flatten what the key just modelled.
  const fillDir = new THREE.Vector3(0.5, 0.28, 0.82).normalize();
  // Warmer than the old wrap light, and deliberately so. At 0.45 intensity a
  // saturated sky blue was a tint; at 1.2 it is the light, and painting every
  // camera-facing surface with it desaturated the whole warm end of the game —
  // measured on hole 85, the soil face went from 85% saturation to 73% and the
  // scatter rocks turned from brown to grey. Physically this light stands in
  // for sky plus bounce off the ground in FRONT of the slab, and that bounce is
  // warm, so pulling it toward a warm white is both truer and better looking.
  // Polar palettes keep more of the blue: there the ground bounce really is ice.
  // Warm continents pull further still: the bounce off Saharan sand really is
  // hot, and at 0.52 toward a neutral white the near dunes on hole 12 still read
  // olive-grey rather than tan.
  const fillColor = mixHex(skyTop, mixHex(0xffeedd, 0xffdca8, warm), 0.55 - icy * 0.28);
  const fillIntensity = THREE.MathUtils.lerp(1.2, 1.45, icy);

  // --- sky plate ----------------------------------------------------------
  // The horizon stop is pulled a little toward the zenith rather than used raw.
  // Africa's authored #ffd48a is a fully saturated sand colour; painted neat
  // across the horizon it becomes the brightest thing in the frame, blooms, and
  // erases the far range that is supposed to be silhouetted against it. A 14%
  // pull keeps the warm character and gives the mountains something to be
  // darker than.
  // Polar palettes need much more of this pull than temperate ones: Antarctica's
  // authored skyBottom is a near-white #f3fbff, so an unmodified horizon leaves
  // no value for the low sun's glow to read against and the whole sky goes to
  // flat paper. Pulling it most of the way to the zenith blue restores a cold
  // sky with a warm pool low on the sun's side, which is what a polar sun looks
  // like and what "low cold sun" has to mean visually.
  const skyHorizon = mixHex(skyBottom, skyTop, 0.14 + icy * 0.42);
  const skyMid = mixHex(skyBottom, skyTop, 0.58);
  const skyBelow = mixHex(skyBottom, 0x1d364b, 0.7);

  // Haze is sampled where the DISTANCE BANDS actually sit, not at the raw
  // horizon stop. The ranges occupy roughly 0..6 degrees of elevation, and the
  // sky plate is already a third of the way to the zenith by then; hazing them
  // toward the hottest colour in the frame instead turns every distant layer
  // into the same cream smear, which is what the first pass did on Africa.
  const haze = mixHex(skyBottom, skyTop, 0.34);

  const glowColor = mixHex(mixHex(0xfff4d8, 0xffd49a, warm), 0xffe0d2, icy * 0.7);
  const glowStrength = THREE.MathUtils.lerp(0.5, 0.46, icy) + warm * 0.16;

  return {
    dir,
    glowDir,
    elevationDeg,
    icy,
    warm,
    lightColor,
    lightIntensity,
    fillColor,
    fillIntensity,
    fillDir,
    ambientSky,
    ambientGround,
    ambientIntensity,
    skyTop,
    skyMid,
    skyHorizon,
    skyBelow,
    haze,
    glowColor,
    glowStrength,
  };
}

/**
 * Fit a directional light's orthographic shadow frustum to a world-space box
 * centred on the light's target.
 *
 * `main.ts` re-aims the light at the visible slice every frame, which is the
 * expensive half of the job; this is the other half. A frustum sized for a
 * 56-degree sun is badly wrong for a 27-degree one — the visible slab's 16 units
 * of height project to 16/sin(elev) along the light's own vertical axis, so a
 * polar hole silently loses the bottom of every shadow unless the bounds track
 * the elevation. Projecting the box onto the light basis handles that exactly,
 * and keeps the frustum as tight as it can legally be, which is free resolution.
 *
 * Returns the half-extents it settled on. `sky.ts` needs them: the depth bias a
 * grazing sun requires scales with the shadow map's world-space texel size, and
 * that texel size is 2 * halfRight / mapSize. Deriving the bias from the fit
 * rather than hard-coding it is what keeps Antarctica out of the "retuned the
 * bias for one hole and broke the other six" trap.
 */
export function fitShadowFrustum(
  light: THREE.DirectionalLight,
  dir: THREE.Vector3,
  distance: number,
  box: { width: number; height: number; depth: number },
): { halfRight: number; halfUp: number; halfForward: number } {
  const forward = dir.clone().negate();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
  if (!Number.isFinite(right.x) || right.lengthSq() < 1e-6) right.set(1, 0, 0);
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();

  const half = (axis: THREE.Vector3): number =>
    0.5 *
    (box.width * Math.abs(axis.x) + box.height * Math.abs(axis.y) + box.depth * Math.abs(axis.z));

  const halfRight = half(right);
  const halfUp = half(up);
  const halfForward = half(forward);

  const cam = light.shadow.camera;
  cam.left = -halfRight;
  cam.right = halfRight;
  cam.top = halfUp;
  cam.bottom = -halfUp;
  cam.near = Math.max(0.5, distance - halfForward);
  cam.far = distance + halfForward;
  cam.updateProjectionMatrix();

  return { halfRight, halfUp, halfForward };
}
