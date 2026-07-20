#!/usr/bin/env python3
"""Local backend for the Sprite Studio browser workflow.

A batch first creates one right-facing green-screen source image, then launches
all requested animation videos at the same time.  Each completed video is
immediately sliced into a transparent sprite sheet for the gallery and graph.
"""
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
CHAR_DIR = os.path.join(ROOT, "character")
VS_DIR = os.path.join(CHAR_DIR, "video_sprites")
sys.path.insert(0, VS_DIR)
from slice_all import GRID, slice_one  # noqa: E402
from video_to_spritesheet import enhance_frame, key_green, resize_rgba_premultiplied  # noqa: E402

HOST = os.environ.get("SPRITE_STUDIO_HOST", "127.0.0.1")
try:
    PORT = int(os.environ.get("SPRITE_STUDIO_PORT", "8001"))
except ValueError:
    PORT = 8001
if not 1 <= PORT <= 65535:
    PORT = 8001
GROK = shutil.which("grok") or r"C:/Users/napha/.grok/bin/grok.exe"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_BATCH_ANIMATIONS = 16
MAX_STUDIO_FRAMES = 96
MAX_STUDIO_OUTPUT_PIXELS = 64 * 1024 * 1024
MAX_STUDIO_OUTPUT_DIMENSION = 16384
MAX_IMPORTED_FRAMES = 4096

ACTIONS = {
    "idle": "idling in place with subtle breathing and a small body sway",
    "walk": "walking in place with a natural arm and leg cycle",
    "run": "running in place, leaning forward with arms pumping",
    "jump": "crouching, jumping, landing, and returning to the starting stance",
    "shoot": "drawing a handgun, aiming right, firing once, then lowering it",
    "attack": "lunging and swiping toward the right, then returning to stance",
    "hurt": "flinching backward after being hit, then recovering",
    "death": "collapsing to the ground, defeated",
    "dash": "performing one sudden forward dash in place",
    "crouch": "crouching down and standing back up",
}
jobs, batches = {}, {}
lock = threading.RLock()


def rel(path):
    return os.path.relpath(path, ROOT).replace("\\", "/")


def pretty(value):
    return " ".join(part.capitalize() for part in re.split(r"[_-]+", value) if part)


def identifier(value):
    value = str(value or "").strip().lower().replace(" ", "_").replace("-", "_")
    return re.sub(r"_+", "_", re.sub(r"[^a-z0-9_]", "", value)).strip("_")


def animation_name(value):
    value = re.sub(r"[\s_]+", "-", str(value or "").strip().lower())
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9-]", "", value)).strip("-")


def make_id(kind):
    return "{}_{}_{}".format(kind, int(time.time() * 1000), uuid.uuid4().hex[:8])


def project_path(value):
    if not value:
        return None
    path = os.path.abspath(value if os.path.isabs(value) else os.path.join(ROOT, str(value)))
    try:
        return path if os.path.commonpath([ROOT, path]) == ROOT else None
    except ValueError:
        return None


def pose_for(char):
    path = os.path.join(CHAR_DIR, "{}_side_right.png".format(char))
    return rel(path) if os.path.isfile(path) else ""


def parse_sheet(filename):
    match = re.match(r"^(.+)_(\d+)_(\d+)x(\d+)_sheet\.png$", filename, re.I)
    if not match:
        return None
    stem = match.group(1)
    at = stem.rfind("_")
    return (stem[:at], stem[at + 1:]) if at > 0 else None


def catalog():
    sheet_dir = os.path.join(VS_DIR, "sheets")
    grouped = {}
    if os.path.isdir(sheet_dir):
        for filename in os.listdir(sheet_dir):
            parsed = parse_sheet(filename)
            if parsed:
                grouped.setdefault(parsed[0], set()).add(parsed[1])
    characters = [{
        "id": char, "name": pretty(char), "pose": pose_for(char),
        "animations": sorted(animations),
    } for char, animations in grouped.items()]
    characters.sort(key=lambda item: (item["id"] != "aria", item["id"]))
    return {"characters": characters, "animations": list(ACTIONS)}


def video_for(char, animation):
    """Return the convention-named animation video when it exists."""
    path = os.path.join(VS_DIR, "{}_{}.mp4".format(char, animation))
    return path if os.path.isfile(path) else None


def rate_value(value):
    try:
        parts = str(value or "0").split("/", 1)
        return float(parts[0]) / float(parts[1]) if len(parts) == 2 else float(parts[0])
    except (TypeError, ValueError, ZeroDivisionError):
        return 0.0


def video_metadata(video):
    """Read exact stream timing information used by Frame Studio."""
    output = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames",
        "-show_entries",
        "stream=avg_frame_rate,r_frame_rate,nb_frames,nb_read_frames,width,height,duration:format=duration",
        "-of", "json", video,
    ], text=True)
    data = json.loads(output)
    stream = (data.get("streams") or [{}])[0]
    fps = rate_value(stream.get("avg_frame_rate")) or rate_value(stream.get("r_frame_rate"))
    duration = float(stream.get("duration") or (data.get("format") or {}).get("duration") or 0)
    counted = stream.get("nb_read_frames") or stream.get("nb_frames")
    try:
        total_frames = int(counted)
    except (TypeError, ValueError):
        total_frames = int(round(duration * fps))
    if not fps or not duration or total_frames < 1:
        raise RuntimeError("Could not read video frame timing.")
    return {
        "duration": duration, "fps": fps, "total_frames": total_frames,
        "width": int(stream.get("width") or 0), "height": int(stream.get("height") or 0),
    }


