---
name: video-to-sprite-sheet
description: >-
  Turn a character image into 2D game animation sprite sheets by generating a
  short VIDEO of each action with the Grok Build CLI (image_to_video), then
  slicing the video into evenly-spaced frames, chroma-keying the green-screen
  background to transparent, and assembling the frames into a grid sprite sheet
  (RGBA PNG) for Godot / 2D side-scrollers. Use when the user wants sprite
  sheets derived from video (walk, run, jump, shoot, hurt, etc.) rather than
  independently-generated image frames. Covers the grok video prompt rules that
  keep clips sprite-usable (flat green bg, static camera, centered/same-size
  character), ffmpeg frame extraction, keying, grid assembly, and verification.
---

# Video → Sprite Sheet

Generate a short video of a character performing an action, then slice it into a
transparent sprite sheet. Produces more natural motion than independently
generated image frames.

This skill lives next to a worked example: `walk/run/jump/shoot/hurt` sheets,
their source `.mp4` clips, extracted frames, and the slicer script
`video_to_spritesheet.py`. See `README.md` for the asset inventory.

---

## 0. Prerequisites

- **`grok` CLI** ("Grok Build TUI", v0.2.93+), authenticated. Headless invocation
  (prompt is the **value** of `-p`, not a positional arg — same gotcha as agy):
  ```bash
  grok --permission-mode bypassPermissions --reasoning-effort medium -p "<prompt>"
  ```
- **`ffmpeg` + `ffprobe`** on PATH (frame extraction / probing).
- **Python** with `numpy` + `Pillow` (keying + grid assembly).
- The bundled `video_to_spritesheet.py` (this folder) does steps 3–4.

### Verify the video tool exists first

