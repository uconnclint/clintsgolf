# Clint's Geography Golf — Current Game Contract

**Purpose.** This is the behavioural + content contract of the *shipping* 2D game
(Phaser 3 + TypeScript + Vite). It exists so a Three.js 3D rewrite can be checked
against it line by line and nothing educational or functional is silently lost.

**Snapshot.** Repo `/Users/clintonmcleod/AI/clintsgolf`, branch `main`, engine
v0.5.0 (`ENGINE_VERSION.json`). Sources read in full: `src/main.ts` (2598 lines),
`src/levels.ts` (1363 lines), `index.html` (131), `src/style.css` (871), `engine/**`,
`scripts/**`, `public/**`. Counts and statistics in this document were measured by
executing `createWorldLevels()` and `scripts/audit-levels.mjs` against the working
tree, not estimated.

`src/three/` already exists with three **empty** placeholder files
(`core/loop.ts`, `core/renderer.ts`, `core/harness.ts`) — scaffolding for the rewrite,
carrying no behaviour yet.

Every claim below cites `file:line`. Line numbers are from the snapshot above.

---

## 0. One-paragraph orientation

The game is a **side-on, 2D, gravity-driven mini-golf** game. 140 holes = 7
continents × 20 holes. Every hole is a **1D heightfield** (`terrain: {x,y}[]`)
scrolling left→right, with the tee always at `x = 142` and the cup always at
`x = width − 205`. The ball is a point-mass circle of radius 13 integrated by a
hand-written fixed-substep integrator — **there is no Phaser physics engine
involved at all** (no Arcade, no Matter). The player drags *away* from the ball
(slingshot) and releases to launch. Each hole carries a country, an environment
label, a landmark name, and 3 geography facts that appear on a DOM fact card and
can be read aloud from 231 pre-recorded Kokoro `af_heart` WAV clips (with browser
TTS fallback). Progress, badges (22), stars and best scores persist in
localStorage. `scripts/audit-levels.mjs` runs on every `npm run build` and hard-fails
the build if the procedurally generated course data violates any of 8 playability
invariants.

---

## 1. GAME LOOP

### 1.1 Physics constants (`src/main.ts:19-34`)

| Constant | Value | Meaning |
|---|---|---|
| `VIEW_HEIGHT` | `540` | Design-space world height; camera bound floor (`main.ts:19`) |
| `BALL_RADIUS` | `13` | px (`main.ts:20`) |
| `GRAVITY` | `980` | px/s² downward, `+y` is down (`main.ts:21`) |
| `MAX_AIM_PULL` | `170` | px — drag distance is clamped here; full power (`main.ts:22`) |
| `MIN_SHOT_PULL` | `12` | px — shorter drag = no shot, no stroke (`main.ts:23`) |
| `SHOT_IMPULSE` | `5.9` | launch speed = pull_px × 5.9 (px/s) (`main.ts:26`) |
| `AIR_DRAG` | `0.9935` | per 1/60 s multiplier, applied as `pow(AIR_DRAG, dt*60)` (`main.ts:27`) |
| `CUP_RADIUS` | `24` | px capture radius (`main.ts:28`) |
| `CUP_CAPTURE_SPEED` | `520` | px/s — above this the ball skips over the cup (`main.ts:29`) |
| `LANDMARK_SPRITE_HEIGHT` | `180` | base display height of the landmark PNG (`main.ts:30`) |

Derived, measured by the audit script: **max full-power flat shot ≈ 1373 px**
(`scripts/audit-levels.mjs:34-72`, verified output `Max full-power shot (flat): 1373px`).
Hole lengths run 1303–2485 px, so the hardest hole needs **1.71 max-power shots**.

### 1.2 The shot mechanic — exact

Aim begins on `pointerdown` **within 76 px of the ball** and only when the ball is
still (`main.ts:784-807`). A pointerdown farther than 76 px starts a **camera pan**
instead (`main.ts:809-814`) — the same gesture surface serves both.

Drag vector is measured **from the pointer to the ball** — i.e. you pull *back/away*
and the ball flies the opposite way (slingshot, Angry-Birds style)
(`main.ts:910-912`, mirrored in `main.ts:1336-1341`):

```ts
const dx = this.ball.x - worldX;
const dy = this.ball.y - worldY;
const length = Clamp(hypot(dx, dy), 0, MAX_AIM_PULL);   // 0..170
```

Release (`releaseShotAt`, `main.ts:905-933`):

1. If `length < MIN_SHOT_PULL (12)` → **abort, no stroke, no sound** (`main.ts:918-921`).
2. `nx, ny = dx/len, dy/len`; `impulse = length * SHOT_IMPULSE` (max `170*5.9 = 1003 px/s`).
3. `lastLie` is snapshotted **before** launch — this is the penalty-drop position (`main.ts:926`).
4. `ball.vx = nx*impulse; ball.vy = ny*impulse` (`main.ts:927-928`).
5. `strokes += 1` (`main.ts:929`) — **this is the only place a stroke is added on a shot.**
6. `sfx.shot()` (300→170 Hz triangle, 110 ms) (`main.ts:930`, `main.ts:175`).
7. Camera resumes auto-follow (`manualCameraUntil = 0`) (`main.ts:931`).

`aimingPower = length / MAX_AIM_PULL` (0..1) drives the DOM power bar (`main.ts:1341`, `main.ts:2576`).

**Drag is tracked on `window`, not just the canvas** (`main.ts:651-654`, `840-868`) so a
drag that leaves the canvas still resolves; `blur` cancels the drag with no stroke
(`main.ts:870-881`). Pointer id is locked for the duration (`main.ts:801`, `828-830`).

**Aim feedback while dragging** (`updateAimLine`, `main.ts:1323-1361`):
- A real **trajectory preview**: up to 11 dots simulating the actual launch velocity
  through gravity + air drag at `dt = 1/180`, stopping at first ground contact
  (`drawPredictedPath`, `main.ts:1363-1400`). This is a *teaching* feature.
- A gold arrow (`0xf4b63d`) of length `28 + pull*0.96` with an arrowhead sized
  `13 + power*9` (`main.ts:1350-1358`).
- 4 white power tick marks across the arrow (`drawPowerTicks`, `main.ts:1420-1432`).

### 1.3 Integration loop (`update`, `main.ts:687-703`)

```
if (!holeComplete && !isAiming):
    dt = min(delta/1000, 0.033)          // hard 30 fps floor on step size
    3 sub-steps of stepBall(dt/3)
    settleBallIfReady()
    checkHole()
updateCamera(delta); decay resetGuard & bonkCooldown; drawBall(); updateAimLine();
```

**Physics is frozen while aiming.** Time is not simulated during a drag.

### 1.4 `stepBall` (`main.ts:935-1024`)

Order of operations per sub-step:

1. `previousBall = {...ball}` (used for swept cup detection).
2. Air drag on both components: `v *= pow(0.9935, dt*60)` (`main.ts:937-939`).
3. `vy += GRAVITY*dt`; integrate position (`main.ts:940-942`).
4. **Left wall** at `x = 18`: clamp and reflect with 0.35 restitution (`main.ts:944-947`).
5. **Right edge OOB**: `x > width − BALL_RADIUS − 2` → penalty drop (`main.ts:949-953`).
6. Sample `terrainY`, `slope`, current hazard, current playable obstacle (`main.ts:955-960`).
7. **Rough swish SFX** fires only on the *transition into* rough (`main.ts:965-968`).
8. **Water**: hazard kind `water` and `ballBottom >= terrainY − 7` → penalty drop (`main.ts:970-974`).
9. **Past-the-green OOB**: `x > holeX + 150` while grounded (`ballBottom >= terrainY − 4`) → penalty drop (`main.ts:976-982`).
10. **Fell out of world**: `y > visibleWorldHeight() + 180` → penalty drop (`main.ts:984-988`).
11. **Ground contact** (`ballBottom >= terrainY`, `main.ts:990-1020`): snap to surface,
    decompose velocity into slope tangent/normal, then:
    - bounce (restitution on normal) only if `normalSpeed < −34` (`main.ts:1003-1005`)
    - tangential friction with slope acceleration `GRAVITY * tangent.y`
    - **sleep**: if `|tangentSpeed| < 6 && |normalSpeed| < 4 && |slopeAccel| < friction*0.72`
      → zero both velocities and snap to `terrainY − BALL_RADIUS` (`main.ts:1016-1020`).
      *This is the settle rule the audit's 6.3° green-slope invariant is derived from.*
12. `handleObstacleCollisions()` (`main.ts:1023`).

All OOB/water resets are debounced by `resetGuard = 800` ms (`main.ts:950,971,979,985`)
so one bad frame can't cost multiple penalty strokes.

**Per-surface bounce and friction (`main.ts:997`, `main.ts:999`):**

| Lie | restitution | friction (px/s²) |
|---|---|---|
| Sand hazard **or** `mound` obstacle ("bunker lie") | 0.05 | 510 |
| `rough` hazard | 0.10 | 290 |
| `ice` hazard | 0.16 | **25** (near-frictionless — the ice mechanic) |
| Fairway (default) | 0.26 | 150 |

