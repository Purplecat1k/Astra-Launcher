// Small WebGL 2 renderer for Library only. One draw for the indexed model,
// then one for contact shadows, the pool of light and the drifting stars.
const PCatRenderer = (() => {
  function definitions(values) {
    return Object.entries(values).map(([key,value])=>"#define "+key+" "+value).join("\n");
  }
  const vertex = `#version 300 es
  precision highp float;
  ${definitions(PCatModel.bone)}
  layout(location=0) in vec3 position;
  layout(location=1) in vec3 normal;
  layout(location=2) in vec3 color;
  layout(location=3) in vec2 coords;
  layout(location=4) in vec2 attributes;

  uniform float time, yaw, pitch, zoom;
  uniform bool cubic;
  out vec3 vNormal, vLocal, vColor;
  out vec2 vUV;
  out float vBlink;
  flat out int vMaterial;

  mat2 rotate(float a) {
    float c=cos(a),s=sin(a);
    return mat2(c,s,-s,c);
  }
  float beat(float t,float width) {
    return 1.0-smoothstep(0.0,width,abs(t));
  }
  void main() {
    int joint=int(attributes.y);
    vec3 p=position, n=normal;
    vMaterial=int(attributes.x);
    vColor=color;
    vUV=coords;
    vLocal=position;
    float cycle=mod(time,9.7);
    vBlink=max(beat(cycle-2.4,.145),max(beat(cycle-7.93,.135),beat(cycle-8.26,.12)));
    float breath=cubic?0.:sin(time*2.03);
    float nod=.044*sin(time*1.61+.13);
    if (cubic && joint==EYES) {
      // Close pixel eyes by scaling the intact voxel layers toward their centre.
      p.y=.375+(p.y-.375)*mix(1.,.07,vBlink);
      p.z-=.012*vBlink;
    }
    // Keep voxel blocks rigid. Per-vertex breathing, blinking, and tail motion
    // pulled their flat color faces apart and made details crawl while rotating.
    if (!cubic) {
      if (joint==HEAD || joint==EAR_L || joint==EAR_R || joint==EYES || joint==FORELOCK) {
        if (joint==EYES) {
          // Lids close into an arc, leaving a smiling lash line.
          p.y=mix(p.y,.46-.085*coords.x*coords.x,vBlink*.98);
          p.z-=.044*vBlink;
        }
        if (joint==EAR_L || joint==EAR_R) {
          float side=joint==EAR_L?-1.:1.;
          float flick=mod(time+side*2.77+6.,6.)-.46;
          float twitch=beat(flick,.37)*sin(flick*18.)*.16;
          mat2 bend=rotate(side*(.026*sin(time*2.+side)+twitch));
          vec2 pivot=vec2(side*.79,1.11);
          p.xy=pivot+bend*(p.xy-pivot);
          n.xy=bend*n.xy;
        }
        if (joint==FORELOCK) p.x+=.034*sin(time*2.5)*smoothstep(1.2,1.5,p.y);
        mat2 tip=rotate(nod+.037),turn=rotate(.058*sin(time*1.37));
        p.xy=vec2(0,.013)+tip*(p.xy-vec2(0,.013));
        p.xz=turn*p.xz;
        n.xy=tip*n.xy;
        n.xz=turn*n.xz;
        p.y+=.019*breath;
      } else if (joint==TAIL) {
        if(coords.x<0.) {
          mat2 sway=rotate(.06*sin(time*2.0));
          vec2 base=vec2(1.35,-1.27);
          p.xy=base+sway*(p.xy-base);
          n.xy=sway*n.xy;
        } else {
          float t=coords.x, wave=sin(time*2.16-3.94*t);
          p.x+=.107*t*t*wave;
          p.y+=.137*t*t*cos(time*2.16-3.94*t);
          p.z+=.287*t*sin(time*1.76-3.54*t);
          n.xz=rotate(.16*t*wave)*n.xz;
        }
      } else if(joint==STREAMER) {
        float t=clamp((-p.x-.4)*.76,0.,1.);
        p.y+=t*.143*sin(time*2.9-t*5.1+position.y*2.);
        p.z+=t*.16*cos(time*2.28-t*4.4);
        n.xy=rotate(.174*t*cos(time*2.9-t*5.1))*n.xy;
      } else if(joint==TAG) {
        mat2 swing=rotate(.069*sin(time*2.03-.68));
        p.xy=swing*(p.xy+vec2(0,.587))-vec2(0,.587);
        n.xy=swing*n.xy;
        p.y+=.009*breath;
      } else {
        p.y+=.012*breath*smoothstep(-1.6,-.35,p.y);
      }
    }
    mat2 spin=rotate(-yaw), tilt=rotate(pitch+.014*breath);
    p.xz=spin*p.xz; n.xz=spin*n.xz;
    p.yz=tilt*p.yz; n.yz=tilt*n.yz;
    p.y+=.033+(cubic?0.:.046*sin(time*1.97));
    vNormal=n;
    // Weak perspective preserves proportions while keeping the tail behind the paws.
    float w=1.-.035*p.z;
    gl_Position=vec4(p.xy*zoom/2.25,-p.z*.25,w);
  }`;

  const fragment = `#version 300 es
  precision highp float;
  ${definitions(PCatModel.material)}
  uniform float time;
  in vec3 vNormal, vLocal, vColor;
  in vec2 vUV;
  in float vBlink;
  flat in int vMaterial;
  out vec4 surface;
  const float PI=3.14159265;
  const vec3 cream=vec3(1.,.939,.995);

  float spot(vec2 p,float r,float soft) {
    return 1.-smoothstep(r-soft,r+soft,length(p));
  }
  float stripe(float x,float w) {
    return 1.-smoothstep(w-.009,w+.009,abs(x));
  }
  float sparkle(vec2 p,float r) {
    vec2 q=abs(p)/r;
    return 1.-smoothstep(.85,1.08,q.x+q.y+4.5*q.x*q.y);
  }

  // The iris, pupil, two softbox reflections and a small star share the eye surface.
  vec3 iris(vec2 uv) {
    vec2 q=uv+vec2(.015,.06);
    float radius=length(q);
    vec3 ink=vec3(.112,.035,.205);
    vec3 c=mix(vec3(.249,.075,.522),vec3(.641,.312,1.),smoothstep(-.13,.66,-q.y));
    c=mix(c,vec3(.469,.88,1.),smoothstep(.47,.83,-q.y)*.87);
    float ray=sin(29.*atan(q.y,q.x)+radius*6.);
    c+=.048*ray*vec3(.65,.7,1.)*smoothstep(.53,.8,radius);
    c=mix(c,ink,1.-smoothstep(.534,.626,length((q-vec2(.016,.159))*vec2(1.,.86))));
    c=mix(c,ink,smoothstep(.797,.895,radius));
    c+=vec3(.22,.125,.34)*spot((q-vec2(.02,.55))*vec2(.82,1.4),.53,.172);
    c+=vec3(.29,.18,.34)*spot(q-vec2(-.295,.37),.33,.183);
    c+=vec3(.45,.20,.27)*spot((q-vec2(.17,-.57))*vec2(.63,1.7),.222,.121);
    c=mix(c,vec3(1.),spot(q-vec2(-.29,.373),.211,.021));
    c=mix(c,vec3(1.,.95,1.),spot(q-vec2(.372,.136),.095,.018));
    c=mix(c,vec3(1.),sparkle(q-vec2(-.245,-.42),.121+.033*sin(3.7*time)));
    return mix(c,ink,smoothstep(.49,.91,vBlink));
  }

  vec3 furPattern(vec3 color,vec3 p) {
    float x=abs(p.x), y=p.y, z=p.z;
    // Soft bib with a raised centre, cheek blush and tiny glints.
    float front=smoothstep(.21,.66,z);
    float lip=.006+.396*exp(-x*x*3.83)+.128*exp(-pow(abs(x-.84)*4.,2.));
    float white=1.-smoothstep(lip-.065,lip+.058,y);
    color=mix(color,cream,white*front);
    vec2 cheek=vec2(x-.82,y-.187);
    float blush=spot(cheek*vec2(.67,1.24),.126,.119)*front;
    color=mix(color,vec3(1.,.464,.716),blush*.95);
    float freckles=spot(cheek+vec2(.062,.011),.023,.009)+spot(cheek-vec2(.027,.008),.017,.009);
    color=mix(color,cream,freckles*front);
    vec2 brow=vec2(x-.51,y-.83);
    brow.y+=.21*brow.x+1.15*brow.x*brow.x;
    color=mix(color,cream,.86*front*spot(brow*vec2(.39,1.),.033,.012));
    // Tapered stripes follow the crown, temples and the rear of the skull.
    float crown=(1.-smoothstep(.29,.742,z))*smoothstep(.36,.73,y);
    float t=y-.884;
    float bands=stripe(x,.092+.096*t)*smoothstep(.565,.885,y);
    bands+=stripe(x-.411-.16*t,.093+.073*t)*smoothstep(.802,1.06,y);
    bands+=stripe(x-.787-.057*t,.067+.081*t)*smoothstep(.962,1.133,y);
    vec3 dark=vec3(.563,.315,.853);
    color=mix(color,dark,.70*crown*clamp(bands,0.,1.));
    float side=smoothstep(.874,1.092,x);
    float lines=stripe(y-.784+.132*z,.067-.04*z)* (1.-smoothstep(.06,.398,z))
               +stripe(y-.54+.147*z,.073-.043*z)*(1.-smoothstep(.243,.51,z));
    color=mix(color,dark,side*lines*.76);
    // Constellation above the scarf on the back.
    float back=1.-smoothstep(-.68,-.22,z);
    vec2 mark=vec2(x,y);
    float glint=sparkle(mark-vec2(.0,.331),.102)+sparkle(mark-vec2(.254,.396),.044)
              +spot(mark-vec2(.418,.517),.022,.009);
    return mix(color,cream,glint*back*.93);
  }
  void main(){
    vec3 n=normalize(vNormal), base=vColor;
    vec3 p=vLocal;
    float x=abs(p.x);
    int m=vMaterial;
    if(m==VOXEL) {
      float brightness=.724+.306*max(0.,dot(n,vec3(-.4,1.29,.92)));
      surface=vec4(base*vec3(brightness,brightness,.34+.66*brightness),1.);
      return;
    }
    if(m==IRIS) {surface=vec4(iris(vUV),1.);return;}
    if(m==LIGHT) {surface=vec4(base,1.);return;}
    if(m==COAT) {
      base=furPattern(base,p);
    } else if(m==CHEST) {
      base=mix(base,cream,(1.-smoothstep(.275,.376,x)) * smoothstep(.16,.43,p.z));
    } else if(m==PAW) {
      float bands=stripe(p.y+1.104-.15*p.z,.052)+stripe(p.y+1.271-.15*p.z,.045);
      base=mix(base,vec3(.554,.288,.849),bands*.62*smoothstep(.639,.765,x));
    } else if(m==PLUME) {
      float t=vUV.x+.009*sin(vUV.y*25.+vUV.x*13.);
      float rings=smoothstep(-.148,.12,cos(t*31.4-.41));
      base=mix(vec3(.586,.313,.842),vec3(.842,.703,1.),rings*.88);
      base=mix(base,cream,smoothstep(.794,.83,t));
    } else if(m==CUFF || m==RIBBON) {
      float along=vUV.x,across=m==CUFF?min(vUV.y,1.-vUV.y)*4.:vUV.y;
      float thread=sin(795.*along+3.*sin(across*9.));
      base*=1.+.019*thread;
      if(m==RIBBON) {
        float stitch=abs(fract(along*9.)-.5);
        float trim=stripe(abs(across-.5)-.374,.03)*step(stitch,.31);
        float motif=sparkle(vec2(along-.837,(across-.50)*.21),.069);
        base=mix(base,vec3(1.,.86,.483),max(trim,motif));
        base=mix(base,vec3(.66,.108,.422),.41*smoothstep(.35,.48,abs(across-.5)));
      } else {
        // Continuous embroidery across the seam of the knitted collar.
        float loop=fract(along*16.);
        float star=sparkle(vec2((loop-.5)*1.47,across),.303);
        float dot=spot(vec2(min(loop,1.-loop)*1.47,across),.071,.026);
        float hem=stripe(across-.445,.029)*.84;
        base=mix(base,vec3(1.,.824,.559),max(hem,max(star,dot)));
      }
    }

    // Lavender bounce from below, a warm upper key and a pink-blue edge light.
    vec3 view=vec3(0,0,1), light=normalize(vec3(-.535,.833,.606));
    float facing=max(.0,n.z), rim=pow(1.-facing,2.46);
    float diffuse=smoothstep(-.52,.96,dot(light,n));
    float sky=.5+.5*n.y;
    vec3 shade=mix(vec3(.524,.380,.716),vec3(.861,.782,1.),sky);
    shade+=vec3(.348,.317,.216)*diffuse;
    vec3 c=base*shade;
    float bounce=max(0.,dot(n,normalize(vec3(.68,-.53,.22))));
    c+=vec3(.135,.059,.135)*bounce*bounce;
    float highlight=max(0.,dot(n,normalize(view+light)));
    if (m==METAL || m==CRYSTAL) {
      vec3 r=reflect(-view,n);
      float env=clamp(.50+.46*r.y-.28*r.x,.0,1.);
      float reflection=smoothstep(.16,.25,r.y-.33*r.x)-smoothstep(.35,.53,r.y-.33*r.x);
      float line=exp(-27.*abs(r.y+.617-.175*r.x));
      if(m==METAL) {
        c=mix(vec3(.671,.251,.118),base*1.186,env);
        c+=reflection*vec3(.339,.352,.453)+line*vec3(.46,.382,.272);
        c+=vec3(.65,.63,.60)*pow(highlight,28.);
        c+=rim*vec3(.58,.354,.373);
      } else {
        c=mix(base*vec3(.59,.397,.846),base*1.384,env);
        c+=vec3(.455,.323,.624)*pow(max(0.,r.x*.49-r.y*.84),3.);
        c+=vec3(.301,.395,.428)*reflection+vec3(.532,.494,.716)*pow(highlight,13.);
      }
    } else if(m==INK) {
      c=base*(.82+.26*diffuse);
    } else {
      float satin=(m==SILK || m==CUFF || m==RIBBON)?1.:0.;
      c+=mix(vec3(.087,.056,.115),vec3(.329,.115,.21),satin)*
         pow(highlight,mix(12.,27.,satin));
      c+=mix(vec3(.184,.321,.55),vec3(.603,.339,.433),smoothstep(-.4,.7,n.x))*
         rim*(.58+.42*sky);
      c+=vec3(.29,.114,.136)*pow(max(0.,dot(n,normalize(vec3(.84,.51,.14)))),5.);
      // Soft shadow cast by the head over the collar and torso.
      if (m==CHEST || m==PAW || m==SILK || m==CUFF) {
        float shadow=smoothstep(-1.397,-.332,p.y)*(1.-smoothstep(.51,.99,x));
        c*=1.-vec3(.193,.251,.121)*shadow;
      }
    }
    surface=vec4(c,1.);
  }`;

  const quad=`#version 300 es
  out vec2 uv;
  void main(){
    uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(2.*uv-1.,0,1);
  }`;
  const finish=`#version 300 es
  precision highp float;
  in vec2 uv;
  uniform highp sampler2D model, zmap;
  uniform bool pixelArt;
  uniform float time;
  out vec4 result;

  // Premultiplied colours are composited directly over the launcher landscape.
  vec4 pool(vec2 p) {
    vec2 q=vec2(p.x,(p.y+1.923)*6.55);
    float r=length(q);
    float a=atan(q.y,q.x);
    float wave=.996+.032*sin(1.97*time);
    float ripple=(.52+.32*cos(a*4.+time*1.8))*exp(-98.*abs(r-1.12*wave));
    ripple+=.77*exp(-118.*abs(r-.886*wave));
    ripple+=.57*smoothstep(.61,.88,sin(5.*a-time*2.1))*exp(-82.*abs(r-1.231*wave));
    float halo=exp(-6.*abs(r-1.038*wave));
    vec4 color=vec4(.278,.052,.562,.377)*halo+vec4(.9,.629,1.,.898)*ripple;
    color+=vec4(.051,.012,.141,.627)*exp(-1.24*r*r);
    return min(color,1.);
  }
  float star(vec2 p,float r) {
    vec2 q=abs(p)/r;
    float d=q.x*1.29+q.y+6.*q.x*q.y;
    return 1.-smoothstep(.66,1.15,d);
  }
  vec4 fireflies(vec2 p) {
    vec4 col=vec4(0.);
    for (int i=0;i<11;i++){
      float k=float(i);
      float t=.46*time+k*2.4;
      vec2 center=vec2((1.53+.32*sin(k*1.8+.65))*(i%2==0?-1.:1.),1.52-3.22*fract(k*.375+.1));
      vec2 v=p-center-vec2(.13*sin(t),.129*cos(t+k));
      float d=dot(v,v);
      if (d>.058) continue;
      float pulse=.63+.37*sin(2.67*time+k*3.2);
      float radius=(i%3==0?.166:.086)*pulse;
      vec3 tint=mix(vec3(1.,.674,.955),vec3(1.,.863,.484),step(.5,sin(k)));
      float alpha=pulse*(star(v,radius)+.39*exp(-d*132.));
      col+=vec4(tint*1.25,1.)*alpha;
    }
    return min(col,1.);
  }
  float contact(vec2 uv,float z) {
    // Sample the neighbourhood in opposing pairs to keep curved cheeks smooth.
    float occlusion=0.;
    float phase=3.14159*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
    vec2 tap=vec2(cos(phase),sin(phase))*.0046;
    for (int i=0;i<8;i++) {
      vec2 d=(z-vec2(texture(zmap,uv+tap).r,texture(zmap,uv-tap).r))*8.;
      float horizon=clamp(min(d.x,d.y),-.061,.0);
      vec2 shadow=smoothstep(vec2(.011),vec2(.076),d+horizon)*(1.-smoothstep(vec2(.19),vec2(.583),d));
      occlusion+=shadow.x+shadow.y;
      tap=mat2(.406,.914,-.914,.406)*tap*1.263;
    }
    return occlusion/16.;
  }
  void main(){
    vec4 pixel=texture(model,uv);
    vec2 p=(uv-.5)*4.5;
    if(pixel.a>.0) {
      float z=texture(zmap,uv).r;
      // The screen-space stochastic AO pattern crawls across voxel faces while they rotate.
      // Keep it on the smooth mascot and use stable face shading for the pixel cat.
      float ao=pixelArt?0.:contact(uv,z);
      pixel.rgb*=max(vec3(.49),1.-vec3(.565,.702,.454)*ao);
      pixel.rgb=clamp((pixel.rgb-.45)*1.065+.45,0.,1.);
    } else {
      vec4 bg=fireflies(p);
      if(p.y< -1.57) bg+=pool(p);
      pixel=min(bg,1.);
    }
    result=pixel;
  }`;

  function compile(gl,type,source){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
      const info=gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw Error("PCat shader: "+info);
    }
    return shader;
  }
  function program(gl,vs,fs,names) {
    const id=gl.createProgram();
    for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
      const shader=compile(gl,type,source);
      gl.attachShader(id,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(id);
    if(!gl.getProgramParameter(id,gl.LINK_STATUS)) throw Error("PCat program: "+gl.getProgramInfoLog(id));
    const uniforms={};
    for(const name of names) uniforms[name]=gl.getUniformLocation(id,name);
    return {id,uniforms};
  }

  function create(canvas, cubic=false) {
    const gl=canvas.getContext("webgl2",{
      alpha:true, premultipliedAlpha:true, antialias:false,
      powerPreference:"low-power", depth:false, stencil:false
    });
    if(!gl) return null;
    const cat=program(gl,vertex,fragment,["yaw","time","pitch","zoom","cubic"]);
    const final=program(gl,quad,finish,["model","zmap","time","pixelArt"]);
    let count;
    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    const positions=gl.createBuffer(), elements=gl.createBuffer();
    function setModel(isCube) {
      const {vertices,indices}=PCatModel.build(isCube);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,positions);
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elements);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
      cubic=isCube;
      count=indices.length;
    }
    setModel(cubic);
    let offset=0;
    [3,3,3,2,2].forEach((count,i)=>{
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,count,gl.FLOAT,false,13*4,offset);
      offset+=count*4;
    });
    gl.bindVertexArray(null);
    const target=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,target);
    function attach(unit,format,attachment) {
      gl.activeTexture(gl.TEXTURE0+unit);
      const tex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texStorage2D(gl.TEXTURE_2D,1,format,canvas.width,canvas.height);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,attachment,gl.TEXTURE_2D,tex,0);
    }
    attach(0,gl.RGBA8,gl.COLOR_ATTACHMENT0);
    attach(1,gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error("PCat frame buffer unavailable");
    gl.useProgram(final.id);
    gl.uniform1i(final.uniforms.model,0);
    gl.uniform1i(final.uniforms.zmap,1);
    const render=(yaw,time,pitch=.126,zoom=1)=>{
      gl.bindFramebuffer(gl.FRAMEBUFFER,target);
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(cat.id);
      gl.bindVertexArray(vao);
      gl.uniform1f(cat.uniforms.yaw,yaw);
      gl.uniform1f(cat.uniforms.time,time);
      gl.uniform1f(cat.uniforms.pitch,pitch+(cubic?.058:0));
      gl.uniform1f(cat.uniforms.zoom,zoom);
      gl.uniform1i(cat.uniforms.cubic,cubic?1:0);
      gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(final.id);
      gl.uniform1i(final.uniforms.pixelArt,cubic?1:0);
      gl.uniform1f(final.uniforms.time,time);
      gl.drawArrays(gl.TRIANGLES,0,3);
    };
    render.setModel=setModel;
    return render;
  }
  return {create};
})();