def studio_frame_indices(data, metadata):
    """Normalize manual frames, multiple ranges, or one every-N-frame interval."""
    total = metadata["total_frames"]
    supplied = data.get("frames")
    if isinstance(supplied, list):
        try:
            frames = [int(value) for value in supplied]
        except (TypeError, ValueError):
            raise ValueError("Frame selections must be whole numbers.")
    elif isinstance(data.get("ranges"), list):
        supplied_ranges = data["ranges"]
        if not supplied_ranges:
            raise ValueError("Select at least one frame range.")
        frames = []
        seen = set()
        for item in supplied_ranges:
            if not isinstance(item, dict):
                raise ValueError("Each frame range must contain a start and end frame.")
            try:
                start = int(item.get("start_frame"))
                end = int(item.get("end_frame"))
                every = max(1, int(item.get("every") or 1))
            except (TypeError, ValueError):
                raise ValueError("A frame range is invalid.")
            if start < 0 or end >= total:
                raise ValueError("A frame range is outside this video's range.")
            if start > end:
                raise ValueError("A frame range must start before it ends.")
            for value in range(start, end + 1, every):
                if value not in seen:
                    seen.add(value)
                    frames.append(value)
    else:
        try:
            every = max(1, int(data.get("every") or 1))
            start = max(0, int(data.get("start_frame") or 0))
            end_value = data.get("end_frame")
            end = total - 1 if end_value in (None, "") else min(total - 1, int(end_value))
        except (TypeError, ValueError):
            raise ValueError("The frame interval is invalid.")
        frames = list(range(start, end + 1, every))
    if not frames:
        raise ValueError("Select at least one frame.")
    if len(frames) > MAX_STUDIO_FRAMES:
        raise ValueError("Frame Studio supports at most {} selected frames per sheet.".format(MAX_STUDIO_FRAMES))
    if any(value < 0 or value >= total for value in frames):
        raise ValueError("A selected frame is outside this video's range.")
    return frames


def studio_quality(data, metadata, frame_count, cols):
    """Validate output-quality options and reject impractically large sheets."""
    matte = str(data.get("matte") or "balanced")
    sharpen = str(data.get("sharpen") or "gentle")
    try:
        scale = int(data.get("scale") or 1)
    except (TypeError, ValueError):
        scale = 1
    if matte not in ("balanced", "preserve", "pixel"):
        raise ValueError("Unknown edge-quality preset.")
    if sharpen not in ("none", "gentle", "crisp"):
        raise ValueError("Unknown sharpening preset.")
    if scale not in (1, 2, 4):
        raise ValueError("Enhancement scale must be 1, 2, or 4.")

    rows = (frame_count + cols - 1) // cols
    width = metadata["width"] * scale * cols
    height = metadata["height"] * scale * rows
    pixels = width * height
    if (width > MAX_STUDIO_OUTPUT_DIMENSION or height > MAX_STUDIO_OUTPUT_DIMENSION
            or pixels > MAX_STUDIO_OUTPUT_PIXELS):
        raise ValueError(
            "ผลลัพธ์ {}×{} px ใหญ่เกินไป กรุณาลดจำนวนเฟรม คอลัมน์ หรือระดับการขยายภาพ."
            .format(width, height)
        )
    return {"matte": matte, "scale": scale, "sharpen": sharpen,
            "estimated_width": width, "estimated_height": height}


def extract_frame_indices(video, indices, output_dir):
    """Extract unique exact video frame indices in source order with one ffmpeg pass."""
    unique = sorted(set(indices))
    expression = "+".join("eq(n\\,{})".format(index) for index in unique)
    pattern = os.path.join(output_dir, "source_%04d.png")
    subprocess.run([
        "ffmpeg", "-y", "-v", "error", "-i", video,
        "-vf", "select={}".format(expression), "-fps_mode", "vfr",
        "-start_number", "0", pattern,
    ], check=True)
    files = sorted(
        os.path.join(output_dir, name) for name in os.listdir(output_dir)
        if name.startswith("source_") and name.endswith(".png")
    )
    if len(files) != len(unique):
        raise RuntimeError("ffmpeg extracted {} of {} selected frames.".format(len(files), len(unique)))
    return dict(zip(unique, files))


