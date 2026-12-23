const state = {
  settings: {},
  accounts: { active_id: null, accounts: [] },
  instances: [],
  worlds: [],
  instanceWorlds: [],
  currentInstanceTab: "mods",
  javas: [],
  mcVersions: [],
  systemStats: { system_ram_mb: 8192, data_size_mb: 0, backups_count: 0 },
  currentInstanceId: null,
  currentContentKind: "mods",
  currentContentItems: [],
  discoverType: "mod",
  catalogSource: "discover",
  catalogSort: { discover: "relevance", curseforge: "downloads" },
  newLoader: "fabric",
  libraryFilterLoader: "all",
  librarySearch: "",
  lightboxTarget: null,
};

const launches = new Set();
const tasks = new Map();
const worldSizeUpdates = new Map();
let hideProgress;
let demoLaunchAfterLogin = false;
const api = () => window.pywebview.api;

const DEFAULT_AVATAR = "pcat_logo.png";

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function handlerArg(value) {
  return esc(JSON.stringify(String(value ?? "")));
}

function loaderBadgeClass(loader) {
  const l = (loader || "vanilla").toLowerCase();
  if (["fabric", "neoforge", "forge", "quilt", "vanilla"].includes(l)) {
    return `badge badge-${l}`;
  }
  return "badge";
}

