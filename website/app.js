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
    onChange: opts.onChange || null, _bw: 0,
    tick(dt) {
      if (!this.playing || !this.img || !this.img.naturalWidth) return;
      this.acc += dt;
      const spf = 1 / this.fps;
      while (this.acc >= spf) {
        this.acc -= spf;
        let n = this.frame + 1;
        if (n >= this.sheet.frames) { if (this.loop) n = 0; else { n = this.sheet.frames - 1; this.playing = false; } }
        this.frame = n;
      }
    },
    render() {
      const img = this.img; if (!img || !img.naturalWidth) return;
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
      if (this.onChange) this.onChange(this.frame);
    },
    setFrame(f) { const n = this.sheet.frames; this.frame = ((f % n) + n) % n; this.acc = 0; },
    dispose() { this.enabled = false; const i = Anims.indexOf(this); if (i >= 0) Anims.splice(i, 1); },
  };
  Anims.push(a);
  return a;
}

/* ---------------- discovery ---------------- */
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
  const files = await listPngs(CONFIG.sheetsDir);
  const byChar = new Map();
  for (const f of files) {
    const m = f.match(/^(.+)_(\d+)_(\d+)x(\d+)_sheet\.png$/i);
    if (!m) continue;
    const stem = m[1], frames = +m[2], cols = +m[3], rows = +m[4];
    const ci = stem.lastIndexOf("_");
    const charId = stem.slice(0, ci), anim = stem.slice(ci + 1);
    const a = { stem, charId, anim, name: titleCase(anim), src: CONFIG.sheetsDir + f, frames, cols, rows, fps: CONFIG.fps[anim] ?? CONFIG.fpsDefault };
    if (!byChar.has(charId)) byChar.set(charId, []);
    byChar.get(charId).push(a);
  }
  const characters = [...byChar.entries()].map(([id, anims]) => ({
    id, name: prettifyChar(id), emoji: charEmoji(id),
    animations: orderAnims(anims), nodes: autoLayout(orderAnims(anims)), edges: autoEdges(anims),
  }));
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

/* ---------------- helpers ---------------- */
function setStatus(t) { $("statusBar").textContent = t; }
function chip(v, k) { return `<span class="chip"><b>${v}</b> ${k}</span>`; }
function activeSeg(container, pred) { [...container.children].forEach((b) => b.classList.toggle("active", pred(b))); }
function updateStageDisplay() { $("stage").style.width = ($("stage").width * state.zoom) / 100 + "px"; }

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
  state.animStem = stem;
  const a = curAnim(); if (!a) return;
  if (!stage) stage = createAnim($("stage"), a, { fps: a.fps, style: "stage", onChange: onStageFrame });
  else { stage.sheet = a; stage.img = getImg(a.src); stage.fps = a.fps; stage.mode = $("gridChk").checked ? "sheet" : "frame"; stage.frame = 0; stage.acc = 0; stage.playing = true; stage._bw = 0; }
  $("playerTitle").textContent = `${curChar().name} — ${a.name}`;
  $("playerPath").textContent = a.src.replace(/^(\.\.\/)+/, "");
  $("playerMeta").innerHTML = [chip(a.frames, "frames"), chip(`${a.cols}×${a.rows}`, "grid"), chip(a.fps, "fps")].join("");
  $("fpsScrub").value = a.fps; $("fpsLabel").textContent = a.fps;
  stage.fps = a.fps;
  $("frameScrub").max = a.frames - 1; $("frameScrub").value = 0;
  updateFrameLabel(); setPlayLabel(); highlightAnim(); focusNode(a.anim);
  setStatus(`Loaded ${curChar().name} / ${a.name} (${a.frames} frames, ${a.cols}×${a.rows})`);
}
function onStageFrame(f) { if (document.activeElement !== $("frameScrub")) $("frameScrub").value = f; updateFrameLabel(); }
function updateFrameLabel() { if (stage) $("frameLabel").textContent = `${stage.frame + 1}/${stage.sheet.frames}`; }
function setPlayLabel() { if (stage) $("playBtn").textContent = stage.playing ? "⏸ Pause" : "▶ Play"; }

