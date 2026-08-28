#!/usr/bin/env python3
"""The hazards workstream's decoy counter, applied offline to saved captures.

Byte-for-byte the same test as `reference/hazard-probe.js` `decoys()`:
connected components brighter than L 0.45 inside the play strip (frame rows
0.60-0.78), kept when their longest side is 10-95 px and their area >= 40 px.
Running THEIR metric on MY frames means the before/after numbers here are
directly comparable to the ones they reported, instead of two different tests
that happen to share the word "decoy".
"""
import sys
import numpy as np
from PIL import Image

CAPTURES = "/Users/clintonmcleod/AI/clintsgolf/reference/captures"


def luma(rgb):
    a = rgb.astype(np.float64) / 255.0
    lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


def label_components(mask):
    """4-connected components, iterative flood fill over the bright pixels only.

    The play strip on a correctly graded hole is mostly BELOW the 0.45
    threshold, so the set walked here is small even at 2560x1600.
    """
    h, w = mask.shape
    flat = mask.reshape(-1)
    seen = np.zeros(h * w, dtype=bool)
    comps = []
    idxs = np.flatnonzero(flat)
    for start in idxs:
        if seen[start]:
            continue
        stack = [int(start)]
        seen[start] = True
        area = 0
        y0 = y1 = start // w
        x0 = x1 = start % w
        while stack:
            p = stack.pop()
            py, px = divmod(p, w)
            area += 1
            if px < x0: x0 = px
            if px > x1: x1 = px
            if py < y0: y0 = py
            if py > y1: y1 = py
            if px > 0 and flat[p - 1] and not seen[p - 1]:
                seen[p - 1] = True; stack.append(p - 1)
            if px < w - 1 and flat[p + 1] and not seen[p + 1]:
                seen[p + 1] = True; stack.append(p + 1)
            if p >= w and flat[p - w] and not seen[p - w]:
                seen[p - w] = True; stack.append(p - w)
            if p < (h - 1) * w and flat[p + w] and not seen[p + w]:
                seen[p + w] = True; stack.append(p + w)
        comps.append((area, x1 - x0 + 1, y1 - y0 + 1, x0, y0))
    return comps


def count(path, lo=0.45, y0f=0.60, y1f=0.78, min_px=10, max_px=95):
    img = np.asarray(Image.open(path).convert("RGB"))
    L = luma(img)
    h, w = L.shape
    y0, y1 = int(h * y0f), int(h * y1f)
    mask = np.zeros((h, w), dtype=bool)
    mask[y0:y1, :] = L[y0:y1, :] >= lo
    comps = label_components(mask)
    hits = [c for c in comps if min_px <= max(c[1], c[2]) <= max_px and c[0] >= min_px * 4]
    hits.sort(reverse=True)
    return len(hits), hits[:8]


if __name__ == "__main__":
    tags = sys.argv[1:] or ["r3fx-before", "r3fx-v2"]
    holes = [0, 12, 45, 65, 85, 110, 125]
    print(f"{'hole':>5} " + " ".join(f"{t:>16}" for t in tags))
    for hole in holes:
        cells = []
        for t in tags:
            try:
                n, _ = count(f"{CAPTURES}/{t}-hole{hole}-tee.png")
                cells.append(f"{n:>16}")
            except FileNotFoundError:
                cells.append(f"{'-':>16}")
        print(f"{hole:>5} " + " ".join(cells))
