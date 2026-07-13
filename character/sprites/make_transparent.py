"""
Chroma-key the green-screen sprite sheets into transparent PNGs for Godot.

Background is pure chroma-key green (#00FF00). We key only BRIGHT, SATURATED
green (g > 120 and g - max(r,b) > 60) so the zombie's muted greenish-gray skin
is preserved. We also 'despill' green from edge pixels (where green is even
slightly dominant) to remove the green fringe without punching holes.
"""
import os
import glob
import numpy as np
from PIL import Image

SRC = r"c:\godot\template-2d-side-scrolling-zombie\character\sprites"
OUT = os.path.join(SRC, "transparent")
os.makedirs(OUT, exist_ok=True)

for f in sorted(glob.glob(os.path.join(SRC, "*.png"))):
    im = Image.open(f).convert("RGBA")
    arr = np.array(im, dtype=np.int16)
    r, g, b, a = arr[..., 0], arr[..., 1], arr[..., 2], arr[..., 3]

    gd = g - np.maximum(r, b)  # how much greener than R or B

    # 1) hard key: bright saturated green -> fully transparent
    key = (g > 120) & (gd > 60)
    a[key] = 0

    # 2) despill: remove green tint from any pixel where green dominates a bit,
    #    clamp green to max(r,b). Keeps edges clean without adding holes.
    spill = gd > 15
    g[spill] = np.maximum(r[spill], b[spill])

    arr[..., 1] = g
    arr[..., 3] = a

    out_im = Image.fromarray(arr.astype(np.uint8), "RGBA")
    name = os.path.basename(f)
    out_im.save(os.path.join(OUT, name))
    # report how much was keyed
    pct = 100.0 * np.count_nonzero(key) / key.size
    print(f"saved {name:24s} {out_im.size}  keyed {pct:5.1f}% transparent")

print("\nDone. Transparent PNGs in:", OUT)
