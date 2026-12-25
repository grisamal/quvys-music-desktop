import {dynamics,moodHint} from './mood.js';

// Only the ribbon changes colour. Each row contains stops across its length.
const palettes=[
  ['4550ff','4622da','1455ff','00eaff','8350ff','ff30bb','ff7145','ffda58','58f5e3'], // idle
  ['3343bd','2a44c9','08c8ff','5c29ee','b745fc','5930ed','206bf3','14bceb','8641ed'], // dark
  ['2c86cd','1463c2','6477ff','44d7fa','65ffdb','0eaefa','3378ff','b996fe','5af9df'], // calm
  ['f02347','6924d3','4121f7','e629fa','fc236d','ff4815','ff8426','f81d86','6d2ae5'], // driving
  ['ffbb27','ef347e','9742ff','ff379a','ff6d44','ffdc32','ff802d','fb36b2','38ddff'], // bright
].map(row=>row.flatMap(hex=>[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255)));
const mix=(a,b,t)=>a+(b-a)*t;
const {sin,cos}=Math;
const segments=144, stride=16;

function palette(out,s) {
  const [idle,dark,calm,drive,bright]=palettes;
  for (let i=0;i<out.length;i++) {
    const quiet=mix(dark[i],calm[i],s.light);
    const loud=mix(drive[i],bright[i],s.light);
    out[i]=mix(idle[i],mix(quiet,loud,s.drive),s.active);
  }
  // Mixing warm and cool stops in RGB adds grey. Restore their chroma without
  // changing the relative order of the channels or snapping between hues.
  for(let i=0;i<out.length;i+=3) {
    const min=Math.min(out[i],out[i+1],out[i+2]);
    const max=Math.max(out[i],out[i+1],out[i+2]);
    const lift=min*.88*s.active;
    const scale=mix(max,.97,s.active)/Math.max(.22,max-lift);
    for(let j=i;j<i+3;j++)out[j]=(out[j]-lift)*scale;
  }
}
function tint(data,at,colors,u) {
  const x=Math.min(7.999,Math.max(0,u*8));
  const i=Math.floor(x)*3, f=x-i/3;
  for (let j=0;j<3;j++) data[at+j]=mix(colors[i+j],colors[i+3+j],f*f*(3-2*f));
}

// One sample per column, shared by both renderers. All oscillators use elapsed
// time. Bass opens the folds, midrange bends them and treble lights the rim.
function field(data,colors,t,s) {
  const strength=.94+.16*s.bass+.12*s.beat;
  const shift=.055*sin(t*.46)+.026*cos(t*.29);
  for(let i=0;i<=segments;i++) {
    const x=i/segments, k=x*6.2831853, o=i*stride*2;
    const flow=.55*sin(k*1.4-t*.57);
    data[o]=x;data[o+1]=0;
    data[o+2]=.512+strength*(.168*sin(2*k+.7-t*.84+flow*.4)+.07*sin(2.53*k+t*.72-1.2)+.032*cos(k*1.2+t*.54));
    data[o+3]=strength*(.134*sin(2*k-1.56+t*.47+flow)+.034*sin(k*2.8-t*.87));
    data[o+4]=.5+(.144+.034*s.body)*cos(1.58*k-1.86+t*.54)+.085*sin(2.12*k-t*.78);
    data[o+5]=.117*cos(1.85*k+.23-t*.63)+.038*sin(k+t*.75);
    data[o+6]=.52+.19*sin(1.65*k+.94-t*.57)+.08*cos(k*2.63+t*.91);
    data[o+7]=.076*sin(2.25*k+t*.72)+.022;
    tint(data,o+8,colors,x-.097+shift+.024*sin(k*1.8-t*.55));
    data[o+11]=.94+.14*sin(k*2.3-t*1.65)+.18*s.air+.24*s.beat;
    tint(data,o+12,colors,x+.028-shift+.04*cos(k*1.44+t*.41));
    data[o+15]=.35*sin(k*1.3+t*.63)+.18*cos(k*2.14-t*.61);
    for(let j=0;j<stride;j++) data[o+stride+j]=data[o+j];
    data[o+stride+1]=1;
  }
}

