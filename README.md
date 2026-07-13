# 2D Side-Scrolling Zombie Game — Character Art Pack

Character art and sprite sheets for **Aria**, the player protagonist, plus a
zombie enemy. Generated from `character/Gemini_Generated_Image_.png` using the
**Google Antigravity CLI (`agy`)** (Gemini 3.5 Flash image generation) — the
`gemini` CLI's free tier was deprecated and now routes here.

---

## Deliverables

### Character sheet
- `character/aria_character_sheet.md` — full written design doc: appearance,
  colors (with hex palette), clothing, weapons, art direction, animation
  breakdown, combat/gameplay hooks, and Godot slicing notes.
- `character/aria_reference_sheet.png` — visual reference sheet: title,
  front/side/back turnaround, color swatches, and detail callouts (handgun +
  bag). Consistent anime style.

### Sprite sheets (character/sprites/)
Green-screen originals + ready-to-use transparent versions in
`character/sprites/transparent/` (alpha already keyed).

| File              | Frames | Layout        | Animation                                    |
| ----------------- | ------ | ------------- | -------------------------------------------- |
| `aria_idle.png`   | 6      | 1×6, 1376×768 | Idle breathing (3/4, facing right)           |
| `aria_walk.png`   | 8      | 1×8, 1376×768 | Walk cycle (side, right)                     |
| `aria_run.png`    | 8      | 1×8, 2752×369 | Run cycle (side, right)                      |
| `aria_attack.png` | 6      | 1×6, 1376×768 | Quick-draw handgun: draw→aim→fire→lower      |
| `aria_jump.png`   | 6      | 1×6, 1376×768 | Jump: crouch→launch→apex→fall→land→recover   |
| `aria_hurt.png`   | 4      | 1×4, 1376×768 | Hurt/hit reaction                            |
| `zombie_walk.png` | 8      | 2×4, 1376×768 | Enemy zombie shamble (side, right)           |

All Aria sheets share the same character design (silver pigtails, purple eyes,
white shirt, black pleated skirt, black heels, silver crossbody bag, holstered
silver handgun). Backgrounds are pure chroma-key green `#00FF00`.

### Tooling
- `character/sprites/make_transparent.py` — re-key the green-screen originals
  to transparent PNGs (numpy + Pillow). Adjust thresholds here if needed; the
  zombie's muted green-gray skin is deliberately preserved by keying only
  bright saturated green.

---

## Using in Godot 4.x

1. Copy the files from `character/sprites/transparent/` into your Godot project
   (e.g. `res://assets/sprites/`).
2. **Sprite2D (static pose):** add a `Sprite2D`, assign a sheet, set
   `hframes` and `vframes` per the Layout table (e.g. walk → hframes `8`,
   vframes `1`; zombie → hframes `4`, vframes `2`).
3. **AnimatedSprite2D:** create a `SpriteFrames` resource, use the
   "Select Frames from Sprite Sheet" tool with the same grid to slice each
   animation. Suggested FPS: idle 6, walk 10, run 14, attack 12, jump 8,
   hurt 8, zombie 6.
4. Face-left variants: check "Flip H" on the Sprite2D (sheets face right by
   default).

> Generated images are ~1024–2752px wide. Downscale per frame to your target
> play resolution (e.g. a 64–96px-tall character) for crisp in-game pixels.

---

## How it was made (reproducibility)

The Antigravity CLI (`agy`) is the supported free-tier path for Gemini. Key
invocation pattern (prompt is the **value** of `-p`, not a positional arg):

```bash
agy --dangerously-skip-permissions --print-timeout 410s -p "<prompt telling it to read the reference image, generate a sprite sheet, and save to an absolute PNG path>"
```

- Each generation reads `character/Gemini_Generated_Image_.png` for visual
  consistency, then writes the output PNG to the requested path.
- Runs are independent, so multiple sheets can be generated in parallel.
- `agy models` lists available models; the configured default is
  `Gemini 3.5 Flash (High)`.

See `character/aria_character_sheet.md` for the full design spec used to drive
generation.

---

*Generated 2026-07-11.*
