// The Library owns one persistent mascot. Switching instances never recreates its buffers.
(() => {
  const button=document.getElementById("libraryCat");
  const canvas=button.querySelector("canvas");
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  const tau=Math.PI*2;
  const portrait=()=>cubic?-.335:-.442;
  let cubic=true;
  let playing=!motion.matches, visible=false, drag=null;
  let yaw=portrait(), pitch=.126, time=0, last=0, animation=0;

  let draw=null, fallback=null, setupId=0;

  function paint() {
    draw?.(yaw,time,pitch);
  }
  function tick(now) {
    // Bound redraws on high refresh rate displays; don't advance during a pause.
    const dt=last?(now-last)/1000:0;
    if (!last || dt>=.031) {
      last=now;
      const elapsed=Math.min(dt,.08);
      time+=elapsed;
      yaw=(yaw+elapsed*(.728-.413*Math.cos(yaw)))%tau;
      pitch+=(.126-pitch)*(1-Math.exp(-elapsed*2.6));
      paint();
    }
    animation=requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(animation);
    last=0;
    button.setAttribute("aria-pressed",String(playing));
    if (visible && playing && draw && !drag && !document.hidden) animation=requestAnimationFrame(tick);
  }
  function ready(render) {
    draw=render;
    paint();
    button.hidden=false;
    sync();
  }

  // If WebGL is unavailable, use the same model rendered from 144 camera angles.
  // The sprite sheet is only decoded on that path.
  async function useTurntable() {
    const id=++setupId;
    draw=null;
    sync();
    const sheet=new Image();
    sheet.src=cubic?"cat-cube.webp":"cat-turntable.webp";
    try { await sheet.decode(); }
    catch { if (id===setupId) button.hidden=true; return; }
    if (id!==setupId) return;
    fallback?.remove();
    fallback=canvas.cloneNode(false);
    fallback.hidden=false;
    const ctx=fallback.getContext("2d");
    if (!ctx) { button.hidden=true; return; }
    const side=sheet.width/12;
    fallback.width=fallback.height=side;
    canvas.hidden=true;
    button.append(fallback);
    let prior=-1;
    ready(angle=>{
      const frame=Math.round(((angle/tau)%1+1)*144)%144;
      if(frame===prior) return;
      prior=frame;
      ctx.clearRect(0,0,side,side);
      ctx.drawImage(sheet,(frame%12)*side,Math.floor(frame/12)*side,side,side,0,0,side,side);
    });
  }
  function initialize() {
    ++setupId;
    let renderer;
    try { renderer=PCatRenderer.create(canvas,cubic); }
    catch(error) { console.warn("PCat model rendering unavailable",error.message); }
    if(!renderer) { useTurntable(); return; }
    fallback?.remove();
    fallback=null;
    canvas.hidden=false;
    ready(renderer);
  }
  canvas.addEventListener("webglcontextlost",event=>{
    event.preventDefault();
    if(!fallback) useTurntable();
  });
  canvas.addEventListener("webglcontextrestored",initialize);

  button.addEventListener("pointerdown",event=>{
    if (!event.isPrimary || event.button!==0) return;
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,yaw,pitch,moved:false};
    button.setPointerCapture(drag.id);
    sync();
  });
  button.addEventListener("pointermove",event=>{
    if (!drag || event.pointerId!==drag.id) return;
    const x=event.clientX-drag.x, y=event.clientY-drag.y;
    if (!drag.moved && Math.hypot(x,y)<4) return;
    drag.moved=true;
    yaw=drag.yaw+x*tau/Math.max(1,button.clientWidth);
    pitch=Math.min(.36,Math.max(-.105,drag.pitch+y*.0035));
    paint();
  });
  button.addEventListener("pointerup",event=>{
    if (event.pointerId===drag?.id && !drag.moved) playing=!playing;
  });
  button.addEventListener("lostpointercapture",()=>{drag=null;sync();});
  button.addEventListener("click",event=>{
    if (event.detail===0) {playing=!playing;sync();}
  });
  button.addEventListener("keydown",event=>{
    if (!["ArrowLeft","ArrowRight","Home"].includes(event.key)) return;
    event.preventDefault();
    if (event.key==="Home") {yaw=portrait();pitch=.126;}
    else yaw+=event.key==="ArrowLeft"?-tau/24:tau/24;
    paint();
  });
  motion.addEventListener("change",()=>{
    playing=!motion.matches;
    if (!playing) {yaw=portrait();time=0;pitch=.126;paint();}
    sync();
  });
  document.addEventListener("visibilitychange",sync);
  const observer=new IntersectionObserver(entries=>{
    visible=entries.at(-1).isIntersecting;
    sync();
  });
  observer.observe(button);
  const options=document.querySelectorAll("[data-cat-model]");
  window.restoreCatModel=value=>{
    const selected=["round","cube","none"].includes(value)?value:"cube";
    const next=selected==="cube";
    const noCat=selected==="none";
    for(const option of options) {
      option.setAttribute("aria-pressed",String(option.dataset.catModel===selected));
    }
    button.classList.toggle("pixel-cat",next);
    button.classList.toggle("cat-hidden",noCat);
    button.hidden=noCat;
    if(next===cubic) return;
    cubic=next;
    yaw=portrait();
    pitch=.126;
    time=0;
    if(draw?.setModel) {
      draw.setModel(cubic);
      paint();
    } else useTurntable();
  };
  for(const option of options) option.onclick=async()=>{
    const value=option.dataset.catModel;
    if(option.getAttribute("aria-pressed")==="true") return;
    const previous=document.querySelector("[data-cat-model][aria-pressed=true]")?.dataset.catModel||"cube";
    options.forEach(o=>o.disabled=true);
    window.restoreCatModel(value);
    try {
      const saved=await api().save_settings({cat_model:value});
      if(saved?.cat_model!==value) throw Error("Save failed");
      state.settings.cat_model=value;
    } catch {
      window.restoreCatModel(previous);
      showToast(window.t("cat_error"),"error");
    } finally {
      options.forEach(o=>o.disabled=false);
    }
  };
  document.getElementById("showCatLibrary").onclick=()=>switchPage("library");
  window.restoreCatModel("cube");
  initialize();
})();
