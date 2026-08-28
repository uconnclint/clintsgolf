/**
 * ball-look.ts — the ball's materials, and the reasoning behind them.
 *
 * ---------------------------------------------------------------------------
 * WHY THE BALL IS NOT LIT
 * ---------------------------------------------------------------------------
 * A lit ball is a better-looking golf ball and a much worse game object. Round 1
 * measured it: the savanna key light dragged the ball to RGB (153,165,163) —
 * mid grey — and its lower hemisphere fell into shadow, so half the silhouette
 * went with it. Ball-to-fairway contrast came out at 1.01:1, 1.46:1 and 2.06:1
 * against an accessibility floor of 3:1. The one object in the game that must
 * never change colour was being re-coloured by every biome it visited.
 *
 * So the ball is shaded by a light that lives in VIEW space and is baked into
 * this file. It cannot be moved, tinted or shadowed by anything in the scene,
 * which means the ball's measured luminance is a property of the ball rather
 * than of the hole. Every biome now gets the same ball.
 *
 * ---------------------------------------------------------------------------
 * THE VALUE SANDWICH — why there is a hard dark contour
 * (and, one section down, why there is a light halo outside it too)
 * ---------------------------------------------------------------------------
 * A single-value ball can never be safe. Contrast against a surface of relative
 * luminance L is (Lball + 0.05) / (L + 0.05), which falls to 1:1 the moment the
 * surface happens to match the ball. Our white core measures Lb = 0.96 on a
 * capture, so it needs the surface at L <= 0.174 to reach 4.5:1 — darker than
 * the 2D reference's own grass (L = 0.221, which would yield 3.73:1). No fairway
 * colour anyone is willing to ship makes a white ball safe on its own, which is
 * exactly why the reference silhouettes its ball against a dark treeline instead
 * of against grass.
 *
 * More than one value fixes it permanently. Give the ball a bright band AND a
 * dark band and the achieved contrast against any background is the BEST ratio
 * any band in the assembly manages:
 *
 *     max over bands of  (max(Lband, L) + 0.05) / (min(Lband, L) + 0.05)
 *
 * With just a core and a contour that is max( (Lb+0.05)/(L+0.05),
 * (L+0.05)/(Lc+0.05) ), and the worst case is where the two curves cross, at
 * L + 0.05 = sqrt((Lb+0.05)(Lc+0.05)). Round 2 shipped Lb = 0.96, Lc = 0.002 and
 * measured the crossing at L = 0.179 for a floor of 4.41:1 — verified this round
 * at 4.43:1 with the same materials. That is a floor, not an average: there
 * exists no background luminance whatsoever — grass, sand, water, ice, soil,
 * sky, or a colour nobody has authored yet — against which the ball drops below
 * it. Compare the single-value white ball, whose floor is 1:1. That is why the
 * contour is not decoration.
 *
 * Note what the formula does NOT contain: any term for how WIDE a band is.
 * Measured directly this round — taking the contour from 2.8 to 5.0 CSS px moved
 * the floor by 0.00. Band widths buy survivability on a low-DPI panel and
 * nothing else; only band VALUES buy contrast. Every argument about how thick
 * the black ring should be is therefore an argument about resampling and taste,
 * never about accessibility, and `ball.ts` settles it on that basis.
 *
 * The contour is held at a constant thickness in SCREEN pixels rather than in
 * world units, so it survives the camera dollying from a putt out to a full
 * drive. A contour that thins with distance is a contour that fails exactly when
 * the ball is smallest and hardest to find.
 *
 * ---------------------------------------------------------------------------
 * THE THIRD BAND — why there is a LIGHT halo outside the dark contour
 * ---------------------------------------------------------------------------
 * The sandwich above has a hole in it, and Round 2 measured it. Read outward,
 * the assembly was `light core -> dark ring -> background`, so the OUTERMOST
 * boundary — the one the eye actually segments the object on — was always
 * dark-against-whatever. Two consequences:
 *
 *  1. On a DARK background (deep water, cave rock, a night sky, the underground
 *     cross-section) the dark ring merges with what is behind it. The contrast
 *     ratio survives, because the core is still bright, but the ball's apparent
 *     SIZE shrinks to the core: it stops being a 70px object with a keyline and
 *     becomes a 47px blob. Apparent size is how a child finds a moving object.
 *  2. The floor proof above is driven by the LIGHTEST value in the assembly, and
 *     on the polar holes that value is not white — it is the cream core at
 *     L = 0.750, which drops the floor to 3.94:1 and to **2.89:1** under a
 *     classroom-glare simulation. That is below the 3:1 accessibility minimum
 *     for a non-text graphic.
 *
 * Both are fixed by the same band: a near-white ring OUTSIDE the dark one. It
 * puts L = 0.968 back into the assembly no matter what colour the core is, and
 * it guarantees the outer edge is a light/dark pair on every background there
 * is. Measured on hole 125 with the shipped contour:
 *
 *     polar cream ball      floor      under glare
 *     no halo              3.99:1        2.95:1
 *     with white halo      4.50:1        3.24:1
 *
 * The halo makes the ball's legibility INDEPENDENT OF ITS OWN COLOUR, which is
 * the part worth keeping. Across all seven audit holes the white ball and the
 * cream ball now measure the same floor to two decimal places, because neither
 * core is the extreme of the range any more. Any future tint — a mud ball, a
 * team colour, a second player — inherits the same floor for free.
 *
 * Like the contour it is held at a constant thickness in SCREEN pixels, for the
 * same reason: the camera dollies, and a halo measured in world units is thinnest
 * exactly when the ball is smallest.
 *
 * ---------------------------------------------------------------------------
 * POLAR HOLES GET A WINTER BALL — CREAM, NOT ORANGE
 * ---------------------------------------------------------------------------
 * See `ballTintFor`. Short version: on Antarctica the white ball is not merely
 * low-contrast, it is *ambiguous* — the ice-chunk scatter is white, round and
 * ball-sized, so the player is picking their ball out of a field of decoys. The
 * contour solves luminance; only hue solves ambiguity. Real winter golf balls
 * are high-visibility orange for this exact reason, which makes the fix a fact
 * the game gets to teach rather than a compromise it has to hide.
 *
 * It lands as CREAM rather than as an actual orange, and a round-2 critic
 * independently checked that and agreed with it: a saturated orange sits near
 * L 0.32 and drops the structural floor to 2.68:1, because the floor is set by
 * the LIGHTEST value in the assembly. Keeping the core light is the whole game.
 * The halo above now supplies that light value regardless, which means the core
 * is free to be as chromatic as the decoy separation wants without dragging the
 * floor down with it — but the measured winner is still this one, so it stays.
 */
