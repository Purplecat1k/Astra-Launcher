// Small, original voxel diorama. All measurements are in blocks.
// A single surface mesh is built on demand, with internal faces omitted.
export function world(season) {
  const winter = season === 1;
  const autumn = season === 2;
  let seed = 741 + season;
  const random = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = a => a[Math.floor(random()*a.length)];
  const key = (x,y,z) => x + 128*y + 16384*z;
  const blocks = new Map(), lights = [];
  const put = (x,y,z,color,kind=0) => blocks.set(key(x,y,z), {x,y,z,color,kind});
  function box(x,y,z,w,h,d,c,kind=0) {
    for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)for(let k=z;k<z+d;k++)
      put(i,j,k,Array.isArray(c)?pick(c):c,kind);
  }
  function lamp(x,y,z) {
    box(x-1,y,z-1,2,2,2,0xffb238,1);
    box(x-1,y+2,z-1,2,1,2,0x43315a);
    lights.push(x,y+1,z,5);
  }

  const grass = winter ? [0xe5faff,0xcbdeff,0xb6dfff,0xf1faff] :
    autumn ? [0xe6a346,0xffc052,0xffd667,0xd48038] : [0xaadc56,0x88cf58,0x8ed764,0xb0e566,0x81be50];
  const edge = winter ? [0x82aedc,0xa9b1ee] : autumn ? [0xb05839,0xa54228] : [0x4b9b55,0x4d9458,0x65ae44];
  const stone = [0x48416b,0x4c4269,0x332e53,0x4e406d,0x544777,0x3a365c];
  const earth = [0x865065,0x784364,0x965a63,0x754761,0x764664];
  const water = [0x33c8ff,0x71ecff,0x4fbcff,0x329bfa,0x52dbff];
  const beam = [0x67404c,0x5b3344,0x804852];
  // Tapered terraces with vertical rock pillars and veins of amethyst.
  const terrain = [];
  for(let x=-26;x<=26;x++)for(let z=-22;z<=22;z++){
    const r=Math.hypot(x/25,z/20);
    if(r > .99+.035*Math.sin(x*.5)+.041*Math.cos(z*.6)+random()*.043)continue;
    const terrace = (z<-8 && Math.abs(x)>4 || Math.abs(x)>17) ? 1 : 0;
    const y = terrace + (z<-12?1:0);
    const cliff = Math.floor(5 + (1-r)*14 + Math.sin(Math.floor(x/3)*21+Math.floor(z/3)*5)*2+random()*1.8);
    const vein = random()<.04;
    for(let j=-cliff;j<=y;j++){
      let c = j===y ? pick(grass) : j>y-2-random()*1.8?pick(edge) : j>-6+random()*2?pick(earth):pick(stone);
      if (j < -6 && vein && random()<.58) c=pick([0x9262c3,0xa64ed7,0xbd8bfc]);
      put(x,j,z,c);
    }
    terrain.push([x,y,z,r]);
  }
  for(const [x,y,z,r] of terrain) {
    if(Math.abs(x-7-Math.sin(z/4)*2)<=3 && z>=-3) {
      put(x,y,z,pick(water),2);
      if (!blocks.has(key(x,0,z+1))) {
        const depth=Math.floor(12+random()*6);
        for(let i=1;i<=depth;i++)put(x,-i,z,pick(water),2);
        put(x,-depth-2,z,0x98edff,2);
        if(random()<.6)put(x,-depth-5,z,0xb6f7ff,2);
      }
      continue;
    }
    if(z>4 && Math.abs(x+7-Math.sin((z-5)*.24)*4)<=2.2+random()){
      put(x,y,z,pick([0xe4ab73,0xd79a63,0xffcf87,0xffc983]));continue;
    }
    if (x>=-17&&x<=3&&z<7)continue;
    if(r>.955 && random()<.18) {
      const n=2+Math.floor(random()*7);
      for(let i=0;i<n;i++)put(x+Math.sign(x),y-i,z+Math.sign(z),pick(edge));
    }
    if(random()<.16) {
      put(x,y+1,z,pick(edge));
      if(random()<.34) put(x,y+2,z,pick([0xf9549b,0xffffa2,0xfb9afd,0xcb80ff,0xfff1dc]),1);
    }
  }
  // Stone foundations, timber frame, lit windows on every side and a pitched roof.
  const boards=[0xbd7250,0xbf7350,0xbd724c,0xc97d52,0x995146];
  const roof=winter?[0xe2f4ff,0xafd7ff,0xd4ebff]:autumn?[0x913c36,0xb34931,0xa13a34]:[0x57378f,0x493482,0x694397,0x5e3896];
  box(-17,1,-11,20,2,17,stone);
  box(-16,3,-10,18,10,15,boards);
  for(const x of [-16,-8,1])for(const z of [-10,4])box(x,2,z,2,12,2,beam);
  for(const x of [-17,1])for(const z of [-10,3])box(x,2,z,2,12,2,beam);
  for(const y of [3,11])box(-17,y,-11,20,1,17,beam);
  for(let y=0;y<10;y++)box(-16+y,12+y,-10,18-2*y,1,15,boards);
  function windowAt(x,y,z,acrossX) {
    for(let u=-2;u<3;u++)for(let v=0;v<6;v++) {
      const glass = Math.abs(u)===1 && v>0 && v<5 && v!==3;
      put(x+(acrossX?u:0),y+v,z+(acrossX?0:u),glass?(v===1?0xffac3c:0xffdf81):0x673544,glass?1:0);
    }
    lights.push(x+.5,y+3,z+.5,6);
  }
  for(const x of [-13,-1])windowAt(x,5,5,true);
  for(const x of [-12,-3])windowAt(x,5,-11,true);
  for(const x of [-17,2])for(const z of [-6,0])windowAt(x,5,z,false);
  for(const z of [-11,5])windowAt(-7,13,z,true);
  box(-9,3,5,5,8,1,beam);
  box(-8,3,6,3,7,1,0x9e4e34);
  box(-8,7,6,3,2,1,0xffce61,1);
  put(-6,5,7,0xffcd58,1);
  for(let k=0;k<3;k++)box(-10,3-k,6+k,7,1,1,boards);
  for(let i=0;i<=11;i++)for(const x of [-19+i,4-i]) {
    box(x,11+i,-13,1,2,21,roof);
    for (const z of [-13,7])box(x,11+i,z,1,2,1,0xa57251);
    box(x,12+i,-13,1,1,21,winter?0xffffff:autumn?0xe57044:0x9564cc);
  }
  box(-8,23,-13,2,1,21,winter?0xffffff:0xb58adc);
  box(-2,16,-9,4,7,4,stone);
  box(-3,23,-10,6,1,6,0x726487);
  box(-1,24,-8,2,1,2,0x3f2e53);
  for(let i=0;i<4;i++)box(i-1,26+i*2,-8,2,1,2,0xb7a5db,3);
  for(const [x,z] of [[-12,11],[1,12],[-5,-15],[16,6],[-21,-2]]) {
    box(x,1,z,1,3,1,beam);lamp(x,4,z);
  }
  function pine(x,z,h) {
    box(x-1,1,z-1,2,h,2,beam);
    for(let j=4;j<=h+3;j++) {
      const size=Math.max(0,Math.floor((h+4-j)*.29+(j%4)*.47-.6));
      for(let i=-size;i<=size;i++)for(let k=-size;k<=size;k++){
        if(Math.abs(i)+Math.abs(k)>size*1.55)continue;
        let c=pick([0x275364,0x236065,0x33847d,0x317475]);
        if(winter && (j%4===3||random()<.25))c=pick(grass);
        put(x+i,j,z+k,c);
      }
    }
  }
  pine(-19,-6,14);pine(-13,-13,18);pine(2,-15,13);pine(19,-4,11);
  pine(-19,7,9);
  if(winter) {pine(12,-4,24);pine(14,4,13);pine(9,-11,18)}
  else {
    const petals = autumn ? [0xe44816,0xff8318,0xffab25,0xf45c15,0xe86810]
                          : [0xf677bf,0xff84c9,0xff97d2,0xea61ad,0xff94ca];
    box(11,1,-5,4,13,4,beam);
    for(let i=0;i<7;i++) {
      box(10-i,8+i,-5,3,3,3,beam);
      box(13+i,9+i,-4,2,2,3,beam);
      box(12,9+i,-4+i,2,2,3,beam);
    }
    for(const [cx,cy,cz,r] of [[12,21,-4,8],[7,17,-6,6],[15,16,1,6],[18,18,-5,6],[10,18,3,5],[12,18,-11,6],[11,24,-5,5]]){
      for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++)for(let k=-r;k<=r;k++){
        if(Math.hypot(i,j*1.8,k)>r+random()*1.5) continue;
        if(random()<.042)continue;
        const c=pick(petals);
        put(cx+i,cy+j,cz+k,c);
        if(j<0&&random()<.042)box(cx+i,cy+j-3,cz+k,1,3,1,c);
      }
    }
    for(let i=0;i<55;i++)put(pick([6,9,15,19])+Math.round(random()*5),Math.round(3+random()*15),Math.round(random()*15-3),pick(petals));
  }

  for (const [x,y,z,r] of [[-29,-7,4,2],[28,1,-6,3],[-20,-13,9,1],[16,-11,17,1],[23,-10,10,2],[-8,-19,3,1],[-21,3,20,2],[0,-12,-23,2]]){
    box(x-r,y-r,z-r,r*2,r*2,r*2,stone);
    if(r>1) {
      box(x-r,y+r,z-r,r*2,1,r*2,grass);
      box(x-1,y-r-2,z-1,2,2,2,stone);
    }
  }
  return { blocks, lights, key };
}

