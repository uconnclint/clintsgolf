/**
 * landmark-models.ts — procedural low-poly models for the geography set pieces.
 *
 * OWNER: props workstream.
 *
 * `level.props` is `{ x, name, scale }` and the names ARE the curriculum: the
 * Great Wall, Victoria Falls, Table Mountain, Uluru, Machu Picchu, the baobab
 * grove. 93 distinct names appear across the 140 holes — 72 named landmarks plus
 * 21 ambient landform names that fill the middle ground.
 *
 * DESIGN RULES
 *  - Author in LOCAL space: base at y = 0, model roughly 1.0 tall, ±0.8 wide.
 *    The layer supplies the placement matrix and the aerial-perspective tint.
 *  - Bold silhouette over detail. These sit 10–50 units behind the play plane on
 *    a 20-degree lens; anything finer than about 1/40th of the model height is
 *    invisible and just costs triangles.
 *  - A good generic silhouette beats a bad specific one. The resolver falls
 *    through named -> category -> landform, and every branch produces something
 *    that looks like somewhere.
 *  - Nothing here is traced from, or derived from, any reference art.
 */
import * as THREE from "three";
import type { Biome, PropColors } from "./props-palette";
import { bell, mixHex, ridgeTriangles, shade, type PropSink } from "./props-shared";

export interface LandmarkContext {
  sink: PropSink;
  colors: PropColors;
  biome: Biome;
  rng: () => number;
  /** True for the 21 ambient landform names — quieter, further back. */
  ambient: boolean;
}

export type LandmarkBuilder = (c: LandmarkContext) => void;

export interface LandmarkSpec {
  build: LandmarkBuilder;
  /** World units behind the play plane. Drives parallax and haze. */
  depth: number;
  /** Multiplier on the authored 180 px * scale height. Mountains want to be big. */
  boost?: number;
  /** Set when the model already reads as terrain and needs no ground plate. */
  landform?: boolean;
}

/* --------------------------------------------------------------- primitives */

/** A soft undulating landmass. The backbone of two thirds of these models. */
function landMass(
  c: LandmarkContext,
  cx: number,
  width: number,
  height: number,
  color: number,
  z: number,
  depth: number,
  jag = 0.18,
  drop = 1.4,
): void {
  const n = 13;
  const heights: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const t = i / (n - 1);
    // Exponent above 1 gives a rounded crown. The first pass used 0.85, which
    // is a *flatter* than sinusoidal profile: every hill came out as a green
    // table with a visible top plane, which is the single most tell-tale sign
    // of a procedurally generated landscape.
    heights.push(height * (bell(t, 1.55) * (1 - jag) + jag * (0.35 + c.rng() * 0.75) * bell(t, 0.9)));
  }
  const geometry = ridgeTriangles(heights, width, depth, drop);
  c.sink.solid.addTriangles(geometry, color, new THREE.Matrix4().makeTranslation(cx, 0, z));
}

/** A single peak. `snow` above `snowLine` (0..1 of height). */
function peak(
  c: LandmarkContext,
  cx: number,
  width: number,
  height: number,
  z: number,
  rock: number,
  snow: number | null,
  snowLine = 0.62,
): void {
  c.sink.solid.add("cone5", rock, { pos: [cx, height * 0.5, z], size: [width, height, width * 0.8], rot: [0, c.rng() * 3, 0] });
  // A second, offset cone breaks the perfect symmetry that makes procedural
  // mountains look like traffic cones.
  c.sink.solid.add("cone5", shade(rock, 0.84), {
    pos: [cx + width * 0.22, height * 0.36, z - width * 0.15],
    size: [width * 0.7, height * 0.72, width * 0.55],
    rot: [0, c.rng() * 3, 0],
  });
  if (snow !== null) {
    const capH = height * (1 - snowLine);
    c.sink.solid.add("cone5", snow, {
      pos: [cx, height - capH * 0.5, z],
      size: [width * (1 - snowLine) * 1.02, capH, width * 0.8 * (1 - snowLine) * 1.02],
    });
  }
}

/** Conifer — the one species that must never appear in Africa or Antarctica. */
function conifer(c: LandmarkContext, x: number, y: number, z: number, h: number, color: number): void {
  const w = h * 0.42;
  c.sink.solid.add("cyl6", c.colors.bark, { pos: [x, y + h * 0.1, z], size: [w * 0.16, h * 0.25, w * 0.16] });
  for (let i = 0; i < 3; i += 1) {
    const t = i / 3;
    c.sink.solid.add("cone6", shade(color, 1 - i * 0.08), {
      pos: [x, y + h * (0.24 + t * 0.62) + h * 0.13, z],
      size: [w * (1 - t * 0.34), h * 0.42, w * (1 - t * 0.34)],
    });
  }
}

function broadleaf(c: LandmarkContext, x: number, y: number, z: number, h: number, color: number): void {
  c.sink.solid.add("cyl6", c.colors.bark, { pos: [x, y + h * 0.22, z], size: [h * 0.09, h * 0.45, h * 0.09] });
  c.sink.smooth.add("blob", color, { pos: [x, y + h * 0.66, z], size: [h * 0.78, h * 0.62, h * 0.7] });
  c.sink.smooth.add("blob", shade(color, 1.14), { pos: [x - h * 0.16, y + h * 0.78, z + h * 0.12], size: [h * 0.46, h * 0.4, h * 0.42] });
}

function palm(c: LandmarkContext, x: number, y: number, z: number, h: number, color: number): void {
  const lean = (c.rng() - 0.5) * 0.3;
  c.sink.smooth.add("cyl6", shade(c.colors.bark, 1.2), {
    pos: [x + lean * h * 0.3, y + h * 0.42, z],
    size: [h * 0.075, h * 0.85, h * 0.075],
    rot: [0, 0, lean],
  });
  const top = [x + lean * h * 0.62, y + h * 0.84, z] as [number, number, number];
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + c.rng() * 0.3;
    c.sink.smooth.add("blob", shade(color, 0.9 + (i % 2) * 0.2), {
      pos: [top[0] + Math.cos(a) * h * 0.24, top[1] - 0.03 * h, top[2] + Math.sin(a) * h * 0.2],
      size: [h * 0.4, h * 0.07, h * 0.16],
      rot: [0, -a, -0.35],
    });
  }
  c.sink.smooth.add("blob", shade(color, 0.8), { pos: top, size: [h * 0.12, h * 0.1, h * 0.12] });
}

function acacia(c: LandmarkContext, x: number, y: number, z: number, h: number, color: number): void {
  c.sink.solid.add("cyl6", c.colors.bark, { pos: [x, y + h * 0.3, z], size: [h * 0.08, h * 0.62, h * 0.08] });
  c.sink.solid.add("cyl6", c.colors.bark, { pos: [x - h * 0.1, y + h * 0.5, z], size: [h * 0.05, h * 0.4, h * 0.05], rot: [0, 0, 0.4] });
  // The flat-topped crown is the whole point of an acacia silhouette.
  c.sink.smooth.add("blob", color, { pos: [x, y + h * 0.76, z], size: [h * 1.1, h * 0.24, h * 0.8] });
  c.sink.smooth.add("blob", shade(color, 1.16), { pos: [x + h * 0.14, y + h * 0.84, z + h * 0.1], size: [h * 0.6, h * 0.14, h * 0.44] });
}

function baobab(c: LandmarkContext, x: number, y: number, z: number, h: number, colors: PropColors): void {
  c.sink.smooth.add("cyl8", shade(colors.bark, 1.25), { pos: [x, y + h * 0.3, z], size: [h * 0.36, h * 0.62, h * 0.32] });
  c.sink.smooth.add("cyl8", shade(colors.bark, 1.1), { pos: [x, y + h * 0.6, z], size: [h * 0.22, h * 0.22, h * 0.2] });
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    c.sink.solid.add("cyl6", shade(colors.bark, 1.15), {
      pos: [x + Math.cos(a) * h * 0.16, y + h * 0.76, z + Math.sin(a) * h * 0.12],
      size: [h * 0.06, h * 0.3, h * 0.06],
      rot: [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.6],
    });
  }
  c.sink.smooth.add("blob", shade(colors.leafDark, 1.05), { pos: [x, y + h * 0.9, z], size: [h * 0.72, h * 0.2, h * 0.5] });
}

function bamboo(c: LandmarkContext, x: number, y: number, z: number, h: number): void {
  for (let i = 0; i < 5; i += 1) {
    const px = x + (i - 2) * h * 0.08 + (c.rng() - 0.5) * h * 0.05;
    const ph = h * (0.7 + c.rng() * 0.4);
    c.sink.smooth.add("cyl6", shade(0x9ec24f, 0.85 + c.rng() * 0.35), {
      pos: [px, y + ph * 0.5, z + (c.rng() - 0.5) * h * 0.2],
      size: [h * 0.035, ph, h * 0.035],
      rot: [0, 0, (c.rng() - 0.5) * 0.14],
    });
    c.sink.smooth.add("blob", 0x74a744, { pos: [px, y + ph * 0.92, z], size: [h * 0.24, h * 0.07, h * 0.12], rot: [0, c.rng() * 3, 0.2] });
  }
}

function hut(c: LandmarkContext, x: number, y: number, z: number, h: number, wall: number, roof: number): void {
  c.sink.solid.add("box", wall, { pos: [x, y + h * 0.3, z], size: [h * 0.9, h * 0.6, h * 0.75] });
  c.sink.solid.add("prism", roof, { pos: [x, y + h * 0.78, z], size: [h * 1.06, h * 0.42, h * 0.9], rot: [Math.PI * 0.5, Math.PI * 0.5, 0] });
}

/** A sheet of falling water plus its plunge basin and mist. */
function waterfall(c: LandmarkContext, cx: number, width: number, top: number, bottom: number, z: number): void {
  const { colors, sink } = c;
  sink.glow.add("box", mixHex(colors.water, colors.foam, 0.55), {
    pos: [cx, (top + bottom) * 0.5, z],
    size: [width, top - bottom, 0.06],
  });
  sink.glow.add("box", colors.foam, { pos: [cx, top - (top - bottom) * 0.06, z + 0.03], size: [width * 1.04, (top - bottom) * 0.12, 0.06] });
  for (let i = 0; i < 5; i += 1) {
    sink.glow.add("box", shade(colors.foam, 0.94), {
      pos: [cx + (c.rng() - 0.5) * width * 0.8, bottom + (top - bottom) * c.rng() * 0.9, z + 0.05],
      size: [width * 0.08, (top - bottom) * 0.5, 0.04],
    });
  }
  // Mist at the base — smooth blobs so they stay soft against the hard cliff.
  for (let i = 0; i < 6; i += 1) {
    const s = width * (0.4 + c.rng() * 0.5);
    sink.smooth.add("blob", 0xf2fbff, {
      pos: [cx + (c.rng() - 0.5) * width * 1.5, bottom + c.rng() * (top - bottom) * 0.22, z + 0.1 + c.rng() * 0.2],
      size: [s, s * 0.6, s * 0.7],
    });
  }
  sink.glow.add("cyl12", shade(colors.water, 1.1), { pos: [cx, bottom + 0.006, z + width * 0.5], size: [width * 2.4, 0.012, width * 1.4] });
}

/**
 * Solid mass reaching down below a model's base.
 *
 * Landmarks sit behind the terrain slab where there is no ground, and honest
 * perspective puts them slightly ABOVE the fairway line, so anything with a flat
 * footprint (a lagoon, a salt pan) would otherwise show open sky underneath it.
 */
function basePad(c: LandmarkContext, cx: number, width: number, z: number, depth: number, color: number, drop = 2.4): void {
  c.sink.solid.add("box", color, { pos: [cx, -drop * 0.5, z], size: [width, drop, depth] });
}

/** Turquoise shallows fading to deep water — used by every coast and lagoon. */
function lagoon(c: LandmarkContext, cx: number, width: number, y: number, z: number, depth: number): void {
  const { colors, sink } = c;
  basePad(c, cx, width * 1.05, z - depth * 0.2, depth * 2.2, shade(mixHex(colors.water, colors.soil, 0.55), 0.7));
  sink.glow.add("box", mixHex(colors.water, colors.foam, 0.45), { pos: [cx, y, z], size: [width, 0.01, depth * 0.5] });
  sink.glow.add("box", colors.water, { pos: [cx, y - 0.004, z - depth * 0.42], size: [width * 1.1, 0.01, depth * 0.7] });
  sink.glow.add("box", shade(colors.water, 0.7), { pos: [cx, y - 0.008, z - depth * 0.9], size: [width * 1.2, 0.01, depth * 0.7] });
  for (let i = 0; i < 4; i += 1) {
    sink.glow.add("box", colors.foam, {
      pos: [cx + (c.rng() - 0.5) * width * 0.8, y + 0.004, z + depth * (0.1 + c.rng() * 0.2)],
      size: [width * (0.15 + c.rng() * 0.2), 0.008, depth * 0.03],
    });
  }
}

