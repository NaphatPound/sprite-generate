#!/usr/bin/env python
"""
Video -> sprite sheet.

Extracts N evenly-spaced frames from a video (ffmpeg), optionally chroma-keys a
green background per frame, and assembles them into a grid sprite sheet (PNG).

Usage:
    python video_to_spritesheet.py <video> <out_sheet> [--frames N] [--cols C]
                                   [--key-green] [--frames-dir DIR]

Requires: ffmpeg+ffprobe on PATH, numpy, Pillow.
"""
import argparse
import os
import subprocess
import shutil
import numpy as np
from PIL import Image


def probe_duration(video: str) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", video],
        text=True,
    )
    return float(out.strip())


def extract_frames(video: str, frames_dir: str, n: int, duration: float):
    """Extract n evenly-spaced frames across the video."""
    os.makedirs(frames_dir, exist_ok=True)
    # fps so that exactly n frames fall within `duration` seconds
    fps = n / max(duration, 0.1)
    # offset slightly so we don't grab a black first frame
    cmd = [
        "ffmpeg", "-y", "-v", "error", "-i", video,
        "-vf", f"fps={fps:.6f}", "-frames:v", str(n),
        os.path.join(frames_dir, "frame_%03d.png"),
    ]
    subprocess.run(cmd, check=True)
    files = sorted(
        os.path.join(frames_dir, f) for f in os.listdir(frames_dir)
        if f.startswith("frame_") and f.endswith(".png")
    )
    return files


def key_green(im: Image.Image) -> Image.Image:
    """Chroma-key bright saturated green -> transparent, despill edges."""
    arr = np.array(im.convert("RGBA"), dtype=np.int16)
    r, g, b, a = arr[..., 0], arr[..., 1], arr[..., 2], arr[..., 3]
    gd = g - np.maximum(r, b)
    key = (g > 120) & (gd > 60)
    a[key] = 0
    spill = gd > 15
    g[spill] = np.maximum(r[spill], b[spill])
    arr[..., 1], arr[..., 3] = g, a
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("out_sheet")
    ap.add_argument("--frames", type=int, default=8)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--key-green", action="store_true")
    ap.add_argument("--frames-dir", default=None)
    args = ap.parse_args()

    frames_dir = args.frames_dir or os.path.join(
        os.path.dirname(args.out_sheet) or ".", "frames",
        os.path.splitext(os.path.basename(args.video))[0],
    )

    dur = probe_duration(args.video)
    print(f"duration: {dur:.2f}s, extracting {args.frames} frames -> {frames_dir}")
    files = extract_frames(args.video, frames_dir, args.frames, dur)
    print(f"extracted {len(files)} frames")
    if not files:
        raise SystemExit("no frames extracted")

    imgs = [Image.open(f).convert("RGBA") for f in files]
    if args.key_green:
        imgs = [key_green(im) for im in imgs]
        print("chroma-keyed green background on each frame")

    # normalize all frames to the max size (paste centered, top-aligned)
    w = max(im.width for im in imgs)
    h = max(im.height for im in imgs)
    rows = (len(imgs) + args.cols - 1) // args.cols
    sheet = Image.new("RGBA", (w * args.cols, h * rows), (0, 0, 0, 0))
    for i, im in enumerate(imgs):
        cx, cy = (i % args.cols) * w, (i // args.cols) * h
        sheet.paste(im, (cx + (w - im.width) // 2, cy + (h - im.height)), im)

    os.makedirs(os.path.dirname(os.path.abspath(args.out_sheet)), exist_ok=True)
    sheet.save(args.out_sheet)
    print(f"saved sprite sheet: {args.out_sheet}  size={sheet.size}  "
          f"grid={args.cols}x{rows}  frame={w}x{h}")


if __name__ == "__main__":
    main()