import * as THREE from "three";
import type { ContinentId } from "../../levels";

/** Core colour of the ball everywhere except the polar holes. */
export const BALL_WHITE = 0xffffff;
/**
 * High-visibility winter-ball orange — the AUTHORED value, not the value that
 * reaches the player. The post grade (punch tone curve, contrast 1.14,
 * saturation 1.12, vibrance 0.14) saturates and darkens warm hues hard, so this
 * pale apricot is what lands on screen as RGB (249,220,172). It was solved for
 * on real captures rather than guessed: `0xff7a1f`, the value a human reaches
 * for when told "orange", came out of the grade as (255,46,15) — a red billiard
 * ball — and measured 3.06:1 against the polar fairway.
 *
 * The remaining choice is a straight LUMINANCE-versus-CHROMA trade, and the
 * whole curve was measured against the polar palette (see the report):
 *
 *     authored   on screen        L     vs polar fairway   dE76 vs ice decoy
 *     0xffe0ba   (249,201,128)  0.635        4.45:1              76
 *     0xffe6c8   (249,214,155)  0.706        4.92:1              67
 *     0xffe9d0   (249,220,172)  0.743        5.16:1              62   <- shipped
 *     0xffeddb   (249,226,197)  0.786        5.44:1              53
 *     white      (252,250,248)  0.955        7.9 :1              44
 *
 * Saturation buys separation from the ice-chunk decoys; lightness buys contrast
 * against the dark polar deck. This value clears the 4.5:1 target across the
 * whole range the polar fairway has moved through during this round
 * (L 0.066-0.122) and still sits 40% further from the decoys in chroma than a
 * white ball does. If the polar deck settles darker than L~0.10, `0xffe0ba` is
 * the better pick — it is more saturated and would then also clear 4.5:1.
 * Re-probe with `__golfPlay.setBallTint()` if the grade or the palette moves.
 */
