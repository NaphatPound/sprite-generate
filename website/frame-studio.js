// Frame Studio — exact video-frame selection and custom sprite-sheet editing.
(() => {
  const G = (id) => document.getElementById(id);

  let meta = null;
  let selected = [];
  let currentFrame = 0;
  let renderToken = 0;
  let openVersion = 0;
  let colsTouched = false;
  let qualityValid = true;
  let lastResult = null;
  let ranges = [];
  let previewIndex = 0;
  let previewPlaying = false;
  let previewRaf = 0;
  let previewLastTime = 0;
  const thumbnails = new Map();

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const pathUrl = (path) => path ? "/" + String(path).split("/").map(encodeURIComponent).join("/") : "";
  const rangeColors = ["#6ccf84", "#f2bd66", "#77b9f2", "#d68cf0", "#ef7f79", "#78d8ce"];

  function previewStyleKey() {
    return G("studioKeyGreen").checked ? "key:" + G("studioMatte").value : "source";
  }

  function thumbnailKey(frame) {
    return previewStyleKey() + ":" + frame;
  }

  function decodeImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("เปิดภาพพรีวิวไม่สำเร็จ"));
      image.src = source;
    });
  }

  async function request(path, options) {
    const response = await fetch(path, options);
    let data = {};
    try { data = await response.json(); } catch (error) { }
    if (!response.ok) throw new Error(data.error || "ไม่สามารถเชื่อมต่อ Frame Studio ได้");
    return data;
  }

  function setStatus(message, kind) {
    const target = G("studioStatus");
    target.className = "gen-status" + (kind ? " " + kind : "");
    target.textContent = message || "";
  }

  function currentAnimation() {
    const animation = window.getCurrentAnimation && window.getCurrentAnimation();
    if (animation) return { char: animation.charId, anim: animation.anim };
    const char = window.state && window.state.charId;
    const stem = window.state && window.state.animStem;
    if (!char || !stem || !stem.startsWith(char + "_")) return null;
    return { char, anim: stem.slice(char.length + 1) };
  }

  function mediaReady(media) {
    if (media.readyState >= 1) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("โหลดวิดีโอไม่สำเร็จ")), 10000);
      const done = () => { window.clearTimeout(timer); cleanup(); resolve(); };
      const fail = () => { window.clearTimeout(timer); cleanup(); reject(new Error("เปิดไฟล์วิดีโอไม่สำเร็จ")); };
      const cleanup = () => {
        media.removeEventListener("loadedmetadata", done);
        media.removeEventListener("error", fail);
      };
      media.addEventListener("loadedmetadata", done, { once: true });
      media.addEventListener("error", fail, { once: true });
    });
  }

  function setMode(mode) {
    G("studioModeTabs").querySelectorAll("button").forEach((button) => {
      button.classList.toggle("active", button.dataset.studioMode === mode);
    });
    G("studioIntervalPane").hidden = mode !== "interval";
    G("studioManualPane").hidden = mode !== "manual";
    setStatus(mode === "manual" ? "เลื่อนวิดีโอแล้วกด “เลือกเฟรมนี้” เพื่อเพิ่มภาพ" : "");
  }

  function updateRangePlayhead() {
    const marker = G("studioRangeOverview").querySelector(".studio-range-playhead");
    if (!marker || !meta) return;
    marker.style.left = (100 * currentFrame / Math.max(1, meta.total_frames - 1)) + "%";
  }

  function renderRangeOverview() {
    const overview = G("studioRangeOverview");
    overview.innerHTML = "";
    if (!meta) return;
    ranges.forEach((item, index) => {
      const start = clamp(Number(item.start) || 0, 0, meta.total_frames - 1);
      const end = clamp(Number(item.end) || 0, 0, meta.total_frames - 1);
      if (start > end) return;
      const bar = document.createElement("span");
      bar.className = "studio-range-band";
      bar.style.left = (100 * start / meta.total_frames) + "%";
      bar.style.width = Math.max(.45, 100 * (end - start + 1) / meta.total_frames) + "%";
      bar.style.background = rangeColors[index % rangeColors.length];
      bar.title = "ช่วง " + (index + 1) + ": เฟรม " + (start + 1) + "–" + (end + 1);
      overview.append(bar);
    });
    const marker = document.createElement("span");
    marker.className = "studio-range-playhead";
    overview.append(marker);
    updateRangePlayhead();
  }

  function renderRanges() {
    const list = G("studioRangeList");
    list.innerHTML = "";
    ranges.forEach((item, index) => {
      const row = document.createElement("article");
      row.className = "studio-range-row";
      row.dataset.rangeIndex = index;
      row.style.setProperty("--range-color", rangeColors[index % rangeColors.length]);

      const heading = document.createElement("div");
      heading.className = "studio-range-row-head";
      const headingText = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = "ช่วง " + (index + 1);
      const summary = document.createElement("span");
      summary.dataset.rangeSummary = "";
      headingText.append(title, summary);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "studio-range-remove";
      remove.dataset.rangeAction = "remove";
      remove.textContent = "ลบ";
      remove.disabled = ranges.length === 1;
      heading.append(headingText, remove);

      const slider = document.createElement("div");
      slider.className = "studio-dual-range";
      slider.dataset.rangeTrack = "";
      const track = document.createElement("span");
      track.className = "studio-dual-range-track";
      const fill = document.createElement("span");
      fill.className = "studio-dual-range-fill";
      fill.dataset.rangeFill = "";
      slider.append(track, fill);
      [["start", "หัวจับเฟรมเริ่มต้น"], ["end", "หัวจับเฟรมสุดท้าย"]].forEach(([field, label]) => {
        const handle = document.createElement("input");
        handle.type = "range";
        handle.min = "0";
        handle.max = String(meta.total_frames - 1);
        handle.step = "1";
        handle.value = item[field];
        handle.dataset.rangeSlider = field;
        handle.setAttribute("aria-label", label + "ของช่วง " + (index + 1));
        slider.append(handle);
      });
      const scale = document.createElement("div");
      scale.className = "studio-range-scale";
      const first = document.createElement("span");
      first.textContent = "F1";
      const live = document.createElement("strong");
      live.dataset.rangeLive = "";
      const last = document.createElement("span");
      last.textContent = "F" + meta.total_frames;
      scale.append(first, live, last);

      const fields = document.createElement("div");
      fields.className = "studio-range-fields";
      [["start", "เริ่มเฟรม", item.start + 1], ["end", "ถึงเฟรม", item.end + 1]].forEach(([field, labelText, value]) => {
        const group = document.createElement("div");
        group.className = "studio-range-field";
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "number";
        input.min = "1";
        input.max = String(meta.total_frames);
        input.value = value;
        input.dataset.rangeField = field;
        const current = document.createElement("button");
        current.type = "button";
        current.dataset.rangeAction = "current-" + field;
        current.textContent = "ใช้เฟรมปัจจุบัน";
        group.append(label, input, current);
        fields.append(group);
      });
      const everyGroup = document.createElement("div");
      everyGroup.className = "studio-range-field studio-range-every";
      const everyLabel = document.createElement("label");
      everyLabel.textContent = "หยิบทุก ๆ กี่เฟรม";
      const every = document.createElement("input");
      every.type = "number";
      every.min = "1";
      every.max = String(meta.total_frames);
      every.value = item.every;
      every.dataset.rangeField = "every";
      everyGroup.append(everyLabel, every);
      fields.append(everyGroup);

      row.append(heading, slider, scale, fields);
      list.append(row);
      syncRangeRow(index, false);
    });
    renderRangeOverview();
  }

  function syncRangeRow(index, updateOverview = true) {
    const row = G("studioRangeList").querySelector("[data-range-index='" + index + "']");
    const item = ranges[index];
    if (!row || !item || !meta) return;
    item.start = clamp(Math.round(item.start), 0, meta.total_frames - 1);
    item.end = clamp(Math.round(item.end), 0, meta.total_frames - 1);
    item.every = clamp(Math.round(item.every) || 1, 1, meta.total_frames);
    const denominator = Math.max(1, meta.total_frames - 1);
    const fill = row.querySelector("[data-range-fill]");
    fill.style.left = (100 * item.start / denominator) + "%";
    fill.style.width = (100 * (item.end - item.start) / denominator) + "%";
    row.querySelectorAll("[data-range-slider]").forEach((input) => {
      input.value = item[input.dataset.rangeSlider];
      input.title = "เฟรม " + (item[input.dataset.rangeSlider] + 1);
    });
    row.querySelectorAll("[data-range-field]").forEach((input) => {
      input.value = input.dataset.rangeField === "every" ? item.every : item[input.dataset.rangeField] + 1;
    });
    const frameCount = Math.floor((item.end - item.start) / item.every) + 1;
    row.querySelector("[data-range-summary]").textContent = "F" + (item.start + 1) + "–F" + (item.end + 1) + " · " + frameCount + " ภาพ";
    row.querySelector("[data-range-live]").textContent = "F" + (item.start + 1) + " → F" + (item.end + 1);
    const startSlider = row.querySelector("[data-range-slider='start']");
    const endSlider = row.querySelector("[data-range-slider='end']");
    startSlider.style.zIndex = item.start > denominator * .75 ? "5" : "3";
    endSlider.style.zIndex = "4";
    if (updateOverview) renderRangeOverview();
  }

  function updateRangeValue(input) {
    const row = input.closest(".studio-range-row");
    if (!row || !meta) return;
    const item = ranges[Number(row.dataset.rangeIndex)];
    const parsed = Number.parseInt(input.value, 10);
    if (!item || !Number.isFinite(parsed)) return;
    const field = input.dataset.rangeField;
    item[field] = field === "every"
      ? clamp(parsed, 1, meta.total_frames)
      : clamp(parsed - 1, 0, meta.total_frames - 1);
    if (field === "start" && item.start > item.end) item.end = item.start;
    if (field === "end" && item.end < item.start) item.start = item.end;
    syncRangeRow(Number(row.dataset.rangeIndex));
  }

  function updateRangeSlider(input) {
    const row = input.closest(".studio-range-row");
    if (!row || !meta) return;
    const index = Number(row.dataset.rangeIndex);
    const item = ranges[index];
    const value = clamp(Number.parseInt(input.value, 10) || 0, 0, meta.total_frames - 1);
    if (input.dataset.rangeSlider === "start") {
      item.start = value;
      if (item.start > item.end) item.end = item.start;
    } else {
      item.end = value;
      if (item.end < item.start) item.start = item.end;
    }
    syncRangeRow(index);
  }

  function rangePool(useSpacing) {
    if (!meta || !ranges.length) return [];
    const frames = [];
    const seen = new Set();
    for (const item of ranges) {
      const start = clamp(Math.round(item.start), 0, meta.total_frames - 1);
      const end = clamp(Math.round(item.end), 0, meta.total_frames - 1);
      if (start > end) throw new Error("ช่วงเฟรม " + (ranges.indexOf(item) + 1) + " มีเฟรมเริ่มต้นมากกว่าเฟรมสุดท้าย");
      const every = useSpacing ? clamp(Math.round(item.every) || 1, 1, meta.total_frames) : 1;
      for (let frame = start; frame <= end; frame += every) {
        if (!seen.has(frame)) {
          seen.add(frame);
          frames.push(frame);
        }
      }
    }
    return frames;
  }

  function updatePlayerLabel() {
    if (!meta) return;
    currentFrame = clamp(currentFrame, 0, meta.total_frames - 1);
    G("studioScrub").value = currentFrame;
    const seconds = currentFrame / meta.fps;
    G("studioFrameBadge").textContent = "เฟรม " + (currentFrame + 1) + " / " + meta.total_frames + " · " + seconds.toFixed(2) + "s";
    G("studioPlay").textContent = G("studioVideo").paused ? "▶ เล่น" : "⏸ หยุด";
    updateRangePlayhead();
  }

  function seekTo(frame) {
    if (!meta) return;
    const video = G("studioVideo");
    currentFrame = clamp(Math.round(frame), 0, meta.total_frames - 1);
    video.currentTime = Math.min(Math.max(0.001, meta.duration - 0.001), Math.max(0.001, currentFrame / meta.fps));
    updatePlayerLabel();
  }

  function setVideoZoom(percent) {
    const value = clamp(Math.round(Number(percent) || 100), 50, 200);
    G("studioVideoZoom").value = value;
    G("studioVideoZoomValue").textContent = value + "%";
    G("studioVideo").style.setProperty("--studio-video-zoom", String(value / 100));
  }

  function suggestedCols(count) {
    if (count <= 4) return Math.max(1, count);
    if (count <= 6) return 3;
    if (count <= 12) return 4;
    if (count <= 20) return 5;
    return Math.ceil(Math.sqrt(count));
  }

  function updateSelectionSettings() {
    G("studioSelectionCount").textContent = selected.length + " / " + (meta ? meta.max_selected_frames : 0);
    if (!colsTouched) G("studioCols").value = suggestedCols(selected.length);
    G("studioCols").max = Math.max(1, selected.length);
    updateQualityEstimate();
  }

  function updateQualityEstimate() {
    const estimate = G("studioQualityEstimate");
    G("studioMatte").disabled = !G("studioKeyGreen").checked;
    if (!meta || !selected.length) {
      qualityValid = true;
      estimate.className = "studio-quality-estimate";
      estimate.textContent = "เลือกเฟรมเพื่อคำนวณขนาดผลลัพธ์";
      G("studioSave").disabled = true;
      return;
    }

    const cols = clamp(Number.parseInt(G("studioCols").value, 10) || 1, 1, selected.length);
    const rows = Math.ceil(selected.length / cols);
    const scale = Number.parseInt(G("studioScale").value, 10) || 1;
    const width = meta.width * scale * cols;
    const height = meta.height * scale * rows;
    const pixels = width * height;
    qualityValid = width <= meta.max_output_dimension && height <= meta.max_output_dimension && pixels <= meta.max_output_pixels;
    estimate.className = "studio-quality-estimate" + (qualityValid ? "" : " err");
    if (qualityValid) {
      estimate.innerHTML = "ผลลัพธ์ประมาณ <strong>" + width.toLocaleString() + "×" + height.toLocaleString() + " px</strong> · " + (pixels / 1000000).toFixed(1) + " MP";
    } else {
      estimate.textContent = "ขนาด " + width.toLocaleString() + "×" + height.toLocaleString() + " px ใหญ่เกินไป — ลดเฟรม คอลัมน์ หรือระดับขยายภาพ";
    }
    G("studioSave").disabled = !qualityValid;
  }

  function drawThumbnail(canvas, source) {
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!source) return;
    const sourceWidth = source.videoWidth || source.naturalWidth || canvas.width;
    const sourceHeight = source.videoHeight || source.naturalHeight || canvas.height;
    const scale = Math.min(canvas.width / sourceWidth, canvas.height / sourceHeight);
    const width = sourceWidth * scale;
    const height = sourceHeight * scale;
    context.drawImage(source, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  }

  function drawPreviewMessage(message) {
    const canvas = G("studioSpritePreview");
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#9aa69d";
    context.font = "24px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(message, canvas.width / 2, canvas.height / 2);
  }

  function renderSpritePreview() {
    const hasFrames = selected.length > 0;
    G("studioPreviewPlay").disabled = !hasFrames;
    G("studioPreviewPrev").disabled = !hasFrames;
    G("studioPreviewNext").disabled = !hasFrames;
    if (!hasFrames) {
      previewIndex = 0;
      setPreviewPlaying(false);
      G("studioPreviewLabel").textContent = "ยังไม่มีเฟรม";
      drawPreviewMessage("เลือกเฟรมเพื่อดูแอนิเมชัน");
      return;
    }
    previewIndex = clamp(previewIndex, 0, selected.length - 1);
    const frame = selected[previewIndex];
    const source = thumbnails.get(thumbnailKey(frame));
    G("studioPreviewLabel").textContent = "ภาพ " + (previewIndex + 1) + " / " + selected.length + " · วิดีโอ F" + (frame + 1);
    if (source) drawThumbnail(G("studioSpritePreview"), source);
    else drawPreviewMessage("กำลังโหลดเฟรม…");
  }

  function previewTick(timestamp) {
    if (!previewPlaying || !selected.length) return;
    if (!previewLastTime) previewLastTime = timestamp;
    const frameDuration = 1000 / (Number(G("studioPreviewFps").value) || 10);
    const elapsed = timestamp - previewLastTime;
    if (elapsed >= frameDuration) {
      const steps = Math.max(1, Math.floor(elapsed / frameDuration));
      previewLastTime += steps * frameDuration;
      const next = previewIndex + steps;
      if (next >= selected.length && !G("studioPreviewLoop").checked) {
        previewIndex = selected.length - 1;
        renderSpritePreview();
        setPreviewPlaying(false);
        return;
      }
      previewIndex = next % selected.length;
      renderSpritePreview();
    }
    previewRaf = window.requestAnimationFrame(previewTick);
  }

  function setPreviewPlaying(playing) {
    previewPlaying = Boolean(playing && selected.length);
    if (previewRaf) window.cancelAnimationFrame(previewRaf);
    previewRaf = 0;
    previewLastTime = 0;
    if (previewPlaying && !G("studioPreviewLoop").checked && previewIndex >= selected.length - 1) {
      previewIndex = 0;
      renderSpritePreview();
    }
    G("studioPreviewPlay").textContent = previewPlaying ? "⏸ หยุด" : "▶ เล่น";
    if (previewPlaying) previewRaf = window.requestAnimationFrame(previewTick);
  }

  function stepSpritePreview(offset) {
    if (!selected.length) return;
    setPreviewPlaying(false);
    previewIndex = (previewIndex + offset + selected.length) % selected.length;
    renderSpritePreview();
  }

  async function fillThumbnails(token, frames) {
    const unique = [...new Set(frames)];
    const styleKey = previewStyleKey();
    const missing = unique.filter((frame) => !thumbnails.has(styleKey + ":" + frame));
    try {
      if (missing.length) {
        const data = await request("/api/frame-studio/previews", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            char: meta.char,
            anim: meta.anim,
            frames: missing,
            key_green: G("studioKeyGreen").checked,
            matte: G("studioMatte").value
          })
        });
        await Promise.all(Object.entries(data.previews || {}).map(async ([frame, source]) => {
          thumbnails.set(styleKey + ":" + Number(frame), await decodeImage(source));
        }));
      }
      if (token !== renderToken) return;
      unique.forEach((frame) => {
        const source = thumbnails.get(styleKey + ":" + frame);
        if (!source) return;
        G("studioFrames").querySelectorAll("[data-frame='" + frame + "'] canvas").forEach((canvas) => {
          drawThumbnail(canvas, source);
        });
      });
      renderSpritePreview();
    } catch (error) {
      console.warn("Could not load frame previews", error);
      if (token === renderToken) drawPreviewMessage("โหลดพรีวิวไม่สำเร็จ");
    }
  }

  function moveSelection(from, to) {
    if (from < 0 || to < 0 || from >= selected.length || to >= selected.length || from === to) return;
    const item = selected.splice(from, 1)[0];
    selected.splice(to, 0, item);
    renderSelection();
  }

  function renderSelection() {
    const list = G("studioFrames");
    list.innerHTML = "";
    updateSelectionSettings();
    const token = ++renderToken;
    if (!selected.length) {
      const empty = document.createElement("div");
      empty.className = "studio-empty";
      empty.textContent = "ยังไม่มีเฟรมที่เลือก";
      list.append(empty);
      renderSpritePreview();
      return;
    }

    selected.forEach((frame, position) => {
      const card = document.createElement("article");
      card.className = "studio-frame-card";
      card.dataset.frame = frame;
      card.dataset.position = position;
      card.draggable = true;

      const canvas = document.createElement("canvas");
      canvas.width = 280;
      canvas.height = 164;
      canvas.title = "ไปที่เฟรม " + (frame + 1);
      canvas.addEventListener("click", () => {
        G("studioVideo").pause();
        seekTo(frame);
        previewIndex = position;
        renderSpritePreview();
      });
      if (thumbnails.has(thumbnailKey(frame))) drawThumbnail(canvas, thumbnails.get(thumbnailKey(frame)));

      const label = document.createElement("span");
      label.className = "studio-frame-number";
      label.textContent = (position + 1) + " · F" + (frame + 1);

      const tools = document.createElement("div");
      tools.className = "studio-frame-tools";
      [["←", position - 1, "เลื่อนไปซ้าย"], ["→", position + 1, "เลื่อนไปขวา"]].forEach(([text, target, title]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.title = title;
        button.disabled = target < 0 || target >= selected.length;
        button.addEventListener("click", () => moveSelection(position, target));
        tools.append(button);
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "ลบเฟรมนี้";
      remove.addEventListener("click", () => { selected.splice(position, 1); renderSelection(); });
      tools.append(remove);

      card.addEventListener("dragstart", (event) => event.dataTransfer.setData("text/plain", String(position)));
      card.addEventListener("dragover", (event) => event.preventDefault());
      card.addEventListener("drop", (event) => {
        event.preventDefault();
        moveSelection(Number(event.dataTransfer.getData("text/plain")), position);
      });
      card.append(canvas, label, tools);
      list.append(card);
    });
    renderSpritePreview();
    fillThumbnails(token, selected);
  }

  function applyInterval() {
    if (!meta) return;
    let frames;
    try { frames = rangePool(true); }
    catch (error) { return setStatus(error.message, "err"); }
    if (!frames.length) return setStatus("เพิ่มอย่างน้อยหนึ่งช่วงเฟรมก่อน", "err");
    if (frames.length > meta.max_selected_frames) {
      return setStatus("ทุกช่วงรวมกันได้ " + frames.length + " ภาพ กรุณาเพิ่มระยะห่างให้เหลือไม่เกิน " + meta.max_selected_frames + " ภาพ", "err");
    }
    selected = frames;
    previewIndex = 0;
    colsTouched = false;
    setStatus("รวม " + ranges.length + " ช่วงแล้ว ได้ " + selected.length + " เฟรม (ช่วงซ้อนจะไม่นับซ้ำ)", "ok");
    renderSelection();
  }

  function applyPreset(count) {
    if (!meta) return;
    let pool;
    try { pool = rangePool(false); }
    catch (error) { return setStatus(error.message, "err"); }
    if (!pool.length) return setStatus("เพิ่มอย่างน้อยหนึ่งช่วงเฟรมก่อน", "err");
    if (count === 1 || pool.length === 1) selected = [pool[0]];
    else {
      const selectedCount = Math.min(count, pool.length);
      selected = [...new Set(Array.from({ length: selectedCount }, (_, index) => {
        return pool[Math.round((pool.length - 1) * index / Math.max(1, selectedCount - 1))];
      }))];
    }
    previewIndex = 0;
    colsTouched = false;
    setStatus("กระจาย " + selected.length + " ภาพเฉพาะใน " + ranges.length + " ช่วงที่กำหนดแล้ว", "ok");
    renderSelection();
  }

  function addRange() {
    if (!meta) return;
    const suggestedEvery = ranges.length ? ranges[ranges.length - 1].every : 1;
    ranges.push({ start: currentFrame, end: meta.total_frames - 1, every: suggestedEvery });
    renderRanges();
    const last = G("studioRangeList").lastElementChild;
    if (last) last.scrollIntoView({ behavior: "smooth", block: "nearest" });
    setStatus("เพิ่มช่วงใหม่แล้ว ปรับเฟรมเริ่มและสิ้นสุดได้ทันที");
  }

  function handleRangeAction(event) {
    const rangeTrack = event.target.closest("[data-range-track]");
    if (rangeTrack && !event.target.matches("[data-range-slider]")) {
      const row = rangeTrack.closest(".studio-range-row");
      const index = Number(row.dataset.rangeIndex);
      const item = ranges[index];
      const bounds = rangeTrack.getBoundingClientRect();
      const ratio = clamp((event.clientX - bounds.left) / Math.max(1, bounds.width), 0, 1);
      const frame = Math.round(ratio * (meta.total_frames - 1));
      if (Math.abs(frame - item.start) <= Math.abs(frame - item.end)) item.start = Math.min(frame, item.end);
      else item.end = Math.max(frame, item.start);
      syncRangeRow(index);
      applyInterval();
      return;
    }
    const button = event.target.closest("[data-range-action]");
    if (!button || !meta) return;
    const row = button.closest(".studio-range-row");
    if (!row) return;
    const index = Number(row.dataset.rangeIndex);
    const action = button.dataset.rangeAction;
    if (action === "remove") {
      if (ranges.length <= 1) return;
      ranges.splice(index, 1);
      renderRanges();
      return setStatus("ลบช่วงเฟรมแล้ว กด “ใช้ทุกช่วง” เพื่ออัปเดตเฟรม");
    }
    if (action === "current-start") ranges[index].start = currentFrame;
    if (action === "current-end") ranges[index].end = currentFrame;
    renderRanges();
    setStatus("ตั้งค่าเป็นเฟรมปัจจุบัน F" + (currentFrame + 1) + " แล้ว");
  }

  function addCurrentFrame() {
    if (!meta) return;
    G("studioVideo").pause();
    currentFrame = clamp(Math.round(G("studioVideo").currentTime * meta.fps), 0, meta.total_frames - 1);
    updatePlayerLabel();
    if (selected.includes(currentFrame)) return setStatus("เฟรมนี้ถูกเลือกไว้แล้ว", "err");
    if (selected.length >= meta.max_selected_frames) return setStatus("เลือกได้สูงสุด " + meta.max_selected_frames + " เฟรม", "err");
    selected.push(currentFrame);
    setStatus("เพิ่มเฟรม " + (currentFrame + 1) + " แล้ว", "ok");
    renderSelection();
    G("studioFrames").scrollLeft = G("studioFrames").scrollWidth;
  }

  async function saveSheet() {
    if (!meta || !selected.length) return setStatus("เลือกอย่างน้อยหนึ่งเฟรมก่อน", "err");
    updateQualityEstimate();
    if (!qualityValid) return setStatus("ขนาดสไปรต์ชีตใหญ่เกินไป กรุณาปรับคุณภาพผลลัพธ์", "err");
    const cols = Number.parseInt(G("studioCols").value, 10);
    if (!cols || cols < 1 || cols > selected.length) return setStatus("จำนวนคอลัมน์ต้องอยู่ระหว่าง 1 ถึง " + selected.length, "err");
    const button = G("studioSave");
    const studioVersion = openVersion;
    const target = { char: meta.char, anim: meta.anim };
    const frames = [...selected];
    button.disabled = true;
    G("studioOpenGallery").hidden = true;
    const scale = Number.parseInt(G("studioScale").value, 10) || 1;
    const qualityText = (G("studioKeyGreen").checked ? " เก็บรายละเอียดขอบ" : "") + (scale > 1 ? " ขยาย " + scale + "×" : "");
    setStatus("กำลังดึง " + selected.length + " เฟรม" + qualityText + " และประกอบสไปรต์ชีต…");
    try {
      lastResult = await request("/api/frame-studio/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          char: target.char,
          anim: target.anim,
          frames,
          cols,
          key_green: G("studioKeyGreen").checked,
          matte: G("studioMatte").value,
          scale,
          sharpen: G("studioSharpen").value
        })
      });
      if (window.refreshAll) await window.refreshAll();
      if (studioVersion !== openVersion) return;
      if (window.selectChar) window.selectChar(target.char);
      if (window.selectAnim) window.selectAnim(target.char + "_" + target.anim);
      G("studioOpenGallery").hidden = false;
      setStatus("สร้างสำเร็จ: " + lastResult.frames + " เฟรม · " + lastResult.width.toLocaleString() + "×" + lastResult.height.toLocaleString() + " px · " + lastResult.scale + "×", "ok");
    } catch (error) {
      if (studioVersion === openVersion) setStatus(error.message || "สร้างสไปรต์ชีตไม่สำเร็จ", "err");
    } finally {
      if (studioVersion === openVersion) button.disabled = !selected.length || !qualityValid;
    }
  }

  function closeStudio() {
    G("studioVideo").pause();
    setPreviewPlaying(false);
    G("studioModal").hidden = true;
    ++openVersion;
    ++renderToken;
  }

  async function openStudio(char, anim) {
    const version = ++openVersion;
    const target = char && anim ? { char, anim } : currentAnimation();
    G("studioModal").hidden = false;
    G("studioWorkspace").hidden = true;
    G("studioLoading").hidden = false;
    G("studioLoading").textContent = "กำลังอ่านข้อมูลเฟรมจากวิดีโอ…";
    G("studioOpenGallery").hidden = true;
    setStatus("");
    lastResult = null;
    selected = [];
    ranges = [];
    currentFrame = 0;
    previewIndex = 0;
    setPreviewPlaying(false);
    colsTouched = false;
    thumbnails.clear();
    ++renderToken;
    if (!target) {
      G("studioLoading").textContent = "กรุณาเลือกแอนิเมชันใน Gallery ก่อนเปิด Frame Studio";
      return;
    }

    try {
      const metadata = await request("/api/frame-studio?char=" + encodeURIComponent(target.char) + "&anim=" + encodeURIComponent(target.anim));
      if (version !== openVersion) return;
      meta = metadata;
      setVideoZoom(100);
      G("studioTitle").textContent = "Frame Studio — " + meta.char + " / " + meta.anim;
      const source = pathUrl(meta.video) + "?v=" + Date.now();
      G("studioVideo").src = source;
      G("studioVideo").load();
      await mediaReady(G("studioVideo"));
      if (version !== openVersion) return;
      G("studioScrub").max = meta.total_frames - 1;
      ranges = [{
        start: 0,
        end: meta.total_frames - 1,
        every: Math.max(1, Math.floor((meta.total_frames - 1) / 7))
      }];
      renderRanges();
      G("studioPreviewFps").value = String(clamp(Math.round(meta.fps / 2), 6, 15));
      G("studioPreviewFpsValue").textContent = G("studioPreviewFps").value + " fps";
      G("studioVideoMeta").textContent = meta.width + "×" + meta.height + " px · " + meta.fps.toFixed(2) + " fps · " + meta.total_frames + " เฟรม · " + meta.duration.toFixed(2) + " วินาที";
      G("studioLoading").hidden = true;
      G("studioWorkspace").hidden = false;
      setMode("interval");
      seekTo(0);
      applyInterval();
    } catch (error) {
      if (version !== openVersion) return;
      meta = null;
      G("studioLoading").textContent = error.message || "เปิด Frame Studio ไม่สำเร็จ";
    }
  }

  function wire() {
    G("frameStudioBtn").addEventListener("click", () => openStudio());
    G("studioClose").addEventListener("click", closeStudio);
    G("studioCloseSecondary").addEventListener("click", closeStudio);
    G("studioModal").addEventListener("click", (event) => { if (event.target === G("studioModal")) closeStudio(); });
    G("studioModeTabs").addEventListener("click", (event) => {
      if (event.target.dataset.studioMode) setMode(event.target.dataset.studioMode);
    });
    G("studioPrev").addEventListener("click", () => { G("studioVideo").pause(); seekTo(currentFrame - 1); });
    G("studioNext").addEventListener("click", () => { G("studioVideo").pause(); seekTo(currentFrame + 1); });
    G("studioPlay").addEventListener("click", async () => {
      const video = G("studioVideo");
      if (video.paused) {
        if (currentFrame >= meta.total_frames - 1) seekTo(0);
        try { await video.play(); } catch (error) { setStatus("เบราว์เซอร์ไม่อนุญาตให้เล่นวิดีโอ", "err"); }
      } else video.pause();
      updatePlayerLabel();
    });
    G("studioVideo").addEventListener("timeupdate", () => {
      if (!meta) return;
      currentFrame = clamp(Math.round(G("studioVideo").currentTime * meta.fps), 0, meta.total_frames - 1);
      updatePlayerLabel();
    });
    G("studioVideo").addEventListener("play", updatePlayerLabel);
    G("studioVideo").addEventListener("pause", updatePlayerLabel);
    G("studioVideoZoom").addEventListener("input", (event) => setVideoZoom(event.target.value));
    G("studioVideoFit").addEventListener("click", () => setVideoZoom(100));
    G("studioVideo").addEventListener("dblclick", () => setVideoZoom(100));
    G("studioScrub").addEventListener("input", (event) => { G("studioVideo").pause(); seekTo(Number(event.target.value)); });
    G("studioAdd").addEventListener("click", addCurrentFrame);
    G("studioAddRange").addEventListener("click", addRange);
    G("studioRangeList").addEventListener("input", (event) => {
      if (event.target.dataset.rangeField) updateRangeValue(event.target);
      if (event.target.dataset.rangeSlider) updateRangeSlider(event.target);
    });
    G("studioRangeList").addEventListener("change", (event) => {
      if (event.target.dataset.rangeField) updateRangeValue(event.target);
      if (event.target.dataset.rangeSlider) updateRangeSlider(event.target);
      if (event.target.dataset.rangeField || event.target.dataset.rangeSlider) applyInterval();
    });
    G("studioRangeList").addEventListener("click", handleRangeAction);
    G("studioApplyInterval").addEventListener("click", applyInterval);
    G("studioPresets").addEventListener("click", (event) => {
      const count = Number(event.target.dataset.studioCount);
      if (count) applyPreset(count);
    });
    G("studioClear").addEventListener("click", () => {
      selected = [];
      previewIndex = 0;
      renderSelection();
      setStatus("ล้างเฟรมที่เลือกแล้ว");
    });
    G("studioPreviewPlay").addEventListener("click", () => setPreviewPlaying(!previewPlaying));
    G("studioPreviewPrev").addEventListener("click", () => stepSpritePreview(-1));
    G("studioPreviewNext").addEventListener("click", () => stepSpritePreview(1));
    G("studioPreviewFps").addEventListener("input", () => {
      G("studioPreviewFpsValue").textContent = G("studioPreviewFps").value + " fps";
      previewLastTime = 0;
    });
    G("studioCols").addEventListener("input", () => { colsTouched = true; updateQualityEstimate(); });
    G("studioKeyGreen").addEventListener("change", () => {
      updateQualityEstimate();
      thumbnails.clear();
      renderSelection();
    });
    G("studioScale").addEventListener("change", updateQualityEstimate);
    G("studioMatte").addEventListener("change", () => {
      updateQualityEstimate();
      thumbnails.clear();
      renderSelection();
    });
    G("studioSharpen").addEventListener("change", updateQualityEstimate);
    G("studioSave").addEventListener("click", saveSheet);
    G("studioOpenGallery").addEventListener("click", closeStudio);
    document.addEventListener("keydown", (event) => {
      if (G("studioModal").hidden) return;
      if (event.key === "Escape") closeStudio();
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        event.preventDefault();
        G("studioVideo").pause();
        seekTo(currentFrame + (event.key === "ArrowLeft" ? -1 : 1));
      }
    });
  }

  wire();
  window.openFrameStudio = openStudio;
})();
