// Level-data invariant audit. Bundles the real src/levels.ts with esbuild and
// asserts the properties the game relies on, so regressions in the procedural
// generator are caught before they reach kids.
//
//   node scripts/audit-levels.mjs
//
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

// --- Load createWorldLevels() from the TypeScript source ---------------------
const bundle = await build({
  entryPoints: [resolve(root, "src/levels.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "node",
});
const code = bundle.outputFiles[0].text;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const { createWorldLevels } = await import(moduleUrl);
const levels = createWorldLevels();

// --- Physics constants mirrored from main.ts ---------------------------------
const BALL_RADIUS = 13;
const GRAVITY = 980;
const MAX_AIM_PULL = 170;
const SHOT_IMPULSE = 5.9;
const AIR_DRAG = 0.9935;

function maxFlatShot() {
  const terrainY = 384;
  let best = 0;
  for (let ang = 18; ang <= 70; ang += 1) {
    let x = 142;
    let y = terrainY - BALL_RADIUS - 2;
    const a = (ang * Math.PI) / 180;
    const sp = MAX_AIM_PULL * SHOT_IMPULSE;
    let vx = Math.cos(a) * sp;
    let vy = -Math.sin(a) * sp;
    let steps = 0;
    while (steps++ < 8000) {
      const dt = 1 / 180;
      for (let s = 0; s < 3; s += 1) {
        const ad = Math.pow(AIR_DRAG, dt * 60);
        vx *= ad;
        vy *= ad;
        vy += GRAVITY * dt;
        x += vx * dt;
        y += vy * dt;
        if (y + BALL_RADIUS >= terrainY) {
          y = terrainY - BALL_RADIUS;
          let nn = -vy < -34 ? vy * 0.26 : 0;
          let nt = vx;
          if (Math.abs(nt) <= 150 * dt) nt = 0;
          else nt -= Math.sign(nt) * 150 * dt;
          vx = nt;
          vy = nn;
          if (Math.abs(nt) < 6 && Math.abs(nn) < 4) {
            vx = 0;
            vy = 0;
          }
        }
      }
      if (vx === 0 && vy === 0) break;
    }
    best = Math.max(best, x - 142);
  }
  return best;
}

function slopeAt(points, x) {
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (x >= a.x && x <= b.x) return (b.y - a.y) / (b.x - a.x);
  }
  return 0;
}

// --- Assertions --------------------------------------------------------------
const D = maxFlatShot();
const failures = [];
const warnings = [];

// Settle threshold from main.ts: ball rests only where slope angle < ~6.3deg.
const SETTLE_DEG = 6.3;
let steepGreens = 0;
let maxShotsNeeded = 0;
let totalObstacles = 0;
const uniqueByContinent = {};

for (const level of levels) {
  const tag = `${level.continent} H${level.holeInContinent} (#${level.globalIndex})`;
  totalObstacles += level.obstacles.length;
  (uniqueByContinent[level.continent] ??= new Set()).add(level.country);

  // 1. Cup must sit on ground flat enough for the ball to rest.
  const deg = Math.abs((Math.atan(slopeAt(level.terrain, level.holeX)) * 180) / Math.PI);
  if (deg > SETTLE_DEG) {
    steepGreens += 1;
    failures.push(`${tag}: cup slope ${deg.toFixed(1)}deg > ${SETTLE_DEG}deg (ball won't settle)`);
  }

  // 2. Tee and hole must be inside the course.
  if (level.teeX < 0 || level.teeX > level.width) failures.push(`${tag}: teeX ${level.teeX} out of bounds`);
  if (level.holeX < 0 || level.holeX > level.width) failures.push(`${tag}: holeX ${level.holeX} out of bounds`);

  // 3. Reachability — flag holes that need more than ~2.5 max-power shots.
  const length = level.holeX - level.teeX;
  const shots = length / D;
  maxShotsNeeded = Math.max(maxShotsNeeded, shots);
  if (shots > 2.6) failures.push(`${tag}: needs ${shots.toFixed(2)} max shots (length ${Math.round(length)}px)`);
  else if (shots > 2.3) warnings.push(`${tag}: long — ${shots.toFixed(2)} max shots`);

  // 4. Nothing should sit on the green window (cup +/- 120).
  const greenL = level.holeX - 120;
  const greenR = level.holeX + 150;
  for (const ob of level.obstacles) {
    if (ob.x < greenR && ob.x + ob.width > greenL) {
      failures.push(`${tag}: obstacle "${ob.name}" overlaps the green`);
    }
  }

  // 5. Every level needs at least one usable image (svg illustration always ships).
  const svg = resolve(root, `public/place-images/${level.imageKey}.svg`);
  if (!existsSync(svg)) failures.push(`${tag}: missing illustration ${level.imageKey}.svg`);

  // 6. Par sanity.
  if (![3, 4, 5].includes(level.par)) failures.push(`${tag}: unexpected par ${level.par}`);
}

// Hole-in-one balance: at least one ace-able hole (so the badge is earnable),
// but not many (or hole-in-ones become too common — a real past complaint).
const aceable = levels.filter((l) => l.holeX - l.teeX <= D);
if (aceable.length === 0) {
  failures.push(`No hole is reachable in one shot (max shot ${Math.round(D)}px) — hole-in-one badge unobtainable`);
}
if (aceable.length > 3) {
  failures.push(`${aceable.length} holes are ace-able — hole-in-ones will be too common (expect 1-2)`);
}

// Obstacle density — keep courses challenging.
const avgObstacles = totalObstacles / levels.length;
if (avgObstacles < 3) {
  failures.push(`Obstacle density too low: ${avgObstacles.toFixed(2)}/hole (expected >= 3)`);
}

// Country variety — each continent should offer a good spread, not the same few.
for (const [continent, set] of Object.entries(uniqueByContinent)) {
  if (set.size < 10) failures.push(`${continent}: only ${set.size} distinct countries (expected >= 10)`);
}

// --- Report ------------------------------------------------------------------
console.log(`Levels: ${levels.length}`);
console.log(`Max full-power shot (flat): ${Math.round(D)}px`);
console.log(`Hardest hole: ${maxShotsNeeded.toFixed(2)} max-power shots`);
console.log(`Ace-able holes (length <= max shot): ${aceable.length}`);
console.log(`Cups too steep to settle: ${steepGreens}`);
console.log(`Avg obstacles/hole: ${avgObstacles.toFixed(2)}`);
console.log(`Distinct countries: ${new Set(levels.map((l) => l.country)).size}`);
if (warnings.length) {
  console.log(`\nWarnings (${warnings.length}):`);
  for (const w of warnings.slice(0, 10)) console.log(`  - ${w}`);
  if (warnings.length > 10) console.log(`  ...and ${warnings.length - 10} more`);
}
if (failures.length) {
  console.log(`\nFAILURES (${failures.length}):`);
  for (const f of failures.slice(0, 30)) console.log(`  - ${f}`);
  if (failures.length > 30) console.log(`  ...and ${failures.length - 30} more`);
  process.exit(1);
}
console.log("\nAll level invariants passed. ✅");