/* -------------------------------------------------------------- landform set */

const hillsOf = (leafShift: number, treeSpecies: "conifer" | "broadleaf" | "acacia" | "none", density: number): LandmarkBuilder =>
  (c) => {
    const { colors } = c;
    const base = mixHex(colors.mid, colors.leafDark, leafShift);
    // Three overlapping ridges with a full stop of value between them. The
    // backdrop's distant plain is a flat mid-green, so hills within half a stop
    // of it simply disappear — the separation IS the model.
    landMass(c, 0, 2.6, 0.62, shade(base, 0.7), -0.7, 1.5, 0.3, 2.2);
    landMass(c, -0.25, 2.2, 1.0, shade(base, 0.95), 0.2, 1.2, 0.24, 2.2);
    landMass(c, 0.7, 1.5, 0.72, shade(base, 1.24), 0.7, 0.9, 0.3, 2.2);
    if (treeSpecies === "none") return;
    const count = Math.round(10 * density);
    for (let i = 0; i < count; i += 1) {
      const x = -1.05 + c.rng() * 2.1;
      const h = 0.2 + c.rng() * 0.14;
      const y = 0.32 + bell((x + 1.1) / 2.2, 0.8) * 0.42;
      const z = 0.2 + c.rng() * 0.8;
      const leaf = shade(colors.leaf, 0.85 + c.rng() * 0.35);
      if (treeSpecies === "conifer") conifer(c, x, y, z, h, leaf);
      else if (treeSpecies === "acacia") acacia(c, x, y, z, h * 0.9, leaf);
      else broadleaf(c, x, y, z, h, leaf);
    }
  };

const peaksOf = (snowy: boolean, jagged: number): LandmarkBuilder =>
  (c) => {
    const { colors } = c;
    const rock = mixHex(colors.rock, colors.distant, 0.45);
    const snow = snowy ? shade(colors.snow, 0.98) : null;
    peak(c, -0.8, 1.1, 0.72 * jagged, -1.2, shade(rock, 0.86), snow, 0.72);
    peak(c, 0.55, 1.3, 0.86 * jagged, -0.8, shade(rock, 0.92), snow, 0.66);
    peak(c, -0.1, 1.5, 1.0 * jagged, 0, rock, snow, 0.6);
    landMass(c, 0, 3.0, 0.26, shade(rock, 1.06), 0.55, 1.2, 0.4, 2.4);
  };

const mesaOf = (): LandmarkBuilder => (c) => {
  const { colors } = c;
  const strata = [
    shade(colors.rockDark, 1.0),
    mixHex(colors.rock, colors.accent, 0.16),
    shade(colors.rock, 1.15),
    mixHex(colors.rockLight, colors.sand, 0.4),
    shade(colors.rockLight, 1.08),
  ];
  const butte = (cx: number, w: number, h: number, z: number) => {
    const layers = 5;
    for (let i = 0; i < layers; i += 1) {
      const t = i / layers;
      const lw = w * (1 - t * 0.14);
      c.sink.solid.add("box", strata[i % strata.length], {
        pos: [cx, h * (t + 0.5 / layers), z],
        size: [lw, h / layers, lw * 0.7],
      });
    }
    c.sink.solid.add("box", shade(strata[4], 1.06), { pos: [cx, h * 1.01, z], size: [w * 0.88, h * 0.04, w * 0.62] });
  };
  butte(-0.85, 1.05, 0.7, -1.1);
  butte(0.75, 0.9, 0.82, -0.5);
  butte(-0.05, 1.35, 1.0, 0.1);
  landMass(c, 0, 3.2, 0.2, shade(colors.rockDark, 1.1), 0.8, 1.2, 0.35, 2.4);
};

const dunesOf = (): LandmarkBuilder => (c) => {
  const { colors } = c;
  const sand = colors.sand;
  for (let i = 0; i < 5; i += 1) {
    const t = i / 4;
    const w = 1.6 + c.rng() * 1.3;
    landMass(
      c,
      -1.1 + t * 2.2 + (c.rng() - 0.5) * 0.4,
      w,
      0.42 + c.rng() * 0.55,
      shade(sand, 0.82 + t * 0.28),
      -1.4 + t * 1.6,
      1.1,
      0.1,
      2.0,
    );
  }
  // A crisp lit crest along the nearest dune is what makes sand read as sand.
  landMass(c, 0.15, 2.4, 0.62, shade(sand, 1.18), 0.55, 0.5, 0.06, 1.8);
};

/* --------------------------------------------------------------- landmarks */

const pyramidsGiza: LandmarkBuilder = (c) => {
  const stone = mixHex(0xd9ac63, c.colors.sand, 0.3);
  const one = (cx: number, w: number, h: number, z: number, tone: number) => {
    c.sink.solid.add("pyr4", shade(stone, tone), { pos: [cx, h * 0.5, z], size: [w, h, w] });
    c.sink.solid.add("pyr4", shade(stone, tone * 1.16), { pos: [cx, h * 0.86, z], size: [w * 0.3, h * 0.3, w * 0.3] });
  };
  one(-0.62, 0.95, 0.72, -0.5, 0.9);
  one(0.62, 0.8, 0.6, -0.9, 0.82);
  one(0.02, 1.3, 1.0, 0.1, 1.0);
  // Causeway and a low mastaba row give the group a settlement, not three cones.
  c.sink.solid.add("box", shade(stone, 0.86), { pos: [0.02, 0.045, 0.95], size: [0.28, 0.09, 1.4] });
  for (let i = 0; i < 3; i += 1) {
    c.sink.solid.add("box", shade(stone, 0.8), { pos: [-1.1 + i * 0.22, 0.06, 0.7], size: [0.18, 0.12, 0.24] });
  }
  landMass(c, 0, 3.2, 0.14, shade(c.colors.sand, 0.92), 0.9, 1.4, 0.2, 2.0);
};

const greatWall: LandmarkBuilder = (c) => {
  const { colors } = c;
  const stone = mixHex(colors.masonry, colors.rock, 0.4);
  landMass(c, -0.6, 2.2, 0.5, shade(colors.mid, 0.9), -0.6, 1.6, 0.3, 2.0);
  landMass(c, 0.8, 1.8, 0.72, shade(colors.mid, 1.05), 0.1, 1.2, 0.25, 2.0);
  // The wall runs the ridge in segments, each stepped up to the next.
  const segments = 7;
  for (let i = 0; i < segments; i += 1) {
    const t = i / (segments - 1);
    const x = -1.15 + t * 2.3;
    const y = 0.2 + bell(t * 0.8 + 0.1, 0.7) * 0.42;
    const h = 0.2;
    c.sink.solid.add("box", shade(stone, 0.92 + (i % 2) * 0.12), { pos: [x, y + h * 0.5, 0.2], size: [2.3 / segments + 0.02, h, 0.34] });
    c.sink.solid.add("box", shade(stone, 1.14), { pos: [x, y + h, 0.2], size: [2.3 / segments + 0.04, h * 0.16, 0.4] });
    // Merlons.
    for (let k = 0; k < 3; k += 1) {
      c.sink.solid.add("box", shade(stone, 1.2), {
        pos: [x - 0.1 + k * 0.1, y + h + 0.035, 0.38],
        size: [0.05, 0.07, 0.05],
      });
    }
    if (i === 1 || i === 4) {
      c.sink.solid.add("box", shade(stone, 1.05), { pos: [x, y + 0.19, 0.2], size: [0.24, 0.38, 0.42] });
      c.sink.solid.add("prism", 0x6b4a3a, { pos: [x, y + 0.42, 0.2], size: [0.32, 0.14, 0.5], rot: [Math.PI * 0.5, Math.PI * 0.5, 0] });
    }
  }
};

const eiffel: LandmarkBuilder = (c) => {
  const iron = mixHex(0x8f7f66, c.colors.metalDark, 0.35);
  // Four splayed legs, an arch, then a tapering lattice column.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      c.sink.solid.add("box", iron, {
        pos: [sx * 0.2, 0.19, sz * 0.16],
        size: [0.07, 0.44, 0.07],
        rot: [sz * 0.28, 0, -sx * 0.34],
      });
    }
  }
  c.sink.solid.add("box", iron, { pos: [0, 0.36, 0], size: [0.66, 0.05, 0.5] });
  c.sink.solid.add("box", shade(iron, 1.12), { pos: [0, 0.4, 0], size: [0.58, 0.035, 0.44] });
  const stages = 6;
  for (let i = 0; i < stages; i += 1) {
    const t = i / stages;
    const w = 0.34 * (1 - t * 0.82) + 0.03;
    const y = 0.4 + t * 0.46;
    c.sink.solid.add("box", shade(iron, 0.9 + t * 0.3), { pos: [0, y + 0.04, 0], size: [w, 0.09, w * 0.8] });
    for (const sx of [-1, 1]) {
      c.sink.solid.add("box", shade(iron, 0.86), { pos: [sx * w * 0.42, y + 0.04, 0], size: [0.035, 0.1, w * 0.8] });
    }
  }
  c.sink.solid.add("box", shade(iron, 1.1), { pos: [0, 0.9, 0], size: [0.09, 0.1, 0.09] });
  c.sink.solid.add("cyl6", shade(iron, 1.2), { pos: [0, 0.98, 0], size: [0.02, 0.12, 0.02] });
  // Formal gardens below, which is most of why the tower reads as Paris.
  landMass(c, 0, 2.6, 0.06, shade(c.colors.leaf, 0.9), 0.7, 1.4, 0.05, 1.6);
  for (let i = 0; i < 6; i += 1) broadleaf(c, -1.0 + i * 0.4, 0.06, 0.9, 0.14, shade(c.colors.leafDark, 1.1));
};

const colosseum: LandmarkBuilder = (c) => {
  const stone = mixHex(c.colors.masonry, 0xd9c9a4, 0.5);
  const rings = 3;
  const segs = 18;
  for (let r = 0; r < rings; r += 1) {
    const y = 0.14 + r * 0.26;
    for (let i = 0; i < segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      // Ruin the far-right quarter: an intact ring reads as a gasometer.
      const ruined = a > Math.PI * 0.15 && a < Math.PI * 0.75 && r > (a > Math.PI * 0.35 ? 0 : 1);
      if (ruined) continue;
      const px = Math.cos(a) * 0.72;
      const pz = Math.sin(a) * 0.5;
      c.sink.solid.add("box", shade(stone, 0.88 + (i % 3) * 0.09 + r * 0.05), {
        pos: [px, y, pz],
        size: [0.14, 0.26, 0.12],
        rot: [0, -a, 0],
      });
      c.sink.solid.add("box", shade(stone, 0.62), { pos: [px * 0.96, y - 0.02, pz * 0.96], size: [0.07, 0.16, 0.14], rot: [0, -a, 0] });
    }
  }
  c.sink.solid.add("cyl12", shade(stone, 0.8), { pos: [0, 0.06, 0], size: [1.5, 0.12, 1.06] });
  c.sink.solid.add("cyl12", shade(c.colors.soil, 1.1), { pos: [0, 0.11, 0], size: [1.05, 0.03, 0.74] });
  for (let i = 0; i < 4; i += 1) conifer(c, -1.15 + i * 0.16, 0.02, 0.6, 0.18, shade(c.colors.leafDark, 1.05));
};

const bigBen: LandmarkBuilder = (c) => {
  const stone = mixHex(c.colors.masonry, 0xcbb489, 0.45);
  c.sink.solid.add("box", shade(stone, 0.9), { pos: [0, 0.34, 0], size: [0.3, 0.68, 0.3] });
  for (let i = 0; i < 5; i += 1) {
    c.sink.solid.add("box", shade(stone, 1.06), { pos: [0, 0.1 + i * 0.13, 0], size: [0.33, 0.02, 0.33] });
  }
  c.sink.solid.add("box", shade(stone, 1.1), { pos: [0, 0.74, 0], size: [0.36, 0.16, 0.36] });
  for (const [dx, dz] of [[0, 0.19], [0.19, 0], [-0.19, 0]] as const) {
    c.sink.smooth.add("cyl12", 0xf6efd8, { pos: [dx, 0.74, dz], size: [0.13, 0.02, 0.13], rot: [dz === 0 ? 0 : Math.PI * 0.5, 0, dz === 0 ? Math.PI * 0.5 : 0] });
  }
  c.sink.solid.add("box", shade(stone, 0.96), { pos: [0, 0.84, 0], size: [0.3, 0.06, 0.3] });
  c.sink.solid.add("pyr4", 0x5c6b5a, { pos: [0, 0.94, 0], size: [0.3, 0.18, 0.3] });
  c.sink.solid.add("cyl6", c.colors.gold, { pos: [0, 1.03, 0], size: [0.02, 0.06, 0.02] });
  // The Palace wing beside it, and the river in front.
  c.sink.solid.add("box", shade(stone, 0.86), { pos: [-0.7, 0.2, 0], size: [0.9, 0.4, 0.34] });
  for (let i = 0; i < 5; i += 1) {
    c.sink.solid.add("box", shade(stone, 1.0), { pos: [-1.06 + i * 0.18, 0.44, 0], size: [0.07, 0.1, 0.28] });
  }
  lagoon(c, -0.2, 3.0, 0.01, 1.2, 0.9);
};

