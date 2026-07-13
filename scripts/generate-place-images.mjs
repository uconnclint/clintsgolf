// Generates a clean, on-theme place-illustration SVG for any country that does
// not already have a bespoke one in public/place-images/. New countries added
// to src/levels.ts get a themed scene (by biome category + the continent's
// palette) so the fact card always shows a real illustration, never the generic
// world-tour fallback. The original 50 hand-made illustrations are left alone.
//
//   node scripts/generate-place-images.mjs
//
import { build } from "esbuild";
import { existsSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "public/place-images");

const b = await build({ entryPoints: [resolve(root, "src/levels.ts")], bundle: true, format: "esm", write: false, platform: "node" });
const { createWorldLevels } = await import(`data:text/javascript;base64,${Buffer.from(b.outputFiles[0].text).toString("base64")}`);
const levels = createWorldLevels();

const hex = (n) => `#${(n >>> 0).toString(16).padStart(6, "0").slice(-6)}`;
function rng(seed) { return () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function categoryFor(env) {
  const e = env.toLowerCase();
  if (/(ice|glacier|snow|polar|sea ice)/.test(e)) return "ice";
  if (/(desert|sahara|dune|salt flat|outback)/.test(e)) return "desert";
  if (/(rainforest|forest|jungle|canopy)/.test(e)) return "forest";
  if (/(coast|island|isle|beach|reef|caribbean|harbor|fjord|delta|coral|atoll|lagoon|bay)/.test(e)) return "coast";
  if (/(city|urban|ancient city|temple)/.test(e)) return "city";
  if (/(mountain|andes|alp|himalaya|highland|volcan|kilimanjaro|rocky|terrace|pass|cairn|peak)/.test(e)) return "mountains";
  if (/(river|canal|falls|gorge|waterfall)/.test(e)) return "river";
  return "plains";
}

function scene(category, p, rand, cold) {
  const horizon = 250;
  const ground = `<rect x="0" y="${horizon}" width="720" height="${405 - horizon}" fill="${hex(p.ground)}"/>` +
    `<path d="M0 ${horizon} Q180 ${horizon - 26} 360 ${horizon} T720 ${horizon} V405 H0 Z" fill="${hex(p.groundDark)}" opacity="0.55"/>`;
  const hill = (cx, w, h, color, op) => `<ellipse cx="${cx}" cy="${horizon}" rx="${w}" ry="${h}" fill="${color}" opacity="${op}"/>`;
  const tree = (x, gy, s, leaf) => `<rect x="${x - 6 * s}" y="${gy - 54 * s}" width="${12 * s}" height="${56 * s}" rx="4" fill="${hex(p.soil)}"/>` +
    `<circle cx="${x}" cy="${gy - 64 * s}" r="${26 * s}" fill="${leaf}"/>`;

  switch (category) {
    case "desert":
      return ground +
        hill(220, 230, 60, hex(p.sand), 0.85) + hill(520, 250, 70, hex(p.sand), 0.7) +
        `<path d="M300 ${horizon} L380 ${horizon - 96} L470 ${horizon} Z" fill="${hex(p.sand)}" opacity="0.95"/>`;
    case "mountains":
      return ground +
        `<path d="M70 ${horizon} L250 ${horizon - 150} L430 ${horizon} Z" fill="${hex(p.distant)}"/>` +
        `<path d="M300 ${horizon} L470 ${horizon - 170} L650 ${horizon} Z" fill="${hex(p.mid)}"/>` +
        `<path d="M420 ${horizon - 96} L470 ${horizon - 170} L524 ${horizon - 92} Z" fill="#ffffff" opacity="0.85"/>`;
    case "forest": {
      let t = "";
      for (let i = 0; i < 6; i++) t += tree(120 + i * 95 + rand() * 20, horizon + 6, 0.8 + rand() * 0.5, i % 2 ? "#2f7c43" : "#3f9050");
      return ground + t;
    }
    case "coast": {
      const shore = `<rect x="0" y="${horizon - 10}" width="720" height="${405 - horizon + 10}" fill="${hex(p.water)}"/>` +
        `<path d="M0 ${horizon + 30} Q200 ${horizon + 8} 420 ${horizon + 34} T720 ${horizon + 30} V405 H0 Z" fill="${hex(p.sand)}"/>`;
      // Cold coasts get an evergreen instead of a tropical palm.
      const accent = cold
        ? `<g fill="#2f6f4a"><polygon points="560,${horizon + 56} 590,${horizon + 56} 575,${horizon + 16}"/><polygon points="563,${horizon + 36} 587,${horizon + 36} 575,${horizon}"/></g><rect x="572" y="${horizon + 52} " width="6" height="14" fill="${hex(p.soil)}"/>`
        : tree(560, horizon + 56, 1.1, "#3f9050");
      return shore + accent;
    }
    case "city": {
      let b2 = "";
      for (let i = 0; i < 8; i++) { const h = 60 + rand() * 120; b2 += `<rect x="${120 + i * 60}" y="${horizon - h}" width="46" height="${h}" fill="${i % 2 ? hex(p.mid) : hex(p.distant)}"/>`; }
      return ground + b2;
    }
    case "ice":
      return `<rect x="0" y="${horizon}" width="720" height="${405 - horizon}" fill="${hex(p.water)}"/>` +
        `<path d="M120 ${horizon} L210 ${horizon - 90} L320 ${horizon} Z" fill="#eafbff"/>` +
        `<path d="M380 ${horizon} L470 ${horizon - 64} L560 ${horizon} Z" fill="#cfeef6"/>` +
        `<rect x="0" y="${horizon - 6}" width="720" height="14" fill="#eafbff" opacity="0.8"/>`;
    case "river":
      return ground +
        `<path d="M300 ${horizon} C320 300 240 340 360 360 C480 380 420 330 460 ${horizon}" fill="${hex(p.water)}" opacity="0.9"/>` +
        hill(160, 180, 54, hex(p.mid), 0.6) + hill(600, 200, 60, hex(p.distant), 0.55);
    default: // plains / savanna
      return ground + hill(180, 220, 50, hex(p.mid), 0.5) + hill(560, 240, 60, hex(p.distant), 0.5) +
        `<rect x="500" y="${horizon - 60}" width="10" height="60" fill="${hex(p.soil)}"/><ellipse cx="505" cy="${horizon - 64}" rx="46" ry="16" fill="#3f8a45"/>`;
  }
}

function makeSvg(level) {
  const p = level.palette;
  const id = `gen-${level.imageKey}`;
  const rand = rng(hash(level.imageKey));
  const cat = categoryFor(level.environment);
  const cold = level.continent === "antarctica" || level.continent === "europe" || /(ice|glacier|snow|polar|fjord|arctic)/.test(level.environment.toLowerCase());
  const clouds = `<g fill="#fff8e7" opacity="0.6"><ellipse cx="${120 + rand() * 60}" cy="64" rx="54" ry="13"/><ellipse cx="${520 + rand() * 80}" cy="80" rx="60" ry="14"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 405" role="img" aria-label="${level.country} geography illustration">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(p.skyTop)}"/><stop offset="1" stop-color="${hex(p.skyBottom)}"/></linearGradient></defs>` +
    `<rect width="720" height="405" fill="url(#${id})"/>` +
    `<circle cx="600" cy="78" r="34" fill="#ffd772" opacity="0.9"/>` + clouds +
    scene(cat, p, rand, cold) +
    `</svg>`;
}

const seen = new Set();
let created = 0;
for (const level of levels) {
  if (seen.has(level.imageKey)) continue;
  seen.add(level.imageKey);
  const file = resolve(outDir, `${level.imageKey}.svg`);
  if (existsSync(file)) continue;
  writeFileSync(file, makeSvg(level));
  created += 1;
  console.log(`  generated ${level.imageKey}.svg  (${categoryFor(level.environment)})`);
}
console.log(created ? `\nGenerated ${created} place illustration(s).` : "All place illustrations already exist — nothing to generate.");
