# Session Log & Reproducible Playbook

**Project:** `template-2d-side-scrolling-zombie` (Godot 2D side-scroller)
**Date:** 2026-07-11 / 2026-07-12
**Purpose:** Turn a single character reference image into a full art pack —
character sheet, side-view poses, and animation sprite sheets — using AI
generation CLIs. This document records **every tool, command, prompt, and
gotcha** so another AI session can reproduce the whole pipeline for a new
character.

---

## Table of contents
1. [What was produced](#1-what-was-produced)
2. [Tools & environment](#2-tools--environment)
3. [Critical gotchas (read first)](#3-critical-gotchas-read-first)
4. [Workflow A — Image generation (character sheet / poses) via `agy`](#workflow-a)
5. [Workflow B — Image-based sprite sheets via `agy`](#workflow-b)
6. [Workflow C — Video → sprite sheets via `grok`](#workflow-c)
7. [Chroma-key to transparent](#7-chroma-key-to-transparent)
8. [The prompt templates that worked](#8-the-prompt-templates-that-worked)
9. [Output file structure](#9-output-file-structure)
10. [Verification approach](#10-verification-approach)
11. [Skills, command & docs created](#11-skills-command--docs-created)
12. [Reproducibility checklist (new character)](#12-reproducibility-checklist-new-character)
13. [Command quick-reference](#13-command-quick-reference)

---

## 1. What was produced

**Character: Aria** (silver pigtails, purple eyes, white shirt, black pleated
skirt, black heels, silver crossbody bag, holstered silver handgun)
- Written character sheet (`character/aria_character_sheet.md`)
- Visual reference sheet — front/side/back turnaround + palette + detail callouts
- Side-view pose image (green + transparent)
- Sprite sheets: idle, walk, run, jump, shoot, hurt — **two versions each**:
  - image-based (agy) in `character/sprites/` + `transparent/`
  - video-based (grok) in `character/video_sprites/sheets/`

**Character: Zombie** (greenish-gray rotten skin, tattered clothes, hunched,
reaching arm, hollow eyes)
- Side-view pose image (green + transparent)
- Sprite sheets: idle, walk, run, attack (video-based) + walk (image-based)

**Tooling/artifacts left behind:** 2 skills, 1 slash command, Godot guide, 2
slicers, this log.

---

## 2. Tools & environment

| Tool | What it does | Location / status on this machine |
| ---- | ------------ | --------------------------------- |
| `agy` | Antigravity CLI — **Gemini image generation** (image_gen/image_edit via agent) | `C:/Users/napha/AppData/Local/agy/bin/agy` v1.1.1, OAuth-authenticated, default model `Gemini 3.5 Flash (High)` |
| `grok` | Grok Build CLI — **image + video generation** (image_gen, image_edit, image_to_video, reference_to_video) | `C:/Users/napha/.grok/bin/grok` v0.2.93, session-authenticated, default model `grok-4.5`, `permission_mode=always-approve` |
| `ffmpeg` / `ffprobe` | Video probe + frame extraction | on PATH (Gyan build 8.0.1) |
| Python 3.11 + `numpy` + `Pillow` | Chroma-keying + sprite-sheet grid assembly | `numpy 2.4.2`, `Pillow 12.1.0` |
| ~~`gemini` CLI~~ | DEPRECATED — free OAuth tier returns `IneligibleTierError`. Do not use; use `agy`. | — |

**Headless invocation (both CLIs):** the prompt is the **value** of `-p` (or
`-p`/`--prompt`/`--single`), NOT a positional argument.

```bash
# agy (image)
agy --dangerously-skip-permissions --print-timeout 410s -p "<prompt>"

# grok (image or video)
grok --permission-mode bypassPermissions --reasoning-effort medium -p "<prompt>"
```

Both can **read images** via their vision tool (reference by absolute path in the
prompt) and **save output to an absolute path** you specify in the prompt. Run
independent generations as **parallel background Bash jobs** (each ~2–6 min).

---

## 3. Critical gotchas (read first)

1. **`gemini` CLI is dead** (free tier `IneligibleTierError`) → use `agy` for
   Gemini image generation.
2. **Prompt is the value of `-p`.** Passing it as a separate positional makes the
   CLI swallow the *next flag* as the prompt text (the model then "explains" that
   flag instead of doing the task). Always: `-p "<the full prompt>"`.
3. **No reliable native transparency** from either generator. Generate on a flat
  **chroma-key green `#00FF00`** background, then key it out in Python.
4. **Video (`image_to_video`) may be absent** on some accounts — the grok `imagine`
   skill warns to verify first. Check before relying on it (see Workflow C).
5. **Video → sprite needs 3 mandatory clauses** or you get cinematic junk
  (moving camera, scaling character, real background) that can't be sliced:
   - flat solid green background, NO scenery
   - static locked camera, zero movement
   - character stays centered & exactly the same size throughout
6. **Side view of a character with two pigtails** reads as a single ponytail
  (the far pigtail is occluded). Use a **3/4 angle facing right** instead of a
  pure 90° profile so both pigtails show.
7. **Video duration:** grok allows only **6s or 10s** (use 6s).
8. **Greenish-gray subjects** (zombie skin) survive keying because the keyer only
   removes *bright saturated* green (`g>120 and g-max(r,b)>60`), not muted green-gray.
9. **Parallelism:** 3–4 concurrent jobs are safe; beyond that expect occasional
   rate-limit failures — just rerun the failed one.

---

<a id="workflow-a"></a>
## 4. Workflow A — Image generation via `agy` (character sheet, side-view poses)

Use for: a single illustration, turnaround reference sheet, or a clean side-view
pose. Produces one PNG per call (~1024×1024 or wide).

**Steps:**
1. Have a reference image (or describe the character precisely).
2. Run one agy call that (a) reads the reference image, (b) generates the image on
   green screen, (c) saves to an absolute path.
3. Chroma-key to transparent (§7).
4. Verify (§10).

**Prompt (side-view pose):** see §8-A. **Prompt (reference sheet):** see §8-B.

```bash
cd "c:/godot/template-2d-side-scrolling-zombie"
timeout 440 agy --dangerously-skip-permissions --print-timeout 430s -p "<prompt>"
```

**Output examples:** `character/aria_side_right.png`, `character/zombie_side_right.png`,
`character/aria_reference_sheet.png`.

---

<a id="workflow-b"></a>
## 5. Workflow B — Image-based sprite sheets via `agy`

Use for: sprite strips where each frame is independently generated. One agy call
per animation, launched in parallel. Output is a wide horizontal strip on green.

**Prompt (sprite strip):** see §8-C. Key params: frame count N, "feet on the same
baseline", "identical proportions", green bg.

```bash
timeout 420 agy --dangerously-skip-permissions --print-timeout 410s -p "<prompt>" 2>&1 | tail -8
# run_in_background: true, one per animation
```
Then key all sheets to transparent (§7) via `make_transparent.py`.

**Frame counts used:** idle 6, walk 8, run 8, jump 6, attack/shoot 6, hurt 4,
zombie_walk 8.

**Output:** `character/sprites/<char>_<anim>.png` (green) + `transparent/` copies.

> Note: image-based frames are higher-res but motion is less fluid than video (Workflow C).

---

<a id="workflow-c"></a>
## 6. Workflow C — Video → sprite sheets via `grok`

Use for: the smoothest animation. Generates a 6s video of the action, then slices
N evenly-spaced frames into a transparent grid.

### Step 1 — verify the video tool exists (once)
```bash
grok --reasoning-effort low -p "state whether image_to_video and reference_to_video are AVAILABLE or NOT AVAILABLE in your toolset. Do not generate anything. Reply as a list."
```
If `image_to_video` is NOT AVAILABLE, fall back to Workflow B.

### Step 2 — prepare source image
A clean full-body **side/3-4 view on flat green screen `#00FF00`** (e.g.
`character/aria_side_right.png`). Not transparent — green bg is what stays keyable
in the video.

### Step 3 — generate 6s videos (parallel, background)
One grok call per animation. **Prompt:** see §8-D (includes the 3 mandatory
clauses). Per-animation `<ACTION>` + frame counts in §8-E.

```bash
timeout 600 grok --permission-mode bypassPermissions --reasoning-effort medium -p "<prompt>" 2>&1 | tail -12
# run_in_background: true, one per animation
```
Each job's output ends with the saved video path. Videos land at
`character/video_sprites/<char>_<anim>.mp4` (~464×640 or 544×544, 24fps, 6s).

### Step 4 — slice each video to a sprite sheet
```bash
python character/video_sprites/video_to_spritesheet.py \
  character/video_sprites/<char>_<anim>.mp4 \
  character/video_sprites/sheets/<char>_<anim>_sheet.png \
  --frames <N> --cols <C> --key-green \
  --frames-dir character/video_sprites/frames/<char>_<anim>
```
This probes duration, extracts N evenly-spaced frames (ffmpeg), chroma-keys green,
and assembles an RGBA grid. **Grids:** walk/run 4×2 (N=8), idle/jump/shoot/attack 3×2 (N=6), hurt 4×1 (N=4).

### Step 5 — verify (§10), re-roll any clip that drifted.

---

## 7. Chroma-key to transparent

Two scripts (both bundled in the skill, see §11):

**`make_transparent.py`** — keys a directory of green-screen PNGs to transparent
(for Workflow A & B outputs):
```bash
python make_transparent.py <sprites_dir> [out_dir]   # default out = <sprites_dir>/transparent
```

**`video_to_spritesheet.py`** — extracts frames from a video AND keys them (for
Workflow C; see §6 Step 4).

**Keying logic (both):** key pixels where `g > 120 and g - max(r,b) > 60` → alpha 0;
despill edges where `g - max(r,b) > 15` by clamping `g = max(r,b)`. This removes
bright saturated green + fringe while preserving muted green-gray subjects
(zombie skin). Adjust thresholds if a subject is genuinely bright green.

---

## 8. The prompt templates that worked

### 8-A. agy — single image (side-view pose)
```
First, read and look at the reference image file at <SRC> using your file/vision tool so you can see the character. <CHAR DESCRIPTION: hair, eyes, skin, outfit, accessories, weapon, art style>

TASK: Use your image generation tool to create a SINGLE full-body illustration of the character in <VIEW: e.g. "a 3/4 angle SIDE view, FACING RIGHT — body turned so the viewer sees her from the side, oriented toward the right edge">. Relaxed standing pose, full body head to feet. Keep the design consistent with the reference. Anime-inspired, clean thin black outlines, soft shading, high quality. Flat solid bright green screen background (#00FF00) for chroma-key removal.

Save the generated image as a PNG to this exact absolute path: <OUT>
After saving, reply with ONLY the absolute file path of the saved PNG. Do not explain.
```

### 8-B. agy — visual reference sheet (turnaround)
```
First, read the reference image at <SRC> ... <CHAR DESCRIPTION>

TASK: Create a CHARACTER REFERENCE SHEET. One page, light-gray background:
(1) three full-body views side by side - FRONT, SIDE (facing right), BACK, relaxed standing pose;
(2) a row of color palette swatches labeled with the character's colors;
(3) two small detail close-ups - the primary weapon and a key accessory.
Add the character name as a title at the top. Keep design perfectly consistent across all three views. Anime, thin black outlines, soft shading.

Save the PNG to <OUT> then reply with ONLY the absolute file path.
```

### 8-C. agy — image-based sprite strip
```
First read the reference image at <SRC> ... <CHAR DESCRIPTION>. Anime clean art style, thin black outlines, soft gradient shading.

TASK: Create a 2D game SPRITE SHEET for a <ANIM> animation. A wide horizontal strip of <N> evenly-spaced frames in a single row showing <ANIM DETAIL>. The character faces RIGHT, side view. Every frame must be the same size with the feet on the same horizontal baseline and identical design/proportions across all frames. Flat solid bright green screen background (#00FF00) for chroma-key removal. Save the PNG to <OUT> then reply with ONLY the absolute file path.
```

### 8-D. grok — video (image_to_video)
```
Use your image_to_video tool to generate a 6-second video from a source image.
SOURCE IMAGE (frame 1): <SRC>
(<CHAR DESCRIPTION>. Flat bright green screen background.)

VIDEO PROMPT for image_to_video: Side view of the character <ACTION>, facing right, full body visible head to toe, on a flat solid bright green screen background (#00FF00), NO scenery or environment at all, static locked camera with zero camera movement, the character stays centered in frame and exactly the same size throughout the whole clip, clean anime style with thin outlines, <ACTION_DETAIL>.

DURATION: 6 seconds.
After the video is generated, save or move the video file to this EXACT absolute path: <OUT>
Then reply with ONLY the absolute file path of the saved video file. Do not explain.
```

### 8-E. Per-animation actions + frame counts

| anim | `<ACTION>` | `<ACTION_DETAIL>` | N | cols |
| ---- | ---------- | ----------------- | - | ---- |
| idle | idling in place | subtle: gentle breathing, slight weight shift, pigtail sway, one blink; minimal movement | 6 | 3 |
| walk | walking in place | natural walking cycle of arms and legs, as if on a treadmill | 8 | 4 |
| run | running in place | body leaned forward, arms pumping, fast leg stride | 8 | 4 |
| jump | performing a jump | crouch→launch→tuck knees at apex→descend→land→recover (camera may track vertically to keep centered) | 6 | 3 |
| shoot | drawing and firing handgun | draw from right hip holster→aim right→fire with bright muzzle flash→lower | 6 | 3 |
| attack | attacking with a lunge/swipe | winds up, lunges and swipes a reaching arm toward the right, then recoils to hunched stance | 6 | 3 |
| hurt | reacting to being hit | flinch and stagger backward from impact→recover stance | 4 | 4 |

(Zombie uses idle/walk/run/attack with the same details, plus "limping shamble /
fast shambling run" phrasing. Aria uses idle/walk/run/jump/shoot/hurt.)

---

## 9. Output file structure

```
character/
├── Gemini_Generated_Image_.png          # original Aria reference (input)
├── aria_character_sheet.md              # written design doc
├── aria_reference_sheet.png             # visual turnaround (agy)
├── aria_side_right.png / _transparent.png       # side-view pose (agy)
├── zombie_side_right.png / _transparent.png      # zombie side-view pose (agy)
├── sprites/                             # Workflow B (image-based, agy)
│   ├── aria_idle.png ... aria_hurt.png, zombie_walk.png   (green screen)
│   ├── transparent/  (same, keyed)
│   └── make_transparent.py
└── video_sprites/                       # Workflow C (video-based, grok)
    ├── aria_idle.mp4 ... aria_hurt.mp4, zombie_idle/run/walk/attack.mp4
    ├── sheets/   (aria_*_sheet.png, zombie_*_sheet.png — RGBA transparent)
    ├── frames/<char>_<anim>/   (raw extracted frames)
    ├── video_to_spritesheet.py
    ├── SKILL.md
    └── README.md
```

**Naming convention:** `<character>_<animation>` everywhere (e.g. `aria_walk`,
`zombie_attack`). Sheets add `_sheet`. Two versions per Aria animation
(image vs video) — pick one set for consistency.

---

## 10. Verification approach

After generating, verify each image/sheet with vision analysis. Check:
- correct view / facing right
- character consistent with reference (no design drift)
- solid green background (pre-key) / clean transparency (post-key)
- full body, no clipped limbs
- for sheets: all N frames present, same size, **baseline-aligned**, no warp
- for video sheets: action reads correctly (run ≠ walk; jump = crouch→land;
  shoot has a muzzle-flash frame; attack = lunge→recoil)
- **greenish-gray subjects** (zombie): skin NOT keyed away (no holes)

Programmatic transparency check:
```python
from PIL import Image; import numpy as np
a = np.array(Image.open("sheet.png")); print(a.shape, a.dtype, "transparent=%.1f%%" % (100*(a[:,:,3]==0).mean()))
```
Expect ~80% transparent for a full-body character. Re-roll any clip/sheet that
failed (single regen call).

---

## 11. Skills, command & docs created

| Artifact | Path | Purpose |
| -------- | ---- | ------- |
| Skill `generate-character-sprites` | `.claude/skills/generate-character-sprites/SKILL.md` (project) + `~/.claude/skills/...` (user) | Master skill: image + video sprite workflows, both slicers bundled |
| Skill `video-to-sprite-sheet` | `character/video_sprites/SKILL.md` | Standalone deep-dive on the video workflow |
| Slash command `/video-sprites` | `.claude/commands/video-sprites.md` | `/video-sprites <image_path> <walk,run,...>` (Thai/English anim names) — needs session restart to register |
| Godot guide | `GODOT_SPRITE_SETUP.md` | Import + AnimatedSprite2D + sample controller |
| Video-sprites README | `character/video_sprites/README.md` | Asset inventory + pipeline |
| Chroma-key script | `make_transparent.py` (skill + `character/sprites/`) | green → transparent |
| Video slicer | `video_to_spritesheet.py` (skill + `character/video_sprites/`) | video → frames → key → grid |
| Memory (recall) | `~/.claude/projects/.../memory/` → `agy-gemini-image-generation.md`, `grok-cli-media-generation.md` | Tool facts for future sessions |

> The slash command is scanned at session start — if `/video-sprites` shows
> "Unknown command" mid-session, restart Claude Code.

---

## 12. Reproducibility checklist (new character)

To redo this for a **new character** from a reference image `<SRC>`:

1. **Analyze** `<SRC>` → write a one-line `<CHAR DESCRIPTION>` (hair, eyes, outfit,
   accessories, weapon, art style).
2. **Written sheet** → `character/<char>_character_sheet.md` (appearance, hex
   palette, animation table).
3. **Visual reference sheet** → agy, prompt §8-B → `character/<char>_reference_sheet.png`.
4. **Side-view pose** → agy, prompt §8-A (3/4 facing right, green screen) →
   `<char>_side_right.png`; key to transparent (§7).
5. **Choose sprite route:**
   - **Video (recommended, smoother):** verify `image_to_video` (§6 Step 1) → for
     each animation generate a 6s video with prompt §8-D + action §8-E (parallel) →
     slice each with `video_to_spritesheet.py` (§6 Step 4).
   - **Image (higher-res per frame):** for each animation run agy prompt §8-C
     (parallel) → key all with `make_transparent.py`.
6. **Verify** every sheet (§10); re-roll failures.
7. **Document** → update READMEs + Godot guide.

Keep the **same source image + same `<CHAR>` description** across all generations
for consistency.

---

## 13. Sprite naming convention & auto-discovery website

A `website/` folder contains **Sprite Studio**, a zero-dependency site that
**auto-discovers** every sprite sheet — no manifest to maintain.

**Self-describing filename convention** (the website parses it):
```
<character>_<animation>_<frames>_<cols>x<rows>_sheet.png
```
- `<character>` may contain underscores (e.g. `zombie_brute`); the animation is
  the last word before the frame number.
- e.g. `zombie_brute_walk_8_4x2_sheet.png` → Zombie Brute / Walk / 8 frames / 4×2.

**How it works:** the site fetches the http.server **directory listing** of
`character/video_sprites/sheets/`, parses each filename → groups by character,
infers grid + (per-animation) fps, auto-lays-out the node graph and auto-wires a
state machine. References/poses are scanned from `character/`.

**Adding a new animation/character (the automation loop):**
1. Generate the video into `character/video_sprites/<char>_<anim>.mp4`.
2. `cd character/video_sprites && python slice_all.py` — slices every unsliced
   `.mp4` into a convention-named sheet (default grid per animation; skips
   up-to-date sheets; `--force` to rebuild).
3. Reload the page — it appears automatically.

**Run the site** (serve from project root): `python -m http.server 8000` →
`http://localhost:8000/website/` (or double-click `run_web.bat`).

Files: `website/{index.html,style.css,app.js,manifest.js}` (manifest.js = config
only: folders, fps table, anim order, emoji) and `character/video_sprites/slice_all.py`
(auto-slicer; reuses `video_to_spritesheet.py` helpers).

---

## 14. Command quick-reference

```bash
# --- agy: image (character sheet, side pose, image sprite strip) ---
timeout 440 agy --dangerously-skip-permissions --print-timeout 430s -p "<prompt>"

# --- grok: verify video tool ---
grok --reasoning-effort low -p "state whether image_to_video and reference_to_video are AVAILABLE or NOT. Do not generate."

# --- grok: video (image_to_video) ---
timeout 600 grok --permission-mode bypassPermissions --reasoning-effort medium -p "<prompt>"

# --- chroma-key a folder of green-screen PNGs ---
python make_transparent.py <sprites_dir> [out_dir]

# --- video -> sprite sheet (extract + key + grid) ---
python video_to_spritesheet.py <video> <out_sheet> --frames <N> --cols <C> --key-green --frames-dir <dir>

# --- probe a video ---
ffprobe -v error -show_entries stream=width,height,nb_frames,r_frame_rate -show_entries format=duration -of default=noprint_wrappers=1 <video>

# --- check a transparent PNG's alpha ---
python -c "from PIL import Image; import numpy as np; a=np.array(Image.open('sheet.png')); print(a.shape, (a[:,:,3]==0).mean())"
```

**Frame grids:** walk/run = 8 frames, 4 cols; idle/jump/shoot/attack = 6 frames, 3 cols; hurt = 4 frames, 4 cols.

**Remember:** green screen at generation → key in Python; for video add the 3
clauses (green bg / static camera / centered same-size); `-p` takes the prompt as
its value; `gemini` CLI is dead, use `agy`.
