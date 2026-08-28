# Round 1 review — findings and fix brief

Two independent critics scored our renders against the 2D reference. They did not
see each other's work and agreed on almost everything.

## The verdict: WE LOST

| Set | Art-direction score | Playability score |
|---|---|---|
| Reference (flat 2D, 2014-era browser game) | 69-70 /100 | 8-9 /10 |
| Ours (3D, Three.js) | 24-50 /100 | 1-4 /10 |

Read that again. A flat-vector 2D browser game beat our physically-lit 3D renderer,
decisively, on both axes. Not one of our six frames scored above 50.

**The diagnosis both critics reached independently:** the problem is not technology
and not effort. It is *decisions*. We spend the entire beauty budget in the regions
that must be quiet — the fairway surface, and the area directly behind and below the
ball — and spend nothing on the elements that must be loud: the ball, the flag, and
the hazard edges. The reference made the opposite trade, which is why a five-year-old
can play it.

Quote worth keeping: *"That's not richness, it's indecision rendered at high resolution."*

## MEASURED facts, not opinions

- **Ball-to-fairway luminance contrast: 1.01 : 1, 1.06 : 1, and 1.99 : 1** on three of
  our holes. The minimum for a non-text graphic is 3:1. Target here is **4.5:1**.
  The reference achieves **7.12 : 1** and **6.82 : 1** by silhouetting the ball
  against its dark navy treeline instead of against grass.
- Our fairway is RGB (74-155, 247-253, 51-95) — near-neon, and in *luminance* nearly
  white. The reference fairway is (25, 150, 20).
- In candidate-05 the scene light drags the ball to **(158, 165, 158)** — the ball is
  not white any more, it is mid-grey.
- Dead flat mid-ground slab as a share of frame height: **18%** (hole 110), 17% (12),
  13% (85), 12% (45). One of them contains literally zero information across the full
  width.
- A washed-out-screen simulation of hole 65 found **six objects on the fairway
  indistinguishable from the ball**.

## One suspicion of mine was REFUTED — do not act on it

I believed the composition was too bottom-heavy with too thin a playable strip.
Measured: our soil is 28-30% of frame height and our play strip 11-13%. The
**reference** soil is 40-50% and its play strip about **2%** — far more bottom-heavy,
far thinner, and it still reads better instantly.

**The ratio is not the problem. Do not widen the fairway.** The problem is what sits
directly *above* the play line: it shares the fairway's hue family and sits close in
value, so the strip has no edge.

## Confirmed by me directly

- **No flag, no pin, no cup renders anywhere**, on any hole, at any camera preset. I
  checked the `green` preset specifically. You cannot play golf without seeing the
  hole. This is the single worst defect.
- **Terrain does not reach the frame edge.** On hole 65 the slab ends in a raw
  rounded cap with background visible beside and below it — the player sees the edge
  of the world.

Two further geometry claims (a mesh gap on hole 12, missing ice material on hole 125)
I could NOT reproduce at the coordinates given. Treat them as unconfirmed; verify
before acting.

## The fix list, ranked by damage

1. **Put a target in the frame.** Pin + pennant at >=5% of frame height, in a gold
   used nowhere else in the palette, against the darkest available band. The
   reference's flag is ~12px wide and still finds your eye instantly — that is what a
   reserved accent colour buys.
2. **Fix ball contrast to >=4.5:1 against every surface it can rest on.** Two moves:
   drop the fairway from neon toward a mid-green, and render the ball **unlit** so no
   biome can tint or shadow it. Add a hard dark contact shadow. Delete the thin white
   aim ring — it reads as UI chrome and is the same value as the grass.
3. **Make the band behind the play line BLUE, not green.** Strictly monotonic ladder
   toward the sky hue with falling saturation, like the reference's
   `#6ABBFF` -> `#539AD6` -> `#2F598A` -> saturated terrain. The moment the backdrop
   is blue, the lime line becomes unmissable and you stop fighting it. **This is the
   highest-leverage single change available and both critics named it independently.**
4. **Clear the play band of ball decoys.** Pale scatter rocks share the ball's size,
   value and roundness. Remove light-valued scatter from the play surface, or clamp
   all scatter below the fairway's luminance, or move it behind the value break.
5. **Replace the dead mid-ground slab** with two or three overlapping flat silhouette
   bands, each lower in contrast than the one in front. No gradients, no texture, no
   lighting — flat shapes at different values, which is all the reference's treeline is.
6. **Turn depth-of-field OFF.** It is destroying distant silhouettes and producing
   real artifacts (horizontal streaking, ghosting, smeared band edges), and in one
   frame the sharpest object in the image sits in the furthest layer, inverting the
   depth cue. Get depth from value and saturation staging instead.
7. **Terrain must generate past the camera frustum** on both sides with no visible cap.
8. **Give the sky one focal element.** ~30% of every frame is a gradient doing nothing.
   Every reference frame has a sun.
9. **Antarctica is unshippable at 24/100** — white ball, white ice, white sky, and
   white scatter decoys. Either take the ice to mid-tone blue with a white top edge,
   or give polar holes a non-white ball. Orange is what real winter golf balls use,
   and is a fact the game could teach.
10. **Vegetation is stamped repeats in straight lines.** >=3 silhouette variants per
    type, +/-25% scale jitter, vertical offset so the canopy line is not flat, and
    clustered rather than evenly spaced. Also: one scale system per depth band — do
    not put house-sized hills with readable individual trees in a band that also
    contains mountains.

## Where the simpler renderer genuinely beats us

Worth internalising, because each is a capability we added that made things worse:
its sun; maximum contrast placed exactly at the play line; hard distant silhouettes
where ours are blurred to smear; a sky ramp that continues darkening below the ground
line so underground reads as *below*; a grass ribbon of genuinely constant thickness
that runs down a vertical cliff without breaking (ours varies ~3x and fragments at
material changes); and restraint that survives being viewed at 200px in a store grid,
where our DOF and bloom turn to mud.
