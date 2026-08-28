/**
 * hazard-probe.js — measurement tools for the hazards review. NOT part of the game.
 *
 * Load it from the console (or from an automated harness) with:
 *
 *   import('/reference/hazard-probe.js').then(m => m.install())
 *
 * It exists because "sample the sand pixels" is not a thing a reviewer can do by
 * hand: the sand is a few hundred rows of a 2560x1600 frame, it is partly
 * occluded by props, and half of what looks like sand is the terrain's own tint
 * showing through. So the footprint is found by DIFFERENCING two frames — one
 * with the surface drawn, one with it hidden — which is the same layer-isolation
 * technique the terrain workstream used to prove the attribution in the first
 * place, applied one hazard at a time.
 *
 * Two details that are not optional:
 *
 *  • The mask is ERODED. An antialiased silhouette pixel is a blend of the
 *    hazard and whatever is behind it, so an un-eroded mask reports the
 *    backdrop's luminance as the hazard's — it produced a 0.91 "ice" reading on
 *    a sheet whose 99th percentile is 0.09.
 *  • The top sheet and the cut-face section are measured SEPARATELY. They
 *    answer to different budgets: the ball can rest on the sheet and cannot rest
 *    on a vertical cross-section, and a number that averages them is a number
 *    about nothing.
 */

const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** WCAG relative luminance of an sRGB pixel triple. */
export const luma = (r, g, b) =>
  0.2126 * s2l(r / 255) + 0.7152 * s2l(g / 255) + 0.0722 * s2l(b / 255);

export const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Measured on screen, not assumed: a white ball renders L = 0.96. */
export const BALL_WHITE = 0.96;
/** The polar ball is orange — 0xffe9d0 renders as (249, 220, 172). */
export const BALL_ORANGE = luma(249, 220, 172);