### 1.5 Obstacle collision (`main.ts:1026-1140`)

- `mound` obstacles are **non-colliding** — they are a *lie modifier* only
  (`main.ts:1028-1030` + `currentPlayableObstacle`, `main.ts:1300-1310`).
- `pyramid` uses a dedicated **triangle** collider (`handlePyramidCollision`,
  `main.ts:1091-1140`), including an inside-the-triangle escape push.
- All other kinds are **AABBs**: `left = x`, `right = x+width`,
  `top = groundY − height`, `bottom = groundY + 4`, where `groundY` is the terrain
  height at the obstacle's horizontal midpoint (`obstacleRect`, `main.ts:1312-1321`).
  Circle-vs-AABB resolution with a degenerate-overlap fallback (`main.ts:1037-1066`).
- Restitution by kind (`main.ts:1073`): `wood` 0.32, `ice` 0.46, else 0.38. Pyramid uses a
  fixed `1.34` impulse multiplier (`main.ts:1134-1135`).
- Post-impact damping (`main.ts:1078-1087`): landing on top (`ny < −0.55`) →
  `vx *= slowdown` (wood 0.78, reef 0.70, else 0.90) and `vy` zeroed under 45;
  side hits → `vx *= 0.96` on ice, else `0.72`; `vy *= 0.86`.

**Stuck-kid coaching** (`registerBonk`, `main.ts:1148-1179`): impacts with
`velocityAlongNormal < −60` count, debounced 550 ms. Every bonk fires `tryAgain()`
(a soft dim pulse — never a shake or red flash, per the no-fail philosophy). Every
**3rd** bonk on the *same* obstacle emits a named tip built by
`ctx.feedback.diagnose({observed: "Your ball keeps bumping the {obstacle.name}",
suggestion: "to a higher, gentler shot so it arcs over"})` shown for 4200 ms.

### 1.6 What counts as a stroke

Exactly two things:
1. A released shot with pull ≥ 12 px (`main.ts:929`).
2. A **penalty drop** — water, right-edge OOB, past-green OOB, or fell-out-of-world
   (`resetBall(true)` → `strokes += 1`, `main.ts:762-765`).

Penalty drops replay from **`lastLie`** (the position the last shot was taken from),
not from the tee (`main.ts:756-757`). Restart (`ui:restart` / `R`) resets strokes to 0
and returns to the tee (`loadLevel`, `main.ts:705-734`).

### 1.7 Hole completion (`checkHole`, `main.ts:1181-1198`)

Two independent capture tests, both gated on `speed < CUP_CAPTURE_SPEED (520)`:

```ts
bottomDistance = dist(ball.x, ball.y+R, holeX, terrainY_at_holeX)   // < 24 → in
// OR a swept test so a fast roll can't tunnel past the cup:
crossedCup = the segment previousBall.x → ball.x straddles holeX
             AND both ends within holeX ± CUP_RADIUS
closeToCupSurface = |ballBottom − terrainY| < 22  (either this frame or last)
```

`completeHole` (`main.ts:1200-1239`) then:
- sets `holeComplete = true`, plays the two-tone hole SFX (`main.ts:176-179`),
- snaps the ball to `(holeX, terrainY − R + 9)` and **hides it** (`drawBall` early-returns
  when `holeComplete`, `main.ts:1477-1479`) so it reads as dropping in,
- `celebrateHoleOut()` (`main.ts:1248-1257`): pops the **country flag emoji text object**
  via `celebrate()`; if no flag exists, falls back to `burst(..., "celebrate")` +
  `shake(scene, "small")` at the cup,
- records completion, unlocks the next hole, emits `progress:unlocked`,
- evaluates achievements with `{level, strokes}` context,
- updates best score, computes stars, and emits the hole-complete message card with
  `autoRead: true` (the only auto-narration point in the game).

### 1.8 Par, stars, stroke limits

- **Par** (`levels.ts:1324`): `hole % 5 === 0 → 4`, else `hole % 9 === 0 → 5`, else `3`.
  Distribution across 140 holes (measured): **par 3 ×98, par 4 ×28, par 5 ×14**.
- **Stars** (`starsForScore`, `main.ts:365-373`): `strokes <= par → 3`;
  `strokes <= par+2 → 2`; else `1`. **A star is never zero — you cannot fail a hole.**
- **There is no stroke limit and no fail state.** The hole ends only when the ball
  is sunk. This is a deliberate no-fail design (see `main.ts:1154-1156`).

### 1.9 Camera

Not a gameplay-neutral detail — the hole is longer than the screen, so camera is
part of the loop. `setBounds(0, 0, level.width, visibleWorldHeight())`, zoom locked
to 1 (`refreshCamera`, `main.ts:777-782`). Auto-follow lerps `scrollX` toward
`ball.x − camera.width*0.32` at 0.075 while moving / 0.035 at rest
(`updateCamera`, `main.ts:1434-1448`). Manual pan (drag off-ball, mouse wheel, or
←/→ keys) sets `manualCameraUntil = Infinity` and suspends auto-follow until the next
shot (`main.ts:809-814`, `655-659`, `1450-1457`).

---

## 2. LEVEL GENERATION (`src/levels.ts`)

### 2.1 Shape of the world

140 levels = **7 continents × 20 holes**, built by `createWorldLevels()`
(`levels.ts:1305-1358`). Global index ranges:

| Continent | `ContinentId` | globalIndex |
|---|---|---|
| Africa | `africa` | 0–19 |
| Asia | `asia` | 20–39 |
| Europe | `europe` | 40–59 |
| North America | `north-america` | 60–79 |
| South America | `south-america` | 80–99 |
| Oceania | `oceania` | 100–119 |
| Antarctica | `antarctica` | 120–139 |

`levelIndexFor(continent, hole)` = `continentIndex*20 + clamp(hole,1,20) − 1`
(`levels.ts:1360-1363`).

### 2.2 The hole data model (`CourseLevel`, `levels.ts:51-72`)

```ts
interface CourseLevel {
  id: string;                 // `${continentId}-${hole}`  e.g. "africa-7"
  globalIndex: number;        // 0..139
  continent: ContinentId;
  continentName: string;      // "Africa"
  holeInContinent: number;    // 1..20
  country: string;            // place name — 77 distinct across the game
  fact: string;               // == facts[0]
  facts: string[];            // ALWAYS exactly 3 (measured)
  imageKey: string;           // `${continentId}-${slug(country)}` — asset key for
                              // landmark-sprites/*.png, place-images/*.svg, place-photos/*.jpg
  environment: string;        // "Nile desert" — 66 distinct
  landmark: string;           // "pyramids" — 72 distinct
  par: number;                // 3 | 4 | 5
  width: number;              // 1650 (tutorial) .. 2690
  teeX: number;               // ALWAYS 142
  holeX: number;              // ALWAYS width - 205
  terrain: TerrainPoint[];    // 14..22 points, sorted by x — a 1D heightfield
  hazards: Hazard[];          // { x, width, kind }  — horizontal spans only
  obstacles: CourseObstacle[];// { x, width, height, kind, name } — side-on boxes
  props: LandmarkProp[];      // { x, name, scale } — 3..8 cosmetic background items
  palette: CoursePalette;     // 10 packed-int colours, shared per continent
}
```

`CoursePalette` (`levels.ts:38-49`): `skyTop, skyBottom, ground, groundDark, soil,
distant, mid, water, sand, accent` — one per continent (`levels.ts:94-105` etc.).

**Everything is 2D side-on.** `TerrainPoint` is `{x, y}` only — there is **no `z`,
no width across the fairway, no lateral dimension anywhere in the data model.**

### 2.3 Per-hole construction (`levels.ts:1308-1354`)

```ts
globalIndex = continentIndex*20 + hole - 1
isTutorial  = globalIndex === 0                      // Africa hole 1 only
seed        = (continentIndex+1)*1000 + hole*97      // deterministic, mulberry32
width       = isTutorial ? 1650 : 1900 + hole*26 + continentIndex*45
holeX       = width - 205
terrain     = carveGreen(isTutorial ? tutorialTerrain(width)
                                    : generateTerrain(width, seed, id, hole), holeX)
place       = config.places[(hole-1) % config.places.length]   // countries cycle
repeat      = floor((hole-1) / config.places.length)           // 0 or 1
landmark    = landmarkForPlace(config, place)
facts       = factsForPlace(config, place, repeat)             // rotated on repeat
par         = hole%5===0 ? 4 : hole%9===0 ? 5 : 3
hazards     = isTutorial ? [] : generateHazards(...)
obstacles   = isTutorial ? [] : generateObstacles(...)
props       = generateProps(...)
if (!isTutorial) addSetPieceFeatures(...)              // mutates hazards/obstacles/props
```

**Determinism.** All randomness is `mulberry32(seed)` (`levels.ts:424-431`) with
per-generator offsets: hazards `seed+1618`, props `seed+404`, obstacles `seed+808`.
The 140 holes are byte-identical on every load and on every machine. **A 3D rewrite
must preserve this or every child's memorised hole changes.**