// A single triangle strip. No per-frame allocations, readbacks or blur passes.
const vertex=`
  attribute vec4 position,folds,front,back;
  varying vec3 v;
  varying vec4 b,c,d;
  void main(){
    gl_Position=vec4(position.x*2.-1.,1.-position.y*2.,0.,1.);
    v=position.yzw; b=folds; c=front; d=back;
  }`;
const fragment=`
  precision highp float;
  varying vec3 v;
  varying vec4 b,c,d;
  uniform float pixel;
  float cloth(vec2 sheet,float bend,float fibers){
    float y=v.x-sheet.x, w=sqrt(sheet.y*sheet.y+.000036);
    float z=y/w, dist=abs(y)-w;
    float edge=1.-smoothstep(0.,pixel*1.55+.0009,abs(dist));
    float face=1.-smoothstep(-pixel,pixel,dist);
    float side=.5+.5*clamp(z,-1.,1.)*sheet.y/w;
    float s=side+bend*side*(1.-side);
    float threads=abs(fract(s*fibers)-.5);
    float silk=(1.-smoothstep(.015,.14,threads))*smoothstep(.045,.15,w);
    float rim=exp2(-110.*abs(dist));
    float glow=exp2(-16.*abs(dist));
    return (.084+.49*s*s+.16*(1.-s)*(1.-s)+.18*silk)*face+
      (.55+.52*side)*(.78*edge+.44*rim)+.132*glow;
  }
  void main(){
    float first=cloth(v.yz,d.w,13.);
    float second=cloth(b.xy,-d.w,10.);
    float trail=cloth(b.zw,d.w,7.);
    vec3 base=vec3(.032,.028,.049);
    vec3 tint=c.rgb*(.084+.16*exp2(-14.*(v.x-v.y)*(v.x-v.y)))+
              d.rgb*(.045+.084*exp2(-11.*(v.x-b.x)*(v.x-b.x)));
    vec3 color=base+tint*(1.-.85*abs(2.*v.x-1.));
    color+=(c.rgb*first+d.rgb*.68*second+mix(c.rgb,d.rgb,.46)*.42*trail)*c.a;
    color+=.32*max(first-.78,0.)+.16*max(second-1.,0.);
    vec3 hot=max(color-.80,vec3(0.));
    color=min(color,vec3(.80))+hot/(1.+4.*hot);
    gl_FragColor=vec4(color,1.);
  }`;

function hardware(canvas,gl,data) {
  const program=gl.createProgram();
  for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,code);gl.compileShader(shader);
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Wave shader unavailable');
  gl.useProgram(program);
  const pixel=gl.getUniformLocation(program,'pixel');
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
  ['position','folds','front','back'].forEach((name,i)=>{
    const loc=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,4,gl.FLOAT,false,stride*4,i*16);
  });
  return ()=>{
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.uniform1f(pixel,1/canvas.height);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,data);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,2*(segments+1));
  };
}

// Canvas 2D uses the same positions and colours on devices without WebGL.
function software(canvas,data) {
  const ctx=canvas.getContext('2d',{alpha:false});
  if (!ctx) return ()=>{};
  // Batch the fibres and both outside edges into one stroke each. The same
  // two gradients are shared by all three layers of a frame.
  let w,h;
  function line(offset,u,reverse=false) {
    const start=reverse?segments*stride*2:0, step=(reverse?-4:4)*stride;
    if(!reverse)ctx.moveTo(0,(data[offset]+data[offset+1]*u)*h);
    for (let n=reverse?0:1;n<=segments/2;n++) {
      const i=start+n*step;
      ctx.lineTo(data[i]*w,(data[i+offset]+data[i+offset+1]*u)*h);
    }
  }
  function gradient(at) {
    const g=ctx.createLinearGradient(0,0,w,0);
    for(let i=0;i<=segments;i+=6) {
      const o=i*stride*2+at;
      g.addColorStop(i/segments,`rgb(${Math.round(data[o]*255)},${Math.round(data[o+1]*255)},${Math.round(data[o+2]*255)})`);
    }
    return g;
  }
  function ribbon(offset,color,alpha) {
    ctx.strokeStyle=ctx.fillStyle=color;
    for(let j=0;j<4;j++) {
      ctx.beginPath();line(offset,j*.5-1);line(offset,j*.5-.5,true);ctx.closePath();
      ctx.globalAlpha=alpha*(.12+.035*j*j);ctx.fill();
    }
    ctx.beginPath();
    for(let j=1;j<10;j++)line(offset,j/5-1);
    ctx.globalAlpha=alpha*.18;ctx.lineWidth=1;ctx.stroke();
    ctx.beginPath();line(offset,-1);line(offset,1);
    ctx.globalAlpha=alpha*.11;ctx.lineWidth=h*.035;ctx.stroke();
    ctx.globalAlpha=Math.min(1,alpha*.92);ctx.lineWidth=1.8;ctx.stroke();
  }
  return ()=>{
    w=canvas.width;h=canvas.height;
    ctx.globalCompositeOperation='source-over';ctx.globalAlpha=1;
    ctx.fillStyle='#0d0b17';ctx.fillRect(0,0,w,h);
    ctx.globalCompositeOperation='lighter';
    const front=gradient(8),back=gradient(12),light=data[11];
    ribbon(6,front,.35*light);ribbon(4,back,.61*light);ribbon(2,front,.98*light);
  };
}

