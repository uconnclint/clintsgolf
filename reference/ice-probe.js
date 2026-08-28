/**
 * ice-probe.js — hazard-vs-shelf legibility measurement. NOT part of the game.
 *
 *   import('/reference/ice-probe.js?v=1').then(m => m.install())
 *   __ice.measure(125)
 *
 * Why a third probe file rather than reusing the two that exist: `probe.js`
 * reports hue but takes its hazard sample from an UN-eroded layer diff (so
 * antialiased silhouette pixels report the backdrop as hazard), and
 * `hazard-probe.js` erodes correctly but reports luminance only. This one is
 * the intersection: eroded layer-diff masks, reported in L *and* hue, with the
 * top sheet and the cut-face section separated — they answer to different
 * budgets and a number that averages them is a number about nothing.
 *
 * The walkable shelf is sampled from the SHIPPED frame (everything visible)
 * with the hazard and prop masks dilated and subtracted, rather than from a
 * frame with the hazard layer hidden: terrain.ts tints its own skin under a
 * hazard span, so "the ground where the ice would be" is not the same colour as
 * the shelf a child actually stands on.
 */

const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

export const lum = (r, g, b) =>
  0.2126 * s2l(r / 255) + 0.7152 * s2l(g / 255) + 0.0722 * s2l(b / 255);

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

/** Classroom glare: veiling luminance over a reduced gain. Hue is preserved. */
export const glare = ([r, g, b]) => [r, g, b].map((v) => Math.min(255, v * 0.72 + 46));

export const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

