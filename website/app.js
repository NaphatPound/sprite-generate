// Sprite Studio — auto-discovering viewer + player + node graph.
// Animations are discovered at load time by scanning the sheets folder via the
// http.server directory listing. No manual manifest edits needed.

const $ = (id) => document.getElementById(id);

/* ---------------- image cache ---------------- */
const imgCache = {};
function getImg(src) {
  if (!imgCache[src]) { const i = new Image(); i.src = src; imgCache[src] = i; }
  return imgCache[src];
}
function pruneImageCache(database) {
  const active = new Set(database.characters.flatMap((character) => character.animations.map((animation) => animation.src)));
  Object.keys(imgCache).forEach((src) => { if (!active.has(src)) delete imgCache[src]; });
}

/* ---------------- animation engine ---------------- */
const Anims = [];
let lastT = performance.now();
function rafLoop(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  for (const a of Anims) if (a.enabled) { a.tick(dt); a.render(); }
  requestAnimationFrame(rafLoop);
}
requestAnimationFrame(rafLoop);

// `sheet` is any object with {src, frames, cols, rows}
function createAnim(canvas, sheet, opts = {}) {
  const a = {
    canvas, ctx: canvas.getContext("2d"), sheet,
    img: getImg(sheet.src),
    fps: opts.fps || 10, frame: 0, acc: 0,
    playing: opts.playing !== false, loop: opts.loop !== false,
    enabled: true, mode: opts.mode || "frame", style: opts.style || "preview",
    onChange: opts.onChange || null, _bw: 0, _renderKey: null,
    onPlayStateChange: opts.onPlayStateChange || null,
    tick(dt) {
      if (!this.playing || !this.img || !this.img.naturalWidth) return;
      const wasPlaying = this.playing;
      this.acc += dt;
      const spf = 1 / this.fps;
      while (this.acc >= spf) {
        this.acc -= spf;
        let n = this.frame + 1;
        if (n >= this.sheet.frames) { if (this.loop) n = 0; else { n = this.sheet.frames - 1; this.playing = false; } }
        this.frame = n;
      }
      if (wasPlaying !== this.playing && this.onPlayStateChange) this.onPlayStateChange(this.playing);
    },
    render() {
      const img = this.img; if (!img || !img.naturalWidth) return;
      const renderKey = `${this.sheet.src}|${this.frame}|${this.mode}|${img.naturalWidth}x${img.naturalHeight}`;
      if (this._renderKey === renderKey) return;
      const sw = img.naturalWidth, sh = img.naturalHeight;
      const fw = sw / this.sheet.cols, fh = sh / this.sheet.rows;
      const c = this.canvas, x = this.ctx;
      const col = this.frame % this.sheet.cols, row = Math.floor(this.frame / this.sheet.cols);
      if (this.style === "stage") {
        if (this.mode === "sheet") {
          if (c.width !== Math.round(sw) || c.height !== Math.round(sh)) { c.width = Math.round(sw); c.height = Math.round(sh); }
          x.clearRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
          x.strokeStyle = "rgba(139,122,216,.95)"; x.lineWidth = Math.max(2, Math.min(fw, fh) * 0.03);
          x.strokeRect(col * fw, row * fh, fw, fh);
        } else {
          const W = Math.round(fw), H = Math.round(fh);
          if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
          x.clearRect(0, 0, W, H);
          x.drawImage(img, col * fw, row * fh, fw, fh, 0, 0, W, H);
        }
        if (c.width !== this._bw) { this._bw = c.width; updateStageDisplay(); }
      } else {
        const W = c.width, H = c.height; x.clearRect(0, 0, W, H);
        const s = Math.min(W / fw, H / fh), dw = fw * s, dh = fh * s;
        x.drawImage(img, col * fw, row * fh, fw, fh, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
      this._renderKey = renderKey;
      if (this.onChange) this.onChange(this.frame);
    },
    setFrame(f) { const n = this.sheet.frames; this.frame = ((f % n) + n) % n; this.acc = 0; },
    dispose() { this.enabled = false; const i = Anims.indexOf(this); if (i >= 0) Anims.splice(i, 1); },
  };
  Anims.push(a);
  return a;
}

/* ---------------- discovery ---------------- */
let discoveryVersion = 0;
async function listPngs(dirUrl) {
  const res = await fetch(dirUrl);
  if (!res.ok) throw new Error(`Could not list ${dirUrl} (HTTP ${res.status})`);
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll("a")]
    .map((a) => a.getAttribute("href"))
    .filter((h) => h && /\.png$/i.test(h))
    .map((h) => decodeURIComponent(h.split("/").pop()));
}
function titleCase(w) { return w ? w.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : w; }
function prettifyChar(id) { return id.split("_").map(titleCase).join(" "); }
function charEmoji(id) { for (const k in CONFIG.charEmoji) if (id.startsWith(k)) return CONFIG.charEmoji[k]; return "👤"; }
function orderAnims(anims) {
  const idx = (a) => { const i = CONFIG.animOrder.indexOf(a.anim); return i < 0 ? 99 : i; };
  return [...anims].sort((a, b) => idx(a) - idx(b) || a.anim.localeCompare(b.anim));
}
function autoLayout(anims) {
  const pos = {}, perRow = anims.length > 42 ? 7 : anims.length > 18 ? 5 : anims.length > 8 ? 4 : 3, cw = 195, ch = 195, x0 = 130, y0 = 70;
  anims.forEach((a, i) => { pos[a.anim] = { x: x0 + (i % perRow) * cw, y: y0 + Math.floor(i / perRow) * ch }; });
  return pos;
}
function autoEdges(anims) {
  const has = (x) => anims.some((a) => a.anim === x), e = [];
  if (has("idle") && has("walk")) e.push(["idle", "walk", "move"], ["walk", "idle", "stop"]);
  if (has("walk") && has("run")) e.push(["walk", "run", "sprint"], ["run", "walk", "slow"]);
  if (has("run") && has("idle")) e.push(["run", "idle", "stop"]);
  for (const atk of ["attack", "shoot"]) {
    if (has("idle") && has(atk)) e.push(["idle", atk, "fire"], [atk, "idle", "done"]);
    if (has("walk") && has(atk)) e.push(["walk", atk, "fire"]);
  }
  if (has("jump")) e.push(["idle", "jump", "jump"], ["walk", "jump", "jump"], ["jump", "idle", "land"]);
  if (has("hurt")) { ["idle", "walk", "run"].forEach((s) => { if (has(s)) e.push([s, "hurt", "hit"]); }); if (has("idle")) e.push(["hurt", "idle", "recover"]); }
  return e;
}
async function discover() {
  const version = ++discoveryVersion;
  const files = await listPngs(CONFIG.sheetsDir);
  const byChar = new Map();
  for (const f of files) {
    const m = f.match(/^(.+)_(\d+)_(\d+)x(\d+)_sheet\.png$/i);
    if (!m) continue;
    const stem = m[1], frames = +m[2], cols = +m[3], rows = +m[4];
    const ci = stem.lastIndexOf("_");
    const charId = stem.slice(0, ci), anim = stem.slice(ci + 1);
    const a = { stem, charId, anim, name: titleCase(anim), src: CONFIG.sheetsDir + f + "?v=" + version, frames, cols, rows, fps: CONFIG.fps[anim] ?? CONFIG.fpsDefault };
    if (!byChar.has(charId)) byChar.set(charId, new Map());
    // Keep the UI stable even if an interrupted import temporarily leaves two
    // grid variants for the same character/animation stem.
    byChar.get(charId).set(stem, a);
  }
  const characters = [...byChar.entries()].map(([id, animationMap]) => {
    const anims = [...animationMap.values()];
    const ordered = orderAnims(anims);
    return {
      id, name: prettifyChar(id), emoji: charEmoji(id),
      animations: ordered, nodes: autoLayout(ordered), edges: autoEdges(anims),
    };
  });
  characters.sort((a, b) => (a.id === "aria" ? -1 : b.id === "aria" ? 1 : a.id.localeCompare(b.id)));
  let refs = [];
  try {
    const all = await listPngs(CONFIG.charDir);
    refs = all.filter((f) => CONFIG.refPatterns.some((re) => re.test(f)))
      .map((f) => ({ name: prettifyRef(f), src: CONFIG.charDir + f }));
  } catch (e) {}
  return { characters, refs };
}
function prettifyRef(f) {
  return f.replace(/\.png$/i, "").replace(/_/g, " ").replace(/\bGemini Generated Image\b/i, "Aria (original input)");
}

/* ---------------- state ---------------- */
let DB = { characters: [], refs: [] };
const state = { charId: null, view: "gallery", animStem: null, bg: "checker", zoom: 100 };
const curChar = () => DB.characters.find((c) => c.id === state.charId);
const curAnim = () => curChar()?.animations.find((a) => a.stem === state.animStem);

let stage = null, sidebarAnims = [], nodeEls = {}, graphAnims = {}, graphNodes = {};
let graphTransform = { x: 40, y: 40, scale: 1 };
let connectMode = false, connectSource = null, didDrag = false;
let selectedGraphNode = null;
let refreshQueue = Promise.resolve();

/* ---------------- helpers ---------------- */
function setStatus(t) { $("statusBar").textContent = t; }
function chip(v, k) { return `<span class="chip"><b>${v}</b> ${k}</span>`; }
function activeSeg(container, pred) { [...container.children].forEach((b) => b.classList.toggle("active", pred(b))); }
function updateStageDisplay() { $("stage").style.width = ($("stage").width * state.zoom) / 100 + "px"; }
function setPlayerEnabled(enabled) {
  ["playBtn", "prevBtn", "nextBtn", "frameScrub", "fpsScrub", "zoomScrub", "loopChk", "gridChk", "frameStudioBtn"]
    .forEach((id) => { $(id).disabled = !enabled; });
}
function showEmptyState(message = "ยังไม่มีสไปรต์ชีต") {
  sidebarAnims.forEach((animation) => animation.dispose()); sidebarAnims = [];
  Object.values(graphAnims).forEach((animation) => animation.dispose()); graphAnims = {};
  if (stage) { stage.dispose(); stage = null; }
  state.charId = null; state.animStem = null;
  $("animList").innerHTML = "<div class='muted' style='padding:12px;font-size:12px'>ยังไม่มีแอนิเมชัน</div>";
  $("nodes").innerHTML = ""; $("edges").innerHTML = "";
  nodeEls = {}; graphNodes = {};
  selectedGraphNode = null; $("graphNodeTools").hidden = true;
  const canvas = $("stage");
  canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  $("playerTitle").textContent = "—"; $("playerPath").textContent = ""; $("playerMeta").textContent = "";
  $("frameLabel").textContent = "0/0";
  setPlayerEnabled(false); setStatus(message);
}

/* ---------------- top bar ---------------- */
function buildCharSelect() {
  const sel = $("charSelect");
  sel.innerHTML = "";
  DB.characters.forEach((c) => {
    const o = document.createElement("option");
    o.value = c.id;
    o.textContent = `${c.emoji} ${c.name}  (${c.animations.length})`;
    sel.append(o);
  });
  sel.value = state.charId;
}
function buildRefs() {
  const el = $("refList"); el.innerHTML = "";
  if (!DB.refs.length) { el.innerHTML = `<span class="muted" style="font-size:12px">none</span>`; return; }
  DB.refs.forEach((r) => {
    const a = document.createElement("a");
    a.className = "ref-item"; a.href = r.src; a.target = "_blank";
    a.textContent = r.name; a.title = r.src;
    el.append(a);
  });
}

/* ---------------- sidebar ---------------- */
function buildAnimList() {
  sidebarAnims.forEach((a) => a.dispose()); sidebarAnims = [];
  const ch = curChar(); if (!ch) return;
  const list = $("animList"); list.innerHTML = "";
  ch.animations.forEach((a) => {
    const el = document.createElement("div");
    el.className = "anim-item"; el.dataset.stem = a.stem;
    const cv = document.createElement("canvas"); cv.width = 80; cv.height = 80;
    const info = document.createElement("div");
    info.innerHTML = `<div class="lbl">${a.name}</div><div class="sub">${a.frames}f · ${a.fps}fps</div>`;
    el.append(cv, info); el.onclick = () => selectAnim(a.stem);
    list.append(el);
    const an = createAnim(cv, a, { fps: a.fps, style: "preview" });
    sidebarAnims.push(an);
  });
  highlightAnim();
}
function highlightAnim() {
  document.querySelectorAll(".anim-item").forEach((el) => el.classList.toggle("active", el.dataset.stem === state.animStem));
}

/* ---------------- stage ---------------- */
function selectAnim(stem) {
  const ch = curChar();
  const a = ch?.animations.find((animation) => animation.stem === stem);
  if (!a) return false;
  state.animStem = stem;
  if (!stage) stage = createAnim($("stage"), a, {
    fps: a.fps, style: "stage", onChange: onStageFrame, onPlayStateChange: setPlayLabel,
  });
  else { stage.sheet = a; stage.img = getImg(a.src); stage.fps = a.fps; stage.mode = $("gridChk").checked ? "sheet" : "frame"; stage.frame = 0; stage.acc = 0; stage.playing = true; stage._bw = 0; }
  $("playerTitle").textContent = `${curChar().name} — ${a.name}`;
  $("playerPath").textContent = a.src.replace(/^(\.\.\/)+/, "").split("?")[0];
  $("playerMeta").innerHTML = [chip(a.frames, "frames"), chip(`${a.cols}×${a.rows}`, "grid"), chip(a.fps, "fps")].join("");
  $("fpsScrub").value = a.fps; $("fpsLabel").textContent = a.fps;
  stage.fps = a.fps;
  $("frameScrub").max = a.frames - 1; $("frameScrub").value = 0;
  updateFrameLabel(); setPlayLabel(); highlightAnim(); focusNode(a.anim);
  setStatus(`Loaded ${curChar().name} / ${a.name} (${a.frames} frames, ${a.cols}×${a.rows})`);
  return true;
}
function onStageFrame(f) { if (document.activeElement !== $("frameScrub")) $("frameScrub").value = f; updateFrameLabel(); }
function updateFrameLabel() { if (stage) $("frameLabel").textContent = `${stage.frame + 1}/${stage.sheet.frames}`; }
function setPlayLabel() { if (stage) $("playBtn").textContent = stage.playing ? "⏸ Pause" : "▶ Play"; }

/* ---------------- controls ---------------- */
function setView(view) {
  if (view !== "gallery" && view !== "graph") return;
  state.view = view;
  activeSeg($("viewToggle"), (button) => button.dataset.view === view);
  $("galleryView").classList.toggle("active", view === "gallery");
  $("graphView").classList.toggle("active", view === "graph");
  if (stage) stage.enabled = view === "gallery";
  sidebarAnims.forEach((animation) => { animation.enabled = view === "gallery"; });
  Object.values(graphAnims).forEach((animation) => { animation.enabled = view === "graph"; });
  if (view === "graph") {
    updateGraphNodeTools();
    setTimeout(fitGraph, 30);
  } else {
    $("graphNodeTools").hidden = true;
  }
}

function wireControls() {
  $("charSelect").onchange = (e) => selectChar(e.target.value);
  $("playBtn").onclick = () => { if (!stage) return; stage.playing = !stage.playing; setPlayLabel(); };
  $("prevBtn").onclick = () => { if (!stage) return; stage.setFrame(stage.frame - 1); stage.playing = false; setPlayLabel(); };
  $("nextBtn").onclick = () => { if (!stage) return; stage.setFrame(stage.frame + 1); stage.playing = false; setPlayLabel(); };
  $("frameScrub").oninput = (e) => { if (!stage) return; stage.setFrame(+e.target.value); stage.playing = false; setPlayLabel(); };
  $("fpsScrub").oninput = (e) => { if (!stage) return; stage.fps = +e.target.value; $("fpsLabel").textContent = e.target.value; };
  $("zoomScrub").oninput = (e) => { if (!stage) return; state.zoom = +e.target.value; $("zoomLabel").textContent = state.zoom + "%"; updateStageDisplay(); };
  $("loopChk").onchange = (e) => { if (!stage) return; stage.loop = e.target.checked; if (e.target.checked && !stage.playing) { stage.playing = true; setPlayLabel(); } };
  $("gridChk").onchange = (e) => { if (!stage) return; stage.mode = e.target.checked ? "sheet" : "frame"; stage._bw = 0; };
  $("bgToggle").addEventListener("click", (e) => {
    const b = e.target.dataset.bg; if (!b) return;
    state.bg = b; $("canvasWrap").className = "canvas-wrap bg-" + b;
    activeSeg(e.currentTarget, (x) => x.dataset.bg === b);
  });
  $("viewToggle").addEventListener("click", (e) => {
    const v = e.target.dataset.view; if (!v) return;
    setView(v);
  });
}

/* ---------------- node graph ---------------- */
function buildGraph() {
  const ch = curChar(); if (!ch) return;
  Object.values(graphAnims).forEach((a) => a.dispose());
  connectMode = false; connectSource = null;
  $("connectMode").textContent = "🔗 เชื่อม (ปิด)";
  $("graphScroll").classList.remove("connecting");
  $("nodes").innerHTML = ""; nodeEls = {}; graphAnims = {};
  graphNodes = JSON.parse(JSON.stringify(ch.nodes));
  ch.animations.forEach((a) => {
    const el = document.createElement("div");
    el.className = "node"; el.dataset.id = a.anim;
    el.innerHTML = `<div class="preview"><canvas width="116" height="104"></canvas></div><div class="name">${a.name}</div>`;
    placeNode(el, a.anim); $("nodes").append(el); nodeEls[a.anim] = el;
    graphAnims[a.anim] = createAnim(el.querySelector("canvas"), a, {
      fps: a.fps,
      style: "preview",
      onChange: () => syncGraphNodePlayback(a.anim),
      onPlayStateChange: () => syncGraphNodePlayback(a.anim),
    });
    graphAnims[a.anim].enabled = state.view === "graph";
    attachNodeDrag(el, a.anim);
    el.addEventListener("click", () => {
      if (didDrag) return;
      if (connectMode) handleConnect(a.anim); else selectGraphNode(a.anim, true);
    });
  });
  redrawEdges(); focusNode(curAnim()?.anim);
}
function placeNode(el, id) { el.style.transform = `translate3d(${graphNodes[id].x}px, ${graphNodes[id].y}px, 0)`; }
function nodeCenter(id) { const n = graphNodes[id]; return { x: n.x + 65, y: n.y + 70 }; }
function edgeGeometry(from, to) {
  const a = nodeCenter(from), b = nodeCenter(to);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, trim = 64;
  const ax = a.x + (dx / len) * trim, ay = a.y + (dy / len) * trim;
  const bx = b.x - (dx / len) * trim, by = b.y - (dy / len) * trim, mx = (ax + bx) / 2;
  return { path: `M ${ax} ${ay} C ${mx} ${ay}, ${mx} ${by}, ${bx} ${by}`, x: mx, y: (ay + by) / 2 - 6 };
}
function updateEdgePositions() {
  const svg = $("edges");
  svg.querySelectorAll(".edge-path").forEach((path) => {
    if (!graphNodes[path.dataset.from] || !graphNodes[path.dataset.to]) return;
    path.setAttribute("d", edgeGeometry(path.dataset.from, path.dataset.to).path);
  });
  svg.querySelectorAll(".edge-label").forEach((label) => {
    if (!graphNodes[label.dataset.from] || !graphNodes[label.dataset.to]) return;
    const geometry = edgeGeometry(label.dataset.from, label.dataset.to);
    label.setAttribute("x", geometry.x); label.setAttribute("y", geometry.y);
  });
}
function redrawEdges() {
  const svg = $("edges"); const ch = curChar(); if (!ch) return;
  let inner = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4a5163"/></marker></defs>`;
  const parts = [];
  ch.edges.forEach(([from, to, label]) => {
    if (!graphNodes[from] || !graphNodes[to]) return;
    const geometry = edgeGeometry(from, to);
    parts.push(`<path class="edge-path" d="${geometry.path}" marker-end="url(#arrow)" data-from="${from}" data-to="${to}"></path>`);
    parts.push(`<text class="edge-label" x="${geometry.x}" y="${geometry.y}" text-anchor="middle" data-from="${from}" data-to="${to}">${label}</text>`);
  });
  svg.innerHTML = inner + parts.join("");
  svg.querySelectorAll(".edge-path").forEach((p) => p.addEventListener("click", (e) => { if (e.shiftKey) removeEdge(p.dataset.from, p.dataset.to); }));
}
function attachNodeDrag(el, id) {
  el.addEventListener("pointerdown", (e) => {
    if (connectMode || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); didDrag = false; focusNode(id);
    const sx = e.clientX, sy = e.clientY, ox = graphNodes[id].x, oy = graphNodes[id].y;
    let nextX = ox, nextY = oy, motionFrame = 0;
    el.setPointerCapture(e.pointerId); el.classList.add("dragging");
    const flushMove = () => {
      motionFrame = 0;
      graphNodes[id].x = nextX; graphNodes[id].y = nextY;
      placeNode(el, id); updateEdgePositions();
    };
    const move = (ev) => {
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) didDrag = true;
      nextX = ox + (ev.clientX - sx) / graphTransform.scale;
      nextY = oy + (ev.clientY - sy) / graphTransform.scale;
      if (!motionFrame) motionFrame = requestAnimationFrame(flushMove);
    };
    const up = () => {
      if (motionFrame) { cancelAnimationFrame(motionFrame); flushMove(); }
      el.classList.remove("dragging");
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      setTimeout(() => { didDrag = false; }, 60);
    };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  });
}
function graphSheet(id) { return curChar()?.animations.find((animation) => animation.anim === id); }
function syncGraphNodePlayback(id) {
  if (id !== selectedGraphNode) return;
  const animation = graphAnims[id], sheet = graphSheet(id);
  if (!animation || !sheet) return;
  if (document.activeElement !== $("graphNodeFrame")) $("graphNodeFrame").value = animation.frame;
  $("graphNodeFrameValue").textContent = `${animation.frame + 1}/${sheet.frames}`;
  $("graphNodePlay").textContent = animation.playing ? "⏸ หยุด" : "▶ เล่น";
  $("graphNodeLoop").checked = animation.loop;
}
function updateGraphNodeTools() {
  const panel = $("graphNodeTools"), sheet = graphSheet(selectedGraphNode), animation = graphAnims[selectedGraphNode];
  const visible = state.view === "graph" && Boolean(sheet && animation);
  panel.hidden = !visible;
  if (!visible) return;
  $("graphNodeToolTitle").textContent = `${curChar().emoji} ${sheet.name}`;
  $("graphNodeToolMeta").textContent = `${sheet.frames} เฟรม · ${sheet.cols}×${sheet.rows} grid · ${animation.fps} fps`;
  $("graphNodeFrame").max = Math.max(0, sheet.frames - 1);
  $("graphNodeFps").value = animation.fps;
  $("graphNodeFpsValue").textContent = animation.fps;
  syncGraphNodePlayback(selectedGraphNode);
}
function focusNode(id) {
  selectedGraphNode = graphNodes[id] ? id : null;
  Object.entries(nodeEls).forEach(([key, el]) => el.classList.toggle("focused", key === selectedGraphNode));
  updateGraphNodeTools();
}
function selectGraphNode(id, loadStage = false) {
  const sheet = graphSheet(id); if (!sheet) return;
  focusNode(id);
  if (loadStage) selectAnim(sheet.stem);
  setStatus(`เลือกโน้ต ${sheet.name} — ใช้แถบเครื่องมือด้านล่างเพื่อเล่น ปรับเฟรม หรือทำงานต่อ`);
}
function applyTransform() { const t = graphTransform; $("graphWorld").style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.scale})`; }
function fitGraph() {
  const ns = Object.values(graphNodes); if (!ns.length) return;
  const xs = ns.map((n) => n.x), ys = ns.map((n) => n.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs) + 130, minY = Math.min(...ys), maxY = Math.max(...ys) + 150;
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const rect = $("graphScroll").getBoundingClientRect();
  const scale = Math.min(2.2, Math.max(0.35, Math.min(rect.width / w, rect.height / h) * 0.9));
  graphTransform = {
    scale,
    x: rect.width / 2 - (minX + w / 2) * scale,
    y: rect.height / 2 - (minY + h / 2) * scale,
  };
  applyTransform();
}
function handleConnect(id) {
  if (!connectSource) { connectSource = id; nodeEls[id]?.classList.add("connect-source"); setStatus(`Connect: pick a target node (source = ${id})`); }
  else { if (connectSource !== id) addEdge(connectSource, id); nodeEls[connectSource]?.classList.remove("connect-source"); connectSource = null; }
}
function addEdge(from, to) { const ch = curChar(); if (!ch.edges.some((e) => e[0] === from && e[1] === to)) { ch.edges.push([from, to, "new"]); redrawEdges(); setStatus(`Added edge ${from} → ${to}`); } }
function removeEdge(from, to) { const ch = curChar(); ch.edges = ch.edges.filter((e) => !(e[0] === from && e[1] === to)); redrawEdges(); setStatus(`Removed edge ${from} → ${to} (Shift-click)`); }
function setConnectMode(enabled, source = null) {
  if (connectSource) nodeEls[connectSource]?.classList.remove("connect-source");
  connectMode = Boolean(enabled); connectSource = connectMode ? source : null;
  if (connectSource) nodeEls[connectSource]?.classList.add("connect-source");
  $("connectMode").textContent = "🔗 เชื่อม (" + (connectMode ? "เปิด" : "ปิด") + ")";
  $("graphScroll").classList.toggle("connecting", connectMode);
  if (connectSource) setStatus(`เลือกโน้ตปลายทางที่จะเชื่อมจาก ${connectSource}`);
  else setStatus(connectMode ? "โหมดเชื่อม: เลือกโน้ตต้นทาง แล้วเลือกโน้ตปลายทาง" : "ปิดโหมดเชื่อมแล้ว");
}
function wireGraph() {
  $("resetLayout").onclick = () => { graphNodes = JSON.parse(JSON.stringify(curChar().nodes)); Object.keys(nodeEls).forEach((id) => placeNode(nodeEls[id], id)); redrawEdges(); fitGraph(); };
  $("fitGraph").onclick = fitGraph;
  $("connectMode").onclick = () => setConnectMode(!connectMode);
  $("graphNodeToolClose").onclick = () => focusNode(null);
  $("graphNodePlay").onclick = () => {
    const animation = graphAnims[selectedGraphNode]; if (!animation) return;
    animation.playing = !animation.playing; syncGraphNodePlayback(selectedGraphNode);
  };
  $("graphNodePrev").onclick = () => {
    const animation = graphAnims[selectedGraphNode]; if (!animation) return;
    animation.setFrame(animation.frame - 1); animation.playing = false; syncGraphNodePlayback(selectedGraphNode);
  };
  $("graphNodeNext").onclick = () => {
    const animation = graphAnims[selectedGraphNode]; if (!animation) return;
    animation.setFrame(animation.frame + 1); animation.playing = false; syncGraphNodePlayback(selectedGraphNode);
  };
  $("graphNodeFrame").oninput = (event) => {
    const animation = graphAnims[selectedGraphNode]; if (!animation) return;
    animation.setFrame(+event.target.value); animation.playing = false; syncGraphNodePlayback(selectedGraphNode);
  };
  $("graphNodeFps").oninput = (event) => {
    const animation = graphAnims[selectedGraphNode]; if (!animation) return;
    animation.fps = +event.target.value; $("graphNodeFpsValue").textContent = event.target.value;
    $("graphNodeToolMeta").textContent = `${graphSheet(selectedGraphNode).frames} เฟรม · ${graphSheet(selectedGraphNode).cols}×${graphSheet(selectedGraphNode).rows} grid · ${animation.fps} fps`;
  };
  $("graphNodeLoop").onchange = (event) => { const animation = graphAnims[selectedGraphNode]; if (animation) animation.loop = event.target.checked; };
  $("graphNodeOpen").onclick = () => {
    const sheet = graphSheet(selectedGraphNode); if (!sheet) return;
    selectAnim(sheet.stem); setView("gallery");
  };
  $("graphNodeStudio").onclick = () => {
    if (selectedGraphNode && window.openFrameStudio) window.openFrameStudio(state.charId, selectedGraphNode);
  };
  $("graphNodeConnect").onclick = () => { if (selectedGraphNode) setConnectMode(true, selectedGraphNode); };
  $("graphScroll").addEventListener("pointerdown", (e) => {
    if (connectMode || e.button !== 0) return;
    if (e.target !== $("graphScroll") && e.target !== $("graphWorld")) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, ox = graphTransform.x, oy = graphTransform.y;
    let nextX = ox, nextY = oy, panFrame = 0;
    $("graphScroll").classList.add("panning");
    const flushPan = () => { panFrame = 0; graphTransform.x = nextX; graphTransform.y = nextY; applyTransform(); };
    const move = (ev) => {
      nextX = ox + (ev.clientX - sx); nextY = oy + (ev.clientY - sy);
      if (!panFrame) panFrame = requestAnimationFrame(flushPan);
    };
    const up = () => {
      if (panFrame) { cancelAnimationFrame(panFrame); flushPan(); }
      $("graphScroll").classList.remove("panning");
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up);
    };
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  });
  $("graphScroll").addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = $("graphScroll").getBoundingClientRect();
    const pointerX = e.clientX - rect.left, pointerY = e.clientY - rect.top;
    const worldX = (pointerX - graphTransform.x) / graphTransform.scale;
    const worldY = (pointerY - graphTransform.y) / graphTransform.scale;
    const scale = Math.min(2.5, Math.max(0.3, graphTransform.scale * (e.deltaY < 0 ? 1.1 : 0.9)));
    graphTransform.x = pointerX - worldX * scale; graphTransform.y = pointerY - worldY * scale; graphTransform.scale = scale;
    applyTransform();
  }, { passive: false });
}

/* ---------------- char switch / rebuild ---------------- */
function selectChar(id, preferredStem = null) {
  const ch = DB.characters.find((character) => character.id === id);
  if (!ch || !ch.animations.length) {
    if (!DB.characters.length) showEmptyState();
    return false;
  }
  state.charId = id;
  $("charSelect").value = id;
  state.animStem = ch.animations.some((animation) => animation.stem === preferredStem)
    ? preferredStem : ch.animations[0].stem;
  setPlayerEnabled(true);
  buildAnimList(); buildGraph(); selectAnim(state.animStem);
  return true;
}
function refreshAll() {
  const task = refreshQueue.catch(() => {}).then(async () => {
    const discovered = await discover();
    // Capture selection after I/O so user changes made while discovery was in
    // flight are not rolled back when the result is applied.
    const previous = {
      charId: state.charId, animStem: state.animStem,
      frame: stage?.frame || 0, playing: stage?.playing !== false,
    };
    DB = discovered;
    pruneImageCache(DB);
    buildCharSelect(); buildRefs();
    if (!DB.characters.length) { showEmptyState("No sheets found in " + CONFIG.sheetsDir); return true; }
    const charId = DB.characters.some((character) => character.id === previous.charId)
      ? previous.charId : DB.characters[0].id;
    const sameAnimation = charId === previous.charId ? previous.animStem : null;
    selectChar(charId, sameAnimation);
    if (sameAnimation && state.animStem === sameAnimation && stage) {
      stage.setFrame(Math.min(previous.frame, stage.sheet.frames - 1));
      stage.playing = previous.playing;
      updateFrameLabel(); setPlayLabel();
    }
    return true;
  });
  refreshQueue = task;
  return task;
}

/* ---------------- init ---------------- */
async function init() {
  $("blurb").textContent = CONFIG.blurb;
  try {
    DB = await discover();
  } catch (e) {
    setStatus("Discovery failed: " + e.message + " — serve from the project root and ensure directory listing is on.");
    document.body.insertAdjacentHTML("afterbegin", `<div style="padding:14px;background:#3a1d1d;color:#ffb4b4">Could not scan ${CONFIG.sheetsDir}: ${e.message}.<br>Run via <code>python -m http.server</code> from the project root.</div>`);
    return;
  }
  pruneImageCache(DB);
  if (!DB.characters.length) { wireControls(); wireGraph(); showEmptyState("No sheets found in " + CONFIG.sheetsDir); return; }
  buildCharSelect(); buildRefs(); wireControls(); wireGraph();
  selectChar(DB.characters[0].id);
  setStatus(`Found ${DB.characters.length} characters, ${DB.characters.reduce((n, c) => n + c.animations.length, 0)} animations.`);
}
init();

// exposed for generate.js
window.refreshAll = refreshAll;
window.selectChar = selectChar;
window.selectAnim = selectAnim;
window.state = state;
window.getCurrentAnimation = curAnim;
