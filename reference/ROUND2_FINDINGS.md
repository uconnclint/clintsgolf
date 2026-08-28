# Round 2 review — findings and round 3 brief

Two independent critics, same protocol as round 1, same three reference frames.

## Result: we overtook the reference on PLAYABILITY, not yet on art direction

| | Round 1 | Round 2 |
|---|---|---|
| Our art-direction score | 24-50 /100 | **32-59 /100** |
| Reference art-direction | 69-70 | 66-79 |
| Our playability | 1-4 /10 | **3.5-8.5 /10** |
| Reference playability | 8-9 | 2.5-8.0 |

Playability ranking now puts OUR frame at #1 (8.5) and three of ours in the top
six. One reference frame scored 2.5 — a 3-pixel ball and no target in frame.

The art critic's summary: **"higher production values, worse art direction — the
in-development set spends more and communicates less."** It rated our soil
strata, atmospheric layering and pin above anything the reference achieves.

## THE CENTRAL INSIGHT — read this before touching anything

The crudest reference frame has a ground-vs-background luminance contrast of
**1.40:1** — numerically WORSE than our polar holes. It reads instantly anyway,
because its green sits **134 degrees of hue** from its sky.

Our polar holes measured: play surface 210 deg, water hazard 211 deg, background
sea 210 deg, underground 209 deg. **One degree of hue across all four**, at
1.10-1.90:1 luminance.

> "The crude frame and the beautiful frame are equally weak on luminance. The
> crude one is saved by hue. The beautiful one threw hue away in exchange for
> realism, and had nothing left."

Physical plausibility took our hue separation and gave back nothing. That is the
failure mode. **Legibility in this genre is carried by HUE and hard edges, with
luminance as a second channel — not the other way round.**

Accessibility corollary: both games are hue-dependent, which survives classroom
glare but NOT colour-vision deficiency. About **one boy in twelve** in a K-4
classroom is red-green deficient. Ground planes need a luminance signal too, on
every hole, not just the polar ones.

## Claims audited — what held and what did not

| Claim | Verdict |
|---|---|
| Fairway darkened | **TRUE** — play-line L 0.204-0.825 -> 0.085-0.182 |
| Ball structural floor 4.41:1 vs ANY background | **TRUE for white** — reproduced exactly at 4.41/4.42/4.43. **FALSE for polar** (3.94:1). **FALSE under glare** (3.14 white / 2.89 polar — polar is below the 3:1 accessibility floor) |
| Polar ball is "orange" | **It is cream (hue 37, sat 0.30)** — and that is CORRECT. A saturated orange sits at L~0.32 and drops the floor to 2.68:1. The floor is maximised by keeping the core light. Do not "fix" this. |
| Pin and cup added | **TRUE, and the best change made.** Cup ring 120px at 4.38-6.88:1 (3.00-4.11:1 under glare) |
| DOF and bloom removed | **TRUE** — verified: post-dof.ts and post-bloom.ts are deleted. Residual softness on distant peaks is IN-MATERIAL haze in backdrop-ranges.ts, not a post pass. The art critic misattributed the mechanism. |
| Scatter decoys removed | **TRUE for temperate/polar (0-2 decoys). FALSE for desert** — 6 on one hole and **12** on another, vs round 1's 6. This got WORSE. |

## Regressions our own round-2 fixes caused

1. **Darkening the fairway made cream bunkers the brightest surface in the play
   strip.** Bunker sand now measures 1.33-1.36:1 against the ball. Previously
   neon grass and cream sand at least shared a brightness register.
2. **The blue backdrop band broke the polar theme.** A blue band only creates an
   edge if the play line is not also blue. It rescued six frames and wrecked two.
3. **Recolouring the skin ribbon for polar produced a warm putty-grey tube** that
   did not exist before and reads as neither snow, ice nor rock.
4. **Desert scatter doubled.** 6 -> 12 ball-sized decoys at 2.1-2.9:1 from the ball.
5. **An uneven finish reads worse than a uniform one.** The pin is now good enough
   that the unfinished things around it are more conspicuous, not less.

## Round 3 fix list, ranked

1. **Give polar holes a non-blue ground plane.** The whole ballgame. Take the
   underground cross-section to warm dark rock (hue ~30, L~0.04) exactly as the
   temperate holes do with orange dirt, and lift the walkable ice to a near-white
   or pale-cyan top face (L >= 0.45). Target: **>=3:1 luminance AND >=60 degrees
   hue** between surface and BOTH background and underground. This is the only
   fix that survives the glare simulation.
2. **Put the real pin and cup in the tee view.** Four frames have a superb 120px
   cup; four have a 78px edge marker with no pole and no cup, floating above the
   ground, clipped at the frame boundary. On one it sits ON A CRATE (teaching the
   wrong target); on another it measures 1.08:1 against an iceberg — invisible.
3. **Fix desert scatter** — 12 ball-sized pale discs on one play line. The clamp
   works on five biomes and is not reaching the desert palette.
