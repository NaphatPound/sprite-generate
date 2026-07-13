// Configuration for the Sprite Studio viewer.
// Sheets are discovered automatically from the project output folder.
const CONFIG = {
  project: "template-2d-side-scrolling-zombie",
  blurb: "อัปโหลดภาพ สร้างวิดีโอ และแปลงเป็นสไปรต์ชีต",

  sheetsDir: "../character/video_sprites/sheets/",
  charDir: "../character/",

  fps: { idle: 6, walk: 10, run: 14, jump: 8, shoot: 12, attack: 12, hurt: 8, death: 10, dash: 14, crouch: 6 },
  fpsDefault: 10,
  animOrder: ["idle", "walk", "run", "jump", "shoot", "attack", "hurt", "death", "dash", "crouch"],

  charEmoji: { aria: "🧝‍♀️", zombie: "🧟" },
  refPatterns: [/_side_right\.png$/i, /transparent\.png$/i, /reference/i, /Gemini_Generated/i],
};

window.CONFIG = CONFIG;
