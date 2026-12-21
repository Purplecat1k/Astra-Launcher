import { world, surface } from './world.js';

const canvas = document.querySelector('#island');
const model = canvas.parentElement;
const controls = document.querySelector('.controls');
const still = model.querySelector('img');
const motion = controls.querySelector('[data-action=motion]');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function renderer(gl) {
  const program=gl.createProgram();
  function attach(type,source) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    in vec3 point;
    in vec3 tint;
    in float material;
    uniform float yaw, time, width;
    uniform bool glow;
    out vec4 color;
    void main() {
      float c=cos(yaw), s=sin(yaw);
      float x=point.x*c-point.z*s;
      float z=point.x*s+point.z*c;
      float y=point.y-4.;
      gl_Position=vec4(x/37.,(y*.9359-z*.3523)/32.89,-(z*.9359+y*.3523)/64.,1.);
      gl_PointSize=1.;
      color=vec4(tint,1.);
      if(glow) {
        gl_Position.z-=.029;
        gl_PointSize=material*width*.035;
        color=vec4(1.,.46,.08,.44+sin(time*2.+point.x)*.03);
      } else if(material==2.) {
        color.rgb*=1.+.14*sin(point.y*1.25+time*6.+point.x);
        color.a=smoothstep(-24.,-8.,point.y)*.96;
      } else if(material==3.) {
        gl_Position.y+=sin(time*1.4+point.y*.2)*.012;
        gl_Position.x+=sin(time*1.6+point.y*.4)*.018;
        color.a=.46;
      } else if(material==0.) {
        color.rgb=mix(color.rgb,vec3(.22,.10,.45),.27*(1.-smoothstep(-19.,3.,point.y)));
      }
    }`);
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision mediump float;
    in vec4 color;
    uniform bool glow;
    out vec4 pixel;
    void main() {
      pixel=color;
      if(glow) pixel.a*=pow(max(0.,1.-length(gl_PointCoord-.5)*2.),2.4);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const uniforms=Object.fromEntries(['glow','yaw','time','width'].map(n=>[n,gl.getUniformLocation(program,n)]));
  const triangles=gl.createBuffer(), points=gl.createBuffer(), index=gl.createBuffer();
  const attrib=(name,n,stride,offset)=>{
    const id=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(id);
    gl.vertexAttribPointer(id,n,gl.FLOAT,false,stride*4,offset*4);
  };
  const mesh=gl.createVertexArray();
  gl.bindVertexArray(mesh);
  gl.bindBuffer(gl.ARRAY_BUFFER,triangles);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);
  attrib('point',3,7,0);attrib('tint',3,7,3);attrib('material',1,7,6);
  const flares=gl.createVertexArray();
  gl.bindVertexArray(flares);
  gl.bindBuffer(gl.ARRAY_BUFFER,points);
  attrib('point',3,4,0);attrib('material',1,4,3);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  let count=0,lightCount=0;
  return {
    load(season) {
      const {vertices,indices,lights}=surface(world(season));
      gl.bindVertexArray(mesh);
      gl.bindBuffer(gl.ARRAY_BUFFER,triangles);
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER,points);
      gl.bufferData(gl.ARRAY_BUFFER,lights,gl.STATIC_DRAW);
      count=indices.length;
      lightCount=lights.length/4;
    },
    draw(angle,time) {
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(uniforms.yaw,angle);
      gl.uniform1f(uniforms.time,time);
      gl.uniform1f(uniforms.width,canvas.width);
      gl.uniform1i(uniforms.glow,0);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(mesh);
      gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
      gl.uniform1i(uniforms.glow,1);
      gl.bindVertexArray(flares);
      gl.depthMask(false);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.POINTS,0,lightCount);
      gl.depthMask(true);
    }
  };
}

function start(gl) {
  let scene=renderer(gl);
  const names=[...controls.querySelectorAll('.world span')];
  let season=0, angle=.48, time=0, previous=0, frame=0, drag=null;
  let visible=true, paused=reduced.matches, lost=false;
  function draw() { if(!lost) scene.draw(angle,time); }
  function resize() {
    canvas.width=Math.min(Math.round(canvas.clientWidth*Math.min(2,devicePixelRatio)),1260);
    canvas.height=Math.round(canvas.width*8/9);
    draw();
  }
  function tick(now) {
    if(now-previous>=1000/36) {
      const dt=Math.min(.075,(now-previous)/1000);
      previous=now;
      if(!drag)angle+=dt*.115;
      time+=dt;
      draw();
    }
    frame=requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    model.classList.toggle('paused',paused);
    const label=paused?motion.dataset.play:motion.dataset.pause;
    motion.setAttribute('aria-label',label);
    motion.title=label;
    if(!lost && !paused && visible && !document.hidden) {
      previous=performance.now();
      frame=requestAnimationFrame(tick);
    }
  }
  function change(delta) {
    season=(season+delta+names.length)%names.length;
    scene.load(season);
    names.forEach((el,i)=>el.hidden=i!==season);
    angle=.48;
    draw();
  }
  motion.onclick=()=>{paused=!paused;sync()};
  controls.querySelector('[data-action=prev]').onclick=()=>change(-1);
  controls.querySelector('[data-action=next]').onclick=()=>change(1);
  canvas.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,angle};
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    angle=drag.angle-(e.clientX-drag.x)*5/canvas.clientWidth;
    draw();
  };
  canvas.onlostpointercapture=()=>drag=null;
  canvas.onkeydown=e=>{
    if(e.key==='ArrowLeft' || e.key==='ArrowRight') {
      e.preventDefault();
      angle+=(e.key==='ArrowLeft'?1:-1)*Math.PI/12;
      draw();
    }
  };
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();lost=true;sync();fallback();
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    scene=renderer(gl);lost=false;show();
  });
  function show() {
    scene.load(season);
    resize();
    still.hidden=true;
    canvas.tabIndex=0;
    controls.hidden=false;
    canvas.style.visibility='visible';
    sync();
  }
  show();
  document.addEventListener('visibilitychange',sync);
  reduced.addEventListener('change',()=>{paused=reduced.matches;sync()});
  new ResizeObserver(resize).observe(model);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(canvas);
}
function fallback(){
  controls.hidden=true;
  still.hidden=false;
  model.classList.add('paused');
  canvas.style.visibility='hidden';
}
// Let the browser paint navigation and the still island before starting the GPU.
function activate() {
  try {
    const gl=canvas.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'low-power'});
    if (gl) start(gl);
    else fallback();
  } catch(error) {
    fallback();
    console.warn('3D preview:',error);
  }
}
requestAnimationFrame(()=>setTimeout(activate,0));
