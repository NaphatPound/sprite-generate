---
name: generate-character-sprites
description: >-
  Generate a character sheet and 2D game sprite sheets from a reference image,
  using the Google Antigravity CLI (agy) for Gemini image generation. Use when
  the user wants to turn a character image into a full art pack — written
  character sheet, visual turnaround reference, and animation sprite strips
  (idle, walk, run, attack, jump, hurt) plus optional enemies, ready to drop
  into a 2D side-scroller / platformer (Godot, etc.). Covers the agy invocation
  gotcha, parallel generation, green-screen chroma-keying to transparent PNGs,
  and per-sheet verification. Also includes an alternative video→sprite-sheet
  workflow using the Grok Build CLI (image_to_video) + ffmpeg frame slicing.
---

# Generate Character Sheet & Sprite Sheets from an Image

Turn a single character reference image into a full 2D-game art pack:
written character sheet → visual reference sheet → animation sprite sheets →
transparent PNGs → verification + docs.

Generation is done with the **`agy` (Antigravity) CLI** (Gemini-powered). On
this machine the standalone `gemini` CLI's free OAuth tier is **deprecated**
(`IneligibleTierError` → "migrate to the Antigravity suite"), so use `agy`.

---

## 0. Prerequisites & the one critical gotcha

- `agy` is installed at `C:/Users/napha/AppData/Local/agy/bin/agy`, already
  authenticated via Google OAuth. Confirm with `agy --version` and `agy models`
  (default model `Gemini 3.5 Flash (High)`).
- The workspace must be trusted (it's in `~/.gemini/antigravity-cli/settings.json`
  → `trustedWorkspaces`). Run `agy` from the project root.

### ⚠️ The prompt is the VALUE of `-p`, not a positional argument

Passing the prompt as a separate positional makes `--print` swallow the *next
flag* as the prompt text — so the model just explains that flag instead of doing
the task. **Always** use this form:

```bash
agy --dangerously-skip-permissions --print-timeout 410s -p "<the full prompt>"
```

- `--dangerously-skip-permissions` — auto-approves the file write that saves the
  image (required for headless mode; otherwise it hangs waiting for approval).
- `--print-timeout 410s` — image generation + agent reasoning can take 2–4 min;
  raise the default 5m ceiling is unnecessary, but keep a generous shell `timeout`
  (e.g. `timeout 420 agy ...`).
- agy can **read images** with its vision tool — reference the source image by
  absolute path inside the prompt for character consistency.
- Output PNGs land at whatever absolute path you specify. Default ~1024×1024;
  wide strips come out ~1376×768 or ~2752×369.

---

## 1. Analyze the reference image

Read the source image and extract a precise description: age/build, hair
(color + style), eyes, skin, clothing (each garment), shoes, accessories,
weapons, art style, identifying silhouette features, default pose. This text
becomes the consistency anchor reused in every generation prompt.

## 2. Write the character sheet (markdown)

Create `character/aria_character_sheet.md` (or `<char>_character_sheet.md`)
with: concept, appearance table, clothing, **color palette with hex swatches**,
weapons/accessories, art direction, an **animation breakdown table** (file,
frames, layout, notes), combat/gameplay hooks, and Godot slicing notes. This
doc drives and documents the generations.

## 3. Generate the visual reference sheet

One agy call → a single image with turnaround + palette + detail callouts. Tell
agy to read the source image first, then generate. Save to
`character/<char>_reference_sheet.png`.

**Prompt template** (replace `<SRC>` and `<OUT>` with absolute paths, and fill
the character description):

