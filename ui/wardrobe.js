// This wardrobe shows only skins and capes from the signed-in official profile.
window.Wardrobe = (() => {
  const $ = id => document.getElementById(id);
  const root = $("page-wardrobe"), grid = $("wdGrid"), canvas = $("wdPreview");
  const { texture, portrait, render } = PCatPreview;
  const iconPaths = {
    shirt: "M8 3L2 6l2 6 3-1v10h10V11l3 1 2-6-6-3a4 4 0 01-8 0Z",
    cape: "M7 4l-4 16 6-1 6 2 6-1L17 4l-5-2-5 2zm0 0q5 5 10 0",
    refresh: "M3 11a9 9 0 0116-5l2 4m0-6v6h-6m6 3a9 9 0 01-16 5l-2-4m0 6v-6h6",
    chevron: "M9 6l6 6-6 6", rotate: "M3 12a9 9 0 119 9 9 9 0 01-7-3m-2-6V5m0 7h7",
    left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", turn: "M5 8C0 10 1 16 12 16s12-6 7-8m-10 5 3 3-3 3m3-15v6",
    upload: "M12 16V3m-5 5 5-5 5 5M3 15v5h18v-5", check: "M4 12l5 5L20 6",
  };
  document.querySelectorAll("#page-wardrobe [data-icon]").forEach(node => {
    const path = iconPaths[node.dataset.icon];
    if (path) node.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  });
  let profile = null, initial = null, draft = null, pendingUpload = null;
  let kind = "skins", revision = 0, loading = false, saving = false;
  let profileRequest = null, profileRequestAccount = "";
  let angle = 0.4, tilt = 0.1, spinning = false, drag = null, frame = 0;

  const accountId = () => state.accounts.active_id || "";
  const demoAccountActive = () => (state.accounts.accounts || []).some(
    account => account.id === accountId() && account.demo_only
  );
  const changed = () => draft && initial && (
    draft.skin_id !== initial.skin_id || draft.cape_id !== initial.cape_id || draft.model !== initial.model
  );
  const skins = () => [...(profile?.skins || []), ...(profile?.presets || [])];
  const skinTexture = (item, model) => item?.models?.[model] || item?.data_url;
  const selectedSkin = () => pendingUpload && draft?.skin_id === pendingUpload.id
    ? pendingUpload : skins().find(item => item.id === draft?.skin_id);
  const selectedCape = () => profile?.capes?.find(item => item.id === draft?.cape_id);
  function displaySkinName(item) {
    const alias = String(item?.name || "").trim();
    const key = ({ "profile skin": "wd_profile_skin", "previous profile skin": "wd_previous_skin" })[alias.toLowerCase()];
    return key ? t(key) : alias;
  }
  const showNotice = message => {
    const notice = $("wdNotice");
    notice.textContent = message || "";
    notice.classList.toggle("hidden", !message);
  };

  function header() {
    const person = state.accounts.accounts.find(item => item.id === accountId());
    const button = $("wdAccount");
    button.querySelector("strong").textContent = person?.username || t("no_account");
    button.querySelector("small").textContent = person ? t("acc_type_msa") : t("click_login");
    const image = button.querySelector("img");
    const url = profile?.active_skin_data_url || "";
    const revisionAtStart = revision;
    image.src = DEFAULT_AVATAR;
    if (url) portrait(url).then(data => {
      if (revisionAtStart !== revision || !data) return;
      image.src = data;
      $("sidebarAvatar").src = data;
      const currentAccount = document.querySelector("#accountsList img[data-current]");
      if (currentAccount) currentAccount.src = data;
    });
    if (!url) {
      $("sidebarAvatar").src = DEFAULT_AVATAR;
      const currentAccount = document.querySelector("#accountsList img[data-current]");
      if (currentAccount) currentAccount.src = DEFAULT_AVATAR;
    }
  }

  function busy(value) {
    loading = value && !saving;
    for (const id of ["wdReload", "wdImport", "wdUndo", "wdApply"]) $(id).disabled = loading || saving;
    for (const button of grid.querySelectorAll(".wd-item")) button.disabled = loading || saving;
    $("wdApply").disabled = loading || saving || !changed();
    $("wdApplyLabel").textContent = saving ? t("wd_saving") : changed() ? t("wd_apply") : t("wd_applied");
  }

  function installProfile(data) {
    profile = data;
    pendingUpload = null;
    initial = {
      skin_id: data.active_skin_id || "",
      cape_id: data.cape_id || "none",
      model: data.skin_model || "classic",
    };
    draft = { ...initial };
    if (data.error) showNotice(data.error);
    else if (!data.loaded) showNotice(t("wd_no_remote"));
    else showNotice("");
    header();
    renderAll();
  }

  async function load() {
    const id = accountId();
    if (id && profileRequest && profileRequestAccount === id) return profileRequest;
    const seq = ++revision;
    if (!id) {
      profile = null; initial = null; draft = null; pendingUpload = null;
      profileRequest = null; profileRequestAccount = "";
      showNotice(t("wd_login_required"));
      header(); renderAll(); busy(false);
      return;
    }
    if (demoAccountActive()) {
      profile = null; initial = null; draft = null; pendingUpload = null;
      showNotice(t("wd_demo_profile"));
      header(); renderAll(); busy(false);
      return;
    }
    busy(true);
    showNotice(t("wd_loading"));
    const request = (async () => {
      try {
        const result = await api().get_skin_cape_state(true);
        if (seq !== revision || id !== accountId()) return;
        if (result.account_id !== id || result.mode !== "microsoft" || !result.loaded) {
          throw new Error(t("wd_no_remote"));
        }
        installProfile(result);
      } catch (error) {
        if (seq !== revision) return;
        profile = null; initial = null; draft = null; pendingUpload = null;
        showNotice(String(error?.message || error));
        header(); renderAll();
      } finally {
        if (seq === revision) busy(false);
      }
    })();
    profileRequest = request;
    profileRequestAccount = id;
    try { await request; }
    finally {
      if (profileRequest === request) {
        profileRequest = null;
        profileRequestAccount = "";
      }
    }
  }

  async function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    // Match the visible aspect ratio and cap the cost of software rendering.
    const scale = Math.min(1, 512 / Math.max(width, height));
    const renderWidth = Math.max(1, Math.round(width * scale));
    const renderHeight = Math.max(1, Math.round(height * scale));
    if (canvas.width !== renderWidth) canvas.width = renderWidth;
    if (canvas.height !== renderHeight) canvas.height = renderHeight;

    const skinItem = selectedSkin();
    const capeItem = selectedCape();
    const model = draft?.model;
    const [skin, cape] = await Promise.all([
      texture(skinTexture(skinItem, model)), texture(capeItem?.data_url),
    ]);
    if (skinItem !== selectedSkin() || capeItem !== selectedCape() || model !== draft?.model) return;
    render(canvas, skin, cape, { angle, tilt, slim: model === "slim" });
  }

  window.addEventListener("resize", draw);
  new ResizeObserver(draw).observe(canvas);

  function renderGrid() {
    grid.dataset.kind = kind;
    grid.replaceChildren();
    const list = kind === "skins" ? skins()
        : (profile?.capes || []).filter(item => item.id !== "none");
    if (kind === "capes") list.unshift({ id: "none", name: t("wd_no_cape"), data_url: "", state: "" });
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "wd-empty";
      empty.textContent = t(kind === "skins" ? "wd_no_skins" : "wd_no_capes");
      grid.appendChild(empty);
      return;
    }
    for (const item of list) {
      const isCape = kind === "capes";
      const chosen = isCape ? draft?.cape_id === item.id : draft?.skin_id === item.id;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "wd-item";
      button.setAttribute("aria-pressed", String(!!chosen));
      button.title = isCape ? (item.name || t("wd_cape")) : (displaySkinName(item) || t("wd_skin"));
      const preview = document.createElement("canvas");
      preview.width = 104; preview.height = 100;
      const name = document.createElement("strong");
      name.textContent = isCape ? (item.name || t("wd_cape")) : (displaySkinName(item) || t("wd_skin"));
      button.append(preview, name);
      button.onclick = () => {
        if (!draft || saving) return;
        if (isCape) draft.cape_id = item.id;
        else { draft.skin_id = item.id; draft.model = item.model || "classic"; pendingUpload = null; }
        renderAll();
      };
      grid.appendChild(button);
      const model = !isCape && chosen ? draft.model : item.model;
      const sourceUrl = isCape ? item.data_url : skinTexture(item, model);
      texture(sourceUrl).then(image => {
        if (image) render(preview, isCape ? null : image, isCape ? image : null,
          { mini: true, capeOnly: isCape, angle: isCape ? Math.PI + 0.22 : 0.32, slim: model === "slim" });
      });
    }
  }

  function renderAll() {
    for (const button of document.querySelectorAll("#wdTabs button")) {
      button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    }
    $("wdImport").classList.toggle("hidden", kind !== "skins");
    $("wdModel").classList.toggle("hidden", kind !== "skins" || !selectedSkin());
    $("wdPresetsNote").classList.toggle("hidden", kind !== "skins" || !profile?.loaded || !!profile.presets?.length);
    for (const button of document.querySelectorAll("#wdModel button")) {
      button.setAttribute("aria-pressed", String(button.dataset.model === draft?.model));
      button.disabled = saving || (!!pendingUpload?.legacy && button.dataset.model === "slim");
    }
    $("wdStatus").textContent = pendingUpload ? t("wd_skin_upload_pending")
      : profile?.loaded ? (changed() ? t("wd_unsaved") : t("wd_profile_verified")) : t("wd_login_required");
    $("wdName").textContent = displaySkinName(selectedSkin()) || profile?.username || t("wd_title");
    renderGrid();
    draw();
    busy(false);
    header();
  }

  async function importSkin(read) {
    if (loading || saving || !profile?.loaded) return;
    const seq = revision;
    loading = true; busy(true);
    try {
      const upload = await read();
      if (!upload || seq !== revision) return;
      if (!await texture(upload.data_url)) throw new Error(t("wd_png"));
      pendingUpload = upload;
      draft.skin_id = upload.id;
      draft.model = "classic";
      kind = "skins";
      showNotice(t("wd_upload_notice"));
      renderAll();
    } catch (error) {
      if (seq === revision) showToast(String(error?.message || error), "error");
    } finally {
      if (seq === revision) { loading = false; busy(false); }
    }
  }

  function bindImport() {
    $("wdImport").onclick = () => importSkin(() => api().preview_skin_file());
    document.addEventListener("dragover", event => {
      if (!event.dataTransfer.types.includes("Files") || !root.classList.contains("active")) return;
      event.preventDefault(); root.classList.add("dragging");
    });
    document.addEventListener("dragleave", event => {
      if (!event.relatedTarget) root.classList.remove("dragging");
    });
    document.addEventListener("drop", event => {
      root.classList.remove("dragging");
      if (!root.classList.contains("active") || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      const files = event.dataTransfer.files;
      if (files.length !== 1 || !/\.png$/i.test(files[0].name) || files[0].size > 1024 * 1024) {
        showToast(t("wd_png"), "error"); return;
      }
      importSkin(async () => {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reader.onabort = reject;
          reader.readAsDataURL(files[0]);
        });
        return api().preview_skin_upload(files[0].name.replace(/\.png$/i, ""), dataUrl);
      });
    });
  }

  for (const button of document.querySelectorAll("#wdTabs button")) {
    button.onclick = () => { kind = button.dataset.kind; renderAll(); };
  }
  for (const button of document.querySelectorAll("#wdModel button")) {
    button.onclick = () => { if (draft && selectedSkin() && !saving && !button.disabled) { draft.model = button.dataset.model; renderAll(); } };
  }
  $("wdReload").onclick = () => { if (!changed() || confirm(t("wd_dirty"))) load(); };
  $("wdAccount").onclick = () => switchPage("accounts");
  $("wdUndo").onclick = () => {
    if (!initial) return;
    pendingUpload = null; draft = { ...initial };
    angle = 0.4; tilt = 0.1; renderAll();
  };
  $("wdApply").onclick = async () => {
    if (!changed() || loading || saving || !profile || !draft) return;
    if (!confirm(t("wd_confirm_msa"))) return;
    const id = accountId(), seq = revision;
    saving = true; busy(true);
    try {
      const upload = pendingUpload && pendingUpload.id === draft.skin_id ? pendingUpload : null;
      const updated = await api().apply_wardrobe(id, { ...draft }, upload);
      if (seq !== revision || id !== accountId()) return;
      installProfile(updated);
      showToast(t("wd_saved"), "success");
    } catch (error) {
      if (seq === revision) {
        showToast(String(error?.message || error), "error");
        await load();
      }
    } finally {
      if (seq === revision) { saving = false; busy(false); }
    }
  };
  $("wdLeft").onclick = () => { angle -= 0.35; draw(); };
  $("wdRight").onclick = () => { angle += 0.35; draw(); };
  $("wdTurn").onclick = () => { angle += Math.PI; draw(); };
  $("wdSpin").onclick = () => {
    spinning = !spinning;
    $("wdSpin").setAttribute("aria-pressed", String(spinning));
    if (spinning) spinFrame(); else cancelAnimationFrame(frame);
  };
  function spinFrame() {
    if (!spinning || !root.classList.contains("active")) return;
    angle += 0.012; draw(); frame = requestAnimationFrame(spinFrame);
  }
  canvas.onpointerdown = event => { drag = { x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); };
  canvas.onpointermove = event => {
    if (!drag) return;
    angle += (event.clientX - drag.x) * 0.012;
    tilt = Math.max(-0.35, Math.min(0.35, tilt + (event.clientY - drag.y) * 0.005));
    drag = { x: event.clientX, y: event.clientY }; draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
  bindImport();

  return {
    open: () => { if (!profile || profile.account_id !== accountId()) load(); else renderAll(); },
    prefetch: () => { if (accountId() && !demoAccountActive() && (!profile || profile.account_id !== accountId())) load(); },
    header,
    accountChanged: () => { revision++; profileRequest = null; profileRequestAccount = ""; profile = null; initial = null; draft = null; pendingUpload = null; header(); if (accountId() && !demoAccountActive()) load(); else if (root.classList.contains("active")) load(); },
    translate: () => { header(); renderAll(); },
    leave: () => { spinning = false; cancelAnimationFrame(frame); },
    maySwitch: () => !saving && (!changed() || confirm(t("wd_dirty"))),
  };
})();
