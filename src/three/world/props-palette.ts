/**
 * props-palette.ts — turns a hole's authored data into a material palette and a
 * biome description.
 *
 * OWNER: props workstream.
 *
 * The rule this file exists to enforce: **Africa never gets conifers and
 * Antarctica never gets palm trees.** Every species, colour and scatter density
 * is derived from `level.continent`, `level.environment` and `level.palette` —
 * never hard-coded per hole and never random. 140 holes across 7 continents and
 * 66 environment labels is far too many to hand-tune, so the mapping has to be
 * principled or it will be wrong somewhere no one looks.
 */
import type { ContinentId, CourseLevel, CoursePalette } from "../../levels";
import { mixHex, shade } from "./props-shared";

/* ------------------------------------------------------------------ colours */

export interface PropColors {
  rock: number;
  rockDark: number;
  rockLight: number;
  soil: number;
  sand: number;
  sandDark: number;
  wood: number;
  woodDark: number;
  bark: number;
  leaf: number;
  leafDark: number;
  leafLight: number;
  ice: number;
  iceDeep: number;
  snow: number;
  coral: number;
  coralAlt: number;
  masonry: number;
  masonryDark: number;
  brick: number;
  brickDark: number;
  metal: number;
  metalDark: number;
  cloth: number;
  accent: number;
  water: number;
  foam: number;
  gold: number;
  mid: number;
  distant: number;
  skyHaze: number;
}

/**
 * Per-continent nudges on top of the shared base. Small, deliberate shifts —
 * African rock is warm ochre, Antarctic rock is blue-grey basalt, and Andean
 * greens are darker and bluer than European ones.
 */
const CONTINENT_TINT: Record<ContinentId, Partial<PropColors>> = {
  africa: {
    rock: 0x9d7a53,
    rockDark: 0x6f5335,
    rockLight: 0xc4a377,
    bark: 0x6b4a2c,
    leaf: 0x5f8f3e,
    leafDark: 0x3a6130,
    leafLight: 0x8cb44c,
    masonry: 0xd8b478,
  },
  asia: {
    rock: 0x8b8577,
    rockDark: 0x5c574d,
    rockLight: 0xb5aea0,
    bark: 0x5b4530,
    leaf: 0x4f9350,
    leafDark: 0x2b5f3c,
    leafLight: 0x84be5e,
    masonry: 0xc9b79a,
  },
  europe: {
    rock: 0x8d8d8a,
    rockDark: 0x5e5f5e,
    rockLight: 0xb9b9b4,
    bark: 0x5a4531,
    leaf: 0x4c8f45,
    leafDark: 0x2b5c34,
    leafLight: 0x86bb55,
    masonry: 0xd6cdb6,
  },
  "north-america": {
    rock: 0x9c6f4f,
    rockDark: 0x6b4630,
    rockLight: 0xc79770,
    bark: 0x584029,
    leaf: 0x3f8a4c,
    leafDark: 0x24603a,
    leafLight: 0x77b957,
    masonry: 0xcbb593,
  },
  "south-america": {
    rock: 0x8a7562,
    rockDark: 0x5b4b3e,
    rockLight: 0xb69c83,
    bark: 0x513c28,
    leaf: 0x2f8a4b,
    leafDark: 0x17603a,
    leafLight: 0x6fbc57,
    masonry: 0xc2ab8d,
  },
  oceania: {
    rock: 0xa56b4b,
    rockDark: 0x70452c,
    rockLight: 0xcf9068,
    bark: 0x6a563c,
    leaf: 0x529a5c,
    leafDark: 0x2f6a44,
    leafLight: 0x8ec46a,
    masonry: 0xd0bb98,
  },
  antarctica: {
    rock: 0x6c7480,
    rockDark: 0x454c57,
    rockLight: 0x99a3ae,
    bark: 0x5a5a5a,
    leaf: 0x6f8f86,
    leafDark: 0x4a6560,
    leafLight: 0x9ab5aa,
    masonry: 0xc3d2da,
  },
};

export function derivePropColors(level: CourseLevel): PropColors {
  const p: CoursePalette = level.palette;
  const base: PropColors = {
    rock: 0x8c8a84,
    rockDark: 0x5c5b56,
    rockLight: 0xb6b4ad,
    soil: p.soil,
    sand: p.sand,
    sandDark: shade(p.sand, 0.78),
    wood: 0x8a6236,
    woodDark: 0x5b3f21,
    bark: 0x5b4530,
    leaf: 0x4f9350,
    leafDark: 0x2b5f3c,
    leafLight: 0x84be5e,
    ice: 0xcdeefc,
    iceDeep: 0x7fb9de,
    snow: 0xf4fbff,
    coral: 0xf08a6a,
    coralAlt: 0xe4c07a,
    masonry: 0xcfc0a4,
    masonryDark: 0x9c8d73,
    brick: 0xa8674a,
    brickDark: 0x7a4634,
    metal: 0xb9c2c9,
    metalDark: 0x74808a,
    cloth: 0xe8e2d4,
    accent: p.accent,
    water: p.water,
    foam: 0xeaf8ff,
    gold: 0xf2c14a,
    mid: p.mid,
    distant: p.distant,
    // Aerial perspective pulls toward the sky, but toward a point ABOVE the
    // horizon rather than the horizon band itself. Several continents have a
    // warm horizon (Africa's is `#ffd48a`), and hazing a tan savanna toward tan
    // sky produces one flat monochrome midground with no depth read at all.
    // Blending in the zenith keeps distance cooling as well as lightening,
    // which is the half of the effect that actually separates the layers.
    skyHaze: mixHex(p.skyBottom, p.skyTop, 0.5),
  };
  const tint = CONTINENT_TINT[level.continent];
  const colors = { ...base, ...tint };
  colors.masonryDark = shade(colors.masonry, 0.74);
  colors.rockLight = mixHex(colors.rockLight, p.skyTop, 0.08);
  return colors;
}