```
First, read and look at the reference image file at <SRC> using your file/vision
tool so you can see the character. <CHARACTER DESCRIPTION: e.g. "young woman
named Aria: long wavy SILVER hair in two high pigtails, large purple eyes, pale
skin, white short-sleeve button-down shirt, black pleated mini-skirt, black
stiletto heels, small silver crossbody bag, silver handgun holstered at right
hip. Anime-inspired clean art style with crisp thin black outlines and soft
gradient shading.">

TASK: Use your image generation tool to create a CHARACTER REFERENCE SHEET. The
image must contain, laid out on one page on a clean light-gray background:
(1) three full-body views side by side - FRONT view, SIDE view (facing right),
and BACK view, all in a relaxed confident standing pose; (2) a row of color
palette swatches labeled with the character's colors; (3) two small detail
close-ups - one of the primary weapon and one of a key accessory. Add the
character name as a title at the top. Keep the design perfectly consistent
across all three views: same hair, same outfit, same proportions, same art
style. Anime-inspired, clean thin black outlines, soft shading.

Save the generated image as a PNG to this exact absolute path: <OUT>
After saving, reply with ONLY the absolute file path of the saved PNG.
```

Verify it (Step 6) before mass-generating sprites — this catches prompt issues
cheaply.

## 4. Generate sprite sheets (run in parallel)

Each animation is a separate agy call writing to its own file, so launch them
**in parallel** as background Bash calls (3–4 concurrent works fine; more risks
API rate limits). Standard set for a side-scroller:

| File               | Frames | Animation                                                  |
| ------------------ | ------ | ---------------------------------------------------------- |
| `<char>_idle.png`  | 6      | idle breathing, 3/4 facing right, one blink frame          |
| `<char>_walk.png`  | 8      | side-view walk cycle, facing right                         |
| `<char>_run.png`   | 8      | side-view run/sprint cycle, leaned forward, facing right   |
| `<char>_attack.png`| 6      | quick-draw: draw → aim → fire (muzzle flash) → lower       |
| `<char>_jump.png`  | 6      | crouch → launch → apex → descend → land → recover          |
| `<char>_hurt.png`  | 4      | hit reaction: impact + white flash, stagger, recover       |
| `zombie_walk.png`  | 8      | (enemy) shambling walk, side view facing right             |

**Sprite prompt template** (`<N>` = frame count, `<ANIM>` = animation description,
`<OUT>` = absolute save path):

```
First read the reference image at <SRC> with your vision tool to see the
character. <CHARACTER DESCRIPTION>. Anime clean art style, thin black outlines,
soft gradient shading.

TASK: Create a 2D game SPRITE SHEET for a <ANIM> animation. A wide horizontal
strip of <N> evenly-spaced frames in a single row showing <ANIM DETAIL>.
<CHARACTER> faces RIGHT, side view. Every frame must be the same size with the
feet on the same horizontal baseline and identical design/proportions across
all frames. Flat solid bright green screen background (#00FF00) for chroma-key
removal. Save the PNG to <OUT> then reply with ONLY the absolute file path.
```

**Why green screen:** Gemini can't reliably emit true transparency, so generate
on pure chroma-key green `#00FF00` and key it out in Step 5. Specify "feet on
the same baseline" + "identical proportions" every time — without it, frames
drift in size/position.

Launch each as a background job and collect results:
```bash
timeout 420 agy --dangerously-skip-permissions --print-timeout 410s -p "<...>" 2>&1 | tail -8
```
Set `run_in_background: true` on the Bash tool; read each task's `.output` file
when notified — it should contain just the saved file path.

## 5. Chroma-key to transparent PNGs

Run the bundled `make_transparent.py` (alongside this SKILL.md) to produce
alpha-keyed PNGs ready for Godot. It keys only **bright saturated green**
(`g > 120 and g - max(r,b) > 60`) and **despills** green from edges, so muted
green-gray subjects (e.g. zombie skin) are preserved.

```bash
python make_transparent.py <sprites_dir> [out_dir]
# defaults: in = ./sprites, out = ./sprites/transparent
```
Requires `numpy` + `Pillow`. Copy the script into the project, or run from the
skill dir with absolute paths.

## 6. Verify every sheet

