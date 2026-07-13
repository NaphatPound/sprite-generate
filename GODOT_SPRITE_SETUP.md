# Using the Sprite Sheets in Godot Engine (4.x)

A practical guide to importing the Aria & zombie sprite sheets into Godot and
setting up animated characters for a 2D side-scroller. All sheets are **RGBA
PNGs with transparency** — no background removal needed.

---

## 1. What you have

Two sources of sprite sheets, both transparent:

**A) Video-based (recommended — smoother motion)** — `character/video_sprites/sheets/`

| File                     | Frames | Grid (cols×rows) | Frame size | Character |
| ------------------------ | ------ | ---------------- | ---------- | --------- |
| `aria_idle_sheet.png`    | 6      | 3×2              | 464×640    | Aria      |
| `aria_walk_sheet.png`    | 8      | 4×2              | 464×640    | Aria      |
| `aria_run_sheet.png`     | 8      | 4×2              | 464×640    | Aria      |
| `aria_jump_sheet.png`    | 6      | 3×2              | 464×640    | Aria      |
| `aria_shoot_sheet.png`   | 6      | 3×2              | 464×640    | Aria      |
| `aria_hurt_sheet.png`    | 4      | 4×1              | 464×640    | Aria      |
| `zombie_idle_sheet.png`  | 6      | 3×2              | 544×544    | Zombie    |
| `zombie_walk_sheet.png`  | 8      | 4×2              | 544×544    | Zombie    |
| `zombie_run_sheet.png`   | 8      | 4×2              | 544×544    | Zombie    |
| `zombie_attack_sheet.png`| 6      | 3×2              | 544×544    | Zombie    |

**B) Image-based (alternative)** — `character/sprites/transparent/`

| File              | Frames | Grid | Frame size | Character |
| ----------------- | ------ | ---- | ---------- | --------- |
| `aria_idle.png`   | 6      | 1×6  | 229×768    | Aria      |
| `aria_walk.png`   | 8      | 1×8  | 172×768    | Aria      |
| `aria_run.png`    | 8      | 1×8  | 344×369    | Aria      |
| `aria_attack.png` | 6      | 1×6  | 229×768    | Aria      |
| `aria_jump.png`   | 6      | 1×6  | 229×768    | Aria      |
| `aria_hurt.png`   | 4      | 1×4  | 344×768    | Aria      |
| `zombie_walk.png` | 8      | 4×2  | 344×384    | Zombie    |

**Standalone single poses** (for menus / reference): `character/aria_side_right_transparent.png` (896×1200), `character/zombie_side_right_transparent.png` (1024×1024).

> Pick **one set per character** for consistency. The guide below uses the video set.

---

## 2. Copy assets into the Godot project

Create a folder in your Godot project, e.g. `res://assets/sprites/`, and copy the
transparent PNGs there (drag them into Godot's FileSystem dock, or copy on disk
then refresh). Godot imports PNGs with alpha automatically — nothing to configure
for transparency.

For crisp pixel-art scaling, select the imported PNGs → **Import** dock → set
**Filter** to `Nearest` → **Reimport**. (Optional — only if you want hard pixel
edges when scaled; leave `Linear` for smooth anime scaling.)

---

## 3. Quick single-frame display — `Sprite2D`

For a static pose or a simple single-frame sprite:

1. Add a **Sprite2D** node.
2. Drag a sheet (e.g. `aria_idle_sheet.png`) into its **Texture** slot.
3. In the inspector set **Hframes** and **Vframes** to the grid (e.g. idle = `3` / `2`).
4. Set **Frame** to pick which frame is shown (0 = first).

| Sheet                  | Hframes | Vframes |
| ---------------------- | ------- | ------- |
| aria_idle/walk...      | see col | see row |
| aria_idle_sheet        | 3       | 2       |
| aria_walk_sheet        | 4       | 2       |
| aria_run_sheet         | 4       | 2       |
| aria_jump_sheet        | 3       | 2       |
| aria_shoot_sheet       | 3       | 2       |
| aria_hurt_sheet        | 4       | 1       |
| zombie_idle_sheet      | 3       | 2       |
| zombie_walk_sheet      | 4       | 2       |
| zombie_run_sheet       | 4       | 2       |
| zombie_attack_sheet    | 3       | 2       |

For the **image-based single-row** sheets (B): Hframes = frame count, Vframes = 1
(e.g. `aria_walk.png` → Hframes `8`, Vframes `1`; `zombie_walk.png` → `4` / `2`).

---

## 4. Animated character — `AnimatedSprite2D` + `SpriteFrames` (recommended)

This is the right way to do multi-animation characters.

### Create the node + resource
1. Add an **AnimatedSprite2D** node.
2. Inspector → **Sprite Frames** → **New SpriteFrames**.
3. Click the SpriteFrames resource to open the **SpriteFrames** panel (bottom dock).

