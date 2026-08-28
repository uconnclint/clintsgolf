# Critic protocol — how a review is run

## Standard capture set

Every review scores the same five holes, so results are comparable across
rounds. These span the palette and terrain extremes:

| Hole | Why it is in the set |
|-----:|----------------------|
| 0    | Africa, flat tutorial hole — nowhere to hide; if this looks bare, it is bare |
| 12   | Africa, hills + pyramids set piece |
| 45   | Asia |
| 85   | North America |
| 125  | Antarctica — ice palette and low sun, the harshest test |

Capture each at `camera('tee')` and `camera('wide')`.

```js
(function(){
  const g = window.__golf;
  const holes = [0, 12, 45, 85, 125];
  const shots = [];
  for (const h of holes) {
    for (const preset of ['tee', 'wide']) {
      g.gotoHole(h); g.camera(preset); g.step(0.016);
      shots.push(g.capture(`r<ROUND>-hole${h}-${preset}`));
    }
  }
  return Promise.all(shots).then(p => 'wrote ' + p.length);
})()
```

Name every capture `r<ROUND>-hole<N>-<preset>.png` so rounds can be diffed.

## Scoring

Score against the 10 criteria in `andys-golf/ART_BRIEF.md` §6, 1-10 each, with a
one-line justification per criterion. A criterion scored 8+ needs evidence, not
an assertion.

## The comparison, and an honest note about "blind"

Reference gameplay frames live at `andys-golf/gameplay-*.png`.

A genuinely blind test is **not achievable here** and nobody should claim
otherwise: the reference is a flat 2D game and ours is a 3D renderer, so any
reviewer can tell them apart instantly. Pretending otherwise would make the
review worthless.

What IS worth doing, and what this protocol asks for:

1. **Score each image independently against the rubric before comparing them.**
   Do not look at both and rationalise a winner — score A fully, then B fully.
2. **Then answer the only question that matters:** if these two games were side
   by side in a store listing, which one would a child rather play, and which
   looks more expensively made? Justify with specifics — silhouette clarity,
   colour confidence, depth cues, readability of the play area.
3. **Name the single biggest weakness in ours.** Every round must produce one.
   "Nothing" is not an acceptable answer while any criterion scores below 9.

## Standard of judgement

Be harsh. The bar is not "better than the old 2D version of this game" — that is
trivially met. The bar is "would a professional art director ship this?".
Vague praise is a failed review. Every criticism must be specific enough to
action: name the object, the material, the colour, or the frame region.

## Capture reproducibility — what is and is not guaranteed

Measured, not assumed.

**Guaranteed:** an identical capture sequence reproduces byte-identical PNGs,
across page reloads and across hole rebuilds. Verified by hashing: the same
sequence produced the same SHA-256 on separate page loads, including after
rebuilding the hole via other holes in between.

**Not guaranteed:** the same hole captured after a *different* history. With the
animation clock pinned via `setTime()`, the camera settled, and matching draw
calls, triangle counts and camera position to 4 decimal places, two captures of
the same hole still differ if a different number of frames elapsed since the
hole was built. Some layer state advances per-frame-since-build rather than from
the absolute clock. It is deterministic — just not history-independent.

**What this means for you:** run the SAME capture sequence, in the SAME order,
every round. Then round-over-round diffs are meaningful and a byte-identical
result genuinely proves a change was visually neutral. Do not compare a capture
from a five-hole run against one from a fourteen-hole run and conclude something
regressed.

Three harness calls exist to support this and should always be used together:

```js
g.gotoHole(h);
g.camera(preset);
for (let i = 0; i < 90; i++) g.step(1 / 120);  // let the scene reach steady state
g.setTime(8.0);                                 // pin the animation clock
g.step(1 / 120);
await g.capture(name);                          // settles the camera, then reads back
```
