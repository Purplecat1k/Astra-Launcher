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
  friendsState: { my_code: "", display_name: "", friends: [], messages: {} },
  activeChatCode: "",
  javaFriends: null,
  aiPlan: null,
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
  el.textContent = message;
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
  if (pageId !== "wardrobe") Wardrobe.leave();
  if (pageId !== "friends" && state.activeChatCode && document.getElementById("page-friends").classList.contains("active")) api().set_active_chat("");
  document.querySelector(".main-view").scrollTop=0;
  document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
  const catalog = pageId === "discover" || pageId === "curseforge";
  const target = document.getElementById(`page-${catalog ? "discover" : pageId}`);
  if (target) target.classList.add("active");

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
  } else if (pageId === "friends") {
    refreshJavaFriends();
    api().set_active_chat(state.activeChatCode || "").then((st) => {
      state.friendsState = st;
      renderFriends();
    });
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
    if (!tasks.size) hideProgress=setTimeout(()=>card.classList.add("hidden"),900);
  } else if (event === "toast") {
    showToast(payload.message, payload.type || "info");
  } else if (event === "accounts_updated") {
    state.accounts = payload;
    renderAccounts();
    renderLibraryHeaderWidgets();
    Wardrobe.accountChanged();
    syncJavaFriendAccount();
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
  } else if (event === "friends_updated") {
    state.friendsState = payload;
    renderFriends();
  } else if (event === "ai_status") {
    const row = document.getElementById("aiStatusRow");
    const txt = document.getElementById("aiStatusText");
    row.classList.remove("hidden");
    txt.textContent = payload.message || "";
    row.classList.toggle("hidden", !payload.loading);
  }
};

async function refreshSystemStats() {
  try {
    state.systemStats = await api().get_system_stats();
    renderSystemStats();
  } catch (_) {}
}

