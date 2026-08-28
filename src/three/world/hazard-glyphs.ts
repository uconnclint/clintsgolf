/**
 * hazard-glyphs.ts — the third channel: a shape that means "hazard".
 *
 * OWNER: hazards workstream.
 *
 * ## Why a glyph at all
 *
 * The review's item 5 asks for "a small non-colour glyph at the hazard mouth —
 * a droplet / snowflake — because K-4 players who cannot read yet still parse
 * icons". It is worth being precise about what that buys, because it is not a
 * contrast trick:
 *
 *  - **Luminance** separates the hazard from the surface it is cut into, and
 *    survives colour-vision deficiency — but it collapses under classroom
 *    glare, which adds a veiling term to every channel and compresses the dark
 *    end of the scale hardest. Measured on hole 133, ice-vs-shelf falls from
 *    3.8 : 1 to 2.6 : 1 the moment the glare model is applied.
 *  - **Hue** survives glare exactly (a gain-and-offset on all three channels
 *    leaves the hue angle untouched) but is the channel a red-green-deficient
 *    child cannot use.
 *  - **Shape** survives both, and it is the only one of the three that says
 *    *which* hazard this is rather than merely that something is there.
 *
 * So the glyph is not redundant with the value budget; it is the one signal
 * that holds when either of the other two is knocked out.
 *
 * ## The one hard problem: a ground plane seen at four degrees
 *
 * The camera is a long lens pitched a few degrees down, so the play surface is
 * compressed about 5 : 1 along z. A snowflake drawn in world (x, z) arrives on
 * screen as a 5 : 1 smear and reads as a scratch, not as an icon — which is the
 * reason none of the ground surfaces in this project carry markings today.
 *
 * `screenRound()` fixes that without knowing anything about the camera. It used
 * to do it by comparing `fwidth(P.x)` with `fwidth(P.z)` and treating their
 * ratio as the compression. **That was measured and it does not hold on this
 * surface**, so the body below is now the full 2x2 Jacobian inverse instead.
 *
 * ## The measurement, since this file had never had one
 *
 * `water-glyph.ts` reported the fwidth ratio rendering a plain circle on the
 * pond as a 2.42 : 1 ellipse tilted 13 degrees, and replaced it with an inverse
 * Jacobian that re-measured 1.00 : 1. Its author noted the snowflake "should
 * probably move onto it". Nobody had checked whether the snowflake was actually
 * distorted, so the same probe was run here: `frostStar` temporarily replaced by
 * a plain disc, the glyph isolated by differencing against a frame with it
 * switched off, holes in the mask filled, and the covariance diagonalised.
 *
 *   debug circle, r = GLYPH_R * 0.45     BEFORE (fwidth)   AFTER (Jacobian)
 *   hole 133, wide                       1.60:1, -9.7 deg   **1.02:1**
 *   hole 125, wide                       1.39:1, +16.9 deg  **1.02:1**
 *
 * So: distorted, and by enough to matter — a snowflake squashed 1.6 : 1 and
 * sheared ten degrees is a smear with six legs, and an icon that does not read
 * is the one signal in the hazard's three that was bought specifically for the
 * children who cannot use the other two. Less than the pond's 2.42, which is
 * what water-glyph.ts predicted: this sheet does sit squarer to the camera than
 * the pond does. It was never square enough for the approximation to be free.
 *
 * TWO TRAPS IN REPRODUCING THAT MEASUREMENT, both of which produced a wrong
 * number here first:
 *
 *  - **Measure a circle that FITS.** At full GLYPH_R the disc is wider than the
 *    sheet is deep, so `glyphFade` and the sheet's own z extent cut its top and
 *    bottom off and the fitted aspect reads 1.47 : 1 even when the space is
 *    exactly round. 0.45 of GLYPH_R fits inside the sheet on both holes.
 *  - **Fill the holes in the mask.** The probe mask is "pixels the glyph
 *    changed", and it has gaps wherever the sheet was already at the glint tone
 *    the glyph is drawn in. An unfilled mask is a ring with bites out of it and
 *    its second moment is not the shape's.
 *
 * The tilt is only meaningful in the BEFORE column. The principal axis of a
 * 1.02 : 1 blob is numerically unstable and the -2.8 / -19.4 degrees the AFTER
 * fit reports are noise on a circle, not a residual shear.
 *
 * ## Why the ratio of two fwidths cannot be right in general
 *
 * `fwidth(P.x)` is `|dFdx(P.x)| + |dFdy(P.x)|` — an L1 sum that has already
 * thrown away WHICH screen direction the variation came from. Their ratio is the
 * true compression only when the surface's screen axes line up with the screen's
 * own, and it carries no shear term at all, so a tilt is not merely
 * mis-corrected, it is unrepresentable. Inverting the Jacobian keeps both
 * off-diagonal terms and is exact at any pitch, yaw, distance and field of view.
 *
 * On a square-on surface the two agree, so this is a strict generalisation and
 * not a different look: it is the same function with the approximation removed.
 */

