# Andy's Golf — Art Direction Ground Truth

**Compiled:** 2026-08-23 · **Status:** evidence-based, verified against the shipping game's own asset files and code
**Reference folder:** `/Users/clintonmcleod/AI/clintsgolf/reference/andys-golf/`

---

## 0. IMPORTANT CORRECTION TO THE BRIEF PREMISE

The task described Andy's Golf as being by **"Noodlecake Studios / Nathan Lawlor."** That is **wrong**, and it matters because it would send you looking at the wrong art.

**Verified facts:**

| Claim | Verdict | Evidence |
|---|---|---|
| Developer is Noodlecake Studios | **FALSE** | No Noodlecake source, store listing, or press mentions Andy's Golf. Noodlecake's golf titles are *Super Stickman Golf* and *Golf Blitz*. https://noodlecake.com/about/ |
| Creator is "Nathan Lawlor" | **UNVERIFIED / no evidence found** | No search result ties this name to the game. |
| Developer is **Tingly Games** | **TRUE** | The shipping game's HTML `<title>` is literally `Tingly Game`; its bootstrap file is `scripts/TG_PublisherSettings.js` with the comment `// Tingly Builder JavaScript file`; the menu atlas contains the **Tingly Games logo sprite** (`s_logo_tinglygames`) — see `art-12-ui-buttons-menu-atlas.png`. Corroborated by kbhgames.com ("Andy's Golf is developed by Tingly"). |
| Tingly Games background | Rotterdam, NL; founded 2012; acquired by CoolGames (formerly BoosterMedia) 23 Feb 2016 | https://www.coolgames.com/2016/02/23/boostermedia-becomes-coolgames-and-joins-forces-with-tingly-games/ · https://www.dutchgamesindustry.nl/company/tingly-games |
| It's a mobile App Store / Play Store / Steam game | **FALSE (no listing found)** | It is an **HTML5 browser game**, distributed through portals. Primary public home: ABCya (https://www.abcya.com/games/andys_golf), plus kbhgames, miniplay, funkypotato, etc. |

**How this brief was built (methodology, so you can audit it):**
The game binary is served from `https://media.abcya.com/games/andys_golf/html/`. I downloaded the game bundle (`big/index.js`, 2.69 MB) and its **17 source PNG texture atlases** and **7 embedded font files** using a `Referer: https://www.abcya.com/` header. Palette values below are read from the **original lossless PNGs**, not from compressed screenshots. Rendering behaviour (aim indicator, grass ribbon, parallax factors, trail) is read from the shipping JavaScript. Composed gameplay shots come from third-party YouTube captures. Anything I could not confirm is marked **UNVERIFIED**.

**One thing I could not do:** the game refuses to run inside the headless browser pane (the loop ticks but nothing is ever drawn to any of the four canvases — reproduced on abcya.com, on kbhgames.com, and on a fully local mirror with `document.hidden` and rAF shimmed). So every "gameplay screenshot" here is either a third-party video capture or the developer's own tutorial art, not a live capture I took.

---

## 1. GROUND TRUTH

### 1.1 Is it 2D or 3D? What camera?

**2D. Flat, single-plane, side-on (cross-section) 2D. There is no 3D anywhere in it.**