### Slice each animation from a sheet
For every animation (idle, walk, run, jump, shoot, hurt — or zombie's attack):

1. Click **Add Animation** and name it (e.g. `idle`).
2. Click **Create frames from sprite sheet** (grid icon) → pick the sheet PNG.
3. In the dialog, set **Horizontal** = Hframes and **Vertical** = Vframes (§3 table).
   The grid preview confirms the slice. Make sure the whole sheet is selected
   (**Select All**), then **Add Frames**.
4. Set the animation **FPS** (the speed field) from the table below.
5. Toggle the **loop** icon: ON for `idle`/`walk`/`run`; OFF for `jump`/`shoot`/`hurt`/`attack` (play once).

### Suggested animation names + FPS

| Animation | Aria sheet            | Zombie sheet          | FPS | Loop |
| --------- | --------------------- | --------------------- | --- | ---- |
| idle      | aria_idle_sheet       | zombie_idle_sheet     | 6   | yes  |
| walk      | aria_walk_sheet       | zombie_walk_sheet     | 10  | yes  |
| run       | aria_run_sheet        | zombie_run_sheet      | 14  | yes  |
| jump      | aria_jump_sheet       | —                     | 8   | no   |
| shoot     | aria_shoot_sheet      | —                     | 12  | no   |
| attack    | —                     | zombie_attack_sheet   | 12  | no   |
| hurt      | aria_hurt_sheet       | —                     | 8   | no   |

> Zombie has idle/walk/run/attack; Aria has idle/walk/run/jump/shoot/hurt. Map
> the names you actually have.

---

## 5. Facing direction (left/right)

All sheets face **right** by default. Flip horizontally to face left:

- Inspector → **Flip H** = on, or
- In code: `sprite.flip_h = true` (see script below).

Flip is automatic if you set it from the input direction each frame.

---

## 6. Put the origin at the feet (platformer alignment)

By default a Sprite2D/AnimatedSprite2D is **centered** on the node origin, so the
feet sit at `y = +frameHeight/2`. For a platformer you usually want the feet at
the origin (where the `CollisionShape2D` bottom is):

- Select the AnimatedSprite2D → set **Offset** → `y = -frameHeight/2`
  (e.g. Aria 464×640 → `y = -320`; Zombie 544×544 → `y = -272`).
- Keep **Offset x = 0** (centered horizontally), **Enabled = on**.

Then build your `CollisionShape2D` (Capsule/Rectangle) so its bottom is at `y = 0`.

---

## 7. Sample player controller (GDScript)

Node setup:
```
CharacterBody2D (player.gd)
├── CollisionShape2D   (bottom at y=0)
└── AnimatedSprite2D   (offset.y = -320, animations sliced per §4)
```

```gdscript
extends CharacterBody2D

@onready var sprite: AnimatedSprite2D = $AnimatedSprite2D

const SPEED := 180.0
const RUN_SPEED := 320.0
const JUMP_VELOCITY := -480.0
const GRAVITY := 1200.0

func _physics_process(delta: float) -> void:
    # gravity
    if not is_on_floor():
        velocity.y += GRAVITY * delta

    # jump
    if Input.is_action_just_pressed("ui_up") and is_on_floor():
        velocity.y = JUMP_VELOCITY
        sprite.play("jump")

    # horizontal movement (ui_left / ui_right are built-in)
    var dir := Input.get_axis("ui_left", "ui_right")
    var running := Input.is_action_pressed("ui_shift")  # optional run button
    velocity.x = dir * (RUN_SPEED if running else SPEED)
    move_and_slide()
    _update_anim(dir)

func _update_anim(dir: float) -> void:
    # face direction
    if dir < 0:
        sprite.flip_h = true
    elif dir > 0:
        sprite.flip_h = false

    # pick animation by state (don't interrupt one-shot anims)
    var a := sprite.animation
    if a in ["jump", "shoot", "hurt"] and sprite.is_playing():
        return  # let the one-shot finish

    if not is_on_floor():
        if a != "jump": sprite.play("jump")
    elif abs(velocity.x) > 1:
        sprite.play("run" if velocity.x > 200 or velocity.x < -200 else "walk")
    else:
        sprite.play("idle")

# Call to trigger the shoot animation (bind to your fire input)
func shoot() -> void:
    sprite.play("shoot")

# Call when the character takes damage
func take_damage() -> void:
    sprite.play("hurt")
```

> Uses the built-in `ui_left`/`ui_right`/`ui_up` actions so it works without
> extra input config. Add a `ui_shift` action (or remove the run toggle) as you
> like. Connect `shoot()`/`take_damage()` to your gameplay code.

---

## 8. Tips

- **Downscaling:** the sheets are large (frames 464–544px). For a 64–96px-tall
  character in-game, scale the node down (e.g. `scale = Vector2(0.15, 0.15)`) or
  pre-downscale the PNGs in an image editor. Use Nearest import if you want crisp
  pixels at small sizes.
- **Two versions exist** (video vs image) — use one set per character so the
  art style stays consistent. Video sheets animate more smoothly; image sheets
  are higher-res per frame.
- **Loop seams:** walk/run cycles should loop cleanly; if a frame looks off at
  the loop point, drop or duplicate a frame in the SpriteFrames editor.
- **Enemy (zombie):** same setup — an AnimatedSprite2D with idle/walk/run/attack,
  flip H toward the player, and play `attack` when in range.
- **SpriteFrames reuse:** you can save the `SpriteFrames` resource to a `.tres`
  file and reuse it across scenes.

---

*Generated for the `template-2d-side-scrolling-zombie` project. Assets live under `character/`.*
