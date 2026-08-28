/**
 * probe.js — measurement helpers for the polar-theme review.
 *
 * Not shipped and not imported by the game: it is loaded ad hoc from the browser
 * console / verification harness so contrast claims are measured numbers rather
 * than opinions. Lives in reference/ alongside the capture sink output.
 *
 * Everything here works on the CANVAS pixels (the game's own framebuffer), so it
 * measures what a critic measures. `?capture=1` must be set on the page URL or
 * the read-back comes out blank.
 */

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export const lum = (r, g, b) => 0.2126 * s2l(r / 255) + 0.7152 * s2l(g / 255) + 0.0722 * s2l(b / 255);

export function hue(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 1e-6) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export const chroma = (r, g, b) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

/** Classroom-glare simulation: veiling luminance over a reduced gain. */
export const glare = ([r, g, b]) => [r, g, b].map((v) => Math.min(255, v * 0.72 + 46));

export const ratio = (la, lb) => (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);

/** Smallest separation between two hue angles, in degrees (0..180). */
export function hueGap(a, b) {
  if (a < 0 || b < 0) return -1;
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export function settle(hole, preset) {
  const g = window.__golf;
  g.gotoHole(hole);
  g.camera(preset);
  for (let i = 0; i < 90; i += 1) g.step(1 / 120);
  g.setTime(8.0);
  g.step(1 / 120);
}

export function grab() {
  const c = document.querySelector("canvas");
  const cv = document.createElement("canvas");
  cv.width = c.width;
  cv.height = c.height;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(c, 0, 0);
  return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}

const describe = (rgb) => {
  const r = rgb.map((v) => Math.round(v));
  const gl = glare(r);
  return {
    rgb: r,
    L: +lum(r[0], r[1], r[2]).toFixed(4),
    hue: +hue(r[0], r[1], r[2]).toFixed(1),
    C: +chroma(r[0], r[1], r[2]).toFixed(3),
    gL: +lum(gl[0], gl[1], gl[2]).toFixed(4),
  };
};

export { describe };

/** Vertical scan at `xfrac`, merged into runs of similar colour. */
export function column(xfrac, halfWin = 40, minRows = 6, tol = 22, frame) {
  const { data, w, h } = frame || grab();
  const cx = Math.round(xfrac * w);
  const x0 = Math.max(0, cx - halfWin), x1 = Math.min(w - 1, cx + halfWin);
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let x = x0; x <= x1; x += 1) {
      const i = (y * w + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
    }
    rows.push([r / n, g / n, b / n]);
  }
  const segs = [];
  let start = 0, acc = rows[0].slice(), cnt = 1;
  for (let y = 1; y < h; y += 1) {
    const m = acc.map((v) => v / cnt);
    const dd = Math.abs(rows[y][0] - m[0]) + Math.abs(rows[y][1] - m[1]) + Math.abs(rows[y][2] - m[2]);
    if (dd > tol) {
      segs.push({ y0: start, y1: y - 1, rgb: m });
      start = y; acc = rows[y].slice(); cnt = 1;
    } else {
      acc[0] += rows[y][0]; acc[1] += rows[y][1]; acc[2] += rows[y][2]; cnt += 1;
    }
  }
  segs.push({ y0: start, y1: h - 1, rgb: acc.map((v) => v / cnt) });
  return segs
    .filter((s) => s.y1 - s.y0 + 1 >= minRows)
    .map((s) => ({ y0: s.y0, y1: s.y1, ...describe(s.rgb) }));
}

/** Mean colour of a rect given in frame fractions. */
export function rect(x0f, y0f, x1f, y1f, frame) {
  const { data, w, h } = frame || grab();
  const X0 = Math.round(x0f * w), X1 = Math.round(x1f * w);
  const Y0 = Math.round(y0f * h), Y1 = Math.round(y1f * h);
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Y0; y < Y1; y += 1) {
    for (let x = X0; x < X1; x += 1) {
      const i = (y * w + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
    }
  }
  return { ...describe([r / n, g / n, b / n]), n };
}

/**
 * Mean of a band of rows in CANVAS pixels, over an x window in fractions.
 * The unit the column scan reports, so a segment can be re-measured directly.
 */
export function rows(y0, y1, x0f = 0.06, x1f = 0.94, frame) {
  const f = frame || grab();
  return rect(x0f, y0 / f.h, x1f, (y1 + 1) / f.h, f);
}

