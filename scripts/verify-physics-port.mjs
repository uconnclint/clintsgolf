/**
 * verify-physics-port.mjs — proves src/three/play/physics.ts is numerically
 * identical to the shipping 2D integrator in src/main.ts.
 *
 * WHY THIS EXISTS
 * The 2D game ran three substeps per *variable* rendered frame; the Three.js
 * remaster runs a *fixed* 120 Hz loop. Those are different clocks. The port
 * therefore re-accumulates loop time into exact 1/60 s "original frames" of
 * three 1/180 s substeps. This script checks that decision by playing the same
 * shots through both implementations and diffing the resulting trajectories.
 *
 * REFERENCE below is a hand copy of src/main.ts:687-703 (update), 935-1024
 * (stepBall), 1026-1140 (obstacles + pyramid), 1266-1281 (settleBallIfReady)
 * and 1181-1198 (checkHole). It intentionally does NOT import the port.
 *
 *   node scripts/verify-physics-port.mjs            # 5 sample holes, verbose
 *   node scripts/verify-physics-port.mjs --all      # all 140 holes
 */
import { build } from "esbuild";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule(entry) {
  const bundled = await build({
    entryPoints: [resolve(root, entry)],
    bundle: true,
    format: "esm",
    write: false,
    platform: "node",
  });
  const url = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`;
  return import(url);
}

const { createWorldLevels } = await loadModule("src/levels.ts");
const port = await loadModule("src/three/play/physics.ts");
const levels = createWorldLevels();

/* ======================================================================== *
 * REFERENCE — src/main.ts, copied by hand. Do not refactor.
 * ======================================================================== */
const VIEW_HEIGHT = 540;
const BALL_RADIUS = 13;
const GRAVITY = 980;
const MAX_AIM_PULL = 170;
const MIN_SHOT_PULL = 12;
const SHOT_IMPULSE = 5.9;
const AIR_DRAG = 0.9935;
const CUP_RADIUS = 24;
const CUP_CAPTURE_SPEED = 520;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function sampleTerrain(points, x) {
  if (x <= points[0].x) return points[0].y;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i], b = points[i + 1];
    if (x >= a.x && x <= b.x) { const t = (x - a.x) / (b.x - a.x); return a.y + (b.y - a.y) * t; }
  }
  return points[points.length - 1].y;
}
function sampleSlope(points, x) {
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i], b = points[i + 1];
    if (x >= a.x && x <= b.x) return (b.y - a.y) / (b.x - a.x);
  }
  return 0;
}
function triangleContains(x1, y1, x2, y2, x3, y3, px, py) {
  const v0x = x3 - x1, v0y = y3 - y1, v1x = x2 - x1, v1y = y2 - y1, v2x = px - x1, v2y = py - y1;
  const dot00 = v0x * v0x + v0y * v0y, dot01 = v0x * v1x + v0y * v1y, dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y, dot12 = v1x * v2x + v1y * v2y;
  const b = dot00 * dot11 - dot01 * dot01;
  const inv = b === 0 ? 0 : 1 / b;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v < 1;
}
function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / Math.max(1, abx * abx + aby * aby), 0, 1);
  return { x: ax + abx * t, y: ay + aby * t };
}

function createReference(level) {
  const ball = { x: 0, y: 0, vx: 0, vy: 0 };
  let previousBall = { ...ball };
  let lastLie = { ...ball };
  let strokes = 0;
  let holeComplete = false;
  let resetGuard = 0;
  let bonkCooldown = 0;

  const terrainAt = (x) => sampleTerrain(level.terrain, x);
  const hazardAtX = (x) => level.hazards.find((h) => x >= h.x && x <= h.x + h.width);
  const visibleWorldHeight = () => VIEW_HEIGHT;

  function currentHazard() {
    const ty = terrainAt(ball.x);
    if (ball.y + BALL_RADIUS < ty - 10) return undefined;
    return hazardAtX(ball.x);
  }
  function currentPlayableObstacle() {
    const ty = terrainAt(ball.x);
    if (Math.abs(ball.y + BALL_RADIUS - ty) > 38) return undefined;
    return level.obstacles.find(
      (o) => o.kind === "mound" && ball.x >= o.x - BALL_RADIUS && ball.x <= o.x + o.width + BALL_RADIUS,
    );
  }
  function obstacleRect(o) {
    const groundY = terrainAt(o.x + o.width * 0.5);
    return { left: o.x, right: o.x + o.width, top: groundY - o.height, bottom: groundY + 4, groundY };
  }
  function resetBall(withPenalty) {
    const groundY = terrainAt(level.teeX);
    ball.x = withPenalty ? lastLie.x : level.teeX;
    ball.y = withPenalty ? lastLie.y : groundY - BALL_RADIUS - 2;
    ball.vx = 0; ball.vy = 0;
    previousBall = { ...ball };
    lastLie = { ...ball };
    if (withPenalty) strokes += 1;
  }
  function handlePyramidCollision(o) {
    const rect = obstacleRect(o);
    const p = [
      { x: rect.left, y: rect.bottom },
      { x: rect.left + o.width * 0.5, y: rect.top },
      { x: rect.right, y: rect.bottom },
    ];
    const isInside = triangleContains(p[0].x, p[0].y, p[1].x, p[1].y, p[2].x, p[2].y, ball.x, ball.y);
    let closest = closestPointOnSegment(ball.x, ball.y, p[0].x, p[0].y, p[1].x, p[1].y);
    let closestDistance = Math.sqrt((ball.x - closest.x) ** 2 + (ball.y - closest.y) ** 2);
    for (const [a, b] of [[p[1], p[2]], [p[2], p[0]]]) {
      const c = closestPointOnSegment(ball.x, ball.y, a.x, a.y, b.x, b.y);
      const d = Math.sqrt((ball.x - c.x) ** 2 + (ball.y - c.y) ** 2);
      if (d < closestDistance) { closest = c; closestDistance = d; }
    }
    if (!isInside && closestDistance >= BALL_RADIUS) return;
    const ox = isInside ? closest.x - ball.x : ball.x - closest.x;
    const oy = isInside ? closest.y - ball.y : ball.y - closest.y;
    const nlen = Math.max(0.001, Math.hypot(ox, oy));
    const nx = ox / nlen, ny = oy / nlen;
    const push = (isInside ? BALL_RADIUS + closestDistance : BALL_RADIUS - closestDistance) + 0.5;
    ball.x += nx * push; ball.y += ny * push;
    const van = ball.vx * nx + ball.vy * ny;
    if (van < -60 && bonkCooldown <= 0) bonkCooldown = 550;
    if (van < 0) { ball.vx -= 1.34 * van * nx; ball.vy -= 1.34 * van * ny; }
    ball.vx *= ny < -0.55 ? 0.86 : 0.74;
    ball.vy *= 0.88;
  }
  function handleObstacleCollisions() {
    level.obstacles.forEach((o) => {
      if (o.kind === "mound") return;
      if (o.kind === "pyramid") { handlePyramidCollision(o); return; }
      const rect = obstacleRect(o);
      const cx = clamp(ball.x, rect.left, rect.right);
      const cy = clamp(ball.y, rect.top, rect.bottom);
      let dx = ball.x - cx, dy = ball.y - cy;
      let distance = Math.sqrt(dx * dx + dy * dy);
      if (distance >= BALL_RADIUS) return;
      if (distance < 0.001) {
        const oL = Math.abs(ball.x - rect.left), oR = Math.abs(rect.right - ball.x), oT = Math.abs(ball.y - rect.top);
        const smallest = Math.min(oL, oR, oT);
        if (smallest === oT) { dx = 0; dy = -1; } else { dx = oL < oR ? -1 : 1; dy = 0; }
        distance = 1;
      }
      const nx = dx / distance, ny = dy / distance;
      ball.x += nx * (BALL_RADIUS - distance + 0.5);
      ball.y += ny * (BALL_RADIUS - distance + 0.5);
      const van = ball.vx * nx + ball.vy * ny;
      if (van < -60 && bonkCooldown <= 0) bonkCooldown = 550;
      if (van < 0) {
        const bounce = o.kind === "wood" ? 0.32 : o.kind === "ice" ? 0.46 : 0.38;
        ball.vx -= (1 + bounce) * van * nx;
        ball.vy -= (1 + bounce) * van * ny;
      }
      const slowdown = o.kind === "wood" ? 0.78 : o.kind === "reef" ? 0.7 : 0.9;
      if (ny < -0.55) { ball.vx *= slowdown; if (Math.abs(ball.vy) < 45) ball.vy = 0; }
      else { ball.vx *= o.kind === "ice" ? 0.96 : 0.72; ball.vy *= 0.86; }
    });
  }
  function stepBall(dt) {
    previousBall = { ...ball };
    const airDrag = Math.pow(AIR_DRAG, dt * 60);
    ball.vx *= airDrag; ball.vy *= airDrag;
    ball.vy += GRAVITY * dt;
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;
    if (ball.x < 18) { ball.x = 18; ball.vx = Math.abs(ball.vx) * 0.35; }
    if (ball.x > level.width - BALL_RADIUS - 2 && resetGuard <= 0) { resetGuard = 800; resetBall(true); return; }
    const terrainY = terrainAt(ball.x);
    const slope = sampleSlope(level.terrain, ball.x);
    const hazard = currentHazard();
    const playableObstacle = currentPlayableObstacle();
    const isBunkerLie = hazard?.kind === "sand" || playableObstacle?.kind === "mound";
    const ballBottom = ball.y + BALL_RADIUS;
    if (hazard?.kind === "water" && ballBottom >= terrainY - 7 && resetGuard <= 0) { resetGuard = 800; resetBall(true); return; }
    if (ball.x > level.holeX + 150 && ballBottom >= terrainY - 4 && resetGuard <= 0) { resetGuard = 800; resetBall(true); return; }
    if (ball.y > visibleWorldHeight() + 180 && resetGuard <= 0) { resetGuard = 800; resetBall(true); return; }
    if (ballBottom >= terrainY) {
      ball.y = terrainY - BALL_RADIUS;
      const nlen = Math.hypot(-slope, -1);
      const nx = -slope / nlen, ny = -1 / nlen;
      const tlen = Math.hypot(1, slope);
      const tx = 1 / tlen, ty = slope / tlen;
      const normalSpeed = ball.vx * nx + ball.vy * ny;
      const tangentSpeed = ball.vx * tx + ball.vy * ty;
      const bounce = isBunkerLie ? 0.05 : hazard?.kind === "rough" ? 0.1 : hazard?.kind === "ice" ? 0.16 : 0.26;
      const slopeAccel = GRAVITY * ty;
      const frictionAccel = isBunkerLie ? 510 : hazard?.kind === "rough" ? 290 : hazard?.kind === "ice" ? 25 : 150;
      let nn = 0;
      let nt = tangentSpeed + slopeAccel * dt;
      if (normalSpeed < -34) nn = -normalSpeed * bounce;
      if (Math.abs(nt) <= frictionAccel * dt && Math.abs(slopeAccel) < frictionAccel * 0.72) nt = 0;
      else if (nt !== 0) nt -= Math.sign(nt) * frictionAccel * dt;
      ball.vx = tx * nt + nx * nn;
      ball.vy = ty * nt + ny * nn;
      if (Math.abs(nt) < 6 && Math.abs(nn) < 4 && Math.abs(slopeAccel) < frictionAccel * 0.72) {
        ball.vx = 0; ball.vy = 0; ball.y = terrainY - BALL_RADIUS;
      }
    }
    handleObstacleCollisions();
  }
  function settleBallIfReady(force = false) {
    const terrainY = terrainAt(ball.x);
    const ballBottom = ball.y + BALL_RADIUS;
    const surfaceGap = terrainY - ballBottom;
    const speed = Math.hypot(ball.vx, ball.vy);
    const hazard = hazardAtX(ball.x);
    const playableObstacle = currentPlayableObstacle();
    const isSoftLie = hazard?.kind === "sand" || hazard?.kind === "rough" || playableObstacle?.kind === "mound";
    const snapDistance = isSoftLie ? 36 : 18;
    const speedLimit = force ? 95 : isSoftLie ? 62 : 34;
    if (surfaceGap >= -6 && surfaceGap <= snapDistance && speed <= speedLimit) {
      ball.y = terrainY - BALL_RADIUS; ball.vx = 0; ball.vy = 0; return true;
    }
    return false;
  }
  function checkHole() {
    const terrainY = terrainAt(level.holeX);
    const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
    const bottomY = ball.y + BALL_RADIUS;
    const bottomDistance = Math.sqrt((ball.x - level.holeX) ** 2 + (bottomY - terrainY) ** 2);
    const minX = Math.min(previousBall.x, ball.x), maxX = Math.max(previousBall.x, ball.x);
    const crossed = minX <= level.holeX + CUP_RADIUS && maxX >= level.holeX - CUP_RADIUS && minX <= level.holeX && maxX >= level.holeX;
    const closeSurf = Math.abs(bottomY - terrainY) < 22 || Math.abs(previousBall.y + BALL_RADIUS - terrainY) < 22;
    if ((bottomDistance < CUP_RADIUS || (crossed && closeSurf)) && speed < CUP_CAPTURE_SPEED) {
      holeComplete = true;
      ball.x = level.holeX;
      ball.y = terrainY - BALL_RADIUS + 9;
      ball.vx = 0; ball.vy = 0;
    }
  }

  // main.ts:687-703 — one rendered frame at 60 fps.
  function updateFrame() {
    if (!holeComplete) {
      const dt = Math.min((1000 / 60) / 1000, 0.033);
      for (let s = 0; s < 3; s += 1) stepBall(dt / 3);
      settleBallIfReady();
      checkHole();
    }
    resetGuard = Math.max(0, resetGuard - 1000 / 60);
    bonkCooldown = Math.max(0, bonkCooldown - 1000 / 60);
  }

  // main.ts:905-933
  function releaseShotAt(pullX, pullY) {
    const length = clamp(Math.sqrt(pullX * pullX + pullY * pullY), 0, MAX_AIM_PULL);
    if (length < MIN_SHOT_PULL) return false;
    const nx = pullX / Math.max(1, length);
    const ny = pullY / Math.max(1, length);
    const impulse = length * SHOT_IMPULSE;
    lastLie = { ...ball, vx: 0, vy: 0 };
    ball.vx = nx * impulse;
    ball.vy = ny * impulse;
    strokes += 1;
    return true;
  }

  resetBall(false);
  return {
    ball, releaseShotAt, updateFrame,
    get strokes() { return strokes; },
    get holeComplete() { return holeComplete; },
  };
}

/* ======================================================================== *
 * Comparison
 * ======================================================================== */
const FRAMES = 900; // 15 simulated seconds — far longer than any real shot
const LOOP_DT = 1 / 120;

function compare(level) {
  const shots = [];
  for (let power = 0.15; power <= 1.0001; power += 0.05) {
    for (let angle = 6; angle <= 84; angle += 3) {
      const len = MAX_AIM_PULL * power;
      const a = (angle * Math.PI) / 180;
      shots.push({ pullX: Math.cos(a) * len, pullY: -Math.sin(a) * len, power, angle });
    }
  }

  let worst = 0;
  let worstShot = null;
  let mismatchedOutcomes = 0;
  let exact = 0;

  for (const shot of shots) {
    const ref = createReference(level);
    const sut = port.createPhysics(level);

    // Sanity: both must start the ball at the identical tee lie.
    if (ref.ball.x !== sut.ball.x || ref.ball.y !== sut.ball.y) {
      throw new Error(`tee mismatch on ${level.id}: ${ref.ball.x},${ref.ball.y} vs ${sut.ball.x},${sut.ball.y}`);
    }

    ref.releaseShotAt(shot.pullX, shot.pullY);
    sut.shoot(shot.pullX, shot.pullY);

    for (let f = 0; f < FRAMES; f += 1) {
      ref.updateFrame();
      // Two 120 Hz loop ticks == one original 60 fps frame.
      sut.advance(LOOP_DT);
      sut.advance(LOOP_DT);
    }

    const dx = Math.abs(ref.ball.x - sut.ball.x);
    const dy = Math.abs(ref.ball.y - sut.ball.y);
    const d = Math.hypot(dx, dy);
    if (d === 0 && ref.strokes === sut.strokes && ref.holeComplete === sut.holeComplete) exact += 1;
    if (ref.holeComplete !== sut.holeComplete || ref.strokes !== sut.strokes) mismatchedOutcomes += 1;
    if (d > worst) { worst = d; worstShot = shot; }
  }

  return { total: shots.length, exact, worst, worstShot, mismatchedOutcomes };
}

const all = process.argv.includes("--all");
const indices = all ? levels.map((_, i) => i) : [0, 12, 45, 85, 125];

let globalWorst = 0;
let globalShots = 0;
let globalExact = 0;
let globalOutcomeMismatch = 0;
let failures = 0;

for (const i of indices) {
  const level = levels[i];
  const r = compare(level);
  globalWorst = Math.max(globalWorst, r.worst);
  globalShots += r.total;
  globalExact += r.exact;
  globalOutcomeMismatch += r.mismatchedOutcomes;
  const ok = r.worst === 0 && r.mismatchedOutcomes === 0;
  if (!ok) failures += 1;
  if (!all || !ok) {
    console.log(
      `hole ${String(i).padStart(3)} ${level.id.padEnd(20)} shots=${r.total} bit-identical=${r.exact} ` +
      `maxPosDelta=${r.worst.toExponential(3)} outcomeMismatch=${r.mismatchedOutcomes} ${ok ? "OK" : "FAIL"}`,
    );
  }
}

console.log("");
console.log(`holes compared      : ${indices.length}`);
console.log(`shots compared      : ${globalShots}`);
console.log(`bit-identical shots : ${globalExact} (${((globalExact / globalShots) * 100).toFixed(3)}%)`);
console.log(`max position delta  : ${globalWorst} px`);
console.log(`outcome mismatches  : ${globalOutcomeMismatch}`);
console.log(globalWorst === 0 && globalOutcomeMismatch === 0 ? "PORT IS NUMERICALLY IDENTICAL ✅" : `PORT DIVERGES ON ${failures} HOLE(S) ❌`);
process.exit(globalWorst === 0 && globalOutcomeMismatch === 0 ? 0 : 1);
