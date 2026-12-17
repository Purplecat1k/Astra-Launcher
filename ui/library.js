// The bridge stays in app.js. This view only stores local display preferences.
const Library = (() => {
  const $ = id => document.getElementById(id);
  const paths = {
    copy:"M9 9h12v12H9zM15 5V3H3v12h2", save:"M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7",
    grid:"M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    list:"M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11",
    search:"M18 10a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0zm-2 6 5 5",
    filter:"M3 6h4m4 0h10M3 18h10m4 0h4M9 4v4m6 8v4M3 12h18",
    down:"M6 9l6 6 6-6", left:"M15 5l-7 7 7 7",right:"M9 5l7 7-7 7",
    game:"M7 6h10q3 0 4 6l1 5q0 4-4 2l-3-3H9l-3 3q-4 2-4-2l1-5q1-6 4-6zM6 11h4M8 9v4m7-1h.1m2-2h.1",
    import:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    plus:"M12 4v16M4 12h16", trash:"M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7",
    refresh:"M20 10a8 8 0 10-1.6 7M20 4v6h-6",
    play:"M6 4.8Q6 3 7.7 4l12 7q1.8 1 0 2l-12 7Q6 21 6 19.2Z",stop:"M5 5h14v14H5z",
    box:"M3 7l9-5 9 5v10l-9 5-9-5zm0 0 9 5 9-5m-9 5v10m-4-17 9 5",
    layers:"M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
    mods:"M4 4h5a3 3 0 116 0h5v5a3 3 0 000 6v5h-5a3 3 0 00-6 0H4v-5a3 3 0 110-6Z",
    clock:"M21 12a9 9 0 11-18 0 9 9 0 0118 0zM12 6v6l4 2",
    image:"M3 4h18v16H3zM4 16l5-5 6 6m-2-2 4-4 4 4M15 8h.1",
    shortcut:"M12 4H4v16h16v-8M11 13 21 3m-7 0h7v7",
    star:"M12 2l3 6.5 7 1-5 5 1.3 7L12 18l-6.3 3.5 1.3-7-5-5 7-1z",
    adjust:"M3 6h10m5 0h3M3 12h3m5 0h10M3 18h10m5 0h3M18 6a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0M11 12a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0M18 18a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0",
    magic:"M10 3q1.5 7.5 8 9-6.5 1.5-8 9-1.5-7.5-8-9 6.5-1.5 8-9zm9-1v6m-3-3h6M19 16v5m-2.5-2.5h5",
    drive:"M2 14l3-10h14l3 10v6H2zM2 14h20M6 17h.1m3 0h.1",
    backup:"M3 10a9 9 0 119 11 9 9 0 01-7-3M3 4v6h6m3-3v5l3 2",
    folder:"M3 6h7l2 2h9v12H3zM3 11h18",
    moon:"M20 15A9 9 0 019 3a9 9 0 1011 12zM17 3v6m-3-3h6",
    tree:"M12 2l7 9h-4l6 7H3l6-7H5zM12 18v4",
    gem:"M6 4h12l4 6-10 11L2 10zM2 10h20M9 4l-2 6 5 11 5-11-2-6",
    peak:"M2 19 10 5l4 7 3-4 6 11H2zm5-9 3 2 3-2",
    castle:"M3 4v16h18V4h-3v4h-4V4h-4v4H6V4zM10 20v-5a2 2 0 014 0v5",
    planet:"M19 12a7 7 0 11-14 0 7 7 0 0114 0zm0-5c9-2-1 5-6 7s-15 5-9-1",
  };
  const glyph = (name, size=17) => `<svg class="glyph" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round" fill="${name==="play"||name==="stop"?"currentColor":"none"}" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  for (const item of document.querySelectorAll("[data-glyph]")) item.outerHTML = glyph(item.dataset.glyph);
  $("sidebarStorageMini").insertAdjacentHTML("afterbegin",glyph("drive",16));
  $("sidebarAccountBtn").insertAdjacentHTML("beforeend",glyph("right",15));

  let featuredId = null, listMode = false, saves = Promise.resolve();
  const pinned = new Set();
  const covers = new Map();
  function restore(settings) {
    if (Array.isArray(settings.instance_covers)) {
      for (const pair of settings.instance_covers) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && Number.isInteger(pair[1]) && symbols[pair[1]]) {
          covers.set(pair[0],pair[1]);
        }
      }
    }
    listMode = settings.library_view === "list";
    if (Array.isArray(settings.pinned_instances)) {
      for (const id of settings.pinned_instances) if (typeof id === "string") pinned.add(id);
    }
  }
  function savePreferences() {
    const data = {library_view:listMode?"list":"grid",pinned_instances:[...pinned], instance_covers:[...covers]};
    saves = saves.then(() => api().save_settings(data)).catch(err => showToast(String(err?.message || err),"error"));
  }
  function attrs(key, name=""){
    const label = esc(t(key) + (name ? " · "+name : ""));
    return `title="${esc(t(key))}" aria-label="${label}"`;
  }
  function play(inst, hero=false){
    const running = inst.running, busy = !running && (inst.starting || launches.has(inst.id));
    const key = busy ? "start_pending" : running ? (hero?"hero_stop":"btn_stop_sm") : (hero?"hero_play_now":"btn_play_sm");
    return `<button class="btn pack-play ${running?"btn-danger":"btn-primary"}" data-action="${running?"stop":"play"}" ${attrs(key,inst.name)} ${busy?"disabled":""}>
      ${busy?'<span class="spinner" aria-hidden="true"></span>':glyph(running?"stop":"play",hero?19:15)}${esc(t(key))}</button>`;
  }
  function hero() {
    const packs = state.instances;
    const totalMods = packs.reduce((sum,item)=>sum+(Number(item.mod_count)||0),0);
    $("libraryStats").innerHTML = `<span>${glyph("layers",15)}${esc(t("stat_instances"))} <b>${packs.length}</b></span>
      <span>${glyph("mods",15)}${esc(t("stat_installed"))} <b>${totalMods}</b></span>
      <span>${glyph("backup",15)}${esc(t("stat_backups"))} <b id="libraryBackups">${Number(state.systemStats?.backups_count)||0}</b></span>`;
    const panel = $("heroBanner");
    const inst = packs.find(i=>i.id===featuredId) || packs.find(i=>i.running) || packs[0];
    panel.classList.toggle("welcome", !inst);
    if(!inst){
      panel.innerHTML=`<div class="hero-copy">
        <div class="hero-eyebrow">${glyph("magic")}${esc(t("hero_welcome"))}</div>
        <div class="hero-title">${esc(t("hero_create_first"))}</div>
        <p class="hero-description">${esc(t("hero_empty_description"))}</p>
        <div class="hero-actions"><button data-action="new" class="btn btn-primary">${glyph("plus")}${esc(t("hero_create_btn"))}</button>
        <button class="btn btn-secondary" data-action="import" data-import-mrpack>${glyph("import")}<span>${esc(t("btn_import_mrpack"))}</span></button></div></div>`;
      updateImportButtons();
      return;
    }
    const idx = packs.indexOf(inst);
    panel.dataset.pack=inst.id;
    const label = inst.running?"hero_in_game":inst.last_played?"hero_recent":"hero_ready";
    const pager = packs.length<2 ? "" : `<div class="hero-pager">
      <button class="square" data-action="prev" ${attrs("previous_pack")}>${glyph("left")}</button>
      <span>${idx+1} / ${packs.length}</span>
      <button class="square" data-action="next" ${attrs("next_pack")}>${glyph("right")}</button></div>`;
    panel.innerHTML = `<div class="hero-copy">
      <div class="hero-eyebrow">${glyph(inst.running?"game":inst.last_played?"clock":"magic",16)}${esc(t(label))}</div>
      <div class="hero-title" title="${esc(inst.name)}">${esc(inst.name)}</div>
      <div class="hero-description">
        <span>${glyph("box",16)}${esc(inst.mc_version)}</span>
        <span>${glyph("layers",16)}${esc(loader(inst))}</span>
        <span>${glyph("mods",16)}${Number(inst.mod_count)||0} ${esc(t("mods_suffix"))}</span>
      </div>
      <div class="hero-actions">${play(inst,true)}
        <button data-action="manage" class="btn btn-secondary">${glyph("adjust")}${esc(t("manage_pack"))}</button>
      </div>
    </div>${pager}<span class="sky-twinkle" aria-hidden="true"></span>`;
    const original = panel.querySelector(".hero-title");
    if(inst.name.length>20)original.classList.add("long-title");
  }
  const loader = i => ({fabric:"Fabric",forge:"Forge",neoforge:"NeoForge",quilt:"Quilt",vanilla:"Vanilla"}[String(i.loader).toLowerCase()] || i.loader || "Vanilla");
  const symbols = ["tree","castle","moon","peak","gem","planet"];
  function icon(inst,art){
    return inst.icon_url ? `<img class="instance-custom-icon" src="${esc(inst.icon_url)}" alt="" />` : glyph(symbols[art],26);
  }
  function artwork(){
    // Keep assignments independent of filtering, pinning and last-played order.
    const slots=new Map();
    const ids=state.instances.map(i=>i.id).sort();
    ids.forEach((id,i)=>{
      let art=0;
      for(const c of id) art=(art*31+c.charCodeAt(0))>>>0;
      art%=symbols.length;
      if(i<symbols.length)while([...slots.values()].includes(art))art=(art+1)%symbols.length;
      slots.set(id, covers.get(id) ?? art);
    });
    return slots;
  }
  function detail(inst){
    const art=artwork().get(inst.id)??0;
    $("detailIcon").innerHTML=icon(inst,art);
    $("page-instance").style.setProperty("--cover",`url("realm-${art}.png")`);
  }
  function forget(id){
    if (featuredId === id) featuredId = null;
    const changed = pinned.delete(id);
    if (covers.delete(id) || changed) savePreferences();
  }
  const picker = $("coverPicker");
  $("closeCover").onclick = () => picker.close();
  function chooseCover(id){
    const current=artwork().get(id);
    const choices=$("coverChoices");
    choices.innerHTML=symbols.map((symbol,i)=>
      `<button type="button" aria-pressed="${current===i}" data-cover="${i}"><img src="realm-${i}.png" alt=""/><span>${glyph(symbol,16)}${esc(t("scene_"+i))}</span></button>`
    ).join("");
    choices.onclick = event => {
      const option=event.target.closest("[data-cover]");
      if (!option) return;
      picker.close();
      if(!state.instances.some(item=>item.id===id)) return;
      covers.set(id,Number(option.dataset.cover));
      collection();
      savePreferences();
      const target = Array.from($("instancesGrid").children).find(item=>item.dataset.pack===id);
      target?.querySelector(".cover-pack").focus({preventScroll:true});
    };
    picker.showModal();
    choices.querySelector('[aria-pressed="true"]')?.focus();
  }
  function card(inst,art){
    const isPinned=pinned.has(inst.id), name=inst.name;
    return `<article class="instance-card" data-pack="${esc(inst.id)}" style="--cover:url('realm-${art}.png')">
      <div class="pack-art">
        <button class="inst-icon" data-action="image" ${attrs("choose_instance_icon",name)}>${icon(inst,art)}</button>
        <button class="square cover-pack" data-action="art" ${attrs("choose_cover",name)}>${glyph("image",16)}</button>
        <button class="square pin-pack" data-action="pin" aria-pressed="${isPinned}" ${attrs(isPinned?"unpin_pack":"pin_pack",name)}>${glyph("star",16)}</button>
      </div>
      <button class="pack-info" data-action="manage" title="${esc(name)}">
        <span class="inst-card-title">${esc(name)}</span>
        <span class="inst-badges"><span>${esc(inst.mc_version)}</span><span>${esc(loader(inst))}</span><span>${Number(inst.mod_count)||0} ${esc(t("mods_suffix"))}</span></span>
      </button>
      <div class="inst-card-actions">${play(inst)}
        <button class="btn btn-secondary square" data-action="shortcut" ${attrs("create_instance_shortcut",name)}>${glyph("shortcut")}</button>
        <button class="btn btn-secondary square" data-action="manage" ${attrs("btn_mods_opts",name)}>${glyph("adjust")}</button>
      </div></article>`;
  }
  function collection(){
    const packs=state.instances;
    const grid=$("instancesGrid");
    $("collectionTools").classList.toggle("hidden",!packs.length);
    $("gridView").setAttribute("aria-pressed",String(!listMode));
    $("listView").setAttribute("aria-pressed",String(listMode));
    grid.classList.toggle("list-mode",listMode);
    const query=state.librarySearch.trim().toLowerCase();
    const filtered=packs.filter(inst => (state.libraryFilterLoader==="all" || loader(inst).toLowerCase()===state.libraryFilterLoader)
        && [inst.name,inst.mc_version,loader(inst)].some(value=>String(value).toLowerCase().includes(query)))
        .sort((a,b)=>Number(pinned.has(b.id))-Number(pinned.has(a.id)));
    $("libraryCollectionCount").textContent=filtered.length;
    if(!packs.length){
      grid.innerHTML=`<button class="explore-link" data-action="discover">${glyph("search",23)}${esc(t("disc_title"))}${glyph("right")}</button>
         <button class="explore-link" data-action="ai">${glyph("magic",23)}${esc(t("ai_title"))}${glyph("right")}</button>`;
    }else if(!filtered.length){
      grid.innerHTML=`<div class="empty-state">${glyph("search",30)}<p>${esc(t("no_filter_match"))}</p>
        <button class="btn btn-secondary" data-action="clear">${esc(t("clear_filters"))}</button></div>`;
    }else{
      const art=artwork();
      grid.innerHTML=filtered.map(item=>card(item,art.get(item.id))).join("");
      if (!listMode && filtered.length < 3 && !query && state.libraryFilterLoader==="all")
        grid.insertAdjacentHTML("beforeend",`<button class="new-tile" data-action="new"><span>${glyph("plus",24)}</span>${esc(t("btn_create_pack"))}</button>`);
    }
  }
  function activate(event){
    const button=event.target.closest("button[data-action]");
    if(!button || button.disabled)return;
    const action=button.dataset.action;
    const id=button.closest("[data-pack]")?.dataset.pack;
    switch(action){
      case "prev": case "next": {
        const all=state.instances, i=all.findIndex(item=>item.id===id);
        if(i<0)return;
        featuredId=all[(i+(action==="prev"?-1:1)+all.length)%all.length].id;
        hero();
        $("heroBanner").querySelector('[data-action="'+action+'"]')?.focus({preventScroll:true});
        break;
      }
      case "pin": {
        if(pinned.has(id))pinned.delete(id);else pinned.add(id);
        collection();savePreferences();
        const item=Array.from($("instancesGrid").children).find(item=>item.dataset.pack===id);
        item?.querySelector(".pin-pack").focus({preventScroll:true});
        break;
      }
      case "new":openCreateModal();break;
      case "import":importMrpackFromDisk();break;
      case "discover":case "ai":switchPage(action);break;
      case "play":featuredId=id; launchInst(id);break;
      case "stop":stopInst(id);break;
      case "shortcut":createInstanceShortcut(id);break;
      case "art":chooseCover(id);break;
      case "image":changeInstanceIcon(id);break;
      case "manage":featuredId=id;openInstanceDetail(id);break;
      case "clear": {
        $("librarySearchInput").value=state.librarySearch="";
        $("libraryLoaderFilter").value=state.libraryFilterLoader="all";
        collection(); $("librarySearchInput").focus(); break;
      }
    }
  }
  $("heroBanner").onclick=$("instancesGrid").onclick=activate;
  $("librarySearchInput").oninput=e=>{state.librarySearch=e.target.value;collection()};
  $("libraryLoaderFilter").onchange=e=>{state.libraryFilterLoader=e.target.value;collection()};
  $("gridView").onclick=$("listView").onclick=e=>{
    listMode=e.currentTarget.id==="listView"; collection();savePreferences();
  };
  const demo = $("demoOptions");
  function demoMenu(open){
    $("demoMenu").classList.toggle("hidden",!open);
    demo.setAttribute("aria-expanded",String(open));
  }
  demo.onclick=()=>demoMenu(demo.getAttribute("aria-expanded")!=="true");
  document.addEventListener("click",e=>{if(!demo.contains(e.target))demoMenu(false)});
  document.addEventListener("focusin",e=>{if(!e.target.closest(".demo-controls"))demoMenu(false)});
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && demo.getAttribute("aria-expanded")==="true"){
      demoMenu(false);demo.focus();return;
    }
    if(document.querySelector("dialog[open],.modal-backdrop:not(.hidden),.lightbox-backdrop:not(.hidden)"))return;
    if(e.ctrlKey && e.key.toLowerCase()==="f" && $("page-library").classList.contains("active") && state.instances.length){
      e.preventDefault();$("librarySearchInput").focus();$("librarySearchInput").select();
    }
  });
  return {restore, hero, collection, detail, forget, glyph};
})();
