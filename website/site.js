// Keep the menus usable with a keyboard and native <details> even without JS.
const menus = document.querySelectorAll('.tools details');
document.addEventListener('click', event => {
  for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  for (const menu of menus) if (menu.open) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
document.addEventListener('focusin', event => {
  for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
});

// Draw the star field only when the layout changes.
const sky = document.querySelector('#stars');
const pen = sky.getContext('2d');
function paintSky() {
  const w = sky.clientWidth, h = sky.clientHeight;
  const ratio = Math.min(2, window.devicePixelRatio, 2800 / Math.max(w,h));
  sky.width = w * ratio;
  sky.height = h * ratio;
  pen.scale(ratio,ratio);
  let seed = 372;
  function rand() {
    seed = Math.imul(48271,seed) >>> 0;
    return seed / 4294967296;
  }
  const star = (x,y,r) => {
    const halo = pen.createRadialGradient(x,y,0,x,y,r*3.4);
    halo.addColorStop(0,'#f5dcffbc');
    halo.addColorStop(.32,'#bb76ff52');
    halo.addColorStop(1,'#9b57ff00');
    pen.fillStyle=halo;
    pen.fillRect(x-r*4,y-r*4,r*8,r*8);
    pen.fillStyle='#fff3ff';
    pen.beginPath();
    for(let i=0;i<8;i++) {
      const a = i*Math.PI/4, l = i%2 ? r*.23 : r;
      pen.lineTo(x+Math.cos(a)*l,y+Math.sin(a)*l*1.32);
    }
    pen.fill();
  };
  for (let i = 0; i < Math.min(2600,w*h/1150); i++) {
    const x=rand()*w, y=rand()*h*.88;
    const size=rand()**5*1.65+.55;
    pen.fillStyle='rgba(236,218,255,'+(.25+rand()*.65)+')';
    pen.fillRect(x,y,size,size);
  }
  for (let i=0;i<w/44;i++) star(rand()*w,rand()*h*.79+70,rand()*4+1);
  for (const [tx,ty,len] of [[.46,.32,130],[.89,.24,175],[.573,.16,75],[.955,.52,90],[.071,.685,85]]) {
    const x=tx*w,y=ty*h,l=Math.min(len,w*.16);
    const beam=pen.createLinearGradient(x,y,x+l,y-l*.42);
    beam.addColorStop(0,'#ecdfff');
    beam.addColorStop(.22,'#ba8aff87');
    beam.addColorStop(1,'#cb9aff00');
    pen.fillStyle=beam;
    pen.beginPath();pen.moveTo(x,y-1);pen.lineTo(x+l,y-l*.42);pen.lineTo(x,y+1);pen.fill();
    star(x,y,l*.025);
  }
}
if(pen) {
  paintSky();
  new ResizeObserver(paintSky).observe(sky);
}