### 2.4 `generateTerrain` (`levels.ts:445-479`)

- Base ground line `y = 392` for Antarctica, `384` elsewhere.
- `amplitude = 14 + difficulty*1.55 + (asia|south-america ? 12 : 0)`, where
  `difficulty === hole` (1..20).
- `spacing = 130 + (difficulty % 3)*12` px between control points.
- Height = `base + sin-wave + short-bumps + noise + profileOffset`, clamped to `[304, 442]`.
- 6 hole "profiles" chosen by `(difficulty + rand*7) % 6` giving end-offsets
  `[2, −28, 28, 0, −6, 22]`; profiles 3/4/5 add a mid-hole hump, dip, or step
  (`levels.ts:462-468`).
- The **first two points are forced flat at `base`** (a clean tee), and the **last two
  points are forced to the profile end-height** (`levels.ts:474-477`).

`tutorialTerrain` (`levels.ts:1293-1303`) is a flat `y = 384` line with a ±6 px sine —
deliberately gentle and hazard/obstacle-free so a new player learns the slingshot first.

### 2.5 `carveGreen` — the putting green (`levels.ts:1276-1289`)

```ts
const GREEN_HALF_WIDTH = 120;
function carveGreen(points, holeX) {
  const cupY = terrainYAt(points, holeX);
  const left = holeX - 120, right = holeX + 120;
  const kept = points.filter(p => p.x <= left - 1 || p.x >= right + 1);
  kept.push({x: left, y: cupY}, {x: holeX, y: cupY}, {x: right, y: cupY});
  kept.sort((a,b) => a.x - b.x);
  return kept;
}
```

It **deletes** every original control point inside `holeX ± 120` and replaces them
with three points at the identical `cupY`, producing a perfectly **flat 240 px
plateau** centred on the cup. Reason (verbatim comment, `levels.ts:1278-1280`):
without it, the cup often lands on a slope steep enough that the ball can never
settle and rolls back down away from the hole.

**This is load-bearing.** The audit script asserts cup slope < 6.3° on all 140 holes
(`audit-levels.mjs:86-101`) and it currently passes with 0 failures *only because of
`carveGreen`*. Any 3D terrain must reproduce an equivalent flat green.

### 2.6 `generateHazards` (`levels.ts:481-508`)

- Count: holes 1–3 → `random() > 0.75 ? 1 : 0` (a deliberately gentle on-ramp);
  holes 4+ → `1 + floor(difficulty/7) + (random() > 0.58 ? 1 : 0)`.
- Placement zone: `clamp(460 + index*420 + rand*130, 410, width − 620)`.
- Width: `112 + rand*80 + difficulty*1.8`.
- Kind: cycled from the continent's `hazards[]` list.
- **Rejected if the ground under its midpoint is below `y = 438`** (`levels.ts:502`) —
  keeps hazards out of deep gullies.

### 2.7 `generateObstacles` — the corridor/slot system (`levels.ts:860-920`)

This is the most safety-critical generator; it is what guarantees every hole is completable.

- Desired count: holes 1–3 → **1**; holes 4+ → `min(5, 2 + floor((difficulty−4)/4))`.
- **Two approach corridors** are defined, deliberately avoiding both the central
  set-piece lane and the green (`levels.ts:885-888`):
  - corridor A: `322 → center − 330 − 120`
  - corridor B: `center + 350 → holeX − 150 − 120`
  (a corridor narrower than 100 px is dropped)
- Each corridor is divided into fixed slots of ~185 px, **one obstacle per slot**, so
  obstacles can never overlap and always leave a passable gap (`levels.ts:890-898`).
- Obstacle width by kind: `wall` `54+rand*16`, `wood` `86+rand*26`, else `58+rand*34`.
- Height: `wall` `52+difficulty*0.7`; `mound` `28+difficulty*0.35`; else
  `34+rand*16+difficulty*0.35`, **clamped to [24, 68]** (`levels.ts:907-913`).
- Name from `obstacleName(config, place, kind, index)` (`levels.ts:758-813`) — 40+
  culturally specific names ("great wall block", "inca stone", "termite mound",
  "polar supply crate"). Kenya/Tanzania rotate within a kind via `SAVANNA_OBSTACLE_NAMES`
  (`levels.ts:752-756`).
- Allowed kinds per place from `obstacleKindsForPlace` (`levels.ts:815-858`).

### 2.8 `addSetPieceFeatures` — the hand-authored landmark holes (`levels.ts:922-1250`)

Runs **after** the procedural pass and **first culls** every procedural obstacle and
hazard overlapping the central lane `center ± 330` (`levels.ts:931-946`), then hand-places
a themed arrangement. There are **44 named set-piece blocks**, e.g.:

| Place | Set piece (`levels.ts`) |
|---|---|
| Egypt | `pyramid` 236×132 "Great Pyramid" + two sand hazards + `pyramids` prop @1.75 (`948-958`) |
| Kenya / Tanzania | rough hazard + acacia-root log + baobab & Rift props (`960-964`) |
| Zambia (Victoria Falls) | 270 px **water** hazard + two 92 px basalt cliffs + falls prop @1.95 (`991-998`) |
| China | `wall` 216×76 "Great Wall crossing" (`1000-1003`) |
| Japan | water + torii rail + Fuji @1.65 + torii gate (`1005-1009`) |
| India | water + sand + sandstone step + Taj Mahal (`1011-1015`) |
| Nepal | **ice** hazard + 72 px cairn + Himalaya @1.75 (`1035-1039`) |
| Netherlands | two water hazards + windmill beam (`1061-1065`) |
| Norway | 250 px water + two fjord stones (`1073-1080`) |
| Mexico | `pyramid` 216×106 "Mayan pyramid" (`1106-1110`) |
| Panama | 300 px water + two canal cargo crates (`1124-1131`) |
| Greenland | ice + water + 78 px ice block (`1133-1137`) |
| Peru | two Inca terrace walls (`1139-1145`) |
| Bolivia | two sand hazards + salt flat mound (`1177-1181`) |
| Australia | 220×62 Uluru mound + sand (`1183-1187`) |
| Fiji/Samoa/Tonga/Solomons | water + sand + 130 px coral `reef` (`1201-1205`) |
| Antarctica glacier/iceberg holes | 190×96 ice wall + ice hazard (`1212-1216`) |
| McMurdo | ice hazard + two research crates (`1230-1237`) |

These are **the geography** of the game — Victoria Falls *is* the water hazard; the
Great Wall *is* the wall you must clear. They are not decoration.

### 2.9 Complete type inventory

**`HazardKind`** — 4 kinds (`levels.ts:10`). A hazard is a horizontal span `{x, width}`
painted on the terrain surface; it has no height.

| Kind | Gameplay effect | Where implemented |
|---|---|---|
| `water` | **Instant penalty drop + 1 stroke** when `ballBottom >= terrainY − 7`; splash SFX | `main.ts:970-974`, `main.ts:180` |
| `sand` | "Bunker lie": restitution 0.05, friction **510**; wider settle window (36 px, speed ≤ 62) | `main.ts:959`, `997`, `999`, `1273-1275` |
| `rough` | restitution 0.10, friction 290; one-shot "swish" SFX on entry; wider settle window | `main.ts:965-968`, `997`, `999` |
| `ice` | restitution 0.16, friction **25** — the ball barely stops | `main.ts:997`, `999` |

Measured hazard totals across 140 holes: **water 89, rough 66, sand 64, ice 24**.

**`ObstacleKind`** — 8 kinds (`levels.ts:11`). All are side-on boxes rooted at the
terrain height of their midpoint.

| Kind | Collider | Restitution | Damping | Draw | Count |
|---|---|---|---|---|---|
| `stone` | AABB | 0.38 | 0.90 / 0.72 | rounded rect + highlight (`main.ts:1724-1727`) | 156 |
| `wood` | AABB | 0.32 | **0.78** / 0.72 | rounded log w/ grain line (`main.ts:1672-1678`) | 110 |
| `mound` | **none** (lie modifier) | — | bunker-lie friction 510 | filled ellipse (`main.ts:1680-1684`) | 68 |
| `crate` | AABB | 0.38 | 0.90 / 0.72 | rounded rect + X braces (`main.ts:1715-1722`) | 57 |
| `wall` | AABB | 0.38 | 0.90 / 0.72 | 3 rows of staggered bricks (`main.ts:1686-1696`) | 42 |
| `ice` | AABB | **0.46** | 0.90 / **0.96** | triangle + white glint (`main.ts:1698-1704`) | 29 |
| `reef` | AABB | 0.38 | **0.70** / 0.72 | 4 overlapping circles (`main.ts:1706-1713`) | 26 |
| `pyramid` | **triangle** | fixed ×1.34 | 0.86 / 0.74 | filled triangle + 5 course lines (`main.ts:1657-1670`) | 3 |

