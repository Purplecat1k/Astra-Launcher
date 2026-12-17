// Orthographic textured boxes render official Minecraft profile skins and capes.
// in the right order even when WebView2 runs without hardware acceleration.
window.PCatPreview = (() => {
  const cache = new Map();
  function texture(url) {
    if (!url) return Promise.resolve(null);
    if (!cache.has(url)) {
      if (cache.size > 64) cache.delete(cache.keys().next().value);
      const img = new Image();
      if (url.startsWith("https:")) img.crossOrigin = "anonymous";
      img.src = url;
      cache.set(url, img.decode().then(() => {
        const source = document.createElement("canvas");
        source.width = 64;
        source.height = img.height === img.width ? 64 : 32;
        const ctx = source.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, 64, source.height);
        const { data } = ctx.getImageData(0, 0, 64, source.height);
        const legacy = source.height === 32;
        // Old skins often have a fully opaque, unused hat area.
        if (legacy && !data.some((n,i) => i%4===3 && (i>>2)%64 >= 32 && i<4096 && n<128)) {
          for (let y=0; y<16; y++) for (let x=32; x<64; x++) data[(64*y+x)*4+3]=0;
        }
        return { data, legacy, source };
      }).catch(() => { cache.delete(url); return null; }));
    }
    return cache.get(url);
  }

  async function portrait(url) {
    const skin = await texture(url);
    if (!skin) return "";
    const c = document.createElement("canvas");
    c.width = c.height = 40;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(skin.source,8,8,8,8,0,0,40,40);
    if (!skin.legacy || skin.data[40*4+3]) ctx.drawImage(skin.source,40,8,8,8,0,0,40,40);
    return c.toDataURL();
  }

  function render(canvas, skin, cape, options = {}) {
    const { angle = 0.42, tilt = 0.12, slim = false, mini = false, capeOnly = false } = options;
    const w = canvas.width, h = canvas.height;
    if (!w || !h) return;
    const ctx = canvas.getContext("2d");
    const frame = ctx.createImageData(w, h);
    const rgba = frame.data;
    const depth = new Float32Array(w*h).fill(-Infinity);
    const scale = capeOnly ? Math.min(w/15, h/19) : Math.min(w/21, h/(mini ? 35 : 37));
    const ox = w/2, oy = h/2 + scale*-16;
    const sn = Math.sin(angle), cs = Math.cos(angle), st = Math.sin(tilt), ct = Math.cos(tilt);
    function project(x,y,z) {
      const z1 = z*cs-x*sn;
      return [ox+(cs*x+sn*z)*scale, oy+(y*ct+z1*st)*scale, z1*ct-y*st];
    }

    // Affine UV mapping and nearest-neighbour sampling keep the pixel art crisp.
    function face(a,b,c, tex, u,v,tw,th, light, mirror, base) {
      const ax=b[0]-a[0], ay=b[1]-a[1], az=b[2]-a[2];
      const bx=c[0]-a[0], by=c[1]-a[1], bz=c[2]-a[2];
      const det = ax*by-ay*bx;
      if (det < 0.001) return;
      const x0=Math.max(0,Math.floor(a[0]+Math.min(0,ax)+Math.min(0,bx)));
      const x1=Math.min(w,Math.ceil(a[0]+Math.max(0,ax)+Math.max(0,bx)));
      const y0=Math.max(0,Math.floor(a[1]+Math.min(0,ay)+Math.min(0,by)));
      const y1=Math.min(h,Math.ceil(a[1]+Math.max(0,ay)+Math.max(0,by)));
      const data = tex.data || tex;
      for (let y=y0; y<y1; y++) {
        const dy=y+0.5-a[1];
        for (let x=x0; x<x1; x++) {
          const dx=x+0.5-a[0];
          const s=(dx*by-dy*bx)/det, t=(ax*dy-ay*dx)/det;
          if (s<0 || t<0 || s>=1 || t>=1) continue;
          const z=a[2]+az*s+bz*t, idx=x+y*w;
          if (z<depth[idx]) continue;
          const tx=mirror ? tw-1-Math.floor(s*tw) : Math.floor(s*tw);
          const src=tex.data ? 4*(u+tx+(v+Math.floor(t*th))*64) : 0;
          const alpha=base ? 1 : data[src+3]/255;
          if (!alpha) continue;
          const pos=idx*4;
          const blend=rgba[pos+3] ? alpha : 1;
          for (let k=0;k<3;k++) rgba[pos+k]=data[src+k]*light*blend+rgba[pos+k]*(1-blend);
          rgba[pos+3]=255;
          depth[idx]=z;
        }
      }
    }

    function box(x,y,z,width,height,deep,tex,u=0,v=0,pad=0,mirror=false,rot=0,flip=false) {
      const left=x-width/2-pad, right=x+width/2+pad;
      const top=y-pad, bottom=y+height+pad, near=z+deep/2+pad, far=z-deep/2-pad;
      const sr=Math.sin(rot), cr=Math.cos(rot);
      function p(xx,yy,zz) {
        return project(xx, y+(yy-y)*cr-(zz-z)*sr, z+(yy-y)*sr+(zz-z)*cr);
      }
      const A=p(left,top,near), B=p(right,top,near), C=p(left,bottom,near), D=p(right,bottom,near);
      const E=p(left,top,far), F=p(right,top,far), G=p(left,bottom,far), H=p(right,bottom,far);
      const front=u+deep, back=u+2*deep+width, vy=v+deep;
      const wall = pad===0 && !flip;
      face(A,B,C,tex,flip?back:front,vy,width,height,1,mirror,wall);
      face(F,E,H,tex,flip?front:back,vy,width,height,0.96,mirror,wall);
      face(E,A,G,tex,mirror?front+width:u,vy,deep,height,0.80,mirror,wall);
      face(B,F,D,tex,mirror?u:front+width,vy,deep,height,0.72,mirror,wall);
      face(E,F,A,tex,front,v,width,deep,1.1,mirror,wall);
      face(C,D,G,tex,front+width,v,width,deep,0.63,mirror,wall);
    }

    const ink = (hex,light=1) => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)*light).concat(255);
    if (cape) box(0,8,capeOnly ? 0 : -3,10,16,1,cape,0,0,0,false,capeOnly ? 0 : -0.19,true);
    if (capeOnly) { ctx.putImageData(frame,0,0); return; }
    function part(x,y,width,height,deep,uv,layer,tint,rot=0,mirror=false) {
      box(x,y,0,width,height,deep,skin || ink(tint),...uv,0,mirror,rot);
      if (skin && (!skin.legacy || y===0))
        box(x,y,0,width,height,deep,skin,...layer,y===0?0.5:0.23,false,rot);
    }
    const thin = slim && !skin?.legacy;
    const arm=thin ? 3 : 4;
    const gray="#73648d", dark="#4b4266";
    part(-2,20,4,12,4,[0,16],[0,32],dark,0.08);
    part(2,20,4,12,4,skin?.legacy?[0,16]:[16,48],[0,48],dark,-0.08,skin?.legacy);
    part(0,8,8,12,4,[16,16],[16,32],gray);
    part(-4-arm/2,8,arm,12,4,[40,16],[40,32],gray,-0.13);
    part(4+arm/2,8,arm,12,4,skin?.legacy?[40,16]:[32,48],[48,48],gray,0.13,skin?.legacy);
    part(0,0,8,8,8,[0,0],[32,0],"#9787b2");
    if (!skin) for (const dir of [-1,1]) box(dir*2,3,4,1,1,0.2,ink("#332447"));

    ctx.putImageData(frame,0,0);
  }
  return { texture, portrait, render };
})();