export const BALL_POLAR_ORANGE = 0xffe9d0;

/**
 * The contour. Effectively black: the floor proof above assumes L ~ 0.
 *
 * It is a hair cooler than neutral rather than a pure 0x000000 for the same
 * reason the shade tone is cooled — an absolutely neutral black next to a warm
 * palette reads as a hole punched in the image.
 *
 * It was 0x05080b through round 2, landing at RGB (5,6,7) and L = 0.0018. That
 * is close enough to zero to feel like a rounding error and it is not: the floor
 * goes as sqrt(1/(Lc + 0.05)), so the last thousandth of luminance at the dark
 * end is worth more than a whole point at the light end. Dropping to 0x000205 —
 * still visibly cool, blue channel still the highest of the three — lands at
 * (0-2, 1-3, 3-5), L = 0.0003-0.0007, and moves the structural floor from
 * 4.43:1 to **4.49:1** normal and 3.15:1 to **3.22:1** under glare, for free.
 * Pure 0x000000 measures another +0.01 and is not taken, for the reason above.
 *
 * Tinting it FURTHER toward the surface underneath — the obvious way to make the
 * ball feel less like a sticker in an outline-free world — was measured in round
 * 3 and rejected. The cost is monotone in the tint's luminance, with the halo in
 * place and the contour at 4.2 CSS px, on hole 0 (white ball, grass):
 *
 *     contour           on screen      L        floor    under glare
 *     0x000000        (  2,  1,  0)  0.0003    4.50:1     3.23:1
 *     0x000205        (  2,  2,  3)  0.0006    4.49:1     3.22:1  <- shipped
 *     0x05080b        (  5,  6,  7)  0.0018    4.43:1     3.15:1  (round 2)
 *     0x0e1a08 dark   ( 11, 21,  1)  0.0061    4.26:1     2.96:1
 *     0x1c2a12 mid    ( 22, 36,  6)  0.0145    3.97:1     2.74:1
 *
 * Even a very dark green tint puts the white ball back under the 3:1 glare floor
 * that this whole round exists to clear, and a tint light enough to actually
 * read as "the colour of the grass" costs half a contrast point. Pure black
 * would buy 0.07 back and is not taken: it is inside the measurement noise, and
 * an absolutely neutral black next to this palette reads as a puncture.
 */
export const BALL_CONTOUR = 0x000205;

/**
 * The halo — the light band outside the contour. Pure white on purpose.
 *
 * Round 3 measured the alternatives on hole 125 (polar, cream ball, contour and
 * halo at their shipped widths, 2560-wide capture):
 *
 *     halo colour        on screen      L       floor    under glare
 *     none                   —           —      3.99:1     2.95:1
 *     cream  0xffe9d0   (248,240,230)  0.880    4.30:1     3.12:1
 *     ivory  0xfff4e2   (248,246,243)  0.923    4.40:1     3.18:1
 *     warm   0xfffaf0   (248,250,250)  0.952    4.46:1     3.22:1
 *     white  0xffffff   (248,252,255)  0.968    4.50:1     3.24:1   <- shipped
 *
 * The ordering is the whole argument: the floor is a monotone function of the
 * lightest value in the assembly, so every step toward white is a step up, and
 * white is the end of the ladder. Note the trap in row two — the "cream" halo
 * does NOT land at the core's 0.743. This is a MeshBasicMaterial, so the body
 * shader's shading ramp never touches it and the same authored hex arrives ~0.14
 * lighter than it does on the core. A halo tinted to visually match the ball is
 * therefore not even doing the thing it looks like it is doing.
 *
 * The visual cost of pure white is nil because the halo never touches the core —
 * the black contour sits between them, so what the eye reads is a keyline with a
 * highlight on its outer side, not a white ball wearing a cream coat.
 */
export const BALL_HALO = 0xffffff;

/** Which core colour this continent's ball uses. One rule, no per-hole exceptions. */
export function ballTintFor(continent: ContinentId): number {
  return continent === "antarctica" ? BALL_POLAR_ORANGE : BALL_WHITE;
}

/**
 * The second of the two fixed tones. Deliberately shallow — a deep terminator
 * would look better and would cost measurable luminance across half the ball,
 * which is the trade that lost Round 1.
 */