export function hueGap(a, b) {
  if (a < 0 || b < 0) return -1;
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

const f4 = (v) => Math.round(v * 10000) / 10000;
const f1 = (v) => Math.round(v * 10) / 10;
const f2 = (v) => Math.round(v * 100) / 100;

function describe(rgb, extra = {}) {
  const r = rgb.map((v) => Math.round(v));
  const gl = glare(r);
  return {
    rgb: r,
    L: f4(lum(r[0], r[1], r[2])),
    hue: f1(hue(r[0], r[1], r[2])),
    C: f4(chroma(r[0], r[1], r[2])),
    gL: f4(lum(gl[0], gl[1], gl[2])),
    ...extra,
  };
}

export function install() {
  const g = window.__golf;
  if (!g) throw new Error("no __golf harness");

  const canvasEl = () =>
    Array.from(document.querySelectorAll("canvas")).sort(
      (a, b) => b.width * b.height - a.width * a.height,
    )[0];

  function grab() {
    const c = canvasEl();
    const off = document.createElement("canvas");
    off.width = c.width;
    off.height = c.height;
    const ctx = off.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  }

  function frame() {
    g.setTime(8.0);
    g.step(1 / 120);
  }

  function settle(hole, preset) {
    g.gotoHole(hole);
    g.camera(preset);
    for (let i = 0; i < 90; i += 1) g.step(1 / 120);
    frame();
  }

  /** |A - B| > t, per pixel. */
  function diffMask(A, B, t = 14) {
    const n = A.w * A.h;
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      const d =
        Math.abs(A.data[p] - B.data[p]) +
        Math.abs(A.data[p + 1] - B.data[p + 1]) +
        Math.abs(A.data[p + 2] - B.data[p + 2]);
      if (d > t) m[i] = 1;
    }
    return m;
  }

  /** Morphological erode by a square radius r. */
  function erode(m, w, h, r) {
    const out = new Uint8Array(w * h);
    for (let y = r; y < h - r; y += 1) {
      for (let x = r; x < w - r; x += 1) {
        const i = y * w + x;
        if (!m[i]) continue;
        let ok = 1;
        for (let dy = -r; dy <= r && ok; dy += 1) {
          for (let dx = -r; dx <= r; dx += 1) {
            if (!m[(y + dy) * w + (x + dx)]) { ok = 0; break; }
          }
        }
        out[i] = ok;
      }
    }
    return out;
  }

  /** Morphological dilate by a square radius r. */
  function dilate(m, w, h, r) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!m[y * w + x]) continue;
        for (let dy = -r; dy <= r; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -r; dx <= r; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            out[yy * w + xx] = 1;
          }
        }
      }
    }
    return out;
  }

  function stats(frameData, mask) {
    const { data, w, h } = frameData;
    let r = 0, gg = 0, b = 0, n = 0;
    const values = [];
    for (let i = 0; i < w * h; i += 1) {
      if (!mask[i]) continue;
      const p = i * 4;
      r += data[p]; gg += data[p + 1]; b += data[p + 2]; n += 1;
      values.push(lum(data[p], data[p + 1], data[p + 2]));
    }
    if (!n) return null;
    values.sort((a, c) => a - c);
    const q = (t) => values[Math.min(n - 1, Math.floor(t * n))];
    return describe([r / n, gg / n, b / n], {
      n,
      L05: f4(q(0.05)),
      L50: f4(q(0.5)),
      L95: f4(q(0.95)),
      Lmax: f4(values[n - 1]),
    });
  }

  /**
   * The ball's screen position is a constant of the `tee` preset — see the note
   * in probe.js. The shelf strip hangs off the bottom of it.
   */
  const BALL = { cx: 0.1494, cy: 0.6353, ry: 25 / 1600 };

  function stripMask(w, h, opts = {}) {
    const m = new Uint8Array(w * h);
    const by1 = Math.round((BALL.cy + BALL.ry) * h);
    const y0 = by1 + (opts.gap ?? 6);
    const y1 = Math.min(h - 1, y0 + (opts.rows ?? 100));
    const cx = Math.round(BALL.cx * w);
    const x0 = Math.max(0, cx - Math.round((opts.cols ?? 1200) / 2));
    const x1 = Math.min(w - 1, x0 + (opts.cols ?? 1200));
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) m[y * w + x] = 1;
    return m;
  }

  const andNot = (a, b) => {
    const out = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i += 1) out[i] = a[i] && !b[i] ? 1 : 0;
    return out;
  };

  /**
   * The walkable surface AROUND one hazard: its mask dilated into a ring, with
   * every hazard and prop pixel dilated and subtracted, and the whole thing
   * restricted to the rows the hazard itself occupies.
   *
   * The row restriction is the part that is not optional. An unrestricted ring
   * around a hazard sitting near the top of the slab reaches over the lip and
   * samples the backdrop, which on a polar hole is a near-black band — it put
   * hole 125's "shelf" at L 0.247 with a 5th percentile of 0.007, i.e. it was
   * reporting the sky-side ridge as the ground the child is standing on.
   */
  function surroundMask(mask, blocked, w, h, radius = 26) {
    let y0 = h, y1 = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!mask[y * w + x]) continue;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        break;
      }
      for (let x = w - 1; x >= 0; x -= 1) {
        if (!mask[y * w + x]) continue;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        break;
      }
    }
    const ring = dilate(mask, w, h, radius);
    const out = new Uint8Array(w * h);
    for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        out[i] = ring[i] && !blocked[i] ? 1 : 0;
      }
    }
    return out;
  }

  /**
   * One hole, one preset, everything measured off the same settled frame.
   *
   * kind defaults to 'ice'; pass 'sand' / 'rough' / 'water' to probe another.
   */
  function measure(hole, preset = "tee", kind = "ice", r = 3) {
    const H = () => window.__golfHazards;
    settle(hole, preset);

    // --- frames -----------------------------------------------------------
    const A = grab();                                   // shipped frame
    g.setLayerVisible("water", false); frame();
    const noLayer = grab();                             // whole hazard layer off
    g.setLayerVisible("water", true); frame();

    const { w, h } = A;
    const layerMask = erode(diffMask(A, noLayer), w, h, r);

    let sheet = null, section = null, present = false;
    let sheetMask = null;
    if (H() && H().setKindVisible(kind, true) > 0) {
      present = true;
      // section only
      H().setSectionVisible(kind, false); frame();
      const noSection = grab();
      H().setSectionVisible(kind, true); frame();
      const sectionMask = erode(diffMask(A, noSection), w, h, r);
      section = stats(A, sectionMask);

      // sheet only: hide the section first, then toggle the whole kind
      H().setSectionVisible(kind, false); frame();
      const withSheet = grab();
      H().setKindVisible(kind, false); frame();
      const withoutKind = grab();
      H().setKindVisible(kind, true);
      H().setSectionVisible(kind, true); frame();
      sheetMask = erode(diffMask(withSheet, withoutKind), w, h, r);
      sheet = stats(withSheet, sheetMask);
    }

    // --- the walkable shelf, with hazard + props subtracted -----------------
    g.setLayerVisible("props", false); frame();
    const noProps = grab();
    g.setLayerVisible("props", true); frame();
    const propsMask = diffMask(A, noProps);
    const exclude = dilate(
      (() => {
        const u = new Uint8Array(w * h);
        const raw = diffMask(A, noLayer);
        for (let i = 0; i < w * h; i += 1) u[i] = raw[i] || propsMask[i] ? 1 : 0;
        return u;
      })(),
      w, h, r + 1,
    );
    // Under the ball, which is where the review's own strip is taken...
    const shelfAtBall = stats(A, andNot(stripMask(w, h), exclude));
    // ...and beside the hazard, which is the pair a child actually compares.
    const shelf = sheetMask ? stats(A, surroundMask(sheetMask, exclude, w, h)) : shelfAtBall;

    const pair = (a, b) =>
      a && b
        ? {
            ratio: f2(ratio(a.L, b.L)),
            glareRatio: f2(ratio(a.gL, b.gL)),
            hueGap: f1(hueGap(a.hue, b.hue)),
          }
        : null;

    const wholeLayer = stats(A, layerMask);
    return {
      hole, preset, kind, present,
      shelf,
      shelfAtBall,
      sheet,
      section,
      wholeLayer,
      "shelf|sheet": pair(shelf, sheet),
      "shelf|section": pair(shelf, section),
      "shelfAtBall|wholeLayer": pair(shelfAtBall, wholeLayer),
    };
  }

  const api = { measure, grab, frame, settle, stats, diffMask, erode, dilate, stripMask, surroundMask, BALL };
  window.__ice = api;
  return api;
}