function formatSizeMB(mb) {
  const gbU = window.t ? window.t("unit_gb", "ГБ") : "ГБ";
  const mbU = window.t ? window.t("unit_mb", "МБ") : "МБ";
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} ${gbU}`;
  return `${mb} ${mbU}`;
}

function showToast(message, type = "info") {
  const box = document.getElementById("toastContainer");
  while (box.childElementCount>=3) box.firstChild.remove();
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = Library.glyph(type === "error" ? "alert" : type === "success" ? "check" : "bell",18);
  const text = document.createElement("span");
  text.textContent = message;
  el.append(text);
  Shell.notify(message,type);
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(8px)";
    setTimeout(() => el.remove(), 220);
  }, 3400);
}

window.addEventListener("unhandledrejection",e=>{
  showToast(String(e.reason?.message || e.reason),"error");
});

function switchPage(pageId, targetInstance = "") {
  Shell.closePopup();
  if (pageId !== "wardrobe") Wardrobe.leave();
  document.querySelector(".main-view").scrollTop=0;
  document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
  const catalog = pageId === "discover" || pageId === "curseforge";
  const target = document.getElementById(`page-${catalog ? "discover" : pageId}`);
  if (target) target.classList.add("active");
  Library.showMemory();

  document.querySelectorAll(".nav-item").forEach((n) => {
    const selected = n.dataset.page === (pageId === "instance" ? "library" : pageId);
    n.classList.toggle("active", selected);
    if (selected) n.setAttribute("aria-current","page");
    else n.removeAttribute("aria-current");
  });

  if (pageId === "library") {
    refreshLibrary();
  } else if (catalog) {
    state.catalogSource = pageId;
    document.getElementById("discoverSortSelect").value = state.catalogSort[pageId];
    refreshDiscoverTargetSelect(targetInstance);
    runCatalogSearch();
  } else if (pageId === "media") {
    loadGlobalMedia();
  } else if (pageId === "wardrobe") {
    Wardrobe.open();
  }
}

/* Backend Event Listener */
window.__onBackendEvent = (event, payload) => {
  if (event === "progress") {
    const card = document.getElementById("globalProgressCard");
    const txt = document.getElementById("globalProgressText");
    const pct = document.getElementById("globalProgressPct");
    const fill = document.getElementById("globalProgressFill");
    const task=payload.instance_id;
    if (payload.active) tasks.set(task,payload);
    else {
      tasks.delete(task);
      if (payload.error && launches.delete(task)) {
        renderInstances();
        updateInstanceRunningButtons();
      }
      refreshSystemStats();
    }
    const current=payload.active ? payload : Array.from(tasks.values()).at(-1) || payload;
    clearTimeout(hideProgress);
    card.classList.remove("hidden");
    const percent=Math.max(0,Math.min(100,Math.round(current.percent || 0)));
    txt.textContent=current.message || t("loading_txt");
    pct.textContent=percent+"%";
    fill.style.width=percent+"%";
    Shell.progress();
    if (!tasks.size) hideProgress=setTimeout(()=>card.classList.add("hidden"),900);
  } else if (event === "toast") {
    showToast(payload.message, payload.type || "info");
  } else if (event === "accounts_updated") {
    state.accounts = payload;
    renderAccounts();
    renderLibraryHeaderWidgets();
    Wardrobe.accountChanged();
    if (demoLaunchAfterLogin && state.accounts.active_id) {
      demoLaunchAfterLogin = false;
      setTimeout(() => window.playDemo(), 200);
    }
  } else if (event === "msa_login_started") {
    document.getElementById("msaAuthModal").classList.remove("hidden");
  } else if (event === "msa_login_done") {
    document.getElementById("msaAuthModal").classList.add("hidden");
    if (!payload?.ok) demoLaunchAfterLogin = false;
  } else if (event === "instances_updated") {
    state.instances = payload.instances || [];
    renderInstances();
    refreshDiscoverTargetSelect();
    refreshSystemStats();
  } else if (event === "content_updated") {
    if (state.currentInstanceId === payload.instance_id && state.currentContentKind === payload.kind) {
      loadInstanceContent();
    }
  } else if (event === "javas_updated") {
    state.javas = payload.javas || [];
    renderJavaList();
    const select = document.getElementById("cfgInstJava");
    if (state.currentInstanceId && select) {
      const inst = state.instances.find(item => item.id === state.currentInstanceId);
      const selected = select.value || inst?.java_path || "";
      select.innerHTML = `<option value="">${esc(t("auto_java"))}</option>` +
        state.javas.map(j => `<option value="${esc(j.path)}">Java ${j.major} (${esc(j.version)})</option>`).join("");
      if (selected && !state.javas.some(j => j.path === selected)) select.add(new Option(selected, selected));
      select.value = selected;
    }
  } else if (event === "system_stats_updated") {
    state.systemStats = payload;
    renderSystemStats();
  } else if (event === "world_size_updated") {
    const sizeKey = JSON.stringify([payload.instance_id, payload.folder_name]);
    worldSizeUpdates.set(sizeKey, payload);
    const applySize = (list) => {
      for (const world of list) {
        if (world.instance_id === payload.instance_id && world.folder_name === payload.folder_name) {
          world.size_mb = payload.size_mb;
          world.size_error = !!payload.error;
        }
      }
    };
    applySize(state.worlds);
    applySize(state.instanceWorlds);
    if (document.getElementById("page-media").classList.contains("active") &&
        !document.getElementById("mediaWorldsWrap").classList.contains("hidden")) {
      renderWorldsInto("globalWorldsList", state.worlds);
    }
    if (document.getElementById("page-instance").classList.contains("active") &&
        state.currentInstanceTab === "worlds") {
      renderWorldsInto("instWorldsList", state.instanceWorlds);
    }
  } else if (event === "game_started" || event === "game_exit" || event==="game_failed") {
    launches.delete(payload.instance_id);
    if (event === "game_exit" && payload.code && !payload.stopped) {
      if (payload.repair_ticket) queueModCrash(payload);
      else showToast(t("game_failed") + " " + payload.code, "error");
    }
    api().list_instances().then((list) => {
      state.instances = list;
      renderInstances();
      if (state.currentInstanceId === payload.instance_id) {
        updateInstanceRunningButtons();
      }
    });
  } else if (event === "log") {
    if (state.currentInstanceId === payload.instance_id) {
      const box = document.getElementById("consoleOutput");
      if (box.textContent === t("console_empty")) box.textContent = "";
      box.textContent = (box.textContent + payload.line + "\n").split("\n").slice(-401).join("\n");
      box.scrollTop = box.scrollHeight;
    }
  }
};

async function refreshSystemStats() {
  try {
    state.systemStats = await api().get_system_stats();
    renderSystemStats();
  } catch (_) {}
}

function renderSystemStats() {
  Library.showMemory();
  for (const id of ["setDefaultRam","cfgInstRam"]) Shell.meter(document.getElementById(id));
  const s = state.systemStats || {};
  const sizeTxt = formatSizeMB(s.data_size_mb || 0);
  document.getElementById("sidebarStorageVal").textContent = sizeTxt;
  const backups = document.getElementById("libraryBackups");
  if (backups) backups.textContent = Number(s.backups_count) || 0;
  const sysGb = Math.max(1, Math.round((s.system_ram_mb || 8192) / 1024));
  document.getElementById("setSystemRamHint").textContent = `(${t("pc_ram")}: ${sysGb} ${t("unit_gb")})`;
  document.getElementById("setDataSizeTxt").textContent = `${sizeTxt} • ${s.backups_count || 0} ${t("backups_count")}`;
  const setRam = document.getElementById("setDefaultRam").value || 4096;
  document.getElementById("setRamVal").textContent = `${setRam} ${t("unit_mb")}`;
  const cfgRam = document.getElementById("cfgInstRam").value || 4096;
  document.getElementById("cfgInstRamVal").textContent = `${cfgRam} ${t("unit_mb")}`;
}

function renderLibraryHeaderWidgets() {
  Library.hero();
}

window.changeInstanceIcon = async (id) => {
  try {
    const updated = await api().pick_instance_icon(id);
    if (!updated) return;
    state.instances = state.instances.map(item => item.id === updated.id ? updated : item);
    renderInstances();
    showToast(t("instance_icon_saved"), "success");
  } catch (error) {
    showToast(String(error?.message || error), "error");
  }
};

window.createInstanceShortcut = async (id) => {
  try {
    const result = await api().create_instance_shortcut(id);
    if (result?.created) showToast(`${t("shortcut_created")} «${result.name}»`, "success");
  } catch (error) {
    showToast(String(error?.message || error), "error");
  }
};

function renderInstances() {
  Library.hero();
  Library.collection();
  const current = state.instances.find(item => item.id === state.currentInstanceId);
  if (current) {
    Library.detail(current);
    document.getElementById("instDetailName").title = current.name;
    document.getElementById("instDetailName").textContent = current.name;
    updateInstanceRunningButtons();
  }
}

function renderAccounts() {
  const active = (state.accounts.accounts || []).find((a) => a.id === state.accounts.active_id);
  const avatarEl = document.getElementById("sidebarAvatar");
  const nameEl = document.getElementById("sidebarAccName");
  const typeEl = document.getElementById("sidebarAccType");
  const dotEl = document.getElementById("sidebarAccDot");
  const demoLabel = document.querySelector("#btnPlayDemo span");
  if (demoLabel) demoLabel.textContent = t(active ? "btn_play_demo" : "btn_demo_signin");

  if (active) {
    nameEl.textContent = active.username;
    typeEl.textContent = active.demo_only ? t("acc_type_demo") : t("acc_type_msa");
    dotEl.className = "avatar-dot online";
    avatarEl.onerror = () => { avatarEl.src = DEFAULT_AVATAR; };
    avatarEl.src = DEFAULT_AVATAR;
  } else {
    nameEl.textContent = t("no_account");
    typeEl.textContent = t("click_login");
    dotEl.className = "avatar-dot";
    avatarEl.src = DEFAULT_AVATAR;
  }

  const listEl = document.getElementById("accountsList");
  const accounts = state.accounts.accounts || [];
  if (!accounts.length) {
    listEl.innerHTML = `<div class="panel-card muted">${esc(t("acc_empty"))}</div>`;
    return;
  }

  listEl.innerHTML = accounts
    .map((acc) => {
      const isActive = acc.id === state.accounts.active_id;
      return `
        <div class="content-row">
          <div style="display:flex;align-items:center;gap:12px;">
            <img class="account-avatar" src="${DEFAULT_AVATAR}" ${isActive ? "data-current" : ""} />
            <div>
              <div class="content-name">${esc(acc.username)} ${isActive ? `<span class="badge badge-green">${esc(t("acc_active_badge"))}</span>` : ""}</div>
              <div class="content-size">${esc(acc.demo_only ? t("acc_type_demo") : t("acc_type_msa"))}</div>
              ${acc.demo_only || !acc.uuid ? "" : `<details class="account-id"><summary>UUID</summary><code>${esc(acc.uuid)}</code></details>`}
            </div>
          </div>
          <div class="content-controls">
            ${!isActive ? `<button class="btn btn-secondary btn-sm" onclick="selectAccount(${handlerArg(acc.id)})">${esc(t("btn_select"))}</button>` : ""}
            <button class="btn btn-danger btn-sm" onclick="deleteAccount(${handlerArg(acc.id)})">${esc(t("btn_delete"))}</button>
          </div>
        </div>`;
    })
    .join("");
}

function renderJavaList() {
  const list = document.getElementById("javaList");
  if (!state.javas.length) {
    list.innerHTML = `<div class="muted">${esc(t("java_empty"))}</div>`;
    return;
  }
  list.innerHTML = state.javas
    .map(
      (j) => `
      <div class="content-row">
        <span class="file-symbol">${Library.glyph("cup",18)}</span>
        <div>
          <div class="content-name">Java ${j.major} <span class="badge">${esc(j.version)}</span></div>
          <div class="content-size">${esc(j.path)}</div>
        </div>
      </div>`
    )
    .join("");
}

/* Instance Detail */
async function openInstanceDetail(id) {
  const inst = state.instances.find((i) => i.id === id);
  if (!inst) return;
  state.currentInstanceId = id;
  state.instanceWorlds = [];

  Library.detail(inst);
  document.getElementById("instDetailName").title = inst.name;
  document.getElementById("instDetailName").textContent = inst.name;
  document.getElementById("instDetailBadges").innerHTML = `
    <span class="badge">${esc(inst.mc_version)}</span>
    <span class="${loaderBadgeClass(inst.loader)}">${esc((inst.loader || "vanilla").toUpperCase())}</span>
    ${inst.loader_version ? `<span class="badge">${esc(inst.loader_version)}</span>` : ""}
  `;

  document.getElementById("cfgInstName").value = inst.name;
  document.getElementById("cfgInstRam").value = inst.ram_mb || 4096;
  Shell.meter(document.getElementById("cfgInstRam"));
  document.getElementById("cfgInstRamVal").textContent = `${inst.ram_mb || 4096} ${t("unit_mb")}`;
  document.getElementById("cfgInstJvm").value = inst.jvm_args || "";

  const javaSelect = document.getElementById("cfgInstJava");
  javaSelect.innerHTML =
    `<option value="">${esc(t("auto_java"))}</option>` +
    state.javas.map((j) => `<option value="${esc(j.path)}">Java ${j.major} (${esc(j.version)})</option>`).join("");
  if (inst.java_path && !state.javas.some(j=>j.path===inst.java_path)) javaSelect.add(new Option(inst.java_path,inst.java_path));
  javaSelect.value = inst.java_path || "";

  document.getElementById("instContentSearch").value = "";
  updateInstanceRunningButtons();
  switchInstanceTab("mods");
  switchPage("instance");

  const logs = await api().get_instance_logs(id);
  if (state.currentInstanceId!==id) return;
  const consoleEl = document.getElementById("consoleOutput");
  consoleEl.textContent = logs.length ? logs.join("\n") + "\n" : t("console_empty");
}

const busyTools = new Set();
function updateInstanceRunningButtons() {
  const inst = state.instances.find((i) => i.id === state.currentInstanceId);
  const running = !!(inst && inst.running);
  const starting=launches.has(state.currentInstanceId) || !!inst?.starting;
  document.getElementById("btnInstLaunch").disabled=starting;
  document.getElementById("btnInstLaunch").innerHTML =
    (starting ? '<span class="spinner" aria-hidden="true"></span>' : Library.glyph("play")) + esc(t(starting ? "start_pending" : "btn_play_lg"));
  document.getElementById("btnDeleteInstance").disabled=running || starting;
  document.getElementById("btnInstLaunch").classList.toggle("hidden", running);
  document.getElementById("btnInstStop").classList.toggle("hidden", !running);
  const fpsButton = document.getElementById("btnInstFpsProfile");
  const updateButton = document.getElementById("btnInstUpdateSafe");
  const boosted = !!inst?.fps_profile?.enabled;
  const vanilla = inst?.loader === "vanilla";
  fpsButton.classList.toggle("is-enabled", boosted);
  document.getElementById("fpsToolLabel").textContent = t(boosted ? "btn_fps_restore" : "btn_fps_profile");
  document.getElementById("fpsToolHint").textContent = t(vanilla ? "fps_vanilla" : boosted ? "fps_active" : "fps_summary");
  fpsButton.disabled = !inst || running || starting || vanilla || busyTools.has(fpsButton);
  updateButton.disabled = !inst || running || starting || busyTools.has(updateButton);
}

function switchInstanceTab(tab) {
  state.currentInstanceTab = tab;
  document.querySelectorAll("#instTabs .tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });

  const isContent = ["mods", "resourcepacks", "shaderpacks"].includes(tab);
  document.getElementById("tab-content").classList.toggle("active", isContent);
  document.getElementById("tab-worlds").classList.toggle("active", tab === "worlds");
  document.getElementById("tab-screenshots").classList.toggle("active", tab === "screenshots");
  document.getElementById("tab-console").classList.toggle("active", tab === "console");
  document.getElementById("tab-config").classList.toggle("active", tab === "config");

  if (isContent) {
    state.currentContentKind = tab;
    loadInstanceContent();
  } else if (tab === "worlds") {
    loadInstanceWorlds();
  } else if (tab === "screenshots") {
    loadInstanceScreenshots();
  }
}

let contentRequest=0;
async function loadInstanceContent() {
  if (!state.currentInstanceId) return;
  const seq=++contentRequest;
  const id=state.currentInstanceId, kind=state.currentContentKind;
  state.currentContentItems=[];
  document.getElementById("contentList").textContent=t("loading_txt");
  document.getElementById("contentCountLabel").textContent="";
  const files=await api().list_content(id,kind);
  if (seq!==contentRequest || id!==state.currentInstanceId || kind!==state.currentContentKind) return;
  state.currentContentItems=files;
  renderFilteredContentList();
}

async function editContent(method,...args) {
  const id=state.currentInstanceId, kind=state.currentContentKind;
  try {
    await api()[method](id,kind,...args);
  } catch (e) {
    showToast(String(e),"error");
  } finally {
    if (id===state.currentInstanceId && kind===state.currentContentKind) await loadInstanceContent();
    state.instances=await api().list_instances();
    renderInstances();
  }
}

function renderFilteredContentList() {
  const q = document.getElementById("instContentSearch").value.trim().toLowerCase();
  const items = state.currentContentItems.filter((f) =>
    !q || (f.display_name || "").toLowerCase().includes(q)
  );
  document.getElementById("contentCountLabel").textContent = `${items.length} / ${state.currentContentItems.length}`;
  const symbol = {mods:"mods",resourcepacks:"box",shaderpacks:"sun"}[state.currentContentKind];
  const list = document.getElementById("contentList");
  if (!items.length) {
    list.innerHTML = `<div class="panel-card muted">${esc(state.currentContentItems.length ? t("content_no_match") : t("content_empty"))}</div>`;
    return;
  }
  list.innerHTML = items
    .map(
      (f) => `
      <div class="content-row ${f.enabled ? "" : "disabled"}">
        <span class="file-symbol">${Library.glyph(symbol,18)}</span>
        <div class="file-meta">
          <div class="content-name" title="${esc(f.display_name)}">${esc(f.display_name)}</div>
          <div class="content-size">${f.size_kb >= 1024 ? formatSizeMB(Number((f.size_kb / 1024).toFixed(1))) : esc(f.size_kb)+" "+t("unit_kb")} <span class="file-state">${esc(f.enabled ? t("enabled") : t("disabled"))}</span></div>
        </div>
        <div class="content-controls">
          <label class="switch" title="${esc(t("toggle_file"))}">
            <input type="checkbox" aria-label="${esc(t("toggle_file")+" · "+f.display_name)}" ${f.enabled ? "checked" : ""} onchange="toggleContent(${handlerArg(f.filename)})" />
            <span class="slider"></span>
          </label>
          <button class="square mini-action delete-file" title="${esc(t("btn_delete"))}" aria-label="${esc(t("btn_delete")+" · "+f.display_name)}" onclick="deleteContent(${handlerArg(f.filename)})">${Library.glyph("trash",16)}</button>
        </div>
      </div>`
    )
    .join("");
}

/* Worlds & Screenshots */
function renderWorldsInto(containerId, worlds) {
  const el = document.getElementById(containerId);
  if (!worlds.length) {
    el.innerHTML = `<div class="panel-card muted">${esc(t("worlds_empty"))}</div>`;
    return;
  }
  el.innerHTML = worlds
    .map(
      (w) => {
      const sizeLabel = w.size_mb !== null && w.size_mb !== undefined && Number.isFinite(Number(w.size_mb))
        ? `${w.size_mb} ${t("unit_mb")}`
        : w.size_error ? "—" : `${t("loading_txt")}…`;
      return `
      <div class="content-row">
        <div>
          <div class="content-name">${esc(w.folder_name)} <span class="badge">${esc(w.instance_name)}</span></div>
          <div class="content-size">${esc(sizeLabel)}</div>
        </div>
        <div class="content-controls">
          <button class="btn btn-ghost btn-sm" onclick="openWorldDir(${handlerArg(w.instance_id)},${handlerArg(w.folder_name)})">${Library.glyph("folder",16)}${esc(t("btn_folder"))}</button>
          <button class="btn btn-primary btn-sm" onclick="backupWorldZip(${handlerArg(w.instance_id)},${handlerArg(w.folder_name)})">${Library.glyph("backup",16)}${esc(t("btn_backup_zip"))}</button>
        </div>
      </div>`;
      }
    )
    .join("");
}

function attachCachedWorldSizes(worlds) {
  for (const world of worlds) {
    const update = worldSizeUpdates.get(JSON.stringify([world.instance_id, world.folder_name]));
    if (update) {
      world.size_mb = update.size_mb;
      world.size_error = !!update.error;
    }
  }
  return worlds;
}

function renderShotsInto(containerId, shots) {
  const el = document.getElementById(containerId);
  if (!shots.length) {
    el.innerHTML = `<div class="panel-card muted" style="grid-column:1/-1;">${esc(t("shots_empty"))}</div>`;
    return;
  }
  el.innerHTML = shots
    .map(
      (s, i) => `
      <button type="button" class="shot-card" onclick="openLightbox(${handlerArg(s.instance_id)},${handlerArg(s.filename)},${handlerArg(s.url)},${handlerArg(s.instance_name)})">
        <img class="shot-thumb" src="${esc(s.url)}" alt="${esc(s.filename)}" loading="lazy" />
        <div class="shot-meta">
          <div class="shot-name">${esc(s.filename)}</div>
          <div class="shot-sub">${esc(s.instance_name)} • ${s.size_kb} ${t("unit_kb")}</div>
        </div>
      </button>`
    )
    .join("");
}

async function loadInstanceWorlds() {
  if (!state.currentInstanceId) return;
  const id=state.currentInstanceId;
  const worlds = attachCachedWorldSizes(await api().list_worlds(id));
  if (id!==state.currentInstanceId) return;
  state.instanceWorlds = worlds;
  renderWorldsInto("instWorldsList", worlds);
}

async function loadInstanceScreenshots() {
  if (!state.currentInstanceId) return;
  const id=state.currentInstanceId;
  const shots = await api().list_screenshots(id);
  if (id!==state.currentInstanceId) return;
  renderShotsInto("instScreenshotsGrid", shots);
}

async function loadGlobalMedia() {
  const [worlds, shots] = await Promise.all([api().list_worlds(""), api().list_screenshots("")]);
  attachCachedWorldSizes(worlds);
  state.worlds = worlds;
  renderWorldsInto("globalWorldsList", worlds);
  renderShotsInto("globalScreenshotsGrid", shots);
}

window.openWorldDir = (iid, folder) => api().open_world_folder(iid, folder);

window.backupWorldZip = async (iid, folder) => {
  try {
    const res = await api().backup_world(iid, folder);
    if (res.stats) {
      state.systemStats = res.stats;
      renderSystemStats();
    }
    showToast(t("world_saved").replace("{name}",folder), "success");
  } catch (e) {
    showToast(String(e), "error");
  }
};

window.openLightbox = (iid, filename, url, instName) => {
  state.lightboxTarget = { iid, filename };
  document.getElementById("lightboxTitle").textContent = `${filename} (${instName})`;
  document.getElementById("lightboxImg").src = url;
  document.getElementById("lightboxModal").classList.remove("hidden");
};

window.toggleContent = async (filename) => {
  await editContent("toggle_content",filename);
};

window.deleteContent = async (filename) => {
  if (!confirm(`${t('confirm_delete')} «${filename}»?`)) return;
  await editContent("delete_content",filename);
};

async function startInstanceNow(id) {
  if (launches.has(id)) return;
  launches.add(id);
  renderInstances();
  updateInstanceRunningButtons();
  try { await api().launch_instance(id); }
  catch (e) {
    launches.delete(id);
    renderInstances();
    updateInstanceRunningButtons();
    showToast(String(e),"error");
  }
}

window.launchInst = (id) => showSmartLaunchPrompt(id);

window.stopInst = async (id) => {
  await api().stop_instance(id);
};

window.openInstanceDetail = openInstanceDetail;

let importingMrpack = false;
let libraryRefresh = null;

function refreshLibrary() {
  if (!window.pywebview?.api) return Promise.resolve();
  if (!libraryRefresh) {
    libraryRefresh = api().list_instances().then(instances => {
      state.instances = instances;
      renderInstances();
      updateImportButtons();
      refreshDiscoverTargetSelect();
    }).catch(error => {
      showToast(String(error?.message || error), "error");
    }).finally(() => { libraryRefresh = null; });
  }
  return libraryRefresh;
}

function updateImportButtons() {
  for (const button of document.querySelectorAll("[data-import-mrpack]")) {
    button.disabled = importingMrpack;
    (button.querySelector("span") || button).textContent = t(importingMrpack ? "mrpack_importing" : "btn_import_mrpack");
  }
}

window.importMrpackFromDisk = async () => {
  if (importingMrpack) return;
  importingMrpack = true;
  updateImportButtons();
  try {
    const instance = await api().import_mrpack_dialog();
    if (!instance) return;
    if (libraryRefresh) await libraryRefresh;
    await refreshLibrary();
    showToast(t("mrpack_imported") + " " + instance.name, "success");
    refreshSystemStats();
  } catch (error) {
    showToast(String(error?.message || error), "error");
  } finally {
    importingMrpack = false;
    updateImportButtons();
  }
};

window.selectAccount = async (id) => {
  if (!Wardrobe.maySwitch()) return;
  state.accounts = await api().set_active_account(id);
  renderAccounts();
  renderLibraryHeaderWidgets();
  Wardrobe.accountChanged();
};

window.deleteAccount = async (id) => {
  if (!Wardrobe.maySwitch() || !confirm(t('confirm_account')+'?')) return;
  state.accounts = await api().remove_account(id);
  renderAccounts();
  renderLibraryHeaderWidgets();
  Wardrobe.accountChanged();
};

/* Create Instance Modal */
let versionRequest = 0, loaderRequest = 0;
async function openCreateModal() {
  const owner=++versionRequest;
  const submit=document.getElementById("btnSubmitCreateInstance");
  const sel=document.getElementById("newInstMcVer");
  document.getElementById("createModal").classList.remove("hidden");
  document.getElementById("newInstName").focus();
  submit.disabled=true;
  ++loaderRequest;
  sel.replaceChildren(new Option(t("loading_txt"),""));
  try {
    const versions=state.mcVersions.length ? state.mcVersions : await api().get_mc_versions(!!state.settings.show_snapshots);
    if (owner!==versionRequest) return;
    if (!versions.length) throw Error(t("version_error"));
    state.mcVersions=versions;
    sel.replaceChildren(...versions.map(v=>new Option(`${v.id} (${v.type})`,v.id)));
    await loadCreateLoaderVersions();
  } catch (e) {
    if (owner!==versionRequest) return;
    sel.replaceChildren(new Option(t("version_error"),""));
    showToast(String(e),"error");
  }
}
window.openCreateModal = openCreateModal;

async function loadCreateLoaderVersions() {
  const seq=++loaderRequest;
  const wrap=document.getElementById("newInstLoaderVerWrap");
  const sel=document.getElementById("newInstLoaderVer");
  const submit=document.getElementById("btnSubmitCreateInstance");
  const mcVer=document.getElementById("newInstMcVer").value;
  const loader=state.newLoader;
  wrap.classList.toggle("hidden",loader==="vanilla");
  submit.disabled=true;
  sel.replaceChildren();
  if (!mcVer) return;
  if (loader==="vanilla") {
    submit.disabled=false;
    return;
  }
  sel.replaceChildren(new Option(t("loading_txt"),""));
  try {
    const vers=await api().get_loader_versions(loader,mcVer);
    if (seq!==loaderRequest) return;
    if (!vers.length) {
      sel.replaceChildren(new Option(`— (${mcVer})`,""));
      return;
    }
    sel.replaceChildren(...vers.map(v=>new Option(v,v)));
    submit.disabled=false;
  } catch (e) {
    if (seq!==loaderRequest) return;
    sel.replaceChildren(new Option(t("version_error"),""));
    showToast(String(e),"error");
  }
}

/* Modrinth and CurseForge */
function refreshDiscoverTargetSelect(preferredId = "") {
  const sel = document.getElementById("discoverTargetSelect");
  const prev = preferredId || sel.value || state.currentInstanceId;
  if (!state.instances.length) {
    sel.innerHTML = `<option value="">(${esc(t("create_pack_first"))})</option>`;
  } else {
    sel.innerHTML = state.instances
      .map((i) => `<option value="${esc(i.id)}">${esc(i.name)} (${esc(i.mc_version)} • ${esc(i.loader)})</option>`)
      .join("");
    if (prev && state.instances.some((i) => i.id === prev)) {
      sel.value = prev;
    }
  }
  renderDiscoverChips();
}

function renderDiscoverChips() {
  const cf = state.catalogSource === "curseforge";
  const page = document.getElementById("page-discover");
  page.classList.toggle("curseforge", cf);
  page.querySelector("h1").textContent = t(cf ? "cf_title" : "disc_title");
  page.querySelector(".subtitle").textContent = t(cf ? "cf_sub" : "disc_sub");
  page.querySelector(".target-inst-box").classList.toggle("hidden", state.discoverType === "modpack");
  page.querySelector(".target-inst-box .label-muted").textContent = t(cf ? "cf_target" : "where_install");
  document.getElementById("discoverSearchInput").placeholder = t(cf ? "cf_search" : "disc_search_ph");
  document.getElementById("cfWebsite").classList.toggle("hidden", !cf);
  const targetId = document.getElementById("discoverTargetSelect").value;
  const inst = state.instances.find((i) => i.id === targetId);
  document.getElementById("cfAddFile").classList.toggle("hidden", !cf || !inst || state.discoverType === "modpack" ||
    (state.discoverType === "mod" && inst.loader === "vanilla"));
  const box = document.getElementById("discoverFilterChips");
  if (!inst || state.discoverType === "modpack") {
    box.innerHTML = `<span class="badge">${esc(t(cf ? "cf_all" : "disc_all_chip"))}</span>`;
    return;
  }
  const loaderChip = state.discoverType === "mod" && inst.loader !== "vanilla" ? `<span class="${loaderBadgeClass(inst.loader)}">${esc(t("disc_loader"))} ${esc(inst.loader)}</span>` : "";
  box.innerHTML = `<span class="badge">${esc(t("disc_mc_ver"))} ${esc(inst.mc_version)}</span>${loaderChip}`;
}

const CATALOG_LIMIT = 20;
let searchSeq = 0, versionsSeq = 0;
function catalogFilters() {
  const type = state.discoverType;
  const target = document.getElementById("discoverTargetSelect").value;
  const inst = state.instances.find(i => i.id === target);
  const mc = type !== "modpack" ? inst?.mc_version || "" : "";
  const loader = type === "mod" && inst?.loader !== "vanilla" ? inst?.loader || "" : "";
  const query = document.getElementById("discoverSearchInput").value.trim();
  const sort = document.getElementById("discoverSortSelect").value;
  return {cf: state.catalogSource === "curseforge", type, target, mc, loader, query, sort};
}

async function openCurseForge(hit, filters, fileId = "") {
  try {
    const {type, query, sort, mc, loader} = filters;
    const opened = hit
      ? await api().open_curseforge_project(type, hit.slug, fileId)
      : await api().open_curseforge_search(query, type, mc, loader, sort);
    if (!opened) throw new Error();
  } catch {
    showToast(t("cf_browser_error"), "error");
  }
}

function catalogCard(h, filters, index) {
  const {cf} = filters;
  const card = document.createElement("article");
  card.className = "mod-card";
  const dl = Intl.NumberFormat(window.pcatLang || "en", {notation:"compact"}).format(h.downloads || 0);
  const tags = (h.display_categories || h.categories || []).slice(0, 3);
  card.innerHTML = `
    <div class="mod-card-head">
      <img class="mod-icon" loading="${index < 6 ? "eager" : "lazy"}" referrerpolicy="no-referrer" alt="" />
      <div>
        <div class="mod-title" title="${esc(h.title)}">${esc(h.title)}</div>
        <div class="mod-author">${esc(t("by_author"))} ${esc(h.author)}</div>
      </div>
    </div>
    <div class="mod-desc" title="${esc(h.description || "")}">${esc(h.description || "")}</div>
    <div class="mod-tags">${tags.map(tag => `<span class="mod-tag">${esc(tag)}</span>`).join("")}</div>
    <div class="mod-foot">
      <span class="mod-downloads">${Library.glyph("import",15)} ${dl}</span>
      <div class="catalog-actions">
        <button class="btn btn-ghost btn-sm" data-catalog-action="versions">${esc(t("btn_versions"))}</button>
        ${cf ? `<button class="btn btn-ghost btn-sm catalog-site" title="${esc(t("cf_site"))}" aria-label="${esc(t("cf_site"))}">${Library.glyph("shortcut",14)}</button>` : ""}
        <button class="btn btn-primary btn-sm" data-catalog-action="install">${esc(cf && filters.type === "modpack" ? t("cf_install_pack") : t("btn_install"))}</button>
      </div>
    </div>`;
  const icon = card.querySelector("img");
  icon.onerror = () => { icon.onerror = null; icon.src = DEFAULT_AVATAR; };
  icon.src = h.icon_url || DEFAULT_AVATAR;
  const versions = card.querySelector('[data-catalog-action="versions"]');
  versions.onclick = () => openVersionsModal(h, filters);
  card.querySelector('[data-catalog-action="install"]').onclick = () =>
    cf ? installCurseForge(h.project_id, "", filters) : installModrinth(h.project_id, "", filters);
  const site = card.querySelector(".catalog-site");
  if (site) site.onclick = () => openCurseForge(h, filters);
  return card;
}

async function runCatalogSearch(offset = 0, filters = catalogFilters()) {
  const seq = ++searchSeq;
  const {cf, type, mc, loader, query, sort} = filters;
  const grid = document.getElementById("modrinthResults");
  const pages = document.getElementById("catalogPages");
  pages.classList.add("hidden");
  grid.innerHTML = '<div class="skeleton-card"></div>'.repeat(6);
  try {
    const args = [query, type, mc, loader, sort, offset];
    const res = cf ? await api().search_curseforge(...args) : await api().search_modrinth(...args);
    if (seq !== searchSeq) return;
    const hits = res.hits || [];
    if (!hits.length) {
      grid.innerHTML = `<div class="panel-card muted">${esc(t("disc_empty"))}</div>`;
    } else {
      grid.replaceChildren(...hits.map((h, i) => catalogCard(h, filters, i)));
    }
    const total = Math.min(Number(res.total_hits) || hits.length, cf ? 10000 : Infinity);
    const changePage = next => {
      document.querySelector(".main-view").scrollTop = 0;
      document.getElementById("discoverSearchInput").value = query;
      runCatalogSearch(next, filters);
    };
    if (offset || total > CATALOG_LIMIT) {
      pages.classList.remove("hidden");
      const prev = document.getElementById("catalogPrev"), next = document.getElementById("catalogNext");
      prev.disabled = !offset;
      next.disabled = offset + CATALOG_LIMIT >= total || !hits.length;
      prev.onclick = () => changePage(Math.max(0, offset - CATALOG_LIMIT));
      next.onclick = () => changePage(offset + CATALOG_LIMIT);
      document.getElementById("catalogCount").textContent = `${1 + offset / CATALOG_LIMIT} / ${Math.ceil(total / CATALOG_LIMIT)}`;
    }
  } catch {
    if (seq !== searchSeq) return;
    grid.innerHTML = `<div class="panel-card muted">${esc(t("catalog_error"))} <button class="btn btn-secondary btn-sm">${esc(t("catalog_retry"))}</button></div>`;
    grid.querySelector("button").onclick = () => runCatalogSearch(offset, filters);
  }
}

async function installModrinth(projectId, versionId, {target, type}) {
  if (type !== "modpack" && !target) return showToast(t("create_pack_first"), "error");
  if (type === "mod" && state.instances.find(i => i.id === target)?.loader === "vanilla") {
    return showToast(t("wrong_loader"), "error");
  }
  await api().install_modrinth_item(target, projectId, type, versionId);
}

async function installCurseForge(projectId, versionId, {target, type}) {
  if (type !== "modpack" && !target) return showToast(t("create_pack_first"), "error");
  if (type === "mod" && state.instances.find(i => i.id === target)?.loader === "vanilla") {
    return showToast(t("wrong_loader"), "error");
  }
  await api().install_curseforge_item(target || "", projectId, type, versionId);
}

async function openVersionsModal(hit, filters) {
  const seq = ++versionsSeq;
  const {cf, mc, loader} = filters;
  const modal = document.getElementById("versionsModal");
  document.getElementById("verModalTitle").textContent = hit.title;
  const list = document.getElementById("versionsList");
  list.textContent = t("catalog_versions_loading");
  modal.classList.remove("hidden");
  modal.querySelector(".modal-body").scrollTop = 0;
  try {
    const vers = cf ? await api().get_curseforge_versions(hit.project_id, mc, loader)
                    : await api().get_modrinth_versions(hit.project_id, mc, loader);
    if (seq !== versionsSeq) return;
    if (!vers.length) {
      list.textContent = t("catalog_versions_empty");
      return;
    }
    list.replaceChildren(...vers.slice(0, 25).map(v => {
      const row = document.createElement("div");
      row.className = "content-row";
      const info = [v.game_versions, v.loaders].map(group => (group || []).join(", ")).filter(Boolean);
      row.innerHTML = `<div><div class="content-name">${esc(v.name || v.version_number)}</div>
          <div class="content-size">${esc(info.join(" • "))}</div></div>
        <div class="catalog-actions">
          <button class="btn btn-primary btn-sm" data-catalog-action="install">${esc(cf && filters.type === "modpack" ? t("cf_install_pack") : t("btn_install"))}</button>
          ${cf ? `<button class="btn btn-ghost btn-sm" data-catalog-action="site" title="${esc(t("cf_file"))}" aria-label="${esc(t("cf_file"))}">${Library.glyph("shortcut",14)}</button>` : ""}
        </div>`;
      row.querySelector('[data-catalog-action="install"]').onclick = () => {
        modal.classList.add("hidden");
        return cf ? installCurseForge(hit.project_id, v.id, filters)
                  : installModrinth(hit.project_id, v.id, filters);
      };
      const site = row.querySelector('[data-catalog-action="site"]');
      if (site) site.onclick = () => openCurseForge(hit, filters, v.id);
      return row;
    }));
  } catch {
    if (seq === versionsSeq) list.textContent = t("catalog_error");
  }
}

/* Init & Bindings */
window.addEventListener("pywebviewready", async () => {
  const boot = await api().get_bootstrap_data();
  state.settings = boot.settings || {};
  Library.restore(state.settings);
  window.restoreCatModel?.(state.settings.cat_model);
  window.restoreCatsReturned?.(state.settings.cats_returned);
  state.accounts = boot.accounts || { active_id: null, accounts: [] };
  state.instances = boot.instances || [];
  state.javas = boot.javas || [];
  state.systemStats = boot.system_stats || state.systemStats;

  const langSel = document.getElementById("setLanguage");
  window.applyTranslations(state.settings.language);
  if (langSel && window.PCAT_LANGUAGES) {
    langSel.innerHTML = window.PCAT_LANGUAGES.map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join("");
    langSel.value = window.pcatLang;
  }

  document.getElementById("setDefaultRam").value = state.settings.default_ram_mb || 4096;
  document.getElementById("setRamVal").textContent = `${state.settings.default_ram_mb || 4096} ${t("unit_mb")}`;
  document.getElementById("setDefaultJvm").value = state.settings.default_jvm_args || "";
  document.getElementById("setShowSnapshots").checked = !!state.settings.show_snapshots;
  document.getElementById("setCloseOnLaunch").checked = !!state.settings.close_on_launch;
  document.getElementById("setDataDir").textContent = boot.data_dir || "";
  renderSystemStats();

  renderInstances();
  renderAccounts();
  renderJavaList();
  Wardrobe.header();
  Wardrobe.prefetch();
  refreshDiscoverTargetSelect();
  refreshSystemStats();
  if (boot.shortcut_instance_id && state.instances.some(item => item.id === boot.shortcut_instance_id)) {
    openInstanceDetail(boot.shortcut_instance_id);
  }
});

function refreshAllTranslatedViews() {
  renderSystemStats();
  renderInstances();
  renderAccounts();
  renderJavaList();
  renderDiscoverChips();
  Wardrobe.translate();
  if (document.getElementById("page-discover").classList.contains("active")) {
    runCatalogSearch();
  }
}

document.getElementById("btnWinMin").onclick = () => api().win_minimize();
document.getElementById("btnWinMax").onclick = () => api().win_toggle_maximize();
document.getElementById("btnWinClose").onclick = () => api().win_close();

document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.onclick = () => switchPage(btn.dataset.page);
});
document.getElementById("sidebarAccountBtn").onclick = () => switchPage("accounts");

document.getElementById("btnOpenCreateModal").onclick = openCreateModal;
document.getElementById("btnImportMrpack").onclick = importMrpackFromDisk;
document.getElementById("btnImportFolder").onclick = async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try { await api().import_instance_directory_dialog(); }
  catch (error) { showToast(String(error?.message || error), "error"); }
  finally { button.disabled = false; }
};
document.getElementById("btnRefreshInstances").onclick = async event => {
  const btn = event.currentTarget;
  btn.disabled = true;
  try { await Promise.all([refreshLibrary(), new Promise(done=>setTimeout(done,380))]); }
  finally { btn.disabled = false; }
};
window.addEventListener("focus", () => {
  if (document.getElementById("page-library").classList.contains("active")) refreshLibrary();
});
document.getElementById("btnCloseCreateModal").onclick = () => document.getElementById("createModal").classList.add("hidden");
document.getElementById("btnCancelCreateModal").onclick = () => document.getElementById("createModal").classList.add("hidden");
document.addEventListener("keydown", event => {
  const modal = document.querySelector("#createModal:not(.hidden),#versionsModal:not(.hidden)");
  if (!modal || document.querySelector("dialog[open]")) return;
  if (event.key === "Escape") {
    document.getElementById(modal.id === "createModal" ? "btnCloseCreateModal" : "btnCloseVerModal").click();
  } else if (event.key === "Tab") {
    const items = [...modal.querySelectorAll("button:enabled, input:enabled, select:enabled")].filter(item=>item.offsetWidth);
    const first=items[0], last=items.at(-1);
    if (!modal.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
});
document.getElementById("btnCloseVerModal").onclick = () => document.getElementById("versionsModal").classList.add("hidden");

document.querySelectorAll("#newInstLoaders .loader-pill").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll("#newInstLoaders .loader-pill").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.newLoader = btn.dataset.loader;
    loadCreateLoaderVersions();
  };
});
document.getElementById("newInstMcVer").onchange = loadCreateLoaderVersions;

document.getElementById("btnSubmitCreateInstance").onclick = async () => {
  const name = document.getElementById("newInstName").value.trim();
  const mcVer = document.getElementById("newInstMcVer").value;
  const loaderVer = state.newLoader === "vanilla" ? "" : document.getElementById("newInstLoaderVer").value || "";
  if (!mcVer || (!loaderVer && state.newLoader !== "vanilla")) { showToast(t("version_error"),"error");return; }
  const submit=document.getElementById("btnSubmitCreateInstance");
  if (submit.disabled) return;
  submit.disabled=true;
  try {
  const created = await api().create_instance(name || `MC ${mcVer} (${state.newLoader})`, mcVer, state.newLoader, loaderVer);
  state.instances = await api().list_instances();
  renderInstances();
  refreshDiscoverTargetSelect();
  document.getElementById("createModal").classList.add("hidden");
  document.getElementById("newInstName").value = "";
  showToast(`${t("pack_created")} · ${created.name}`, "success");
  } finally { submit.disabled=false; }
};

/* Instance Detail Bindings */
document.getElementById("btnBackToLibrary").onclick = () => switchPage("library");
document.getElementById("btnInstOpenFolder").onclick = () => api().open_instance_folder(state.currentInstanceId, "");
document.getElementById("btnInstShortcut").onclick = () => createInstanceShortcut(state.currentInstanceId);
document.getElementById("btnChangeInstanceIcon").onclick = () => changeInstanceIcon(state.currentInstanceId);
document.getElementById("btnResetInstanceIcon").onclick = async () => {
  try {
    const updated = await api().clear_instance_icon(state.currentInstanceId);
    state.instances = state.instances.map(item => item.id === updated.id ? updated : item);
    renderInstances();
    showToast(t("instance_icon_reset"), "success");
  } catch (error) {
    showToast(String(error?.message || error), "error");
  }
};
document.getElementById("btnInstLaunch").onclick = () => launchInst(state.currentInstanceId);
const smartCheckDialog = document.getElementById("smartCheckDialog");
let pendingSmartLaunchId = null;
let smartRequest = 0;
smartCheckDialog.addEventListener("cancel", () => { smartRequest++; pendingSmartLaunchId = null; });
function showSmartLaunchPrompt(instanceId) {
  smartRequest++;
  if (!instanceId) return;
  pendingSmartLaunchId = instanceId;
  document.getElementById("smartCheckPrompt").classList.remove("hidden");
  document.getElementById("smartCheckList").classList.add("hidden");
  document.getElementById("smartCheckPromptActions").classList.remove("hidden");
  document.getElementById("smartCheckResultActions").classList.add("hidden");
  document.getElementById("btnContinueSmartLaunch").classList.add("hidden");
  document.getElementById("smartCheckSummary").textContent = "";
  if (!smartCheckDialog.open) smartCheckDialog.showModal();
}

async function runSmartCheck(instanceId, launchAfterCheck = false) {
  if (!instanceId) return;
  const request = ++smartRequest;
  pendingSmartLaunchId = launchAfterCheck ? instanceId : null;
  const list = document.getElementById("smartCheckList");
  const summary = document.getElementById("smartCheckSummary");
  list.innerHTML = `<div class="smart-check-loading">${esc(t("smart_check_running"))}</div>`;
  document.getElementById("smartCheckPrompt").classList.add("hidden");
  list.classList.remove("hidden");
  document.getElementById("smartCheckPromptActions").classList.add("hidden");
  document.getElementById("smartCheckResultActions").classList.remove("hidden");
  const proceed = document.getElementById("btnContinueSmartLaunch");
  proceed.classList.toggle("hidden", !launchAfterCheck);
  proceed.disabled = true;
  summary.textContent = t("smart_check_running");
  if (!smartCheckDialog.open) smartCheckDialog.showModal();
  try {
    const report = await api().check_instance_readiness(instanceId);
    if (request !== smartRequest || !smartCheckDialog.open) return;
    const warningCount = report.checks.filter((check) => check.status !== "ok").length;
    summary.textContent = warningCount ? t("smart_check_summary_warn").replace("{count}", warningCount) : t("smart_check_summary_ok");
    const details = {
      profile: (check) => t("smart_check_profile_detail").replace("{version}", check.version || "?").replace("{loader}", check.loader || "?"),
      game_files: (check) => t(check.status === "ok" ? "smart_check_files_ok" : "smart_check_files_missing"),
      java: (check) => t(check.status === "ok" ? "smart_check_java_ok" : check.custom ? "smart_check_java_custom_missing" : "smart_check_java_missing").replaceAll("{required}", check.required).replaceAll("{found}", check.found || "—"),
      memory: (check) => t(check.status === "ok" ? "smart_check_memory_ok" : "smart_check_memory_warn").replace("{allocated}", check.allocated).replace("{available}", check.available || "—"),
      mods: (check) => {
        let message = t(check.empty ? "smart_check_mods_empty" : "smart_check_mods_ok").replace("{count}", check.count);
        if (check.disabled) message += " " + t("smart_check_mods_disabled").replace("{count}", check.disabled);
        return message;
      },
      account: (check) => t(check.status === "ok" ? "smart_check_account_ok" : "smart_check_account_missing").replace("{name}", check.username || "")
    };
    list.innerHTML = report.checks.map((check) => `
      <article class="smart-check-row ${check.status === "ok" ? "is-ok" : "is-warning"}">
        <span class="smart-check-mark" aria-hidden="true">${check.status === "ok" ? "✓" : "!"}</span>
        <div><strong>${esc(t("smart_check_" + check.id))}</strong><p>${esc(details[check.id]?.(check) || "")}</p></div>
        <span class="smart-check-state">${esc(t(check.status === "ok" ? "smart_check_ok" : "smart_check_attention"))}</span>
      </article>`).join("");
  } catch (error) {
    if (request !== smartRequest || !smartCheckDialog.open) return;
    summary.textContent = t("smart_check_failed");
    list.innerHTML = `<div class="smart-check-loading">${esc(String(error?.message || error))}</div>`;
  } finally {
    if (request === smartRequest) proceed.disabled = false;
  }
}
document.getElementById("btnSmartCheck").onclick = () => runSmartCheck(state.currentInstanceId, false);
document.getElementById("btnSmartPromptCheck").onclick = () => runSmartCheck(pendingSmartLaunchId, true);
document.getElementById("btnSmartPromptSkip").onclick = () => {
  const id = pendingSmartLaunchId;
  pendingSmartLaunchId = null;
  smartCheckDialog.close();
  startInstanceNow(id);
};
const closeSmartCheck = () => { smartRequest++; pendingSmartLaunchId = null; smartCheckDialog.close(); };
document.getElementById("btnSmartPromptCancel").onclick = closeSmartCheck;
document.getElementById("btnCloseSmartCheck").onclick = closeSmartCheck;
document.getElementById("btnDoneSmartCheck").onclick = closeSmartCheck;
document.getElementById("btnContinueSmartLaunch").onclick = () => {
  const id = pendingSmartLaunchId;
  pendingSmartLaunchId = null;
  smartCheckDialog.close();
  startInstanceNow(id);
};
document.getElementById("btnInstStop").onclick = () => stopInst(state.currentInstanceId);
document.getElementById("btnInstClone").onclick = async () => {
  state.instances = await api().clone_instance(state.currentInstanceId);
  renderInstances();
  refreshDiscoverTargetSelect();
  showToast(t("pack_cloned"), "success");
};
document.querySelectorAll("#instTabs .tab-btn").forEach((b) => {
  b.onclick = () => switchInstanceTab(b.dataset.tab);
});
document.getElementById("instContentSearch").oninput = renderFilteredContentList;
document.getElementById("btnInstFpsProfile").onclick = async () => {
  const inst = state.instances.find(item => item.id === state.currentInstanceId);
  if (!inst) return;
  const key = inst.fps_profile?.enabled ? "confirm_fps_restore" : "confirm_fps_profile";
  if (!confirm(t(key))) return;
  const button = document.getElementById("btnInstFpsProfile");
  busyTools.add(button);
  button.disabled = true;
  try { await api().toggle_fps_profile(inst.id); }
  catch (error) { showToast(String(error?.message || error), "error"); }
  finally { busyTools.delete(button); updateInstanceRunningButtons(); }
};
document.getElementById("btnInstUpdateSafe").onclick = async () => {
  const inst = state.instances.find(item => item.id === state.currentInstanceId);
  if (!inst || !confirm(t("confirm_safe_update"))) return;
  const button = document.getElementById("btnInstUpdateSafe");
  busyTools.add(button);
  button.disabled = true;
  try { await api().update_instance_from_mrpack_dialog(inst.id); }
  catch (error) { showToast(String(error?.message || error), "error"); }
  finally { busyTools.delete(button); updateInstanceRunningButtons(); }
};

document.getElementById("btnEnableAllContent").onclick = async () => {
  await editContent("set_all_content_enabled",true);
};
document.getElementById("btnDisableAllContent").onclick = async () => {
  await editContent("set_all_content_enabled",false);
};
document.getElementById("btnOpenBackupsDir").onclick = () => api().open_backups_folder();
document.getElementById("btnAddLocalContent").onclick = async () => {
  await editContent("pick_and_add_content");
};
function browseInstanceCatalog(source) {
  const map = { mods: "mod", resourcepacks: "resourcepack", shaderpacks: "shader" };
  state.discoverType = map[state.currentContentKind] || "mod";
  document.querySelectorAll("#discoverTypeTabs .pill-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.ptype === state.discoverType);
  });
  switchPage(source, state.currentInstanceId);
}
document.getElementById("btnBrowseModrinthForInst").onclick = () => browseInstanceCatalog("discover");
document.getElementById("btnBrowseCurseForgeForInst").onclick = () => browseInstanceCatalog("curseforge");

document.getElementById("cfgInstRam").oninput = (e) => {
  document.getElementById("cfgInstRamVal").textContent = `${e.target.value} ${t("unit_mb")}`;
};
document.getElementById("btnSaveInstCfg").onclick = async () => {
  await api().update_instance(state.currentInstanceId, {
    name: document.getElementById("cfgInstName").value.trim(),
    ram_mb: Number(document.getElementById("cfgInstRam").value),
    java_path: document.getElementById("cfgInstJava").value,
    jvm_args: document.getElementById("cfgInstJvm").value,
  });
  state.instances = await api().list_instances();
  renderInstances();
  const updated=state.instances.find(i=>i.id===state.currentInstanceId);
  if (updated) document.getElementById("instDetailName").textContent=updated.name;
  refreshDiscoverTargetSelect();
  showToast(t("saved_settings"), "success");
};
document.getElementById("btnDeleteInstance").onclick = async () => {
  try {
    const name = state.instances.find(i=>i.id===state.currentInstanceId)?.name;
    if (!confirm(`${t("confirm_instance")} «${name}»?`)) return;
    const removed = state.currentInstanceId;
    state.instances = await api().delete_instance(removed);
    Library.forget(removed);
    state.currentInstanceId=null;
    refreshDiscoverTargetSelect();
    renderInstances();
    switchPage("library");
    showToast(t("pack_deleted"), "info");
  } catch (e) {
    showToast(String(e), "error");
  }
};

/* Media & Lightbox Bindings */
document.querySelectorAll("#mediaSubTabs .pill-tab").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#mediaSubTabs .pill-tab").forEach((t) => t.classList.remove("active"));
    b.classList.add("active");
    const isWorlds = b.dataset.mtab === "worlds";
    document.getElementById("mediaWorldsWrap").classList.toggle("hidden", !isWorlds);
    document.getElementById("mediaShotsWrap").classList.toggle("hidden", isWorlds);
  };
});
document.getElementById("btnRefreshMedia").onclick = loadGlobalMedia;
document.getElementById("btnMediaBackupsDir").onclick = () => api().open_backups_folder();
const closeLightbox = () => document.getElementById("lightboxModal").classList.add("hidden");
document.getElementById("btnCloseLightbox").onclick = closeLightbox;
document.getElementById("btnDoneLightbox").onclick = closeLightbox;
document.getElementById("btnDeleteLightboxShot").onclick = async () => {
  if (!state.lightboxTarget) return;
  if (!confirm(`${t('confirm_delete')} «${state.lightboxTarget.filename}»?`)) return;
  await api().delete_screenshot(state.lightboxTarget.iid, state.lightboxTarget.filename);
  closeLightbox();
  showToast(t("screenshot_deleted"), "info");
  if (document.getElementById("page-media").classList.contains("active")) loadGlobalMedia();
  if (document.getElementById("page-instance").classList.contains("active")) loadInstanceScreenshots();
};

/* Discover Bindings */
document.querySelectorAll("#discoverTypeTabs .pill-tab").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll("#discoverTypeTabs .pill-tab").forEach((t) => t.classList.remove("active"));
    b.classList.add("active");
    state.discoverType = b.dataset.ptype;
    renderDiscoverChips();
    runCatalogSearch();
  };
});
document.getElementById("discoverTargetSelect").onchange = () => {
  renderDiscoverChips();
  runCatalogSearch();
};
document.getElementById("btnDiscoverSearch").onclick = () => runCatalogSearch();
document.getElementById("discoverSearchInput").onkeydown = (e) => {
  if (e.key === "Enter" && !e.isComposing) runCatalogSearch();
};
document.getElementById("discoverSortSelect").onchange = (event) => {
  state.catalogSort[state.catalogSource] = event.target.value;
  runCatalogSearch();
};
document.getElementById("cfWebsite").onclick = () => openCurseForge(null, catalogFilters());
document.getElementById("cfAddFile").onclick = async (event) => {
  const {type, target} = catalogFilters();
  const kind = {mod:"mods", resourcepack:"resourcepacks", shader:"shaderpacks"}[type];
  if (!target || !kind) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api().pick_and_add_content(target, kind);
    await refreshLibrary();
  } finally {
    button.disabled = false;
  }
};

/* Accounts Bindings */
document.getElementById("btnMicrosoftLogin").onclick = async () => {
  if (!Wardrobe.maySwitch()) return;
  try {
    await api().start_microsoft_login();
  } catch (error) {
    showToast(String(error?.message || error), "error");
  }
};
window.playDemo = async () => {
  const active = (state.accounts.accounts || []).find(account => account.id === state.accounts.active_id);
  if (!active) {
    demoLaunchAfterLogin = true;
    switchPage("accounts");
    showToast(t("demo_signin_required"), "info");
    document.getElementById("btnMicrosoftLogin").click();
    return;
  }
  const demoId = ".pcat-demo";
  if (launches.has(demoId)) return;
  launches.add(demoId);
  try {
    await api().launch_demo();
  } catch (error) {
    launches.delete(demoId);
    showToast(String(error?.message || error), "error");
  }
};
document.getElementById("btnPlayDemo").onclick = window.playDemo;
document.getElementById("btnDeleteDemoData").onclick = async () => {
  document.getElementById("demoOptions").focus();
  if (!confirm(t("confirm_delete_demo_data"))) return;
  try {
    const deleted = await api().delete_demo_data();
    showToast(t(deleted ? "demo_data_deleted" : "demo_data_empty"), deleted ? "success" : "info");
  } catch (error) {
    showToast(String(error?.message || error), "error");
  }
};
const cancelMsaModal = async () => {
  document.getElementById("msaAuthModal").classList.add("hidden");
  await api().cancel_microsoft_login();
};
document.getElementById("btnCloseMsaModal").onclick = cancelMsaModal;
document.getElementById("btnCancelMsaModal").onclick = cancelMsaModal;

/* Settings Bindings */
document.getElementById("setDefaultRam").oninput = (e) => {
  document.getElementById("setRamVal").textContent = `${e.target.value} ${t("unit_mb")}`;
};
const launcherUpdateStatus = document.getElementById("launcherUpdateStatus");
window.addEventListener("pywebviewready", async () => {
  try {
    const version = await api().get_launcher_version();
    if (version) document.getElementById("launcherCurrentVersion").textContent = `v${version}`;
  } catch (_) {}
});
document.getElementById("btnCheckLauncherUpdate").onclick = async () => {
  const checkButton = document.getElementById("btnCheckLauncherUpdate");
  const installButton = document.getElementById("btnInstallLauncherUpdate");
  checkButton.disabled = true;
  installButton.classList.add("hidden");
  launcherUpdateStatus.textContent = t("updater_checking");
  try {
    const result = await api().check_launcher_updates();
    const latest = result.latest_version || result.current_version || "";
    if (result.status === "up_to_date") {
      launcherUpdateStatus.textContent = t("updater_current").replace("{version}", latest);
    } else if (result.status === "available") {
      launcherUpdateStatus.textContent = t("updater_available").replace("{version}", latest);
      if (result.installable) installButton.classList.remove("hidden");
      else launcherUpdateStatus.textContent += ` ${t("updater_asset_missing")}`;
    } else if (result.status === "asset_missing") {
      launcherUpdateStatus.textContent = t("updater_asset_missing");
    } else if (result.status === "checksum_missing") {
      launcherUpdateStatus.textContent = t("updater_checksum_missing");
    } else if (result.status === "no_release") {
      launcherUpdateStatus.textContent = t("updater_no_release");
    } else {
      launcherUpdateStatus.textContent = t("updater_network_error");
    }
  } catch {
    launcherUpdateStatus.textContent = t("updater_network_error");
  } finally {
    checkButton.disabled = false;
  }
};
document.getElementById("btnInstallLauncherUpdate").onclick = async () => {
  const installButton = document.getElementById("btnInstallLauncherUpdate");
  const checkButton = document.getElementById("btnCheckLauncherUpdate");
  installButton.disabled = true;
  checkButton.disabled = true;
  launcherUpdateStatus.textContent = t("updater_installing");
  try {
    await api().install_launcher_update();
    launcherUpdateStatus.textContent = t("updater_install_start");
  } catch (error) {
    launcherUpdateStatus.textContent = `${t("updater_install_error")} ${String(error?.message || error)}`;
    installButton.disabled = false;
    checkButton.disabled = false;
  }
};
document.getElementById("btnUninstallLauncher").onclick = async event => {
  if (!window.confirm(t("uninstall_confirm"))) return;
  const button = event.currentTarget;
  const status = document.getElementById("launcherUninstallStatus");
  button.disabled = true;
  status.textContent = t("uninstall_start");
  try {
    await api().uninstall_launcher();
  } catch (error) {
    status.textContent = `${t("uninstall_error")} ${String(error?.message || error)}`;
    button.disabled = false;
  }
};

document.getElementById("btnSaveGlobalSettings").onclick = async () => {
  state.settings = await api().save_settings({
    default_ram_mb: Number(document.getElementById("setDefaultRam").value),
    default_jvm_args: document.getElementById("setDefaultJvm").value,
    show_snapshots: document.getElementById("setShowSnapshots").checked,
    close_on_launch: document.getElementById("setCloseOnLaunch").checked,
    language: document.getElementById("setLanguage").value || window.PCAT_DEFAULT_LANGUAGE,
  });
  if (window.applyTranslations) {
    window.applyTranslations(state.settings.language);
  }
  refreshAllTranslatedViews();
  state.mcVersions = [];
  showToast(window.t ? window.t("saved_settings", "Налаштування збережено!") : "Налаштування збережено!", "success");
};

document.getElementById("setLanguage").onchange = async (e) => {
  const lang = e.target.value || window.PCAT_DEFAULT_LANGUAGE;
  if (window.applyTranslations) window.applyTranslations(lang);
  refreshAllTranslatedViews();
  state.settings = await api().save_settings({ language: lang });
  showToast(window.t ? window.t("saved_settings") : "Saved!", "success");
};
document.getElementById("btnRescanJava").onclick = async () => {
  state.javas = await api().scan_javas();
  renderJavaList();
  showToast(`${t("java_found")} · ${state.javas.length}`, "info");
};
document.querySelectorAll("[data-dl-java]").forEach((btn) => {
  btn.onclick = () => api().download_java(Number(btn.dataset.dlJava));
});

const crashDialog = document.getElementById("modCrashDialog");
const crashMessage = document.getElementById("modCrashMessage");
const repairButton = document.getElementById("btnRepairMods");
const undoRepairButton = document.getElementById("btnUndoModRepair");
const closeCrashButton = document.getElementById("btnCloseModCrash");
const crashQueue = [];
let currentCrash = null;

function showNextCrash() {
  if (crashDialog.open || !crashQueue.length) return;
  currentCrash = crashQueue.shift();
  const pack = state.instances.find(item => item.id === currentCrash.instance_id);
  document.getElementById("modCrashPack").textContent = pack?.name || currentCrash.instance_id;
  crashMessage.textContent = t("crash_detected");
  repairButton.classList.remove("hidden");
  undoRepairButton.classList.add("hidden");
  crashDialog.showModal();
}

function queueModCrash(crash) {
  crashQueue.push(crash);
  showNextCrash();
}

function setRepairBusy(busy) {
  repairButton.disabled = busy;
  undoRepairButton.disabled = busy;
  closeCrashButton.disabled = busy;
}

closeCrashButton.onclick = () => crashDialog.close();
crashDialog.oncancel = event => { if (closeCrashButton.disabled) event.preventDefault(); };
crashDialog.onclose = showNextCrash;
repairButton.onclick = async () => {
  const { instance_id, repair_ticket } = currentCrash;
  setRepairBusy(true);
  crashMessage.textContent = t("crash_analyzing");
  try {
    const result = await api().repair_mod_crash(instance_id, repair_ticket);
    repairButton.classList.add("hidden");
    if (result.changed) {
      crashMessage.textContent = t("crash_cause_" + result.reason) + " "
        + t("crash_disabled") + " " + result.filename + ". " + t("crash_retry");
      undoRepairButton.classList.remove("hidden");
    } else {
      crashMessage.textContent = t("crash_unknown")
        + (result.mods?.length ? " " + result.mods.join(", ") : "");
    }
  } catch (error) {
    crashMessage.textContent = String(error?.message || error);
  } finally {
    setRepairBusy(false);
  }
};

undoRepairButton.onclick = async () => {
  const { instance_id, repair_ticket } = currentCrash;
  setRepairBusy(true);
  try {
    await api().undo_mod_repair(instance_id, repair_ticket);
    undoRepairButton.classList.add("hidden");
    crashMessage.textContent = t("crash_restored");
  } catch (error) {
    crashMessage.textContent = String(error?.message || error);
  } finally {
    setRepairBusy(false);
  }
};

const friendsChatDialog = document.getElementById("friendsChatDialog");
let chatPeer = null;
let chatRefreshBusy = false;
function openFriendsChat() {
  friendsChatDialog.showModal();
  refreshChatContacts();
}
async function refreshChatContacts() {
  const list = document.getElementById("chatContactsList");
  try {
    let contacts = await api().list_chat_contacts();
    if (chatPeer && !contacts.some(item => item.uuid === chatPeer.uuid)) {
      contacts = [{uuid: chatPeer.uuid, name: chatPeer.name, unread: 0}, ...contacts];
    }
    if (!contacts.length) { list.innerHTML = `<p class="muted">${esc(t("fr_chat_empty"))}</p>`; return; }
    list.innerHTML = contacts.map(contact => `<button class="chat-contact ${chatPeer?.uuid === contact.uuid ? "active" : ""}" onclick="openChatThread(${handlerArg(contact.uuid)},${handlerArg(contact.name)})"><span class="chat-contact-name">${esc(contact.name)}</span>${contact.unread ? `<span class="chat-unread">${Math.min(99, contact.unread)}</span>` : ""}</button>`).join("");
  } catch (error) { list.innerHTML = `<p class="muted">${esc(String(error?.message || error))}</p>`; }
}
async function refreshChatBadge() {
  const badge = document.getElementById("chatUnreadCount");
  if (!badge || !state.accounts?.active_id) { if (badge) badge.hidden = true; return; }
  try {
    const contacts = await api().list_chat_contacts();
    const count = contacts.reduce((sum, item) => sum + Number(item.unread || 0), 0);
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = count === 0;
  } catch { badge.hidden = true; }
}
async function refreshChatThread() {
  if (!chatPeer || chatRefreshBusy) return;
  const peer = {...chatPeer};
  chatRefreshBusy = true;
  try {
    const messages = await api().get_chat_messages(peer.uuid);
    if (!friendsChatDialog.open || chatPeer?.uuid !== peer.uuid) return;
    const active = state.accounts.accounts.find(item => item.id === state.accounts.active_id);
    const ownUuid = String(active?.uuid || "").replaceAll("-", "").toLowerCase();
    const box = document.getElementById("chatMessages");
    const oldHeight = box.scrollHeight;
    box.innerHTML = messages.length ? messages.map(message => {
      const mine = String(message.sender_uuid).replaceAll("-", "").toLowerCase() === ownUuid;
      const time = new Date(Number(message.created_at) * 1000).toLocaleTimeString(window.pcatLang || "en", {hour:"2-digit",minute:"2-digit"});
      return `<article class="chat-message ${mine ? "mine" : ""}">${esc(message.body)}<time>${esc(time)}</time></article>`;
    }).join("") : `<p class="muted">${esc(t("fr_chat_no_messages"))}</p>`;
    if (box.scrollHeight !== oldHeight) box.scrollTop = box.scrollHeight;
    refreshChatContacts();
    refreshChatBadge();
  } catch (error) { document.getElementById("chatMessages").innerHTML = `<p class="muted">${esc(String(error?.message || error))}</p>`; }
  finally { chatRefreshBusy = false; }
}
window.openChatThread = (uuid, name) => {
  chatPeer = {uuid, name};
  document.getElementById("chatCurrent").textContent = name;
  document.getElementById("chatMessageInput").disabled = false;
  document.querySelector("#chatSendForm button").disabled = false;
  refreshChatContacts();
  refreshChatThread();
};
document.getElementById("btnFriendsChat").onclick = openFriendsChat;
document.getElementById("closeFriendsChat").onclick = () => friendsChatDialog.close();
document.getElementById("chatAddForm").onsubmit = async event => {
  event.preventDefault();
  const input = document.getElementById("chatAddName");
  const name = input.value.trim();
  if (!name) return;
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  try {
    const contact = await api().add_chat_contact(name);
    input.value = "";
    showToast(t("fr_chat_added"), "success");
    await refreshChatContacts();
    window.openChatThread(contact.uuid, contact.name);
  } catch (error) { showToast(String(error?.message || error), "error"); }
  finally { button.disabled = false; }
};
const sendChatMessage = async event => {
  event?.preventDefault?.();
  if (!chatPeer) return;
  const peer = {...chatPeer};
  const wasOpen = friendsChatDialog.open;
  const input = document.getElementById("chatMessageInput");
  const body = input.value.trim();
  if (!body) return;
  const button = document.querySelector("#chatSendForm button");
  button.disabled = true;
  try {
    await api().send_chat_message(peer.uuid, body);
    input.value = "";
    if (friendsChatDialog.open && chatPeer?.uuid === peer.uuid) await refreshChatThread();
  } catch (error) { showToast(String(error?.message || error), "error"); }
  finally {
    if (wasOpen && chatPeer?.uuid === peer.uuid && !friendsChatDialog.open) friendsChatDialog.showModal();
    button.disabled = !chatPeer;
  }
};
document.querySelector("#chatSendForm button").onclick = sendChatMessage;
document.getElementById("chatMessageInput").addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    const button = document.querySelector("#chatSendForm button");
    if (button && !button.disabled) button.click();
  }
});
setInterval(() => { if (friendsChatDialog.open && chatPeer) refreshChatThread(); }, 5000);
setInterval(refreshChatBadge, 30000);
window.addEventListener("pywebviewready", refreshChatBadge);