const windmillsBuilder: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.2, 0.1, shade(colors.leaf, 0.92), 0.5, 1.8, 0.06, 1.6);
  const mill = (cx: number, s: number, z: number) => {
    c.sink.solid.add("cyl8", shade(0xa8845c, 0.95), { pos: [cx, 0.3 * s, z], size: [0.32 * s, 0.6 * s, 0.32 * s] });
    c.sink.solid.add("cyl8", 0x6d4a30, { pos: [cx, 0.64 * s, z], size: [0.36 * s, 0.12 * s, 0.36 * s] });
    c.sink.solid.add("cone8", 0x51392a, { pos: [cx, 0.75 * s, z], size: [0.34 * s, 0.14 * s, 0.34 * s] });
    c.sink.solid.add("box", 0xefe7d6, { pos: [cx, 0.2 * s, z + 0.17 * s], size: [0.1 * s, 0.16 * s, 0.02] });
  };
  mill(-0.72, 0.9, -0.4);
  mill(0.55, 1.0, 0.1);
  // Canal + dyke.
  lagoon(c, 0, 3.2, 0.012, 1.1, 0.5);
};

const greekColumns: LandmarkBuilder = (c) => {
  const marble = mixHex(0xf1ead9, c.colors.masonry, 0.3);
  c.sink.solid.add("box", shade(marble, 0.8), { pos: [0, 0.05, 0], size: [1.5, 0.1, 0.8] });
  c.sink.solid.add("box", shade(marble, 0.9), { pos: [0, 0.13, 0], size: [1.35, 0.06, 0.7] });
  for (let i = 0; i < 7; i += 1) {
    const x = -0.56 + i * 0.187;
    const broken = i === 5;
    const h = broken ? 0.3 : 0.56;
    c.sink.smooth.add("cyl8", marble, { pos: [x, 0.16 + h * 0.5, 0.24], size: [0.09, h, 0.09] });
    if (!broken) c.sink.solid.add("box", shade(marble, 1.08), { pos: [x, 0.16 + h + 0.02, 0.24], size: [0.12, 0.04, 0.12] });
  }
  c.sink.solid.add("box", shade(marble, 1.05), { pos: [0, 0.76, 0.24], size: [1.3, 0.07, 0.2] });
  c.sink.solid.add("prism", shade(marble, 1.12), { pos: [0, 0.86, 0.24], size: [1.3, 0.2, 0.2], rot: [0, 0, 0] });
  // Fallen drums, and the sea the columns always look over.
  for (let i = 0; i < 3; i += 1) {
    c.sink.smooth.add("cyl8", shade(marble, 0.86), { pos: [0.75 + i * 0.14, 0.15, 0.5], size: [0.09, 0.12, 0.09], rot: [0, 0, Math.PI * 0.5] });
  }
  lagoon(c, 0, 3.2, 0.0, 1.1, 0.8);
};

const tajMahal: LandmarkBuilder = (c) => {
  const marble = 0xf3ecdf;
  c.sink.solid.add("box", shade(marble, 0.86), { pos: [0, 0.05, 0], size: [1.5, 0.1, 1.0] });
  c.sink.solid.add("box", marble, { pos: [0, 0.28, 0], size: [0.8, 0.36, 0.66] });
  c.sink.solid.add("box", shade(marble, 0.72), { pos: [0, 0.24, 0.34], size: [0.26, 0.32, 0.04] });
  c.sink.solid.add("box", shade(marble, 1.06), { pos: [0, 0.48, 0], size: [0.62, 0.08, 0.52] });
  c.sink.smooth.add("cyl12", marble, { pos: [0, 0.54, 0], size: [0.34, 0.08, 0.34] });
  c.sink.smooth.add("sphere", shade(marble, 1.05), { pos: [0, 0.68, 0], size: [0.42, 0.46, 0.42] });
  c.sink.smooth.add("cone8", shade(marble, 1.1), { pos: [0, 0.88, 0], size: [0.1, 0.12, 0.1] });
  c.sink.solid.add("cyl6", c.colors.gold, { pos: [0, 0.96, 0], size: [0.014, 0.08, 0.014] });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * 0.62;
      const z = sz * 0.42;
      c.sink.smooth.add("cyl8", shade(marble, 0.96), { pos: [x, 0.36, z], size: [0.09, 0.52, 0.09] });
      c.sink.smooth.add("sphere", shade(marble, 1.08), { pos: [x, 0.66, z], size: [0.13, 0.12, 0.13] });
      c.sink.smooth.add("cone8", shade(marble, 1.1), { pos: [x, 0.74, z], size: [0.05, 0.08, 0.05] });
    }
  }
  for (const sx of [-1, 1]) {
    c.sink.smooth.add("sphere", shade(marble, 0.94), { pos: [sx * 0.3, 0.56, -0.16], size: [0.2, 0.2, 0.2] });
  }
  // Reflecting pool — the framing device the building is famous for.
  c.sink.glow.add("box", mixHex(c.colors.water, 0xffffff, 0.25), { pos: [0, 0.012, 0.95], size: [0.36, 0.01, 1.5] });
  for (let i = 0; i < 4; i += 1) {
    c.sink.smooth.add("cone6", shade(c.colors.leafDark, 1.1), { pos: [-0.34 + (i % 2) * 0.68, 0.16, 0.55 + Math.floor(i / 2) * 0.6], size: [0.12, 0.3, 0.12] });
  }
};

const watArun: LandmarkBuilder = (c) => {
  const stone = mixHex(0xe6dcc4, c.colors.masonry, 0.4);
  const prang = (cx: number, s: number, z: number) => {
    c.sink.solid.add("box", shade(stone, 0.88), { pos: [cx, 0.05 * s, z], size: [0.5 * s, 0.1 * s, 0.5 * s] });
    const tiers = 5;
    for (let i = 0; i < tiers; i += 1) {
      const t = i / tiers;
      const w = 0.42 * s * (1 - t * 0.62);
      c.sink.solid.add("box", shade(stone, 0.92 + t * 0.24), { pos: [cx, (0.12 + t * 0.6) * s, z], size: [w, 0.12 * s, w] });
      c.sink.solid.add("box", c.colors.accent, { pos: [cx, (0.18 + t * 0.6) * s, z], size: [w * 1.08, 0.02 * s, w * 1.08] });
    }
    c.sink.solid.add("cone8", shade(stone, 1.22), { pos: [cx, 0.82 * s, z], size: [0.16 * s, 0.3 * s, 0.16 * s] });
    c.sink.solid.add("cyl6", c.colors.gold, { pos: [cx, 0.99 * s, z], size: [0.02 * s, 0.08 * s, 0.02 * s] });
  };
  prang(0, 1, 0);
  prang(-0.72, 0.52, -0.2);
  prang(0.72, 0.52, -0.2);
  lagoon(c, 0, 3.2, 0.0, 1.1, 0.7);
  for (let i = 0; i < 3; i += 1) palm(c, -1.2 + i * 1.2, 0.02, 0.75, 0.28, c.colors.leaf);
};

const steppeYurts: LandmarkBuilder = (c) => {
  landMass(c, 0, 3.2, 0.18, shade(c.colors.mid, 1.04), -0.4, 1.8, 0.2, 1.6);
  const yurt = (cx: number, s: number, z: number) => {
    c.sink.smooth.add("cyl12", 0xf0eadd, { pos: [cx, 0.16 * s, z], size: [0.52 * s, 0.32 * s, 0.52 * s] });
    c.sink.smooth.add("cone12", 0xe4dccb, { pos: [cx, 0.42 * s, z], size: [0.58 * s, 0.22 * s, 0.58 * s] });
    c.sink.solid.add("box", 0xb4472f, { pos: [cx, 0.13 * s, z + 0.26 * s], size: [0.12 * s, 0.2 * s, 0.02] });
    c.sink.solid.add("cyl6", 0x6f5b45, { pos: [cx, 0.55 * s, z], size: [0.05 * s, 0.06 * s, 0.05 * s] });
  };
  yurt(-0.5, 1.0, 0.2);
  yurt(0.5, 0.78, -0.1);
  yurt(0.05, 0.6, -0.5);
  for (let i = 0; i < 7; i += 1) {
    const x = -1.2 + c.rng() * 2.4;
    c.sink.solid.add("blob", shade(0x8a6f45, 0.9 + c.rng() * 0.3), { pos: [x, 0.05, 0.5 + c.rng() * 0.5], size: [0.12, 0.09, 0.1] });
  }
};

const toriiGate: LandmarkBuilder = (c) => {
  const red = 0xc9382b;
  for (const sx of [-1, 1]) {
    c.sink.smooth.add("cyl8", red, { pos: [sx * 0.42, 0.4, 0], size: [0.1, 0.8, 0.1], rot: [0, 0, sx * 0.03] });
    c.sink.solid.add("box", 0x2b2118, { pos: [sx * 0.42, 0.03, 0], size: [0.16, 0.06, 0.16] });
  }
  c.sink.solid.add("box", red, { pos: [0, 0.62, 0], size: [0.8, 0.06, 0.1] });
  c.sink.solid.add("box", 0x2b2118, { pos: [0, 0.82, 0], size: [1.16, 0.07, 0.14], rot: [0, 0, 0.02] });
  c.sink.solid.add("box", 0x2b2118, { pos: [0, 0.88, 0], size: [1.1, 0.04, 0.11] });
  c.sink.solid.add("box", red, { pos: [0, 0.72, 0], size: [0.09, 0.14, 0.09] });
  lagoon(c, 0, 3.2, 0.0, 1.0, 0.9);
};

const mountainTemple: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 2.4, 0.62, shade(colors.rock, 0.9), -0.4, 1.4, 0.35, 2.0);
  const stone = mixHex(colors.masonry, 0xe8ddc4, 0.4);
  c.sink.solid.add("box", shade(stone, 0.9), { pos: [0, 0.66, 0.2], size: [0.7, 0.1, 0.5] });
  c.sink.solid.add("box", stone, { pos: [0, 0.8, 0.2], size: [0.52, 0.2, 0.38] });
  for (let i = 0; i < 3; i += 1) {
    const w = 0.72 - i * 0.16;
    c.sink.solid.add("prism", 0x8f3a2c, { pos: [0, 0.92 + i * 0.09, 0.2], size: [w, 0.1, w * 0.72], rot: [Math.PI * 0.5, Math.PI * 0.5, 0] });
  }
  c.sink.solid.add("cyl6", c.colors.gold, { pos: [0, 1.2, 0.2], size: [0.02, 0.08, 0.02] });
  for (let i = 0; i < 5; i += 1) conifer(c, -1.0 + i * 0.5, 0.15 + c.rng() * 0.2, 0.7, 0.2, shade(colors.leafDark, 1.05));
};

const machuPicchu: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.leafDark, 0.2);
  peak(c, 0.72, 1.0, 1.0, -0.9, shade(rock, 0.82), null);
  landMass(c, -0.2, 2.2, 0.5, shade(rock, 0.95), -0.2, 1.4, 0.28, 2.0);
  // Terraces: the stepped agricultural platforms are the signature.
  for (let i = 0; i < 6; i += 1) {
    const y = 0.1 + i * 0.055;
    const w = 1.5 - i * 0.13;
    c.sink.solid.add("box", shade(colors.masonryDark, 0.95 + i * 0.03), { pos: [-0.25, y, 0.55 - i * 0.09], size: [w, 0.05, 0.12] });
    c.sink.solid.add("box", shade(colors.leaf, 0.9), { pos: [-0.25, y + 0.03, 0.49 - i * 0.09], size: [w, 0.012, 0.06] });
  }
  for (let i = 0; i < 6; i += 1) {
    hut(c, -0.7 + i * 0.24, 0.44 + (i % 2) * 0.03, 0.05, 0.13, shade(colors.masonry, 0.94), 0x7a6a4a);
  }
  c.sink.solid.add("box", shade(colors.masonry, 1.0), { pos: [0.1, 0.52, -0.15], size: [0.3, 0.14, 0.2] });
};

