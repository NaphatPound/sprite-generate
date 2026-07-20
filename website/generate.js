// Batch character-animation workflow.
// One prepared source is shared by many concurrent video -> sprite-sheet jobs.
(() => {
  const G = (id) => document.getElementById(id);
  const ACTIONS = {
    idle: "ยืนหายใจเบา ๆ ขยับตัวเล็กน้อย",
    walk: "เดินอยู่กับที่ แขนและขาเคลื่อนไหวเป็นรอบธรรมชาติ",
    run: "วิ่งอยู่กับที่ เอนตัวไปข้างหน้า แขนแกว่งเร็ว",
    jump: "ย่อตัว กระโดดขึ้น ลงพื้น แล้วกลับสู่ท่าเริ่มต้น",
    shoot: "ชักปืน เล็งไปทางขวา ยิงหนึ่งครั้ง แล้วลดปืนลง",
    attack: "พุ่งและเหวี่ยงโจมตีไปทางขวา แล้วกลับสู่ท่าเริ่มต้น",
    hurt: "สะดุ้งถอยหลังเมื่อถูกโจมตี แล้วฟื้นตัว",
    death: "ล้มลงกับพื้นในท่าพ่ายแพ้",
    dash: "พุ่งตัวอย่างรวดเร็วหนึ่งครั้งอยู่กับที่",
    crouch: "ย่อตัวลงแล้วลุกกลับขึ้นมา"
  };

  let sourceType = "upload";
  let selectedFile = null;
  let uploadedPath = null;
  let polling = false;
  let pollTimer = null;
  const batches = new Map();
  const seenDone = new Map();

  const escapeHtml = (value) => String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const pathUrl = (path) => path ? "/" + String(path).split("/").map(encodeURIComponent).join("/") : "";
  const normaliseCharacter = (value) => String(value || "").trim().toLowerCase()
    .replace(/[ -]+/g, "_").replace(/[^a-z0-9_]/g, "").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  const normaliseAnimation = (value) => String(value || "").trim().toLowerCase()
    .replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-+|-+$/g, "");

  function setStatus(message, kind) {
    const target = G("batchStatus");
    target.className = "gen-status" + (kind ? " " + kind : "");
    target.textContent = message || "";
  }

  async function request(path, options) {
    const response = await fetch(path, options);
    let data = {};
    try { data = await response.json(); } catch (error) { }
    if (!response.ok) throw new Error(data.error || "การเชื่อมต่อกับเซิร์ฟเวอร์ไม่สำเร็จ");
    return data;
  }

  async function loadCharacterList() {
    try {
      const data = await request("/api/chars");
      G("charList").innerHTML = "";
      (data.characters || []).forEach((character) => {
        const option = document.createElement("option");
        option.value = character.id;
        option.label = character.name;
        G("charList").append(option);
      });
      const list = document.createElement("datalist");
      list.id = "animationNameList";
      (data.animations || Object.keys(ACTIONS)).forEach((name) => {
        const option = document.createElement("option");
        option.value = name;
        list.append(option);
      });
      const old = G("animationNameList");
      if (old) old.remove();
      document.body.append(list);
    } catch (error) {
      console.warn("Could not load character options", error);
    }
  }

  function createRow(values) {
    const row = document.createElement("div");
    row.className = "batch-row";

    const name = document.createElement("input");
    name.className = "batch-name";
    name.setAttribute("list", "animationNameList");
    name.placeholder = "ชื่อ เช่น walk";
    name.value = values && values.name || "";
    name.setAttribute("aria-label", "ชื่อแอนิเมชัน");

    const action = document.createElement("textarea");
    action.className = "batch-action";
    action.placeholder = "อธิบายท่าทางของแอนิเมชันนี้";
    action.value = values && values.action || "";
    action.setAttribute("aria-label", "คำอธิบายท่าทาง");

    const remove = document.createElement("button");
    remove.className = "ctl remove-row";
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "ลบแถวนี้";
    remove.setAttribute("aria-label", "ลบแอนิเมชัน");
    remove.addEventListener("click", () => {
      if (G("batchRows").children.length === 1) {
        setStatus("ต้องมีอย่างน้อยหนึ่งแอนิเมชัน", "err");
        return;
      }
      row.remove();
      setStatus("");
    });
    name.addEventListener("change", () => {
      const suggested = ACTIONS[normaliseAnimation(name.value)];
      if (suggested && !action.value.trim()) action.value = suggested;
    });

    row.append(name, action, remove);
    G("batchRows").append(row);
  }

  function sourcePane(type) {
    sourceType = type;
    G("sourceTabs").querySelectorAll("button").forEach((button) => {
      button.classList.toggle("active", button.dataset.source === type);
    });
    ["Upload", "Pose", "Path", "Text"].forEach((name) => {
      G("source" + name + "Pane").hidden = name.toLowerCase() !== type;
    });
    const isText = type === "text";
    G("prepareWrap").hidden = isText;
    G("sourcePreview").hidden = isText || !selectedFile || type !== "upload";
    setStatus("");
  }

  function fileToData(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function selectFile(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
      setStatus("กรุณาเลือกรูป PNG, JPG, WebP หรือ GIF", "err");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setStatus("รูปต้องมีขนาดไม่เกิน 20 MB", "err");
      return;
    }
    selectedFile = file;
    uploadedPath = null;
    G("sourceFileName").textContent = file.name + " · " + Math.ceil(file.size / 1024) + " KB";
    G("sourcePreviewImage").src = await fileToData(file);
    G("sourcePreview").hidden = false;
    setStatus("");
  }

  function getRows() {
    const duration = Number(G("batchDuration").value) || 6;
    const rows = [];
    G("batchRows").querySelectorAll(".batch-row").forEach((row) => {
      const name = row.querySelector(".batch-name").value.trim();
      const action = row.querySelector(".batch-action").value.trim();
      rows.push({ name, action, duration });
    });
    return rows;
  }

  async function uploadReference() {
    if (!selectedFile) throw new Error("กรุณาเลือกรูปตัวอย่างก่อน");
    if (uploadedPath) return uploadedPath;
    setStatus("กำลังอัปโหลดรูปตัวอย่าง…");
    const data = await fileToData(selectedFile);
    const result = await request("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: selectedFile.name, data })
    });
    uploadedPath = result.path;
    return uploadedPath;
  }

  async function submitBatch() {
    const character = G("batchChar").value.trim();
    const charId = normaliseCharacter(character);
    const rows = getRows();
    if (!charId) return setStatus("กรุณาระบุชื่อตัวละคร (อังกฤษ ตัวเลข หรือ _)", "err");
    if (!rows.length || rows.some((row) => !normaliseAnimation(row.name))) {
      return setStatus("กรุณาตั้งชื่อให้ครบทุกแอนิเมชัน", "err");
    }
    const names = rows.map((row) => normaliseAnimation(row.name));
    if (new Set(names).size !== names.length) {
      return setStatus("ชื่อแอนิเมชันในชุดเดียวกันห้ามซ้ำ", "err");
    }

    const button = G("batchSubmit");
    button.disabled = true;
    try {
      let sourceMode = "prepare";
      let src = "";
      let prompt = "";

      if (sourceType === "upload") {
        src = await uploadReference();
        sourceMode = G("prepareChk").checked ? "prepare" : "ready";
      } else if (sourceType === "pose") {
        src = "character/" + charId + "_side_right.png";
        sourceMode = G("prepareChk").checked ? "prepare" : "ready";
      } else if (sourceType === "path") {
        src = G("sourcePath").value.trim();
        if (!src) throw new Error("กรุณาระบุพาธรูปอ้างอิงในโปรเจกต์");
        sourceMode = G("prepareChk").checked ? "prepare" : "ready";
      } else {
        prompt = G("sourceText").value.trim();
        if (!prompt) throw new Error("กรุณาอธิบายตัวละคร");
        sourceMode = "text";
      }

      setStatus("กำลังเริ่มงาน… จะเตรียมภาพเพียงครั้งเดียวก่อนสร้างทุกแอนิเมชัน", "");
      const result = await request("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          char: charId,
          source_mode: sourceMode,
          src,
          prompt,
          animations: rows
        })
      });

      seenDone.set(result.batch_id, 0);
      G("jobsPanel").hidden = false;
      setStatus("เริ่มสร้างแล้ว ดูความคืบหน้าได้ที่แผง “งานสร้าง”", "ok");
      await refreshBatches();
      window.setTimeout(closeWorkflow, 550);
    } catch (error) {
      setStatus(error.message || "ไม่สามารถเริ่มงานได้", "err");
    } finally {
      button.disabled = false;
    }
  }

  function batchStatusLabel(batch) {
    const labels = {
      queued: "รอเริ่มงาน",
      preparing: "กำลังเตรียมตัวละคร",
      generating: "กำลังสร้างวิดีโอ",
      done: "เสร็จแล้ว",
      done_with_errors: "เสร็จบางส่วน",
      error: "เกิดข้อผิดพลาด"
    };
    return labels[batch.status] || batch.status;
  }

  function jobStatusLabel(job) {
    const labels = {
      queued: "รอคิว",
      generating: "กำลังสร้างวิดีโอ",
      slicing: "กำลังแปลงเป็นสไปรต์ชีต",
      done: "พร้อมดู",
      error: "ไม่สำเร็จ"
    };
    return labels[job.status] || job.status;
  }

  function indicatorClass(status) {
    if (status === "done") return "done";
    if (status === "error" || status === "done_with_errors") return "error";
    return "active";
  }

  function renderJobs() {
    const list = G("jobsList");
    const ordered = [...batches.values()].sort((a, b) => b.created - a.created);
    const active = ordered.filter((batch) => !["done", "done_with_errors", "error"].includes(batch.status));
    G("jobsSummary").textContent = active.length
      ? "กำลังทำงาน " + active.length + " ชุด · ระบบอัปเดตอัตโนมัติ"
      : ordered.length ? "งานล่าสุดพร้อมเปิดดูได้จากรายการนี้" : "ยังไม่มีงานที่กำลังทำ";
    G("jobBadge").hidden = !active.length;
    G("jobBadge").textContent = active.length;
    G("jobsBtn").classList.toggle("is-active", !!active.length);

    if (!ordered.length) {
      list.innerHTML = "<div class='empty-jobs'>เริ่มจาก “สร้างชุดแอนิเมชัน” แล้วสถานะจะปรากฏที่นี่</div>";
      return;
    }

    list.innerHTML = ordered.map((batch) => {
      const summary = batch.summary || {};
      const completed = (summary.done || 0) + (summary.error || 0);
      const batchClass = batch.status === "error" || batch.status === "done_with_errors"
        ? "error" : batch.status === "done" ? "done" : "";
      const source = batch.source
        ? "<div class='batch-source'><img src='" + pathUrl(batch.source) + "' alt='' /><span>ภาพต้นทางพร้อมใช้</span><a href='" + pathUrl(batch.source) + "' target='_blank' rel='noopener'>เปิดภาพ</a></div>"
        : "";
      const sourceError = batch.source_error ? "<div class='job-log'>" + escapeHtml(batch.source_error) + "</div>" : "";
      const rows = (batch.jobs || []).map((job) => {
        const video = job.video ? "<a href='" + pathUrl(job.video) + "' target='_blank' rel='noopener'>วิดีโอ</a>" : "";
        const sheet = job.sheet ? "<a href='" + pathUrl(job.sheet) + "' target='_blank' rel='noopener'>ชีต</a>" : "";
        const studio = job.video
          ? "<button type='button' data-studio-char='" + escapeHtml(job.char) + "' data-studio-anim='" + escapeHtml(job.anim) + "'>เลือกเฟรม</button>" : "";
        const open = job.sheet
          ? "<button type='button' data-open-char='" + escapeHtml(job.char) + "' data-open-anim='" + escapeHtml(job.anim) + "'>เปิดดู</button>" : "";
        const error = job.error ? "<div class='job-error'>" + escapeHtml(job.error) + "</div>" : "";
        const tail = (job.log || []).slice(-1)[0] || jobStatusLabel(job);
        return "<div class='job-row'>" +
          "<span class='status-indicator " + indicatorClass(job.status) + "'></span>" +
          "<div><div class='job-row-name'>" + escapeHtml(job.anim) + "</div><div class='job-row-sub'>" + escapeHtml(tail) + "</div></div>" +
          "<div class='job-links'>" + video + sheet + studio + open + "</div>" + error +
          "</div>";
      }).join("");
      const noJobs = !(batch.jobs || []).length
        ? "<div class='job-log'>" + escapeHtml((batch.log || []).slice(-1)[0] || "กำลังรอขั้นตอนเตรียมภาพ") + "</div>" : "";
      return "<article class='job-batch " + batchClass + "'>" +
        "<div class='job-batch-head'><div><div class='job-batch-title'><span class='status-indicator " +
        indicatorClass(batch.status) + "'></span><h4>" + escapeHtml(batch.char) + "</h4></div>" +
        "<div class='job-batch-meta'>" + escapeHtml(batchStatusLabel(batch)) + " · " + completed + "/" +
        batch.total + " แอนิเมชันเสร็จ</div></div><span class='batch-count'>" +
        escapeHtml((batch.animations || []).map((item) => item.name).join(", ")) + "</span></div>" +
        source + sourceError + "<div class='job-rows'>" + rows + "</div>" + noJobs + "</article>";
    }).join("");
  }

  async function refreshBatches() {
    if (polling) return;
    polling = true;
    try {
      const data = await request("/api/batches");
      let shouldRefreshGallery = false;
      const incoming = data.batches || [];
      const incomingIds = new Set(incoming.map((batch) => batch.id));
      // A backend restart clears its in-memory queue. Remove stale cards instead
      // of showing jobs that can never update again.
      [...batches.keys()].forEach((id) => { if (!incomingIds.has(id)) batches.delete(id); });
      [...seenDone.keys()].forEach((id) => { if (!incomingIds.has(id)) seenDone.delete(id); });
      incoming.forEach((batch) => {
        batches.set(batch.id, batch);
        const done = (batch.summary && batch.summary.done) || 0;
        if (seenDone.has(batch.id) && done > seenDone.get(batch.id)) shouldRefreshGallery = true;
        if (!seenDone.has(batch.id)) seenDone.set(batch.id, done);
        else seenDone.set(batch.id, done);
      });
      renderJobs();
      if (shouldRefreshGallery && window.refreshAll) {
        try { await window.refreshAll(); } catch (error) { console.warn("Could not refresh gallery", error); }
      }
    } catch (error) {
      console.warn("Could not poll generation jobs", error);
    } finally {
      polling = false;
    }
  }

  async function openAnimation(char, animation) {
    try {
      if (window.refreshAll) await window.refreshAll();
      if (window.selectChar && window.selectChar(char) === false) throw new Error("ไม่พบตัวละครใน Gallery");
      if (window.selectAnim && window.selectAnim(char + "_" + animation) === false) throw new Error("ไม่พบแอนิเมชันใน Gallery");
      const gallery = document.querySelector("#viewToggle [data-view='gallery']");
      if (gallery) gallery.click();
      G("jobsPanel").hidden = true;
    } catch (error) {
      console.warn("Could not open generated animation", error);
      G("jobsPanel").hidden = false;
    }
  }

  function openWorkflow() {
    const current = window.state && window.state.charId;
    if (!G("batchChar").value && current) G("batchChar").value = current;
    G("genModal").hidden = false;
    G("batchChar").focus();
    setStatus("");
  }

  function closeWorkflow() {
    G("genModal").hidden = true;
  }

  function wire() {
    G("genBtn").addEventListener("click", openWorkflow);
    G("genClose").addEventListener("click", closeWorkflow);
    G("genCloseSecondary").addEventListener("click", closeWorkflow);
    G("genModal").addEventListener("click", (event) => {
      if (event.target === G("genModal")) closeWorkflow();
    });
    G("jobsBtn").addEventListener("click", () => {
      G("jobsPanel").hidden = !G("jobsPanel").hidden;
      if (!G("jobsPanel").hidden) refreshBatches();
    });
    G("jobsClose").addEventListener("click", () => { G("jobsPanel").hidden = true; });
    G("sourceTabs").addEventListener("click", (event) => {
      if (event.target.dataset.source) sourcePane(event.target.dataset.source);
    });
    G("sourcePick").addEventListener("click", () => G("sourceFile").click());
    G("sourceFile").addEventListener("change", (event) => selectFile(event.target.files[0]));
    ["dragenter", "dragover"].forEach((type) => G("sourcePick").addEventListener(type, (event) => {
      event.preventDefault();
      G("sourcePick").classList.add("is-dragging");
    }));
    ["dragleave", "drop"].forEach((type) => G("sourcePick").addEventListener(type, (event) => {
      event.preventDefault();
      G("sourcePick").classList.remove("is-dragging");
    }));
    G("sourcePick").addEventListener("drop", (event) => selectFile(event.dataTransfer.files[0]));
    G("addAnimRow").addEventListener("click", () => createRow({}));
    G("batchSubmit").addEventListener("click", submitBatch);
    G("jobsList").addEventListener("click", (event) => {
      const studio = event.target.closest("[data-studio-char]");
      if (studio && window.openFrameStudio) {
        window.openFrameStudio(studio.dataset.studioChar, studio.dataset.studioAnim);
        G("jobsPanel").hidden = true;
        return;
      }
      const button = event.target.closest("[data-open-char]");
      if (button) openAnimation(button.dataset.openChar, button.dataset.openAnim);
    });
  }

  async function init() {
    wire();
    createRow({ name: "idle", action: ACTIONS.idle });
    createRow({ name: "walk", action: ACTIONS.walk });
    createRow({ name: "attack", action: ACTIONS.attack });
    await loadCharacterList();
    await refreshBatches();
    pollTimer = window.setInterval(refreshBatches, 1800);
    window.addEventListener("beforeunload", () => window.clearInterval(pollTimer), { once: true });
  }

  init();
})();