/**
 * Screen-round glyph space, plus the two glyph shapes.
 *
 * FRAGMENT STAGE ONLY — `dFdx` / `dFdy` are derivative instructions and do not
 * exist in a vertex shader. hazard-shaders.ts documents what happened the last
 * time a derivative was put in a chunk shared with a vertex program: the water
 * material silently dropped out of the build and every pond vanished.
 */
export const GLYPH_GLSL = /* glsl */ `
  /**
   * World position -> a 2D space that is ROUND and UNSHEARED on screen, centred
   * on centre in the (x, z) plane. Units are world-x units, so a radius reads
   * the same as any other length in this file and GLYPH_R keeps its meaning.
   *
   * J maps a step in screen pixels to a step in (world x, world z). Its inverse
   * maps our world offset back to pixels; dividing by how many pixels one
   * world-x unit covers returns the result to world-x units without
   * re-introducing the anisotropy that division was undoing.
   *
   * The degenerate case still has to be handled and the handling is now exact
   * rather than a clamp. On a silhouette fragment whose 2x2 quad straddles two
   * different surfaces the determinant collapses; returning a point far outside
   * any glyph is the correct answer there, and it is the same guard the old
   * clamp(..., 0.02, 1.0) was reaching for when it stopped a bad fwidth ratio
   * from drawing a glyph the size of the hole.
   *
   * +y is DOWN the screen, always, because it is derived from screen space
   * rather than from the sign of world z. frostStar folds its plane into a
   * 30-degree wedge and is mirror-symmetric about every arm, so the sign cannot
   * change what it draws — but matching water-glyph.ts's convention exactly
   * means the two functions are the same function, and the next shape added here
   * can be asymmetric without anybody having to rediscover which way is up.
   */
  vec2 screenRound(vec3 P, vec2 centre) {
    vec2 dX = vec2(dFdx(P.x), dFdy(P.x));
    vec2 dZ = vec2(dFdx(P.z), dFdy(P.z));
    float det = dX.x * dZ.y - dX.y * dZ.x;
    if (abs(det) < 1e-12) return vec2(1e6);
    vec2 d = vec2(P.x - centre.x, P.z - centre.y);
    vec2 px = vec2(dZ.y * d.x - dX.y * d.y, dX.x * d.y - dZ.x * d.x) / det;
    float pxPerX = length(vec2(dZ.y, -dZ.x)) / abs(det);
    return vec2(px.x, -px.y) / max(pxPerX, 1e-6);
  }

  /**
   * Six-fold frost star — the snowflake, as a coverage mask in 0..1.
   *
   * Built by folding the plane into a 30-degree wedge and drawing ONE arm, so
   * the six-fold symmetry is exact and costs one arm's worth of ALU. Exact
   * symmetry is most of what makes a shape read as "snowflake" rather than as
   * "star" or "asterisk" — a hand-placed six-arm figure with any drift in it
   * reads as a scuff mark.
   *
   * r is the outer radius in world-x units. Two side branches per arm, at
   * 42% and 72% out; a child's drawing of a snowflake has exactly this, and
   * the reference's own icon language is this graphic.
   */
  float frostStar(vec2 q, float r) {
    float d = length(q);
    if (d > r * 1.05) return 0.0;
    const float SECTOR = 1.0471975512;               // 60 degrees
    float a = atan(q.y, q.x);
    a = abs(mod(a + SECTOR * 0.5, SECTOR) - SECTOR * 0.5);
    vec2 p = vec2(cos(a), sin(a)) * d;               // folded onto one +x arm
    float w = r * 0.075;                             // arm half-width
    float m = (1.0 - smoothstep(w * 0.55, w, p.y))
            * (1.0 - smoothstep(r * 0.86, r, p.x));
    for (int i = 0; i < 2; i += 1) {
      float at = mix(0.42, 0.72, float(i));
      vec2 b = p - vec2(r * at, 0.0);
      // Rotate the branch 55 degrees off the arm, running up and outward.
      vec2 rb = vec2(b.x * 0.5736 + b.y * 0.8192, -b.x * 0.8192 + b.y * 0.5736);
      float bl = r * (0.30 - 0.10 * float(i));
      m = max(m, (1.0 - smoothstep(w * 0.45, w * 0.85, abs(rb.y)))
                * (1.0 - smoothstep(bl * 0.8, bl, rb.x))
                * step(0.0, rb.x));
    }
    // A solid hub, so the six arms read as one object rather than as six lines.
    m = max(m, 1.0 - smoothstep(r * 0.11, r * 0.17, d));
    return clamp(m, 0.0, 1.0);
  }
`;