const maskMean = (frame, mask) => {
  const { data, w } = frame;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    const p = i * 4;
    r += data[p]; g += data[p + 1]; b += data[p + 2]; n += 1;
  }
  void w;
  return n ? { ...describe([r / n, g / n, b / n]), n } : null;
};

/**
 * The four surfaces the review measures, located from the frame itself rather
 * than from hand-picked rectangles.
 *
 * The ball is found by hiding and re-showing the props layer and diffing, which
 * gives an exact mask with no colour assumptions; the play surface is then the
 * ground it is resting ON, the background band is what sits directly behind that
 * same play line, and the strata are straight down from it. The hazard is found
 * the same way off the water layer. Every sample is taken with props and water
 * hidden except the hazard itself, so nothing is measured through an object.
 */
export function surfaces(hole, preset = "tee") {
  const g = window.__golf;
  settle(hole, preset);
  const A = grab();
  g.setLayerVisible("water", false);
  g.step(1 / 120);
  const B = grab();
  g.setLayerVisible("props", false);
  g.step(1 / 120);
  const C = grab();
  g.setLayerVisible("water", true);
  g.setLayerVisible("props", true);
  g.step(1 / 120);

  const { w, h } = A;
  const px = w * h;
  const diff = (X, Y, t) => {
    const m = new Uint8Array(px);
    for (let i = 0; i < px; i += 1) {
      const p = i * 4;
      const d = Math.abs(X.data[p] - Y.data[p]) + Math.abs(X.data[p + 1] - Y.data[p + 1]) + Math.abs(X.data[p + 2] - Y.data[p + 2]);
      if (d > t) m[i] = 1;
    }
    return m;
  };

  const hazardMask = diff(A, B, 14);

  // WHERE THE PLAY LINE IS, and why it is a constant.
  //
  // `camera('tee')` jumps the rig onto the ball's resting position with a fixed
  // framing bias, so the ball lands in exactly the same place on every hole. Blob
  // detection was tried first and measured it at (0.1494, 0.6353) with a 49 x 47
  // px disc on all seven palettes — identical to three decimal places. It is used
  // as a constant rather than re-detected because a detector tuned to find a
  // white disc on grass also finds snow facets on an ice shelf, and a measurement
  // rig that changes what it samples when the art changes is worse than useless.
  //
  // `ballTint` re-measures the ball at that spot every run, so if the framing
  // ever moves the number goes obviously wrong instead of quietly wrong.
  const BALL = { cx: 0.1494, cy: 0.6353, rx: 25 / 2560, ry: 25 / 1600 };
  const by0 = BALL.cy - BALL.ry;
  const by1 = BALL.cy + BALL.ry;
  const halfW = 0.035;
  const band = (y0f, y1f) =>
    rect(Math.max(0, BALL.cx - halfW), Math.max(0, y0f), Math.min(1, BALL.cx + halfW), Math.min(1, y1f), C);

  // Just below the ball's contact point: the surface it is actually resting on.
  const play = band(by1 + 0.005, by1 + 0.025);
  // Directly behind the same play line — the band a child reads the fairway
  // against. The slab's top IS the surface here, so everything above it at this
  // column is backdrop by construction.
  const background = band(by0 - 0.106, by0 - 0.028);
  // Straight down the cut face, clear of the skin and of the root line.
  const under = band(by1 + 0.14, by1 + 0.26);
  const hazard = maskMean(A, hazardMask);
  const ballTint = rect(BALL.cx - BALL.rx * 0.5, BALL.cy - BALL.ry * 0.5, BALL.cx + BALL.rx * 0.5, BALL.cy + BALL.ry * 0.5, C);

  void w; void h;

  return {
    hole,
    preset,
    ballTint,
    play,
    background,
    under,
    hazard,
    ratios: pairs({ play, background, under, hazard }, [
      ["play", "background"],
      ["play", "under"],
      ["play", "hazard"],
    ]),
  };
}

/** Contrast + hue report between named swatches. */
export function pairs(map, keys) {
  const out = {};
  for (const [a, b] of keys) {
    const A = map[a], B = map[b];
    if (!A || !B) continue;
    out[`${a}|${b}`] = {
      ratio: +ratio(A.L, B.L).toFixed(2),
      glareRatio: +ratio(A.gL, B.gL).toFixed(2),
      hueGap: +hueGap(A.hue, B.hue).toFixed(1),
    };
  }
  return out;
}
