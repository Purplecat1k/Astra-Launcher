// The bridge stays in app.js. This view only stores local display preferences.
const Library = (() => {
  const $ = id => document.getElementById(id);
  const paths = {
    rail:"M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 4v16",
    minimize:"M5 12h14",maximize:"M5 5h14v14H5z",close:"M6 6l12 12M18 6 6 18",
    more:"M5 12a.9.9 0 1 1 0 .01M12 12a.9.9 0 1 1 0 .01M19 12a.9.9 0 1 1 0 .01",
    bell:"M18.5 9a6.5 6.5 0 0 0-13 0c0 5-2.5 5.5-2.5 8h18c0-2.5-2.5-3-2.5-8M10 20a2.5 2.5 0 0 0 4 0M12 2V1",
    chip:"M5 5h14v14H5zM8 2v3m4-3v3m4-3v3M8 19v3m4-3v3m4-3v3M2 8h3m-3 4h3m-3 4h3m14-8h3m-3 4h3m-3 4h3M9 9h6v6H9z",
    sort:"M3 6h11M3 11h8m-8 5h5m10-12v16m-4-4 4 4 4-4",
    alphabet:"m3 16 4-10 4 10m-6-3h5m4-7h7l-7 10h7",
    shield:"m12 2 8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5l8-3Zm-4 9 3 3 5-5",
    check:"m5 12 4.5 4.5L19 7",bolt:"M14 2 3.5 14H11l-1 8 10.5-13H13l1-7Z",
    alert:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v6m0 4v-.1",
    user:"M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
    globe:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z",
    console:"M4 5h16v14H4zM7 9l3 3-3 3m5 0h4",
    arrow:"M4 12h16m-6-6 6 6-6 6",returnKey:"M20 6v9H5m5 5-5-5 5-5",
    upload:"M12 16V3M7 8l5-5 5 5M4 15v5h16v-5",
    cup:"M4 10h13v4c0 3-2 5-5 5H9c-3 0-5-2-5-5v-4ZM17 11h2a2 2 0 0 1 0 4h-2M4 22h14M8 3c-2 2 2 2 0 4m5-5c-2 2 2 2 0 5",
    camera:"M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    eye:"M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    sun:"M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
    inbox:"M7 4h10l4 9v6H3v-6zm-4 9h5l1.5 2h5l1.5-2h5",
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
  const glyph = (name, size=17) => `<svg class="glyph" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="${name==="play"||name==="stop"?"currentColor":"none"}" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  for (const item of document.querySelectorAll("[data-glyph]")) item.outerHTML = glyph(item.dataset.glyph);
  $("sidebarStorageMini").insertAdjacentHTML("afterbegin",glyph("drive",16));
  $("sidebarAccountBtn").insertAdjacentHTML("beforeend",glyph("right",15));

  let featuredId = null, listMode = false, showPinned = false, sortBy = "recent", saves = Promise.resolve();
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
  const dates = new Map();
  function played(inst) {
    if(inst.running) return t("status_running");
    if(inst.starting || launches.has(inst.id)) return t("start_pending");
    if(!Number(inst.last_played)) return t("not_yet_played");
    const minutes = Math.max(0,Math.floor((Date.now()/1000 - inst.last_played)/60));
    if(!minutes) return t("just_now");
    if(!dates.has(pcatLang)) dates.set(pcatLang,new Intl.RelativeTimeFormat(pcatLang,{numeric:"auto",style:"short"}));
    const [duration,unit] = minutes<60 ? [1,"minute"] : minutes<1440 ? [60,"hour"] :
      minutes<43200 ? [1440,"day"] : minutes<525600 ? [43200,"month"] : [525600,"year"];
    return dates.get(pcatLang).format(-Math.floor(minutes/duration),unit);
  }
  function ram(value) {
    const mb=Number(value);
    return mb>0 ? `${Number((mb/1024).toFixed(1)).toLocaleString(pcatLang)} ${t("unit_gb")}` : "—";
  }
  function current() {
    return state.instances.find(i=>i.id===featuredId) || state.instances.find(i=>i.running) || state.instances[0];
  }
  function showMemory(){
    const active=$("page-instance").classList.contains("active")
      ? state.instances.find(i=>i.id===state.currentInstanceId) : current();
    const allocated=Number(active?.ram_mb || state.settings.default_ram_mb);
    const total=Number(state.systemStats?.system_ram_mb);
    const area=$("ramSummary");
    area.hidden=!active || !(total>0 && allocated>0);
    if(area.hidden)return;
    $("ramPack").textContent=active.name;
    $("ramPack").title=active.name;
    $("selectedRam").textContent=ram(allocated);
    $("ramSystem").textContent=`${ram(total)} ${t("total_memory")}`;
    area.style.setProperty("--ram",Math.min(100,allocated/total*100)+"%");
    area.title=`${active.name} · ${t("assigned_ram")} ${allocated} ${t("unit_mb")} / ${t("pc_ram")} ${total} ${t("unit_mb")}`;
  }
  function hero() {
    const packs=state.instances;
    const totalMods=packs.reduce((sum,item)=>sum+(Number(item.mod_count)||0),0);
    $("libraryStats").innerHTML=`<span>${glyph("layers",15)}<b>${packs.length}</b> ${esc(t("stat_instances"))}</span>
      <span>${glyph("mods",15)}<b>${totalMods}</b> ${esc(t("stat_installed"))}</span>
      <span>${glyph("backup",15)}<b id="libraryBackups">${Number(state.systemStats?.backups_count)||0}</b> ${esc(t("stat_backups"))}</span>`;
    const panel=$("heroBanner"),content=$("heroContent"),inst=current();
    showMemory();
    panel.classList.toggle("welcome", !inst);
    if(!inst){
      delete panel.dataset.pack;
      content.innerHTML=`<div class="hero-copy">
        <div class="hero-eyebrow">${glyph("magic")}${esc(t("hero_welcome"))}</div>
        <div class="hero-title">${esc(t("hero_create_first"))}</div>
        <p class="hero-description">${esc(t("hero_empty_description"))}</p>
        <div class="hero-actions"><button data-action="new" class="btn btn-primary">${glyph("plus")}${esc(t("hero_create_btn"))}</button>
        <button class="btn btn-secondary" data-action="import" data-import-mrpack>${glyph("import")}<span>${esc(t("btn_import_mrpack"))}</span></button></div></div>`;
      updateImportButtons();
      return;
    }
    const idx=packs.indexOf(inst);
    panel.dataset.pack=inst.id;
    const label=inst.running?"hero_in_game":inst.last_played?"hero_recent":"hero_ready";
    const dots=packs.length>7 ? `<span class="page-count">${idx+1} / ${packs.length}</span>` : packs.map(item=>
      `<button data-action="feature" class="pager-dot" data-id="${esc(item.id)}" aria-pressed="${item===inst}" title="${esc(item.name)}" aria-label="${esc(item.name)}"></button>`).join("");
    const pager=packs.length<2?"":`<div class="hero-pager">
      <button class="square" data-action="prev" ${attrs("previous_pack")}>${glyph("left")}</button>
      ${dots}
      <button class="square" data-action="next" ${attrs("next_pack")}>${glyph("right")}</button></div>`;
    content.innerHTML=`<div class="hero-copy">
      <div class="hero-eyebrow ${inst.running?"playing":""}">${glyph(inst.running?"game":inst.last_played?"clock":"magic",15)}${esc(t(label))}</div>
      <div class="hero-title${inst.name.length>20?" long-title":""}" title="${esc(inst.name)}">${esc(inst.name)}</div>
      <div class="hero-description">
        <span>${glyph("box",16)}${esc(inst.mc_version)}</span>
        <span>${glyph("layers",16)}${esc(loader(inst))}</span>
        <span>${glyph("mods",16)}${modCount(inst)}</span>
      </div>
      <div class="hero-actions">${play(inst,true)}
        <button data-action="manage" class="btn btn-secondary">${glyph("adjust",18)}${esc(t("manage_pack"))}</button>
        <button data-action="folder" class="btn btn-secondary square" ${attrs("btn_folder",inst.name)}>${glyph("folder",19)}</button>
      </div>
    </div>${pager}<span class="sky-twinkle" aria-hidden="true"></span>`;
  }
  function modCount(inst) {
    const n=Number(inst.mod_count)||0;
    const key=pcatLang==="uk" ? ((n%10===1 && n%100!==11)?"singular_mod":
      ([2,3,4].includes(n%10)&&![12,13,14].includes(n%100))?"few_mods":"mods_suffix") : (n===1?"singular_mod":"mods_suffix");
    return `${n} ${esc(t(key))}`;
  }
  const loader = i => ({fabric:"Fabric",forge:"Forge",neoforge:"NeoForge",quilt:"Quilt",vanilla:"Vanilla"}[String(i.loader).toLowerCase()] || i.loader || "Vanilla");
  const symbols = ["tree","castle","moon","peak","gem","planet"];
  // These little pixel emblems belong to the six existing covers. A player's
  // custom icon always takes precedence. The panoramas remain independent.
  const emblems = [
    ['#4c2683 #7c46c2 #ad78ef #55bf87 #a8ee97 #fcfaac #347672 #7ee9ff',
     '..55....','...54...','..4.....','..754...','..7...55','.5545544','54444447','47777221','1231231.','.11231..','..812...','..8.1...'],
    ['#462966 #704d98 #b594ee #e2caff #ffc56e #ff798c #866be5 #6543b2',
     '.....66.....','.....6......','....74......','....77......','...7887.....','..1.43...1..','434.53..434.','33444344332.','23533533532.','23443343332.','13321512321.','12221112221.'],
    ['#522064 #a53c8d #ee458c #ff85a4 #fff1ce #ffd1a1 #cf979f #803775',
     '....3333....','..34445533..','.3443455533.','.3553333332.','345533335532','333333335532','822222222228','.8865557688.','...655557...','...655567...','...766677...','....8778....'],
    ['#472442 #834443 #b46541 #ff9456 #ffd68d #fff1b1 #734280 #d2adff',
     '........8...','.......8....','.....4..21..','....454.21..','...4544421..','..45444442..','.4533333332.','453333333332','.3266235621.','.3266235621.','.3122112321.','.1111111111.'],
    ['#422473 #6a38aa #9254d0 #b574f6 #e09cfc #fff0fe #ffb5fb #e563ff',
     '.......6....','..6...654...','..56..653...','.6545.543.6.','.6543554254.','.4543542453.','..342443531.','..23543332..','.5433332112.','434222155232','232113441111','.11111111...'],
    ['#432579 #643898 #9663ef #c79afd #e9c6ff #fffaff #ffa4df #fb74d1',
     '............','.....554....','...554443...','..56443343.7','..5434432778','.7443327781.','7743277812..','3277781222..','778132222...','8...1111....','............','............']
  ].map(([colors,...rows])=>{
    const paths=colors.split(" ").map((color,i)=>{
      let d="";
      rows.forEach((row,y)=>[...row].forEach((n,x)=>{
        if (+n===i+1) d+=`M${x+(12-row.length)/2} ${y}h1v1h-1Z`;
      }));
      return d?`<path d="${d}" fill="${color}"/>`:"";
    }).join("");
    return `<svg class="pixel-emblem" viewBox="0 0 12 12" aria-hidden="true" shape-rendering="crispEdges">${paths}</svg>`;
  });
  function icon(inst,art){
    return inst.icon_url ? `<img class="instance-custom-icon" src="${esc(inst.icon_url)}" alt="" draggable="false"/>` : emblems[art];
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
    const last=esc(played(inst));
    return `<article class="instance-card${inst.running?" running":""}" data-pack="${esc(inst.id)}" style="--cover:url('realm-${art}.png')">
      <div class="pack-art">
        <button class="inst-icon" data-action="image" ${attrs("choose_instance_icon",name)}>${icon(inst,art)}<span>${glyph("image",19)}</span></button>
        <button class="square cover-pack" data-action="art" ${attrs("choose_cover",name)}>${glyph("image",16)}</button>
        <button class="square pin-pack" data-action="pin" aria-pressed="${isPinned}" ${attrs(isPinned?"unpin_pack":"pin_pack",name)}>${glyph("star",16)}</button>
      </div>
      <button class="pack-info" data-action="manage" title="${esc(name)}">
        <span class="inst-card-title">${esc(name)}</span>
        <span class="inst-badges"><span>${esc(inst.mc_version)}</span><span>${esc(loader(inst))}</span><span>${modCount(inst)}</span></span>
      </button>
      <div class="inst-card-actions">
        <span class="last-session" title="${last}">${glyph(inst.running?"game":"clock",14)}<span>${last}</span></span>
        <button class="mini-action square pack-more" data-action="more" aria-expanded="false" aria-controls="packMenu" ${attrs("pack_more",name)}>${glyph("more",19)}</button>
        ${play(inst)}
      </div></article>`;
  }
  function packMenu(trigger,id,point){
    const inst=state.instances.find(i=>i.id===id);
    if(!inst) return;
    const menu=$("packMenu");
    const entries=[["manage","adjust","btn_mods_opts"],["preview","eye","show_featured"],["folder","folder","btn_folder"],
         ["shortcut","shortcut","create_instance_shortcut"],["art","image","choose_cover"],["image","box","choose_instance_icon"],
         ["pin","star",pinned.has(id)?"unpin_pack":"pin_pack"]];
    menu.dataset.pack=id;
    menu.innerHTML=`<strong class="popup-caption">${esc(inst.name)}</strong>`+entries.map(([action,symbol,label])=>
      `<button data-action="${action}">${glyph(symbol)}<span>${esc(t(label))}</span></button>`).join("");
    Shell.popup(trigger,menu,point);
  }
  function collection(){
    const packs=state.instances;
    const grid=$("instancesGrid");
    if(!packs.length){
      showPinned=false;
      $("librarySearchInput").value=state.librarySearch="";
      $("libraryLoaderFilter").value=state.libraryFilterLoader="all";
    }
    if(!$("packMenu").hidden) Shell.closePopup();
    $("collectionTools").classList.toggle("hidden",!packs.length);
    $("gridView").setAttribute("aria-pressed",String(!listMode));
    $("listView").setAttribute("aria-pressed",String(listMode));
    $("showAllPacks").setAttribute("aria-pressed",String(!showPinned));
    $("showPinned").setAttribute("aria-pressed",String(showPinned));
    $("sortLibrary").classList.toggle("filtered",sortBy!=="recent");
    for (const item of $("sortChoices").children) item.setAttribute("aria-pressed",String(item.dataset.sort===sortBy));
    grid.classList.toggle("list-mode",listMode);
    const query=state.librarySearch.trim().toLowerCase();
    const filtered=packs.filter(inst => (!showPinned || pinned.has(inst.id))
        && (state.libraryFilterLoader==="all" || loader(inst).toLowerCase()===state.libraryFilterLoader)
        && [inst.name,inst.mc_version,loader(inst)].some(value=>String(value).toLowerCase().includes(query)))
        .sort((a,b)=>{
          const pin=Number(pinned.has(b.id))-Number(pinned.has(a.id));
          if(sortBy==="name")return a.name.localeCompare(b.name,pcatLang,{numeric:true,sensitivity:"base"});
          if(sortBy==="mods")return (b.mod_count||0)-(a.mod_count||0);
          return pin || (b.last_played||0)-(a.last_played||0);
        });
    $("libraryCollectionCount").textContent=showPinned?packs.length:filtered.length;
    if(!packs.length){
      grid.innerHTML=["discover","curseforge"].map(source=>`<button class="explore-link" data-action="${source}">${document.querySelector('.nav-item[data-page="'+source+'"] .nav-icon').innerHTML}${esc(t(source==="discover"?"disc_title":"cf_title"))}${glyph("right")}</button>`).join("");
    }else if(!filtered.length){
      const emptyPins=showPinned && !packs.some(p=>pinned.has(p.id));
      grid.innerHTML=`<div class="empty-state">${glyph(emptyPins?"star":"search",30)}<p>${esc(t(emptyPins?"no_pins":"no_filter_match"))}</p>
        <button class="btn btn-secondary" data-action="clear">${esc(t("clear_filters"))}</button></div>`;
    }else{
      const art=artwork();
      grid.innerHTML=filtered.map(item=>card(item,art.get(item.id))).join("");
      if (!listMode && filtered.length<3 && !query && !showPinned && state.libraryFilterLoader==="all")
        grid.insertAdjacentHTML("beforeend",`<button class="new-tile" data-action="new"><span>${glyph("plus",24)}</span>${esc(t("btn_create_pack"))}</button>`);
    }
  }
  function activate(event){
    const button=event.target.closest("button[data-action]");
    if(!button || button.disabled)return;
    const action=button.dataset.action;
    const id=button.closest("[data-pack]")?.dataset.pack;
    if(button.closest("#packMenu"))Shell.closePopup(true);
    switch(action){
      case "more":packMenu(button,id);break;
      case "folder":api().open_instance_folder(id,"");break;
      case "preview":case "feature":{
        featuredId=action==="preview" ? id : button.dataset.id;
        hero();
        if(action==="preview") document.querySelector(".main-view").scrollTop=0;
        const dot=$("heroBanner").querySelector('.pager-dot[aria-pressed="true"]');
        (dot || $("heroBanner").querySelector('.hero-title'))?.focus({preventScroll:true});
        break;
      }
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
      case "discover":case "curseforge":switchPage(action);break;
      case "play":featuredId=id; launchInst(id);break;
      case "stop":stopInst(id);break;
      case "shortcut":createInstanceShortcut(id);break;
      case "art":chooseCover(id);break;
      case "image":changeInstanceIcon(id);break;
      case "manage":featuredId=id;openInstanceDetail(id);break;
      case "clear": {
        showPinned=false;
        $("librarySearchInput").value=state.librarySearch="";
        $("libraryLoaderFilter").value=state.libraryFilterLoader="all";
        collection(); $("librarySearchInput").focus(); break;
      }
    }
  }
  $("heroBanner").onclick=$("instancesGrid").onclick=$("packMenu").onclick=activate;
  $("instancesGrid").addEventListener("contextmenu",event=>{
    const card=event.target.closest(".instance-card");
    if(!card) return;
    event.preventDefault();
    packMenu(card.querySelector(".pack-more"),card.dataset.pack,{x:event.clientX,y:event.clientY});
  });
  $("showAllPacks").onclick=$("showPinned").onclick=e=>{
    showPinned=e.currentTarget.id==="showPinned";collection();
  };
  $("sortChoices").onclick=event=>{
    const button=event.target.closest("[data-sort]");
    if(!button)return;
    sortBy=button.dataset.sort;
    Shell.closePopup(true);
    collection();
  };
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
    if(e.ctrlKey && (e.code==="KeyF" || e.key.toLowerCase()==="f") && $("page-library").classList.contains("active") && state.instances.length){
      e.preventDefault();$("librarySearchInput").focus();$("librarySearchInput").select();
    }
  });
  return {restore, hero, collection, detail, forget, glyph, showMemory, icon, artwork, loader};
})();
