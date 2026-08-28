/**
 * backdrop-flora.ts — what grows on the horizon, and where.
 *
 * OWNER: sky / atmosphere / backdrop workstream.
 *
 * WHY THIS IS NOT AN ART FILE
 * This is a geography teaching product: 77 real places, recorded narration, a
 * standards-aligned teacher guide. A child looking at the Egypt hole and seeing
 * a pine forest behind the pyramids is being taught something false by the art,
 * and the art is the part they look at longest. A wrong treeline is a content
 * bug, not a style choice, so the species is driven off `level.environment` —
 * which is authored per hole and specific ("savanna", "delta", "salt flat") —
 * with `level.continent` only as a fallback.
 *
 * "NOTHING GROWS HERE" IS AN ANSWER
 * Several environments map to `none`, and that is the correct output, not a gap
 * to fill: an ice shelf, a salt flat and an Antarctic snow ridge have no
 * vegetation, and rendering a bare ridge there is both accurate and more
 * dramatic than a hedge of imported conifers. Density is deliberately low across
 * the dry biomes for the same reason — a savanna is a few trees in a lot of
 * grass, and drawing it as a forest teaches the wrong thing about the place.
 *
 * SILHOUETTES, NOT MODELS
 * Every species is a handful of flat triangles read at 90-470 units, where a
 * tree is 20-40 px tall. At that size the only thing that survives is the
 * OUTLINE: a conifer's stepped cone, an acacia's flat-topped umbrella on a bare
 * trunk, a palm's splayed fronds, a broadleaf's round mass, a scrub's low dome.
 * Those five outlines are instantly separable at a glance, which is the whole
 * job — and it is the same choice the 2D reference makes with its flat,
 * outline-free `s_tree` and `s_treeline` sprites (ART_BRIEF 1.4).
 */

export type FloraSpecies = "conifer" | "broadleaf" | "acacia" | "palm" | "scrub" | "none";

export interface FloraProfile {
  species: FloraSpecies;
  /** Multiplier on the band's authored density. 0 means nothing is drawn. */
  density: number;
  /** Multiplier on the band's authored height range. */
  heightScale: number;
  /** Silhouette width as a fraction of its height. */
  aspect: number;
  /**
   * True when the ridge the band stands on should read as bare earth or rock
   * rather than as canopy — deserts, steppe, salt flats, ice.
   */
  bare: boolean;
}

const P = (
  species: FloraSpecies,
  density: number,
  heightScale = 1,
  aspect = 0.5,
  bare = false,
): FloraProfile => ({ species, density, heightScale, aspect, bare });

const CONIFER = (d: number, h = 1) => P("conifer", d, h, 0.5);
const BROADLEAF = (d: number, h = 1) => P("broadleaf", d, h, 0.85);
const ACACIA = (d: number, h = 1) => P("acacia", d, h, 1.25, true);
const PALM = (d: number, h = 1) => P("palm", d, h, 1.05, true);
const SCRUB = (d: number, h = 1) => P("scrub", d, h, 1.5, true);
const NONE = P("none", 0, 1, 1, true);

/**
 * Environment string -> what actually grows there. Keys are the exact authored
 * strings in `levels.ts` (lowercased); anything unlisted falls through to the
 * continent default below.
 */
