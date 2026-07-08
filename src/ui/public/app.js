// csswitch dashboard frontend - Anthropic-style, checkbox model selector

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let profiles = [];
let statusData = null;
/** Selected models in the modal: [{id, name, contextWindow, isNew}] */
let selectedModels = [];

// ---------- API helpers ----------
async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  return r.json();
}

async function loadProfiles() {
  const data = await api("/api/profiles");
  profiles = data.profiles || [];
  renderRows();
}

async function loadStatus() {
  statusData = await api("/api/status");
  renderStatus();
}

// ---------- Status bar ----------
function renderStatus() {
  if (!statusData) return;
  const d = statusData.daemon || {};
  const setDot = (el, on) => {
    const dot = el.querySelector(".dot");
    if (dot) dot.className = "dot " + (on ? "on" : "off");
  };

  const daemonEl = $("#stDaemon");
  setDot(daemonEl, !!d.running);
  daemonEl.querySelector(".pill-val").textContent = d.running ? `端口 ${d.port}` : "未运行";

  // Proxy: only relevant for openai-protocol profiles (needs translation).
  // For anthropic direct profiles, show "无需" (not needed) instead of "off".
  const proxyEl = $("#stProxy");
  const isAnthropicDirect = statusData.activeProfile?.protocol === "anthropic";
  if (isAnthropicDirect) {
    proxyEl.querySelector(".dot").className = "dot on";
    proxyEl.querySelector(".pill-val").textContent = "直连";
  } else {
    setDot(proxyEl, !!statusData.proxy?.running);
    proxyEl.querySelector(".pill-val").textContent = statusData.proxy?.running ? "端口 5273" : "未运行";
  }

  $("#stActive .chip-val").textContent = statusData.activeProfile
    ? statusData.activeProfile.name
    : "(未选择)";

  const link = $("#openLink");
  if (d.running && d.port) {
    link.href = `http://localhost:${d.port}`;
    link.textContent = "打开 cscience ↗";
    link.classList.remove("btn");
    link.classList.add("btn", "btn-accent", "btn-sm");
    link.style.display = "";
  } else {
    // Daemon not running: button becomes a "start" action
    link.href = "#";
    link.textContent = "启动 cscience ↗";
    link.style.display = "";
  }
}

// ---------- Profile table ----------
function renderRows() {
  const wrap = $("#profileRows");
  wrap.innerHTML = "";
  if (!profiles.length) {
    wrap.innerHTML = '<div style="padding:24px;color:var(--text-dim);text-align:center">还没有 profile，点右上角「+ 添加」。</div>';
    return;
  }
  for (const p of profiles) {
    const row = document.createElement("div");
    row.className = "profile-row" + (p.active ? " active" : "");
    row.dataset.key = p.key;
    row.draggable = false; // only draggable via handle
    const modelCount = p.modelCount || 0;
    const protoBadge = `<span class="badge ${p.protocol}">${p.protocol}</span>`;
    const activeTag = p.active ? ' <span class="badge active-tag">当前</span>' : "";
    row.innerHTML = `
      <div class="col-name">
        <span class="drag-handle" title="拖动排序">⠿</span>
        <div class="name-text">
          <div>${esc(p.name)}</div>
          <div class="pkey">${esc(p.key)}</div>
        </div>
      </div>
      <div class="col-proto">${protoBadge}${activeTag}</div>
      <div class="col-url" title="${esc(p.baseUrl)}">${esc(p.baseUrl)}</div>
      <div class="col-models">${modelCount}</div>
      <div class="col-actions">
        ${p.active
          ? ""
          : `<button class="btn btn-accent btn-sm" data-act="switch" data-key="${esc(p.key)}">切换</button>`}
        <button class="btn btn-sm" data-act="edit" data-key="${esc(p.key)}">编辑</button>
        <button class="btn btn-danger btn-sm" data-act="del" data-key="${esc(p.key)}" ${p.active ? "disabled" : ""}>删除</button>
      </div>
    `;
    wrap.appendChild(row);
  }
}

