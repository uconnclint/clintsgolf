# Remaster agent brief — READ FULLY BEFORE WRITING CODE

## Mission

Rebuild the visuals of "Mr. M's Golf" (Clint's Geography Golf) with a Three.js
renderer that beats **Andy's Golf** (Tingly Games / CoolGames) in a blind
side-by-side comparison, while preserving every bit of the existing educational
product.

## The central tension — understand this or you will build the wrong thing

Andy's Golf is **2D**. Flat vector, Canvas 2D, single plane, **no real-time
lighting and no cast shadows anywhere**. It looks expensive through art direction
alone: bold flat colour, a crisp contour grass ribbon, deep strata soil, and
extreme parallax.

We are building in Three.js, in 3D. So "match Andy's Golf" cannot mean "imitate
a flat 2D renderer". It means:

> **Be a strict superset.** Keep everything that makes the reference read well —
> bold readable silhouettes, confident flat-ish colour blocking, the vertical
> earth-slice composition, aggressive parallax — and add what a real renderer
> buys: genuine depth, a sun that actually casts, material response, and
> atmospheric perspective.

The failure mode to avoid at all costs is **muddy realism**: desaturated
brown-grey PBR sludge with noisy textures. That loses to the reference
instantly. When in doubt, choose the bolder, cleaner, more graphic option.
Read `andys-golf/ART_BRIEF.md` §4 "What makes it look expensive" before starting.

## Non-negotiable constraints

1. **The 140 holes are authored data and must not be re-authored.** Level
   geometry lives in `src/levels.ts` as 1D pixel-space heightfields. A build-gating
   fairness audit (`scripts/audit-levels.mjs`) and an ace simulator depend on
   those exact numbers. Render them differently; never change them.
2. **Physics stays in pixel space** and stays numerically identical to the
   original. Rendering converts via `src/three/world/coords.ts`. If you are
   tempted to tune a physics constant to fix something visual, fix the view.
3. **The geography curriculum is the point of the product.** 77 places, 231 fact
   sentences, 231 recorded voiceover clips, 22 badges, a teacher guide. Nothing
   here removes or degrades any of it.
4. **LICENSING — do not ship reference art.** The `art-*.png` atlases in
   `reference/andys-golf/` are Tingly/CoolGames production art, downloaded for
   **style study only**. Never copy, trace, crop, re-colour or derive a shipped
   asset from them. Everything we ship must be procedurally generated or
   originally authored.

## Coordinate contract

`src/three/world/coords.ts` is the single source of truth. Summary:

- Level data is **pixel space**: +x right, **+y DOWN**.
- World space: `world.x = px.x * SCALE`, `world.y = -px.y * SCALE`, play plane at `z = 0`.
- `SCALE = 0.02` — 1 world unit = 50 px. A 1650 px hole is 33 units long.
- The ball is 13 px radius = **0.26 world units**. Size your detail against that.
- `FAIRWAY_HALF_DEPTH = 3.2`, so the slab spans z = -3.2 .. +3.2.
- Use `sampleTerrainPx()` for ground height. It must stay identical to the
  original lerp — the cup plateau logic depends on it.

## Module ownership — STRICT

Every system is a `Layer` (see `src/three/core/layer.ts`), already registered in
`src/three/main.ts`.

- **Own only your assigned files.** Create new files inside your own area freely.
- **Never edit `src/three/main.ts`**, `core/layer.ts`, `core/renderer.ts`,
  `core/loop.ts`, or `world/coords.ts`. Other agents are working in parallel and
  edits to shared files will be lost or will break them.
- If you genuinely need a change to a shared file, say so in your final report
  instead of making it.

## Verifying your work — MANDATORY

You must look at what you built. Read `reference/VERIFY_HARNESS.md` first; it
documents environment traps that will otherwise cost you an hour.

Critical points:
- `resize_window` with **explicit numeric width/height** (never `preset:`), and
  resize **before** navigating. A canvas that boots 0px wide permanently kills
  the WebGL context and everything renders black.
- The preview tab throttles `requestAnimationFrame`. Drive frames explicitly:
  `window.__golf.step(0.016)` before each screenshot.
- Cache-bust module reloads: navigate to `http://localhost:5173/three.html?cb=<n>`
  with a new `n` each time, or your edits will not appear and you will debug a
  stale build.
- Always `read_console_messages { onlyErrors: true }` before judging an image. A
  failed shader compile looks like an art bug.

Useful harness calls (`window.__golf`):
`gotoHole(i)`, `camera('tee'|'green'|'wide')`, `step(sec)`, `stats()`, `hideHud(true)`.

## Test holes — check more than one

Holes differ enormously by continent palette and terrain. Verify at minimum:
- `gotoHole(0)` Africa, flat tutorial hole
- `gotoHole(12)` Africa, hills
- `gotoHole(45)` Asia
- `gotoHole(85)` North America
- `gotoHole(125)` Antarctica — ice palette, low sun, the harshest test

## Definition of done

You are done when, on at least four different holes:
1. Zero console errors and zero shader warnings.
2. Your subsystem is visibly, obviously better than the flat 2D original.
3. It holds up next to `reference/andys-golf/gameplay-*.png` — not "different",
   **better**: cleaner silhouettes, richer light, more depth, same readability.
4. Frame cost is sane: report draw calls and triangles from `stats()`.
5. `npx tsc --noEmit -p tsconfig.json` is clean.

Report honestly. If something is not up to standard, say so plainly — a false
"done" costs far more than an accurate "this part still needs work".