const mayanTemple: LandmarkBuilder = (c) => {
  const { colors } = c;
  const stone = mixHex(colors.masonryDark, 0xbfae8d, 0.45);
  const steps = 6;
  for (let i = 0; i < steps; i += 1) {
    const t = i / steps;
    const w = 1.15 * (1 - t * 0.72);
    c.sink.solid.add("box", shade(stone, 0.88 + t * 0.2), { pos: [0, 0.07 + t * 0.72, 0], size: [w, 0.72 / steps + 0.01, w * 0.82] });
    c.sink.solid.add("box", shade(stone, 1.15), { pos: [0, 0.07 + t * 0.72, w * 0.42], size: [0.2, 0.72 / steps, 0.03] });
  }
  c.sink.solid.add("box", shade(stone, 1.05), { pos: [0, 0.86, 0], size: [0.36, 0.18, 0.3] });
  c.sink.solid.add("prism", shade(stone, 1.18), { pos: [0, 0.99, 0], size: [0.4, 0.1, 0.34], rot: [Math.PI * 0.5, Math.PI * 0.5, 0] });
  for (let i = 0; i < 7; i += 1) {
    broadleaf(c, -1.5 + c.rng() * 3, 0.0, 0.5 + c.rng() * 0.6, 0.2 + c.rng() * 0.14, shade(colors.leafDark, 0.9 + c.rng() * 0.4));
  }
};

const christRedeemer: LandmarkBuilder = (c) => {
  const { colors } = c;
  peak(c, 0, 1.5, 0.72, -0.2, shade(colors.rock, 0.9), null);
  for (let i = 0; i < 8; i += 1) broadleaf(c, -1.2 + c.rng() * 2.4, c.rng() * 0.4, 0.6, 0.16, shade(colors.leafDark, 0.9 + c.rng() * 0.3));
  const stone = 0xd8d5cd;
  c.sink.solid.add("box", shade(stone, 0.82), { pos: [0, 0.76, 0], size: [0.24, 0.08, 0.22] });
  c.sink.solid.add("box", stone, { pos: [0, 0.88, 0], size: [0.1, 0.2, 0.09] });
  c.sink.solid.add("box", shade(stone, 1.06), { pos: [0, 0.97, 0], size: [0.42, 0.05, 0.07] });
  c.sink.smooth.add("blob", shade(stone, 1.1), { pos: [0, 1.0, 0], size: [0.06, 0.07, 0.06] });
};

const amazonRiver: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, -1.1, 2.2, 0.34, shade(colors.leafDark, 1.0), -0.9, 1.4, 0.25, 2.0);
  landMass(c, 1.2, 2.2, 0.3, shade(colors.leafDark, 0.9), -1.1, 1.4, 0.25, 2.0);
  lagoon(c, 0, 3.6, 0.02, 0.5, 1.6);
  for (let i = 0; i < 12; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.7 + c.rng() * 1.2);
    const h = 0.24 + c.rng() * 0.2;
    if (i % 4 === 0) palm(c, x, 0.06, -0.3 + c.rng() * 0.6, h, colors.leaf);
    else broadleaf(c, x, 0.05, -0.6 + c.rng() * 1.0, h, shade(colors.leafDark, 0.85 + c.rng() * 0.4));
  }
  // A dugout on the near bank, for scale.
  c.sink.smooth.add("cyl8", shade(colors.bark, 1.1), { pos: [0.3, 0.04, 0.8], size: [0.06, 0.3, 0.06], rot: [0, 0.3, Math.PI * 0.5] });
};

const rainforestCanopy: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.6, 0.3, shade(colors.leafDark, 0.72), -1.3, 2.0, 0.2, 2.2);
  /**
   * Four depth bands, each one lighter, taller and further forward. The first
   * pass used one size of sphere at one tone and produced a tray of broccoli:
   * what makes a canopy read is the *variance* — a rough top line, a dark
   * understorey you can see between the crowns, and a few emergents that break
   * out above everything else.
   */
  for (let band = 0; band < 4; band += 1) {
    const z = -1.1 + band * 0.62;
    const scale = 0.62 + band * 0.15;
    const tone = shade(colors.leafDark, 0.72 + band * 0.17);
    const count = 11 - band;
    for (let i = 0; i < count; i += 1) {
      const x = -1.7 + (i / (count - 1)) * 3.4 + (c.rng() - 0.5) * 0.3;
      const h = (0.22 + c.rng() * 0.34) * scale;
      const y = band * 0.03;
      // Trunk below the crown, so light gets between the trees.
      c.sink.solid.add("cyl6", shade(colors.bark, 0.85 + band * 0.12), { pos: [x, y + h * 0.3, z], size: [h * 0.13, h * 0.7, h * 0.13] });
      c.sink.smooth.add("blob", shade(tone, 0.86 + c.rng() * 0.36), { pos: [x, y + h * 0.78, z], size: [h * 1.7, h * 1.05, h * 1.2] });
      c.sink.smooth.add("blob", shade(tone, 1.24), { pos: [x - h * 0.3, y + h * 1.0, z + h * 0.3], size: [h * 0.9, h * 0.5, h * 0.6] });
    }
  }
  // Emergent giants breaking the canopy line — the tallest thing in a jungle
  // and the reason a real one never has a flat top.
  for (let i = 0; i < 4; i += 1) {
    const x = -1.2 + i * 0.8 + (c.rng() - 0.5) * 0.3;
    const h = 0.86 + c.rng() * 0.26;
    c.sink.solid.add("cyl6", shade(colors.bark, 1.15), { pos: [x, h * 0.45, 0.2], size: [0.07, h * 0.9, 0.07] });
    c.sink.smooth.add("blob", shade(colors.leaf, 0.95), { pos: [x, h * 0.94, 0.2], size: [0.66, 0.26, 0.54] });
    c.sink.smooth.add("blob", shade(colors.leaf, 1.16), { pos: [x + 0.1, h * 1.02, 0.3], size: [0.36, 0.16, 0.3] });
  }
  for (let i = 0; i < 5; i += 1) palm(c, -1.5 + i * 0.75, 0.02, 0.95, 0.28 + c.rng() * 0.1, shade(colors.leaf, 1.08));
};

const marketTents: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.2, 0.08, shade(colors.soil, 1.2), 0.4, 1.6, 0.05, 1.4);
  const stripes = [colors.accent, 0xf2e2c0, 0x2f7fae, 0xe8a33d];
  for (let i = 0; i < 5; i += 1) {
    const x = -1.0 + i * 0.5;
    const z = (i % 2) * 0.4 - 0.2;
    const s = 0.7 + (i % 3) * 0.12;
    const color = stripes[i % stripes.length];
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        c.sink.solid.add("box", 0x6a5236, { pos: [x + sx * 0.16 * s, 0.14 * s, z + sz * 0.14 * s], size: [0.018, 0.3 * s, 0.018] });
      }
    }
    c.sink.solid.add("prism", color, { pos: [x, 0.34 * s, z], size: [0.46 * s, 0.16 * s, 0.4 * s], rot: [Math.PI * 0.5, Math.PI * 0.5, 0] });
    c.sink.solid.add("box", shade(color, 1.15), { pos: [x, 0.27 * s, z + 0.2 * s], size: [0.46 * s, 0.05 * s, 0.02] });
    c.sink.solid.add("box", shade(colors.wood, 1.05), { pos: [x, 0.16 * s, z], size: [0.36 * s, 0.03 * s, 0.24 * s] });
    for (let k = 0; k < 3; k += 1) {
      c.sink.smooth.add("blob", k % 2 ? 0xd94b3a : 0xe8b33d, { pos: [x - 0.1 * s + k * 0.1 * s, 0.19 * s, z], size: [0.05, 0.05, 0.05] });
    }
  }
};

const tableMountain: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.distant, 0.35);
  // Flat top, vertical fluting, talus skirt. The tablecloth cloud is the tell.
  c.sink.solid.add("box", shade(rock, 0.9), { pos: [0, 0.52, 0], size: [2.1, 0.62, 0.9] });
  for (let i = 0; i < 15; i += 1) {
    const x = -1.0 + (i / 14) * 2.0;
    c.sink.solid.add("box", shade(rock, 0.78 + ((i * 7) % 5) * 0.09), { pos: [x, 0.5, 0.46], size: [2.0 / 15, 0.58, 0.08] });
  }
  c.sink.solid.add("box", shade(rock, 1.18), { pos: [0, 0.83, 0], size: [2.14, 0.05, 0.94] });
  landMass(c, 0, 3.0, 0.26, shade(colors.leafDark, 1.05), 0.7, 1.4, 0.2, 2.0);
  landMass(c, -1.35, 1.1, 0.62, shade(rock, 0.82), 0.1, 0.9, 0.3, 2.0);
  for (let i = 0; i < 5; i += 1) {
    const s = 0.5 + c.rng() * 0.4;
    c.sink.smooth.add("blob", 0xf6fbff, { pos: [-0.8 + i * 0.42, 0.9 + c.rng() * 0.06, -0.1], size: [s, s * 0.32, s * 0.6] });
  }
};

const riftEscarpment: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.soil, 0.3);
  for (let i = 0; i < 4; i += 1) {
    const y = i * 0.2;
    c.sink.solid.add("box", shade(rock, 0.84 + i * 0.11), { pos: [0.1 * i, y + 0.1, -0.5 + i * 0.35], size: [3.0 - i * 0.3, 0.2, 0.7] });
  }
  landMass(c, 0, 3.4, 0.14, shade(colors.mid, 1.06), 0.9, 1.4, 0.2, 1.8);
  for (let i = 0; i < 6; i += 1) acacia(c, -1.4 + i * 0.56, 0.02, 1.0, 0.2, shade(colors.leaf, 0.9 + c.rng() * 0.3));
};

const baobabGrove: LandmarkBuilder = (c) => {
  landMass(c, 0, 3.2, 0.1, shade(c.colors.mid, 1.1), 0.3, 1.6, 0.15, 1.4);
  baobab(c, -0.55, 0.04, 0.2, 0.78, c.colors);
  baobab(c, 0.5, 0.03, -0.2, 1.0, c.colors);
  baobab(c, 1.15, 0.02, 0.35, 0.6, c.colors);
  for (let i = 0; i < 4; i += 1) acacia(c, -1.4 + i * 0.34, 0.02, -0.7, 0.16, shade(c.colors.leaf, 0.9));
};

const savannaRidge: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, -0.3, 2.8, 0.44, shade(colors.mid, 0.94), -0.6, 1.6, 0.3, 2.0);
  landMass(c, 0.9, 2.0, 0.3, shade(colors.mid, 1.1), 0.3, 1.2, 0.25, 1.8);
  for (let i = 0; i < 6; i += 1) {
    acacia(c, -1.3 + c.rng() * 2.6, 0.02 + c.rng() * 0.18, 0.2 + c.rng() * 0.7, 0.18 + c.rng() * 0.1, shade(colors.leaf, 0.85 + c.rng() * 0.35));
  }
  if (c.rng() > 0.4) baobab(c, 1.2, 0.02, 0.5, 0.5, colors);
};

const acaciaPlain: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.4, 0.16, shade(colors.mid, 1.05), -0.2, 1.8, 0.12, 1.6);
  for (let i = 0; i < 8; i += 1) {
    acacia(c, -1.5 + (i / 7) * 3 + (c.rng() - 0.5) * 0.3, 0.02, -0.4 + c.rng() * 1.2, 0.2 + c.rng() * 0.12, shade(colors.leaf, 0.85 + c.rng() * 0.4));
  }
};

const saharaDunes: LandmarkBuilder = (c) => {
  dunesOf()(c);
  // A small caravan of camels reading as three warm silhouettes.
  for (let i = 0; i < 3; i += 1) {
    const x = -0.5 + i * 0.24;
    const s = 0.09;
    c.sink.smooth.add("blob", shade(c.colors.sandDark, 0.7), { pos: [x, 0.24 + s * 0.6, 0.75], size: [s * 1.8, s * 0.9, s * 0.7] });
    c.sink.smooth.add("blob", shade(c.colors.sandDark, 0.7), { pos: [x + s * 0.8, 0.24 + s * 1.1, 0.75], size: [s * 0.5, s * 0.6, s * 0.4] });
  }
};

