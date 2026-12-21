// Desktop chrome, transient menus and local search. Nothing here opens a game
// or changes an instance without using the launcher's existing actions.
const Shell = (() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const glyph=Library.glyph;
  const rail=$("toggleSidebar"),quick=$("quickDialog"),input=$("quickSearch"),results=$("quickResults");
  let expanded=true, popupOwner=null, panel=null;
  try {expanded=localStorage.getItem("pcat.rail")!=="small";} catch {}
  function setRail(open) {
    expanded=open;
    document.body.classList.toggle("compact-nav",!open);
    rail.dataset.tip=open?"rail_collapse":"rail_expand";
    rail.title=t(rail.dataset.tip);
    rail.setAttribute("aria-expanded",String(open));
    rail.setAttribute("aria-label",rail.title);
  }
  setRail(expanded);
  rail.onclick=()=>{
    setRail(!expanded);
    try {localStorage.setItem("pcat.rail",expanded?"large":"small");} catch {}
  };

  function closePopup(focus=false) {
    if(!panel)return;
    panel.hidden=true;
    popupOwner.setAttribute("aria-expanded","false");
    if(focus && popupOwner.isConnected)popupOwner.focus({preventScroll:true});
    panel=null;popupOwner=null;
  }
  function popup(trigger,menu,point) {
    const same=trigger===popupOwner;
    closePopup();
    if(same && !point)return;
    popupOwner=trigger;panel=menu;
    document.body.append(menu);
    menu.hidden=false;
    trigger.setAttribute("aria-expanded","true");
    const rect=trigger.getBoundingClientRect();
    const {offsetWidth:w,offsetHeight:h}=menu;
    const x=point?.x ?? (rect.right-w);
    const y=point?.y ?? (rect.bottom+7);
    const flip=y+h+8>innerHeight && rect.top>h+12;
    menu.style.left=Math.max(8,Math.min(x,innerWidth-w-8))+"px";
    menu.style.top=Math.max(8,Math.min(flip?rect.top-h-7:y,innerHeight-h-8))+"px";
    if(trigger.matches(":focus-visible")) menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
  }
  for (const id of ["btnImportMenu","sortLibrary","btnActivity"]) {
    const control=$(id),menu=$(control.getAttribute("aria-controls"));
    control.onclick=()=>{
      if(id==="btnActivity"){
        $("btnActivity").querySelector("span").hidden=true;
        updateActivity();
      }
      popup(control,menu);
    };
    control.addEventListener("keydown",e=>{
      if(!["ArrowDown","ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      if(menu.hidden)control.click();
      const options=menu.querySelectorAll("button:not(:disabled)");
      options[e.key==="ArrowUp"?options.length-1:0]?.focus();
    });
  }
  $("importChoices").addEventListener("click",()=>closePopup(true));
  for(const name of ["pointerdown","focusin"])document.addEventListener(name,e=>{
    if(panel && !panel.contains(e.target) && !popupOwner.contains(e.target))closePopup();
  },true);
  window.addEventListener("resize",()=>closePopup());
  window.addEventListener("blur",()=>closePopup());
  document.querySelector(".main-view").addEventListener("scroll",()=>closePopup(),{passive:true});
  document.addEventListener("keydown",e=>{
    if(!panel)return;
    if(e.key==="Escape"){e.preventDefault();closePopup(true);return;}
    if(["ArrowUp","ArrowDown","Home","End"].includes(e.key)){
      const elements=[...panel.querySelectorAll('button:not(:disabled)')];
      if(!elements.length)return;
      e.preventDefault();
      const i=elements.indexOf(document.activeElement);
      const index=e.key==="Home"?0:e.key==="End"?elements.length-1:i+(e.key==="ArrowUp"?-1:1);
      elements[(index+elements.length)%elements.length]?.focus();
    }
  });

  // Keep only short, in-memory notifications. Avoid game logs and credentials.
  const notices=[];
  const bell=$("btnActivity"),list=$("activityList");
  function updateActivity(){
    const active=Array.from(tasks.values());
    bell.classList.toggle("working",active.length>0);
    
    $("clearActivity").disabled=!notices.length;
    const rows=active.map(job=> {
      const percent=Math.max(0,Math.min(100,Math.round(job.percent||0)));
      return `<div class="activity-row job">${glyph("import")}<div><strong>${esc(job.message)}</strong>
        <progress max="100" value="${percent}"></progress></div><small>${percent}%</small></div>`;
    });
    for(const message of notices){
      const time=message.date.toLocaleTimeString(pcatLang,{hour:"2-digit",minute:"2-digit"});
      rows.push(`<div class="activity-row ${message.type}">${glyph(message.type==="error"?"alert":message.type==="success"?"check":"bell")}
        <div>${esc(message.text)}</div><small>${esc(time)}</small></div>`);
    }
    list.innerHTML=rows.join("") || `<div class="blank-activity">${glyph("inbox",30)}${esc(t("activity_empty"))}</div>`;
  }
  function notify(message,type){
    notices.unshift({text:String(message).slice(0,650),type:["error","success"].includes(type)?type:"info",date:new Date()});
    if(notices.length>15)notices.pop();
    if($("activityPanel").hidden)bell.querySelector("span").hidden=false;
    else updateActivity();
  }
  function progress() {
    if($("activityPanel").hidden)bell.classList.toggle("working",tasks.size>0);
    else updateActivity();
  }
  $("clearActivity").onclick=()=>{notices.length=0;updateActivity()};
  // Follow the normal navigation path, including catalog filters and profile UI.
  let choices=[],cursor=0;
  function choose(i) {
    if(!choices[i])return;
    quick.close();
    choices[i].open();
  }
  function highlight(i){
    if(!choices.length){input.removeAttribute("aria-activedescendant");return;}
    cursor=(i+choices.length)%choices.length;
    for(const row of results.querySelectorAll("[role=option]"))row.setAttribute("aria-selected",String(+row.dataset.item===cursor));
    const selected=$("jump-"+cursor);
    input.setAttribute("aria-activedescendant",selected.id);
    selected.scrollIntoView({block:"nearest"});
  }
  function renderQuick(){
    const query=input.value.trim().toLocaleLowerCase(pcatLang);
    const scenes=Library.artwork();
    const candidates=state.instances.map(pack=>({
      name:pack.name,
      note:pack.mc_version+" · "+Library.loader(pack),
      icon:Library.icon(pack,scenes.get(pack.id)),
      group:"stat_instances",open:()=>openInstanceDetail(pack.id)
    }));
    for(const button of document.querySelectorAll(".nav-item")){
      const label=button.querySelector("span:nth-child(2)");
      candidates.push({name:label.textContent.trim(),note:"",group:"quick_pages",
        icon:button.querySelector(".nav-icon").innerHTML,open:()=>button.click()});
    }
    for(const [id,key,icon] of [["btnOpenCreateModal","btn_create_pack","plus"],["btnImportMrpack","btn_import_mrpack","import"],["btnImportFolder","btn_import_folder","folder"]]){
      candidates.push({name:t(key),note:"",group:"quick_actions",icon:glyph(icon),open:()=>$(id).click()});
    }
    let last="",seen=0;
    choices=candidates.filter(c=>{
      if(!query && c.group==="stat_instances" && ++seen>4)return false;
      return (c.name+" "+c.note).toLocaleLowerCase(pcatLang).includes(query);
    });
    results.innerHTML=choices.map((c,i)=>{
      const label=last===c.group?"":`<div class="popup-caption" role="presentation">${esc(t(c.group))}</div>`;
      last=c.group;
      return `${label}<div role="option" data-item="${i}" id="jump-${i}"><span class="jump-icon">${c.icon}</span>
        <span class="jump-label">${esc(c.name)}</span><small>${esc(c.note)}</small>${glyph("returnKey",16)}</div>`;
    }).join("") || `<div class="blank-activity">${glyph("search",27)}${esc(t("quick_empty"))}</div>`;
    results.scrollTop=0;
    highlight(0);
  }
  function showQuick(){
    if(quick.open){input.select();return;}
    if(document.querySelector("dialog[open],.modal-backdrop:not(.hidden)"))return;
    closePopup();
    input.value="";
    quick.showModal();
    renderQuick();
    input.focus();
  }
  $("btnQuick").onclick=showQuick;
  input.oninput=renderQuick;
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==="ArrowDown" || e.key==="ArrowUp"){e.preventDefault();highlight(cursor+(e.key==="ArrowDown"?1:-1));}
    if(e.key==="Enter"){e.preventDefault();choose(cursor);}
  };
  results.onclick=e=>{const option=e.target.closest("[data-item]");if(option)choose(+option.dataset.item)};
  quick.addEventListener("click",e=>{
    if(e.target!==quick)return;
    const b=quick.getBoundingClientRect();
    if(e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom)quick.close();
  });
  quick.onclose=()=>{choices=[];results.replaceChildren()};
  document.addEventListener("keydown",e=>{
    if(e.ctrlKey && (e.code==="KeyK" || e.key.toLowerCase()==="k")){e.preventDefault();showQuick();}
  });
  function meter(slider) {
    const value=(slider.valueAsNumber-Number(slider.min))/(Number(slider.max)-Number(slider.min));
    slider.style.setProperty("--level",Math.min(1,Math.max(0,value))*100+"%");
    slider.setAttribute("aria-valuetext",`${slider.value} ${t("unit_mb")}`);
  }
  for(const slider of document.querySelectorAll('input[type="range"]')) {
    slider.addEventListener("input",()=>meter(slider));
    meter(slider);
  }
  return {meter,notify,progress,popup,closePopup};
})();