Obstacle colours (`colorForObstacle`, `main.ts:121-130`): pyramid `0xd7a64f`, ice
`0xdaf8ff`, reef `0xffb58a`, wood `0x755131`, crate `0xb26d35`, mound `palette.sand`,
wall `0x8a7058`, default `0x6d7373`.

Measured average: **3.51 obstacles/hole** (the audit floor is 3.0).

**`LandmarkProp`** (`levels.ts:24-28`) — `{x, name, scale}`, purely cosmetic, drawn at
depth −1 behind gameplay. 3–8 per hole.

---

## 3. EDUCATIONAL CONTENT

### 3.1 Places & facts

- **77 distinct countries/places** (measured), spread as:
  Africa 12, Asia 11, Europe 11, North America 11, South America 11, Oceania 11,
  Antarctica 10 (`levels.ts:110-320`).
- Because there are 20 holes but only ~11 places per continent, **places repeat once**;
  `repeat = floor((hole−1)/places.length)` (`levels.ts:1321`).
- **Fact data model.** Base fact lives on `PlaceFact {name, fact}` (`levels.ts:74-77`).
  Two extra facts per place live in `PLACE_EXTRA_FACTS: Record<ContinentId,
  Record<string, [string, string]>>` (`levels.ts:324-416`).
  `factsForPlace` (`levels.ts:1252-1263`) concatenates and slices to 3, then **rotates
  the array by `repeat`** so a repeat visit leads with a *different* fact — the
  explicit pedagogical rule: "Lead with a different fact on each repeat visit so the
  lesson stays fresh."
- Every level therefore has **exactly 3 facts**; **231 unique fact sentences** exist
  across the game (measured) — and exactly 231 recorded voice clips ship.
- `landmarkForPlace` (`levels.ts:553-649`) and `environmentForPlace` (`levels.ts:651-747`)
  are per-place lookup tables — **72 distinct landmarks, 66 distinct environments**.
- `COUNTRY_FLAGS` (`main.ts:187-265`): 78 emoji flag mappings; the 10 Antarctic places
  all share 🇦🇶. The flag is rendered as a `Phaser.GameObjects.Text` on the flagstick
  (`main.ts:1508-1517`) and is the object the hole-out celebration pops.

### 3.2 Asset directories (file counts verified)

| Directory | Count | Contents |
|---|---|---|
| `public/place-images/` | **78** | 77 hand/generated `.svg` (720×405, one per `imageKey`) + `world-tour.png` (the universal fallback) |
| `public/place-photos/` | **41** | 40 real `.jpg` photos (≈700×393) + `ATTRIBUTIONS.md` (Wikimedia sources + CC licences). **37 places have no photo.** |
| `public/landmark-sprites/` | **50** | 512×512 RGBA `.png` in-world landmark art. **27 places have no sprite** and fall back to vector drawing. |
| `public/vo/` | **232** | 231 `.wav` Kokoro `af_heart` clips + `vo-manifest.json` (231 keys) |
| `art-src/landmark-sprites-1024/` | 50 | 1024px sprite masters |
| `art-src/place-photos-original/` | 50 | full-size photo masters |
| `public/` root | 10 | `achievement-badges.png` (768×512), `mr-ms-golf-splash.jpg`, `teacher-guide.html`, `favicon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `manifest.webmanifest`, `_headers`, `.assetsignore` |

**Places missing a landmark sprite (27)** — these render via the procedural vector
fallback only: `africa-dr-congo`, `africa-ethiopia`, `africa-ghana`, `africa-namibia`,
`antarctica-dry-valleys`, `antarctica-lake-vostok`, `antarctica-vinson-massif`,
`asia-kazakhstan`, `asia-saudi-arabia`, `asia-south-korea`, `asia-vietnam`,
`europe-germany`, `europe-iceland`, `europe-sweden`, `europe-switzerland`,
`north-america-dominican-republic`, `north-america-guatemala`, `north-america-honduras`,
`north-america-jamaica`, `oceania-kiribati`, `oceania-micronesia`, `oceania-palau`,
`oceania-vanuatu`, `south-america-guyana`, `south-america-paraguay`,
`south-america-uruguay`, `south-america-venezuela`.

### 3.3 Landmark rendering — the two-tier system

**Tier 1 — sprite.** `preload()` loads only hole 1's sprite (deliberately, to keep
scene boot async so the DOM listener attaches first, `main.ts:615-620`).
`queueLandmarkSprites()` then trickles in the rest, **sorted so the current
continent's sprites load first** (`main.ts:624-638`) — explicitly for slow school
networks. When a sprite arrives mid-hole, `drawWorld()` re-runs and upgrades the hole
in place (`main.ts:604-613`).

**Tier 2 — procedural vector fallback.** `drawLandmark` (`main.ts:1754-2103`) contains
**~50 hand-written `Phaser.Graphics` drawing routines** matched by substring on the
prop name, in priority order: `pyramids`, `Great Wall`, `Eiffel`, `Mount Fuji`,
`Taj Mahal`, `Wat Arun`/`temple`, `steppe yurts`, `volcanic cones`/`Mount Erebus`,
`Grand Canyon`, `Mayan pyramid`, `Machu`, `Colosseum`, `Big Ben`, `windmills`,
`Greek island columns`, `fjord cliffs`, `Spanish plateau`, `Opera`, `iceberg`/`glacier`,
`Victoria Falls`, `Falls`, `Uluru`, `Statue of Liberty`, `Caribbean cove`/`coral coast`,
`Panama canal locks`, `Amazon River`, `Christ the Redeemer`, `pampas grassland`,
`Andes`, `Galapagos arch`, `coffee hills`, `salt flat`, `Moai`, `island archipelago`,
`research domes`, `South Pole marker`, `ice shelf`/`sea ice`, `baobab`, `Table Mountain`,
`Sahara dunes`, `rainforest canopy`, `market tents`, then generic categories
`dune|desert`, `rainforest|forest`, `falls|waterfall`,
`coral|atoll|lagoon|island|isle|reef|bay|coast`, `steppe|plain|grassland`, and finally a
generic snow-capped mountain (`main.ts:2097-2102`).

When a sprite *is* showing, `drawObstacle` **skips the cosmetic draw** of any obstacle
whose centre is within 200 px of the sprite (collision is untouched) so the sprite and
the box don't double-draw (`main.ts:1646-1651`).

### 3.4 The fact card (DOM, not canvas) — `index.html:53-76`

```
<aside class="fact-card" aria-live="polite">
  <img id="place-image">                    ← photo → svg → sprite → world-tour fallback
  <span id="continent-chip">                ← "Africa"
  <strong id="landmark-label">              ← "pyramids"
  <span   id="country-label">               ← "Egypt"
  <small  id="environment-label">           ← "Nile desert"
  <button id="speak-fact-button">🔊         ← read aloud toggle
  <ul id="fact-list"><li id="fact-text">     ← the 3 facts, one <li> each
