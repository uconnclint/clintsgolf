import { build } from "esbuild";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const b = await build({ entryPoints: [resolve(root, "src/levels.ts")], bundle: true, format: "esm", write: false, platform: "node" });
const url = `data:text/javascript;base64,${Buffer.from(b.outputFiles[0].text).toString("base64")}`;
const { createWorldLevels } = await import(url);
const levels = createWorldLevels();

const SHOT_IMPULSE = Number(process.argv[2] ?? 5.9);
const CUP_CAPTURE_SPEED = Number(process.argv[3] ?? 520);
const BALL_RADIUS = 13, GRAVITY = 980, MAX_AIM_PULL = 170, AIR_DRAG = 0.9935, CUP_RADIUS = 24;

function sampleTerrain(p, x) { if (x <= p[0].x) return p[0].y; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; if (x >= a.x && x <= b.x) { const t = (x - a.x) / (b.x - a.x); return a.y + (b.y - a.y) * t; } } return p[p.length - 1].y; }
function sampleSlope(p, x) { for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; if (x >= a.x && x <= b.x) return (b.y - a.y) / (b.x - a.x); } return 0; }
function hazardAt(L, x) { return L.hazards.find((h) => x >= h.x && x <= h.x + h.width); }

function tryShot(L, powerFrac, angleDeg) {
  const len = MAX_AIM_PULL * powerFrac;
  const imp = len * SHOT_IMPULSE;
  const a = (angleDeg * Math.PI) / 180;
  let x = L.teeX, y = sampleTerrain(L.terrain, L.teeX) - BALL_RADIUS - 2;
  let vx = Math.cos(a) * imp, vy = -Math.sin(a) * imp;
  let px = x, py = y;
  for (let f = 0; f < 2000; f++) {
    const dt = (1 / 60) / 3;
    for (let s = 0; s < 3; s++) {
      px = x; py = y;
      const ad = Math.pow(AIR_DRAG, dt * 60); vx *= ad; vy *= ad; vy += GRAVITY * dt; x += vx * dt; y += vy * dt;
      if (x < 18) { x = 18; vx = Math.abs(vx) * 0.35; }
      if (x > L.holeX + 150 && (y + BALL_RADIUS) >= sampleTerrain(L.terrain, x) - 4) return false;
      if (x > L.width - BALL_RADIUS - 2) return false;
      const ty = sampleTerrain(L.terrain, x), slope = sampleSlope(L.terrain, x);
      const hz = hazardAt(L, x); const ballBottom = y + BALL_RADIUS;
      if (hz && hz.kind === "water" && ballBottom >= ty - 7) return false;
      const speed = Math.hypot(vx, vy);
      const bottomDist = Math.hypot(x - L.holeX, (y + BALL_RADIUS) - ty);
      const minX = Math.min(px, x), maxX = Math.max(px, x);
      const crossed = minX <= L.holeX + CUP_RADIUS && maxX >= L.holeX - CUP_RADIUS && minX <= L.holeX && maxX >= L.holeX;
      const closeSurf = Math.abs((y + BALL_RADIUS) - ty) < 22 || Math.abs((py + BALL_RADIUS) - ty) < 22;
      if ((bottomDist < CUP_RADIUS || (crossed && closeSurf)) && speed < CUP_CAPTURE_SPEED) return true;
      if (ballBottom >= ty) {
        y = ty - BALL_RADIUS;
        const tlen = Math.hypot(1, slope); const tx = 1 / tlen, tyv = slope / tlen;
        const nlen = Math.hypot(slope, 1); const nx = -slope / nlen, nyy = -1 / nlen;
        const nSpd = vx * nx + vy * nyy, tSpd = vx * tx + vy * tyv;
        const isSand = hz && hz.kind === "sand", isRough = hz && hz.kind === "rough", isIce = hz && hz.kind === "ice";
        const bounce = isSand ? 0.05 : isRough ? 0.1 : isIce ? 0.16 : 0.26;
        const fr = isSand ? 510 : isRough ? 290 : isIce ? 25 : 150;
        const slopeAcc = GRAVITY * tyv;
        let nn = nSpd < -34 ? -nSpd * bounce : 0;
        let nt = tSpd + slopeAcc * dt;
        if (Math.abs(nt) <= fr * dt && Math.abs(slopeAcc) < fr * 0.72) nt = 0;
        else if (nt !== 0) nt -= Math.sign(nt) * fr * dt;
        vx = tx * nt + nx * nn; vy = tyv * nt + nyy * nn;
        if (Math.abs(nt) < 6 && Math.abs(nn) < 4 && Math.abs(slopeAcc) < fr * 0.72) { vx = 0; vy = 0; y = ty - BALL_RADIUS; }
      }
      if (vx === 0 && vy === 0) return false;
    }
  }
  return false;
}

function aceable(L) {
  for (let pf = 0.5; pf <= 1.0001; pf += 0.025)
    for (let ang = 8; ang <= 80; ang += 2)
      if (tryShot(L, pf, ang)) return true;
  return false;
}

const aces = [];
for (const L of levels) if (aceable(L)) aces.push(`${L.continent[0].toUpperCase()}${L.holeInContinent}`);
console.log(`IMPULSE=${SHOT_IMPULSE} CAPTURE=${CUP_CAPTURE_SPEED}  ->  Ace-able: ${aces.length}/140`);
console.log("  " + aces.join(" "));