// Opaque faces share one draw call. Bake corner occlusion and sun shadows once.
export function surface({blocks,key,lights}) {
  const vertices=[], indices=[];
  const axes=[[1,0,0],[0,1,0],[0,0,1]];
  const steps=axes.map(a=>key(...a));
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
  for(const [id,{x,y,z,color,kind}] of blocks){
    const co=[x,y,z];
    let shade=1, checked=false;
    for(let axis=0;axis<3;axis++) for(const sign of [-1,1]){
      const face=id+sign*steps[axis];
      if(blocks.has(face))continue;
      if(!checked) {
        checked=true;
        if(!kind)for(let t=2;t<=24;t+=2){
          if(blocks.has(id+key(-Math.round(t*.57),t,Math.round(t*.44)))){shade=.73;break}
        }
      }
      const a=(axis+1)%3, b=(axis+2)%3;
      const direction = axis===1 ? (sign>0?1.12:.56) : axis===2 ? (sign>0?.94:.74) : (sign>0?.75:.96);
      const start=vertices.length/7;
      for(const [i,j] of corners) {
        const v=co.slice();v[axis]+=sign*.5;v[a]+=i*.5;v[b]+=j*.5;
        const edge1=Number(blocks.has(face+i*steps[a]));
        const edge2=Number(blocks.has(face+j*steps[b]));
        const ao=edge1+edge2+Number(blocks.has(face+i*steps[a]+j*steps[b]));
        const f=kind ? 1 : shade*direction*(1-.12*ao);
        vertices.push(...v,(color>>16)*f/255,((color>>8)&255)*f/255,(color&255)*f/255,kind);
      }
      indices.push(start,start+1,start+2,start,start+2,start+3);
    }
  }
  return {vertices:new Float32Array(vertices),indices:new Uint32Array(indices),lights:new Float32Array(lights)};
}
