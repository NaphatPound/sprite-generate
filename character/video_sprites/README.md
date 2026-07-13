# Video → Sprite Sheets (Aria)

Animation sprite sheets generated from **video** using the **Grok Build CLI
(`grok`)**, then sliced into frames with **ffmpeg** and assembled into transparent
sprite sheets. This is the video-based counterpart to the image-based sheets in
`../sprites/`.

Source character image: `../aria_side_right.png` (3/4 side view, green screen).

## Pipeline

```
aria_side_right.png
   │  grok image_to_video  (6s clip, flat green bg, static camera, character centered)
   ▼
walk.mp4  run.mp4  jump.mp4  shoot.mp4  hurt.mp4      (464×640, 24fps, ~6s)
   │  ffmpeg  (extract N evenly-spaced frames)
   ▼
frames/<anim>/frame_00X.png
   │  chroma-key green → alpha  +  assemble grid  (video_to_spritesheet.py)
   ▼
sheets/<anim>_sheet.png   (RGBA, transparent)
```

Key prompt rules that made the video usable for sprites (not cinematic junk):
- **"flat solid bright green screen background (#00FF00), no scenery"** → keeps a
  keyable background instead of an imagined scene.
- **"static locked camera, zero camera movement, character stays centered and
  exactly the same size throughout"** → frames stay aligned on the same baseline.
- **6s duration** (Grok only allows 6s or 10s).

## Deliverables — `sheets/`

| File                       | Frames | Grid | Frame size | Character | Animation                                  |
| -------------------------- | ------ | ---- | ---------- | --------- | ------------------------------------------ |
| `aria_idle_sheet.png`      | 6      | 3×2  | 464×640    | Aria      | idle (subtle breathing, blink)             |
| `aria_walk_sheet.png`      | 8      | 4×2  | 464×640    | Aria      | walk cycle                                 |
| `aria_run_sheet.png`       | 8      | 4×2  | 464×640    | Aria      | run cycle (leaned, feet leave ground)      |
| `aria_jump_sheet.png`      | 6      | 3×2  | 464×640    | Aria      | crouch→launch→apex→descend→land→recover    |
| `aria_shoot_sheet.png`     | 6      | 3×2  | 464×640    | Aria      | draw→aim→fire (muzzle flash)→lower         |
| `aria_hurt_sheet.png`      | 4      | 4×1  | 464×640    | Aria      | neutral→flinch/stagger→recover→neutral     |
| `zombie_idle_sheet.png`    | 6      | 3×2  | 544×544    | Zombie    | idle (subtle sway)                         |
| `zombie_walk_sheet.png`    | 8      | 4×2  | 544×544    | Zombie    | shamble walk                               |
| `zombie_run_sheet.png`     | 8      | 4×2  | 544×544    | Zombie    | fast shamble run                           |
| `zombie_attack_sheet.png`  | 6      | 3×2  | 544×544    | Zombie    | lunge→swipe/bite→recoil                    |

All sheets are **RGBA with transparency** (~80% keyed out). Raw extracted frames
are in `frames/<character>_<anim>/`. Source videos are `<character>_<anim>.mp4`.

## Using in Godot 4.x

Import a sheet as a `Sprite2D`, set `hframes`/`vframes` to the Grid column above
(e.g. walk → hframes 4, vframes 2; hurt → hframes 4, vframes 1). Frame size =
464×640 — downscale to your play resolution. For `AnimatedSprite2D`, slice the
same grid into a `SpriteFrames` resource. Suggested FPS: walk 10, run 14,
jump 8, shoot 12, hurt 8. Sheets face right; flip H for left.

## Reproduce

```bash
# 1) generate one 6s video via grok (image_to_video), saving to <anim>.mp4
grok --permission-mode bypassPermissions --reasoning-effort medium -p \
  "Use your image_to_video tool ... SOURCE: <abs path to aria_side_right.png> \
   VIDEO PROMPT: ... flat solid bright green screen background (#00FF00), \
   no scenery, static locked camera, character stays centered and same size ...
   DURATION: 6 seconds. Save to <abs path>/<anim>.mp4 then reply with ONLY the path."

# 2) video -> sprite sheet (extract N frames, key green, assemble grid)
python video_to_spritesheet.py <anim>.mp4 sheets/<anim>_sheet.png \
  --frames <N> --cols <C> --key-green --frames-dir frames/<anim>
```

Requires `ffmpeg`/`ffprobe`, `numpy`, `Pillow`. Verify video tools exist first —
ask grok `image_to_video` availability (the imagine skill warns they may be absent).

## Notes / limitations

- Video-gen models can drift; re-roll a clip if a sheet comes out off-center or
  warped. The flat-green + static-camera prompt above is what reliably held.
- The walk is slightly stiff — acceptable for a stylized side-scroller.
- Jump was prompted with a vertically-tracking camera so she stays framed during
  the arc; frames still show the crouch→land pose progression.