function shadeOf(tint: number): THREE.Color {
  const c = new THREE.Color(tint);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  // Cool the shade and drop it 13% in lightness. Both directions were measured.
  // At 0.92 the grade's contrast and the punch curve's shoulder clipped the
  // whole ball to a flat 255 and it read as a paper sticker. At 0.79 the form
  // was lovely and the ball's median core luminance fell to 0.898, which cost
  // 0.35 of a contrast point and put hole 85 under the 4.5:1 target. 0.87 is
  // where the terminator is still visible and the median is back at ~0.95.
  return new THREE.Color().setHSL(
    hsl.h === 0 && hsl.s === 0 ? 0.58 : hsl.h,
    hsl.s === 0 ? 0.2 : hsl.s * 0.86,
    Math.max(0, hsl.l * 0.87),
  );
}

export interface BallLook {
  body: THREE.ShaderMaterial;
  contour: THREE.MeshBasicMaterial;
  /** The light band outside the contour. See BALL_HALO. */
  halo: THREE.MeshBasicMaterial;
  /** Swap the core colour. Called once per hole from the play layer. */
  setTint: (tint: number) => void;
  /** VERIFICATION ONLY — probe contour / halo colours without a page reload. */
  setBandColours: (contourHex?: number, haloHex?: number) => void;
  dispose: () => void;
}

const BODY_VERT = /* glsl */ `
  varying vec3 vViewNormal;
  varying vec3 vObjPos;
  void main() {
    vObjPos = position;
    vViewNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BODY_FRAG = /* glsl */ `
  uniform vec3 uTint;
  uniform vec3 uShade;
  uniform float uDimple;
  varying vec3 vViewNormal;
  varying vec3 vObjPos;

  // Object-space dimple field, so it turns with the ball instead of swimming
  // across it. Evaluated as a brightness modulation rather than a normal
  // perturbation: a perturbed normal needs a light to reveal it, and there
  // isn't one.
  float dimples(vec3 p) {
    vec3 q = normalize(p) * 13.0;
    return sin(q.x) * sin(q.y) * sin(q.z);
  }

  void main() {
    vec3 n = normalize(vViewNormal);
    // THE FIXED LIGHT. View space, compiled in, unreachable from the scene.
    // Deliberately near-LATERAL (small z): a light pointing down the view axis
    // puts the terminator out at the silhouette, where the contour hides it, and
    // the ball comes back a flat 255 disc. Measured that way first — core
    // luminance ranged 253-255 across the whole visible cap.
    vec3 L = normalize(vec3(-0.45, 0.58, 0.42));

    float k = dot(n, L) * 0.5 + 0.5;
    // The ramp is deliberately SHORT and pushed to the dark end. It is not a
    // lighting curve, it is a contrast budget: every pixel between uShade and
    // uTint is a pixel below display white, and the ball's median core
    // luminance is the number the accessibility target is measured on. Ending
    // the ramp at 0.64 keeps ~60% of the visible cap at full value and confines
    // the terminator to the lower-right rim, where a real ball's is anyway.
    float tone = smoothstep(0.08, 0.74, k);
    vec3 c = mix(uShade, uTint, tone);

    // Dimples fade OUT toward the lit cap. The cap has to stay at full value —
    // it is what the contrast measurement lands on — and a modulation applied
    // there would be clipped away by the grade anyway. Near the terminator there
    // is headroom, and that is exactly where a real ball's dimples read
    // strongest, so the cheap option and the correct option agree.
    c *= 1.0 + dimples(vObjPos) * uDimple * (1.0 - tone);

    // One fixed unlit highlight. Without it an unlit sphere reads as a sticker.
    float spec = pow(max(dot(n, L), 0.0), 26.0) * 0.35;
    c = clamp(c + spec, 0.0, 1.0);

    gl_FragColor = vec4(c, 1.0);
  }