// ---------- Drag & drop sorting ----------
let dragSrcRow = null;

$("#profileRows").addEventListener("dragstart", (e) => {
  const row = e.target.closest(".profile-row");
  if (!row) return;
  dragSrcRow = row;
  row.classList.add("dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", row.dataset.key);
});

$("#profileRows").addEventListener("dragend", (e) => {
  const row = e.target.closest(".profile-row");
  if (row) row.classList.remove("dragging");
  // Clean up any drop indicators
  $$(".profile-row").forEach((r) => {
    r.classList.remove("drop-before", "drop-after");
  });
  dragSrcRow = null;
});

$("#profileRows").addEventListener("dragover", (e) => {
  if (!dragSrcRow) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  const target = e.target.closest(".profile-row");
  if (!target || target === dragSrcRow) return;
  // Clear previous indicators
  $$(".profile-row").forEach((r) => r.classList.remove("drop-before", "drop-after"));
  // Determine if cursor is in top or bottom half of the target row
  const rect = target.getBoundingClientRect();
  const isAbove = e.clientY < rect.top + rect.height / 2;
  target.classList.add(isAbove ? "drop-before" : "drop-after");
});

$("#profileRows").addEventListener("drop", async (e) => {
  e.preventDefault();
  if (!dragSrcRow) return;
  const target = e.target.closest(".profile-row");
  if (!target || target === dragSrcRow) return;
  const rect = target.getBoundingClientRect();
  const isAbove = e.clientY < rect.top + rect.height / 2;
  // Reorder DOM
  const wrap = $("#profileRows");
  if (isAbove) {
    wrap.insertBefore(dragSrcRow, target);
  } else {
    wrap.insertBefore(dragSrcRow, target.nextSibling);
  }
  // Persist new order
  const newKeys = [...wrap.querySelectorAll(".profile-row")].map((r) => r.dataset.key);
  // Update local profiles array order
  const keyMap = new Map(profiles.map((p) => [p.key, p]));
  profiles = newKeys.map((k) => keyMap.get(k)).filter(Boolean);
  // Save to server (fire and forget, show toast on result)
  api("/api/reorder", { method: "POST", body: JSON.stringify({ keys: newKeys }) })
    .then((res) => { if (!res.ok) toast("排序保存失败", "err"); });
  // Clean up indicators
  $$(".profile-row").forEach((r) => r.classList.remove("drop-before", "drop-after"));
});

// Make handle trigger row dragging
$("#profileRows").addEventListener("mousedown", (e) => {
  const handle = e.target.closest(".drag-handle");
  if (!handle) return;
  const row = handle.closest(".profile-row");
  if (row) row.draggable = true;
});
$("#profileRows").addEventListener("mouseup", (e) => {
  $$(".profile-row").forEach((r) => { if (!r.classList.contains("dragging")) r.draggable = false; });
});

// ---------- Table action delegation ----------
$("#profileRows").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const key = btn.dataset.key;

  if (act === "switch") {
    // Optimistic UI: update active state immediately
    const prevActive = profiles.find((p) => p.active);
    if (prevActive) prevActive.active = false;
    const target = profiles.find((p) => p.key === key);
    if (target) target.active = true;
    renderRows();
    // Update status bar optimistically
    statusData = statusData || {};
    if (statusData.activeProfile) statusData.activeProfile = { key, name: target?.name || key, protocol: target?.protocol || "anthropic" };
    renderStatus();

    btn.disabled = true;
    btn.textContent = "切换中…";
    const res = await api("/api/switch", { method: "POST", body: JSON.stringify({ name: key }) });
    if (!res.ok) {
      // Rollback
      if (prevActive) prevActive.active = true;
      if (target) target.active = false;
      renderRows();
      toast(`失败: ${res.message}`, "err");
    } else {
      toast(`已切换到 ${key}`, "ok");
    }
    await loadStatus();
  } else if (act === "edit") {
    openModal(key);
  } else if (act === "del") {
    if (!confirm(`确定删除 profile「${key}」?`)) return;
    const res = await api(`/api/profiles/${encodeURIComponent(key)}`, { method: "DELETE" });
    toast(res.ok ? `已删除 ${key}` : `失败: ${res.message}`, res.ok ? "ok" : "err");
    await loadProfiles();
  }
});