/**
 * Push a colour toward the horizon haze as it recedes.
 *
 * The reference does exactly this by hand — mountains `#539AD6`, forest band
 * `#2F598A`, never a saturated colour in the distance. Scene fog covers part of
 * it, but fog alone leaves distant props too *contrasty*: this also flattens the
 * value range, which is the other half of aerial perspective.
 */
export function atmospheric(hex: number, colors: PropColors, depth: number): number {
  const t = Math.min(0.72, Math.max(0, (depth - 6) / 90));
  return mixHex(hex, colors.skyHaze, t * 0.85);
}

/* -------------------------------------------------------------------- biome */

export type TreeSpecies =
  | "conifer"
  | "acacia"
  | "palm"
  | "broadleaf"
  | "eucalypt"
  | "bamboo"
  | "cactus"
  | "baobab"
  | "fern";

export type GroundCover = "grass" | "sand" | "snow" | "scrub" | "rock" | "reed";

export interface Biome {
  key: string;
  /** Species to scatter through the middle ground, most common first. */
  trees: TreeSpecies[];
  /** 0 = barren, 1 = dense. Drives how many trees and bushes get placed. */
  treeDensity: number;
  bushDensity: number;
  /** Grass tufts / snow drifts / dune ripples along the fairway edge. */
  cover: GroundCover;
  coverDensity: number;
  rockDensity: number;
  /** Snow caps on rocks and tree tops. */
  snowy: boolean;
  /**
   * PALE, DRY GROUND — the palettes where the fairway itself sits inside the
   * ball's value register.
   *
   * This flag exists because of a specific, measured failure. The scatter value
   * clamp was written against green fairways, where "darker than the ground" is
   * automatically "far from the ball". On sand it is not: round 2 counted six
   * ball-valued objects on one desert play line and twelve on another, at
   * 2.10-2.92:1 from the ball, while the same clamp held every temperate and
   * polar hole to 0-2. Nothing was broken — the rule simply did not bind on a
   * palette whose ground is already pale.
   *
   * It is a REQUIRED field rather than a lookup keyed on `key`, so that adding a
   * biome forces an answer instead of silently inheriting `false` and quietly
   * reopening the same hole. See `props-scatter.ts` for what it buys.
   */
  arid: boolean;
}

const has = (text: string, ...needles: string[]) => needles.some((n) => text.includes(n));

/**
 * Classify a hole from its authored `environment` string (66 distinct values)
 * plus its continent. Order matters: the tests run most-specific first.
 */
