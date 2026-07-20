#!/usr/bin/env python
"""
Auto-slicer: scans every *.mp4 in this folder and slices each into a
convention-named sprite sheet, skipping any that are already up to date.

Sheet naming convention (self-describing — the website parses it):
    <character>_<animation>_<frames>_<cols>x<rows>_sheet.png
    e.g. zombie_brute_walk_8_4x2_sheet.png

`<character>` may contain underscores (e.g. zombie_brute); the animation is the
last underscore-segment before the frame/grid numbers. Grid (frames/cols/rows)
is chosen from a default table by animation name.

Usage:  python slice_all.py [--force]
    --force : re-slice even if the sheet already exists and is newer than the video.
"""
import argparse
import glob
import os
import re
import sys
import uuid

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from video_to_spritesheet import probe_duration, extract_frames, key_green  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
SHEETS_DIR = os.path.join(HERE, "sheets")
FRAMES_ROOT = os.path.join(HERE, "frames")

# default (frames, cols, rows) per animation
GRID = {
    "idle": (6, 3, 2), "walk": (8, 4, 2), "run": (8, 4, 2),
    "jump": (6, 3, 2), "shoot": (6, 3, 2), "attack": (6, 3, 2),
    "hurt": (4, 4, 1), "death": (8, 4, 2), "dash": (6, 3, 2), "crouch": (6, 3, 2),
}
DEFAULT_GRID = (6, 3, 2)


def grid_for(anim):
    return GRID.get(anim, DEFAULT_GRID)


def slice_one(video, force=False):
    stem = os.path.splitext(os.path.basename(video))[0]  # e.g. zombie_brute_walk
    anim = stem.rsplit("_", 1)[-1]                        # e.g. walk
    frames, cols, rows = grid_for(anim)
    out = os.path.join(SHEETS_DIR, f"{stem}_{frames}_{cols}x{rows}_sheet.png")

    if not force and os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(video):
        print(f"  skip (up-to-date): {os.path.basename(out)}")
        return

    dur = probe_duration(video)
    frames_dir = os.path.join(FRAMES_ROOT, stem)
    os.makedirs(frames_dir, exist_ok=True)
    for old in glob.glob(os.path.join(frames_dir, "*.png")):  # clear stale frames
        os.remove(old)

    files = extract_frames(video, frames_dir, frames, dur)
    if not files:
        print(f"  !! no frames extracted from {video}")
        return
    imgs = [key_green(Image.open(f).convert("RGBA")) for f in files]

    w = max(im.width for im in imgs)
    h = max(im.height for im in imgs)
    sheet = Image.new("RGBA", (w * cols, h * rows), (0, 0, 0, 0))
    for i, im in enumerate(imgs[:frames]):
        cx = (i % cols) * w
        cy = (i // cols) * h
        sheet.alpha_composite(im, (cx + (w - im.width) // 2, cy + (h - im.height)))

    os.makedirs(SHEETS_DIR, exist_ok=True)
    staged = out + ".{}.tmp.png".format(uuid.uuid4().hex[:8])
    try:
        sheet.save(staged)
        os.replace(staged, out)
    finally:
        if os.path.exists(staged):
            os.remove(staged)
    old_pattern = re.compile(r"^{}_\d+_\d+x\d+_sheet\.png$".format(re.escape(stem)), re.I)
    for old in os.listdir(SHEETS_DIR):
        old_path = os.path.join(SHEETS_DIR, old)
        if old != os.path.basename(out) and old_pattern.match(old) and os.path.isfile(old_path):
            os.remove(old_path)
    print(f"  sliced: {os.path.basename(out)}  {sheet.size}  ({len(imgs)} frames)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="re-slice even if up-to-date")
    args = ap.parse_args()

    os.makedirs(SHEETS_DIR, exist_ok=True)
    videos = sorted(glob.glob(os.path.join(HERE, "*.mp4")))
    print(f"Found {len(videos)} video(s). Slicing into {os.path.relpath(SHEETS_DIR, HERE)}/")
    for v in videos:
        slice_one(v, force=args.force)
    print("Done.")


if __name__ == "__main__":
    main()
