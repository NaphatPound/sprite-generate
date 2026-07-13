---
description: Generate 2D game sprite sheets from a character image via video (grok image_to_video → ffmpeg slice → transparent grid). Usage: /video-sprites <image_path> <walk,run,jump,shoot,hurt>
argument-hint: <image_path> <walk,run,jump,shoot,hurt>
---

# /video-sprites — video → sprite sheet generator

Generate 2D game animation sprite sheets from a character image using the
video→sprite-sheet workflow: grok `image_to_video` (6s clip) → ffmpeg frame slice
→ chroma-key green → transparent RGBA grid PNG. Follows the
`character/video_sprites/SKILL.md` skill.

## Parse the arguments

`$ARGUMENTS` has the form: `<image_path> <comma-separated animations>`

- **First whitespace-delimited token** → source image path. Resolve to an
  absolute path and verify the file exists (if not, ask the user).
- **Everything after the first space** → comma-separated animation names. Split
  on `,`, trim whitespace, drop empty entries.
- **Normalize each name** (case-insensitive). Accept Thai aliases and map to the
  canonical English key: เดิน→walk, วิ่ง→run, กระโดด→jump, ยิง/ยิงปืน→shoot,
  โจมตี/ตี→attack, โดน/โดนโจมตี/บาดเจ็บ→hurt, ยืน→idle, ตาย→death. English names
  (walk/run/jump/shoot/attack/hurt/idle/death) are also accepted as-is. Unknown
  names are kept as-is (default 6 frames, 3 cols, craft a sensible action/detail).
- If `$ARGUMENTS` is empty or has no image path → ask the user for it.
- If animations are omitted → default set: `walk, run, jump, shoot, hurt`.

Example: `/video-sprites character/aria_side_right.png walk,run,jump`
→ image = `character/aria_side_right.png`, animations = [walk, run, jump].

## Requirements

- The source image MUST be a clean side/3-4 view on a **flat green-screen
  background (#00FF00)** (required for chroma-keying). If it isn't green-screen,
  warn the user and stop (or offer to put it on green first).
- Output locations (project-relative):
  - videos → `character/video_sprites/<anim>.mp4`
  - sheets → `character/video_sprites/sheets/<anim>_sheet.png`
  - frames → `character/video_sprites/frames/<anim>/`
- Slicer script: `character/video_sprites/video_to_spritesheet.py` (ffmpeg +
  numpy + Pillow). Full rules + troubleshooting: `character/video_sprites/SKILL.md`.

## Step 1 — Read the source image and describe the character

Use vision to read the source image and write a one-line `<CHAR>` description
(hair, eyes, outfit, accessories, weapon, art style). Use the SAME source image
and SAME `<CHAR>` description for every clip (character consistency).

## Step 2 — Generate a 6s video per animation (parallel, background)

For EACH requested animation, launch a **background** grok `image_to_video` job.
The three clauses that keep clips sprite-usable (not cinematic junk) are
mandatory: **flat green bg + static locked camera + character centered & same
size throughout.**

grok prompt template (substitute the placeholders):
```
Use your image_to_video tool to generate a 6-second video from a source image.
SOURCE IMAGE (frame 1): <SRC>
(<CHAR: one-line character description>)
VIDEO PROMPT: Side view of the character <ACTION>, facing right, full body visible head to toe, on a flat solid bright green screen background (#00FF00), NO scenery or environment at all, static locked camera with zero camera movement, the character stays centered in frame and exactly the same size throughout the whole clip, clean anime style with thin outlines, <ACTION_DETAIL>.
DURATION: 6 seconds.
Save or move the video file to this EXACT absolute path: <OUT>
Then reply with ONLY the absolute file path of the saved video. Do not explain.
```
Run each as a background Bash job:
```
timeout 600 grok --permission-mode bypassPermissions --reasoning-effort medium -p "<prompt>" 2>&1 | tail -15
```
(`run_in_background: true`.) Each job's output should end with the saved video
path. `image_to_video` is available on this machine — if a job fails with a
tool-not-found error, verify availability per the SKILL and stop.

Per-animation parameters (action / detail / frames N / cols C):

| anim  | action                       | detail                                                                                  | N | cols |
| ----- | ---------------------------- | --------------------------------------------------------------------------------------- | - | ---- |
| walk  | walking in place             | natural walking cycle of arms and legs, as if on a treadmill                            | 8 | 4    |
| run   | running in place             | body leaned slightly forward, arms pumping, fast leg stride                             | 8 | 4    |
| jump  | performing a jump            | crouch→launch→tuck knees at apex→descend→land→recover (camera may track vertically to keep her centered) | 6 | 3    |
| shoot | drawing and firing handgun   | draw from right hip holster→aim right→fire with bright muzzle flash→lower              | 6 | 3    |
| attack | attacking with a lunge/swipe | winds up, lunges and swipes a reaching arm toward the right, then recoils to hunched stance | 6 | 3    |
| hurt  | reacting to being hit        | flinch and stagger backward from impact→recover stance                                  | 4 | 4    |

For any other animation name: default N=6, cols=3, and craft a sensible
action/detail from the name.

## Step 3 — Slice each video to a sprite sheet

When ALL videos are saved, for each animation run:
```
python character/video_sprites/video_to_spritesheet.py \
  character/video_sprites/<anim>.mp4 \
  character/video_sprites/sheets/<anim>_sheet.png \
  --frames <N> --cols <C> --key-green \
  --frames-dir character/video_sprites/frames/<anim>
```
This extracts N evenly-spaced frames, chroma-keys green → transparent, and
assembles an RGBA grid.

## Step 4 — Verify and report

For each sheet, confirm via vision: all N frames present & character fully
visible; background transparent with no green fringe; character same size +
baseline-aligned across frames (no drift/scale/warp); the action reads correctly.
**Re-roll any clip that drifted** (re-run that single grok job, then re-slice).

Then report a table: file, frames, grid, frame size — plus Godot import hints:
`Sprite2D` with `hframes`/`vframes` per the grid (e.g. walk → hframes 4 / vframes
2; hurt → hframes 4 / vframes 1); suggested FPS (walk 10, run 14, jump 8, shoot
12, hurt 8); flip H for left-facing.