const victoriaFalls: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rockDark, colors.soil, 0.3);
  c.sink.solid.add("box", shade(rock, 0.9), { pos: [-1.05, 0.42, 0], size: [1.1, 0.84, 1.0] });
  c.sink.solid.add("box", shade(rock, 0.8), { pos: [1.05, 0.4, 0], size: [1.1, 0.8, 1.0] });
  c.sink.solid.add("box", shade(rock, 0.62), { pos: [0, 0.4, -0.5], size: [1.3, 0.8, 0.4] });
  waterfall(c, 0, 1.2, 0.82, 0.06, 0.16);
  // Upper river feeding the lip, and forest on both shoulders.
  c.sink.glow.add("box", mixHex(colors.water, colors.foam, 0.3), { pos: [0, 0.84, -0.4], size: [1.4, 0.02, 0.8] });
  for (let i = 0; i < 7; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    broadleaf(c, side * (0.75 + c.rng() * 0.7), 0.84, -0.2 + c.rng() * 0.8, 0.2 + c.rng() * 0.1, shade(colors.leafDark, 0.9 + c.rng() * 0.3));
  }
};

const genericFalls: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.rockDark, 0.5);
  landMass(c, -1.2, 1.8, 0.86, shade(rock, 0.88), -0.3, 1.2, 0.24, 2.0);
  landMass(c, 1.2, 1.8, 0.82, shade(rock, 0.78), -0.3, 1.2, 0.24, 2.0);
  c.sink.solid.add("box", shade(rock, 0.7), { pos: [0, 0.42, -0.35], size: [1.5, 0.84, 0.5] });
  waterfall(c, -0.28, 0.5, 0.8, 0.05, 0.05);
  waterfall(c, 0.36, 0.36, 0.78, 0.05, 0.05);
  for (let i = 0; i < 6; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    if (c.biome.trees[0] === "palm") palm(c, side * (0.9 + c.rng() * 0.6), 0.7, 0.4, 0.24, colors.leaf);
    else conifer(c, side * (0.9 + c.rng() * 0.6), 0.7, 0.4, 0.24, shade(colors.leafDark, 1.05));
  }
};

const fjordCliffs: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.distant, 0.3);
  /**
   * A fjord wall is TALL and NARROW — that proportion is the whole landmark.
   * Built as a stack of slightly inset courses with vertical fluting on the
   * water-facing side, because a single box at this scale renders as a grey
   * shipping container and nothing else.
   */
  /**
   * Built as a ridge profile rather than stacked boxes. An earlier pass used a
   * tall narrow box with vertical relief strips and the result read
   * unmistakably as a glass office tower — regular verticals plus a flat top is
   * architecture, not geology. What makes rock read as rock is an irregular
   * skyline and a scree slope at the foot.
   */
  const wall = (cx: number, w: number, h: number, z: number, tone: number, snow: boolean) => {
    const n = 9;
    const heights: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const t = i / (n - 1);
      // Steep rise, broken crest, steeper fall — the classic fjord section.
      const body = Math.pow(Math.sin(Math.min(1, t * 1.15) * Math.PI), 0.35);
      heights.push(h * body * (0.78 + c.rng() * 0.3));
    }
    const geometry = ridgeTriangles(heights, w * 2, w * 1.6, 2.2);
    c.sink.solid.addTriangles(geometry, shade(rock, tone), new THREE.Matrix4().makeTranslation(cx, 0, z));
    // A couple of buttresses stepping forward out of the face.
    for (let i = 0; i < 3; i += 1) {
      const bx = cx - w * 0.6 + i * w * 0.6;
      const bh = h * (0.3 + c.rng() * 0.35);
      c.sink.solid.add("prism", shade(rock, tone * (0.82 + (i % 2) * 0.24)), {
        pos: [bx, bh * 0.5, z + w * 0.85],
        size: [w * 0.5, bh, w * 0.5],
      });
    }
    // Scree fan where the wall meets the water.
    c.sink.solid.add("cone8", shade(rock, tone * 0.78), { pos: [cx, h * 0.1, z + w * 1.0], size: [w * 1.7, h * 0.24, w * 1.1] });
    if (snow) {
      for (let i = 0; i < 4; i += 1) {
        const sx = cx - w * 0.7 + (i / 3) * w * 1.4;
        c.sink.solid.add("cone6", shade(colors.snow, 0.97), {
          pos: [sx, h * (0.72 + c.rng() * 0.16), z + w * 0.3],
          size: [w * 0.34, h * 0.3, w * 0.3],
        });
      }
    }
  };
  // Tall and narrow. The proportion is the landmark: widen these past about
  // half their height and they stop being fjord walls and become hills.
  wall(-1.3, 0.42, 1.15, -0.9, 0.95, true);
  wall(1.25, 0.38, 0.98, -0.7, 0.72, true);
  wall(-0.55, 0.3, 0.68, -1.6, 0.58, false);
  wall(0.6, 0.27, 0.56, -1.7, 0.5, false);
  // Shoreline: a narrow green shelf between the water and the rock.
  landMass(c, 0, 3.4, 0.08, shade(colors.leafDark, 1.05), 0.55, 0.7, 0.1, 1.8);
  lagoon(c, 0, 3.4, 0.02, 1.1, 1.4);
  for (let i = 0; i < 8; i += 1) {
    conifer(c, -1.6 + c.rng() * 3.2, 0.06, 0.5 + c.rng() * 0.3, 0.12 + c.rng() * 0.07, shade(colors.leafDark, 0.95));
  }
  // A red boathouse on the shelf: the one saturated accent, and instantly Norway.
  c.sink.solid.add("box", 0xa8342a, { pos: [-0.72, 0.11, 0.7], size: [0.16, 0.1, 0.13] });
  c.sink.solid.add("prism", 0x4c3428, { pos: [-0.72, 0.185, 0.7], size: [0.19, 0.06, 0.16], rot: [Math.PI * 0.5, Math.PI * 0.5, 0] });
};

const limestoneBay: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.leafDark, 0.25);
  for (let i = 0; i < 6; i += 1) {
    const x = -1.4 + (i / 5) * 2.8 + (c.rng() - 0.5) * 0.3;
    const h = 0.4 + c.rng() * 0.6;
    const w = 0.22 + c.rng() * 0.2;
    const z = -1.0 + c.rng() * 1.4;
    c.sink.solid.add("cyl6", shade(rock, 0.8 + c.rng() * 0.4), { pos: [x, h * 0.5, z], size: [w, h, w * 0.9], rot: [0, c.rng() * 3, (c.rng() - 0.5) * 0.08] });
    c.sink.smooth.add("blob", shade(colors.leafDark, 1.0), { pos: [x, h * 0.98, z], size: [w * 1.1, h * 0.18, w] });
  }
  lagoon(c, 0, 3.6, 0.0, 0.6, 1.8);
};

const galapagosArch: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rockDark, colors.rock, 0.5);
  for (const sx of [-1, 1]) {
    c.sink.solid.add("box", shade(rock, sx > 0 ? 0.86 : 1.0), { pos: [sx * 0.5, 0.3, 0], size: [0.34, 0.6, 0.5], rot: [0, 0, sx * 0.05] });
  }
  // Arch span, built from short chords so the underside reads as an arch.
  const segs = 5;
  for (let i = 0; i < segs; i += 1) {
    const t = (i + 0.5) / segs;
    const a = Math.PI * t;
    c.sink.solid.add("box", shade(rock, 0.9 + Math.sin(a) * 0.2), {
      pos: [-Math.cos(a) * 0.5, 0.6 + Math.sin(a) * 0.24, 0],
      size: [0.26, 0.16, 0.5],
      rot: [0, 0, -Math.cos(a) * 0.8],
    });
  }
  lagoon(c, 0, 3.4, 0.0, 0.7, 1.4);
  for (let i = 0; i < 3; i += 1) {
    c.sink.solid.add("icosa", shade(rock, 0.8), { pos: [-1.4 + i * 1.4, 0.05, 0.8], size: [0.2, 0.12, 0.2], rot: [0, c.rng() * 3, 0] });
  }
};

const coralCoast: LandmarkBuilder = (c) => {
  const { colors } = c;
  lagoon(c, 0, 3.8, 0.02, 0.4, 2.2);
  const islet = (cx: number, w: number, h: number, z: number, palms: number) => {
    c.sink.smooth.add("dome", shade(colors.sand, 1.05), { pos: [cx, 0.01, z], size: [w, h * 2, w * 0.6] });
    c.sink.smooth.add("dome", shade(colors.leafDark, 1.1), { pos: [cx, h * 0.4, z], size: [w * 0.5, h * 0.9, w * 0.32] });
    for (let i = 0; i < palms; i += 1) {
      palm(c, cx + (i - (palms - 1) / 2) * w * 0.2, h * 0.5, z, 0.26 + c.rng() * 0.12, colors.leaf);
    }
  };
  islet(-0.9, 1.0, 0.14, -0.5, 2);
  islet(0.75, 1.3, 0.18, -0.1, 3);
  islet(1.6, 0.6, 0.1, -0.9, 1);
  // Reef break: a line of foam offshore.
  for (let i = 0; i < 7; i += 1) {
    c.sink.glow.add("box", colors.foam, { pos: [-1.6 + i * 0.55, 0.03, -1.6], size: [0.34, 0.012, 0.05] });
  }
  for (let i = 0; i < 5; i += 1) {
    c.sink.smooth.add("blob", shade(colors.coral, 0.9 + c.rng() * 0.3), { pos: [-1.4 + c.rng() * 2.8, 0.03, 0.9 + c.rng() * 0.5], size: [0.12, 0.08, 0.1] });
  }
};

const harbourHills: LandmarkBuilder = (c) => {
  const { colors } = c;
  hillsOf(0.2, "broadleaf", 0.6)(c);
  lagoon(c, 0, 3.6, 0.0, 1.2, 1.4);
  for (let i = 0; i < 3; i += 1) {
    const x = -0.8 + i * 0.8;
    c.sink.solid.add("box", i % 2 ? 0xe8e2d4 : 0xd0503f, { pos: [x, 0.05, 1.15], size: [0.26, 0.06, 0.1], rot: [0, 0, 0] });
    c.sink.solid.add("box", 0xf4f1e8, { pos: [x + 0.03, 0.1, 1.15], size: [0.1, 0.06, 0.08] });
    c.sink.solid.add("cyl6", 0xb9bfc4, { pos: [x - 0.06, 0.16, 1.15], size: [0.012, 0.2, 0.012] });
  }
};

const coastalBluff: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.mid, 0.4);
  landMass(c, -0.8, 2.4, 0.6, shade(rock, 0.9), -0.4, 1.4, 0.3, 2.0);
  c.sink.solid.add("box", shade(rock, 0.8), { pos: [-0.4, 0.3, 0.5], size: [1.9, 0.6, 0.3] });
  c.sink.solid.add("box", shade(colors.leaf, 1.0), { pos: [-0.4, 0.61, 0.42], size: [1.95, 0.04, 0.5] });
  lagoon(c, 0.9, 2.4, 0.0, 1.0, 1.4);
  for (let i = 0; i < 4; i += 1) {
    c.sink.solid.add("icosa", shade(rock, 0.7), { pos: [0.7 + c.rng() * 1.3, 0.06, 0.9 + c.rng() * 0.5], size: [0.18, 0.14, 0.16], rot: [0, c.rng() * 3, 0] });
  }
};

const panamaLocks: LandmarkBuilder = (c) => {
  const { colors } = c;
  const concrete = 0xc6c3b8;
  landMass(c, -1.5, 1.6, 0.3, shade(colors.leafDark, 1.05), -0.4, 1.2, 0.2, 1.6);
  landMass(c, 1.5, 1.6, 0.3, shade(colors.leafDark, 0.95), -0.4, 1.2, 0.2, 1.6);
  for (const sz of [-1, 1]) {
    c.sink.solid.add("box", shade(concrete, 0.94), { pos: [0, 0.16, sz * 0.62], size: [2.6, 0.32, 0.3] });
    c.sink.solid.add("box", shade(concrete, 1.1), { pos: [0, 0.33, sz * 0.62], size: [2.64, 0.03, 0.34] });
  }
  lagoon(c, 0, 2.6, 0.06, 0.45, 1.0);
  for (const gx of [-0.85, 0.85]) {
    c.sink.solid.add("box", 0x3f4a52, { pos: [gx, 0.2, 0], size: [0.06, 0.34, 0.94] });
  }
  // A container ship in the chamber.
  c.sink.solid.add("box", 0x24435c, { pos: [0, 0.16, 0], size: [1.3, 0.18, 0.4] });
  c.sink.solid.add("box", 0xdad6cb, { pos: [0.45, 0.3, 0], size: [0.2, 0.14, 0.3] });
  const cols = [0xd05a3a, 0x3f8ac0, 0xe0b53c, 0x4c9d63];
  for (let i = 0; i < 8; i += 1) {
    c.sink.solid.add("box", cols[i % 4], { pos: [-0.5 + (i % 4) * 0.18, 0.29 + Math.floor(i / 4) * 0.07, -0.08 + (i % 2) * 0.16], size: [0.16, 0.07, 0.13] });
  }
};