4. **Add a light outer halo outside the ball's dark ring.** Currently
   light-core -> dark-ring -> background, so the outer boundary is dark-on-anything.
   A 3-4px near-white ring outside the black one makes the outer edge a guaranteed
   light/dark pair on any background, restores the polar ball to the 4.41 class,
   and holds under glare where it currently measures 2.89:1.
5. **Give hazards a luminance signal, not only hue.** Water vs fairway measures
   1.16-1.68:1 — the bowl silhouette and foam rim are doing all the work. Lean on
   them: thicken the foam, deepen pool interiors to L <= 0.10, keep the cut-away
   bowl on sand and ice too. Add a small non-colour glyph (droplet / snowflake) at
   each hazard mouth — K-4 players who cannot read yet still parse icons.
6. **Thicken the ball contour.** 5px at 2560 = ~2.7 physical px on a 1366-wide
   Chromebook, carrying the entire structural-floor claim. Take it to 8-10px at
   capture scale.
7. **Raise the hole-mouth contrast on ice greens** — 2.29:1, dropping to 1.84:1
   under glare, versus 3.08-3.53:1 on grass.
8. **Fix floating geometry** — stacked sand slabs with no ground beneath them.

## Process note for the next capture round

Round 2 captures were taken with `hideHud(true)`, so critics correctly marked
every frame down for having no HUD. **The HUD exists and works.** Capture WITH it
next round; that scoring loss was a harness artifact, not a product gap.

---

# RESOLUTION: the water contradiction in this document

The hazards workstream correctly flagged that this brief contradicts itself:

- The fix list says "deepen pool interiors to L <= 0.10" (item 5).
- The hazards brief said "water is exempt from the 4.5:1 rule — the ball cannot
  rest on it — do not darken the water for a number."

Both statements were mine and they cannot both be followed. The resolution is
that they were serving two DIFFERENT goals which I failed to separate:

**The 4.5:1 rule is about finding the BALL.** It measures ball-against-surface.
Water is genuinely exempt, because the ball never comes to rest on water — it is
a penalty, replayed from `lastLie`. Darkening water to improve a ball-contrast
number would be optimising a metric that does not apply.

**Item 5 is about reading the HAZARD.** It measures surface-against-surface: can
a child tell that this region will cost them a stroke? Water currently sits at
1.16-1.68:1 luminance against the fairway and is carried almost entirely by hue
and by the cut-away bowl silhouette. That works for typical vision and fails for
a red-green-deficient child scanning by lightness — about one boy in twelve.

**So the standing rule is:**
- Do NOT darken water to satisfy a ball-contrast target. That target does not
  apply to water.
- DO give water a luminance signal against the surrounding fairway, because
  hazard legibility is a separate requirement and water currently has none.
- The non-colour glyph at the hazard mouth (droplet / snowflake) serves the same
  goal through a third channel and is worth doing regardless.

# Round 3 results so far

**Ball (done).** Three-band assembly: core, 4.2 CSS px dark contour, 1.9 CSS px
white halo. Floors 4.48-4.50 normal, 3.22-3.24 under glare, on every hole, with
white and cream measuring identically. Polar rose from 2.89 (below the
accessibility floor) to 3.24.

Two findings worth carrying forward:
- **Band WIDTH buys zero contrast.** Ring 2.8 -> 5.0 CSS px with nothing else
  changed left the floor identical to two decimal places. Contrast is a function
  of band values; width only buys survivability through resampling. My
  instruction to "thicken the contour" was based on a misreading and the agent
  correctly reframed it.
- **The additive motion trail was painting over the ball's trailing rim** —
  mid-flight, half the silhouette had no contour and no halo at all, at the
  fastest and hardest-to-track moment of every shot. Every static measurement
  was passing while the thing failed in motion. Fixed.

**Hazards (done).** Root cause was that the layer authored its own values instead
of using `deriveSurfacePalette()`. Now clamped twice: albedo (preserves the art
relationship) and radiance (the hard guarantee). The radiance clamp proved
necessary, not redundant — an albedo ceiling does not bound a pixel, because a
facet turned sunward collects 1.16x a flat one and per-continent key intensity
varies 6%.

- sand 1.44:1 -> **5.13:1** worst fragment
- ice 1.38:1 -> **7.77:1**
- rough 3.14:1 -> **7.06:1**
- worst anywhere **4.57:1**
- hole 125 decoys 9 -> **2**

Also rebuilt ice as a DARK polish rather than a bright one: the old sheet chased
gloss physically with a Fresnel sky reflection, and a mirror pointed at a white
polar sky is precisely why it measured 0.712. Gloss is contrast, not level —
wet asphalt at night is one of the darkest things in any frame.

**Open item nobody has taken:** the ball is now the only outlined object in an
otherwise outline-free world, and as of round 3 it is outlined twice. That is a
real art-direction question — do the pin, cup and hazard rims also earn keylines,
or does the ball's treatment need to become less exceptional? It is not fixable
from inside the ball and should be decided deliberately, not by default.

---