The grok `imagine` skill warns that video tools **may be absent** on some
accounts. Check before relying on them (don't generate anything yet):
```bash
grok --reasoning-effort low -p "state whether image_to_video and reference_to_video are AVAILABLE or NOT AVAILABLE in your toolset. Do not generate anything. Reply as a list."
```
If `image_to_video` is NOT AVAILABLE, this skill can't run — fall back to the
image-based workflow in the `generate-character-sprites` skill.

---

## 1. Prepare the source image

A clean, full-body **side/3-4 view of the character on a flat green-screen
background** (`#00FF00`). Not transparent — the green bg is what makes the
video's background keyable afterward. (Example: `../aria_side_right.png`.)

Why green screen and not transparent: video-gen models fill transparency with
something unpredictable (a scene, black). A flat green background has a good
chance of surviving the animation as a keyable flat color.

---

## 2. Generate a 6s video per animation (grok `image_to_video`)

Grok's `image_to_video` animates a source image; the source becomes **frame 1**.
Duration is **6s or 10s only** (prefer 6s). One clip per animation; launch them
**in parallel** as background jobs (~2–6 min each).

**Prompt template** (`<SRC>` = source image abs path, `<OUT>` = video abs path,
`<CHAR>` = character description, `<ACTION>` = the action):

```
Use your image_to_video tool to generate a 6-second video from a source image.

SOURCE IMAGE (use as frame 1): <SRC>
(<CHAR: e.g. "young woman Aria: long silver hair in two high pigtails, purple
eyes, white short-sleeve shirt, black pleated mini-skirt, black stiletto heels,
silver crossbody bag, holstered silver handgun. Flat bright green screen bg.">)

VIDEO PROMPT for image_to_video: Side view of <CHAR> <ACTION>, facing right,
full body visible head to toe, on a flat solid bright green screen background
(#00FF00), NO scenery or environment at all, static locked camera with zero
camera movement, the character stays centered in frame and exactly the same size
throughout the whole clip, clean anime style with thin outlines, <ACTION DETAIL>.

DURATION: 6 seconds.

After the video is generated, save or move the video file to this EXACT absolute
path: <OUT>
Then reply with ONLY the absolute file path of the saved video file. Do not explain.
```

### The three clauses that make it sprite-usable (not cinematic junk)

1. **"flat solid bright green screen background (#00FF00), NO scenery"** — keeps a
   keyable background instead of an imagined scene.
2. **"static locked camera, zero camera movement"** — the character doesn't pan/
   zoom across the frame.
3. **"character stays centered and exactly the same size throughout"** — frames
   stay aligned on the same baseline, same scale.

Without these, video-gen gives you a cinematic shot (moving camera, scaling
character, real background) that's nearly impossible to slice into a clean sprite
sheet. With them, Grok reliably held the flat green bg and centered character in
all 5 tested animations.

**Per-animation `<ACTION>` / `<ACTION DETAIL>` examples:**
- walk: `walking in place ... natural walking cycle motion of arms and legs as if on a treadmill`
- run: `running in place ... body leaned slightly forward, arms pumping, fast leg stride`
- jump: `performing a jump in place ... crouch down to prep, push off and launch upward, tuck knees at the apex, descend, land, recover` — allow `the camera stays locked but follows her vertically just enough to keep her centered` so she stays framed during the arc
- shoot: `drawing and firing her handgun ... draws the silver pistol from her right hip holster, raises it to aim toward the right, fires with a bright muzzle flash, holds aim, then lowers it back`
- hurt: `reacting to being hit ... flinches and staggers backward from an impact, body recoiling, then steadies and recovers her standing stance`

Launch in parallel (background Bash, ~10 min shell timeout):
```bash
timeout 600 grok --permission-mode bypassPermissions --reasoning-effort medium -p "<...>" 2>&1 | tail -15
```
Each task's `.output` file should end with just the saved video path.

---

## 3. Slice video → sprite sheet

Run `video_to_spritesheet.py` (this folder). It probes duration, extracts N
evenly-spaced frames with ffmpeg, chroma-keys bright saturated green → alpha
(despilling edges; preserves muted green-gray subjects), and assembles an RGBA grid.

```bash
python video_to_spritesheet.py <anim>.mp4 sheets/<anim>_sheet.png \
  --frames <N> --cols <C> --key-green --frames-dir frames/<anim>
```

**Typical frame counts / grids** (Grok outputs ~464×640 frames):
| Animation | N frames | cols | grid |
| --------- | -------- | ---- | ---- |
| walk / run | 8 | 4 | 4×2 |
| jump / shoot | 6 | 3 | 3×2 |
| hurt | 4 | 4 | 4×1 |

Flags: `--frames N` (sample count), `--cols C` (grid columns), `--key-green`
(chroma-key bg), `--frames-dir DIR` (where to dump raw frames). Frames are
bottom/baseline-aligned within equal-size cells.

---

## 4. Verify each sheet

Confirm via vision analysis, for every sheet:
1. All N frames present, character fully visible (no clipped limbs).
2. Background transparent, clean edges, **no green fringe/halo**.
3. Character **same size, centered, baseline-aligned** across frames (no drift/
   scale/rotate). Re-roll the clip if it drifted.
4. The action reads correctly (run ≠ walk; jump shows crouch→land; shoot has a
   muzzle-flash frame; hurt shows flinch→recover).
5. Design consistent — no warping/distortion of body parts.

Programmatic transparency check:
```python
from PIL import Image; import numpy as np
a = np.array(Image.open("sheets/<anim>_sheet.png"))
print(a.shape, a.dtype, "transparent=%.1f%%" % (100*(a[:,:,3]==0).mean()))
```
Expect ~80% transparent for a full-body character.

---

## 5. Use in Godot 4.x

Import a sheet as `Sprite2D`; set `hframes`/`vframes` to the grid (e.g. walk →
hframes 4, vframes 2; hurt → hframes 4, vframes 1). Frame = 464×640 — downscale
to play resolution. For `AnimatedSprite2D`, slice the same grid into a
`SpriteFrames` resource. Suggested FPS: walk 10, run 14, jump 8, shoot 12, hurt 8.
Sheets face right; flip H for left.

---

## Tips & troubleshooting

- **Re-roll off-center/warped clips.** Video-gen drifts sometimes; a single
  re-run with the same prompt usually fixes it. The flat-green + static-camera +
  centered-same-size clauses are what reliably held.
- **Background came back as a scene, not green?** Re-run emphasizing "flat solid
  bright green screen, NO scenery, NO environment, plain background". If it keeps
  adding a scene, that clip won't key cleanly.
- **Green fringe on edges.** The script despills, but if needed raise the key
  threshold in `video_to_spritesheet.py` (`key_green`: `gd > 60` → `gd > 90`) or
  re-key the raw frames in `frames/<anim>/`.
- **Character keyed away (holes)?** Lower the threshold or use a different chroma
  color (magenta) at generation — only happens if the character itself is bright
  saturated green.
- **Want more/fewer frames?** Adjust `--frames`; the script samples evenly across
  the 6s clip. More frames = smoother but larger sheet.
- **Looping cycles** (walk/run): pick frames from one full cycle; a 6s clip may
  contain ~2-3 strides — sample within one stride for a clean loop.
- **Keep the source image identical** across all clips for character consistency.
- **`image_to_video` absent?** Fall back to the image-based `generate-character-
  sprites` skill (agy, one sheet per animation).
