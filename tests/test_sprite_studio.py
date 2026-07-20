import base64
import http.client
import io
import json
import os
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "character" / "video_sprites"))

import server  # noqa: E402
import slice_all  # noqa: E402
from video_to_spritesheet import enhance_frame, extract_frames, key_green  # noqa: E402


class QualityPipelineTests(unittest.TestCase):
    def test_soft_matte_and_upscale_preserve_alpha(self):
        pixels = np.zeros((8, 8, 4), dtype=np.uint8)
        pixels[..., 3] = 255
        pixels[:, :2, :3] = (0, 255, 0)
        pixels[:, 2, :3] = (80, 150, 65)
        pixels[:, 3:, :3] = (190, 80, 75)
        source = Image.fromarray(pixels, "RGBA")

        balanced = np.asarray(key_green(source, "balanced"))
        hard = np.asarray(key_green(source, "pixel"))
        self.assertTrue(((balanced[..., 3] > 0) & (balanced[..., 3] < 255)).any())
        self.assertTrue(set(np.unique(hard[..., 3])).issubset({0, 255}))
        self.assertEqual(enhance_frame(Image.fromarray(balanced), 2, "gentle").size, (16, 16))

    def test_quality_guard_rejects_oversized_sheet(self):
        metadata = {"width": 464, "height": 640}
        quality = server.studio_quality({"scale": 2}, metadata, 8, 4)
        self.assertEqual((quality["estimated_width"], quality["estimated_height"]), (3712, 2560))
        with self.assertRaises(ValueError):
            server.studio_quality({"scale": 4}, metadata, 96, 4)


class FrameStudioSelectionTests(unittest.TestCase):
    def test_multiple_ranges_keep_order_and_deduplicate_overlaps(self):
        frames = server.studio_frame_indices({
            "ranges": [
                {"start_frame": 9, "end_frame": 19, "every": 1},
                {"start_frame": 79, "end_frame": 89, "every": 2},
                {"start_frame": 15, "end_frame": 17, "every": 1},
            ]
        }, {"total_frames": 100})
        self.assertEqual(frames, list(range(9, 20)) + list(range(79, 90, 2)))

    def test_keyed_previews_are_transparent_pngs(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory, "frame.png")
            image = Image.new("RGBA", (16, 8), (0, 255, 0, 255))
            for x in range(8, 16):
                for y in range(8):
                    image.putpixel((x, y), (220, 45, 40, 255))
            image.save(source)
            with mock.patch.object(server, "extract_frame_indices", return_value={0: str(source)}):
                previews = server.studio_previews("video.mp4", [0], remove_green=True)
            prefix, payload = previews["0"].split(",", 1)
            self.assertEqual(prefix, "data:image/png;base64")
            with Image.open(io.BytesIO(base64.b64decode(payload))) as preview:
                self.assertEqual(preview.mode, "RGBA")
                alpha_min, alpha_max = preview.getchannel("A").getextrema()
                self.assertEqual(alpha_min, 0)
                self.assertEqual(alpha_max, 255)


class SlicingRegressionTests(unittest.TestCase):
    def test_extract_frames_removes_stale_pngs(self):
        with tempfile.TemporaryDirectory() as directory:
            stale = Path(directory, "frame_099.png")
            stale.write_bytes(b"stale")

            def fake_ffmpeg(*_args, **_kwargs):
                Image.new("RGB", (2, 2), "green").save(Path(directory, "frame_001.png"))

            with mock.patch("video_to_spritesheet.subprocess.run", side_effect=fake_ffmpeg):
                files = extract_frames("video.mp4", directory, 1, 1.0)
            self.assertEqual([Path(path).name for path in files], ["frame_001.png"])
            self.assertFalse(stale.exists())

    def test_reslice_removes_old_grid_variant(self):
        with tempfile.TemporaryDirectory() as directory:
            sheets = Path(directory, "sheets")
            frames = Path(directory, "frames")
            sheets.mkdir(); frames.mkdir()
            video = Path(directory, "hero_idle.mp4")
            video.write_bytes(b"video")
            Image.new("RGBA", (3, 3), "red").save(sheets / "hero_idle_9_3x3_sheet.png")

            def fake_extract(_video, frames_dir, count, _duration):
                outputs = []
                for index in range(count):
                    path = Path(frames_dir, f"frame_{index + 1:03d}.png")
                    Image.new("RGBA", (4, 6), (255, 0, 0, 255)).save(path)
                    outputs.append(str(path))
                return outputs

            with mock.patch.object(slice_all, "SHEETS_DIR", str(sheets)), \
                    mock.patch.object(slice_all, "FRAMES_ROOT", str(frames)), \
                    mock.patch.object(slice_all, "probe_duration", return_value=1.0), \
                    mock.patch.object(slice_all, "extract_frames", side_effect=fake_extract):
                slice_all.slice_one(str(video), force=True)

            names = sorted(path.name for path in sheets.glob("hero_idle_*_sheet.png"))
            self.assertEqual(names, ["hero_idle_6_3x2_sheet.png"])


