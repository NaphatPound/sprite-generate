# Character Sheet — Aria

**Project:** 2D Side-Scrolling Zombie Survival Game
**Character:** Aria
**Role:** Player protagonist ("Elegant Survivor" archetype)
**Reference Image:** `character/Gemini_Generated_Image_.png`

---

## 1. Concept

Aria is a young adult survivor in a zombie apocalypse — stylish, intelligent,
and resourceful. Her design balances femininity (silver pigtails, heels) with
toughness (firearm, tactical knife), making her memorable and readable at
game-sprite scale. She favors precision and strategy over brute force: calm
under pressure, a little mischievous.

**Personality vibe:** Calm, alert, playful even in dire situations.

---

## 2. Appearance

| Feature        | Detail                                                                   |
| -------------- | ------------------------------------------------------------------------ |
| Age            | Late teens / early 20s                                                   |
| Build          | Slender, athletic, ~5'6" (1.68 m)                                        |
| Hair           | Long, wavy **silver** (lavender highlights), two high pigtails to lower back; loose strands framing face; metallic sheen |
| Eyes           | Large almond-shaped, deep **iridescent purple** with gold flecks; subtle ethereal glow |
| Skin           | Pale peach, warm undertone, faint blush                                  |
| Face           | Heart-shaped, high cheekbones, small nose, subtle confident smile        |
| Lips           | Full, natural pink, glossy                                               |

---

## 3. Clothing

- **Top:** Short-sleeved white button-down shirt (cotton), single chest pocket, collar unbuttoned at top, sleeves rolled to elbows.
- **Skirt:** High-waisted black pleated mini-skirt (knee-length), slight sheen (faux-leather/durable fabric), tight waistband.
- **Shoes:** Black stiletto heels (3"), pointed toe, glossy finish.
- **Bag:** Small silver crossbody satchel (rectangular, magnetic clasp) on left shoulder, resting at hip.

### Color Palette (reference for sprites)

| Swatch        | Hex (approx)  | Use                      |
| ------------- | ------------- | ------------------------ |
| Silver hair   | `#C8CBD0`     | Hair, highlights         |
| Lavender      | `#B9A8D8`     | Hair highlights          |
| Purple eye    | `#6A4E9B`     | Eyes                     |
| Gold fleck    | `#E8C36A`     | Eye accents              |
| Skin          | `#F3D2BE`     | Skin                     |
| White shirt   | `#F5F5F2`     | Shirt                    |
| Black skirt   | `#1C1C22`     | Skirt, shoes, knife      |
| Silver metal  | `#BFC4CC`     | Gun, bag clasp, earrings |

---

## 4. Weapons & Accessories

- **Primary — Handgun:** Compact silver 9mm-style pistol, sleek futuristic/minimalist design, holstered at right hip.
- **Secondary — Tactical knife:** Small black serrated knife, rubberized grip, hidden sheath at left ankle (revealed on kick/crouch).
- **Earrings:** Small silver studs (no dangles — practical for movement).
- **Hair ties:** Thin silver bands securing each pigtail.

---

## 5. Art Direction (for sprite generation)

- **Style:** Anime-inspired, modern clean twist, suitable for 2D side-scroller.
- **Line work:** Crisp thin black outlines for clarity at small scale.
- **Shading:** Soft gradient-based, minimal cel-shading — depth without clutter.
- **Palette:** Muted yet vibrant — pastels (silver/lavender) + bold black/white contrast.
- **Readability:** Strong silhouette; pigtails and silver hair are the key identifying features at sprite scale.
- **Facing:** Default faces **right** (direction of travel in side-scroller).
- **View:** Side profile for run/walk cycles; 3/4 for idle/attack poses.

---

## 6. Animation Breakdown (sprite deliverables)

All sprite sheets are generated facing right on a chroma-key green background.
Green-screen originals live in `character/sprites/`; ready-to-use **transparent
(alpha-keyed) PNGs** live in `character/sprites/transparent/` (no background
removal needed). Dimensions verified below.

| Animation   | File                  | Frames | Layout        | Notes                                                            |
| ----------- | --------------------- | ------ | ------------- | ---------------------------------------------------------------- |
| Idle        | `aria_idle.png`       | 6      | 1×6, 1376×768 | 3/4 facing right; weight shift, pigtail sway, blink, breathing.  |
| Walk        | `aria_walk.png`       | 8      | 1×8, 1376×768 | Side view right; heels click, skirt flares, pigtails bounce.     |
| Run         | `aria_run.png`        | 8      | 1×8, 2752×369 | Side view right; leaned-forward sprint, pigtails trail back.     |
| Attack      | `aria_attack.png`     | 6      | 1×6, 1376×768 | Side view right; draw → aim → fire (muzzle flash f5) → lower.    |
| Jump        | `aria_jump.png`       | 6      | 1×6, 1376×768 | Side view right; crouch → launch → apex → fall → land → recover. |
| Hurt        | `aria_hurt.png`       | 4      | 1×4, 1376×768 | Side view right; hit impact, white flash, stagger, recover.      |
| Zombie walk | `zombie_walk.png`     | 8      | 2×4, 1376×768 | Enemy; side view right; shambling limp, reaching arm.            |

**Slicing note for Godot:** Use the transparent PNGs in
`character/sprites/transparent/`. Import as a `Sprite2D` and set `hframes` /
`vframes` to the Layout above (e.g. walk → hframes 8, vframes 1; zombie →
hframes 4, vframes 2). Frame size = width / hframes × height / vframes. For an
`AnimatedSprite2D`, slice the same grid into a `SpriteFrames` resource and set
the per-animation FPS (suggested: idle 6, walk 10, run 14, attack 12, jump 8,
hurt 8, zombie 6). The green-screen originals are retained for re-keying with
different thresholds via `character/sprites/make_transparent.py`.

---

## 7. Combat & Gameplay Notes (design hooks)

- **Ranged:** Quick-draw pistol — short range, fast fire rate, limited ammo (bag holds spare mags).
- **Melee:** Ankle knife on crouch-kick — close-range stagger/stun, no ammo cost.
- **Mobility:** Heels surprisingly practical; nimble dodge/roll. Skirt + pigtails give strong motion readability.
- **Bag:** Holds ammo + first aid — diegetic inventory anchor.

---

## 8. Technical

- **Engine target:** Godot 4.x (2D).
- **Reference dimensions:** Generated images are ~1024×1024; sprite strips are wide horizontal. Downscale per frame to target play resolution (e.g. 64–96px tall character).
- **Generation tool:** Google Antigravity CLI (`agy`) using Gemini 3.5 Flash image generation, prompted from this sheet + the reference image.

---

*Generated 2026-07-11. Reference image: `character/Gemini_Generated_Image_.png`.*