// ---------- Modal ----------
function openModal(key) {
  const p = key ? profiles.find((x) => x.key === key) : null;
  $("#modalTitle").textContent = p ? "编辑 Profile" : "添加 Profile";
  $("#f_origKey").value = key || "";
  $("#f_key").value = p ? p.key : "";
  $("#f_key").disabled = !!p;
  $("#f_name").value = p ? p.name : "";
  $("#f_protocol").value = p ? p.protocol : "anthropic";
  $("#f_apiKey").value = "";
  $("#f_apiKey").placeholder = p ? `${p.apiKeyMasked}（留空不修改）` : "sk-...";
  $("#f_baseUrl").value = p ? p.baseUrl : "";
  $("#f_port").value = p ? p.port : "8233";
  $("#f_notes").value = p ? (p.notes || "") : "";
  $("#f_maxTokens").value = p ? (p.maxTokens || "") : "";
  $("#f_stripTools").checked = p ? !!p.stripTools : false;

  // Load existing models into checkbox list
  selectedModels = [];
  if (p && p.models) {
    selectedModels = parseModelsStr(p.models);
  }
  renderModelList();
  $("#modal").hidden = false;
}

function closeModal() {
  $("#modal").hidden = true;
}

/** Parse "id:Name,id:Name" or JSON array into [{id,name}] */
function parseModelsStr(str) {
  if (!str) return [];
  if (str.startsWith("[")) {
    try {
      return JSON.parse(str).map((m) => ({ id: m.id, name: m.name || m.id, contextWindow: 0 }));
    } catch { return []; }
  }
  return str.split(",").filter((s) => s.trim()).map((pair) => {
    const [id, name] = pair.split(":");
    return { id: id.trim(), name: (name || id).trim(), contextWindow: 0 };
  });
}

/** Serialize selectedModels to "id:Name,id:Name" */
function modelsToStr(arr) {
  return arr.map((m) => `${m.id}:${m.name || m.id}`).join(",");
}

$("#addBtn").addEventListener("click", () => openModal(null));
$("#modalClose").addEventListener("click", closeModal);
$("#modalCancel").addEventListener("click", closeModal);
$("#modal").addEventListener("click", (e) => { if (e.target === $("#modal")) closeModal(); });

// ---------- Model checkbox list ----------
function renderModelList() {
  const list = $("#modelList");
  $("#modelCount").textContent = selectedModels.length;
  if (!selectedModels.length) {
    list.innerHTML = '<div class="model-empty">点击「检测模型」自动获取，或下方手动输入模型 ID</div>';
    updateSelectAllCb();
    return;
  }
  list.innerHTML = "";
  for (const m of selectedModels) {
    const item = document.createElement("div");
    item.className = "model-item";
    const ctx = m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : "";
    const isNew = m.isNew ? '<span class="mnew">最新</span>' : "";
    item.innerHTML = `
      <input type="checkbox" checked data-id="${esc(m.id)}" />
      ${isNew}
      <span class="mid" title="${esc(m.id)}">${esc(m.id)}</span>
      ${ctx ? `<span class="mctx">${ctx}</span>` : ""}
      <span class="mremove" data-id="${esc(m.id)}" title="移除">✕</span>
    `;
    list.appendChild(item);
  }
  updateSelectAllCb();
}

