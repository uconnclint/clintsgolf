#!/usr/bin/env python3
"""Measure the off-screen marker's edge contrast on real captured frames.

For every point on the badge's true silhouette (supplied by `badgeOutline()`,
so this walks the real pointed tip and rounded tail rather than a bounding box):

  background = median luminance of the frame just outside the badge
  edge       = max contrast between the background and any pixel in the band
               that spans gold -> dark ring -> light ring

`edge` is what the eye has to work with at that point, and the badge's honest
score is the MINIMUM of it around the whole perimeter.

Also reports the rendered luminance of each ring, so the structural guarantee
can be evaluated against arbitrary backgrounds rather than only the ones that
happen to be in frame.
"""
import json
import sys
import numpy as np
from PIL import Image

CAPTURES = "/Users/clintonmcleod/AI/clintsgolf/reference/captures"


def srgb_to_linear(a):
    a = a / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def luma_img(rgb):
    lin = srgb_to_linear(rgb.astype(np.float64))
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


def contrast(a, b):
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def at(L, x, y):
    h, w = L.shape
    xi, yi = int(round(x)), int(round(y))
    if xi < 0 or yi < 0 or xi >= w or yi >= h:
        return None
    return float(L[yi, xi])


def run(tag, preset="tee"):
    probe = json.load(open(f"{CAPTURES}/{tag}-probe-{preset}.png"))
    rows = []
    for entry in probe:
        pin = entry.get("pin") or {}
        rect = pin.get("markerRect")
        outline = pin.get("markerOutline")
        if not rect or not outline:
            rows.append((entry["hole"], None))
            continue
        img = Image.open(f"{CAPTURES}/{tag}-hole{entry['hole']}-{preset}.png").convert("RGB")
        L = luma_img(np.asarray(img))
        h, w = L.shape
        qw = (rect["u1"] - rect["u0"]) * w
        qh = (rect["v1"] - rect["v0"]) * h
        ring = pin["markerRingSpan"] * qh  # combined ring thickness, in pixels

        worst = None
        worst_bg = None
        skipped = 0
        dark_samples = []
        light_samples = []
        for p in outline:
            px = rect["u0"] * w + p["x"] * qw
            py = rect["v0"] * h + p["y"] * qh
            nx, ny = p["nx"], p["ny"]
            bg = [at(L, px + nx * t, py + ny * t) for t in np.linspace(1.25 * ring, 2.3 * ring, 9)]
            bg = [v for v in bg if v is not None]
            if len(bg) < 5:
                skipped += 1
                continue
            bgl = float(np.median(bg))
            band = [at(L, px + nx * t, py + ny * t) for t in np.linspace(-0.35 * ring, 0.95 * ring, 17)]
            band = [v for v in band if v is not None]
            if not band:
                skipped += 1
                continue
            # The two rings, located by construction: dark occupies the first
            # half of the outward span, light the second.
            dark_samples.append(min(at(L, px + nx * t, py + ny * t) or 1 for t in np.linspace(0.1, 0.4, 4) * ring))
            light_samples.append(max(at(L, px + nx * t, py + ny * t) or 0 for t in np.linspace(0.6, 0.9, 4) * ring))
            edge = max(contrast(v, bgl) for v in band)
            if worst is None or edge < worst:
                worst = edge
                worst_bg = bgl
        rows.append(
            (
                entry["hole"],
                dict(
                    metres=pin.get("markerMetres"),
                    worst_edge=round(worst, 2) if worst else None,
                    worst_bg=round(worst_bg, 3) if worst_bg is not None else None,
                    dark_ring=round(float(np.median(dark_samples)), 4) if dark_samples else None,
                    light_ring=round(float(np.median(light_samples)), 3) if light_samples else None,
                    perimeter=len(outline),
                    skipped=skipped,
                    rect=[rect["u0"], rect["v0"], rect["u1"], rect["v1"]],
                ),
            )
        )
    return rows


if __name__ == "__main__":
    tag = sys.argv[1] if len(sys.argv) > 1 else "r3fx-fix"
    preset = sys.argv[2] if len(sys.argv) > 2 else "tee"
    for hole, r in run(tag, preset):
        if r is None:
            print(f"hole {hole:>3}: no marker")
            continue
        print(
            f"hole {hole:>3}: {r['metres']:>4} m  worst edge {r['worst_edge']}:1 "
            f"(bg L={r['worst_bg']})  rings dark={r['dark_ring']} light={r['light_ring']}  "
            f"pts={r['perimeter']} skipped={r['skipped']}"
        )