```

Populated on every `hud:update` (`main.ts:2554-2593`). `renderFactItems`
(`main.ts:2332-2345`) diffs on a joined key so it only rebuilds when the facts change.

**Image fallback chain** (`main.ts:2305-2330` + the `error` handler `main.ts:2508-2528`):
`./place-photos/{key}.jpg` → `./place-images/{key}.svg` → `./landmark-sprites/{key}.png`
(with `.is-landmark-fallback` styling) → `./place-images/world-tour.png`. Stage is
tracked in `dataset.fallbackStage`. **Every place therefore always shows *something*.**

### 3.5 Voiceover system (`main.ts:2381-2494`)

- On load, `fetch("vo/vo-manifest.json")` populates a `Set` of available clip keys
  (`main.ts:2397-2400`). Failure is silent → TTS-only.
- **Key function** (`voKey`, `main.ts:2391-2396`): collapse whitespace, trim, then
  `h = (h*31 + charCode) >>> 0`, emit `"f" + h.toString(36)`. `scripts/build-voiceover.mjs:12-18`
  computes the **identical** hash offline. *These two must never diverge.*
- `speakParts(parts)` (`main.ts:2428-2450`) speaks **sentence by sentence**: a recorded
  `vo/{key}.wav` if the manifest has it, else `SpeechSynthesisUtterance` at `rate 0.92`.
  Clip load/play failure falls through to TTS per-sentence.
- The spoken parts are **`level.facts` only** — not the landmark/country header, because
  a robotic TTS header before recorded sentences was jarring (`main.ts:2561-2564`).
- **Cancel token** `speakGeneration` (`main.ts:2413`, `2429`, `2432`) abandons an in-flight
  sequence instantly — "kids tap the button mid-read constantly".
- Tapping while speaking stops **and persists `readAloud = false`**; tapping to start
  persists `readAloud = true` (`main.ts:2461-2480`). A level change stops speech but
  deliberately does *not* touch the preference (`main.ts:2556-2558`).
- **Auto-read** happens in exactly one place: the hole-complete card, and only when
  `readAloud` is already true (`autoReadHoleComplete`, `main.ts:2486-2490`). Rationale
  in the code: the hole-out is inside the same gesture chain as the shot, so iPad
  Safari's no-gesture speech restriction doesn't bite.

### 3.6 Teacher guide — `public/teacher-guide.html` (28.5 KB, standalone)

Linked from the splash screen (`index.html:118-124`, "🍎 Grown-Ups' Corner"). Sections:
1. **Overview** — 7 feature explainers: Slingshot Aim & Shot; Continent & Level
   Selectors; Country Fact Card; Read-Aloud Button; Geography-True Obstacles & Hazards;
   Achievement Badges; Par, Stars & Best Score.
2. **Standards Alignment** — verbatim **Connecticut Elementary and Secondary Social
   Studies Standards** (Grade 1 "Global Communities" primary; one Grade 4 "United
   States Geography" transfer standard), with a per-standard "how this game addresses it"
   column and an explicit grade-fit caveat.
3. **Three ready-to-run lessons** — "Seven Continents, Seven Stops", "Read the Land",
   "Compare Two Countries".
4. **Conversation starters.**
5. **Capstone rubric — "Design Your Own Hole".**

The teacher guide names specific mechanics ("Geography-True Obstacles & Hazards",
"Par, Stars & Best Score"). **A rewrite that changes those breaks a document teachers
submit for evaluation credit.**

---

## 4. UI / UX SURFACE

### 4.1 Every DOM id the code binds (`index.html` → `main.ts:2135-2164`, `2363`, `2381`)

| id | Element | Bound behaviour |
|---|---|---|
| `game-container` | div | Phaser parent + `installResizeGuards` host (`main.ts:2117`, `676`) |
| `hole-label` | strong | `holeInContinent` (`main.ts:2565`) |
| `par-label` | strong | `par` (`main.ts:2566`) |
| `shots-label` | strong | `strokes` (`main.ts:2567`) |
| `continent-select` | select | 7 options; `change` → `selectContinentFromControls` (`main.ts:2178-2183`, `2288-2303`) |
| `level-select` | select | options 1–20; `change` → `selectLevelFromControls` (`main.ts:2185-2190`, `2271-2286`) |
| `prev-button` | button | → `ui:level` currentIndex−1; disabled at 0 (`main.ts:2499`, `2214`) |
| `restart-button` | button | → `ui:restart` (`main.ts:2498`) |
| `next-button` | button | → `ui:level` +1; disabled at `maxUnlockedIndex` (`main.ts:2500-2504`, `2215`) |
| `mute-button` | button | toggles `ctx.settings.muted`; text 🔇/🔊; `aria-pressed` (`main.ts:2363-2379`) |
| `achievements-button` | button | opens badge panel (`main.ts:2505`) |
| `achievements-count` | strong | `"{earned}/{22}"` — **hardcoded `0/22` in HTML** (`index.html:50`, `main.ts:2223`) |
| `place-image` | img | 4-stage fallback chain (`main.ts:2317-2330`, `2508-2528`) |
| `continent-chip` | span | continent name (`main.ts:2569`) |
| `landmark-label` | strong | landmark (`main.ts:2570`) |
| `country-label` | span | country (`main.ts:2568`) |
| `environment-label` | small | environment (`main.ts:2571`) |
| `speak-fact-button` | button | read-aloud toggle; `.is-speaking` class (`main.ts:2494`, `2408`, `2454`) |
| `fact-list` / `fact-text` | ul / li | the 3 facts (`main.ts:2332-2345`) |
| `power-fill` | i | width = `power*100%` (`main.ts:2576`) |
| `message-card` / `message-title` / `message-body` | div | transient status card; `role="status" aria-live="polite"`; auto-hides after `durationMs ?? 2600` (`main.ts:2580-2592`) |
| `achievement-toast` (+`-icon`,`-title`,`-text`) | div | 3600 ms badge toast (`main.ts:2248-2257`) |
| `achievements-panel` | section | `role="dialog" aria-modal="true"`; Escape closes (`main.ts:2259-2269`, `2536-2538`) |
| `achievements-list` | div | rebuilt by `renderAchievements` (`main.ts:2222-2246`) |
| `achievements-close-button` | button | closes panel, returns focus (`main.ts:2506`, `2267`) |
| `splash-screen` / `start-button` / `splash-title` | div/button | full-bleed splash image; click or Enter/Space starts (`main.ts:2507`, `2529-2534`) |
| *(static)* `.teacher-guide-link` | a | `./teacher-guide.html` target=_blank rel=noopener (`index.html:118-124`) |
| *(static)* `.splash-copyright` | span | "© 2026 Clint McLeod" |

**Game↔DOM communication is entirely via `game.events`** — the scene emits
`hud:update` / `progress:unlocked`; the DOM emits `ui:restart` / `ui:next` /
`ui:previous` / `ui:level` (`main.ts:678-681`, `2105-2112`). *This seam is renderer-agnostic
and is the single best thing to preserve in a rewrite.*

### 4.2 Achievements — all 22 badges (`main.ts:375-530`)

`ACHIEVEMENTS.length === 22`. `badgeIndex` maps into a 6×4 sprite sheet
(`achievement-badges.png`, 768×512 source, displayed at `background-size: 348px 232px`,
58 px cells; `style.css:425-439`, `main.ts:2218-2220`). **Indices 14 and 15 are unused.**

| # | id | Title | Badge | Unlock condition | Line |
|---|---|---|---|---|---|
| 1 | `first-tee` | First Tee | 0 | always true (granted on `startGame`) | `377-382` |
| 2 | `first-hole` | First Finish | 1 | `completedHoleCount() >= 1` | `384-389` |
| 3 | `par-pal` | Par Pal | 2 | `strokes <= level.par` | `390-396` |
| 4 | `hole-in-one` | Ace Explorer | 3 | `strokes === 1` | `397-403` |
| 5 | `three-holes` | Map Rookie | 4 | `>= 3` holes | `404-410` |
| 6 | `five-holes` | Fairway Finder | 5 | `>= 5` holes | `411-417` |
| 7 | `ten-holes` | Globe Trekker | 6 | `>= 10` holes | `418-424` |
| 8 | `twenty-holes` | Africa Adventurer | 7 | `completedLevels.has(19)` | `425-431` |
| 9 | `asia-starter` | Asia Starter | 8 | `completedLevels.has(20)` | `432-438` |
| 10 | `europe-starter` | Europe Starter | 9 | `completedLevels.has(40)` | `439-445` |
| 11 | `north-america-starter` | North America Starter | 10 | `completedLevels.has(60)` | `446-452` |
| 12 | `south-america-starter` | South America Starter | 11 | `completedLevels.has(80)` | `453-459` |
| 13 | `oceania-starter` | Oceania Starter | 12 | `completedLevels.has(100)` | `460-466` |
| 14 | `antarctica-starter` | Antarctica Starter | 13 | `completedLevels.has(120)` | `467-473` |
| 15 | `sand-saver` | Sand Saver | **16** | `environment` contains "desert" **or** any `sand` hazard | `474-480` |
| 16 | `water-watcher` | Water Watcher | 17 | any `water` hazard on the finished hole | `481-487` |
| 17 | `mountain-climber` | Mountain Climber | 18 | `/mountain\|highland\|alpine\|andes\|rocky/i` on `environment` | `488-494` |
| 18 | `landmark-looker` | Landmark Looker | 19 | `level.landmark` truthy (i.e. every hole) | `495-501` |
| 19 | `under-par` | Under Par Star | 20 | `strokes < level.par` | `502-508` |
| 20 | `fifty-holes` | World Walker | 21 | `>= 50` holes | `509-515` |
| 21 | `hundred-holes` | Atlas Master | 22 | `>= 100` holes | `516-522` |
| 22 | `world-champion` | World Champion | 23 | `completedLevels.size >= 140` | `523-529` |

Mechanics: `evaluateAchievements(context)` is called on `startGame` (`main.ts:2355`)
and on every `completeHole` with `{level, strokes}` (`main.ts:1213`). New unlocks fire a
`window` `CustomEvent("achievement-earned")` (`main.ts:539`) which re-renders the panel and
shows the toast (`main.ts:2548-2552`).

> **Fidelity notes for the rewrite** (existing behaviour, preserve or fix deliberately):
> `twenty-holes` is *described* as "Complete all Africa holes" but only checks index 19
> (Africa hole 20). Badge indices 14/15 are dead. `index.html:50` hardcodes `0/22` before
> the first render.

### 4.3 Stars & best score

- Stars: `main.ts:365-373` (3 / 2 / 1, never 0).
- Best (fewest) strokes per hole in a `Map<globalIndex, strokes>` (`main.ts:341-363`),
  updated only on improvement (`main.ts:1215-1220`).
- Both are surfaced only in the hole-complete message string
  (`"★★☆  Great geography golf!"` + `"New best!"` / `"Best: N."`, `main.ts:1221-1235`).
  **There is no persistent star display anywhere in the UI** — a rewrite could add one
  without breaking anything, but must not lose the message text.

### 4.4 Level gating

- `loadLevel` hard-clamps to `min(index, maxUnlockedIndex)` (`main.ts:706`).
- `changeLevel` on a locked index shows a "Locked hole" message instead (`main.ts:736-748`).
- `refreshUnlockControls` (`main.ts:2196-2216`) disables locked `<option>`s and appends 🔒
  to their labels; a continent unlocks when `continentIndex*20 <= maxUnlockedIndex`.

### 4.5 Keyboard & accessibility

| Key | Action | Line |
|---|---|---|
| ← / → | pan camera ∓160 px | `main.ts:658-659` |
| `R` | restart level | `main.ts:660` |
| `N` | next level | `main.ts:661` |
| `P` | previous level | `main.ts:662` |
| Enter / Space | start (splash only) | `main.ts:2529-2534` |
| Escape | close achievements panel | `main.ts:2536-2538` |
| mouse wheel | pan camera | `main.ts:655-657` |

Accessibility surface: `aria-live="polite"` on the fact card (`index.html:53`) and both
the message card and toast (`index.html:83`, `88`); `role="status"`; `role="dialog"` +
`aria-modal` on the achievements panel and splash; `aria-label` on every icon button and
both selects; `aria-pressed` on mute; `aria-expanded` on the achievements button
(`main.ts:2262`); per-badge `aria-label` "{title}: {description|Locked}" (`main.ts:2229`);
focus management on panel open/close (`main.ts:2265-2268`) and `startButton.focus()`
(`main.ts:2540`); `.visually-hidden` splash title; `viewport-fit=cover` +
`apple-mobile-web-app-capable` for iPad standalone (`index.html:5,10-11`).
Read-aloud is the primary accessibility feature for pre-readers (§3.5).

### 4.6 Message card catalogue (every transient message the game can show)

| Trigger | Title | Body |
|---|---|---|
| Level load | `"{Continent}: Hole {n}"` | `"{country} - {environment}"` (`main.ts:730-733`) |
| Locked jump | `"Locked hole"` | `"Finish the earlier holes to unlock {Continent} Hole {n}."` (`main.ts:740-743`) |
| Restart | `"Restarted"` | `"Back to the tee."` (`main.ts:768-771`) |
| Penalty | `"Penalty drop"` | `"Water or out-of-bounds adds one shot."` (`main.ts:768-771`) |
| 3rd bonk | `"Tip!"` | `ctx.feedback.diagnose(...)`, 4200 ms (`main.ts:1173-1179`) |
| Hole out | `"{★★☆}  {Great geography golf\|Hole complete}!"` | `"You finished {country} in {n} shot(s) (par {p}).{ New best!\|Best: n.}{ You unlocked …}{ Did you know? …}"`, 6500 ms, `autoRead` (`main.ts:1225-1238`) |

The **bonus fact** on hole-out is selected as
`facts[1 + (strokes % max(1, facts.length−1))] ?? facts[1]` (`main.ts:1231`) — more shots
surfaces a different fact. Small, deliberate, easy to lose.

### 4.7 Audio (`main.ts:136-183`)

Zero audio files for SFX — everything is a lazily-created `AudioContext` oscillator so
nothing downloads (`main.ts:147-172`), gated on `ctx.settings.get("muted")`.

| Cue | Sound |
|---|---|
| `shot` | 300→170 Hz triangle, 110 ms, 0.12 |
| `hole` | 660 Hz sine 130 ms, then 880 Hz sine 220 ms at +140 ms |
| `splash` | 260→60 Hz sine, 320 ms |
| `rough` | 420→110 Hz sawtooth, 140 ms, 0.055 |

---

## 5. PERSISTENCE

Two independent stores. **They are deliberately not unified** (`main.ts:140-145`).

### 5.1 Legacy game keys (raw `localStorage`, hand-rolled)

Read/written via `storageGet`/`storageSet`, which swallow every throw because managed
school devices can block storage entirely (`main.ts:267-283`).

| Key | Shape | Written by |
|---|---|---|
| `clints-geography-golf:max-unlocked` | `"137"` — a number as a string | `unlockThrough` (`main.ts:550-559`) |
| `clints-geography-golf:completed-levels` | `[0,1,2,...]` — JSON array of global indices | `saveCompletedLevels` (`main.ts:313-315`) |
| `clints-geography-golf:achievements` | `["first-tee","par-pal",...]` — JSON array of ids | `saveEarnedAchievements` (`main.ts:333-335`) |
| `clints-geography-golf:best-scores` | `{"0":2,"1":3,...}` — JSON object, globalIndex→strokes | `saveBestScores` (`main.ts:359-361`) |

Load-time hardening: `completed-levels` falls back to deriving
`[0..maxUnlocked)` from the older unlock-only key (`main.ts:297-311`); corrupt best-scores
JSON silently resets to empty (`main.ts:341-357`).

### 5.2 Engine settings (`engine/core/settings.js`)

Key: **`clintsgolf.settings.v1`**, a single JSON blob. Defaults are engine built-ins that
a game **cannot** override (`settings.js:11-16`, `85`):

```json
{ "muted": true, "quietCelebrations": false, "reducedMotion": null, "readAloud": true }
```

Game usage: `muted` (mute button + every `playTone` call, `main.ts:148`, `2366-2379`) and
`readAloud` (§3.5). Storage is probed at construction and silently falls back to an
in-memory Map if blocked (`settings.js:79-81`, `26-32`).

### 5.3 What is *not* used

`ctx.save` is constructed but the game never calls it — no `legacySaveKeys` are passed,
so the engine save layer never sees or adopts the four legacy keys (`main.ts:140-145`).
`ctx.progress` is `null` (opt-in, not enabled). `ctx.audio` and `ctx.speech` are unused —
the game hand-rolls both.

---

## 6. ENGINE DEPENDENCIES

`src/main.ts` imports **exactly three** engine modules (`main.ts:14-16`):

| Import | Module | Provides | Renderer coupling |
|---|---|---|---|
| `createGameContext` | `engine/core/context.js` | assembles `{save, settings, audio, speech, feedback, progress, random, events, destroy}` from one shared `settings`/`save` instance | ✅ **agnostic — keep as-is** |
| `installResizeGuards` | `engine/phaser/scale.js` | recomputes canvas bounds on `orientationchange`/`visibilitychange`/`ResizeObserver`/every `pointerdown` so pointer→world mapping stays correct after an iPad rotation or split-view change | ❌ **Phaser-coupled — takes a `Phaser.Game`; needs a Three.js equivalent** |
| `celebrate, tryAgain, burst, shake` | `engine/phaser/juice.js` | squash/stretch pop, pooled particle burst, camera shake, and the calm "not quite" dim-pulse — all gated on `settings.quietCelebrations` / `reducedMotion` | ❌ **Phaser-coupled — operates on `Phaser.GameObjects` and `Phaser.Scene` cameras; needs a Three.js port** |

Actually-used surface of the context (only two of eight services):
- `ctx.settings.get/set/onChange` — `main.ts:148, 2366, 2372, 2374, 2470, 2479, 2487`
- `ctx.feedback.diagnose` — `main.ts:1174` (implementation `engine/core/feedback.js:83-92`)
- `ctx.settings` is also threaded into every juice call as `{settings: ctx.settings}`.

**Renderer-agnostic engine modules available and safe to keep** (`engine/core/`):
`audio.js` (`createAudio`), `codes.js`, `context.js`, `difficulty.js`, `events.js`,
`feedback.js` (`createFeedback`, `diagnose`, `createPipMeter`, `createStreak`),
`harness.js`, `mastery.js`, `naming.js`, `progress.js`, `random.js`
(`mulberry32`, `seedFromString`, `pick`, `shuffle`, `randInt`), `save.js`, `settings.js`,
`speech.js`, `typing.js`.

**Must be replaced for a 3D renderer** (`engine/phaser/`): `scale.js`, `juice.js`,
`classroom.js`, `muteButton.js`, `scenes.js`, `textures.js`, `ui.js`,
`inputs/{hiddenInput,keyboardDisplay,touchControls}.js`, `vendor/phaser.min.js`.
`engine/dom/` (`assets.js`, `fx.js`, `gestures.js`, `overlay.css`, `scale.js`, `ui.js`)
and `engine/net/**` are unused by this game today but are renderer-agnostic.

`src/engine.d.ts` declares `declare module "../engine/*"` — a deliberate wildcard so
`tsc` types every engine import as `any` (`allowJs` is off). Keep this file or all
engine imports break the build.

**Phaser API surface actually used** (the real porting cost):
`Phaser.Scene` lifecycle (`preload`/`create`/`update`), `this.add.graphics()` (5 layers),
`this.add.image`, `this.add.text`, `this.load.image` + `filecomplete`/`loaderror`,
`this.textures.exists`, `this.cameras.main` (`scrollX`, `setZoom`, `setBounds`, `width`),
`this.input` pointer + keyboard + wheel events, `this.scale` (`height`, `resize` event),
`this.game.events` (the DOM bridge), and the math/geom helpers
`Phaser.Math.Clamp/Linear/Distance/Vector2`, `Phaser.Geom.Line/Triangle`,
`Phaser.Curves.Path`, `Phaser.Scale.RESIZE`.

Game config (`main.ts:2115-2130`): `Phaser.AUTO`, parent `game-container`, background
`#75baff`, `Scale.RESIZE` at design size 960×540, `antialias: true`, `pixelArt: false`.

---

## 7. BUILD / DEPLOY

### 7.1 npm scripts (`package.json:8-14`)

| Script | Command | Notes |
|---|---|---|
| `dev` | `vite --host 0.0.0.0` | LAN-accessible for iPad testing |
| `audit` | `node scripts/audit-levels.mjs` | level invariants |
| `ace-sim` | `node scripts/ace-sim.mjs` | hole-in-one balance sweep |
| `gen-images` | `node scripts/generate-place-images.mjs` | fills missing place SVGs |
| **`build`** | **`tsc && node scripts/audit-levels.mjs && vite build`** | **the audit is a build gate** |
| `preview` | `vite preview --host 0.0.0.0` | |

Not wired into any script but present: `scripts/build-voiceover.mjs` (VO corpus + manifest)
and `scripts/download-place-photos.mjs` (Wikimedia photo fetch + attribution generation).

Deps: `phaser ^3.90.0` only. Dev: `typescript ^5.8.3`, `vite ^6.3.5`. `esbuild` is used by
the three `.mjs` scripts via Vite's transitive install.

`vite.config.ts`: `base: "./"` (relative — required for the Cloudflare deploy), build
target bumped to `["es2022","chrome89","edge89","firefox89","safari15"]` because the
engine needs modern output. `tsconfig.json`: `strict: true`, `noEmit: true`,
`allowJs: false`, `include: ["src"]`.

### 7.2 `scripts/audit-levels.mjs` — every invariant it enforces

The script esbuild-bundles the **real `src/levels.ts`**, imports `createWorldLevels()`,
and mirrors the physics constants from `main.ts` (`audit-levels.mjs:27-32`). It computes
`D` = the max full-power flat-ground carry by brute-forcing launch angles 18°–70° through
a faithful copy of the integrator (`audit-levels.mjs:34-72`).

**Per-level assertions:**

1. **Cup settle slope.** `|atan(slope at holeX)| <= 6.3°`, derived from the sleep rule in
   `stepBall`. Failure message: *"ball won't settle"*. (`:96-101`)
2. **Tee in bounds.** `0 <= teeX <= width`. (`:104`)
3. **Cup in bounds.** `0 <= holeX <= width`. (`:105`)
4. **Reachability.** `(holeX − teeX) / D <= 2.6` max-power shots → hard failure;
   `> 2.3` → warning. (`:107-113`)
5. **Green is clear.** No obstacle may overlap `[holeX − 120, holeX + 150]`. (`:115-122`)
6. **Illustration exists.** `public/place-images/{imageKey}.svg` must exist on disk. (`:124-126`)
7. **Par sanity.** `par ∈ {3,4,5}`. (`:128-129`)

**Global assertions:**

8. **Ace balance.** At least 1 hole with `length <= D` (else the hole-in-one badge is
   unobtainable) and **at most 3** (else aces get too common — "a real past complaint").
   (`:132-141`)
9. **Obstacle density.** Average obstacles/hole `>= 3`. (`:143-147`)
10. **Country variety.** Every continent must have `>= 10` distinct countries. (`:149-152`)

Exits `1` on any failure, printing up to 30. **Current verified output:**

```
Levels: 140
Max full-power shot (flat): 1373px
Hardest hole: 1.71 max-power shots
Ace-able holes (length <= max shot): 1
Cups too steep to settle: 0
Avg obstacles/hole: 3.51
Distinct countries: 77
All level invariants passed. ✅
```

> **Critical for the rewrite:** invariants 1, 4, 5 and 8 are all expressed in terms of
> *2D side-on geometry and the exact 2D integrator*. `D` (1373 px) is recomputed from
> `SHOT_IMPULSE`/`GRAVITY`/`AIR_DRAG` on every build. Change any physics constant and the
> audit re-derives — but change the *dimensionality* and the script is meaningless.

### 7.3 `scripts/ace-sim.mjs`

A full brute-force playability sweep: for each of the 140 levels it tries power fractions
0.50→1.00 in 0.025 steps × launch angles 8°→80° in 2° steps (**~1500 simulated shots per
hole**) through a line-for-line re-implementation of the game integrator, including
hazards, water death, OOB, per-surface friction, and both cup-capture tests
(`ace-sim.mjs:18-70`). Prints `Ace-able: N/140`. Takes `SHOT_IMPULSE` and
`CUP_CAPTURE_SPEED` as argv overrides so tuning can be evaluated without editing source
(`ace-sim.mjs:10-11`). **This is the tuning harness for the whole feel of the game.**

### 7.4 `scripts/generate-place-images.mjs`

Bundles `levels.ts`, and for any `imageKey` without a bespoke SVG, emits a themed
720×405 illustration built from the continent palette + a biome category derived from
`level.environment` by regex (`ice, desert, forest, coast, city, mountains, river,
plains` — `generate-place-images.mjs:26-36`). Deterministic (FNV hash of the key seeds a
mulberry32). **The original 50 hand-made illustrations are never overwritten**
(header comment, `:1-5`).

### 7.5 `scripts/build-voiceover.mjs`

Scrapes `src/levels.ts` with a regex for every double-quoted string that starts with a
capital, ends in `.!?`, and is ≥20 chars (`:29-36`) — this captures both `fact:` fields
and the `PLACE_EXTRA_FACTS` arrays. Emits `scripts/vo-batch.json` (only entries whose
`.wav` doesn't already exist, for the Kokoro `af_heart` voice) and
`public/vo/vo-manifest.json` (all keys, sorted). Current corpus: **231 facts / 231 clips**.

### 7.6 Build output & deploy

`vite build` writes `dist/`: hashed `dist/assets/index-*.js` + `index-*.css`, `index.html`,
and everything from `public/` copied verbatim (`landmark-sprites/`, `place-images/`,
`place-photos/`, `vo/`, icons, `teacher-guide.html`, `_headers`, `.assetsignore`).
`wrangler.toml` serves `[assets] directory = "./dist"`. `dist/` is gitignored
(`.gitignore`), so **the CI/Pages build must actually run `npm run build` or it serves raw
source** — the `.assetsignore` header comment (`public/.assetsignore:1-19`) explains it must
live in `public/` precisely because Vite wipes `dist/` on every run.

`public/_headers` caches `/assets/*` immutably for a year and forces revalidation on
HTML/PNG/SVG/JPG/manifest.

---

## 8. RISK LIST — what breaks or is lost in a 2D→3D rewrite

Ranked by severity. **S1 = the product stops being the same product.**

### S1 — The entire level corpus has no 3D equivalent

**140 holes are a 1D heightfield.** `terrain: {x, y}[]` (14–22 points), `teeX`, `holeX`,
hazards as `{x, width}` spans, obstacles as `{x, width, height}` side-on boxes
(`levels.ts:13-36`). There is **no lateral dimension anywhere**. A 3D golf hole needs a
fairway with width, a green with a 2D surface, hazards as areas, and obstacles as
volumes. Every one of the ~1200 lines of `levels.ts` generator logic
(`generateTerrain`, `generateHazards`, `generateObstacles`, the 44 `addSetPieceFeatures`
blocks) produces data that a 3D renderer cannot consume without invention.

**Mitigation:** decide *now* whether 3D means (a) a 2.5D extrusion of the existing
heightfield along a fixed-width fairway — preserving all data, all 140 holes, and the
audit script with minor changes — or (b) genuine 3D holes, which means **regenerating all
140 holes and re-authoring all 44 set pieces from scratch**. Option (b) is a content
rewrite, not a renderer rewrite. Say so explicitly in the plan.

### S1 — The 44 hand-authored geography set pieces

`addSetPieceFeatures` (`levels.ts:922-1250`) is where the *education* lives: the Victoria
Falls water hazard, the Great Wall you must clear, the Great Pyramid triangle collider,
the Panama Canal's 300 px water, Uluru as a 220×62 mound, Nepal's ice hazard. Each is
hand-tuned to exact pixel offsets from `center = width * 0.5`. **These do not survive a
coordinate-system change.** They are 328 lines of irreplaceable authored content and the
single highest-value artifact in the repo after the fact corpus.

### S1 — `carveGreen` and the settle rule are a coupled pair

`carveGreen` (`levels.ts:1281-1289`) exists **solely** because the sleep condition in
`stepBall` (`main.ts:1016-1020`) refuses to rest the ball on a slope steeper than ~6.3°.
A 3D physics engine (cannon-es, Rapier, or hand-rolled) has entirely different resting
behaviour. If the rewrite drops `carveGreen` or changes the sleep threshold without
re-deriving the other, **balls will roll away from cups on holes that work today** —
the exact bug the comment at `levels.ts:1278-1280` records as already having been fixed once.
The audit's 6.3° constant (`audit-levels.mjs:88`) is hardcoded and will silently become a
lie.

### S1 — `scripts/audit-levels.mjs` becomes meaningless, and it is a build gate

`npm run build` = `tsc && audit && vite build` (`package.json:12`). The audit's core
computation `D = maxFlatShot()` re-implements the 2D integrator, and 4 of its 10
invariants (cup slope, reachability in ≤2.6 shots, green-clearance window, ace count 1–3)
are 2D-geometry statements. In 3D they either fail spuriously or pass vacuously.
**If the audit is deleted rather than ported, the project loses its only automated
guarantee that all 140 holes are completable by a 6-year-old.** Port it or replace it
before shipping, not after.

### S2 — ~50 procedural vector landmark drawings are pure 2D `Graphics` calls

`drawLandmark` (`main.ts:1754-2103`) is ~350 lines of `fillTriangle`/`fillEllipse`/
`strokeLineShape` that draw Eiffel, Fuji, Colosseum, Machu Picchu, Uluru, Moai,
Victoria Falls and 40+ others. **27 of the 77 places have no PNG sprite at all and depend
entirely on this fallback** (list in §3.2). In 3D these become either flat billboards
(acceptable, cheap) or 27 missing landmarks (a visible content regression across four
continents). The generic-category fallbacks at the tail (`dune|desert`, `rainforest`,
`falls`, `coral|island|coast`, `steppe|grassland`, generic mountain) are what keep every
hole from looking empty.

### S2 — The landmark sprite pipeline is 2D-specific

50 × 512×512 RGBA PNGs are drawn as origin-`(0.5, 1)` ground-anchored billboards scaled to
`180 × prop.scale` px (`main.ts:1754-1766`), plus the deliberate "obstacle within 200 px of
the sprite is not drawn but still collides" rule (`main.ts:1646-1651`). In 3D, ground-anchored
billboards need explicit camera-facing handling, and the sprite/collider decoupling trick
has to be re-thought. Also at risk: the **continent-prioritised progressive sprite loading**
(`main.ts:624-638`), written explicitly for slow school networks. A 3D rewrite that loads
GLB models eagerly will regress first-paint on a school Chromebook.

### S2 — The camera contract

The hole is 1650–2690 px wide against a 960 px viewport, so **the camera is a mechanic**:
drag-off-ball to pan, wheel/arrow keys to pan, auto-follow at 0.32 screen-width lead,
`manualCameraUntil` suspending follow until the next shot (`main.ts:1434-1469`, `809-814`).
A 3D camera must answer: can the player still survey the whole hole before shooting?
The trajectory-preview dots (`main.ts:1363-1400`) only teach if the player can see where
they land.

### S2 — Aim input is 2D screen-space and has no obvious 3D analogue

The drag vector is a 2D screen delta mapped straight to a 2D velocity
(`main.ts:910-928`). In 3D a shot needs direction *and* elevation *and* power — three
degrees of freedom from one drag. Any solution (two-stage aim, fixed-elevation, a power
meter) **changes the core verb the teacher guide documents as "Slingshot Aim & Shot"**
(`teacher-guide.html`, §1 Overview) and invalidates `ace-sim.mjs`'s 2-parameter sweep.
Also at risk: the 76 px aim/pan hit-test radius (`main.ts:798`) and the `MIN_SHOT_PULL`
dead zone (`main.ts:918`) — both tuned for small fingers on an iPad.

### S3 — Per-surface physics tuning is a table of magic numbers with no derivation

Restitution/friction pairs for sand (0.05/510), rough (0.10/290), ice (0.16/**25**) and
fairway (0.26/150) (`main.ts:997`, `999`), plus 8 obstacle restitutions and 6 damping
factors (`main.ts:1073-1087`). Ice's near-zero friction is a *named educational mechanic*
in the teacher guide ("Geography-True Obstacles & Hazards"). Hand these to a 3D physics
engine and they mean nothing. **Every surface must be re-tuned and re-verified via a
ported `ace-sim`, or Antarctica stops feeling like ice.**

### S3 — Engine juice + resize guards must be ported, not dropped

`engine/phaser/juice.js` (`celebrate`, `tryAgain`, `burst`, `shake`) and
`engine/phaser/scale.js` (`installResizeGuards`) are Phaser-typed. `tryAgain` on every
bonk is explicitly the no-fail philosophy in code (`main.ts:1154-1157`); `installResizeGuards`
fixes a real iPad rotation/split-view bug where taps map to the wrong `y`
(`main.ts:669-676`). Dropping either is a silent regression on the exact devices this game
targets. Both are gated on `settings.reducedMotion`/`quietCelebrations` — accessibility
behaviour that must survive.

### S3 — Hole-out detection is a swept 2D segment test

`crossedCup` tests whether the segment `previousBall.x → ball.x` straddles `holeX`
(`main.ts:1186-1195`) — a 1D tunneling guard. In 3D this becomes a swept sphere-vs-cylinder
test. Get it wrong and fast putts either tunnel through the cup (frustrating) or capture
from too far (aces everywhere — the "real past complaint" the audit guards against).
`CUP_CAPTURE_SPEED = 520` is the balance knob.

### S3 — Progressive-enhancement chains that quietly hold the product together

Three separate "it always shows/says *something*" chains that are easy to lose in a rewrite:
1. **Image**: photo → SVG → sprite → world-tour (`main.ts:2508-2528`) — 37 places have no
   photo and 27 have no sprite, so this chain fires constantly.
2. **Voice**: recorded WAV per sentence → browser TTS per sentence → silence
   (`main.ts:2428-2450`).
3. **Storage**: real localStorage → in-memory (`main.ts:267-283`, `settings.js:26-32`) —
   required for managed school devices.

### S4 — Things a rewrite will forget because they're one-liners

- The **bonus fact** on hole-out selected by stroke count (`main.ts:1231`).
- The **fact rotation on repeat visits** (`levels.ts:1252-1263`) — the anti-repetition
  pedagogy.
- The **rough-entry swish** firing only on transition, not per frame (`main.ts:965-968`).
- The **buried dirt decorations** (gems/fossils/roots) below the terrain line, seeded from
  the level id so they don't jitter across redraws (`main.ts:1595-1638`).
- `resetGuard = 800 ms` debounce preventing double penalty strokes (`main.ts:950` et al.).
- The **auto-read-inside-a-gesture-chain** trick that makes iPad Safari speak the
  hole-complete card (`main.ts:2482-2490`).
- `voKey`'s `h*31` hash existing identically in two files (`main.ts:2391-2396` and
  `build-voiceover.mjs:12-18`) — diverge and all 231 clips go silent.
- Deterministic `mulberry32` seeding — change it and every hole a child memorised changes.
- `src/engine.d.ts`'s wildcard `declare module "../engine/*"` — delete it and `tsc` fails.
- `vite.config.ts` `base: "./"` — required for the Cloudflare relative-path deploy.

---

## Appendix A — Quick reference numbers

| Thing | Value |
|---|---|
| Holes | 140 (7 × 20) |
| Distinct countries/places | 77 |
| Distinct landmarks | 72 |
| Distinct environments | 66 |
| Facts per hole | exactly 3 |
| Unique fact sentences | 231 |
| Voice clips | 231 WAV (`af_heart`) |
| Badges | 22 (badge sheet has 24 slots; 14 & 15 unused) |
| Hazard kinds | 4 (water 89, rough 66, sand 64, ice 24 instances) |
| Obstacle kinds | 8 (stone 156, wood 110, mound 68, crate 57, wall 42, ice 29, reef 26, pyramid 3) |
| Avg obstacles/hole | 3.51 |
| Par distribution | 3 ×98, 4 ×28, 5 ×14 |
| Hole widths | 1650 – 2690 px |
| Terrain control points | 14 – 22 |
| Props per hole | 3 – 8 |
| Max full-power shot | 1373 px |
| Ace-able holes | 1 |
| localStorage keys | 4 legacy + `clintsgolf.settings.v1` |
| Public asset files | 78 place-images, 41 place-photos, 50 landmark-sprites, 232 vo |

## Appendix B — Files that define the contract

```
src/main.ts          2598 lines  scene, physics, rendering, DOM bridge, achievements, VO
src/levels.ts        1363 lines  all 140 holes + the entire fact/landmark/environment corpus
src/style.css         871 lines  HUD, fact card, badges, splash, 3 responsive breakpoints
index.html            131 lines  every DOM id the game binds
src/engine.d.ts        14 lines  wildcard ambient types for engine/ (required by tsc)
scripts/audit-levels.mjs          the build gate — 10 playability invariants
scripts/ace-sim.mjs               brute-force tuning harness (~1500 shots × 140 holes)
scripts/generate-place-images.mjs place-illustration generator
scripts/build-voiceover.mjs       VO corpus extractor + manifest
scripts/download-place-photos.mjs Wikimedia photo fetch + ATTRIBUTIONS.md
public/teacher-guide.html         CT Social Studies standards, 3 lessons, capstone rubric
engine/core/{context,settings,feedback}.js   the only engine code the game calls
engine/phaser/{scale,juice}.js               the Phaser-coupled code needing a port
```
