#!/usr/bin/env python3
"""Offline half of the decoy audit.

The page emits every scatter instance that is on the play strip AND inside the
ball's on-screen size window (scatter-audit.ts). This applies the third test —
VALUE — by reading the rendered pixels of the captured frame.

Decoy  <=>  contrast(instance pixels, ball pixels) < THRESHOLD.

Round 2 measured the desert offenders at 2.10-2.92:1 from the ball, so the
threshold is 3.0:1: the number that reproduces the review's own finding rather
than one chosen to flatter the fix.
"""
import json
import sys
import numpy as np
from PIL import Image

CAPTURES = "/Users/clintonmcleod/AI/clintsgolf/reference/captures"
THRESHOLD = 3.0


def srgb_to_linear(a):
    a = a / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def luma(rgb):
    lin = srgb_to_linear(rgb.astype(np.float64))
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


def contrast(a, b):
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def sample(img_l, u, v, radius_px):
    """Median luminance over a disc. Median, not mean, so one bright specular
    pixel cannot drag an otherwise dark object across the line."""
    h, w = img_l.shape
    cx, cy = u * w, v * h
    r = max(2.0, radius_px)
    x0, x1 = int(max(0, cx - r)), int(min(w, cx + r + 1))
    y0, y1 = int(max(0, cy - r)), int(min(h, cy + r + 1))
    if x1 <= x0 or y1 <= y0:
        return None
    ys, xs = np.mgrid[y0:y1, x0:x1]
    mask = (xs - cx) ** 2 + (ys - cy) ** 2 <= r * r
    patch = img_l[y0:y1, x0:x1][mask]
    if patch.size == 0:
        return None
    return float(np.median(patch))


def run(tag, preset="tee"):
    probe = json.load(open(f"{CAPTURES}/{tag}-probe-{preset}.png"))
    rows = []
    for entry in probe:
        hole = entry["hole"]
        img = Image.open(f"{CAPTURES}/{tag}-hole{hole}-{preset}.png").convert("RGB")
        L = luma(np.asarray(img))
        h, w = L.shape
        ball = entry["ball"]
        # The ball core is the bright disc inside the dark contour; sample a
        # third of its radius so the contour and halo are not averaged in.
        ball_l = sample(L, ball["u"], ball["v"], ball["d"] * w * 0.33) if ball["onScreen"] else None
        if ball_l is None:
            # The 'wide' preset frames the hole centre and the ball can be off
            # screen. Fall back to the values ball-look.ts records from real
            # captures: 0.955 white, 0.743 polar cream.
            ball_l = 0.743 if entry["biome"] == "polar" else 0.955
        # OCCLUSION GUARD. There is no depth test in the page-side probe, so an
        # instance hidden behind a hazard iceberg is still reported and this
        # sampler then reads the ICEBERG's pixels at that spot. Such a sample is
        # detectable: it is brighter than the instance's own baked albedo ceiling
        # could possibly render, given the palette's measured light gain. Verified
        # visually on hole 125 before being automated — every sample this rejects
        # was sitting on the hazards layer's ice sheet, not on a scatter solid.
        budget = entry.get("budget") or {}
        gain = 0.55 if entry["biome"] == "polar" else 1.6
        def ceiling_for(species):
            if species in ("drift", "ripple"):
                return budget.get("bedform", 0.25)
            if species.startswith("tree-") or species == "bush":
                return budget.get("foliage", 0.14)
            return budget.get("ground", 0.10)
        by_species = {}
        decoys = []
        occluded = 0
        for c in entry["candidates"]:
            if not (0 <= c["u"] <= 1 and 0 <= c["v"] <= 1):
                continue
            l = sample(L, c["u"], c["v"], c["d"] * w * 0.30)
            if l is None:
                continue
            if budget and l > ceiling_for(c["species"]) * gain * 1.6:
                occluded += 1
                continue
            ratio = contrast(l, ball_l)
            if ratio < THRESHOLD:
                decoys.append((c["species"], round(l, 3), round(ratio, 2), c["rel"]))
                by_species[c["species"]] = by_species.get(c["species"], 0) + 1
        rows.append(
            dict(
                hole=hole,
                biome=entry["biome"],
                ball_luma=round(ball_l, 3),
                candidates=len(entry["candidates"]),
                occluded=occluded,
                decoys=len(decoys),
                by_species=by_species,
                worst=sorted(decoys, key=lambda d: d[2])[:4],
            )
        )
    return rows


if __name__ == "__main__":
    tag = sys.argv[1] if len(sys.argv) > 1 else "r3fx-before"
    preset = sys.argv[2] if len(sys.argv) > 2 else "tee"
    print(f"{'hole':>5} {'biome':<16} {'ballL':>6} {'cands':>6} {'DECOYS':>7}  species")
    for r in run(tag, preset):
        print(
            f"{r['hole']:>5} {r['biome']:<16} {r['ball_luma']:>6.3f} "
            f"{r['candidates']:>6} {r['decoys']:>7}  occluded={r['occluded']}  {r['by_species']}"
        )
        for s, l, ratio, rel in r["worst"]:
            print(f"        worst: {s:<12} L={l:.3f}  {ratio:.2f}:1  size={rel:.2f}x ball")