export function animateWave(canvas,getAudio,getAnalyser,getTrack,getMood) {
  const data=new Float32Array((segments+1)*stride*2), colors=new Float32Array(27);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const update=dynamics();
  let render,gl;
  try {
    gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'low-power'});
    if(gl)render=hardware(canvas,gl,data);
  } catch {
    // A canvas that has acquired a GL context can't acquire a 2D context.
    const copy=canvas.cloneNode();canvas.replaceWith(copy);canvas=copy;gl=null;
  }
  render ??= software(canvas,data);
  let visible=false,frame=0,phase=0,last=0,lost=false,bytes,track,mood,hint=moodHint();
  let quality=1,slow=0,fast=0;
  function resolution() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w || !h)return;
    const budget=gl?850000:300000;
    const scale=Math.min(devicePixelRatio||1,1.75,1900/w,Math.sqrt(budget/(w*h)))*quality;
    const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
    if(canvas.width!==width)canvas.width=width;
    if(canvas.height!==height)canvas.height=height;
  }
  function draw(dt) {
    const audio=getAudio(),playing=!audio.paused && !audio.ended && !audio.seeking && audio.readyState>=2;
    const analyser=playing && getAnalyser();
    if(analyser) {
      if(bytes?.length!==analyser.frequencyBinCount)bytes=new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(bytes);
    }
    const current=getTrack(),selection=getMood();
    if(track!==current || mood!==selection) {
      track=current;mood=selection;hint=moodHint(mood,track?.genre,track?.bpm);
    }
    const s=update(dt,playing,analyser && bytes,analyser && analyser.context.sampleRate,hint);
    phase+=dt*(.62+s.active*(.17+.48*s.drive)+.34*s.energy+.56*s.beat);
    palette(colors,s);field(data,colors,phase,s);render();
  }
  function tick(now) {
    const delta=last?now-last:0;
    last=now;
    // Preserve cadence under load by changing pixel count, never skipping frames.
    if (delta>22) {slow++;fast=0;} else {slow=Math.max(0,slow-1);fast++;}
    if(slow>12 && quality>.63) {quality=Math.max(.62,quality-.14);slow=0;resolution();}
    else if(fast>360 && quality<1) {quality=Math.min(1,quality+.08);fast=0;resolution();}
    draw(Math.min(.075,delta*.001));
    frame=requestAnimationFrame(tick);
  }
  function schedule() {
    const run=visible && !lost && !document.hidden && !reduced.matches && !document.querySelector('dialog[open]');
    if(run && !frame)frame=requestAnimationFrame(tick);
    if(!run && frame){cancelAnimationFrame(frame);frame=last=0;}
  }
  const resize=()=>{if(!lost){resolution();draw(0);}};
  if(gl) {
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;schedule();});
    canvas.addEventListener('webglcontextrestored',()=>{render=hardware(canvas,gl,data);lost=false;resize();schedule();});
  }
  new IntersectionObserver(([item])=>{visible=item.isIntersecting;schedule();}).observe(canvas);
  new ResizeObserver(resize).observe(canvas);
  const observer=new MutationObserver(schedule);
  for (const dialog of document.querySelectorAll('dialog'))observer.observe(dialog,{attributes:true,attributeFilter:['open']});
  document.addEventListener('visibilitychange',schedule);
  reduced.addEventListener('change',schedule);
  resize();
}