export function install() {
  const g = window.__golf;
  if (!g) throw new Error("no __golf harness");

  const canvas = () =>
    Array.from(document.querySelectorAll("canvas")).sort(
      (a, b) => b.width * b.height - a.width * a.height,
    )[0];

  function grab() {
    const c = canvas();
    const off = document.createElement("canvas");
    off.width = c.width;
    off.height = c.height;
    const ctx = off.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  }

  /** One deterministic frame, clock pinned exactly as CRITIC_PROTOCOL.md pins it. */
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

  function maskStats(mutate, r = 2) {
    mutate(true);
    frame();
    const on = grab();
    mutate(false);
    frame();
    const off = grab();
    mutate(true);
    frame();

    const w = on.width;
    const h = on.height;
    const a = on.data;
    const b = off.data;
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const d =
          Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        if (d >= 14) m[y * w + x] = 1;
      }
    }
    const values = [];
    let cx = 0;
    let cy = 0;
    let rs = 0;
    let gs = 0;
    let bs = 0;
    for (let y = r; y < h - r; y += 1) {
      for (let x = r; x < w - r; x += 1) {
        if (!m[y * w + x]) continue;
        let ok = true;
        for (let dy = -r; dy <= r && ok; dy += 1) {
          for (let dx = -r; dx <= r; dx += 1) {
            if (!m[(y + dy) * w + (x + dx)]) {
              ok = false;
              break;
            }
          }
        }
        if (!ok) continue;
        const i = (y * w + x) * 4;
        values.push(luma(a[i], a[i + 1], a[i + 2]));
        cx += x;
        cy += y;
        rs += a[i];
        gs += a[i + 1];
        bs += a[i + 2];
      }
    }
    if (!values.length) return { n: 0 };
    values.sort((p, q) => p - q);
    const n = values.length;
    const q = (t) => values[Math.min(n - 1, Math.floor(t * n))];
    return {
      n,
      cx: Math.round(cx / n),
      cy: Math.round(cy / n),
      rgb: [Math.round(rs / n), Math.round(gs / n), Math.round(bs / n)],
      p05: q(0.05),
      p50: q(0.5),
      p90: q(0.9),
      p99: q(0.99),
      max: values[n - 1],
    };
  }

  const f3 = (v) => Math.round(v * 1000) / 1000;
  const f2 = (v) => Math.round(v * 100) / 100;

  function report(st) {
    if (!st.n) return { n: 0 };
    return {
      n: st.n,
      at: [st.cx, st.cy],
      rgb: st.rgb,
      L50: f3(st.p50),
      L90: f3(st.p90),
      Lmax: f3(st.max),
      white50: f2(ratio(st.p50, BALL_WHITE)),
      whiteWorst: f2(ratio(st.max, BALL_WHITE)),
      orange50: f2(ratio(st.p50, BALL_ORANGE)),
      orangeWorst: f2(ratio(st.max, BALL_ORANGE)),
    };
  }

  /** The top sheet only — measured on a frame where the section is already hidden. */
  function sheet(kind, r) {
    const H = window.__golfHazards;
    H.setSectionVisible(kind, false);
    const st = maskStats((v) => H.setKindVisible(kind, v), r);
    H.setSectionVisible(kind, true);
    frame();
    return st;
  }

  /** The cut-face section only. Exempt from the ball's budget; reported anyway. */
  function section(kind, r) {
    const H = window.__golfHazards;
    return maskStats((v) => H.setSectionVisible(kind, v), r);
  }

  /**
   * The washed-screen decoy test.
   *
   * A player scanning a 200 px store thumbnail sees VALUE first, shape second,
   * hue a distant third — so "can a child find the ball" is, mechanically,
   * "how many connected blobs on the play strip sit in the ball's value band and
   * the ball's size band". Both bands are parameters rather than constants
   * because the polar ball is orange and a different value from the white one.
   */
  function decoys(opts = {}) {
    const img = grab();
    const w = img.width;
    const h = img.height;
    const d = img.data;
    const y0 = Math.floor(h * (opts.y0 ?? 0.6));
    const y1 = Math.floor(h * (opts.y1 ?? 0.78));
    const lo = opts.lo ?? 0.45;
    // The ball is 0.26 world units in radius. At capture resolution it measures
    // about 30 px across; anything from a third of that to three times it is
    // close enough in size to be confusable at thumbnail scale.
    const minPx = opts.minPx ?? 10;
    const maxPx = opts.maxPx ?? 95;
    const mark = new Uint8Array(w * h);
    for (let y = y0; y < y1; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (luma(d[i], d[i + 1], d[i + 2]) >= lo) mark[y * w + x] = 1;
      }
    }
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const all = [];
    for (let y = y0; y < y1; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const start = y * w + x;
        if (!mark[start] || seen[start]) continue;
        let top = 0;
        stack[top++] = start;
        seen[start] = 1;
        let area = 0;
        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;
        while (top > 0) {
          const p = stack[--top];
          const py = (p / w) | 0;
          const px = p - py * w;
          area += 1;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          const nb = [p - 1, p + 1, p - w, p + w];
          for (let k = 0; k < 4; k += 1) {
            const q = nb[k];
            if (q < 0 || q >= w * h) continue;
            const qy = (q / w) | 0;
            if (qy < y0 || qy >= y1) continue;
            if (Math.abs(q - qy * w - px) > 1) continue;
            if (!mark[q] || seen[q]) continue;
            seen[q] = 1;
            stack[top++] = q;
          }
        }
        all.push({ area, w: maxX - minX + 1, h: maxY - minY + 1, x: minX, y: minY });
      }
    }
    const hits = all.filter(
      (b) => Math.max(b.w, b.h) >= minPx && Math.max(b.w, b.h) <= maxPx && b.area >= minPx * 4,
    );
    return { count: hits.length, hits: hits.sort((a, b) => b.area - a.area).slice(0, 20), total: all.length };
  }

  const api = { grab, frame, settle, maskStats, report, sheet, section, decoys, luma, ratio, canvas };
  window.__probe = api;
  return api;
}