const coffeeHills: LandmarkBuilder = (c) => {
  const { colors } = c;
  const green = shade(colors.leaf, 0.9);
  landMass(c, -0.5, 2.4, 0.72, green, -0.6, 1.5, 0.22, 2.0);
  landMass(c, 0.9, 2.0, 0.56, shade(green, 1.14), 0.2, 1.2, 0.22, 2.0);
  // Contour planting rows — the thing that identifies a coffee hillside.
  for (let i = 0; i < 9; i += 1) {
    const y = 0.08 + i * 0.06;
    const w = 2.3 - i * 0.16;
    c.sink.solid.add("box", shade(colors.leafDark, 0.9 + (i % 2) * 0.22), { pos: [-0.4, y, 0.5 - i * 0.05], size: [w, 0.018, 0.05] });
  }
  for (let i = 0; i < 3; i += 1) {
    hut(c, -1.0 + i * 0.9, 0.1 + c.rng() * 0.2, 0.7, 0.14, 0xf0e8d6, 0xb1503a);
  }
};

const pampas: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.6, 0.16, shade(colors.mid, 1.05), -0.6, 2.0, 0.08, 1.8);
  landMass(c, 0.3, 3.0, 0.1, shade(colors.leaf, 0.95), 0.5, 1.4, 0.06, 1.4);
  for (let i = 0; i < 4; i += 1) {
    broadleaf(c, -1.3 + i * 0.9 + (c.rng() - 0.5) * 0.3, 0.06, 0.2 + c.rng() * 0.6, 0.22 + c.rng() * 0.1, shade(colors.leafDark, 1.0));
  }
  for (let i = 0; i < 12; i += 1) {
    c.sink.solid.add("cone6", shade(colors.leafLight, 0.9 + c.rng() * 0.3), {
      pos: [-1.6 + c.rng() * 3.2, 0.07, 0.7 + c.rng() * 0.6],
      size: [0.07, 0.16, 0.07],
    });
  }
};

const saltFlat: LandmarkBuilder = (c) => {
  const { colors } = c;
  const salt = 0xf2f5f4;
  basePad(c, 0, 4.0, 0, 2.6, shade(colors.soil, 0.8));
  c.sink.smooth.add("box", salt, { pos: [0, 0.012, 0], size: [4.0, 0.024, 2.6] });
  // Polygon crack pattern — the signature of a dry salt pan.
  for (let i = 0; i < 16; i += 1) {
    const x = -1.8 + c.rng() * 3.6;
    const z = -1.1 + c.rng() * 2.2;
    c.sink.smooth.add("box", shade(salt, 0.88), { pos: [x, 0.026, z], size: [0.4 + c.rng() * 0.5, 0.004, 0.02], rot: [0, c.rng() * 3, 0] });
  }
  landMass(c, -1.1, 1.8, 0.42, shade(colors.rock, 0.88), -1.3, 1.0, 0.3, 1.6);
  peak(c, 1.0, 1.2, 0.62, -1.4, shade(colors.rockDark, 1.05), colors.snow, 0.78);
};

const uluru: LandmarkBuilder = (c) => {
  const red = mixHex(0xb4552b, c.colors.accent, 0.2);
  // One mass, gently domed, with the vertical gullies that define it.
  c.sink.smooth.add("dome", red, { pos: [0, 0.0, 0], size: [2.6, 1.5, 1.1] });
  c.sink.smooth.add("dome", shade(red, 1.12), { pos: [-0.35, 0.02, 0.1], size: [1.5, 1.4, 0.8] });
  // The famous vertical gullies. They have to hug the dome's own curve and stay
  // shallow: an earlier pass drew them as full-height boxes standing off the
  // front face, which read as a row of windows in a stadium.
  for (let i = 0; i < 11; i += 1) {
    const t = i / 10;
    const x = -1.1 + t * 2.2;
    const k = Math.max(0, 1 - Math.pow(x / 1.3, 2));
    const h = 0.66 * Math.sqrt(k);
    if (h < 0.08) continue;
    const z = 0.5 * Math.sqrt(k);
    c.sink.solid.add("box", shade(red, 0.76 + ((i * 5) % 4) * 0.05), {
      pos: [x, h * 0.46, z],
      size: [0.055, h * 0.9, 0.03],
      rot: [0, 0, x * 0.16],
    });
  }
  landMass(c, 0, 3.6, 0.08, shade(c.colors.sand, 0.9), 0.9, 1.6, 0.1, 1.4);
  for (let i = 0; i < 8; i += 1) {
    c.sink.solid.add("blob", shade(0x8f8a52, 0.9 + c.rng() * 0.3), { pos: [-1.6 + c.rng() * 3.2, 0.04, 0.9 + c.rng() * 0.5], size: [0.14, 0.08, 0.12] });
  }
};

const volcano: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rockDark, 0x4b3f3c, 0.35);
  const cone = (cx: number, w: number, h: number, z: number, smoke: boolean) => {
    c.sink.solid.add("cone12", rock, { pos: [cx, h * 0.5, z], size: [w, h, w * 0.85] });
    c.sink.solid.add("cone12", shade(rock, 1.2), { pos: [cx, h * 0.44, z + w * 0.1], size: [w * 0.7, h * 0.85, w * 0.5] });
    // Crater rim: a squat cone turned upside down reads as a caldera from any
    // angle. Rotated rather than negatively scaled — a negative scale mirrors
    // the geometry and flips every normal inward.
    c.sink.solid.add("cone12", shade(rock, 0.72), { pos: [cx, h * 0.97, z], size: [w * 0.26, h * 0.1, w * 0.22], rot: [Math.PI, 0, 0] });
    if (smoke) {
      for (let i = 0; i < 4; i += 1) {
        const s = w * (0.2 + i * 0.09);
        c.sink.smooth.add("blob", shade(0xdfe4e6, 1 - i * 0.06), { pos: [cx + i * w * 0.06, h + s * 0.6 + i * h * 0.1, z], size: [s, s * 0.8, s * 0.7] });
      }
    }
  };
  cone(-0.7, 1.1, 0.72, -0.8, false);
  cone(0.35, 1.7, 1.0, 0, true);
  landMass(c, 0, 3.4, 0.16, shade(colors.leafDark, 1.0), 0.9, 1.6, 0.15, 1.8);
  const tree = c.biome.trees[0];
  for (let i = 0; i < 6; i += 1) {
    const x = -1.5 + c.rng() * 3;
    if (tree === "palm") palm(c, x, 0.04, 0.9, 0.24, colors.leaf);
    else conifer(c, x, 0.04, 0.9, 0.22, shade(colors.leafDark, 1.05));
  }
};

const mountFuji: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(0x5f6d8c, colors.distant, 0.4);
  // Fuji is defined by a very wide base and a slightly concave profile: build it
  // from three stacked frusta rather than a single cone.
  c.sink.solid.add("cone12", shade(rock, 0.92), { pos: [0, 0.3, 0], size: [3.0, 0.62, 1.9] });
  c.sink.solid.add("cone12", rock, { pos: [0, 0.5, 0], size: [1.8, 0.62, 1.2] });
  c.sink.solid.add("cone12", colors.snow, { pos: [0, 0.8, 0], size: [0.78, 0.34, 0.55] });
  c.sink.solid.add("cone12", shade(colors.snow, 0.94), { pos: [0, 0.86, 0.05], size: [0.5, 0.2, 0.32] });
  // Snow fingers running down the flanks.
  for (let i = 0; i < 5; i += 1) {
    const a = -0.5 + i * 0.25;
    c.sink.solid.add("cone6", shade(colors.snow, 0.96), { pos: [a * 0.9, 0.72, 0.34], size: [0.12, 0.22, 0.08] });
  }
  landMass(c, 0, 3.6, 0.14, shade(colors.leafDark, 1.0), 1.0, 1.6, 0.15, 1.6);
  for (let i = 0; i < 5; i += 1) conifer(c, -1.5 + i * 0.75, 0.02, 1.1, 0.2, shade(colors.leafDark, 1.05));
};

const kilimanjaro: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rock, colors.distant, 0.45);
  c.sink.solid.add("cone12", shade(rock, 0.9), { pos: [0, 0.28, 0], size: [3.2, 0.58, 2.0] });
  c.sink.solid.add("cone12", rock, { pos: [0.1, 0.55, 0], size: [1.5, 0.5, 1.0] });
  c.sink.solid.add("cyl12", shade(colors.snow, 0.98), { pos: [0.1, 0.79, 0], size: [0.66, 0.08, 0.44] });
  c.sink.solid.add("cone12", shade(rock, 0.8), { pos: [-1.0, 0.42, -0.4], size: [1.0, 0.4, 0.7] });
  landMass(c, 0, 3.6, 0.16, shade(colors.mid, 1.05), 1.0, 1.6, 0.15, 1.8);
  for (let i = 0; i < 5; i += 1) acacia(c, -1.4 + i * 0.7, 0.02, 1.15, 0.2, shade(colors.leaf, 0.9 + c.rng() * 0.3));
};

const icebergField: LandmarkBuilder = (c) => {
  const { colors } = c;
  lagoon(c, 0, 4.0, 0.02, 0.5, 2.4);
  const berg = (cx: number, w: number, h: number, z: number) => {
    c.sink.glass.add("icosa", mixHex(colors.ice, colors.snow, 0.4), { pos: [cx, h * 0.42, z], size: [w, h, w * 0.8], rot: [0, c.rng() * 3, 0] });
    c.sink.solid.add("icosa", colors.snow, { pos: [cx, h * 0.78, z], size: [w * 0.7, h * 0.34, w * 0.6], rot: [0, c.rng() * 3, 0] });
    c.sink.glow.add("cyl12", mixHex(colors.ice, colors.water, 0.5), { pos: [cx, 0.024, z], size: [w * 1.7, 0.012, w * 1.3] });
  };
  berg(-1.0, 0.9, 0.7, -0.6);
  berg(0.55, 1.3, 1.0, 0.1);
  berg(1.5, 0.6, 0.42, -0.9);
  berg(-0.1, 0.5, 0.34, 0.7);
};

const iceCliff: LandmarkBuilder = (c) => {
  const { colors } = c;
  basePad(c, 0, 4.0, -0.5, 2.4, mixHex(colors.iceDeep, colors.water, 0.4), 3.2);
  /**
   * A calving ice front. Built from irregular blocks of differing height, depth
   * and lean — an earlier pass used one flat-topped slab with evenly spaced
   * vertical grooves and read as a row of white refrigerators. What makes an ice
   * cliff read is the ragged crest, the varied block widths, and the bergy bits
   * that have already broken off at the foot.
   */
  // A continuous back mass so no sky ever shows through the gaps between blocks.
  c.sink.glass.add("box", mixHex(colors.ice, colors.iceDeep, 0.45), { pos: [0, 0.34, -0.85], size: [3.9, 0.68, 0.9] });

  const blocks = 10;
  let x = -1.9;
  for (let i = 0; i < blocks; i += 1) {
    const w = 0.22 + c.rng() * 0.3;
    const h = 0.56 + c.rng() * 0.46;
    const z = -0.5 + c.rng() * 0.45;
    const lean = (c.rng() - 0.5) * 0.2;
    const tone = mixHex(colors.ice, colors.snow, 0.15 + c.rng() * 0.4);
    c.sink.glass.add("box", tone, {
      pos: [x + w * 0.5, h * 0.5, z],
      size: [w, h, 1.0 + c.rng() * 0.5],
      rot: [0, (c.rng() - 0.5) * 0.2, lean],
    });
    // Half the blocks get a sheared wedge cap. A field of flat-topped boxes at
    // this scale reads as a white skyline, and a glacier front never has one.
    if (c.rng() > 0.4) {
      c.sink.glass.add("prism", tone, {
        pos: [x + w * 0.5, h + h * 0.09, z],
        size: [w * 1.02, h * 0.22, 1.0],
        rot: [0, 0, lean + (c.rng() - 0.5) * 0.5],
      });
    } else {
      c.sink.solid.add("box", colors.snow, { pos: [x + w * 0.5, h + 0.012, z], size: [w * 1.03, 0.05, 1.06], rot: [0, 0, lean] });
    }
    // A deep-blue crevasse between blocks reads as real thickness.
    if (i > 0) {
      c.sink.glass.add("box", shade(colors.iceDeep, 0.66), { pos: [x, h * 0.42, z + 0.42], size: [0.045, h * 0.9, 0.22] });
    }
    x += w * (0.82 + c.rng() * 0.14);
  }
  // Bergy bits calved off at the foot.
  for (let i = 0; i < 7; i += 1) {
    const s = 0.14 + c.rng() * 0.26;
    c.sink.glass.add("icosa", mixHex(colors.ice, colors.snow, 0.5), {
      pos: [-1.8 + c.rng() * 3.6, s * 0.35, 0.55 + c.rng() * 0.7],
      size: [s * 1.7, s, s * 1.4],
      rot: [0, c.rng() * 3, (c.rng() - 0.5) * 0.3],
    });
  }
  lagoon(c, 0, 4.2, 0.0, 1.2, 1.1);
};