/** Update the select-all checkbox state based on individual checkboxes */
function updateSelectAllCb() {
  const cb = $("#selectAllModelsCb");
  if (!cb) return;
  const cbs = [...$$("#modelList input[type=checkbox]")];
  if (!cbs.length) { cb.checked = false; cb.indeterminate = false; return; }
  const allChecked = cbs.every((c) => c.checked);
  const someChecked = cbs.some((c) => c.checked);
  cb.checked = allChecked;
  cb.indeterminate = !allChecked && someChecked;
}

// Individual checkbox change -> update select-all state
$("#modelList").addEventListener("change", (e) => {
  if (!e.target.closest("input[type=checkbox]")) return;
  updateSelectAllCb();
});

// Select-all checkbox toggle
$("#selectAllModelsCb").addEventListener("change", (e) => {
  const checked = e.target.checked;
  $$("#modelList input[type=checkbox]").forEach((cb) => (cb.checked = checked));
});

// Remove model
$("#modelList").addEventListener("click", (e) => {
  const rm = e.target.closest(".mremove");
  if (!rm) return;
  const id = rm.dataset.id;
  selectedModels = selectedModels.filter((m) => m.id !== id);
  renderModelList();
});

// Manual add
$("#modelAddBtn").addEventListener("click", () => {
  const input = $("#modelAddInput");
  const id = input.value.trim();
  if (!id) return;
  if (selectedModels.some((m) => m.id === id)) {
    toast("该模型已存在", "err");
    return;
  }
  selectedModels.push({ id, name: id, contextWindow: 0 });
  input.value = "";
  renderModelList();
});
$("#modelAddInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("#modelAddBtn").click(); }
});

// ---------- Model detection ----------
$("#detectBtn").addEventListener("click", async () => {
  const url = $("#f_baseUrl").value.trim();
  const key = $("#f_apiKey").value.trim();
  const protocol = $("#f_protocol").value;
  if (!url || (!key && !$("#f_origKey").value)) {
    toast("请先填写 Base URL 和 API Key", "err");
    return;
  }
  let actualKey = key;
  if (!actualKey && $("#f_origKey").value) {
    const stored = profiles.find((x) => x.key === $("#f_origKey").value);
    if (stored) actualKey = stored.apiKey;
  }
  if (!actualKey) { toast("缺少 API Key", "err"); return; }

  const btn = $("#detectBtn");
  btn.disabled = true;
  btn.textContent = "检测中…";

  try {
    const res = await api("/api/detect-models", {
      method: "POST",
      body: JSON.stringify({ url, key: actualKey, protocol }),
    });

    if (!res.ok) {
      toast(`检测失败: ${res.error || "未知错误"}`, "err");
      return;
    }

    const detected = res.models || [];
    // Mark "latest" models: those with the newest date suffix (YYYYMMDD) in their ID
    const withNewFlag = markLatestModels(detected);

    // Merge: add detected models that aren't already in selectedModels
    const existingIds = new Set(selectedModels.map((m) => m.id));
    for (const m of withNewFlag) {
      if (!existingIds.has(m.id)) {
        selectedModels.push({ id: m.id, name: m.name || m.id, contextWindow: m.contextWindow || 0, isNew: m.isNew });
      }
    }
    renderModelList();
    toast(`检测到 ${detected.length} 个模型，已合并到列表`, "ok");
  } catch (e) {
    toast(`检测出错: ${(e instanceof Error ? e.message : String(e))}`, "err");
  } finally {
    // Always restore button state
    btn.disabled = false;
    btn.textContent = "🔍 检测模型";
  }
});

/** Mark models with the latest date suffix as "new". */
function markLatestModels(models) {
  // Group by base name (strip date suffix), find latest date per group
  const groups = {};
  for (const m of models) {
    const match = m.id.match(/^(.+?)-(\d{4})(\d{2})(\d{2})$/);
    if (match) {
      const base = match[1];
      const dateStr = match[2] + match[3] + match[4];
      if (!groups[base] || dateStr > groups[base].maxDate) {
        groups[base] = { maxDate: dateStr, latestId: m.id };
      }
    }
  }
  const latestIds = new Set(Object.values(groups).map((g) => g.latestId));
  return models.map((m) => ({ ...m, isNew: latestIds.has(m.id) }));
}

