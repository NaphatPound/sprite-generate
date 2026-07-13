#!/usr/bin/env python
"""
Chroma-key green-screen sprite sheets -> transparent PNGs for game engines.

Background is pure chroma-key green (#00FF00). We key only BRIGHT, SATURATED
green so muted green-gray subjects (e.g. zombie skin) are preserved, and we
'despill' green from edge pixels to remove the green fringe without punching
holes in the character.

Usage:
    python make_transparent.py [SPRITES_DIR] [OUT_DIR]
    # defaults: SPRITES_DIR=./sprites  OUT_DIR=./sprites/transparent

Requires: numpy, Pillow
"""
import os
import sys
import glob
import numpy as np
from PIL import Image


def key_sprite(im: Image.Image) -> Image.Image:
    arr = np.array(im.convert("RGBA"), dtype=np.int16)
    r, g, b, a = arr[..., 0], arr[..., 1], arr[..., 2], arr[..., 3]
    gd = g - np.maximum(r, b)  # how much greener than R or B

    # 1) hard key: bright saturated green -> fully transparent
    key = (g > 120) & (gd > 60)
    a[key] = 0

    # 2) despill: clamp green to max(r,b) wherever green dominates a bit,
    #    removing the green fringe without adding holes.
    spill = gd > 15
    g[spill] = np.maximum(r[spill], b[spill])

    arr[..., 1] = g
    arr[..., 3] = a
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def main() -> int:
    src = sys.argv[1] if len(sys.argv) > 1 else "./sprites"
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(src, "transparent")
    os.makedirs(out, exist_ok=True)

    files = sorted(glob.glob(os.path.join(src, "*.png")))
    # don't re-process files already inside a 'transparent' subdir
    files = [f for f in files if os.path.basename(os.path.dirname(f)) != "transparent"]
    if not files:
        print(f"No PNGs found in {src}")
        return 1

    for f in files:
        im = key_sprite(Image.open(f))
        name = os.path.basename(f)
        im.save(os.path.join(out, name))
        # report keyed fraction for a quick sanity check
        arr = np.array(im)
        pct = 100.0 * (arr[..., 3] == 0).mean()
        print(f"saved {name:24s} {im.size}  keyed {pct:5.1f}% transparent")

    print("\nDone. Transparent PNGs in:", out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