const snowRidge: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, -0.4, 3.0, 0.6, mixHex(colors.snow, colors.distant, 0.3), -0.9, 1.6, 0.28, 2.2);
  landMass(c, 0.8, 2.2, 0.42, mixHex(colors.snow, colors.mid, 0.16), 0.1, 1.2, 0.24, 2.0);
  landMass(c, 0, 3.4, 0.18, colors.snow, 0.8, 1.4, 0.16, 1.8);
  for (let i = 0; i < 5; i += 1) {
    const s = 0.1 + c.rng() * 0.16;
    c.sink.solid.add("icosa", shade(colors.rockDark, 1.1), { pos: [-1.5 + c.rng() * 3, 0.1 + c.rng() * 0.3, 0.4 + c.rng() * 0.5], size: [s * 1.5, s, s * 1.3], rot: [0, c.rng() * 3, 0] });
  }
};

const researchDomes: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.4, 0.1, colors.snow, 0.4, 1.8, 0.06, 1.4);
  const dome = (cx: number, s: number, z: number, tint: number) => {
    c.sink.smooth.add("dome", tint, { pos: [cx, 0.02, z], size: [0.62 * s, 0.72 * s, 0.62 * s] });
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI;
      c.sink.solid.add("box", shade(tint, 0.7), { pos: [cx, 0.2 * s, z], size: [0.63 * s, 0.02, 0.02], rot: [0, a, 0] });
    }
    c.sink.solid.add("box", 0x2c3a44, { pos: [cx, 0.08 * s, z + 0.3 * s], size: [0.14 * s, 0.16 * s, 0.02] });
  };
  dome(-0.6, 1.0, 0.1, 0xf0f4f6);
  dome(0.45, 0.8, -0.2, 0xe4eaee);
  // Module on stilts, antenna mast, flag line: the Antarctic base kit.
  c.sink.solid.add("box", 0xd8552f, { pos: [1.25, 0.24, 0.2], size: [0.7, 0.2, 0.3] });
  for (let i = 0; i < 4; i += 1) {
    c.sink.solid.add("box", 0x525c63, { pos: [0.98 + (i % 2) * 0.54, 0.07, 0.08 + Math.floor(i / 2) * 0.24], size: [0.03, 0.14, 0.03] });
  }
  c.sink.solid.add("cyl6", 0xb9c2c9, { pos: [-1.2, 0.4, -0.1], size: [0.02, 0.8, 0.02] });
  for (let i = 0; i < 3; i += 1) {
    c.sink.solid.add("box", 0xf4f7f8, { pos: [-1.2, 0.55 + i * 0.12, -0.1], size: [0.22, 0.012, 0.22] });
  }
  for (let i = 0; i < 5; i += 1) {
    c.sink.solid.add("box", i % 2 ? 0xd8552f : 0x2f6fb0, { pos: [-0.2 + i * 0.3, 0.24, 0.85], size: [0.09, 0.06, 0.01] });
    c.sink.solid.add("cyl6", 0x8a939a, { pos: [-0.24 + i * 0.3, 0.14, 0.85], size: [0.012, 0.28, 0.012] });
  }
};

const southPoleMarker: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.6, 0.08, colors.snow, 0.2, 2.0, 0.04, 1.4);
  // Barber pole and mirrored sphere.
  for (let i = 0; i < 8; i += 1) {
    c.sink.solid.add("cyl8", i % 2 ? 0xd8362b : 0xf6f9fa, { pos: [0, 0.06 + i * 0.09, 0], size: [0.07, 0.09, 0.07] });
  }
  c.sink.smooth.add("sphere", 0xdfe9ef, { pos: [0, 0.83, 0], size: [0.2, 0.2, 0.2] });
  // Ring of national flags.
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2;
    const x = Math.cos(a) * 0.95;
    const z = Math.sin(a) * 0.6;
    const cols = [0xd8362b, 0x2f6fb0, 0xe8b33d, 0x3f9c5c, 0xf4f7f8];
    c.sink.solid.add("cyl6", 0x8a939a, { pos: [x, 0.2, z], size: [0.014, 0.4, 0.014] });
    c.sink.solid.add("box", cols[i % cols.length], { pos: [x + 0.07, 0.36, z], size: [0.13, 0.08, 0.008] });
  }
};

const rockValley: LandmarkBuilder = (c) => {
  const { colors } = c;
  const rock = mixHex(colors.rockDark, colors.rock, 0.5);
  landMass(c, -1.1, 2.0, 0.66, shade(rock, 0.86), -0.7, 1.4, 0.34, 2.0);
  landMass(c, 1.2, 2.0, 0.58, shade(rock, 1.02), -0.5, 1.4, 0.34, 2.0);
  landMass(c, 0, 3.4, 0.12, shade(rock, 1.16), 0.7, 1.6, 0.2, 1.8);
  for (let i = 0; i < 8; i += 1) {
    const s = 0.08 + c.rng() * 0.16;
    c.sink.solid.add("icosa", shade(rock, 0.8 + c.rng() * 0.5), { pos: [-1.6 + c.rng() * 3.2, 0.06 + c.rng() * 0.2, 0.5 + c.rng() * 0.6], size: [s * 1.6, s, s * 1.4], rot: [0, c.rng() * 3, 0] });
  }
};

const coniferRidge: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, -0.3, 3.0, 0.5, shade(colors.mid, 0.86), -1.0, 1.6, 0.28, 2.2);
  landMass(c, 0.7, 2.4, 0.34, shade(colors.mid, 1.0), -0.1, 1.3, 0.24, 2.0);
  // Two bands: the far one desaturated so the treeline has depth.
  for (let band = 0; band < 2; band += 1) {
    const z = -0.7 + band * 0.9;
    const tone = band === 0 ? mixHex(colors.leafDark, colors.distant, 0.35) : colors.leafDark;
    const count = 12 - band * 3;
    for (let i = 0; i < count; i += 1) {
      const x = -1.6 + (i / (count - 1)) * 3.2 + (c.rng() - 0.5) * 0.16;
      const h = (0.24 + c.rng() * 0.14) * (band === 0 ? 0.8 : 1);
      const y = band === 0 ? 0.24 + c.rng() * 0.2 : 0.02 + c.rng() * 0.14;
      conifer(c, x, y, z, h, shade(tone, 0.9 + c.rng() * 0.3));
    }
  }
};

const villageRidge: LandmarkBuilder = (c) => {
  const { colors } = c;
  hillsOf(0.15, "broadleaf", 0.5)(c);
  const roofs = [0xb1503a, 0x8a5a45, 0x5c6b7a];
  for (let i = 0; i < 5; i += 1) {
    const x = -0.9 + i * 0.45 + (c.rng() - 0.5) * 0.15;
    const y = 0.34 + bell((x + 1.1) / 2.2, 0.8) * 0.3;
    hut(c, x, y, 0.55, 0.15 + c.rng() * 0.05, 0xefe7d6, roofs[i % 3]);
  }
  // A church tower gives the cluster a focal point.
  c.sink.solid.add("box", 0xefe7d6, { pos: [0.3, 0.62, 0.5], size: [0.12, 0.32, 0.12] });
  c.sink.solid.add("cone6", 0x5c6b7a, { pos: [0.3, 0.83, 0.5], size: [0.16, 0.16, 0.16] });
};

const bambooRidge: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, 0, 3.2, 0.34, shade(colors.mid, 0.92), -0.8, 1.6, 0.24, 2.0);
  for (let i = 0; i < 9; i += 1) {
    bamboo(c, -1.5 + (i / 8) * 3, 0.08 + c.rng() * 0.16, -0.3 + c.rng() * 1.0, 0.5 + c.rng() * 0.3);
  }
};

const riverBasin: LandmarkBuilder = (c) => {
  const { colors } = c;
  landMass(c, -1.3, 2.0, 0.44, shade(colors.mid, 0.9), -0.8, 1.4, 0.26, 2.0);
  landMass(c, 1.3, 2.0, 0.36, shade(colors.mid, 1.06), -0.8, 1.4, 0.26, 2.0);
  lagoon(c, 0, 3.4, 0.01, 0.7, 1.6);
  const tree = c.biome.trees[0] ?? "broadleaf";
  for (let i = 0; i < 8; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.6 + c.rng() * 1.1);
    if (tree === "palm") palm(c, x, 0.04, 0.4 + c.rng() * 0.5, 0.22, colors.leaf);
    else if (tree === "conifer") conifer(c, x, 0.04, 0.4 + c.rng() * 0.5, 0.2, shade(colors.leafDark, 1.05));
    else broadleaf(c, x, 0.04, 0.4 + c.rng() * 0.5, 0.2, shade(colors.leafDark, 1.0));
  }
};

const outbackRocks: LandmarkBuilder = (c) => {
  const { colors } = c;
  const red = mixHex(colors.rock, 0xb4552b, 0.5);
  landMass(c, 0, 3.6, 0.14, shade(colors.sand, 0.94), 0.4, 1.8, 0.12, 1.6);
  for (let i = 0; i < 4; i += 1) {
    const w = 0.5 + c.rng() * 0.7;
    const h = 0.3 + c.rng() * 0.45;
    c.sink.smooth.add("dome", shade(red, 0.85 + c.rng() * 0.35), { pos: [-1.2 + i * 0.85, 0.0, -0.6 + c.rng() * 0.8], size: [w * 1.6, h * 2, w] });
  }
  for (let i = 0; i < 5; i += 1) {
    const x = -1.5 + c.rng() * 3;
    c.sink.smooth.add("blob", shade(0x9a9a58, 0.9 + c.rng() * 0.3), { pos: [x, 0.06, 0.8 + c.rng() * 0.4], size: [0.2, 0.12, 0.16] });
  }
};

/* ------------------------------------------------------------------ registry */

const SPEC = (build: LandmarkBuilder, depth: number, boost = 1, landform = false): LandmarkSpec => ({ build, depth, boost, landform });