// ---------- Form submit ----------
$("#profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const origKey = $("#f_origKey").value;
  let key = $("#f_key").value.trim();
  if (!key) { toast("key 不能为空", "err"); return; }
  if (!origKey) key = key.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

  const maxTokensRaw = $("#f_maxTokens").value.trim();
  const maxTokens = maxTokensRaw ? parseInt(maxTokensRaw, 10) : 0;

  // Only save checked models
  const checkedIds = new Set(
    [...$$("#modelList input[type=checkbox]:checked")].map((cb) => cb.dataset.id)
  );
  const enabledModels = selectedModels.filter((m) => checkedIds.has(m.id));
  const modelsStr = modelsToStr(enabledModels);

  const profile = {
    name: $("#f_name").value.trim() || key,
    protocol: $("#f_protocol").value,
    apiKey: $("#f_apiKey").value.trim(),
    baseUrl: $("#f_baseUrl").value.trim(),
    models: modelsStr || undefined,
    port: parseInt($("#f_port").value, 10) || 8233,
    notes: $("#f_notes").value.trim() || undefined,
    maxTokens: maxTokens > 0 ? maxTokens : undefined,
    stripTools: $("#f_stripTools").checked,
  };

  // Editing existing profile: empty apiKey is OK (server preserves original)
  // Only block if it's a NEW profile with no apiKey
  if (!origKey && !profile.apiKey) { toast("API Key 不能为空", "err"); return; }
  if (!profile.baseUrl) { toast("Base URL 不能为空", "err"); return; }

  const res = await api("/api/profiles", {
    method: "POST",
    body: JSON.stringify({ key: origKey || key, profile }),
  });
  toast(res.ok ? `已保存 ${origKey || key}` : `失败: ${res.message}`, res.ok ? "ok" : "err");
  if (res.ok) {
    closeModal();
    await loadProfiles();
  }
});

// ---------- Toast ----------
let toastTimer = null;
function toast(msg, type = "") {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "toast " + type;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}

function esc(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}

// ---------- Init ----------
// ---------- Open/start cscience ----------
$("#openLink").addEventListener("click", async (e) => {
  const d = statusData?.daemon || {};
  if (d.running && d.port) {
    // Already running: let the link open normally
    return;
  }
  // Not running: start it by switching to the active profile
  e.preventDefault();
  const active = profiles.find((p) => p.active);
  if (!active) {
    toast("请先选择一个 Profile", "err");
    return;
  }
  toast("正在启动 cscience...", "");
  const res = await api("/api/switch", { method: "POST", body: JSON.stringify({ name: active.key }) });
  if (res.ok) {
    toast("cscience 已启动", "ok");
    await loadStatus();
    // Now open the page
    const nd = statusData?.daemon;
    if (nd?.running && nd.port) {
      window.open(`http://localhost:${nd.port}`, "_blank");
    }
  } else {
    toast(`启动失败: ${res.message}`, "err");
  }
});

// ---------- Restart service (force kill zombie + re-switch) ----------
$("#restartBtn").addEventListener("click", async () => {
  const btn = $("#restartBtn");
  if (btn.disabled) return; // prevent double-click
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = "重启中…";
  toast("正在强制重启服务（约 10 秒）…", "");
  try {
    const res = await api("/api/restart", { method: "POST", body: "{}" });
    if (res.ok) {
      toast("服务已重启，正在刷新状态…", "ok");
    } else {
      toast(`重启失败: ${res.message || "未知错误"}`, "err");
    }
    // Wait a moment for daemon to warm up, then refresh
    await Bun_sleep(2000);
    await loadStatus();
  } catch (e) {
    toast(`重启出错: ${e}`, "err");
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
});

function Bun_sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ---------- Init ----------
(async () => {
  await loadProfiles();
  await loadStatus();
  setInterval(loadStatus, 3000);
})();
