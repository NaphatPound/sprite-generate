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
from PIL import Image, ImageFilter


CHROMA_PRESETS = {
    # Start fading before the old binary threshold, but only make strongly
    # green pixels fully transparent. This keeps antialiased hair/cloth edges.
    "balanced": {"green": (78.0, 170.0), "dominance": (28.0, 118.0)},
    # Safer when the subject itself contains green. Some green fringe may remain.
    "preserve": {"green": (112.0, 205.0), "dominance": (58.0, 150.0)},
}


def probe_duration(video: str) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", video],
        text=True,
    )
    return float(out.strip())


def extract_frames(video: str, frames_dir: str, n: int, duration: float):
    """Extract n evenly-spaced frames across the video."""
    if n < 1:
        raise ValueError("Frame count must be at least 1.")
    os.makedirs(frames_dir, exist_ok=True)
    # A previous run may have produced more frames. Leaving those PNGs in the
    # output folder silently mixes stale frames into the next sprite sheet.
    for name in os.listdir(frames_dir):
        if name.startswith("frame_") and name.endswith(".png"):
            os.remove(os.path.join(frames_dir, name))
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


def _smoothstep(values, low, high):
    amount = np.clip((values - low) / max(0.001, high - low), 0.0, 1.0)
    return amount * amount * (3.0 - 2.0 * amount)


def key_green(im: Image.Image, matte="balanced") -> Image.Image:
    """Turn chroma green into a soft alpha matte and neutralize edge spill.

    ``balanced`` is intended for AI-generated green-screen animation.  The
    ``preserve`` preset is less aggressive for subjects containing green, while
    ``pixel`` keeps a hard edge for deliberately pixelated artwork.
    """
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32).copy()
    r, g, b, alpha = (arr[..., channel] for channel in range(4))
    dominance = g - np.maximum(r, b)

    if matte == "pixel":
        strength = ((g > 120.0) & (dominance > 60.0)).astype(np.float32)
    else:
        preset = CHROMA_PRESETS.get(matte, CHROMA_PRESETS["balanced"])
        green_strength = _smoothstep(g, *preset["green"])
        dominance_strength = _smoothstep(dominance, *preset["dominance"])
        # A geometric mean gives mixed foreground/background edge pixels a
        # gradual alpha value instead of deleting the whole pixel.
        strength = np.sqrt(green_strength * dominance_strength)

    original_alpha = alpha / 255.0
    new_alpha = original_alpha * (1.0 - strength)

    # Reduce chroma spill only in pixels that belong to the calculated matte.
    # Keeping this tied to matte strength protects intentional green details.
    neutral_green = np.maximum(r, b)
    despill = np.clip(strength * 1.18, 0.0, 1.0)
    arr[..., 1] = g * (1.0 - despill) + neutral_green * despill
    arr[..., 3] = np.clip(new_alpha * 255.0, 0.0, 255.0)

    # Transparent green RGB must not bleed back in during later resampling.
    transparent = new_alpha <= (1.0 / 255.0)
    arr[transparent, :3] = 0.0
    return Image.fromarray(np.clip(arr, 0.0, 255.0).astype(np.uint8), "RGBA")


def resize_rgba_premultiplied(im: Image.Image, size) -> Image.Image:
    """Resize RGBA without dark/green halos around translucent edges."""
    source = np.asarray(im.convert("RGBA"), dtype=np.float32)
    alpha = source[..., 3] / 255.0
    premultiplied = source[..., :3] * alpha[..., None]

    def resized(channel):
        image = Image.fromarray(channel.astype(np.float32), "F")
        return np.asarray(image.resize(size, Image.Resampling.LANCZOS), dtype=np.float32)

    target_alpha = np.clip(resized(alpha), 0.0, 1.0)
    target_rgb = np.stack([resized(premultiplied[..., channel]) for channel in range(3)], axis=-1)
    target_rgb = np.divide(
        target_rgb,
        target_alpha[..., None],
        out=np.zeros_like(target_rgb),
        where=target_alpha[..., None] > 0.001,
    )
    output = np.dstack((np.clip(target_rgb, 0.0, 255.0), target_alpha * 255.0))
    return Image.fromarray(output.astype(np.uint8), "RGBA")


def enhance_frame(im: Image.Image, scale=1, sharpen="gentle") -> Image.Image:
    """Deterministically upscale and sharpen a frame while preserving alpha."""
    try:
        scale = int(scale)
    except (TypeError, ValueError):
        scale = 1
    if scale not in (1, 2, 4):
        raise ValueError("Enhancement scale must be 1, 2, or 4.")

    image = im.convert("RGBA")
    if scale > 1:
        image = resize_rgba_premultiplied(image, (image.width * scale, image.height * scale))
    if sharpen not in ("none", "gentle", "crisp"):
        raise ValueError("Unknown sharpening preset.")
    if sharpen == "none":
        return image

    rgba = np.asarray(image, dtype=np.float32)
    base_rgb = Image.fromarray(rgba[..., :3].astype(np.uint8), "RGB")
    settings = {
        "gentle": {"radius": 1.05, "percent": 105, "threshold": 3},
        "crisp": {"radius": 1.35, "percent": 175, "threshold": 2},
    }[sharpen]
    sharp_rgb = np.asarray(base_rgb.filter(ImageFilter.UnsharpMask(**settings)), dtype=np.float32)
    # Fade sharpening out at translucent edges to prevent bright/dark halos.
    edge_weight = np.clip((rgba[..., 3] / 255.0 - 0.18) / 0.72, 0.0, 1.0)[..., None]
    output_rgb = rgba[..., :3] + (sharp_rgb - rgba[..., :3]) * edge_weight
    output = np.dstack((np.clip(output_rgb, 0.0, 255.0), rgba[..., 3]))
    return Image.fromarray(output.astype(np.uint8), "RGBA")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("out_sheet")
    ap.add_argument("--frames", type=int, default=8)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--key-green", action="store_true")
    ap.add_argument("--frames-dir", default=None)
    args = ap.parse_args()
    if args.frames < 1:
        ap.error("--frames must be at least 1")
    if args.cols < 1:
        ap.error("--cols must be at least 1")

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
        sheet.alpha_composite(im, (cx + (w - im.width) // 2, cy + (h - im.height)))

    os.makedirs(os.path.dirname(os.path.abspath(args.out_sheet)), exist_ok=True)
    sheet.save(args.out_sheet)
    print(f"saved sprite sheet: {args.out_sheet}  size={sheet.size}  "
          f"grid={args.cols}x{rows}  frame={w}x{h}")


if __name__ == "__main__":
    main()
