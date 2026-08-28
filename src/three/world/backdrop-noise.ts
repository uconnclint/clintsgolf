/**
 * backdrop-noise.ts — deterministic value noise for the distance layers.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 *
 * Every mountain ridge, treeline and cloud in the backdrop is generated from
 * these functions, seeded off the hole index. That matters for two reasons:
 *
 *  1. **Reproducibility.** The review harness screenshots a hole and compares
 *     frames. `Math.random()` would make every capture different and every
 *     regression argument unwinnable.
 *  2. **Identity.** A hole should look like *that* hole every time you play it,
 *     the same way the authored terrain does. Seeding off `globalIndex` gives
 *     140 distinct skylines for free without authoring any of them.
 *
 * Integer hashing rather than a seeded PRNG stream, because the ridge shaders
 * sample the profile at arbitrary x — we need `noise(x)` to be a pure function
 * of x, not "the next number out of a generator".
 */

/** Mulberry32 — small, fast, good enough for scatter decisions. */
export function makeRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash1(i: number, seed: number): number {
  let h = Math.imul(i ^ seed, 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function hash2(i: number, j: number, seed: number): number {
  return hash1(i + Math.imul(j, 374761393), seed);
}

/** Smootherstep — C2 continuous, so fbm ridges have no visible facet joints. */
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

export function noise1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = fade(f);
  return hash1(i, seed) * (1 - u) + hash1(i + 1, seed) * u;
}

export function noise2(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

export interface FbmOptions {
  octaves?: number;
  gain?: number;
  lacunarity?: number;
  /**
   * Ridge sharpening. 0 = plain fbm (rolling hills). Above 0 the octaves are
   * folded (`1 - |2n-1|`) and raised to `1 + ridge`, which is what turns soft
   * blobs into the hard triangular peaks the reference uses. Mountains want
   * ~1.4; a treeline hill wants 0.
   */
  ridge?: number;
}

/** Returns roughly 0..1. */
export function fbm1(x: number, seed: number, options: FbmOptions = {}): number {
  const octaves = options.octaves ?? 4;
  const gain = options.gain ?? 0.5;
  const lacunarity = options.lacunarity ?? 2.03;
  const ridge = options.ridge ?? 0;

  let sum = 0;
  let norm = 0;
  let amp = 1;
  let freq = 1;
  for (let o = 0; o < octaves; o += 1) {
    // The per-octave offset stops all octaves from peaking at the same x, which
    // otherwise produces one dominant spike and a flat range either side.
    let n = noise1(x * freq + o * 31.7, seed + o * 1013);
    if (ridge > 0) n = Math.pow(1 - Math.abs(n * 2 - 1), 1 + ridge);
    sum += n * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

export function fbm2(x: number, y: number, seed: number, options: FbmOptions = {}): number {
  const octaves = options.octaves ?? 3;
  const gain = options.gain ?? 0.5;
  const lacunarity = options.lacunarity ?? 2.07;
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let freq = 1;
  for (let o = 0; o < octaves; o += 1) {
    sum += noise2(x * freq + o * 17.3, y * freq - o * 11.9, seed + o * 977) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}
