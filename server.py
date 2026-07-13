#!/usr/bin/env python3
"""Local backend for the Sprite Studio browser workflow.

A batch first creates one right-facing green-screen source image, then launches
all requested animation videos at the same time.  Each completed video is
immediately sliced into a transparent sprite sheet for the gallery and graph.
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
CHAR_DIR = os.path.join(ROOT, "character")
VS_DIR = os.path.join(CHAR_DIR, "video_sprites")
sys.path.insert(0, VS_DIR)
from slice_all import GRID, slice_one  # noqa: E402

HOST, PORT = "127.0.0.1", 8000
GROK = shutil.which("grok") or r"C:/Users/napha/.grok/bin/grok.exe"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_BATCH_ANIMATIONS = 16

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


def snapshot(batch_id):
    with lock:
        batch = batches.get(batch_id)
        if not batch:
            return None
        children = [public_job(jobs[job_id]) for job_id in batch["job_ids"] if job_id in jobs]
        counts = {"queued": 0, "working": 0, "done": 0, "error": 0}
        for child in children:
            if child["status"] in ("done", "error", "queued"):
                counts[child["status"]] += 1
            else:
                counts["working"] += 1
        status = batch["status"]
        if status == "generating" and len(children) == batch["total"] and batch["total"]:
            if counts["done"] + counts["error"] == batch["total"]:
                status = "done" if not counts["error"] else "done_with_errors"
                batch["status"], batch["finished"] = status, batch["finished"] or time.time()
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


def run_animation(job_id, params):
    try:
        source = params["source"]
        if not os.path.isfile(source):
            return fail_job(job_id, "source image is missing")
        update_job(job_id, status="generating", source=rel(source))
        job_log(job_id, "generating video")
        os.makedirs(VS_DIR, exist_ok=True)
        output = os.path.join(VS_DIR, "{}_{}.mp4".format(params["char"], params["anim"]))
        process = run_grok(video_prompt(source, output, params["action"], params["duration"]), 720)
        stderr = (process.stderr or "")[-1200:]
        found = find_file(process.stdout, output, ("mp4", "webm", "mov"))
        if not found:
            return fail_job(job_id, "video generation finished but did not create a video file", stderr)
        if os.path.abspath(found) != os.path.abspath(output):
            shutil.copy2(found, output)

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
    except subprocess.TimeoutExpired:
        fail_job(job_id, "generation timed out")
    except Exception as exc:
        fail_job(job_id, "error: {}".format(exc))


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

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/website/")
            self.end_headers()
            return
        if path == "/api/health":
            return self.send_json({"ok": True})
        if path == "/api/chars":
            return self.send_json(catalog())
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
        def number(key, default):
            try:
                return max(1, int(data.get(key) or default))
            except (TypeError, ValueError):
                return default
        frames, cols, rows = number("frames", 6), number("cols", 3), number("rows", 2)
        out_dir = os.path.join(VS_DIR, "sheets")
        os.makedirs(out_dir, exist_ok=True)
        output = os.path.join(out_dir, "{}_{}_{}_{}x{}_sheet.png".format(char, animation, frames, cols, rows))
        with open(output, "wb") as file:
            file.write(raw)
        return self.send_json({"sheet": rel(output), "frames": frames, "cols": cols, "rows": rows})


def main():
    print("Sprite Studio backend: http://{}:{}/website/".format(HOST, PORT))
    print("API: POST /api/upload, POST /api/batches, GET /api/batches/<id>")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