/* ---------------- controls ---------------- */
function wireControls() {
  $("charSelect").onchange = (e) => selectChar(e.target.value);
  $("playBtn").onclick = () => { stage.playing = !stage.playing; setPlayLabel(); };
  $("prevBtn").onclick = () => { stage.setFrame(stage.frame - 1); stage.playing = false; setPlayLabel(); };
  $("nextBtn").onclick = () => { stage.setFrame(stage.frame + 1); stage.playing = false; setPlayLabel(); };
  $("frameScrub").oninput = (e) => { stage.setFrame(+e.target.value); stage.playing = false; setPlayLabel(); };
  $("fpsScrub").oninput = (e) => { stage.fps = +e.target.value; $("fpsLabel").textContent = e.target.value; };
  $("zoomScrub").oninput = (e) => { state.zoom = +e.target.value; $("zoomLabel").textContent = state.zoom + "%"; updateStageDisplay(); };
  $("loopChk").onchange = (e) => { stage.loop = e.target.checked; if (e.target.checked && !stage.playing) { stage.playing = true; setPlayLabel(); } };
  $("gridChk").onchange = (e) => { stage.mode = e.target.checked ? "sheet" : "frame"; stage._bw = 0; };
  $("bgToggle").addEventListener("click", (e) => {
    const b = e.target.dataset.bg; if (!b) return;
    state.bg = b; $("canvasWrap").className = "canvas-wrap bg-" + b;
    activeSeg(e.currentTarget, (x) => x.dataset.bg === b);
  });
  $("viewToggle").addEventListener("click", (e) => {
    const v = e.target.dataset.view; if (!v) return;
    state.view = v;
    activeSeg(e.currentTarget, (x) => x.dataset.view === v);
    $("galleryView").classList.toggle("active", v === "gallery");
    $("graphView").classList.toggle("active", v === "graph");
    if (v === "graph") setTimeout(fitGraph, 30);
  });
}