# CORRECTION: my own ice measurement was mislabelled

I measured hole 125's "ice hazard" at L 0.240 against a shelf at L 0.288 and
reported 1.17:1. The number was right; **the label was wrong**, and the error is
worth recording because it is easy to repeat.

`setLayerVisible('water', false)` hides the **entire hazard layer** — pond, pond
bank, rough, and every cut-face section — not just the ice. Split per-kind:

| hole 125 / tee, eroded r=3 | pixels | L (mean) |
|---|---:|---:|
| whole-layer diff (what I measured) | 63,527 | 0.230 |
| — of which the water **pond** | 24,788 | 0.267 |
| — of which the pond **bank** | 10,346 | 0.082 |
| — of which the **ice sheet** | **2,585** | **0.043** |

The ice sheet is 4% of that mask. At the tee preset its span is almost entirely
off-camera — a 114x87 px sliver at the extreme right of a 2560-wide frame. The
blue mass I sampled was the pond.

**Consequences of the mislabel, all of which I got wrong:**
- Ice vs shelf was never 1.17:1. It measured **3.95-5.97:1 in luminance** and had
  already cleared the >=3:1 arm of the target.
- I called an earlier report of "ice at L 0.042" **stale**. It was not stale, it
  was correct — and its companion "10.92:1" was the ratio against the BALL, not
  against the shelf. I compared two different quantities and declared a conflict.
- What was genuinely broken on the ice was the other two channels: **17.9 degrees
  of hue** against the shelf, and **2.62:1 under glare** — below the 3:1
  accessibility floor. Not the luminance.

**The lesson:** a layer toggle is not a surface probe. Always split the mask by
hazard KIND before attributing a number to a surface, and always state which
quantity a ratio is against. Two honest measurements of differently-defined
things will look like a contradiction and send someone chasing a defect that
does not exist.

`reference/ice-probe.js` now does per-kind eroded masks reporting BOTH luminance
and hue, with sheet and section separated. Use `__ice.measure(hole, preset)` so
the next round's numbers are comparable to this one's.

# The surface that IS at 1.17:1

The polar **pond** — hole 125 water at L 0.267 / hue 208.4 against a shelf at
0.393-0.514 / hue 192, i.e. **1.4-1.6:1 with ~16 degrees of hue**. It is now
clearly distinct from the ice (46 degrees apart, having been 1.2 degrees apart),
but on its own it still has no value break against the shelf. Per the resolution
above: water is exempt from the BALL-contrast rule and must still carry a HAZARD
legibility signal. It currently has neither a value break nor a glyph.

---

# Two more corrections to things I asserted

**1. "The pond and the ice are 46 degrees apart in hue" — wrong.** Measured, the
gap is **29.2 degrees** before the pond change and 28.0 after.
`hazard-materials.ts`'s own table says 31, which agrees with the measurement. The
46 was my transcription slip and I passed it into a brief as fact. The separation
is real and adequate; the number was not.

**2. "Hole 133's boulder field is props-obstacles.ts" — wrong.** Rendering the
identical frame with `buildObstacle` disabled leaves the field completely intact.
The obstacles' entire screen footprint on that hole is three narrow bands. The
field is **`props-scatter.ts`'s polar `drift` species (`snowDrift`, 2.6 x 0.34 x
1.1, emitted at `coverCount * 0.5` from `BEDFORM_MIN_Z = 1.5`) plus `shard-far`.**
I sent an agent to the wrong file; it checked, disproved the premise, and fixed
what genuinely WAS broken in its own files instead.

**3. The decoy counter scores the BALL as a decoy** on every tee frame (a 91x81
blob). Every "before" count in these documents is therefore one too high — the
true baselines on the polar holes were 19 and 9, not 20 and 10. It also counts
long terrain bands when foreground objects chop them into sub-95px segments; the
two largest remaining blobs on hole 125 at the tee are shelf-lip pixels, not props.

# Still open after round 3

1. **Hole 133's play line is buried under scatter drifts** — `props-scatter.ts`.
   The only remaining defect that materially hurts a playable hole.
2. **`screenRound()` under-corrects on grazing surfaces.** A debug circle drawn
   through it on the pond measured **2.42:1 aspect with 13 degrees of shear** — it
   compares `fwidth(P.x)` to `fwidth(P.z)`, which is exact only when the surface's
   screen axes align with the screen's, and carries no shear term. `water-glyph.ts`
   replaced it with a full 2x2 Jacobian inverse and re-measures 1.00:1. **The ice
   sheet's snowflake still uses the old one and has never been measured.**
3. **Polar pond glare is 2.76:1 on the sheet mean**, under the 3:1 floor; the
   interior clears at 3.13:1. The mean is rim-weighted and the rim is the thing
   the review asked to thicken, so this trades against item 5.
4. **Temperate obstacles have never been checked against the white ball.** Hole
   45's fjord stones (2.4-2.7 ball-diameters) and hole 65's crates (2.0-2.2) sit
   in the same on-screen size band that was found defective on polar.
