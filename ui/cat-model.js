// Original PCat character. Right-handed, Y up, muzzle toward +Z.
// Build one indexed mesh on demand. The vertex shader poses the rigid and soft parts.
const PCatModel = (() => {
  const material = {
    FUR:0, COAT:1, VELVET:2, IRIS:3, METAL:4, CRYSTAL:5, SILK:6, LIGHT:7,
    PLUME:8, CHEST:9, CUFF:10, RIBBON:11, EAR:12, PAW:13, INK:14, VOXEL:15
  };
  const bone = {
    TORSO:0, HEAD:1, EAR_L:2, EAR_R:3, EYES:4, TAIL:5, STREAMER:6, TAG:7, FORELOCK:8
  };
  const {FUR, COAT, VELVET, IRIS, METAL, CRYSTAL, SILK, LIGHT, PLUME,
         CHEST, CUFF, RIBBON, EAR, PAW, INK, VOXEL} = material;
  const {TORSO, HEAD, EAR_L, EAR_R, EYES, TAIL, STREAMER, TAG, FORELOCK} = bone;
  const {sin,cos,PI,abs,pow,sign} = Math;
  const tau=PI*2;
  const add=(a,b)=>[a[0]+b[0], a[1]+b[1], a[2]+b[2]];
  const sub=(a,b)=>[a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const mul=(a,t)=>[a[0]*t, a[1]*t, a[2]*t];
  const unit=a=>mul(a,1/(Math.hypot(...a)||1));
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const sp=(x,e)=>sign(x)*pow(abs(x),e);
  function bezier([a,b,c,d],t) {
    const s=1-t;
    return a.map((v,k)=>v*s*s*s+3*b[k]*t*s*s+3*c[k]*t*t*s+d[k]*t*t*t);
  }

  function build(cubic=false) {
    const vertices=[], indices=[];
    let joint=TORSO;
    function vertex(p,n,color,mat,u=0,v=0) {
      vertices.push(...p,...n,(color>>16)/255,((color>>8)&255)/255,(color&255)/255,u,v,mat,joint);
    }
    // The winding of individual patches is immaterial. Normals point outward.
    function grid(cols,rows,emit) {
      const start=vertices.length/13;
      for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
        emit(i/cols,j/rows,i,j);
        if(i && j) {
          const a=start+(j-1)*(cols+1)+i-1, b=a+cols+1;
          indices.push(a,b,a+1,b,b+1,a+1);
        }
      }
    }
    function triangle(a,b,c,color,mat) {
      const n=unit(cross(sub(b,a),sub(c,a)));
      const start=vertices.length/13;
      for(const p of [a,b,c]) vertex(p,n,color,mat);
      indices.push(start,start+1,start+2);
    }
    if (cubic) {
      const fur=0xd0afff, light=0xf8e6ff, lilac=0xb78af7, stripe=0x9766df;
      const eye=0x30194f, pink=0xff94cc, scarf=0xef4eaa, plum=0xa72684;
      let boxLayer=0;
      function box(x,y,z,w,h,d,color) {
        const surfaceBias=++boxLayer*.00003;
        const lo=[x,13.5-y-h,z], hi=[x+w,13.5-y,z+d];
        for(let axis=0;axis<3;axis++) for(const sign of [-1,1]) {
          // Box Y coordinates are inverted when mapped into the model's Y-up space.
          const n=[0,0,0]; n[axis]=axis===1?-sign:sign;
          grid(1,1,(u,v)=>{
            const p=lo.slice();
            if(sign>0) p[axis]=hi[axis];
            if(u) p[(axis+1)%3]=hi[(axis+1)%3];
            if(v) p[(axis+2)%3]=hi[(axis+2)%3];
            vertex(p.map((a,i)=>a*.125+n[i]*surfaceBias),n,color,VOXEL,joint===EYES?p[0]/8:-1);
          });
        }
      }
      function pair(x,y,z,w,h,d,color) {
        box(x,y,z,w,h,d,color);
        box(-x-w,y,z,w,h,d,color);
      }
    
      // Seated body, paws and striped tail curling up behind the scarf.
      box(-5,17,-5,10,9,9,lilac);
      box(-3,19,4,6,6,0.3,light);
      pair(4,21,-4,2,5,6,fur);
      pair(1,20,3,3,6,2,fur);
      pair(1,24,3,3,3,3,light);
      pair(4,24,0,2,3,3,light);
      joint=TAIL;
      box(2,23,-7,8,3,3,lilac);
      box(8,22,-7,3,3,3,stripe);
      box(10,20,-7,3,4,3,fur);
      box(11,18,-7,3,3,3,stripe);
      box(11,16,-7,3,2,3,fur);
      box(10,14,-7,3,3,3,light);
      box(10.5,14.15,-4,.8,1.8,.05,0xffffff);
      box(11,17,-4,1,.75,.07,light);
      box(12,21,-4,1,2,.06,lilac);
      joint=TORSO;
      // Scarf, two loose ends and a gold star clasp.
      box(-6,17,-6,12,3,11,scarf);
      box(-6,19,-6,12,1,11,plum);
      box(-6,17,-6,12,1,11,0xff86c5);
      box(-5,18,-7,4,3,2,0xff79c4);
      box(-9,19,-7,5,2,1,scarf);
      box(-12,18,-7,3,2,1,pink);
      box(-5,20,-7,2,4,1,scarf);
      box(-5,23,-7,2,1,1,pink);
      box(-1.5,18,5,3,3,0.6,0xffae53);
      box(-0.5,17.5,5.6,1,4,0.2,0xffed99);
      box(-1.5,18.5,5.6,3,1,0.2,0xfff2be);
    
      // Socks, paw divisions and the embroidered scarf border.
      for(const i of [1.82,2.89]) pair(i,25.65,6,.34,1.35,.06,0xd8bbfa);
      pair(1,23,5,3,.5,.06,lilac);
      pair(1,22.1,5,1.6,.47,.06,lilac);
      pair(5.99,22,-4,.08,.65,3,stripe);
      pair(5.99,23.2,-4,.08,.5,2,stripe);
      for(const i of [2.25,3.62,5]) pair(i,18.33,5,.53,.48,.08,0xffcaac);
      box(-1,19.4,5.61,2,.63,.05,0xffc554);
      box(-.45,18.56,5.8,.86,.86,.09,0xffffff);
      box(-4.6,18.44,-7.15,2.7,1.8,.17,plum);
      box(-4.18,18.64,-7.22,1.86,1.06,.15,0xff99c9);
      box(-11.15,18,-7.1,.47,2,.18,0xffdfa4);
      joint=HEAD;
      // Rounded block silhouette, ear tufts and side markings.
      box(-8,5,-6,16,12,13,fur);
      box(-7,4,-5,14,1,11,fur);
      box(-7,17,-5,14,1,11,light);
      pair(8,6,-5,1,10,11,lilac);
      pair(9,11,-3,1,3,8,fur);
      pair(7,15,-4,1,2,9,lilac);
      pair(7,0,0,2,7,4,light);
      pair(6,1,-1,2,6,5,fur);
      pair(5,2,-1,2,5,5,fur);
      pair(4,3,-1,2,3,5,fur);
      pair(7,1,4,1,4,0.4,pink);
      pair(6,2,4,1,3,0.4,pink);
      pair(5,3,4,1,2,0.4,0xffb3db);
      pair(8,7,-5,1.1,2,5,stripe);
      pair(8,10,-5,1.1,2,3,stripe);
      pair(3,4,-5,2,1.1,5,lilac);
      box(-1,4,-5,2,1.1,7,lilac);
      pair(3,5,-6.1,2,3,0.2,lilac);
      box(-1,5,-6.1,2,5,0.2,lilac);
      pair(6,12,-6.1,2,2,0.2,lilac);
      // Face and forehead jewel echo the launcher icon.
      box(-5,14,7,10,3,0.25,light);
      box(-3,13,7,6,2,0.25,light);
      pair(4.2,7.23,7,1.61,.41,.09,light);
      pair(6.48,1.95,4.4,.52,2.83,.07,0xf46daf);
      pair(7.04,1.08,4.4,.9,.66,.06,0xffc2dd);
      pair(5.08,4.33,4.4,1.34,.64,.09,light);
      pair(8.98,9.05,-5,.1,.57,3.65,0xab7beb);
      pair(9.99,11.14,-3,.08,.6,4.45,0xc19af5);
      pair(8.97,6,-4,.06,.53,9,0xe3caff);
      pair(2.8,8,-6.14,1.68,.62,.15,lilac);
      box(-.28,11,-6.12,.56,2,.14,light);
      box(-1,11.72,-6.12,2,.56,.15,light);
      pair(1.8,11.2,-6.12,.43,.43,.14,light);
      joint=EYES;
      pair(3,9,7,4,4,0.4,eye);
      pair(4,8,7,2,1,0.4,eye);
      pair(4,12,7.4,2,1,0.12,0x8f5dfb);
      pair(4.4,9,7.4,1.6,1.6,0.12,0xffffff);
      pair(3.4,11,7.4,0.7,0.7,0.12,0xfcefff);
      pair(3.46,11.89,7.41,.54,.73,.14,0x6040af);
      pair(6,11.89,7.41,.54,.73,.14,0x6040af);
      pair(4.5,12.5,7.53,1,.45,.06,0xffadf7);
      pair(4.3,8.49,7.44,1.38,.25,.08,0x6f4a91);
      joint=HEAD;
      pair(5,13,7,3,1.5,0.3,pink);
      pair(8,12,5,3,0.55,0.8,light);
      pair(8,14,5,2.4,0.55,0.8,light);
      pair(5.58,13.37,7.3,.54,.54,.06,0xffe3f2);
      pair(6.68,13.69,7.3,.39,.39,.06,0xffe3f2);
      box(-0.65,12.5,7.3,1.3,1.5,0.4,eye);
      pair(0.5,14,7.3,1.5,0.75,0.4,eye);
      pair(2,13.4,7.3,0.7,0.75,0.4,eye);
      box(-.4,12.54,7.7,.58,.32,.06,0xab6e9e);
      box(-0.9,5,7,1.8,4,0.3,0x8b4bd7);
      box(-2,6,7,4,1.5,0.3,0xab6aec);
      box(-0.5,5.6,7.3,1,2,0.2,light);
    
      pair(.51,6.02,7.31,.95,.83,.06,0xe5a8ff);
      box(-.43,7.47,7.51,.9,.65,.08,0xffa4ea);
      box(-.44,5.62,7.51,.53,.63,.08,0xffffff);
      return {vertices:new Float32Array(vertices), indices:new Uint32Array(indices)};
    }
    // Superellipsoids keep a hint of the block silhouette without sharp toy-like seams.
    function oval(center,radii,color,mat=FUR,e=1,yaw=0,roll=0,cols=20,rows=14) {
      const [rx,ry,rz]=radii, cy=cos(yaw), sy=sin(yaw), cr=cos(roll), sr=sin(roll);
      function rotate(x,y,z) {
        const a=cr*x-sr*y;
        return [cy*a+sy*z,sr*x+cr*y,cy*z-sy*a];
      }
      grid(cols,rows,(u,v)=>{
        const a=(u-.5)*tau, b=(v-.5)*PI;
        const x=sin(a)*cos(b), y=sin(b), z=cos(a)*cos(b);
        const p=rotate(rx*sp(x,e),ry*sp(y,e),rz*sp(z,e));
        const n=rotate(sp(x,2-e)/rx,sp(y,2-e)/ry,sp(z,2-e)/rz);
        vertex(add(center,p),unit(n),color,mat,sp(x,e),sp(y,e));
      });
    }
    // Sweep an elliptical section along a curve, using its tangent as the local axis.
    function sweep(path,radius,color,mat=FUR,steps=14,sides=8,axis=[0,0,1],squash=1) {
      const sections=[];
      for(let i=0;i<=steps;i++){
        const t=i/steps, l=Math.max(0,t-.001), h=Math.min(1,t+.001);
        const dir=sub(path(h),path(l)), tangent=unit(dir);
        const width=unit(cross(tangent,axis)), height=cross(width,tangent);
        const r=radius(t), slope=(radius(h)-radius(l))/(Math.hypot(...dir)||1);
        sections.push({p:path(t),tangent,width,height,r,slope});
      }
      grid(sides,steps,(u,t,_,i)=>{
        const {p,tangent,width,height,r,slope}=sections[i];
        const a=cos(u*tau), b=sin(u*tau);
        const offset=add(mul(width,a*r),mul(height,b*r*squash));
        const n=sub(add(mul(width,a),mul(height,b/squash)),mul(tangent,slope));
        vertex(add(p,offset),unit(n),color,mat,t,u);
      });
    }
    function lock(points,r,color,mat=FUR,squash=.74,steps=12) {
      sweep(t=>bezier(points,t), t=>r*Math.sin(PI*pow(t,.7))**.72,color,mat,steps,10,[0,0,1],squash);
    }
    function stroke(points,r,color,mat=INK,steps=10) {
      sweep(t=>bezier(points,t),t=>r*(.25+.75*sin(PI*t)**.35),color,mat,steps,7);
    }
    function hoop([x,y,z],rx,ry,r,color,yaw=0) {
      sweep(t=>[x+rx*cos(t*tau)*cos(yaw), y+ry*sin(t*tau),z-rx*cos(t*tau)*sin(yaw)],
            ()=>r,color,METAL,28,8);
    }
    function star([x,y,z],rx,ry,color,mat=METAL,arms=4,inner=.44,turn=0) {
      const peak=[x,y,z+rx*.44], back=[x,y,z-rx*.31];
      const ring=Array.from({length:2*arms},(_,i)=>{
        const angle=PI/2+turn+PI*i/arms, r=i%2?inner:1;
        return [x+rx*r*cos(angle),y+ry*r*sin(angle),z];
      });
      ring.forEach((a,i)=>{
        const b=ring[(i+1)%ring.length];
        triangle(peak,a,b,color,mat);
        triangle(back,b,a,color,mat);
      });
    }

    const gold=0xffc05c, honey=0xffdd89, snow=0xfff2ff, lilac=0xc8a0ff;
    const grape=0x9c70de, rose=0xff5aa1, berry=0xc22779, plum=0x361443;
    // Seated proportions. The front paws have separate, softly overlapping toes.
    oval([0,-.99,-.06],[.71,.745,.566],lilac,CHEST,.86,0,0,32,20);
    for(const s of [-1,1]){
      oval([s*.54,-1.243,-.115],[.329,.406,.415],0xb087ef,PAW,.88,0,s*.15);
      oval([s*.636,-1.544,.10],[.234,.162,.313],0xe1cbff,FUR,.8,s*.28);
      oval([s*.315,-1.133,.374],[.201,.467,.222],0xccabff,PAW,.78,0,s*.065);
      oval([s*.30,-1.513,.482],[.245,.198,.30],snow,FUR,.83,0,0,24,14);
      for(let i=-1;i<=1;i++){
        oval([s*.30+i*.122,-1.572,.685-.029*abs(i)],[.098,.123,.109],snow,FUR,.9,0,0,12,8);
      }
    }

    // A continuous bushy tail with a curled tip. Its UV runs from base to tip.
    joint=TAIL;
    const tail=[
      [[.28,-1.36,-.45],[.75,-1.65,-.92],[1.53,-1.49,-.50],[1.55,-.825,-.36]],
      [[1.55,-.825,-.36],[1.568,-.24,-.24],[1.234,-.34,-.21],[1.50,.155,-.186]]
    ];
    sweep(t=>t<.53?bezier(tail[0],t/.53):bezier(tail[1],(t-.53)/.47),
          t=>(.185+.071*sin(t*PI*.92))*Math.min(1,Math.sqrt(Math.max(0,(1-t)*5.2))),
          0xb088f5,PLUME,44,16);

    // Three folded bands and two gold-edged silk ends, driven independently in the wind.
    joint=TORSO;
    function collar(y,rx,rz,r,color,mat,skew=0) {
      grid(56,12,(u,v)=>{
        const a=u*tau, b=v*tau, ca=cos(a), sa=sin(a), cb=cos(b), sb=sin(b);
        const h=y-.07*ca+.033*sin(2*a)+skew*sa;
        vertex([(rx+r*cb)*sa,h+r*sb,(rz+r*cb)*ca-.04],
               unit([sa*cb,sb,ca*cb]),color,mat,u,v);
      });
    }
    collar(-.552,.693,.572,.132,berry,SILK,.036);
    collar(-.59,.78,.657,.029,gold,METAL,.036);
    collar(-.455,.718,.619,.144,rose,CUFF,-.033);
    collar(-.365,.77,.645,.062,0xff8bbc,SILK,.015);
    oval([-.417,-.503,-.656],[.226,.177,.144],rose,SILK,.87,0,.17);
    joint=STREAMER;
    function streamer(points,r) {
      const p=(t,v)=>{
        const center=bezier(points,t);
        const width=r*(.76+.24*sin(PI*.7*t));
        return [center[0]+.088*(1-abs(v))*t**8,center[1]+width*v,center[2]+width*v*(.32+.7*sin(PI*2*t))];
      };
      for(const side of [-1,1]) grid(32,8,(t,v)=>{
        const b=v*2-1;
        const n=unit(cross(sub(p(t,b+.001),p(t,b-.001)),sub(p(t+.001,b),p(t-.001,b))));
        vertex(add(p(t,b),mul(n,side*.014)),mul(n,side),rose,RIBBON,t,v);
      });
      for(const v of [-1,1]) sweep(t=>p(t,v),()=>.018,honey,METAL,26,6);
    }
    streamer([[-.38,-.478,-.691],[-.873,-.815,-.978],[-1.209,-.34,-.737],[-1.735,-.614,-.575]],.148);
    streamer([[-.434,-.522,-.682],[-.92,-.52,-.94],[-.987,-1.14,-.655],[-1.421,-1.013,-.483]],.118);

    // Star brooch, polished rim and dangling amethyst.
    joint=TAG;
    hoop([0,-.642,.746],.104,.114,.026,gold);
    star([0,-.772,.762],.239,.248,gold,METAL,5,.595);
    star([0,-.772,.815],.171,.181,honey,METAL,5,.575);
    star([0,-.772,.883],.107,.126,0xdc65fe,CRYSTAL,4,.629);
    oval([0,-.984,.765],[.033,.049,.034],gold,METAL,1,0,0,12,8);
    star([0,-1.084,.766],.065,.112,0x84e4ff,CRYSTAL,4,.65);

    // Outer ear, rolled lavender rim and a recessed pink ear cup.
    function ear(s) {
      joint=s>0?EAR_R:EAR_L;
      const points=[[.32,1.153],[.525,1.479],[.985,1.968],[1.108,1.929],
                    [1.153,1.46],[1.124,.911],[.673,.967]];
      // Repeated corner cutting rounds the ear tips and the base.
      let outline=points;
      for(let n=0;n<3;n++) outline=outline.flatMap(([x,y],i)=>{
        const [X,Y]=outline[(i+1)%outline.length];
        return [[.76*x+.24*X,.76*y+.24*Y],[.24*x+.76*X,.24*y+.76*Y]];
      });
      const rings=[
        [.001,-.278,grape],[.57,-.208,grape],[.9,-.065,0xb78cf9],
        [1,.123,lilac],[.99,.223,0xd7bbff],[.91,.298,0xf2daff],
        [.83,.322,0xffefff],[.744,.302,snow],[.69,.266,0xff8fc8],
        [.60,.197,0xde589d],[.47,.157,0xff88b5],[.002,.14,0xffc3d7]
      ];
      function point(i,j){
        const [x,y]=outline[(i+outline.length)%outline.length], [k,z]=rings[j];
        return [s*(.851+(x-.851)*k),1.389+(y-1.389)*k,z-.218*(y-1.389)*k];
      }
      grid(outline.length,rings.length-1,(u,v,i,j)=>{
        const tangent=sub(point(i+1,j),point(i-1,j));
        const step=sub(point(i,Math.min(rings.length-1,j+1)),point(i,Math.max(0,j-1)));
        const normal=mul(unit(cross(step,tangent)),s);
        vertex(point(i,j),normal,rings[j][2],EAR,u,v);
      });
      for(let i=0;i<3;i++){
        const x=s*(.728+i*.119), y=1.109-.02*i;
        lock([[x,y,.28],[x,y+.139,.417],[x+s*.08,y+.194,.366],[x+s*(.013+i*.046),1.38+(i===1?.098:0),.289]],
             .097,snow);
      }
      if(s===1){
        hoop([1.104,1.251,.195],.115,.144,.032,gold,.49);
        oval([1.17,1.126,.19],[.045,.045,.043],honey,METAL,1,0,0,12,8);
        star([1.176,.983,.208],.089,.126,gold);
      }
    }
    ear(1); ear(-1);
    joint=HEAD;
    oval([0,.473,0],[1.175,.91,.886],0xcba6ff,COAT,.691,0,0,60,38);

    for(const s of [-1,1]) {
      // Fan-shaped side tufts and short, tapered whiskers.
      for(let i=0;i<3;i++){
        const y=.383-i*.179;
        lock([[s*.788,y,.131],[s*1.03,y-.024,.24],[s*1.141,y-.105,.29],
              [s*(1.306-i*.045),y+.127-i*.081,.215]],.165,i===2?0xf7e9ff:0xd6b6ff);
      }
      for(let i=0;i<3;i++){
        const y=.205-.098*i;
        stroke([[s*.794,y,.688],[s*1.06,y+.079,.722],[s*1.256,y+.157-i*.137,.68],
                [s*(1.45-.046*i),y+.207-i*.181,.599]],.014,snow,LIGHT);
      }
      stroke([[s*.374,.865,.798],[s*.464,.933,.763],[s*.587,.943,.73],[s*.674,.884,.704]],.029,0x784099);
    }
    // Face-forming features are real surfaces, so the profile has depth at every angle.
    joint=EYES;
    for (const s of [-1,1]) {
      oval([s*.544,.448,.864],[.246,.291,.102],plum,IRIS,.894,.187*s,-s*.044,32,24);
    }
    joint=HEAD;
    for(const s of [-1,1]){
      oval([s*.118,.143,.866],[.179,.132,.069],snow,VELVET,.93,0,s*.08);
      stroke([[0,.199,.947],[s*.012,.092,.963],[s*.108,.082,.961],[s*.174,.168,.936]],.023,plum);
    }
    oval([0,.229,.943],[.087,.055,.048],0x7d3566,INK,.83,0,0,18,12);
    oval([-.019,.249,.987],[.031,.012,.007],0xffb6e2,LIGHT,1,0,0,10,6);
    oval([0,.085,.899],[.074,.08,.035],0xfe78a1,VELVET,1,0,0,16,12);

    // Forehead setting and a soft, swept fringe.
    star([0,1.009,.837],.199,.238,gold);
    star([0,1.009,.868],.14,.183,0xab50ff,CRYSTAL,4,.529);
    for(const s of [-1,1]){
      star([s*.238,1.009,.811],.045,.063,honey);
    }
    joint=FORELOCK;
    lock([[-.33,1.194,.19],[-.271,1.43,.302],[.008,1.53,.39],[.23,1.506,.373]],.131,0xe6cbff);
    lock([[-.125,1.199,.17],[.053,1.361,.322],[.179,1.428,.451],[.356,1.39,.43]],.104,0xdabaff);
    lock([[-.465,1.135,.175],[-.422,1.301,.29],[-.404,1.401,.363],[-.314,1.474,.375]],.085,0xe9cbff);

    return {vertices:new Float32Array(vertices), indices:new Uint32Array(indices)};
  }
  return {build,material,bone};
})();