- Rendered with **HTML5 Canvas 2D**, into four stacked `<canvas>` elements: `canvasBackground` 640×1040, `canvasGame` 640×560, `canvasGameUI` 640×120, `canvasMain` 640×1040. (Source: the game's `index.html`.)
- Physics is **Box2D compiled to asm.js via Emscripten** — the bundle exports `_emscripten_bind_b2WheelJoint_*`, `b2ContactFeature`, etc. So: real rigid-body 2D physics, not a hand-rolled integrator.
- **Camera:** horizontal-scroll only (`scrollX`). **No zoom, no rotation, no tilt, no orbit.** The camera pans along X in a time-based tween (`this.scrollX = tween(elapsed, from, delta, duration)`) rather than snapping — it is an *eased pan*, easing curve **UNVERIFIED**.
- **Orientation:** AG1 is **portrait**, 640×1040 design units (aspect 0.615). AG2 is **landscape** — its bundle's build-tag string is literally `"big levelselectscreen endscreen_level theme_grass game_golf2 landscape abcya landscape final"`.
- The view is a **vertical slice through the world**: sky on top, a thin grass skin, and a deep exposed soil cross-section filling the bottom ~half of the screen. You can see *underground*. Buried in the soil are decorative decals — `s_decal_dinoskeleton`, `s_decal_treasurechest`, `s_decal_bunnyinvader`.

*See: `gameplay-01-hole5-water-flag-hud.png`, `gameplay-03-hole6-par3-fairway.png`, `art-08-soil-strata-clouds-atlas.png`.*

### 1.2 Exact art style

**Flat vector cartoon illustration with soft gradients — NOT pixel art, NOT low-poly, NOT painterly.**

- Vector-drawn shapes exported to PNG atlases at ~2× (the "big" build). No pixel grid, no dithering, no chunky edges — everything is anti-aliased and smooth.
- **Two distinct sub-styles coexist, deliberately:**
  1. **World / gameplay layer — flat and graphic.** Silhouettes with 2–3 flat tones, no outlines, no gradients on the shapes themselves (trees, bushes, treeline, water pools, flag). Depth comes from *value* and *atmosphere*, not shading.
  2. **UI / character layer — glossy and rendered.** Thick white keylines, baked drop shadows, specular sweeps, bevels (buttons, medals, scorecard, the "Andy" character). This is the classic mid-2010s casual-game "candy" UI.
- The only real gradients in the world layer are the **sky plate** (a long vertical ramp) and the **soil strata** (each band gets a subtle vertical ramp).
- Outline weight: the world layer has **zero outlines**. The UI layer uses a **~4–6 unit white keyline** plus a soft shadow. Text uses a **2 px hard stroke** (menu red text: fill `#FF1E00`, stroke `#3F0000` at 2, miter) or a **6 px round stroke** on display text (gradient fill `Yellow → #FF8040 → Red`, stroke `#402000` at 6, round join).

### 1.3 Lighting and shadows

**There is no real-time lighting and there are no cast shadows. None. Not even under the ball.**

- The full sprite inventory (109 sprites) contains exactly one shadow asset: `s_medal_shadow` — a *baked* shadow behind the end-screen medal. There is no `s_ball_shadow`, no terrain shadow, no ambient occlusion pass.
- The sun in the sky is **decorative** — it is painted into the static background plate (`s_background`, 640×960), not a light source.
- Depth is faked entirely by:
  - **Atmospheric perspective** — distant layers desaturate and shift toward the sky hue (mountains `#539AD6` → forest `#2F598A`), and the background plate fades bottom-to-dark.
  - **Baked drop shadows** on UI sprites: the engine's default text/sprite shadow is `rgba(10, 10, 10, 0.3)`, offset **+3, +3**, blur **1** — a tight, hard, slightly-offset shadow, *not* a soft blur.
  - **Value separation** between layers.
- **Time of day:** AG1 is a single, fixed, midday look. AG2 adds a genuine sunset variant as a *theme* (`GameThemeTropicalSunset`).
- Text shadow variants found in the code (all offset-and-hard, never soft): `rgba(41,0,0,0.48)@5`, `rgba(0,35,75,0.49)@6`, `rgba(57,0,0,0.46)@4`, `rgba(0,57,43,0.47)@4`, `rgba(0,4,57,0.51)@4`, `rgba(57,0,0,0.49)@4`. Note they are all *tinted* dark versions of the text's own hue, never neutral black.

### 1.4 Terrain and materials — how each is actually rendered

This is the most valuable finding in the brief, because the terrain is **procedural**, not tile-based, and the technique is directly reusable.

The course is a **polyline heightfield**: an array of surface points `a.i[]` with a matching array of **precomputed surface normals** `a.Oe[]`. Everything is built off those two arrays.

**Soil (`#FF9B59` base + `s_ground`, 960×800 strata texture):**
1. Build a closed path: walk the surface polyline *offset inward along its own normals*, then down to the bottom of the screen and back.
2. `ctx.clip()` to that path.
3. Draw the soil strata texture `Id` into the clipped region.
4. Draw the buried decal props (fossil, treasure chest, bunny) *inside the same clip*, so they are cut off cleanly at the surface.
5. `ctx.restore()`.

The strata texture itself: **7–9 horizontal, gently wavy bands** of related warm ochres, each with a soft vertical gradient, plus **randomly scattered speckles/pebbles** (2–6 unit dots, slightly lighter and slightly darker than their band) and occasional thin lighter "seam" lines that cut across bands. Bands are irregular — never parallel, never straight.

**Grass (`s_grass`, 168×560 green column texture):**
1. Build a **ribbon** along the surface polyline, offset by `normal × 8` design units — i.e. the grass is an **8-unit-thick skin that follows the terrain contour**, including down vertical cliff faces.
   *Independently measured from `gameplay-01`: the green band is 5.5 px in a 437 px-wide capture of a 640-unit-wide field → 5.5 / 0.683 ≈ **8.0 units**. Exact match.*
2. Fill that ribbon **white** on its own offscreen canvas.
3. `globalCompositeOperation = "source-atop"` and draw the grass texture into it — this **texture-maps the strip along the contour** rather than tiling a sprite.
4. `globalCompositeOperation = "lighter"` and fill the same ribbon with `rgba(66, 255, 0, 0.2)` — a **subtle additive green pass** that makes the grass glow slightly hotter than the source texture.

That additive pass is why the grass reads as *luminous lime* on screen (`#58EF26` measured off a capture) while the source texture is only `#18B005`. **Do not skip step 4 — it is a large part of why the game looks "lit" without any lighting.**

The grass texture is not one flat green: it is a **column of alternating slightly-different green bands** (`#18B005` / `#0C9803` / `#30B70D` highlight / `#008917` shade), which reads on screen as **mown fairway stripes**. Tiny grass tufts (`s_grass_sod`, 4 frames, 10×10) are scattered along the surface and also double as **divot particles kicked up on impact**.

**Water:** three fixed sprites, `s_water_01` (66×38), `_02`, `_03`. Each is a **semicircular pool set into the ground** — dark navy body (`#002460` bottom → `#01398E` → `#013E9C` rim), a **pale wavy line at the waterline** (`#69A8E6`), tiny seaweed sprigs and, in the large version, a sunken shipwreck silhouette. Static, not animated. Falling in triggers "Out of bounds".

**Sand / bunkers:** **AG1 has none.** There is no sand sprite in the atlas. The only hazards are water and out-of-bounds. AG2 introduces sand-coloured terrain via the `Desert` and `Tropical` themes, but whether it plays as a bunker material is **UNVERIFIED**.

**Ice / snow:** none in AG1. AG2's `Snow` theme recolours the whole rock stack to desaturated mauve-plum and adds snow-capped conifers and snow-blob bushes. Slippery physics **UNVERIFIED**.

**Rock:** not a separate material — rock *is* the soil strata; steeper holes are just steeper polylines.

**Vegetation:** `s_tree` (84×84, a flat dark-green conifer), `s_bush` (42×42, a dark-green rounded blob, `#087143`/`#004D1D`), `s_treeline` (400×560, the mid-ground forest silhouette band), `s_clouds`. All flat silhouettes, no shading.

**Ambient life:** `s_bird_idle` / `s_bird_peck` / `s_bird_flight` (6 frames, 42×42) — a bird that idles on the fairway with a randomised phase offset, pecks, and flies off. Small, cheap, and a big part of why the scene feels alive.

### 1.5 UI style

**Fonts — confirmed by downloading and reading the embedded font files' name tables:**

| Slot | Font file | Actual typeface | Where it's used |
|---|---|---|---|
| `f_default` / `ff_opensans_bold` | `f_default.ttf` | **Open Sans Bold** | Default UI text |
| `ff_opensans_extrabold` | `ff_opensans_extrabold.ttf` | **Open Sans Extrabold** | HUD numerals ("5", "21") |
| `ff_opensans_bolditalic` | (bundled) | **Open Sans Bold Italic** | emphasis |
| `f_themeDefault` | `f_themeDefault.ttf` | **Neuton Extrabold** (Brian M Zick, SIL OFL) | The green serif on the scorecard: "Total score:", "Par:", "High score:" |
| `ff_dimbo_regular` | `ff_dimbo_regular.ttf` | **Dimbo Regular** (Jayvee D. Enaguas) | Rounded display text |
| `floaterFontFace` | `floaterFontFace.ttf` | **Insaniburger with Cheese** (Adam Nerland, Insanitype!) | Floating status text — "Out of bounds", "Ball lost" |
| `floaterNumberFontFace` | `floaterNumberFontFace.ttf` | name table stripped — **UNVERIFIED** | Floating numbers |

Canvas fallback is always `"Arial"`.

**HUD layout** (see `gameplay-01-hole5-water-flag-hud.png`, `art-10-hud-scorecard-strip.png`): a single **white rounded-rect strip pinned to the very top**, ~120 design units tall, with a **4–6 unit bright-green rounded border** (`#299308` core, `#187400` shade, `#6EBF28` light) and a soft outer shadow. Three zones, left to right:
- **Left cell** — `HOLE` (small navy caps) / big hole number / a **pale-blue tab** with `PAR 3` in white.
- **Centre** — a scorecard grid, **9 columns × 2 rows = 18 holes**, thin blue rules (`#B2CBFF`), completed holes filled with navy numerals, the **current hole highlighted with a pale-blue cell fill**.
- **Right cell** — `TOTAL` (small caps) / big total / a **trophy icon** (`s_ui_cup_score`) with a count.
- **Far right** — a **glossy green circular pause button**, white pause bars, white ring, specular sweep across the top half.

The HUD **never overlaps the play area** — it is a solid opaque band, not a floating overlay. This is a real style choice and part of why the game reads as tidy.

**Aiming and release — drag-back-and-release, drawn as follows (read directly from the render code):**

```js
// forward aim line: solid white, 4 design units wide, ball -> aim point
za(ctx, ballX + d.x, ballY + d.y, ballX + d.x + Pa.x, ballY + d.y + Pa.y, "white", N(4));
// pull-back line: same width, 10% white, drawn backwards from the ball
za(ctx, ballX, ballY, ballX - Pa.x, ballY - Pa.y, "rgba(255,255,255,0.1)", N(4));
// 10% white filled disc at the ball, and another at the drag anchor
ya(ballX, ballY, r, "rgba(255,255,255,0.1)");
ya(dragX, dragY, r, "rgba(255,255,255,0.1)");
```

On top of that, a **sprite-based arrow** is drawn rotated to the aim angle and alpha-faded by power: `s_aimbody` (8×4, repeated/stretched into a shaft) capped by `s_aimarrow` (18×20 head). Power is normalised against a reference speed of `N(500)` units.

**There is no power meter, no bar, no gauge.** Power is communicated *only* by arrow length + alpha. See `art-03-tut-aim-fan-arrows.png` (the fan of five arrows at different angles) and `art-04-tut-low-power-ghost-arrow.png` (a long, faint, low-alpha arrow = weak shot).

**Buttons:** rounded-rect and circular, **bright candy green** (`#46DE22` face, `#40B42A`/`#008917` shade, `#C0E3A1` light), a **hard white specular sweep across the upper half**, a 3–4 unit white keyline, and a baked drop shadow. Icons are solid white glyphs. Secondary buttons are glossy blue (`#77BDFF`). Locked/disabled states are the same shape in flat grey.

**Level select** (`art-13-level-map-screen-atlas.png`): white rounded tiles with a grey inner gloss, a **3-star ribbon** under each (gold `#FFBA00`-family fill vs grey empty), padlock for locked, chevron arrows for paging — over a soft blue-gradient mountain-and-forest backdrop.

### 1.6 Animation and juice

| Effect | What it actually is |
|---|---|
| **Ball trail** | A **white polyline stroked through the ball's recorded past positions** (`this.Hb[]`), whose intensity scales with speed: `c = clamp(velocity.length() / N(500), 0, 1)`. Fast shot = strong comet trail; a putt = almost none. The tutorial art shows it as a soft white streak with a dotted/dashed leading edge. |
| **Camera** | Horizontal pan only, **time-tweened over a fixed duration**, never snapped. Two backdrop layers scroll at **0.4×** and **0.1×** of `scrollX` over a **completely static sky plate (0×)**. Clouds additionally auto-drift at a constant `0.01 units/ms` independent of the camera. |
| **Divots** | `s_grass_sod` — 4 frames, 10×10 — sod chips kicked off the surface on strike. |
| **Cup celebration** | `s_sfx_star`: an **8-frame, 300×300** star-burst — a huge cream/gold radial flare studded with white five-point stars. Plus `s_overlay_level_win`, `s_pop_medal` (medal pops in) and `s_medal_shine` (a rotating specular sweep across the medal). See `art-11-levelend-celebration-atlas.png`. |
| **Floating text** | "Out of bounds" / "Ball lost" spawn as floaters at the ball's X, clamped to `[N(70), width − N(70)]` so they never run off screen. Rendered in *Insaniburger with Cheese* — bold, italic, white, with a tinted hard shadow. |
| **Ball loss** | The ball **fades out** over a duration rather than vanishing (`alpha = lerp(t, 1, -1, duration)`). |
| **Squash/scale pulse** | A parabolic curve `1 + (−4(t − d/2)² + d²)/f` is used for a scale pulse — applied to a UI/ball element; exact target **UNVERIFIED**. |
| **Screen shake** | **None.** The string "shake" does not appear anywhere in the 2.69 MB bundle. |
| **Screen transitions** | Full-screen overlay sprites (`s_overlay_level_win`, `s_overlay_options`, `s_overlay_assignment`) rather than wipes/fades; exact transition timing **UNVERIFIED**. |

---

## 2. HEX PALETTE

All values sampled from the **original PNG atlases** (lossless), not from screenshots. Percentages are share of opaque pixels in that atlas.

### 2.1 Sky and atmosphere

| Role | Hex | Notes |
|---|---|---|
| Sky, zenith | `#6ABBFF` | 27.9% of `GameTexture0` — the single biggest colour in the game |
| Sky, upper-mid | `#559EDC` | |
| Sky, mid | `#5096D1` | |
| Sky, horizon | `#427AAA` | |
| Sky → underground transition | `#30597C` → `#213E56` | |
| Underground void | `#1D364B` | 27.6% of `GameTexture0`; the bottom ~40% of the sky plate |
| Cloud body | `#83C9F0` | flat, with a lighter `#A9D9FF` top lobe |
| Sun core | `#FFFFFF` → `#FFF6C0`-ish halo | radial spike burst, baked into the plate |

The sky plate is a **single 640×960 vertical ramp** from `#6ABBFF` at the top through `#559EDC` / `#427AAA` and into `#1D364B`, so the deeper you look underground the darker the ambient — a free, zero-cost depth cue.

### 2.2 Distance layers

| Role | Hex |
|---|---|
| Far mountain | `#539AD6` / `#549DDA` |
| Mountain shade | `#4E91CA` |
| Mid mountain silhouette | `#376CA9` |
| Treeline / forest band | `#2F598A` (23.8% of the tutorial sheet — the dominant "distance" tone) |
| Conifer accent | `#4595C1` |

### 2.3 Surface

| Role | Hex |
|---|---|
| Grass, lit | `#18B005` |
| Grass, shade stripe | `#0C9803` |
| Grass, highlight edge | `#30B70D` |
| Grass, deepest | `#008917` |
| Grass additive pass | `rgba(66,255,0,0.2)` (`lighter` blend) |
| Bush, body | `#087143` |
| Bush, core | `#004D1D` |
| Cup / hole | `#3A3D3C` |
| Flag pennant | `#FFBA00` (pole is red/white candy-stripe) |

### 2.4 Soil strata (AG1 + AG2 "Mountains")

Top of stack to bottom. All are warm, all are close in hue — the variety is in **value**, not hue.

| # | Hex | Share |
|---|---|---|
| base fill (under texture) | `#FF9B59` | set in code |
| 1 | `#AB5700` | 14.2% |
| 2 | `#983700` | 13.9% |
| 3 | `#A44C00` | 13.6% |
| 4 | `#9E4402` | 7.1% |
| 5 | `#9D4B06` | 6.2% |
| 6 | `#802C00` | 5.4% |
| 7 | `#9C4A09` | 2.8% |
| 8 | `#B25B00` | 2.0% |
| 9 | `#B14E00` | 1.2% |
| 10 (deepest) | `#692400` / `#7E2B00` | 0.8% / 0.7% |

### 2.5 Water

| Role | Hex |
|---|---|
| Waterline highlight | `#69A8E6` |
| Rim | `#013E9C` |
| Body | `#01398E` |
| Deep | `#002460` |
| Silt / wreck | `#1C3B6B` |

### 2.6 UI

| Role | Hex |
|---|---|
| Panel fill | `#FFFFFF` |
| Panel rule / header tint | `#B2CBFF` |
| Panel edge shade | `#D0D8EA` |
| Frame green (core) | `#299308` |
| Frame green (shade) | `#187400` |
| Frame green (light) | `#6EBF28` |
| Button green (face) | `#46DE22` |
| Button green (mid) | `#40B42A` |
| Button green (deep) | `#008917` |
| Button green (specular) | `#C0E3A1` |
| Secondary blue button | `#77BDFF` |
| Toggle text green | `#018a17` with `#d2ff7b` +2y shadow |
| Alert / accent red | `#C83939`, `#FF1E00` |
| Star / medal gold | `#FFFB94` → `#FFDE00` → `#FF8236` |
| Tingly logo purple | `#3B0057` |
| Neutral UI grey | `#3F4F5E`, `#212a3d`, `#6C7176` |
| Default shadow | `rgba(10,10,10,0.3)` @ +3/+3, blur 1 |

### 2.7 Display-text gradients (verbatim from the code)

```
["Yellow", "#FF8040", "Red"]          stroke #402000 @6, round join
["#FFF600", "#FF8236", "#FF0096"]
["#FFF600", "#00DB48", "blue"]
["#00FCFF", "#893DFB", "#FF00E4"]
```

### 2.8 Screenshot-measured values (for cross-check only)

Sampled from `gameplay-01`: sky `#76C3F7`, mountain `#81C5F6`, forest `#3B678E`, grass `#58EF26`, grass stripe `#46C12B`, soil `#924413`, water `#053772`, pennant `#FF9949`. **These are YouTube-JPEG-shifted and saturation-boosted — use §2.1–2.6 as authoritative.** The grass discrepancy (`#18B005` source vs `#58EF26` on screen) is real, though: that is the additive `lighter` pass doing its work.

---

## 3. GEOMETRY AND PROPORTIONS

Design units on a **640-unit-wide** field.

| Element | Size | As % of screen width |
|---|---|---|
| Design resolution (AG1) | 640 × 1040, portrait | — |
| HUD band | 640 × 120 | top 11.5% of height |
| Play field | 640 × 560 buffer | — |
| Sky plate `s_background` | 640 × 960 | full-bleed, **parallax 0×** |
| Soil texture `s_ground` | 960 × 800 | scrolls at 1× |
| Grass texture `s_grass` | 168 × 560 | mapped along contour |
| **Grass skin thickness** | **8 units** | **1.25%** — verified two ways |
| Treeline `s_treeline` | 400 × 560 | parallax 0.4× |
| Ball sprite `s_ball` | 34 × 34 frame | on-screen core reads ≈6–8 units (~1%) — the rest of the frame is glow padding |
| Hole `s_hole` | 22 × 20 | 3.4% |
| Flag `s_flag` | 32 × 84 | 5% wide, 8% of field height |
| Tree `s_tree` | 84 × 84 | 13% |
| Bush `s_bush` | 42 × 42 | 6.5% |
| Water pool `s_water_01` | 66 × 38 | 10% |
| Bird | 42 × 42, 6 frames | 6.5% |
| Star burst `s_sfx_star` | 300 × 300, 8 frames | **47%** — the celebration is nearly half the screen wide |
| Aim shaft `s_aimbody` | 8 × 4 | line width 4 units |
| Aim head `s_aimarrow` | 18 × 20 | |
| Parallax factors | 0× sky / 0.1× / 0.4× / 1.0× ground | |
| Cloud auto-drift | 0.01 units per ms | |
| Power reference speed | `N(500)` | arrow alpha & trail intensity normalise against this |
| Floater X clamp | `[70, width − 70]` | |

---

## 4. WHAT MAKES IT LOOK EXPENSIVE

Concrete, replicable. Each item gives the canvas-2D truth and a Three.js translation.

**1. The grass is a normal-offset contour ribbon, not a tiled sprite or a texture band.**
The 8-unit green skin follows the terrain polyline exactly — over crests, into dips, and **down vertical cliff faces**. There is never a seam, never a stretched tile, never a stair-step. This single detail is the biggest quality signal in the game.
*Three.js:* build the terrain as an extruded polyline. Generate per-vertex 2D normals, emit a triangle strip offset by `normal × 8` for the grass, and a separate capped fan/strip for the soil. Map V along the strip, U by arc length so the mown stripes stay perpendicular to the surface.

**2. The grass gets an additive pass on top of its own texture.**
Fill white → `source-atop` the texture → `lighter` with `rgba(66,255,0,0.2)`. That is why the grass reads as *emissive lime* against dark blue forest. Without it, the same texture looks muddy.
*Three.js:* render the grass strip with a second additive-blended (`AdditiveBlending`, `depthWrite:false`) coplanar strip at `#42FF00` × 0.2. Cheap, and it does the whole job.

**3. Depth is atmospheric perspective, applied ruthlessly.**
Four bands, each a flat silhouette, each shifted toward the sky hue and each *lower contrast* than the one in front: sky `#6ABBFF` → mountains `#539AD6` → treeline `#2F598A` → terrain full-saturation. **Never** put a saturated colour in a distant layer.
*Three.js:* four ortho-projected quads at fixed Z, each an unlit `MeshBasicMaterial` with the exact silhouette colour. Or a single fog colour = sky colour with `FogExp2` — but the hand-picked flat values look better than fog.

**4. The parallax ratios are extreme and deliberate: 0 / 0.1 / 0.4 / 1.0.**
The sky **does not move at all**. Most amateur versions scroll everything a little; the fixed sky plate is what makes the world feel large.

**5. Clouds drift independently of the camera.**
A constant `0.01 units/ms` regardless of whether you are moving. The scene is never fully still, even between shots. Add the bird (idle → peck → fly, randomised phase) and there is always something moving.

**6. The soil is a designed geological illustration, not noise.**
7–9 irregular wavy bands of *closely related* warm ochres, each with its own subtle vertical ramp, plus scattered lighter/darker pebble specks and occasional thin cross-cutting seam lines. Bands are never parallel and never straight. Then — the payoff — **buried props** (a dinosaur skeleton, a treasure chest, a bunny) clipped by the surface path, so a player who looks down sees a secret.
*Three.js:* a single tiling strata texture on the soil mesh, UV-locked to world space (not to the mesh) so it doesn't swim when the terrain changes; buried props as separate quads with a stencil/clip against the terrain silhouette.

**7. Shadows are hard, tinted, and tiny — or absent.**
`rgba(10,10,10,0.3)` at exactly +3/+3 with blur 1. Not a soft 20 px blur. And every *text* shadow is a dark tint of the text's own hue (`rgba(57,0,0,…)` under red, `rgba(0,35,75,…)` under blue), never neutral grey. In the *world* there are no shadows at all — resist the urge to add a soft ellipse under the ball; the reference doesn't have one.

**8. The aim indicator carries two channels with zero UI chrome.**
Direction = arrow rotation. Power = arrow **length AND alpha** (normalised to a 500-unit reference speed). Plus a 10%-white ghost line drawn *backwards* from the ball showing the drag vector, and 10%-white discs at both the ball and the drag anchor. No meter, no bar, no numbers.

**9. Speed-reactive trail.**
The white polyline through past ball positions scales its intensity by `|v| / 500`. A drive gets a bold comet; a tap-in gets nothing. Constant-width trails are the amateur tell.

**10. The HUD is an opaque top band, never a floating overlay.**
White, rounded, green-framed, with a real scorecard grid (9×2) whose *current cell is highlighted*. It reads as a physical object sitting on top of the world — reinforced by the golf-ball-and-tees decoration tucked into the corner of the scorecard art (`art-10-hud-scorecard-strip.png`).

**11. Two-register art direction.**
Flat, outline-free, low-contrast world; glossy, white-keylined, drop-shadowed UI. They never mix. The world stays quiet so the ball and flag pop; the UI is loud because it's *not* the world.

**12. Big, generous celebration.**
The star burst is **300×300 on a 640-wide screen** — nearly half the screen. Plus a medal that pops in with a rotating specular sweep. Casual games under-scale celebrations; this one doesn't.

**13. Real typographic hierarchy from four bundled faces.**
Open Sans Extrabold for HUD numerals (neutral, legible), Neuton Extrabold (a *serif*) for the scorecard's paper-y feel, Dimbo for rounded display, and Insaniburger with Cheese for the cartoon floaters. Four faces, four jobs. A single font everywhere is the cheap look.

**14. Camera pans are tweened over a duration, never snapped.**
And the camera **only translates in X** — no zoom, no rotation. Restraint reads as confidence.

---

## 5. ANDY'S GOLF 2 — WHAT CHANGED

Verified by downloading AG2's own bundle (`.../games/andys_golf_2/html/big/index.js`, 3.54 MB) and theme atlases.

1. **Orientation flips to landscape.** Build tags: `"… game_golf2 landscape abcya landscape final"`.
2. **Eight biome themes** replace AG1's single look, each with its own terrain/prop atlas set:
   `GameThemeMountains` (identical soil to AG1 — the direct carry-over), `GameThemeDeciduous` (`#8B575F` mauve-brown), `GameThemeIndianSummer` (`#7B6347` olive-drab), `GameThemeSnow` (`#692943`/`#804244` desaturated plum, snow-capped conifers, white snow-blob bushes, pale ghost clouds), `GameThemeDesert` (`#DD8A59` warm tan), `GameThemeTropical` (`#ED9453` apricot sand, palm tree, a **speedboat** on the horizon, pink-and-white beach parasol), `GameThemeTropicalSunset` (sunset variant — genuine time-of-day change), `GameThemeUrban` (`#640E29`/`#7D2722` brick-maroon, **fire hydrant** prop, round deciduous tree, grey smog clouds).
3. **Terrain rendering style softens by theme.** Mountains/Urban keep AG1's hard, high-contrast strata. Tropical/Desert switch to **smooth, low-contrast wavy sand bands** with almost no value separation — a different material language, not just a recolour.
4. **Theme-specific props** replace generic ones (hydrant, palm, parasol, boat, snow-caps).
5. **Level-select gains a second tier** (`s_level2_*`, `LevelMapScreenTexture1`) — reported as **300+ levels** vs AG1's 18-hole rounds.
6. **Title art gets richer**: a diagonal-sliced four-biome collage behind the logo (`ag2-01-title-biome-collage.png`), where AG1's title is a single flat scene.
7. **Core visual language is unchanged**: same flat vector world, same glossy green UI, same Andy character, same side-on cross-section camera, same aim-arrow mechanic, still no shadows and no 3D.

**Is there an Andy's Golf 3?** **No evidence found.** AG2 (also on ABCya: https://www.abcya.com/games/andys_golf_2) appears to be the most recent entry. Sites listing "Andy's Golf 3" are aggregator search pages, not a real title.

---

## 6. SCORING RUBRIC

Ten criteria, 1–10 each (100 total). Written so a harsh critic can score a single screenshot without playing.

**1. Silhouette clarity of the terrain skin**
*10:* A continuous, even-thickness green skin (~1.25% of screen width) hugs every contour including vertical faces, with no seams, stretching, stair-steps, or gaps at slope changes.
*4:* Grass is a flat band or tiled sprite; it breaks, doubles, or stretches at slopes; cliff faces have no grass or a visible seam.

**2. Atmospheric depth staging**
*10:* At least four distinguishable depth bands, each progressively shifted toward the sky hue and lower in contrast; no saturated colour anywhere in the distance.
*4:* Two or three bands, or distant elements as saturated/contrasty as foreground ones. Everything sits on one plane.

**3. Sky as a designed gradient**
*10:* A long, smooth, multi-stop vertical ramp that also darkens below ground level; one clear focal element (sun) baked in, not competing.
*4:* A flat sky colour, or a two-stop gradient, or the underground is the same value as the sky.

**4. Ground material believability**
*10:* 7+ irregular, non-parallel wavy strata in closely-related warm values, with specks and cross-cutting seams; visible buried detail; texture stays world-locked when the camera moves.
*4:* A flat fill, an obviously tiling texture, straight parallel bands, or procedural noise that reads as static.

**5. Colour discipline**
*10:* Every colour traceable to the palette in §2; hue variety comes from *value*, not from new hues; ≤3 saturated accents in the whole frame (flag, ball, UI green).
*4:* Off-palette hues, muddy mid-tones, or more than three competing saturated accents.

**6. Shadow and lighting restraint**
*10:* No cast shadows in the world; UI shadows are tight, hard, offset ~+3/+3 with blur ≤1 and *tinted* to the element's hue; no soft blurs, no fake AO, no bloom.
*4:* Soft blurred drop shadows, a fake ellipse under the ball, an ambient-occlusion gradient, or neutral-grey shadows on coloured elements.

**7. Aim/feedback affordance**
*10:* Direction from a rotated arrow; power from arrow length *and* alpha; a 10%-white reverse ghost line plus ghost discs at ball and anchor; **no meter, bar, gauge, or numeric readout**.
*4:* A power bar / gauge / percentage, a fixed-length indicator, or no visible power channel at all.

**8. HUD as a physical object**
*10:* Opaque white rounded band pinned to one edge, 4–6 unit bright-green frame, soft outer shadow, a real scorecard grid with the current cell highlighted, clean three-zone layout, never overlapping play space.
*4:* Floating semi-transparent text over the playfield, mismatched corner radii, no frame, or a HUD that occludes the terrain.

**9. Motion and life at rest**
*10:* Even with the ball stationary, something moves: clouds drifting at a constant camera-independent rate, an idling/pecking bird, a fluttering pennant. Camera pans are tweened, X-only, never snapped or zoomed.
*4:* A dead-still frame between shots; camera snaps or zooms; parallax layers all move at similar rates.

**10. Celebration generosity and typographic hierarchy**
*10:* Success burst ≥40% of screen width, multi-frame, with a medal pop and rotating shine; text uses ≥3 distinct faces for ≥3 distinct jobs, with hard tinted strokes/shadows on display text.
*4:* A small particle puff or a text-only "Nice!"; one font at one weight everywhere; unstyled system text.

**Reading the total:** 90+ = indistinguishable from the reference. 70–89 = same family, visibly cheaper. 50–69 = recognisably inspired but amateur. <50 = a different, worse game.

---

## 7. MANIFEST

24 images, all in `/Users/clintonmcleod/AI/clintsgolf/reference/andys-golf/`.

### Composed gameplay / UI (third-party video captures, JPEG-sourced)

| File | px | Description |
|---|---|---|
| `gameplay-01-hole5-water-flag-hud.png` | 437×555 | **The single best whole-screen reference.** Hole 5, Par 3. Full HUD (HOLE/PAR tab, 9×2 scorecard with current cell highlighted, TOTAL, trophy, glossy green pause). Sun with spike rays, two cloud clusters, two mountain layers, conifer treeline with dashed rim, mown-stripe grass skin, bush, semicircular water pool, flag with orange pennant + candy-stripe pole, white-rimmed cup, "Out of bounds" floater, full soil strata. |
| `gameplay-02-hole3-plateau-pond.png` | 336×452 | Hole 3. Shows the grass skin **wrapping a vertical cliff face** on a raised plateau, plus a pond and bush. The proof that the grass is a contour ribbon. |
| `gameplay-03-hole6-par3-fairway.png` | 544×703 | Hole 6, Par 3, near-full portrait canvas. Best view of the **full sky-to-underground vertical gradient** and the mown fairway stripes; two water pools flanking a flat fairway. |
| `ui-01-level-end-scorecard.png` | 418×492 | End-of-round card: white paper, green rounded frame, blue header "Level 1", Neuton Extrabold green serif ("Total score: 41 / Par: 54 / High score: 41"), gold medal with blue "IMPROVED!" ribbon, green exit + glossy blue next buttons, Andy giving a thumbs-up. |
| `ui-02-title-screen.png` | 368×490 | AG1 title screen. Logo: "Andy's" red bevel with dark outline; "Golf" multi-colour with a golf ball as the "o". Glossy blue PLAY button, green gear, candy-stripe flagpole with a star pennant, rolling green hills, conifer, mountains. |
| `ag2-01-title-biome-collage.png` | 1090×566 | **Andy's Golf 2** title — landscape, diagonal-sliced four-biome collage (snow/blue, autumn orange, green summer, tropical beach with palm + parasol). Best single image for AG1-vs-AG2 comparison. |

### Developer tutorial art — in-engine composition, lossless

| File | px | Description |
|---|---|---|
| `art-01-tut-flag-and-cup.png` | 350×190 | Flag + cup close-up: orange pennant with red hole number "18", candy-stripe pole, white-rimmed dark cup slot cut into the grass, pale tee-box patch. |
| `art-02-tut-shot-arrow-and-trail.png` | 350×190 | A struck shot: solid white aim arrow from the ball, ball airborne with its white comet trail. |
| `art-03-tut-aim-fan-arrows.png` | 350×190 | **Five white arrows fanned at different angles** from one ball — the clearest statement of the aim mechanic and arrow proportions. |
| `art-04-tut-low-power-ghost-arrow.png` | 350×190 | A long, **low-alpha** arrow = weak shot. Proves power is encoded in alpha as well as length. |
| `art-05-tut-mountain-hole-sunk.png` | 350×190 | Ball sinking into the cup on a snow-capped-mountain hole; sparkle particles at the pin, elevated green with a step. |
| `art-06-tut-water-out-of-bounds.png` | 350×190 | Ball splashing into a water pool with white splash streaks and the "Out of bounds" floater in Insaniburger with Cheese. |

### Source texture atlases — the actual shipping art, lossless PNG

| File | px | Description |
|---|---|---|
| `art-07-sky-gradient-props-atlas.png` | 1024×962 | The **640×960 sky plate** (full zenith→underground ramp with sun and mountains) plus the 168×560 grass column, water pools, trees, bushes, flag, cup, pause buttons, treasure chest, dino bones, gold cups, grass tufts. |
| `art-08-soil-strata-clouds-atlas.png` | 962×939 | The **960×800 soil strata texture** — the definitive reference for band shapes, speck density and the warm ochre value ladder — plus the two flat cloud sprites. |
| `art-09-forest-parallax-scorecard-atlas.png` | 642×682 | The 400×560 **treeline silhouette** (flat `#2F598A` hill + `#376CA9` conifers + dashed light rim) and the blank scorecard grid panel. |
| `art-10-hud-scorecard-strip.png` | 621×286 | The HUD strip artwork: green rounded frame, pale-blue header row, thin blue rules, and the **shaded golf ball + crossed tees** decoration in the corners. |
| `art-11-levelend-celebration-atlas.png` | 1022×1023 | **Juice reference.** Three 300×300 star-burst frames, gold star rings, gold medals with red ribbons, glossy green replay buttons, the end-of-round card, and the full-body Andy character. |
| `art-12-ui-buttons-menu-atlas.png` | 1024×918 | **UI reference.** Every button state — glossy green rounded rects and circles with white specular sweeps and keylines, toggles, chevrons, disabled greys, ten language flags, and the **Tingly Games logo** (the developer proof). |
| `art-13-level-map-screen-atlas.png` | 1022×962 | Level-select: soft blue-gradient sky, snow-capped mountain, atmospheric conifer band, green hill; white rounded level tiles, 3-star ribbons (gold vs grey), padlocks, chevron arrows. |

### Andy's Golf 2 theme terrain atlases

| File | px | Description |
|---|---|---|
| `ag2-02-theme-snow-terrain.png` | 1020×713 | Snow theme: desaturated plum/mauve rock strata, snow-capped conifer, white snow-blob bush, pale ghost clouds. |
| `ag2-03-theme-desert-terrain.png` | 1020×756 | Desert theme: warm tan (`#DD8A59`) low-contrast sand bands. |
| `ag2-04-theme-urban-terrain.png` | 1022×761 | Urban theme: brick-maroon strata, red fire hydrant, round dark-green deciduous tree, grey smog clouds. |
| `ag2-05-theme-tropical-terrain.png` | 1022×772 | Tropical theme: smooth apricot sand with soft wavy bands (no hard strata), palm tree, speedboat, pink-and-white parasol. |
| `ag2-06-theme-indian-summer-terrain.png` | 1020×760 | Indian Summer theme: olive-drab/khaki (`#7B6347`) earth stack. |

---

## 8. SOURCES

- Game page and description — https://www.abcya.com/games/andys_golf
- Sequel — https://www.abcya.com/games/andys_golf_2
- Game bundle, atlases, fonts — `https://media.abcya.com/games/andys_golf/html/` (`index.html`, `big/index.js`, `big/media/*.png`, `big/fonts/*.ttf`); AG2 at `.../games/andys_golf_2/html/`
- Tingly Games attribution — https://kbhgames.com/game/andys-golf ; https://www.dutchgamesindustry.nl/company/tingly-games
- Tingly Games → CoolGames — https://www.coolgames.com/2016/02/23/boostermedia-becomes-coolgames-and-joins-forces-with-tingly-games/
- Noodlecake (to rule out) — https://noodlecake.com/about/ ; https://en.wikipedia.org/wiki/Super_Stickman_Golf
- Gameplay captures — https://www.youtube.com/watch?v=O_ilC24x4_Y · https://www.youtube.com/watch?v=LtsCSs5vKOU · https://www.youtube.com/watch?v=d80A_eIRwXk · https://www.youtube.com/watch?v=GxFg91d8bR8 · https://www.youtube.com/watch?v=EsrqOsgI2KQ · https://www.youtube.com/watch?v=lx0LjAt7aR8
- Portal description ("clear the course with the fewest strokes… beat the par score") — https://www.miniplay.com/game/andys-golf

---

## 9. LICENSING — READ BEFORE USING ANY FILE HERE

The `art-*` and `ag2-0[2-6]-*` files are **Tingly Games' / CoolGames' copyrighted production art**, downloaded for **style study and comparison only**.

- **Do not ship, copy, trace, re-colour, or derive shipping assets from them.**
- Use them to compare *your* renders against, and to read palette/proportion/technique from.
- **Style, layout conventions, palette relationships and rendering techniques are not copyrightable** — those are what this brief is for. The specific drawings are.
- The `gameplay-*` / `ui-*` / `ag2-01-*` files are frames from third-party YouTube captures and carry those creators' and the publisher's rights as well.

---

## 10. OPEN / UNVERIFIED ITEMS

- Camera pan **easing curve** (linear vs ease-in-out) — tween function name is minified past reliable identification.
- **Screen transition** style between holes/screens (overlay sprites exist; timing and any fade/wipe not confirmed).
- `floaterNumberFontFace` typeface — name table stripped.
- What the parabolic scale-pulse curve is applied to (ball squash? medal pop? flag?).
- Whether AG2's Desert/Tropical sand and Snow ice have **distinct physics** (friction/bounce), or are recolours only.
- Live in-engine capture of AG1 — the game would not render in the available headless browser. Every "screenshot" here is a third-party capture or developer tutorial art.