const BY_ENVIRONMENT: Record<string, FloraProfile> = {
  // --- Africa -------------------------------------------------------------
  // Sparse flat-crowned acacia over grass. Density is the teaching detail here:
  // savanna is scattered trees, not woodland.
  savanna: ACACIA(0.3, 0.95),
  "desert edge": ACACIA(0.14, 0.8),
  rainforest: BROADLEAF(1.15, 1.15),
  "highland valley": BROADLEAF(0.6, 0.9),
  // Nile delta date palms.
  delta: PALM(0.5, 1.0),

  // --- Asia — deliberately NOT treated as one biome ------------------------
  "mountain pass": CONIFER(0.75, 0.95),
  "bamboo hills": BROADLEAF(1.1, 1.2),
  "river plain": BROADLEAF(0.5, 0.9),
  steppe: SCRUB(0.22, 0.55),
  "tropical island": PALM(0.7, 1.0),

  // --- Europe -------------------------------------------------------------
  "alpine meadow": CONIFER(0.65, 0.9),
  "river city": BROADLEAF(0.45, 0.85),
  "coastal links": SCRUB(0.3, 0.5),
  "forest hill": CONIFER(1.15, 1.05),
  "castle valley": BROADLEAF(0.75, 0.95),

  // --- North America ------------------------------------------------------
  "rocky mountains": CONIFER(1.05, 1.05),
  "canyon rim": SCRUB(0.18, 0.5),
  prairie: SCRUB(0.2, 0.45),
  // Pacific Northwest temperate rainforest really is conifer — and huge.
  "rainforest coast": CONIFER(1.2, 1.2),
  "urban park": BROADLEAF(0.5, 0.9),

  // --- South America ------------------------------------------------------
  "amazon rainforest": BROADLEAF(1.25, 1.2),
  "andes slope": CONIFER(0.4, 0.7),
  "grassland pampas": SCRUB(0.18, 0.45),
  "salt flat": NONE,
  "coastal cliff": SCRUB(0.3, 0.55),

  // --- Oceania ------------------------------------------------------------
  "coral coast": PALM(0.55, 0.95),
  outback: SCRUB(0.16, 0.5),
  "volcanic island": PALM(0.7, 1.05),
  "rainforest ridge": BROADLEAF(1.15, 1.15),
  harbor: PALM(0.4, 0.9),

  // --- Antarctica — every environment, no exceptions ----------------------
  "ice shelf": NONE,
  "research station": NONE,
  "glacier valley": NONE,
  "snow ridge": NONE,
  "sea ice": NONE,
};

const BY_CONTINENT: Record<string, FloraProfile> = {
  africa: ACACIA(0.28, 0.9),
  asia: BROADLEAF(0.6, 0.95),
  europe: CONIFER(0.85),
  "north-america": CONIFER(0.85),
  northamerica: CONIFER(0.85),
  "south-america": BROADLEAF(0.9, 1.05),
  southamerica: BROADLEAF(0.9, 1.05),
  oceania: PALM(0.55, 0.95),
  antarctica: NONE,
};

export function floraFor(continent: string, environment: string): FloraProfile {
  const byEnv = BY_ENVIRONMENT[environment.trim().toLowerCase()];
  if (byEnv) return byEnv;
  return BY_CONTINENT[continent.trim().toLowerCase()] ?? CONIFER(0.8);
}

/* ======================================================== silhouettes === */

/** Emit one triangle in coordinates local to the plant's base, y up. */
export type TriSink = (
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
) => void;

function fan(
  tri: TriSink,
  cx: number, cy: number,
  rx: number, ry: number,
  a0: number, a1: number,
  segments: number,
  rand: () => number,
  jitter: number,
): void {
  let px = cx + Math.cos(a0) * rx;
  let py = cy + Math.sin(a0) * ry;
  for (let i = 1; i <= segments; i += 1) {
    const a = a0 + ((a1 - a0) * i) / segments;
    const j = 1 + (rand() - 0.5) * jitter;
    const nx = cx + Math.cos(a) * rx * j;
    const ny = cy + Math.sin(a) * ry * j;
    tri(cx, cy, px, py, nx, ny);
    px = nx;
    py = ny;
  }
}

function quad(
  tri: TriSink,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
  dx: number, dy: number,
): void {
  tri(ax, ay, bx, by, cx, cy);
  tri(ax, ay, cx, cy, dx, dy);
}