class BatchStateTests(unittest.TestCase):
    def setUp(self):
        with server.lock:
            self.old_batches = dict(server.batches)
            self.old_jobs = dict(server.jobs)
            server.batches.clear()
            server.jobs.clear()

    def tearDown(self):
        with server.lock:
            server.batches.clear()
            server.batches.update(self.old_batches)
            server.jobs.clear()
            server.jobs.update(self.old_jobs)

    def test_terminal_children_finalize_without_snapshot_poll(self):
        now = time.time()
        server.batches["batch"] = {
            "id": "batch", "char": "hero", "status": "generating",
            "animations": [{"name": "idle"}], "job_ids": ["job"], "total": 1,
            "finished": None, "created": now, "source_mode": "ready", "source": None,
            "source_error": None, "log": [],
        }
        server.jobs["job"] = {
            "id": "job", "char": "hero", "anim": "idle", "batch_id": "batch",
            "status": "done", "started": now, "finished": now, "mode": "ready",
            "source": None, "video": None, "sheet": None, "error": None,
            "grok_err": "", "log": [],
        }
        self.assertFalse(server.target_is_active("hero", "idle"))
        self.assertEqual(server.batches["batch"]["status"], "done")


class GenerationRegressionTests(unittest.TestCase):
    def test_failed_regeneration_does_not_reuse_old_video(self):
        old_vs_dir = server.VS_DIR
        old_batches, old_jobs = dict(server.batches), dict(server.jobs)
        try:
            with tempfile.TemporaryDirectory() as directory:
                server.VS_DIR = directory
                source = Path(directory, "source.png")
                source.write_bytes(b"source")
                existing = Path(directory, "hero_idle.mp4")
                existing.write_bytes(b"old-video")
                now = time.time()
                server.batches.clear()
                server.jobs.clear()
                server.batches["batch"] = {
                    "id": "batch", "char": "hero", "status": "generating",
                    "animations": [{"name": "idle"}], "job_ids": ["job"], "total": 1,
                    "finished": None, "created": now, "source_mode": "ready", "source": None,
                    "source_error": None, "log": [],
                }
                server.jobs["job"] = {
                    "id": "job", "char": "hero", "anim": "idle", "batch_id": "batch",
                    "status": "queued", "started": now, "finished": None, "mode": "ready",
                    "source": None, "video": None, "sheet": None, "error": None,
                    "grok_err": "", "log": [],
                }
                process = types.SimpleNamespace(stdout="", stderr="generation failed", returncode=1)
                with mock.patch.object(server, "run_grok", return_value=process), mock.patch.object(server, "slice_one") as slicer:
                    server.run_animation("job", {
                        "source": str(source), "char": "hero", "anim": "idle",
                        "action": "idling", "duration": 6,
                    })
                self.assertEqual(server.jobs["job"]["status"], "error")
                self.assertEqual(existing.read_bytes(), b"old-video")
                slicer.assert_not_called()
        finally:
            server.VS_DIR = old_vs_dir
            server.batches.clear(); server.batches.update(old_batches)
            server.jobs.clear(); server.jobs.update(old_jobs)


class ImportApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.old_vs_dir = server.VS_DIR
        server.VS_DIR = cls.temp.name
        os.makedirs(os.path.join(server.VS_DIR, "sheets"), exist_ok=True)
        cls.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.port = cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=2)
        server.VS_DIR = cls.old_vs_dir
        cls.temp.cleanup()

    def post_import(self, payload):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        body = json.dumps(payload)
        connection.request("POST", "/api/import", body, {"Content-Type": "application/json"})
        response = connection.getresponse()
        data = json.loads(response.read().decode("utf-8"))
        connection.close()
        return response.status, data

    @staticmethod
    def png_data(width=4, height=2):
        output = io.BytesIO()
        Image.new("RGBA", (width, height), (255, 0, 0, 255)).save(output, "PNG")
        return base64.b64encode(output.getvalue()).decode("ascii")

    def test_corrupt_png_is_rejected(self):
        corrupt = base64.b64encode(b"\x89PNG\r\n\x1a\ntruncated").decode("ascii")
        status, data = self.post_import({
            "char": "test", "anim": "idle", "frames": 1, "cols": 1, "rows": 1, "data": corrupt,
        })
        self.assertEqual(status, 400)
        self.assertIn("corrupt", data["error"].lower())

    def test_import_validates_grid_and_replaces_old_variant(self):
        invalid_status, _ = self.post_import({
            "char": "test", "anim": "idle", "frames": 3, "cols": 2, "rows": 1,
            "data": self.png_data(),
        })
        self.assertEqual(invalid_status, 400)

        first_status, _ = self.post_import({
            "char": "test", "anim": "idle", "frames": 2, "cols": 2, "rows": 1,
            "data": self.png_data(),
        })
        second_status, result = self.post_import({
            "char": "test", "anim": "idle", "frames": 1, "cols": 1, "rows": 1,
            "data": self.png_data(),
        })
        self.assertEqual((first_status, second_status), (200, 200))
        self.assertEqual((result["width"], result["height"]), (4, 2))
        files = list(Path(server.VS_DIR, "sheets").glob("test_idle_*_sheet.png"))
        self.assertEqual([path.name for path in files], ["test_idle_1_1x1_sheet.png"])


if __name__ == "__main__":
    unittest.main()
