/**
 * water-glyph.ts — the droplet, and the ground-plane space it is drawn in.
 *
 * OWNER: hazards workstream (water.ts and friends).
 *
 * ## Reuse, and the one measurement that stopped it
 *
 * The droplet is meant to be a small addition to `hazard-glyphs.ts`: that file
 * already solves the hard half of the problem — a ground plane seen at a
 * grazing angle compresses z, so a shape drawn in world (x, z) arrives on
 * screen as a smear — and its `screenRound()` divides that compression out.
 * The plan was to import `GLYPH_GLSL`, use `screenRound()` verbatim, and author
 * only the shape. That file belongs to another workstream and is not ours to
 * edit.
 *
 * It was tried, captured and measured, and it does not hold on this surface. A
 * plain CIRCLE of radius 0.62 drawn in `screenRound()` space on hole 125's pond
 * at the tee preset renders as an **ellipse of aspect 2.42 : 1, tilted 13
 * degrees**, twice, at both glyph positions. Numbers from a fitted second
 * moment on the capture, not from an impression of the frame. The teardrop
 * built on top of it read as a grey lozenge with a needle coming out of it.
 *
 * Two things `screenRound()` does not model are enough to explain that, and
 * both are properties of THIS surface rather than faults in that file:
 *
 *  - It compares `fwidth(P.x)` with `fwidth(P.z)`, which are L1 sums of both
 *    screen derivatives. That is exact only when the ground plane's screen
 *    axes line up with the screen's own — true for the ice sheet it was
 *    written against, which sits square in front of the camera. The pond sits
 *    well off to one side of a camera that is also panned, so `P.x` varies
 *    down the screen and `P.z` varies across it, and each fwidth picks up the
 *    other axis's motion.
 *  - Its ratio is clamped to `>= 0.02`, and it has no term at all for SHEAR,
 *    which is what the 13-degree tilt is.
 *
 * So `glyphSpace()` below solves the same problem one step more generally: it
 * inverts the full 2x2 Jacobian of (world x, world z) against (screen x, screen
 * y) rather than taking the ratio of its diagonal. That is exact at any pitch,
 * yaw, distance and field of view, it needs no clamp, and a circle drawn in it
 * is a circle. The same debug circle re-measured at **1.00 : 1**.
 *
 * If hazard-glyphs.ts is ever opened by the workstream that owns it, this
 * function is the better `screenRound()` and the snowflake should move onto it
 * too — it is a strict generalisation, and on a square-on surface the two agree.
 *
 * ## Why the droplet does not get to be bright
 *
 * A snowflake is safe to draw at any value: a six-armed star has never been
 * mistaken for a golf ball. A droplet is a rounded blob with a point on it, and
 * a rounded blob at ball scale on the strip the player scans is the exact
 * object this project has spent three rounds removing. So it is drawn reaching
 * for the pool's own interior ceiling and is bounded by it, which lands it
 * around 5 : 1 from the cream polar ball. It reads because it is the lightest
 * thing INSIDE a deliberately dark pool and because it carries its own dark
 * contour — not because it is light in the frame.
 */

/**
 * FRAGMENT STAGE ONLY. `dFdx` / `dFdy` are derivative instructions and do not
 * exist in a vertex shader. hazard-shaders.ts records what happened the last
 * time a derivative reached a chunk shared with a vertex program: the water
 * material silently dropped out of the build and every pond in the game
 * vanished while its banks kept drawing. This chunk belongs in FRAG only.
 */
export const DROPLET_GLSL = /* glsl */ `
  /**
   * World position -> a 2D space that is ROUND and UNSHEARED on screen, centred
   * on centre in the (x, z) plane, with units of world-x so a radius reads the
   * same as any other length in this file.
   *
   * J maps a step in screen pixels to a step in (world x, world z). Its inverse
   * maps our world offset to pixels; dividing by how many pixels one world-x
   * unit covers puts the result back into world-x units without re-introducing
   * the anisotropy. On a degenerate quad — a silhouette fragment whose
   * neighbour belongs to a different surface — the determinant collapses, and
   * we return a point far outside any glyph rather than a glyph the size of the
   * hole.
   *
   * +y is DOWN the screen, always, because it is derived from screen space
   * rather than from the sign of world z. That is worth having: the apex of the
   * droplet is at -y and stays there whatever the camera does.
   */
  vec2 glyphSpace(vec3 P, vec2 centre) {
    vec2 dX = vec2(dFdx(P.x), dFdy(P.x));
    vec2 dZ = vec2(dFdx(P.z), dFdy(P.z));
    float det = dX.x * dZ.y - dX.y * dZ.x;
    if (abs(det) < 1e-12) return vec2(1e6);
    vec2 d = vec2(P.x - centre.x, P.z - centre.y);
    vec2 px = vec2(dZ.y * d.x - dX.y * d.y, dX.x * d.y - dZ.x * d.x) / det;
    float pxPerX = length(vec2(dZ.y, -dZ.x)) / abs(det);
    // dFdy is taken against window coordinates, whose y runs UPWARD, so the
    // inverse Jacobian hands back a y that grows up-screen. Negated here once,
    // so every caller can write "the apex is at -y" and mean up-screen. Without
    // this the droplet renders as a perfectly good ice-cream cone.
    return vec2(px.x, -px.y) / max(pxPerX, 1e-6);
  }

  /**
   * Teardrop coverage mask in 0..1, apex up-screen, r the bulb radius in
   * world-x units.
   *
   * The union of a disc and the cone TANGENT to it, which is what gives the
   * classic concave shoulder for free: the straight sides meet the circle
   * without a crease because they touch it. 0.5228 is tan(asin(0.62 / 1.34)) —
   * the tangent slope for a bulb of radius 0.62 centred at y = 0.34 seen from
   * an apex at y = -1. The first version flared as t squared instead, which is
   * arithmetically simpler and draws a needle on a lozenge; a child reads that
   * as a balloon, not as water.
   */
  float droplet(vec2 q, float r) {
    vec2 p = q / max(r, 1e-5);
    float bulb = length(p - vec2(0.0, 0.34)) - 0.62;
    float cone = max(abs(p.x) - 0.5228 * (p.y + 1.0), p.y - 0.34);
    float s = min(bulb, cone);
    // Fixed softness in glyph space. Deliberately NOT derivative-based: at play
    // framing one pixel is about 0.01 world units, so 0.04 of a 0.34-unit
    // droplet is roughly one pixel, and a hard edge is the entire point. The
    // distance fade is done by the caller with the LOD term it already has.
    return 1.0 - smoothstep(-0.04, 0.04, s);
  }
`;

/**
 * Droplet bulb radius and lattice spacing, in world units, against a ball of
 * radius 0.26.
 *
 * ONE centred droplet would be better typography and is the wrong call, for the
 * same reason the ice sheet's snowflake repeats: the polar play line is the
 * most cluttered in the game, and a single icon is one boulder away from not
 * existing. At 1.30 a 3.4-unit pond carries two to three marks, which is
 * redundancy rather than decoration.
 *
 * The drawn figure is about 1.24 x 1.96 times the bulb radius, so at 0.34 it is
 * 0.42 wide by 0.67 tall — taller than a ball and narrower, which is the second
 * half of the argument that it cannot be mistaken for one. The first half is
 * that it never gets brighter than the pool's interior ceiling.
 */
export const DROPLET_R = 0.34;
export const DROPLET_SPACING = 1.3;