/**
 * Write one plant's silhouette into `tri`, in local coordinates: origin at the
 * base of the trunk, +y up, `h` tall and `w` wide.
 *
 * ---------------------------------------------------------------------------
 * VARIANTS — why every species has three
 * ---------------------------------------------------------------------------
 * Round 1: "Vegetation is stamped repeats in straight lines. >=3 silhouette
 * variants per type."
 *
 * The per-plant `rand()` jitter that was already here moves vertices; it does
 * not change the SHAPE. At 20-40 px tall a jittered vertex is sub-pixel and the
 * eye correctly reports a row of identical stamps — which is the single most
 * reliable way to make procedural content look procedural.
 *
 * `variant` selects between genuinely different outlines: a spire against a
 * broad skirt, a round crown against a twin-lobed one, a flat umbrella against a
 * two-tier one. Three is the number where a treeline stops reading as a repeat,
 * and it is also all that survives at this apparent size — a fourth would be
 * distinguishable only in a screenshot nobody is looking at.
 */
export function emitFlora(
  species: FloraSpecies,
  h: number,
  w: number,
  rand: () => number,
  tri: TriSink,
  variant = 0,
): void {
  const v = ((variant % 3) + 3) % 3;
  switch (species) {
    case "conifer": {
      // Stacked tapering tiers, overlapping generously so the profile is one
      // stepped cone rather than several separate darts — at 20 px tall,
      // separated darts read as fur.
      //   0: the classic three-tier spruce
      //   1: a narrow five-tier spire, the one that breaks up a flat canopy line
      //   2: a broad two-tier fir with a wide skirt and an off-centre crown
      const tiers = v === 1 ? 5 : v === 2 ? 2 : 3;
      const taper = v === 1 ? 0.34 : v === 2 ? 0.62 : 0.5;
      const width = w * (v === 1 ? 0.66 : v === 2 ? 1.24 : 1);
      const skew = v === 2 ? (rand() - 0.5) * width * 0.22 : 0;
      for (let t = 0; t < tiers; t += 1) {
        const t0 = t / tiers;
        const t1 = Math.min((t + 1.55) / tiers, 1);
        const y0 = h * t0 * 0.72;
        const y1 = h * t1;
        const half = width * 0.5 * (1 - t0 * taper);
        tri(-half, y0, half, y0, skew * t0, y1);
      }
      const tw = width * 0.09;
      quad(tri, -tw, -h * 0.06, tw, -h * 0.06, tw, h * 0.2, -tw, h * 0.2);
      break;
    }

    case "acacia": {
      // The signature is the silhouette, not the leaves: a bare trunk holding a
      // WIDE FLAT TOP. Anyone who has seen a photograph of a savanna reads it
      // instantly, and it cannot be mistaken for a conifer at any size.
      //   0: the classic wide umbrella
      //   1: a young tree — taller bare trunk, small tight crown
      //   2: a mature double-tier crown, the widest of the three
      const crownY = v === 1 ? 0.72 : 0.55;
      const spread = w * (v === 1 ? 0.66 : v === 2 ? 1.15 : 1);
      const lean = (rand() - 0.5) * 0.16 * spread;
      const tw = h * 0.05;
      quad(tri, -tw, 0, tw, 0, lean + tw * 0.7, h * (crownY + 0.05), lean - tw * 0.7, h * (crownY + 0.05));
      const cx = lean;
      // Umbrella: narrow where it meets the trunk, widest at the crown.
      quad(
        tri,
        cx - spread * 0.17, h * crownY,
        cx + spread * 0.17, h * crownY,
        cx + spread * 0.5, h * 0.87,
        cx - spread * 0.5, h * 0.87,
      );
      tri(cx - spread * 0.45, h * 0.87, cx + spread * 0.45, h * 0.87, cx + (rand() - 0.5) * spread * 0.2, h);
      tri(cx - spread * 0.5, h * 0.86, cx - spread * 0.62, h * 0.8, cx - spread * 0.28, h * 0.92);
      tri(cx + spread * 0.5, h * 0.86, cx + spread * 0.28, h * 0.92, cx + spread * 0.62, h * 0.8);
      if (v === 2) {
        // A second, lower and narrower tier — the layered look an old acacia has.
        quad(
          tri,
          cx - spread * 0.36, h * 0.46,
          cx + spread * 0.36, h * 0.46,
          cx + spread * 0.3, h * 0.6,
          cx - spread * 0.3, h * 0.6,
        );
      }
      break;
    }

    case "palm": {
      const bend = (rand() - 0.5) * 0.34 * w;
      const tw = h * 0.045;
      const midX = bend * 0.35;
      quad(tri, -tw, 0, tw, 0, midX + tw * 0.85, h * 0.34, midX - tw * 0.85, h * 0.34);
      quad(
        tri,
        midX - tw * 0.85, h * 0.34,
        midX + tw * 0.85, h * 0.34,
        bend + tw * 0.7, h * 0.62,
        bend - tw * 0.7, h * 0.62,
      );
      const cx = bend;
      const cy = h * 0.62;
      // 0: six fronds, the standard. 1: four long ones, a young coconut.
      // 2: nine short ones, a squat date palm.
      const fronds = v === 1 ? 4 : v === 2 ? 9 : 6;
      for (let i = 0; i < fronds; i += 1) {
        const a = Math.PI * (0.92 - (i / (fronds - 1)) * 0.84) + (rand() - 0.5) * 0.14;
        const reach = (v === 1 ? 1.05 : v === 2 ? 0.7 : 0.82) + rand() * 0.24;
        // Outer fronds droop: the arc is what makes a palm a palm. Kept modest —
        // long thin drooping spikes stop reading as a crown and start reading as
        // a spider once the whole plant is 30 px tall.
        const droop = h * 0.11 * Math.pow(Math.abs(Math.cos(a)), 1.4);
        const tx = cx + Math.cos(a) * w * 0.5 * reach;
        const ty = cy + Math.sin(a) * h * 0.26 * reach - droop;
        tri(cx - w * 0.075, cy - h * 0.03, cx + w * 0.075, cy + h * 0.05, tx, ty);
      }
      break;
    }

    case "broadleaf": {
      const tw = h * 0.075;
      if (v === 1) {
        // Tall oval: a higher, narrower crown on a longer trunk.
        quad(tri, -tw, 0, tw, 0, tw * 0.8, h * 0.5, -tw * 0.8, h * 0.5);
        fan(tri, 0, h * 0.74, w * 0.38, h * 0.3, 0, Math.PI * 2, 8, rand, 0.26);
      } else if (v === 2) {
        // Twin-lobed: two overlapping crowns at different heights, which is what
        // most mature broadleaves actually look like in silhouette.
        quad(tri, -tw, 0, tw, 0, tw * 0.8, h * 0.36, -tw * 0.8, h * 0.36);
        fan(tri, -w * 0.16, h * 0.6, w * 0.36, h * 0.26, 0, Math.PI * 2, 7, rand, 0.32);
        fan(tri, w * 0.18, h * 0.74, w * 0.34, h * 0.28, 0, Math.PI * 2, 7, rand, 0.32);
      } else {
        quad(tri, -tw, 0, tw, 0, tw * 0.8, h * 0.38, -tw * 0.8, h * 0.38);
        fan(tri, 0, h * 0.68, w * 0.5, h * 0.36, 0, Math.PI * 2, 8, rand, 0.3);
      }
      break;
    }

    case "scrub": {
      if (v === 1) {
        // Two overlapping mounds — a clump rather than a single bush.
        fan(tri, -w * 0.18, 0, w * 0.36, h * 0.85, 0, Math.PI, 4, rand, 0.3);
        fan(tri, w * 0.2, 0, w * 0.32, h, 0, Math.PI, 4, rand, 0.3);
      } else if (v === 2) {
        // Low, wide and spiky: the dry-country silhouette.
        fan(tri, 0, 0, w * 0.6, h * 0.62, 0, Math.PI, 5, rand, 0.42);
        tri(-w * 0.12, h * 0.5, w * 0.12, h * 0.5, (rand() - 0.5) * w * 0.3, h);
      } else {
        fan(tri, 0, 0, w * 0.5, h, 0, Math.PI, 5, rand, 0.34);
      }
      break;
    }

    case "none":
    default:
      break;
  }
}