`;

export function createBallLook(tint = BALL_WHITE): BallLook {
  const uniforms = {
    // Uniforms are consumed raw by the shader, so they go in already linear —
    // the scene target is scene-referred linear and post owns the encode.
    uTint: { value: new THREE.Color(tint).convertSRGBToLinear() },
    uShade: { value: shadeOf(tint).convertSRGBToLinear() },
    uDimple: { value: 0.18 },
  };

  const body = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: BODY_VERT,
    fragmentShader: BODY_FRAG,
  });
  body.name = "ball-body-unlit";

  const contour = new THREE.MeshBasicMaterial({
    color: BALL_CONTOUR,
    side: THREE.BackSide,
    toneMapped: false,
    fog: false,
  });
  contour.name = "ball-contour";

  // Same inverted-shell trick as the contour, one step further out. Drawn with
  // the normal depth test and no transparency, so the contour's own back faces —
  // which are nearer to the camera — punch through it and only the outer rim
  // survives. No render-order juggling required.
  const halo = new THREE.MeshBasicMaterial({
    color: BALL_HALO,
    side: THREE.BackSide,
    toneMapped: false,
    fog: false,
  });
  halo.name = "ball-halo";

  return {
    body,
    contour,
    halo,
    setTint(next: number) {
      uniforms.uTint.value.set(next).convertSRGBToLinear();
      uniforms.uShade.value.copy(shadeOf(next)).convertSRGBToLinear();
    },
    setBandColours(contourHex?: number, haloHex?: number) {
      if (contourHex !== undefined) contour.color.set(contourHex);
      if (haloHex !== undefined) halo.color.set(haloHex);
    },
    dispose() {
      body.dispose();
      contour.dispose();
      halo.dispose();
    },
  };
}

/**
 * ---------------------------------------------------------------------------
 * THE CONTACT SHADOW
 * ---------------------------------------------------------------------------
 * Round 1: "pebbles beside the ball have clearer contact shadows than the ball
 * does". They did, because the ball's was a radial-gradient sprite — a soft grey
 * smudge whose edge you cannot locate, and the edge is the entire point. In a
 * near-side-on view height and distance are the same pixels; the ONLY cue that
 * separates a ball three units up from a ball three units downrange is where the
 * hard edge of its shadow sits.
 *
 * So this is drawn procedurally with a fixed-fraction edge instead of sampled
 * from a texture. A texture's softness is a fixed number of texels, so it
 * smears as the quad grows; a smoothstep on normalised radius keeps the same
 * crisp edge at every size the shadow ever reaches.
 */
const SHADOW_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHADOW_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uSoft;
  uniform vec2 uBallCentre;
  uniform vec2 uBallRadii;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d = length(p);
    // Hard edge with only a few percent of skirt. uSoft grows a little with
    // height because a real shadow does soften — but never enough to lose the
    // edge, because the edge is what the player is reading.
    float a = 1.0 - smoothstep(1.0 - uSoft, 1.0, d);

    // THE BALL IS CUT OUT OF ITS OWN SHADOW.
    // The quad has to live in front of the terrain slab or the slab's front cap
    // swallows it, which also puts it in front of the ball. Harmless while the
    // shadow was a faint gradient; the moment it became a near-opaque ellipse it
    // started painting a dark band across the bottom of the ball — destroying
    // the very silhouette this whole pass exists to protect. So the ball's
    // projected disc is subtracted here, which is also what occlusion would
    // have done if the quad could have been placed behind it.
    vec2 q = (p - uBallCentre) / max(uBallRadii, vec2(1e-4));
    a *= smoothstep(0.97, 1.05, length(q));

    if (a <= 0.002) discard;
    gl_FragColor = vec4(uColor, a * uOpacity);
  }
`;

export interface ContactShadowMaterial extends THREE.ShaderMaterial {
  uniforms: {
    uColor: { value: THREE.Color };
    uOpacity: { value: number };
    uSoft: { value: number };
    /** Ball centre, in the quad's own [-1,1] local space. */
    uBallCentre: { value: THREE.Vector2 };
    /** Ball radius along each of the quad's axes, in that same space. */
    uBallRadii: { value: THREE.Vector2 };
  };
}

export function createContactShadowMaterial(): ContactShadowMaterial {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x05090c).convertSRGBToLinear() },
      uOpacity: { value: 0.85 },
      uSoft: { value: 0.1 },
      uBallCentre: { value: new THREE.Vector2(0, 3) },
      uBallRadii: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: SHADOW_VERT,
    fragmentShader: SHADOW_FRAG,
    transparent: true,
    depthWrite: false,
  }) as ContactShadowMaterial;
  material.name = "ball-contact-shadow";
  return material;
}