For each generated sheet, confirm via vision analysis: (1) frame count matches
the request, (2) correct view (side/profile for walk/run/attack/jump; 3/4 ok
for idle), (3) facing right, (4) solid green background, (5) consistent
character size + baseline across frames, (6) the animation reads correctly
(e.g. attack shows draw→fire→lower with a muzzle-flash frame). Programmatic
check that transparent PNGs are `RGBA` with transparent pixels:
```python
from PIL import Image; import numpy as np
a=np.array(Image.open(f)); print(a.shape, (a[:,:,3]==0).mean())
```
Regenerate any sheet that fails — it's a single agy call.

## 7. Document

Write a `README.md` at the project root: deliverables table (file, frames,
layout, animation), Godot import instructions (`Sprite2D` → `hframes`/`vframes`;
`AnimatedSprite2D` → slice into `SpriteFrames`; suggested FPS per animation;
flip-H for left-facing), and a reproducibility section with the agy command
pattern.

---

## Alternative: Video → sprite sheet (via Grok `image_to_video`)

For motion that reads more naturally than independently-generated frames, drive a
short video from the side-view image and slice it. Verified working on this
machine (grok 0.2.93, all 5 Aria animations: walk/run/jump/shoot/hurt).

1. **Verify the video tool exists first** — the `imagine` skill warns video tools
   may be absent on some accounts. Ask grok headless:
   `grok --reasoning-effort low -p "state whether image_to_video and reference_to_video are AVAILABLE or NOT. Do not generate anything."`
2. **Source image:** a clean side-view on a flat **green-screen** background
   (`aria_side_right.png`), NOT transparent — gives the video a keyable bg.
3. **Generate a 6s clip** per animation (Grok allows 6s or 10s only):
   ```bash
   grok --permission-mode bypassPermissions --reasoning-effort medium -p \
     "Use your image_to_video tool. SOURCE (frame 1): <abs path>. VIDEO PROMPT: \
     side view of <char> <action>, facing right, full body, on a flat solid \
     bright green screen background (#00FF00), NO scenery, static locked camera \
     with zero movement, character stays centered and exactly the same size \
     throughout, clean anime style. DURATION 6s. Save to <abs path>/<anim>.mp4 \
     then reply with ONLY the path."
   ```
   The green-bg + static-camera + centered-same-size clauses are what make the
   result sprite-usable instead of cinematic junk. Launch animations in parallel
   (background); each clip takes ~2-6 min.
4. **Slice to sprite sheet** with ffmpeg + numpy + Pillow (script:
   `video_to_spritesheet.py` — extract N evenly-spaced frames, chroma-key green,
   assemble an RGBA grid):
   ```bash
   python video_to_spritesheet.py <anim>.mp4 sheets/<anim>_sheet.png \
     --frames <N> --cols <C> --key-green --frames-dir frames/<anim>
   ```
   Typical N: walk/run 8 (4×2), jump/shoot 6 (3×2), hurt 4 (4×1). Grok outputs
   ~464×640 frames.
5. **Verify** each sheet (frames present, transparent bg, same size/baseline, the
   action reads correctly) — re-roll any clip that drifted off-center or warped.

See `character/video_sprites/README.md` for a worked example.

---

## Tips & troubleshooting

- **Facing inconsistency:** walk/run reliably come out side-view; idle often
  wants to be front-facing. If idle must match side-view movement, regenerate
  with "3/4 ANGLE FACING RIGHT (not flat front-facing)" emphasized.
- **Grid vs strip:** sometimes the model returns a 2×N grid instead of a 1×N
  strip (e.g. an 8-frame sheet as 2 rows × 4 cols). That's usable — just set
  `vframes` accordingly and document the layout.
- **Consistency across sheets:** reuse the *exact same* character-description
  sentence and "read the reference image at <SRC>" preamble in every prompt.
- **Parallelism:** 3–4 concurrent agy processes are safe; beyond that, expect
  occasional rate-limit failures — just rerun the failed one.
- **`gemini` CLI throws `IneligibleTierError`:** expected — use `agy`. Only fall
  back to `gemini` if a paid `GEMINI_API_KEY` is set.
- **Don't key away the character:** if a subject is genuinely green, raise the
  key threshold in `make_transparent.py` (e.g. `gd > 90`) or use a different
  chroma color (magenta) at generation time.