/** Exact-name table — every one of these is an authored landmark from levels.ts. */
const NAMED: Record<string, LandmarkSpec> = {
  pyramids: SPEC(pyramidsGiza, 24, 1.25, true),
  "Great Wall": SPEC(greatWall, 22, 1.2, true),
  "Eiffel Tower": SPEC(eiffel, 17, 1.3),
  "Mount Fuji": SPEC(mountFuji, 52, 2.0, true),
  "Mount Kilimanjaro": SPEC(kilimanjaro, 52, 2.0, true),
  "Taj Mahal": SPEC(tajMahal, 18, 1.15),
  "Wat Arun temple": SPEC(watArun, 17, 1.15),
  "steppe yurts": SPEC(steppeYurts, 11, 0.85, true),
  "Himalaya peaks": SPEC(peaksOf(true, 1.25), 56, 2.2, true),
  "Alpine peaks": SPEC(peaksOf(true, 1.15), 50, 2.0, true),
  Andes: SPEC(peaksOf(true, 1.2), 54, 2.1, true),
  "ice peak": SPEC(peaksOf(true, 1.1), 46, 1.9, true),
  "island peaks": SPEC(peaksOf(false, 0.95), 40, 1.7, true),
  "distant mountain": SPEC(peaksOf(true, 1.0), 44, 1.7, true),
  Colosseum: SPEC(colosseum, 16, 1.15),
  "Big Ben": SPEC(bigBen, 17, 1.25),
  windmills: SPEC(windmillsBuilder, 13, 1.05, true),
  "Greek island columns": SPEC(greekColumns, 14, 1.0),
  "fjord cliffs": SPEC(fjordCliffs, 34, 1.7, true),
  "Spanish plateau": SPEC(mesaOf(), 38, 1.6, true),
  "Grand Canyon": SPEC(mesaOf(), 42, 1.9, true),
  "canyon mesa": SPEC(mesaOf(), 40, 1.6, true),
  "highland plateau": SPEC(mesaOf(), 38, 1.5, true),
  "Niagara Falls": SPEC(genericFalls, 26, 1.4, true),
  "tepui falls": SPEC(genericFalls, 32, 1.6, true),
  "rainforest falls": SPEC(genericFalls, 26, 1.4, true),
  "Victoria Falls": SPEC(victoriaFalls, 24, 1.5, true),
  "Mayan pyramid": SPEC(mayanTemple, 20, 1.2, true),
  "Machu Picchu": SPEC(machuPicchu, 26, 1.4, true),
  "Christ the Redeemer": SPEC(christRedeemer, 30, 1.5, true),
  "Amazon River": SPEC(amazonRiver, 22, 1.2, true),
  "river plains": SPEC(riverBasin, 24, 1.1, true),
  "river basin": SPEC(riverBasin, 26, 1.05, true),
  "river hills": SPEC(riverBasin, 28, 1.05, true),
  "pampas grassland": SPEC(pampas, 30, 1.2, true),
  "coastal plains": SPEC(pampas, 30, 1.15, true),
  "open steppe": SPEC(pampas, 32, 1.2, true),
  "Galapagos arch": SPEC(galapagosArch, 20, 1.1, true),
  "coffee hills": SPEC(coffeeHills, 26, 1.2, true),
  "salt flat": SPEC(saltFlat, 32, 1.3, true),
  Uluru: SPEC(uluru, 34, 1.7, true),
  "Table Mountain": SPEC(tableMountain, 44, 2.0, true),
  "Great Rift escarpment": SPEC(riftEscarpment, 38, 1.7, true),
  "baobab grove": SPEC(baobabGrove, 13, 1.0, true),
  "Sahara dunes": SPEC(saharaDunes, 30, 1.4, true),
  "Namib dunes": SPEC(dunesOf(), 30, 1.4, true),
  "Arabian dunes": SPEC(dunesOf(), 30, 1.4, true),
  "market tents": SPEC(marketTents, 11, 0.85, true),
  "rainforest canopy": SPEC(rainforestCanopy, 20, 1.15, true),
  "Congo rainforest": SPEC(rainforestCanopy, 22, 1.2, true),
  "rainforest ridge": SPEC(rainforestCanopy, 24, 1.15, true),
  "torii gate": SPEC(toriiGate, 12, 0.95),
  "mountain temple": SPEC(mountainTemple, 26, 1.35, true),
  "limestone bay": SPEC(limestoneBay, 28, 1.35, true),
  "Black Forest": SPEC(coniferRidge, 26, 1.2, true),
  "northern forest": SPEC(coniferRidge, 28, 1.2, true),
  "pine ridge": SPEC(coniferRidge, 28, 1.15, true),
  "volcanic cones": SPEC(volcano, 36, 1.7, true),
  "Mount Erebus": SPEC(volcano, 42, 1.9, true),
  "volcano highlands": SPEC(volcano, 36, 1.6, true),
  "volcanic isle": SPEC(volcano, 34, 1.5, true),
  "volcanic coast": SPEC(volcano, 34, 1.5, true),
  "Panama canal locks": SPEC(panamaLocks, 16, 1.05, true),
  "research domes": SPEC(researchDomes, 13, 0.95, true),
  "South Pole marker": SPEC(southPoleMarker, 12, 0.9, true),
  "iceberg field": SPEC(icebergField, 28, 1.45, true),
  "sea ice": SPEC(icebergField, 30, 1.35, true),
  "ice sheet": SPEC(iceCliff, 32, 1.4, true),
  "ice shelf": SPEC(iceCliff, 30, 1.35, true),
  "glacier wall": SPEC(iceCliff, 30, 1.5, true),
  "snow ridge": SPEC(snowRidge, 34, 1.3, true),
  "polar hills": SPEC(snowRidge, 36, 1.3, true),
  "rock valley": SPEC(rockValley, 32, 1.4, true),
  "coral coast": SPEC(coralCoast, 22, 1.1, true),
  "coral atoll": SPEC(coralCoast, 24, 1.1, true),
  "island lagoon": SPEC(coralCoast, 24, 1.1, true),
  "island archipelago": SPEC(coralCoast, 26, 1.2, true),
  "rock islands": SPEC(limestoneBay, 26, 1.25, true),
  "reef coast": SPEC(coralCoast, 22, 1.1, true),
  "Caribbean cove": SPEC(coralCoast, 22, 1.1, true),
  "Caribbean coast": SPEC(coralCoast, 22, 1.1, true),
  "Atlantic coast": SPEC(coastalBluff, 26, 1.2, true),
  "coastal bluff": SPEC(coastalBluff, 28, 1.15, true),
  "harbor hills": SPEC(harbourHills, 24, 1.1, true),
  "island ridge": SPEC(coralCoast, 26, 1.15, true),
  "savanna ridge": SPEC(savannaRidge, 28, 1.2, true),
  "acacia plain": SPEC(acaciaPlain, 24, 1.05, true),
  "bamboo ridge": SPEC(bambooRidge, 20, 1.0, true),
  "village ridge": SPEC(villageRidge, 26, 1.1, true),
  "meadow hills": SPEC(hillsOf(0.1, "broadleaf", 0.6), 28, 1.15, true),
  "park hills": SPEC(hillsOf(0.15, "broadleaf", 0.8), 26, 1.15, true),
  "distant highland": SPEC(hillsOf(0.25, "conifer", 0.5), 32, 1.3, true),
  "highland slope": SPEC(hillsOf(0.25, "broadleaf", 0.5), 30, 1.3, true),
  outback: SPEC(outbackRocks, 30, 1.3, true),
};

/**
 * Substring rules, in priority order — the same technique the 2D game uses, and
 * the reason an unrecognised name still lands on something sensible rather than
 * on a grey box.
 */
const PATTERNS: [RegExp, LandmarkSpec][] = [
  [/pyramid/i, SPEC(pyramidsGiza, 24, 1.25, true)],
  [/great wall/i, SPEC(greatWall, 22, 1.2, true)],
  [/eiffel/i, SPEC(eiffel, 17, 1.3)],
  [/fuji/i, SPEC(mountFuji, 52, 2.0, true)],
  [/kilimanjaro/i, SPEC(kilimanjaro, 52, 2.0, true)],
  [/taj/i, SPEC(tajMahal, 18, 1.15)],
  [/temple|wat |shrine|pagoda/i, SPEC(watArun, 18, 1.15, true)],
  [/yurt/i, SPEC(steppeYurts, 11, 0.85, true)],
  [/torii/i, SPEC(toriiGate, 12, 0.95)],
  [/colosseum|amphithe/i, SPEC(colosseum, 16, 1.15)],
  [/big ben|clock tower/i, SPEC(bigBen, 17, 1.25)],
  [/windmill/i, SPEC(windmillsBuilder, 13, 1.05, true)],
  [/column|acropolis|parthenon/i, SPEC(greekColumns, 14, 1.0)],
  [/fjord/i, SPEC(fjordCliffs, 34, 1.7, true)],
  [/canyon|mesa|plateau|butte/i, SPEC(mesaOf(), 40, 1.7, true)],
  [/victoria falls/i, SPEC(victoriaFalls, 24, 1.5, true)],
  [/falls|waterfall|cataract/i, SPEC(genericFalls, 26, 1.4, true)],
  [/machu/i, SPEC(machuPicchu, 26, 1.4, true)],
  [/redeemer|statue/i, SPEC(christRedeemer, 30, 1.5, true)],
  [/amazon|river/i, SPEC(riverBasin, 26, 1.1, true)],
  [/pampas|steppe|grassland|prairie|plain/i, SPEC(pampas, 30, 1.2, true)],
  [/arch/i, SPEC(galapagosArch, 20, 1.1, true)],
  [/coffee|terrace/i, SPEC(coffeeHills, 26, 1.2, true)],
  [/salt/i, SPEC(saltFlat, 32, 1.3, true)],
  [/uluru|monolith/i, SPEC(uluru, 34, 1.7, true)],
  [/table mountain/i, SPEC(tableMountain, 44, 2.0, true)],
  [/escarpment|rift/i, SPEC(riftEscarpment, 38, 1.7, true)],
  [/baobab/i, SPEC(baobabGrove, 13, 1.0, true)],
  [/dune|sahara|namib|desert/i, SPEC(dunesOf(), 30, 1.4, true)],
  [/market|bazaar|tent/i, SPEC(marketTents, 11, 0.85, true)],
  [/rainforest|jungle|canopy/i, SPEC(rainforestCanopy, 22, 1.15, true)],
  [/limestone|karst/i, SPEC(limestoneBay, 28, 1.35, true)],
  [/forest|pine|taiga|woods/i, SPEC(coniferRidge, 28, 1.2, true)],
  [/volcan|erebus|crater/i, SPEC(volcano, 36, 1.7, true)],
  [/canal|lock/i, SPEC(panamaLocks, 16, 1.05, true)],
  [/research|station|dome|base/i, SPEC(researchDomes, 13, 0.95, true)],
  [/south pole|marker/i, SPEC(southPoleMarker, 12, 0.9, true)],
  [/iceberg|sea ice/i, SPEC(icebergField, 28, 1.45, true)],
  [/ice shelf|ice sheet|glacier|ice wall/i, SPEC(iceCliff, 30, 1.4, true)],
  [/snow|polar/i, SPEC(snowRidge, 34, 1.3, true)],
  [/coral|atoll|lagoon|reef|island|isle|cove|bay/i, SPEC(coralCoast, 24, 1.15, true)],
  [/coast|shore|harbor|harbour|cliff|bluff/i, SPEC(coastalBluff, 26, 1.2, true)],
  [/savanna|acacia/i, SPEC(savannaRidge, 28, 1.2, true)],
  [/bamboo/i, SPEC(bambooRidge, 20, 1.0, true)],
  [/village|town|city|houses/i, SPEC(villageRidge, 26, 1.1, true)],
  [/outback|scrub/i, SPEC(outbackRocks, 30, 1.3, true)],
  [/rock|stone|boulder|valley/i, SPEC(rockValley, 32, 1.4, true)],
  [/peak|mountain|alp|andes|himalaya|massif|summit/i, SPEC(peaksOf(true, 1.15), 48, 1.9, true)],
  [/highland|hill|ridge|slope|meadow|park/i, SPEC(hillsOf(0.2, "broadleaf", 0.6), 28, 1.2, true)],
];

/** Last resort, chosen from the biome so even an unknown name fits its continent. */
function fallbackFor(biome: Biome): LandmarkSpec {
  switch (biome.key) {
    case "polar":
      return SPEC(snowRidge, 34, 1.3, true);
    case "desert":
    case "salt":
      return SPEC(dunesOf(), 30, 1.4, true);
    case "rainforest":
      return SPEC(rainforestCanopy, 22, 1.15, true);
    case "tropical-coast":
      return SPEC(coralCoast, 24, 1.15, true);
    case "savanna":
      return SPEC(savannaRidge, 28, 1.2, true);
    case "alpine":
      return SPEC(peaksOf(true, 1.15), 48, 1.9, true);
    case "highland":
      return SPEC(mesaOf(), 40, 1.7, true);
    case "volcanic":
      return SPEC(volcano, 36, 1.7, true);
    case "steppe":
      return SPEC(pampas, 30, 1.2, true);
    case "outback":
      return SPEC(outbackRocks, 30, 1.3, true);
    case "forest":
    case "bamboo":
      return SPEC(coniferRidge, 28, 1.2, true);
    default:
      return SPEC(hillsOf(0.2, "broadleaf", 0.6), 28, 1.2, true);
  }
}

export interface Resolved extends LandmarkSpec {
  /** False when the model came from a generic category or the biome fallback. */
  specific: boolean;
}

export function resolveLandmark(name: string, biome: Biome): Resolved {
  const exact = NAMED[name];
  if (exact) return { ...exact, specific: true };
  for (const [pattern, spec] of PATTERNS) {
    if (pattern.test(name)) return { ...spec, specific: false };
  }
  return { ...fallbackFor(biome), specific: false };
}

/** Every name that has a hand-built model — used by the layer to report coverage. */
export const NAMED_LANDMARKS: string[] = Object.keys(NAMED);

/**
 * The species builders, shared with the scatter layer so a conifer in the
 * middle ground and a conifer in a landmark's treeline are the same tree.
 */
export const treeKit = { conifer, broadleaf, palm, acacia, baobab, bamboo, hut };
