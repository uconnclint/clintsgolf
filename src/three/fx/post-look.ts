/**
 * post-look.ts — works out which continent is on screen so the grade can change.
 *
 * OWNER: camera / post workstream.
 *
 * WHY THIS IS SNIFFED RATHER THAN PASSED IN
 * `createPost(renderer, scene, camera)` is the contract, and `main.ts` — which
 * this workstream must not edit — never tells the post chain which hole loaded.
 * So the chain reads it back off the scene instead: `world/sky.ts` stores the
 * level's `palette.skyTop` in the sky dome's `uTop` uniform, and every continent
 * has a distinct one.
 *
 * This is a workaround and it is worth replacing. The clean fix is one extra
 * optional method on `PostChain` (`setLevel(level)`) and one line in main.ts;
 * that is called out in the final report rather than done here, because editing
 * main.ts would stamp on the other workstreams.
 *
 * The values below are the seven `skyTop` entries from `CONTINENT_CONFIGS` in
 * `src/levels.ts`. They are duplicated rather than imported because the only
 * public accessor is `createWorldLevels()`, which regenerates all 140 holes'
 * terrain — an expensive thing to do a second time purely to read seven
 * constants. If a palette is ever retuned and this list goes stale the effect is
 * a fallback to the neutral grade, not a break.
 */
import * as THREE from "three";

const CONTINENT_SKY_TOP: [string, number][] = [
  ["africa", 0x7ec8ff],
  ["asia", 0x8fd5ff],
  ["europe", 0x79bfff],
  ["north-america", 0x73bdff],
  ["south-america", 0x80cfff],
  ["oceania", 0x62c4ff],
  ["antarctica", 0xa8d9ff],
];

/**
 * The uniform holds the LINEAR value of the palette's sRGB hex. Rather than
 * trying to reproduce whatever conversion path sky.ts used — which changed once
 * already mid-project — read it back out through three's own colour management
 * and compare in sRGB byte space, where the palette values are authored.
 */
const SIGNATURES = CONTINENT_SKY_TOP.map(([continent, hex]) => ({
  continent,
  r: (hex >> 16) & 255,
  g: (hex >> 8) & 255,
  b: hex & 255,
}));

interface SkyUniforms {
  uTop?: { value?: THREE.Color };
}

/**
 * Returns the continent id whose sky matches the one currently in the scene, or
 * null if the scene has no recognisable sky (during a hole swap, or if the
 * palette table above has gone stale).
 */
export function detectContinent(scene: THREE.Scene): string | null {
  const sky = scene.getObjectByName("sky");
  if (!sky || !(sky as THREE.Mesh).material) return null;
  const material = (sky as THREE.Mesh).material as THREE.ShaderMaterial;
  const top = (material.uniforms as SkyUniforms | undefined)?.uTop?.value;
  if (!top) return null;

  const hex = top.getHex(THREE.SRGBColorSpace);
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;

  let best: string | null = null;
  let bestDelta = Infinity;
  for (const sig of SIGNATURES) {
    const delta = Math.abs(r - sig.r) + Math.abs(g - sig.g) + Math.abs(b - sig.b);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = sig.continent;
    }
  }
  // Nearest match, but only if it is genuinely near — 6 units of total byte
  // error covers round-trip rounding and nothing else. A palette we do not
  // recognise falls back to the neutral grade rather than borrowing
  // Antarctica's ice look.
  return bestDelta <= 6 ? best : null;
}