def studio_previews(video, indices, remove_green=False, matte="balanced"):
    """Return compact exact-frame previews from one ffmpeg extraction pass."""
    with tempfile.TemporaryDirectory(prefix="sprite-studio-preview-") as workspace:
        sources = extract_frame_indices(video, indices, workspace)
        previews = {}
        for index, path in sources.items():
            with Image.open(path) as source:
                image = source.convert("RGBA" if remove_green else "RGB")
            if remove_green:
                image = key_green(image, matte=matte)
                ratio = min(1.0, 240 / image.width, 150 / image.height)
                size = (max(1, round(image.width * ratio)), max(1, round(image.height * ratio)))
                if size != image.size:
                    image = resize_rgba_premultiplied(image, size)
                preview = Image.new("RGBA", (240, 150), (0, 0, 0, 0))
                preview.alpha_composite(image, ((240 - image.width) // 2, (150 - image.height) // 2))
                image_format, mime = "PNG", "image/png"
            else:
                image.thumbnail((240, 150), Image.Resampling.LANCZOS)
                preview = Image.new("RGB", (240, 150), (8, 12, 9))
                preview.paste(image, ((240 - image.width) // 2, (150 - image.height) // 2))
                image_format, mime = "JPEG", "image/jpeg"
            encoded = io.BytesIO()
            if image_format == "PNG":
                preview.save(encoded, image_format, optimize=True)
            else:
                preview.save(encoded, image_format, quality=76, optimize=True)
            previews[str(index)] = "data:{};base64,".format(mime) + base64.b64encode(encoded.getvalue()).decode("ascii")
        return previews


def render_studio_sheet(char, animation, video, indices, cols, remove_green=True,
                        matte="balanced", scale=1, sharpen="gentle"):
    """Extract, order, edit, and publish a custom sprite sheet."""
    frames_root = os.path.join(VS_DIR, "frames")
    sheets_dir = os.path.join(VS_DIR, "sheets")
    os.makedirs(frames_root, exist_ok=True)
    os.makedirs(sheets_dir, exist_ok=True)
    stem = "{}_{}".format(char, animation)
    workspace = tempfile.mkdtemp(prefix=".studio-{}-".format(stem), dir=frames_root)
    try:
        sources = extract_frame_indices(video, indices, workspace)
        cached = {}
        for index, path in sources.items():
            with Image.open(path) as source:
                image = source.convert("RGBA")
            if remove_green:
                image = key_green(image, matte=matte)
            cached[index] = enhance_frame(image, scale=scale, sharpen=sharpen)

        # Reuse processed images directly. Duplicated frame selections may share
        # one immutable image, avoiding a second full-sheet worth of RGBA memory.
        images = [cached[index] for index in indices]
        width = max(image.width for image in images)
        height = max(image.height for image in images)
        cols = max(1, min(int(cols), len(images)))
        rows = (len(images) + cols - 1) // cols
        sheet = Image.new("RGBA", (width * cols, height * rows), (0, 0, 0, 0))
        rendered_dir = os.path.join(workspace, "rendered")
        os.makedirs(rendered_dir, exist_ok=True)
        for position, image in enumerate(images):
            x = (position % cols) * width + (width - image.width) // 2
            y = (position // cols) * height + (height - image.height)
            sheet.alpha_composite(image, (x, y))
            image.save(os.path.join(rendered_dir, "frame_{:03d}.png".format(position + 1)))

        filename = "{}_{}_{}x{}_sheet.png".format(stem, len(images), cols, rows)
        staged_sheet = os.path.join(workspace, filename)
        sheet.save(staged_sheet)
        output = os.path.join(sheets_dir, filename)
        final_frames = os.path.join(frames_root, stem)
        with lock:
            os.makedirs(final_frames, exist_ok=True)
            for old in os.listdir(final_frames):
                if old.lower().endswith(".png"):
                    os.remove(os.path.join(final_frames, old))
            for name in sorted(os.listdir(rendered_dir)):
                os.replace(os.path.join(rendered_dir, name), os.path.join(final_frames, name))
            os.replace(staged_sheet, output)
            old_pattern = re.compile(r"^{}_\d+_\d+x\d+_sheet\.png$".format(re.escape(stem)), re.I)
            for old in os.listdir(sheets_dir):
                old_path = os.path.join(sheets_dir, old)
                if old != filename and old_pattern.match(old) and os.path.isfile(old_path):
                    os.remove(old_path)
        return {
            "sheet": rel(output), "video": rel(video), "frames": len(images),
            "cols": cols, "rows": rows, "selected_frames": indices,
            "width": sheet.width, "height": sheet.height,
            "matte": matte if remove_green else "off", "scale": scale, "sharpen": sharpen,
        }
    finally:
        shutil.rmtree(workspace, ignore_errors=True)


def write_log(collection, item_id, message):
    with lock:
        item = collection.get(item_id)
        if item is not None:
            item["log"].append("[{}] {}".format(time.strftime("%H:%M:%S"), message))


def job_log(job_id, message):
    write_log(jobs, job_id, message)


def batch_log(batch_id, message):
    write_log(batches, batch_id, message)


def update_job(job_id, **changes):
    with lock:
        if job_id in jobs:
            jobs[job_id].update(changes)


def update_batch(batch_id, **changes):
    with lock:
        if batch_id in batches:
            batches[batch_id].update(changes)


def new_job(char, animation, batch_id, mode):
    job_id = make_id("job")
    with lock:
        jobs[job_id] = {
            "id": job_id, "char": char, "anim": animation, "batch_id": batch_id,
            "mode": mode, "status": "queued", "started": time.time(), "finished": None,
            "source": None, "video": None, "sheet": None, "error": None,
            "grok_err": "", "log": [],
        }
    return job_id


def public_job(job):
    result = {key: job.get(key) for key in (
        "id", "char", "anim", "batch_id", "mode", "status", "started", "finished",
        "source", "video", "sheet", "error", "grok_err",
    )}
    result["log"] = list(job.get("log", []))[-12:]
    return result


def _batch_counts_locked(batch):
    counts = {"queued": 0, "working": 0, "done": 0, "error": 0}
    children = []
    for job_id in batch["job_ids"]:
        job = jobs.get(job_id)
        if not job:
            continue
        children.append(public_job(job))
        status = job.get("status")
        if status in ("done", "error", "queued"):
            counts[status] += 1
        else:
            counts["working"] += 1
    return children, counts


def _finalize_batch_locked(batch):
    """Finalize a batch as soon as every expected child reaches a terminal state."""
    children, counts = _batch_counts_locked(batch)
    if (batch["status"] == "generating" and len(children) == batch["total"]
            and batch["total"] and counts["done"] + counts["error"] == batch["total"]):
        batch["status"] = "done" if not counts["error"] else "done_with_errors"
        batch["finished"] = batch["finished"] or time.time()
    return children, counts


def finalize_batch(batch_id):
    with lock:
        batch = batches.get(batch_id)
        if batch:
            _finalize_batch_locked(batch)


def snapshot(batch_id):
    with lock:
        batch = batches.get(batch_id)
        if not batch:
            return None
        children, counts = _finalize_batch_locked(batch)
        status = batch["status"]
        return {
            "id": batch["id"], "status": status, "char": batch["char"],
            "source_mode": batch["source_mode"], "source": batch["source"],
            "source_error": batch["source_error"], "created": batch["created"],
            "finished": batch["finished"], "total": batch["total"],
            "animations": list(batch["animations"]), "jobs": children,
            "summary": counts, "log": list(batch["log"])[-12:],
        }


def target_is_active(char, animation):
    with lock:
        for batch in batches.values():
            _finalize_batch_locked(batch)
            if batch["char"] == char and batch["status"] not in ("done", "done_with_errors", "error"):
                if any(item["name"] == animation for item in batch["animations"]):
                    return True
    return False


def find_file(stdout, expected, extensions):
    if expected and os.path.isfile(expected):
        return expected
    suffixes = "|".join(re.escape(ext.lstrip(".")) for ext in extensions)
    pattern = r"([A-Za-z]:[\\/][^\s\"'']+\.(?:{})|/?[A-Za-z0-9_./\\-]+\.(?:{}))".format(suffixes, suffixes)
    for match in re.finditer(pattern, stdout or "", re.I):
        if os.path.isfile(match.group(1)):
            return os.path.abspath(match.group(1))
    return None


def run_grok(prompt, timeout):
    if not (os.path.isfile(GROK) or shutil.which(GROK) or shutil.which("grok")):
        raise RuntimeError("Could not find the grok CLI. Install it or add it to PATH, then restart server.py.")
    return subprocess.run(
        [GROK, "--permission-mode", "bypassPermissions", "--reasoning-effort", "medium", "-p", prompt],
        capture_output=True, text=True, timeout=timeout,
    )


def publish_video(source, output):
    """Validate and atomically publish a generated video as a real MP4."""
    staged = output + ".{}.tmp.mp4".format(uuid.uuid4().hex[:8])
    try:
        if os.path.splitext(source)[1].lower() == ".mp4":
            shutil.copy2(source, staged)
        else:
            subprocess.run([
                "ffmpeg", "-y", "-v", "error", "-i", source,
                "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                staged,
            ], check=True)
        video_metadata(staged)
        os.replace(staged, output)
    finally:
        if os.path.exists(staged):
            os.remove(staged)


def publish_source(char, source):
    """Keep the successful prepared source at the project convention path."""
    if not source or not os.path.isfile(source):
        return source
    canonical = os.path.join(CHAR_DIR, "{}_side_right.png".format(char))
    if os.path.abspath(source) != os.path.abspath(canonical):
        shutil.copy2(source, canonical)
    return canonical


def prepare_from_image(char, original, note):
    out_dir = os.path.join(CHAR_DIR, "prepared")
    os.makedirs(out_dir, exist_ok=True)
    output = os.path.join(out_dir, "{}_side_right_{}.png".format(char, int(time.time() * 1000)))
    prompt = (
        "Use your image generation/editing tool to transform this character reference image.\n"
        "REFERENCE IMAGE: {}\n"
        "Preserve the same character identity, clothes, colors, proportions and art style. Make a SINGLE full-body "
        "RIGHT-FACING SIDE VIEW pose, head to toe, centered, in a neutral ready-to-animate stance. Replace all of "
        "the background with flat solid chroma-key green (#00FF00). There must be no scenery, floor, shadows, "
        "props, text, borders, or gradients. Use clean game-ready outlines.\n"
        "Save the result as a PNG to this EXACT absolute path: {}\n"
        "Reply with ONLY the absolute output path."
    ).format(original.replace("\\", "/"), output.replace("\\", "/"))
    note("preparing a right-facing green-screen character source")
    process = run_grok(prompt, 600)
    found = find_file(process.stdout, output, ("png",))
    if not found:
        note("source preparation produced no image: {}".format((process.stderr or process.stdout or "")[-250:]))
    return publish_source(char, found)


def prepare_from_text(char, description, note):
    out_dir = os.path.join(CHAR_DIR, "prepared")
    os.makedirs(out_dir, exist_ok=True)
    output = os.path.join(out_dir, "{}_side_right_{}.png".format(char, int(time.time() * 1000)))
    prompt = (
        "Use image_gen to create this character: {}. Make it full body, right-facing side view, head to toe and "
        "centered, with clean game-ready outlines on a flat solid green-screen background (#00FF00). No scenery, "
        "floor, shadows, text, borders, or gradients. Save PNG to this EXACT absolute path: {}. "
        "Reply with ONLY the absolute output path."
    ).format(description, output.replace("\\", "/"))
    note("creating a right-facing green-screen source from text")
    process = run_grok(prompt, 600)
    found = find_file(process.stdout, output, ("png",))
    if not found:
        note("text source produced no image: {}".format((process.stderr or process.stdout or "")[-250:]))
    return publish_source(char, found)


def video_prompt(source, output, action, duration):
    return (
        "Use image_to_video to generate a {}-second video from this source image: {}\n"
        "Show the same right-facing side-view character {}. Keep the complete body visible and centered on a "
        "perfectly flat solid bright green background (#00FF00). No scenery, floor, shadows, text, particles, "
        "extra characters, camera motion, zoom, or changes in character scale. Use a static locked camera so "
        "the video can be converted directly into a sprite sheet.\n"
        "Save the video to this EXACT absolute path: {}\n"
        "Reply with ONLY the absolute output path."
    ).format(duration, source.replace("\\", "/"), action, output.replace("\\", "/"))


def fail_job(job_id, message, grok_err=""):
    update_job(job_id, status="error", error=message, grok_err=(grok_err or "")[-1200:], finished=time.time())
    job_log(job_id, message)
    with lock:
        job = jobs.get(job_id, {})
    if job.get("batch_id"):
        batch_log(job["batch_id"], "{} failed: {}".format(pretty(job.get("anim", "animation")), message))
        finalize_batch(job["batch_id"])


def run_animation(job_id, params):
    requested = None
    try:
        source = params["source"]
        if not os.path.isfile(source):
            return fail_job(job_id, "source image is missing")
        update_job(job_id, status="generating", source=rel(source))
        job_log(job_id, "generating video")
        os.makedirs(VS_DIR, exist_ok=True)
        output = os.path.join(VS_DIR, "{}_{}.mp4".format(params["char"], params["anim"]))
        requested = os.path.join(VS_DIR, ".generate-{}-{}.mp4".format(
            make_id(params["anim"]), uuid.uuid4().hex[:6]))
        process = run_grok(video_prompt(source, requested, params["action"], params["duration"]), 720)
        stderr = (process.stderr or "")[-1200:]
        found = find_file(process.stdout, requested, ("mp4", "webm", "mov"))
        if not found:
            return fail_job(job_id, "video generation finished but did not create a video file", stderr)
        publish_video(found, output)

        update_job(job_id, status="slicing", grok_err=stderr)
        job_log(job_id, "video ready; converting to a transparent sprite sheet")
        slice_one(output, force=True)
        frames, cols, rows = GRID.get(params["anim"], (6, 3, 2))
        sheet = os.path.join(VS_DIR, "sheets", "{}_{}_{}_{}x{}_sheet.png".format(
            params["char"], params["anim"], frames, cols, rows))
        if not os.path.isfile(sheet):
            return fail_job(job_id, "sprite-sheet conversion did not create a PNG")
        update_job(job_id, status="done", video=rel(output), sheet=rel(sheet), error=None, finished=time.time())
        job_log(job_id, "done -> {}".format(rel(sheet)))
        with lock:
            batch_id = jobs[job_id]["batch_id"]
        batch_log(batch_id, "{} is ready as a sprite sheet".format(pretty(params["anim"])))
        finalize_batch(batch_id)
    except subprocess.TimeoutExpired:
        fail_job(job_id, "generation timed out")
    except Exception as exc:
        fail_job(job_id, "error: {}".format(exc))
    finally:
        if requested and os.path.isfile(requested):
            os.remove(requested)


def run_batch(batch_id, params):
    try:
        update_batch(batch_id, status="preparing")
        batch_log(batch_id, "starting the shared character-source stage")
        mode = params["source_mode"]
        if mode == "text":
            source = prepare_from_text(params["char"], params["prompt"], lambda msg: batch_log(batch_id, msg))
        elif mode == "prepare":
            source = prepare_from_image(params["char"], params["source"], lambda msg: batch_log(batch_id, msg))
        else:
            source = params["source"]

        if not source or not os.path.isfile(source):
            update_batch(batch_id, status="error", source_error="The character source could not be prepared.", finished=time.time())
            batch_log(batch_id, "source stage failed; no animation jobs were started")
            return

        update_batch(batch_id, source=rel(source), status="generating")
        batch_log(batch_id, "source ready; launching {} animation jobs in parallel".format(len(params["animations"])))
        launches = []
        for item in params["animations"]:
            job_id = new_job(params["char"], item["name"], batch_id, mode)
            with lock:
                batches[batch_id]["job_ids"].append(job_id)
            launches.append((job_id, {
                "char": params["char"], "anim": item["name"], "action": item["action"],
                "duration": item["duration"], "source": source,
            }))
        for job_id, job_params in launches:
            threading.Thread(target=run_animation, args=(job_id, job_params), daemon=True).start()
    except subprocess.TimeoutExpired:
        update_batch(batch_id, status="error", source_error="Character-source preparation timed out.", finished=time.time())
        batch_log(batch_id, "source stage timed out")
    except Exception as exc:
        update_batch(batch_id, status="error", source_error=str(exc), finished=time.time())
        batch_log(batch_id, "source stage error: {}".format(exc))


def decode_data(value):
    value = str(value or "")
    if value.startswith("data:") and "," in value:
        value = value.split(",", 1)[1]
    try:
        raw = base64.b64decode(value, validate=True)
    except Exception:
        return None
    return raw if raw and len(raw) <= MAX_UPLOAD_BYTES else None


def image_ext(raw):
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return ".webp"
    return ""


def png_metadata(raw):
    """Decode enough of an uploaded PNG to reject corrupt or unsafe sheets."""
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.format != "PNG":
                return None, "The sprite sheet must be a PNG image."
            width, height = image.size
            if width < 1 or height < 1:
                return None, "The sprite sheet has invalid dimensions."
            if (width > MAX_STUDIO_OUTPUT_DIMENSION or height > MAX_STUDIO_OUTPUT_DIMENSION
                    or width * height > MAX_STUDIO_OUTPUT_PIXELS):
                return None, "The sprite sheet is too large to process safely."
            image.verify()
            return (width, height), None
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        return None, "The PNG file is corrupt or incomplete."


def parse_animations(rows):
    if not isinstance(rows, list) or not rows:
        return None, "Add at least one animation."
    if len(rows) > MAX_BATCH_ANIMATIONS:
        return None, "A batch supports at most {} animations.".format(MAX_BATCH_ANIMATIONS)
    result, names = [], set()
    for row in rows:
        row = row if isinstance(row, dict) else {}
        name = animation_name(row.get("name") or row.get("anim"))
        if not name:
            return None, "Every animation needs a name."
        if name in names:
            return None, "Animation names must be unique in one batch."
        names.add(name)
        action = str(row.get("action") or "").strip() or ACTIONS.get(name) or "performing a {} action".format(name.replace("-", " "))
        duration = 10 if str(row.get("duration") or "") in ("10", "10s") else 6
        result.append({"name": name, "action": action, "duration": duration})
    return result, None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, must-revalidate")
        super().end_headers()

    def send_json(self, data, code=200):
        body = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def read_json(self):
        try:
            return json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        except Exception:
            return {}

    def video_response(self, request_path, send_body=True):
        """Serve local videos with byte ranges so browser frame seeking works."""
        relative = urllib.parse.unquote(request_path).lstrip("/")
        path = project_path(relative)
        if not path or not os.path.isfile(path):
            self.send_error(404, "Video not found")
            return
        size = os.path.getsize(path)
        start, end, code = 0, size - 1, 200
        requested = self.headers.get("Range")
        if requested:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested.strip())
            if not match or (not match.group(1) and not match.group(2)):
                self.send_response(416)
                self.send_header("Content-Range", "bytes */{}".format(size))
                self.end_headers()
                return
            if match.group(1):
                start = int(match.group(1))
                end = int(match.group(2)) if match.group(2) else size - 1
            else:
                length = min(size, int(match.group(2)))
                start, end = size - length, size - 1
            if start >= size or start > end:
                self.send_response(416)
                self.send_header("Content-Range", "bytes */{}".format(size))
                self.end_headers()
                return
            end, code = min(end, size - 1), 206

        length = end - start + 1
        self.send_response(code)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        self.send_header("Last-Modified", self.date_time_string(os.path.getmtime(path)))
        if code == 206:
            self.send_header("Content-Range", "bytes {}-{}/{}".format(start, end, size))
        self.end_headers()
        if not send_body:
            return
        try:
            with open(path, "rb") as source:
                source.seek(start)
                remaining = length
                while remaining:
                    block = source.read(min(64 * 1024, remaining))
                    if not block:
                        break
                    self.wfile.write(block)
                    remaining -= len(block)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_HEAD(self):
        path = urllib.parse.urlparse(self.path).path
        if path.lower().endswith((".mp4", ".webm", ".mov")):
            return self.video_response(path, send_body=False)
        return super().do_HEAD()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/website/")
            self.end_headers()
            return
        if path == "/api/health":
            return self.send_json({"ok": True})
        if path.lower().endswith((".mp4", ".webm", ".mov")):
            return self.video_response(path)
        if path == "/api/chars":
            return self.send_json(catalog())
        if path == "/api/frame-studio":
            query = urllib.parse.parse_qs(parsed.query)
            char = identifier((query.get("char") or [""])[0])
            animation = animation_name((query.get("anim") or [""])[0])
            video = video_for(char, animation)
            if not char or not animation or not video:
                return self.send_json({"error": "No source video was found for this animation."}, 404)
            try:
                metadata = video_metadata(video)
            except (OSError, subprocess.SubprocessError, ValueError, RuntimeError) as exc:
                return self.send_json({"error": "Could not inspect the source video: {}".format(exc)}, 500)
            metadata.update({
                "char": char, "anim": animation, "video": rel(video),
                "max_selected_frames": MAX_STUDIO_FRAMES,
                "max_output_pixels": MAX_STUDIO_OUTPUT_PIXELS,
                "max_output_dimension": MAX_STUDIO_OUTPUT_DIMENSION,
            })
            return self.send_json(metadata)
        if path == "/api/batches":
            with lock:
                ids = sorted(batches, key=lambda item: batches[item]["created"], reverse=True)[:24]
            return self.send_json({"batches": [snapshot(item) for item in ids]})
        if path.startswith("/api/batches/"):
            data = snapshot(urllib.parse.unquote(path[len("/api/batches/"):]))
            return self.send_json(data or {"error": "no such batch"}, 200 if data else 404)
        if path.startswith("/api/jobs/"):
            with lock:
                job = jobs.get(urllib.parse.unquote(path[len("/api/jobs/"):]))
                data = public_job(job) if job else None
            return self.send_json(data or {"error": "no such job"}, 200 if data else 404)
        return super().do_GET()

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/upload":
            return self.upload()
        if path == "/api/batches":
            return self.create_batch()
        if path == "/api/import":
            return self.import_sheet()
        if path == "/api/frame-studio/render":
            return self.render_frame_studio()
        if path == "/api/frame-studio/previews":
            return self.frame_studio_previews()
        self.send_error(404, "Not Found")

    def upload(self):
        data = self.read_json()
        raw = decode_data(data.get("data"))
        extension = image_ext(raw or b"")
        if not raw or not extension:
            return self.send_json({"error": "Upload a PNG, JPG, GIF, or WebP image smaller than 20 MB."}, 400)
        stem = re.sub(r"[^A-Za-z0-9_-]", "_", os.path.splitext(os.path.basename(str(data.get("name") or "upload")))[0]) or "upload"
        out_dir = os.path.join(CHAR_DIR, "uploaded")
        os.makedirs(out_dir, exist_ok=True)
        output = os.path.join(out_dir, "{}_{}_{}{}".format(stem[:80], int(time.time() * 1000), uuid.uuid4().hex[:6], extension))
        with open(output, "wb") as file:
            file.write(raw)
        return self.send_json({"path": rel(output), "bytes": len(raw), "type": extension[1:]})

    def create_batch(self):
        data = self.read_json()
        char = identifier(data.get("char"))
        animations, error = parse_animations(data.get("animations"))
        mode = str(data.get("source_mode") or "prepare")
        if not char:
            return self.send_json({"error": "Character name is required."}, 400)
        if error:
            return self.send_json({"error": error}, 400)
        if mode not in ("prepare", "ready", "text"):
            return self.send_json({"error": "Unknown source mode."}, 400)
        if any(target_is_active(char, item["name"]) for item in animations):
            return self.send_json({"error": "An animation with this character/name is already running. Wait for it to finish or choose a new name."}, 409)

        params = {"char": char, "animations": animations, "source_mode": mode}
        if mode == "text":
            prompt = str(data.get("prompt") or "").strip()
            if not prompt:
                return self.send_json({"error": "A character description is required for text mode."}, 400)
            params["prompt"] = prompt
        else:
            source = str(data.get("src") or "").strip() or pose_for(char)
            source = project_path(source)
            if not source or not os.path.isfile(source):
                return self.send_json({"error": "Reference image was not found inside this project."}, 400)
            params["source"] = source

        batch_id = make_id("batch")
        with lock:
            batches[batch_id] = {
                "id": batch_id, "char": char, "source_mode": mode, "status": "queued",
                "source": None, "source_error": None, "created": time.time(), "finished": None,
                "animations": animations, "total": len(animations), "job_ids": [], "log": [],
            }
        threading.Thread(target=run_batch, args=(batch_id, params), daemon=True).start()
        return self.send_json({"batch_id": batch_id})

    def import_sheet(self):
        data = self.read_json()
        char, animation = identifier(data.get("char")), animation_name(data.get("anim"))
        if not char or not animation:
            return self.send_json({"error": "Character and animation name are required."}, 400)
        raw = decode_data(data.get("data")) if data.get("data") else None
        if not raw or image_ext(raw) != ".png":
            return self.send_json({"error": "Provide a valid PNG sprite sheet."}, 400)
        dimensions, image_error = png_metadata(raw)
        if image_error:
            return self.send_json({"error": image_error}, 400)

        def number(key, default):
            value = data.get(key)
            if value in (None, ""):
                return default
            try:
                return int(value)
            except (TypeError, ValueError):
                return None
        frames, cols, rows = number("frames", 6), number("cols", 3), number("rows", 2)
        if any(value is None or value < 1 for value in (frames, cols, rows)):
            return self.send_json({"error": "Frames, columns, and rows must be positive whole numbers."}, 400)
        if frames > MAX_IMPORTED_FRAMES or cols > MAX_IMPORTED_FRAMES or rows > MAX_IMPORTED_FRAMES:
            return self.send_json({"error": "The imported grid is too large."}, 400)
        if frames > cols * rows:
            return self.send_json({"error": "The grid does not have enough cells for the frame count."}, 400)
        if dimensions[0] % cols or dimensions[1] % rows:
            return self.send_json({
                "error": "PNG dimensions must divide evenly by the selected columns and rows."
            }, 400)

        out_dir = os.path.join(VS_DIR, "sheets")
        os.makedirs(out_dir, exist_ok=True)
        output = os.path.join(out_dir, "{}_{}_{}_{}x{}_sheet.png".format(char, animation, frames, cols, rows))
        staged = os.path.join(out_dir, ".import-{}-{}.png".format(make_id("sheet"), uuid.uuid4().hex[:6]))
        try:
            with open(staged, "wb") as file:
                file.write(raw)
            stem = "{}_{}".format(char, animation)
            old_pattern = re.compile(r"^{}_\d+_\d+x\d+_sheet\.png$".format(re.escape(stem)), re.I)
            with lock:
                os.replace(staged, output)
                for old in os.listdir(out_dir):
                    old_path = os.path.join(out_dir, old)
                    if old != os.path.basename(output) and old_pattern.match(old) and os.path.isfile(old_path):
                        os.remove(old_path)
        finally:
            if os.path.exists(staged):
                os.remove(staged)
        return self.send_json({
            "sheet": rel(output), "frames": frames, "cols": cols, "rows": rows,
            "width": dimensions[0], "height": dimensions[1],
        })

    def render_frame_studio(self):
        data = self.read_json()
        char, animation = identifier(data.get("char")), animation_name(data.get("anim"))
        video = video_for(char, animation)
        if not char or not animation or not video:
            return self.send_json({"error": "No source video was found for this animation."}, 404)
        try:
            metadata = video_metadata(video)
            indices = studio_frame_indices(data, metadata)
            default_cols = max(1, min(8, int(len(indices) ** 0.5 + 0.999)))
            try:
                cols = int(data.get("cols") or default_cols)
            except (TypeError, ValueError):
                cols = default_cols
            if cols < 1 or cols > len(indices):
                return self.send_json({"error": "Columns must be between 1 and the selected frame count."}, 400)
            quality = studio_quality(data, metadata, len(indices), cols)
            result = render_studio_sheet(
                char, animation, video, indices, cols,
                remove_green=data.get("key_green") is not False,
                matte=quality["matte"], scale=quality["scale"], sharpen=quality["sharpen"],
            )
            with lock:
                for job in jobs.values():
                    if job.get("char") == char and job.get("anim") == animation and job.get("status") == "done":
                        job["sheet"] = result["sheet"]
                        job["log"].append("[{}] sheet rebuilt in Frame Studio".format(time.strftime("%H:%M:%S")))
            return self.send_json(result)
        except ValueError as exc:
            return self.send_json({"error": str(exc)}, 400)
        except (OSError, subprocess.SubprocessError, RuntimeError) as exc:
            return self.send_json({"error": "Could not build the sprite sheet: {}".format(exc)}, 500)

    def frame_studio_previews(self):
        data = self.read_json()
        char, animation = identifier(data.get("char")), animation_name(data.get("anim"))
        video = video_for(char, animation)
        if not char or not animation or not video:
            return self.send_json({"error": "No source video was found for this animation."}, 404)
        try:
            metadata = video_metadata(video)
            indices = studio_frame_indices(data, metadata)
            matte = str(data.get("matte") or "balanced")
            if matte not in ("balanced", "preserve", "pixel"):
                raise ValueError("Unknown edge-quality preset.")
            remove_green = data.get("key_green") is not False
            return self.send_json({
                "previews": studio_previews(video, indices, remove_green=remove_green, matte=matte),
                "transparent": remove_green,
            })
        except ValueError as exc:
            return self.send_json({"error": str(exc)}, 400)
        except (OSError, subprocess.SubprocessError, RuntimeError) as exc:
            return self.send_json({"error": "Could not preview the selected frames: {}".format(exc)}, 500)


def main():
    print("Sprite Studio backend: http://{}:{}/website/".format(HOST, PORT))
    print("API: POST /api/upload, POST /api/batches, GET /api/frame-studio")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