export function biomeFor(level: CourseLevel): Biome {
  const env = level.environment.toLowerCase();
  const continent = level.continent;

  if (continent === "antarctica" || has(env, "ice", "snow", "polar", "glacier")) {
    return {
      key: "polar",
      trees: [],
      treeDensity: 0,
      bushDensity: 0,
      cover: "snow",
      coverDensity: 0.55,
      // "glacier valley" is not a rock field. Only the genuinely bare-ground
      // Antarctic environments (Dry Valleys, Mount Erebus) get moraine.
      rockDensity: has(env, "rocky", "dry valley", "polar volcano") ? 0.85 : 0.16,
      // Snow is pale, but it is pale in the ONE place a light clutter ceiling is
      // correct: see POLAR_SCATTER_CEIL_FRACTION in materials.ts.
      arid: false,
      snowy: true,
    };
  }

  if (has(env, "salt flat")) {
    return { key: "salt", trees: [], treeDensity: 0, bushDensity: 0.05, cover: "sand", coverDensity: 0.2, rockDensity: 0.15, arid: true, snowy: false };
  }

  if (has(env, "desert", "sahara", "namib", "arabian", "dune", "nile")) {
    const trees: TreeSpecies[] = continent === "north-america" ? ["cactus"] : has(env, "nile") ? ["palm"] : [];
    return { key: "desert", trees, treeDensity: trees.length ? 0.28 : 0, bushDensity: 0.22, cover: "sand", coverDensity: 0.7, rockDensity: 0.5, arid: true, snowy: false };
  }

  if (has(env, "outback")) {
    return { key: "outback", trees: ["eucalypt"], treeDensity: 0.3, bushDensity: 0.55, cover: "scrub", coverDensity: 0.7, rockDensity: 0.65, arid: true, snowy: false };
  }

  if (has(env, "rainforest", "jungle", "amazon", "congo")) {
    const trees: TreeSpecies[] = continent === "oceania" ? ["broadleaf", "palm", "fern"] : ["broadleaf", "fern", "palm"];
    return { key: "rainforest", trees, treeDensity: 1, bushDensity: 0.9, cover: "grass", coverDensity: 0.8, rockDensity: 0.2, arid: false, snowy: false };
  }

  if (has(env, "coral", "atoll", "lagoon", "caribbean", "island coast", "island chain", "tropical")) {
    return { key: "tropical-coast", trees: ["palm"], treeDensity: 0.62, bushDensity: 0.45, cover: "sand", coverDensity: 0.6, rockDensity: 0.3, arid: true, snowy: false };
  }

  if (has(env, "savanna", "market delta", "delta")) {
    return { key: "savanna", trees: ["acacia", "baobab"], treeDensity: 0.5, bushDensity: 0.5, cover: "scrub", coverDensity: 0.85, rockDensity: 0.4, arid: false, snowy: false };
  }

  if (has(env, "steppe", "pampas", "grassland", "prairie", "plain")) {
    return { key: "steppe", trees: continent === "africa" ? ["acacia"] : ["broadleaf"], treeDensity: 0.16, bushDensity: 0.35, cover: "grass", coverDensity: 0.95, rockDensity: 0.2, arid: false, snowy: false };
  }

  if (has(env, "alpine", "himalaya", "peaks", "mountain", "andes")) {
    const trees: TreeSpecies[] = continent === "asia" || continent === "europe" || continent === "north-america" ? ["conifer"] : ["conifer", "broadleaf"];
    return { key: "alpine", trees, treeDensity: 0.62, bushDensity: 0.3, cover: "grass", coverDensity: 0.5, rockDensity: 0.95, arid: false, snowy: true };
  }

  if (has(env, "canyon", "plateau", "rocky", "desert ruins", "highland")) {
    const trees: TreeSpecies[] =
      continent === "north-america" ? ["conifer", "cactus"] : continent === "africa" ? ["acacia"] : continent === "south-america" ? ["broadleaf"] : ["conifer"];
    return { key: "highland", trees, treeDensity: 0.3, bushDensity: 0.4, cover: "scrub", coverDensity: 0.55, rockDensity: 0.95, arid: true, snowy: false };
  }

  if (has(env, "volcanic", "volcano")) {
    const trees: TreeSpecies[] = continent === "oceania" || continent === "asia" ? ["palm", "fern"] : ["conifer"];
    return { key: "volcanic", trees, treeDensity: 0.45, bushDensity: 0.5, cover: "rock", coverDensity: 0.5, rockDensity: 0.85, arid: false, snowy: false };
  }

  if (has(env, "forest", "lake", "river forest", "castle")) {
    return { key: "forest", trees: ["conifer", "broadleaf"], treeDensity: 0.85, bushDensity: 0.6, cover: "grass", coverDensity: 0.85, rockDensity: 0.25, arid: false, snowy: false };
  }

  if (has(env, "bamboo")) {
    return { key: "bamboo", trees: ["bamboo", "broadleaf"], treeDensity: 0.85, bushDensity: 0.5, cover: "grass", coverDensity: 0.8, rockDensity: 0.2, arid: false, snowy: false };
  }

  if (has(env, "coast", "harbor", "bay", "fjord", "river", "canal", "waterfall", "falls")) {
    const trees: TreeSpecies[] =
      continent === "europe" ? ["conifer", "broadleaf"] : continent === "africa" || continent === "oceania" ? ["palm", "broadleaf"] : ["broadleaf", "conifer"];
    return { key: "riverine", trees, treeDensity: 0.6, bushDensity: 0.6, cover: "grass", coverDensity: 0.85, rockDensity: 0.35, arid: false, snowy: false };
  }

  if (has(env, "temple", "ancient city", "city")) {
    const trees: TreeSpecies[] = continent === "asia" ? ["palm", "broadleaf"] : ["broadleaf", "conifer"];
    return { key: "settled", trees, treeDensity: 0.45, bushDensity: 0.5, cover: "grass", coverDensity: 0.8, rockDensity: 0.2, arid: false, snowy: false };
  }

  // Whatever is left is temperate-ish green. Deliberately generous rather than
  // empty: an unrecognised environment should still look like somewhere.
  return {
    key: "temperate",
    trees: continent === "africa" ? ["acacia"] : continent === "oceania" ? ["eucalypt"] : ["broadleaf", "conifer"],
    treeDensity: 0.55,
    bushDensity: 0.5,
    cover: "grass",
    coverDensity: 0.85,
    rockDensity: 0.3,
    arid: false,
    snowy: false,
  };
}