/* ---------------- node graph ---------------- */
function buildGraph() {
  const ch = curChar(); if (!ch) return;
  Object.values(graphAnims).forEach((a) => a.dispose());
  $("nodes").innerHTML = ""; nodeEls = {}; graphAnims = {};
  graphNodes = JSON.parse(JSON.stringify(ch.nodes));
  ch.animations.forEach((a) => {
    const el = document.createElement("div");
    el.className = "node"; el.dataset.id = a.anim;
    el.innerHTML = `<div class="preview"><canvas width="116" height="104"></canvas></div><div class="name">${a.name}</div>`;
    placeNode(el, a.anim); $("nodes").append(el); nodeEls[a.anim] = el;
    graphAnims[a.anim] = createAnim(el.querySelector("canvas"), a, { fps: a.fps, style: "preview" });
    attachNodeDrag(el, a.anim);
    el.addEventListener("click", () => {
      if (didDrag) return;
      if (connectMode) handleConnect(a.anim); else selectAnim(a.stem);
    });
  });
  redrawEdges(); focusNode(curAnim()?.anim);
}
function placeNode(el, id) { el.style.left = graphNodes[id].x + "px"; el.style.top = graphNodes[id].y + "px"; }
function nodeCenter(id) { const n = graphNodes[id]; return { x: n.x + 65, y: n.y + 70 }; }
function redrawEdges() {
  const svg = $("edges"); const ch = curChar(); if (!ch) return;
  let inner = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4a5163"/></marker></defs>`;
  const parts = [];
  ch.edges.forEach(([from, to, label]) => {
    if (!graphNodes[from] || !graphNodes[to]) return;
    const a = nodeCenter(from), b = nodeCenter(to);
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, trim = 64;
    const ax = a.x + (dx / len) * trim, ay = a.y + (dy / len) * trim;
    const bx = b.x - (dx / len) * trim, by = b.y - (dy / len) * trim, mx = (ax + bx) / 2;
    parts.push(`<path class="edge-path" d="M ${ax} ${ay} C ${mx} ${ay}, ${mx} ${by}, ${bx} ${by}" marker-end="url(#arrow)" data-from="${from}" data-to="${to}"></path>`);
    parts.push(`<text class="edge-label" x="${mx}" y="${(ay + by) / 2 - 6}" text-anchor="middle">${label}</text>`);
  });
  svg.innerHTML = inner + parts.join("");
  svg.querySelectorAll(".edge-path").forEach((p) => p.addEventListener("click", (e) => { if (e.shiftKey) removeEdge(p.dataset.from, p.dataset.to); }));
}
function attachNodeDrag(el, id) {
  el.addEventListener("pointerdown", (e) => {
    if (connectMode) return; e.stopPropagation(); didDrag = false;
    const sx = e.clientX, sy = e.clientY, ox = graphNodes[id].x, oy = graphNodes[id].y;
    el.setPointerCapture(e.pointerId); el.classList.add("dragging");
    const move = (ev) => {
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) didDrag = true;
      graphNodes[id].x = ox + (ev.clientX - sx) / graphTransform.scale;
      graphNodes[id].y = oy + (ev.clientY - sy) / graphTransform.scale;
      placeNode(el, id); redrawEdges();
    };
    const up = (ev) => { el.classList.remove("dragging"); el.releasePointerCapture(e.pointerId); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); setTimeout(() => { didDrag = false; }, 60); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
  });
}
function focusNode(id) { Object.entries(nodeEls).forEach(([k, el]) => el.classList.toggle("focused", k === id)); }
function applyTransform() { const t = graphTransform; $("graphWorld").style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.scale})`; }
function fitGraph() {
  const ns = Object.values(graphNodes); if (!ns.length) return;
  const xs = ns.map((n) => n.x), ys = ns.map((n) => n.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs) + 130, minY = Math.min(...ys), maxY = Math.max(...ys) + 150;
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const rect = $("graphScroll").getBoundingClientRect();
  const scale = Math.min(2.2, Math.max(0.35, Math.min(rect.width / w, rect.height / h) * 0.9));
  graphTransform = { scale, x: rect.width / 2 - (minX + w / 2) * scale, y: 40 - minY * scale };
  applyTransform();
}
function handleConnect(id) {
  if (!connectSource) { connectSource = id; nodeEls[id]?.classList.add("connect-source"); setStatus(`Connect: pick a target node (source = ${id})`); }
  else { if (connectSource !== id) addEdge(connectSource, id); nodeEls[connectSource]?.classList.remove("connect-source"); connectSource = null; }
}
function addEdge(from, to) { const ch = curChar(); if (!ch.edges.some((e) => e[0] === from && e[1] === to)) { ch.edges.push([from, to, "new"]); redrawEdges(); setStatus(`Added edge ${from} → ${to}`); } }
function removeEdge(from, to) { const ch = curChar(); ch.edges = ch.edges.filter((e) => !(e[0] === from && e[1] === to)); redrawEdges(); setStatus(`Removed edge ${from} → ${to} (Shift-click)`); }
function wireGraph() {
  $("resetLayout").onclick = () => { graphNodes = JSON.parse(JSON.stringify(curChar().nodes)); Object.keys(nodeEls).forEach((id) => placeNode(nodeEls[id], id)); redrawEdges(); fitGraph(); };
  $("fitGraph").onclick = fitGraph;
  $("connectMode").onclick = () => {
    connectMode = !connectMode;
    $("connectMode").textContent = "🔗 Connect (" + (connectMode ? "on" : "off") + ")";
    $("graphScroll").classList.toggle("connecting", connectMode);
    if (!connectMode && connectSource) { nodeEls[connectSource]?.classList.remove("connect-source"); connectSource = null; }
    setStatus(connectMode ? "Connect mode: click a source node then a target node. Shift-click an edge to delete." : "Connect mode off.");
  };
  $("graphScroll").addEventListener("pointerdown", (e) => {
    if (connectMode) return;
    if (e.target !== $("graphScroll") && e.target !== $("graphWorld")) return;
    const sx = e.clientX, sy = e.clientY, ox = graphTransform.x, oy = graphTransform.y;
    $("graphScroll").classList.add("panning");
    const move = (ev) => { graphTransform.x = ox + (ev.clientX - sx); graphTransform.y = oy + (ev.clientY - sy); applyTransform(); };
    const up = () => { $("graphScroll").classList.remove("panning"); document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); };
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up);
  });
  $("graphScroll").addEventListener("wheel", (e) => { e.preventDefault(); graphTransform.scale = Math.min(2.5, Math.max(0.3, graphTransform.scale * (e.deltaY < 0 ? 1.1 : 0.9))); applyTransform(); }, { passive: false });
}

/* ---------------- char switch / rebuild ---------------- */
function selectChar(id) {
  state.charId = id; const ch = curChar();
  $("charSelect").value = id;
  state.animStem = ch.animations[0]?.stem;
  buildAnimList(); buildGraph(); selectAnim(state.animStem);
}
async function refreshAll() {
  DB = await discover();
  buildCharSelect(); buildRefs();
  if (!DB.characters.find((c) => c.id === state.charId)) state.charId = DB.characters[0]?.id;
  selectChar(state.charId);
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
  if (!DB.characters.length) { setStatus("No sheets found in " + CONFIG.sheetsDir); return; }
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