function renderSystemStats() {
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
  if (current) Library.detail(current);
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
  document.getElementById("instDetailName").textContent = inst.name;
  document.getElementById("instDetailBadges").innerHTML = `
    <span class="badge">${esc(inst.mc_version)}</span>
    <span class="${loaderBadgeClass(inst.loader)}">${esc((inst.loader || "vanilla").toUpperCase())}</span>
    ${inst.loader_version ? `<span class="badge">${esc(inst.loader_version)}</span>` : ""}
  `;

  document.getElementById("cfgInstName").value = inst.name;
  document.getElementById("cfgInstRam").value = inst.ram_mb || 4096;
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

function updateInstanceRunningButtons() {
  const inst = state.instances.find((i) => i.id === state.currentInstanceId);
  const running = !!(inst && inst.running);
  const starting=launches.has(state.currentInstanceId) || !!inst?.starting;
  document.getElementById("btnInstLaunch").disabled=starting;
  document.getElementById("btnInstLaunch").textContent=t(starting?"start_pending":"btn_play_lg");
  document.getElementById("btnDeleteInstance").disabled=running || starting;
  document.getElementById("btnInstLaunch").classList.toggle("hidden", running);
  document.getElementById("btnInstStop").classList.toggle("hidden", !running);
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
  document.getElementById("contentCountLabel").textContent =
    `${items.length} / ${state.currentContentItems.length} (${state.currentContentKind}/)`;
  const list = document.getElementById("contentList");
  if (!items.length) {
    list.innerHTML = `<div class="panel-card muted">${esc(state.currentContentItems.length ? t("content_no_match") : t("content_empty"))}</div>`;
    return;
  }
  list.innerHTML = items
    .map(
      (f) => `
      <div class="content-row ${f.enabled ? "" : "disabled"}">
        <div>
          <div class="content-name">${esc(f.display_name)}</div>
          <div class="content-size">${f.size_kb} KB • ${esc(f.enabled ? t("enabled") : t("disabled"))}</div>
        </div>
        <div class="content-controls">
          <label class="switch" title="${esc(t("toggle_file"))}">
            <input type="checkbox" ${f.enabled ? "checked" : ""} onchange="toggleContent(${handlerArg(f.filename)})" />
            <span class="slider"></span>
          </label>
          <button class="btn btn-danger btn-sm" aria-label="${esc(t("btn_delete"))}" onclick="deleteContent(${handlerArg(f.filename)})">✕</button>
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
      <div class="shot-card" style="animation-delay:${i * 0.03}s" onclick="openLightbox(${handlerArg(s.instance_id)},${handlerArg(s.filename)},${handlerArg(s.url)},${handlerArg(s.instance_name)})">
        <img class="shot-thumb" src="${esc(s.url)}" alt="${esc(s.filename)}" loading="lazy" />
        <div class="shot-meta">
          <div class="shot-name">${esc(s.filename)}</div>
          <div class="shot-sub">${esc(s.instance_name)} • ${s.size_kb} КБ</div>
        </div>
      </div>`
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
    showToast(`Бекап світу «${folder}» збережено!`, "success");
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

window.launchInst = async (id) => {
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
};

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
  syncJavaFriendAccount();
};

window.deleteAccount = async (id) => {
  if (!Wardrobe.maySwitch() || !confirm(t('confirm_account')+'?')) return;
  state.accounts = await api().remove_account(id);
  renderAccounts();
  renderLibraryHeaderWidgets();
  Wardrobe.accountChanged();
  syncJavaFriendAccount();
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
        <div class="mod-title">${esc(h.title)}</div>
        <div class="mod-author">${esc(t("by_author"))} ${esc(h.author)}</div>
      </div>
    </div>
    <div class="mod-desc">${esc(h.description || "")}</div>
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
  state.accounts = boot.accounts || { active_id: null, accounts: [] };
  state.instances = boot.instances || [];
  state.javas = boot.javas || [];
  state.systemStats = boot.system_stats || state.systemStats;
  state.friendsState = boot.friends || state.friendsState;

  const langSel = document.getElementById("setLanguage");
  window.applyTranslations(state.settings.language);
  if (langSel && window.PCAT_LANGUAGES) {
    langSel.innerHTML = window.PCAT_LANGUAGES.map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join("");
    langSel.value = window.pcatLang;
  }

  document.getElementById("setDefaultRam").value = state.settings.default_ram_mb || 4096;
  document.getElementById("setRamVal").textContent = `${state.settings.default_ram_mb || 4096} ${t("unit_mb")}`;
  document.getElementById("setDefaultJvm").value = state.settings.default_jvm_args || "";
  document.getElementById("setOllamaModel").value = state.settings.ollama_model || "";
  document.getElementById("setShowSnapshots").checked = !!state.settings.show_snapshots;
  document.getElementById("setCloseOnLaunch").checked = !!state.settings.close_on_launch;
  document.getElementById("setDataDir").textContent = boot.data_dir || "";

  refreshAiModelStatus();
  renderInstances();
  renderAccounts();
  renderJavaList();
  renderFriends();
  syncJavaFriendAccount();
  setInterval(() => {
    if (!document.hidden && Date.now() >= javaFriendsNextPoll) refreshJavaFriends({silent: true});
  }, 5000);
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
  renderFriends();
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
  showToast("Скріншот видалено.", "info");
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
document.getElementById("btnSaveGlobalSettings").onclick = async () => {
  state.settings = await api().save_settings({
    default_ram_mb: Number(document.getElementById("setDefaultRam").value),
    default_jvm_args: document.getElementById("setDefaultJvm").value,
    ollama_model: document.getElementById("setOllamaModel").value.trim(),
    show_snapshots: document.getElementById("setShowSnapshots").checked,
    close_on_launch: document.getElementById("setCloseOnLaunch").checked,
    language: document.getElementById("setLanguage").value || window.PCAT_DEFAULT_LANGUAGE,
  });
  if (window.applyTranslations) {
    window.applyTranslations(state.settings.language);
  }
  refreshAiModelStatus();
  refreshAllTranslatedViews();
  state.mcVersions = [];
  showToast(window.t ? window.t("saved_settings", "Налаштування збережено!") : "Налаштування збережено!", "success");
};

document.getElementById("setLanguage").onchange = async (e) => {
  const lang = e.target.value || window.PCAT_DEFAULT_LANGUAGE;
  if (window.applyTranslations) window.applyTranslations(lang);
  refreshAllTranslatedViews();
  refreshAiModelStatus();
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

/* AI Modpack Builder */
function renderAiPlan() {
  const plan = state.aiPlan;
  const card = document.getElementById("aiResultCard");
  if (!plan) {
    card.classList.add("hidden");
    document.getElementById("aiMissingNotice").classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  document.getElementById("aiPackNameInput").value = plan.pack_name || "PCat AI Pack";
  document.getElementById("aiPackSummary").textContent = plan.summary || "";
  updateAiInstallButton();
  document.getElementById("aiPackBadges").innerHTML = `
    <span class="badge">${esc(plan.mc_version)}</span>
    <span class="${loaderBadgeClass(plan.loader)}">${esc((plan.loader || "forge").toUpperCase())}</span>
    <span class="badge">${(plan.mods || []).length} ${esc(t("ai_mods_matched"))}</span>
    <span class="badge ${plan.used_model ? "badge-green" : ""}">${esc(t(plan.used_model ? "ai_source_model" : "ai_source_rules"))}</span>
  `;
  const missing = Array.isArray(plan.missing) ? plan.missing.filter(value => typeof value === "string") : [];
  document.getElementById("aiMissingNotice").classList.toggle("hidden", !missing.length);
  document.getElementById("aiMissingMods").textContent = missing.join(", ");

  const list = document.getElementById("aiModsList");
  if (!(plan.mods || []).length) {
    list.innerHTML = `<div class="muted">${esc(t("ai_no_matches"))}</div>`;
    return;
  }
  list.innerHTML = plan.mods
    .map(
      (m, idx) => `
      <div class="content-row">
        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
          <img class="mod-icon" style="width:40px;height:40px;" src="${esc(m.icon_url || DEFAULT_AVATAR)}" onerror="this.onerror=null;this.src='${DEFAULT_AVATAR}'" />
          <div style="min-width:0;">
            <div class="content-name">${esc(m.title)} <span class="badge">${esc(m.role || t("ai_mod_label"))}</span></div>
            <div class="content-size">${esc(m.description || "")}</div>
          </div>
        </div>
        <div class="content-controls">
          <label class="switch">
            <input type="checkbox" ${m.checked !== false ? "checked" : ""} onchange="toggleAiMod(${idx}, this.checked)" />
            <span class="slider"></span>
          </label>
        </div>
      </div>`
    )
    .join("");
}

window.toggleAiMod = (idx, val) => {
  if (state.aiPlan && state.aiPlan.mods && state.aiPlan.mods[idx]) {
    state.aiPlan.mods[idx].checked = val;
    updateAiInstallButton();
  }
};

let aiBusy = false;
let aiModelStatusRequest = 0;

function updateAiInstallButton() {
  const selected = (state.aiPlan?.mods || []).some(mod => mod.checked !== false);
  document.getElementById("btnAiInstallPack").disabled = aiBusy || !selected;
}

async function refreshAiModelStatus() {
  const badge = document.getElementById("aiModelStatus");
  if (!badge) return;
  const request = ++aiModelStatusRequest;
  badge.classList.remove("is-ready");
  badge.textContent = t("ai_model_checking");
  try {
    const status = await api().ai_model_status();
    if (request !== aiModelStatusRequest) return;
    const ready = status?.available === true;
    badge.textContent = t(ready ? "ai_model_ready" : "ai_model_missing");
    badge.classList.toggle("is-ready", ready);
  } catch (_) {
    if (request !== aiModelStatusRequest) return;
    badge.textContent = t("ai_model_missing");
  }
}

function addAiMessage(role, message, instanceId) {
  const log = document.getElementById("aiChatLog");
  document.getElementById("aiEmptyState")?.remove();
  const bubble = document.createElement("div");
  bubble.className = "ai-bubble " + role;
  const label = document.createElement("span");
  label.textContent = message;
  bubble.appendChild(label);
  if (instanceId) {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "btn btn-secondary btn-sm";
    open.textContent = t("ai_open_pack");
    open.onclick = () => openInstanceDetail(instanceId);
    bubble.appendChild(open);
  }
  log.appendChild(bubble);
  if (log.children.length > 50) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
}

function setAiBusy(busy) {
  aiBusy = busy;
  document.getElementById("btnAiCurate").disabled = busy;
  document.getElementById("btnAiCancelPack").disabled = busy;
  updateAiInstallButton();
  document.getElementById("aiStatusText").textContent = busy ? t("ai_thinking") : "";
  document.getElementById("aiStatusRow").classList.toggle("hidden", !busy);
}

document.getElementById("btnAiCurate").onclick = async () => {
  const input = document.getElementById("aiPromptInput");
  const message = input.value.trim();
  if (!message || aiBusy) return;
  input.value = "";
  addAiMessage("user", message);
  setAiBusy(true);
  try {
    const result = await api().ai_chat_message(message,
      document.getElementById("aiMcSelect").value,
      document.getElementById("aiLoaderSelect").value);
    if (Object.hasOwn(result, "plan")) {
      const oldPlan = state.aiPlan;
      const selections = new Map((oldPlan?.mods || []).map(mod => [
        `${mod.project_id || ""}|${mod.version_id || ""}`, mod.checked !== false,
      ]));
      const editedName = result.review ? document.getElementById("aiPackNameInput").value.trim() : "";
      state.aiPlan = result.plan;
      if (result.review && state.aiPlan) {
        for (const mod of state.aiPlan.mods || []) {
          const key = `${mod.project_id || ""}|${mod.version_id || ""}`;
          if (selections.has(key)) mod.checked = selections.get(key);
        }
        if (editedName) state.aiPlan.pack_name = editedName;
      }
      renderAiPlan();
    }
    addAiMessage("assistant", result.reply);
  } catch (error) {
    input.value = message;
    addAiMessage("assistant", String(error?.message || error));
  } finally {
    setAiBusy(false);
    input.focus();
  }
};

document.getElementById("btnAiOpenSettings").onclick = () => switchPage("settings");

document.getElementById("aiPromptInput").onkeydown = event => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    document.getElementById("btnAiCurate").click();
  }
};

document.getElementById("btnAiCancelPack").onclick = async () => {
  if (aiBusy || !state.aiPlan) return;
  setAiBusy(true);
  try {
    await api().ai_discard_plan();
    state.aiPlan = null;
    renderAiPlan();
  } catch (error) {
    showToast(String(error?.message || error), "error");
  } finally {
    setAiBusy(false);
    document.getElementById("aiPromptInput").focus();
  }
};

document.getElementById("btnAiInstallPack").onclick = async () => {
  if (aiBusy || !state.aiPlan) return;
  const { pack_name, mc_version, loader, mods } = state.aiPlan;
  const chosen = mods.filter(mod => mod.checked !== false);
  if (!chosen.length) {
    showToast(t("ai_pick_mod"), "error");
    return;
  }
  const name = document.getElementById("aiPackNameInput").value.trim() || pack_name;
  setAiBusy(true);
  try {
    const instance = await api().ai_install_modpack(name, mc_version, loader, chosen);
    state.aiPlan = null;
    renderInstances();
    renderAiPlan();
    const skipped = instance.skipped_mods || [];
    const message = t("ai_pack_added") + " " + instance.name
      + (skipped.length ? ". " + t("ai_pack_skipped") + " " + skipped.join(", ") : "");
    addAiMessage("assistant", message, instance.id);
  } catch (error) {
    addAiMessage("assistant", String(error?.message || error));
  } finally {
    setAiBusy(false);
  }
};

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

/* Friends & Chat */
function renderFriends() {
  const fs = state.friendsState || { my_code: "", friends: [], messages: {} };
  document.getElementById("myJavaFriendName").textContent = currentJavaAccount()?.username || "—";
  document.getElementById("legacyFriendsSection").classList.toggle("hidden", !fs.friends.length);
  renderJavaFriends();


  const listEl = document.getElementById("friendsList");
  if (!listEl || !(fs.friends || []).length) {
    listEl.replaceChildren();
  } else {
    listEl.innerHTML = fs.friends
      .map(
        (f, index) => `
        <div class="friend-item ${state.activeChatCode === f.code ? "active" : ""}" onclick="selectFriendChat(${handlerArg(f.code)})">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <span class="friend-dot ${f.online ? "online" : ""}"></span>
            <div style="min-width:0;">
              <div class="content-name">${esc(legacyFriendName(f, index))} ${f.unread ? `<span class="badge">${f.unread}</span>` : ""}</div>
              <div class="content-size">${esc(f.status_text)}</div>
            </div>
          </div>
          <button class="btn btn-danger btn-sm" onclick="event.stopPropagation();deleteFriendItem(${handlerArg(f.code)})">✕</button>
        </div>`
      )
      .join("");
  }

  renderActiveChat();
}

function renderActiveChat() {
  const fs = state.friendsState || { my_code: "", friends: [], messages: {} };
  const friend = (fs.friends || []).find((f) => f.code === state.activeChatCode);
  const shareWrap = document.getElementById("chatShareWrap");
  const msgInput = document.getElementById("chatMessageInput");
  const sendBtn = document.getElementById("btnSendChat");
  const msgBox = document.getElementById("chatMessages");
  const shouldScroll = msgBox.dataset.code!==state.activeChatCode || msgBox.scrollHeight-msgBox.scrollTop-msgBox.clientHeight<32;
  msgBox.dataset.code=state.activeChatCode;

  if (!friend) {
    document.getElementById("chatPeerName").textContent = t("pick_friend");
    document.getElementById("chatPeerStatus").textContent = t("pick_friend_sub");
    shareWrap.classList.add("hidden");
    msgInput.disabled = true;
    sendBtn.disabled = true;
    msgBox.innerHTML = `<div class="muted chat-empty"><img src="pcat_logo.png" alt=""/>${esc(t("chat_hint"))}</div>`;
    return;
  }

  document.getElementById("chatPeerName").textContent = legacyFriendName(friend, fs.friends.indexOf(friend));
  document.getElementById("chatPeerStatus").textContent = friend.online ? `🟢 ${t("online")}: ${friend.status_text}` : `⚫ ${t("offline")}`;
  msgInput.disabled = false;
  sendBtn.disabled = false;

  const instSel = document.getElementById("chatShareInstSelect");
  if (state.instances.length) {
    shareWrap.classList.remove("hidden");
    const prev = instSel.value;
    instSel.innerHTML = state.instances
      .map((i) => `<option value="${esc(i.id)}">${esc(i.name)} (${esc(i.mc_version)})</option>`)
      .join("");
    if (prev && state.instances.some((i) => i.id === prev)) instSel.value = prev;
  } else {
    shareWrap.classList.add("hidden");
  }

  const msgs = (fs.messages && fs.messages[friend.code]) || [];
  if (!msgs.length) {
    msgBox.innerHTML = `<div class="muted" style="margin:auto;">Напиши перше повідомлення другу ${esc(legacyFriendName(friend, fs.friends.indexOf(friend)))}!</div>`;
    return;
  }

  msgBox.innerHTML = msgs
    .map((m, idx) => {
      const mine = m.from_code === fs.my_code;
      const dt = m.ts ? new Date(m.ts * 1000).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "";
      let extra = "";
      if (m.kind === "modpack_share" && m.payload) {
        const p = m.payload;
        extra = `
          <div class="chat-pack-card">
            <div>
              <div class="content-name">${esc(p.name)}</div>
              <div class="content-size">${esc(p.mc_version)} • ${esc((p.loader || "").toUpperCase())} • ${(p.project_ids || []).length} модів</div>
            </div>
            <button class="btn btn-primary btn-sm" onclick="installPackFromChat(${handlerArg(friend.code)}, ${idx})">⬇ Встановити</button>
          </div>`;
      }
      return `
        <div class="chat-bubble ${mine ? "mine" : "theirs"}">
          <div>${esc(m.text)}</div>
          ${extra}
          <div class="chat-meta">${esc(visibleChatName(m.sender_name))} • ${dt}</div>
        </div>`;
    })
    .join("");
  if (shouldScroll) msgBox.scrollTop = msgBox.scrollHeight;
}

window.selectFriendChat = async (code) => {
  if (state.activeChatCode!==code) document.getElementById("chatMessageInput").value="";
  state.activeChatCode = code;
  state.friendsState = await api().set_active_chat(code);
  renderFriends();
};

window.deleteFriendItem = async (code) => {
  if (!confirm(t("confirm_delete")+"?")) return;
  if (state.activeChatCode === code) state.activeChatCode = "";
  state.friendsState = await api().remove_friend(code);
  renderFriends();
};

window.installPackFromChat = async (friendCode, msgIndex) => {
  const msgs = (state.friendsState.messages && state.friendsState.messages[friendCode]) || [];
  const msg = msgs[msgIndex];
  if (msg && msg.payload) {
    await api().install_shared_modpack(msg.payload);
  }
};

function visibleChatName(name) {
  const value = String(name || "").trim();
  return value && !/^PCAT-/i.test(value) ? value : "";
}

function legacyFriendName(friend, index) {
  return visibleChatName(friend.name) || t("fr_previous_contact") + " " + (index + 1);
}

let javaFriendsBusy = false;
let javaFriendsError = "";
let javaFriendsSyncError = "";
let javaFriendsOwner = null;
let javaFriendsRevision = 0;
let javaFriendsRead = null;
let javaFriendsNextPoll = 0;
let javaFriendsRetryAt = 0;

function updateJavaFriendsBadge(snapshot) {
  const pending = snapshot?.incoming.length || 0;
  const unread = (state.friendsState?.friends || []).reduce((count, item) => count + (item.unread || 0), 0);
  const total = pending + unread;
  const badge = document.getElementById("friendsUnreadBadge");
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.title = pending ? t("fr_java_incoming") + ": " + pending : "";
  badge.classList.toggle("hidden", !total);
}

function currentJavaAccount() {
  const account = state.accounts.accounts.find(item => item.id === state.accounts.active_id);
  return account?.demo_only ? null : account;
}

function renderJavaFriends() {
  const account = currentJavaAccount();
  const selectedAccount = state.accounts.accounts.find(item => item.id === state.accounts.active_id);
  const demoOnly = Boolean(selectedAccount?.demo_only);
  const list = document.getElementById("javaFriendsList");
  const status = document.getElementById("javaFriendsStatus");
  document.getElementById("btnAddFriend").disabled = !account || javaFriendsBusy;
  document.getElementById("addFriendNameInput").disabled = !account || javaFriendsBusy;
  list.replaceChildren();
  const snapshot = state.javaFriends?.account_id === account?.id ? state.javaFriends : null;
  document.getElementById("myJavaFriendName").textContent = selectedAccount?.username || "—";
  updateJavaFriendsBadge(snapshot);
  status.textContent = demoOnly ? t("fr_java_demo_profile_required") : !account ? t("fr_java_signin") :
    javaFriendsBusy ? t("loading_txt") : javaFriendsError || javaFriendsSyncError ||
    (snapshot && !snapshot.friends.length && !snapshot.incoming.length && !snapshot.outgoing.length ? t("fr_java_empty") : "");
  if (!account || !snapshot) return;

  for (const [items, label, actions] of [
    [snapshot.incoming, "fr_java_incoming", [["fr_java_accept", true], ["fr_java_decline", false]]],
    [snapshot.outgoing, "fr_java_outgoing", [["btn_cancel", false]]],
    [snapshot.friends, "fr_java_friends", [["fr_java_remove", false]]],
  ]) {
    if (!items.length) continue;
    const heading = document.createElement("h3");
    heading.textContent = t(label);
    list.append(heading);
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "friend-item";
      const name = document.createElement("strong");
      name.className = "content-name";
      name.textContent = item.name;
      const controls = document.createElement("div");
      controls.className = "inline-form";
      for (const [labelKey, accept] of actions) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-secondary btn-sm";
        button.textContent = t(labelKey);
        button.disabled = javaFriendsBusy;
        button.onclick = () => {
          if (labelKey === "fr_java_remove" && !confirm(t("fr_java_confirm_remove") + " " + item.name + "?")) return;
          runJavaFriendAction(accountId => api().update_java_friend(item.id, accept, accountId));
        };
        controls.append(button);
      }
      row.append(name, controls);
      list.append(row);
    }
  }
}

function applyJavaFriendsSnapshot(snapshot) {
  if (snapshot.account_id !== currentJavaAccount()?.id || snapshot.not_modified) return;
  const previous = state.javaFriends?.account_id === snapshot.account_id ? state.javaFriends : null;
  const previousIds = new Set((previous?.incoming || []).map(item => item.id));
  const arrivals = snapshot.incoming.filter(item => !previousIds.has(item.id));
  state.javaFriends = snapshot;
  if (arrivals.length) {
    const names = arrivals.slice(0, 3).map(item => item.name).join(", ");
    showToast(t("fr_java_new_request") + " " + names + (arrivals.length > 3 ? "…" : ""), "info");
  }
}

function syncJavaFriendAccount() {
  const id = currentJavaAccount()?.id || null;
  if (id === javaFriendsOwner) return;
  javaFriendsOwner = id;
  javaFriendsRevision++;
  javaFriendsBusy = false;
  javaFriendsRead = null;
  javaFriendsError = "";
  javaFriendsSyncError = "";
  javaFriendsNextPoll = 0;
  javaFriendsRetryAt = 0;
  state.javaFriends = null;
  renderJavaFriends();
  if (id) refreshJavaFriends({silent: true});
}

function updateJavaFriendPollTime(snapshot) {
  const now = Date.now();
  const visible = document.getElementById("page-friends").classList.contains("active");
  const retry = Number(snapshot.retry_after) || 0;
  javaFriendsRetryAt = retry > 0 ? now + retry * 1000 : 0;
  javaFriendsNextPoll = Math.max(now + (visible ? 15000 : 30000), javaFriendsRetryAt);
}

async function runJavaFriendAction(action) {
  const account = currentJavaAccount();
  if (!account || javaFriendsBusy) return false;
  const revision = ++javaFriendsRevision;
  javaFriendsBusy = true;
  javaFriendsError = "";
  javaFriendsSyncError = "";
  renderJavaFriends();
  try {
    const snapshot = await action(account.id);
    if (revision !== javaFriendsRevision || snapshot.account_id !== currentJavaAccount()?.id) return false;
    javaFriendsSyncError = "";
    applyJavaFriendsSnapshot(snapshot);
    updateJavaFriendPollTime(snapshot);
    return true;
  } catch (error) {
    if (revision === javaFriendsRevision) javaFriendsError = String(error?.message || error);
    return false;
  } finally {
    if (revision === javaFriendsRevision) {
      javaFriendsBusy = false;
      renderJavaFriends();
    }
  }
}

async function refreshJavaFriends({silent = false} = {}) {
  const account = currentJavaAccount();
  if (!account || javaFriendsBusy || Date.now() < javaFriendsRetryAt) return false;
  if (javaFriendsRead?.revision === javaFriendsRevision) return javaFriendsRead.promise;
  const revision = javaFriendsRevision;
  const etag = state.javaFriends?.account_id === account.id ? state.javaFriends.etag : null;
  const read = {revision};
  javaFriendsRead = read;
  read.promise = (async () => {
    try {
      const snapshot = await api().get_java_friends(etag || null, account.id);
      if (revision !== javaFriendsRevision || snapshot.account_id !== currentJavaAccount()?.id) return false;
      updateJavaFriendPollTime(snapshot);
      const previousSyncError = javaFriendsSyncError;
      if (snapshot.error) {
        javaFriendsSyncError = snapshot.error;
      } else {
        javaFriendsSyncError = "";
        if (!silent) javaFriendsError = "";
        applyJavaFriendsSnapshot(snapshot);
      }
      if (!snapshot.not_modified || !silent || previousSyncError !== javaFriendsSyncError) renderJavaFriends();
      return !snapshot.error;
    } catch (error) {
      if (revision === javaFriendsRevision) {
        javaFriendsNextPoll = Date.now() + 60000;
        javaFriendsSyncError = String(error?.message || error);
        renderJavaFriends();
      }
      return false;
    } finally {
      if (javaFriendsRead === read) javaFriendsRead = null;
    }
  })();
  return read.promise;
}

window.addEventListener("focus", () => {
  if (Date.now() >= javaFriendsNextPoll) refreshJavaFriends({silent: true});
});

document.getElementById("btnPollFriends").onclick = async () => {
  await refreshJavaFriends();
  if (!state.friendsState?.friends?.length) return;
  try {
    state.friendsState = await api().poll_friends_now();
    renderFriends();
  } catch (error) {
    showToast(String(error?.message || error), "error");
  }
};

document.getElementById("javaFriendForm").onsubmit = async event => {
  event.preventDefault();
  const input = document.getElementById("addFriendNameInput");
  const nickname = input.value.trim();
  if (!nickname) return;
  if (await runJavaFriendAction(accountId => api().add_friend(nickname, accountId))) {
    input.value = "";
    showToast(t("fr_java_sent"), "success");
  }
};

document.getElementById("btnSendChat").onclick = async () => {
  const input = document.getElementById("chatMessageInput");
  const text = input.value.trim();
  if (!text || !state.activeChatCode) return;
  const peer=state.activeChatCode;
  input.value = "";
  try {
    state.friendsState = await api().send_friend_message(peer, text);
    renderFriends();
  } catch (e) {
    if (state.activeChatCode===peer && !input.value) input.value=text;
    showToast(String(e), "error");
  }
};

document.getElementById("chatMessageInput").onkeydown = (e) => {
  if (e.key === "Enter") document.getElementById("btnSendChat").click();
};

document.getElementById("btnSharePackToFriend").onclick = async () => {
  const iid = document.getElementById("chatShareInstSelect").value;
  if (!iid || !state.activeChatCode) return;
  await api().share_instance_with_friend(state.activeChatCode, iid);
};
