// Fast envelopes control the shape. Slow estimates of rhythm and tone change
// the colour palette over several seconds.
const clamp = x => Math.min(1,Math.max(0,x));
const approach = (a,b,dt,seconds) => a + (b-a) * -Math.expm1(-dt/seconds);

const moods={calm:[.08,.62],sad:[.19,.12],active:[.94,.40],fun:[.78,.94]};
export function moodHint(mood,genre='',bpm=0) {
  if (Object.hasOwn(moods,mood)) return moods[mood];
  if (/ambient|chill|classical|instrumental|relax|meditation/i.test(genre)) return moods.calm;
  if (/dance|disco|house|kpop|latin|funk/i.test(genre)) return moods.fun;
  if (/phonk|metal|punk|dnb|techno|hardrock|dubstep/i.test(genre)) return moods.active;
  if (/blues|postrock|downtempo/i.test(genre)) return moods.sad;
  return [bpm > 0 ? clamp((bpm-60)/110) : .46,.54];
}

// Spectrum bins are logarithmic in loudness. A narrow kick and a distributed
// band of cymbals should both be able to register, at any device sample rate.
function band(bytes,binHz,low,high) {
  const from=Math.max(1,Math.ceil(low/binHz));
  const to=Math.min(bytes.length,Math.ceil(high/binHz));
  if (to<=from) return 0;
  let max=0,sum=0;
  for (let i=from;i<to;i++) {
    const x=bytes[i];
    if(x>max) max=x;
    sum+=x;
  }
  return (.55*max+.45*sum/(to-from))/255;
}

export function dynamics() {
  let floor=0, peak=.4, valley=0, cooldown=0, pulse=0, rhythm=0, presence=0;
  const out={bass:0,body:0,air:0,beat:0,energy:0,drive:.38,light:.55,active:0};
  return function update(dt, playing, bytes, sampleRate, hint) {
    const binHz=bytes && sampleRate/(bytes.length*2);
    const bass=binHz ? band(bytes,binHz,32,180) : 0;
    const body=binHz ? .42*band(bytes,binHz,180,510)+.58*band(bytes,binHz,510,2700) : 0;
    const air=binHz ? .65*band(bytes,binHz,2700,6500)+.35*band(bytes,binHz,6500,12500) : 0;
    const level=Math.max(bass,body,air);
    peak=Math.max(.18,level,peak*Math.exp(-dt/2.8));
    const gate=clamp((level-.035)*9), gain=gate/peak;
    const low=bass*gain, mid=body*gain, high=air*gain;
    const attack=.74*low+.18*mid+.08*high;
    cooldown-=dt;
    pulse*=Math.exp(-dt/.19);
    rhythm*=Math.exp(-dt/2.1);
    // Compare with the recent low point over time, rather than the last
    // display frame. A kick can span many frames on a high refresh monitor.
    if (cooldown<=0 && attack>floor+.07 && attack>valley+.095 && level>.09) {
      pulse=clamp((attack-floor)*4.2);
      rhythm=Math.min(1.3,rhythm+.23*pulse);
      cooldown=.21;
    }
    valley=Math.min(attack,approach(valley,attack,dt,.085));
    out.beat=approach(out.beat,pulse,dt,.026);
    floor=approach(floor,attack,dt,.32);
    out.bass=approach(out.bass,low,dt,low>out.bass ? .055 : .27);
    out.body=approach(out.body,mid,dt,.16);
    out.air=approach(out.air,high,dt,.12);
    out.energy=approach(out.energy,clamp((.33*low+.42*mid+.25*high)*1.3),dt,.35);
    presence=approach(presence,playing && level>.06?1:0,dt,level>.06 ? .28 : 2.2);
    const tone=clamp((air*1.36+body*.38)/(bass+body*.65+air+.035)*1.25-.09);
    const motion=clamp(.06 + rhythm*.73 + out.energy*.32 + high*.14);
    const weight=.9*presence;
    out.drive=approach(out.drive,hint[0]*(1-weight)+weight*motion,dt,1.65);
    out.light=approach(out.light,hint[1]*(1-weight)+weight*tone,dt,2.35);
    out.active=approach(out.active,playing?1:0,dt,playing?1.1:1.65);
    return out;
  };
}

// The media elements in a browser may also play a remote, cross-origin stream.
// Keep their native audio path: a Web Audio source on the element itself could
// silence it. Only observe a readable stream, never connect it to the speakers.
export function observePlayback(elements) {
  let context, tap, source, stream;
  function release() {
    source?.disconnect();
    for (const track of stream?.getTracks() || []) track.stop();
    tap=source=stream=null;
  }
  const start=()=>{
    try {
      context ??= new AudioContext();
      if (context.state==='suspended') void context.resume().catch(()=>{});
    } catch { /* Native playback remains available without Web Audio. */ }
  };
  if (elements.some(el=>el.captureStream || el.mozCaptureStream)) {
    document.addEventListener('pointerdown',start,{once:true});
    document.addEventListener('keydown',start,{once:true});
    for (const el of elements) {
      el.addEventListener('playing',()=>{
        if (el.id!=='audio') return;
        release();
        try {
          start();
          if (!context) return;
          stream=(el.captureStream || el.mozCaptureStream).call(el);
          if (!stream.getAudioTracks().length) return release();
          source=context.createMediaStreamSource(stream);
          tap=context.createAnalyser();
          configure(tap);
          source.connect(tap);
        } catch { release(); }
      });
      for(const event of ['pause','emptied']) {
        el.addEventListener(event,()=>{if(el.id==='audio')release();});
      }
    }
  }
  return ()=>tap;
}

export function configure(analyser) {
  analyser.fftSize=2048;
  analyser.minDecibels=-91;
  analyser.maxDecibels=-16;
  analyser.smoothingTimeConstant=.38;
}
