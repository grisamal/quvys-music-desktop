// Optional animation smoke test. Compare actual ribbon draws with display
// callbacks instead of assuming a fixed refresh rate on the host machine.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import worker from '../dist/server/index.js';
const {chromium,_electron}=await import(process.env.QUVYS_PLAYWRIGHT || 'playwright');
const output=process.env.QUVYS_SCREENSHOTS;
const profile=await mkdtemp(join(tmpdir(),'quvys-wave-'));
const args=['--mute-audio','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'];
const desktop=process.argv.includes('--desktop'),fallback=process.argv.includes('--2d');
let browser;

// Filtered noise then bright noise. No external media or user credentials.
function fixture() {
  const rate=32000, wav=Buffer.alloc(44+rate*2*12);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  let low=0,previous=0;
  for(let i=0;i<rate*12;i++) {
    const noise=Math.random()*2-1;
    low+=.025*(noise-low);
    wav.writeInt16LE(Math.round(i<rate*3?low*8400:(noise-previous)*1600),44+2*i);
    previous=noise;
  }
  return {name:'Спектр.wav',mimeType:'audio/wav',buffer:wav};
}

async function measure(page,ms,label) {
  const stats=await page.evaluate(ms=>new Promise(resolve=>{
    const start=performance.now(),old=window.wave.draws;
    let count=0;
    const step=()=>{
      count++;
      const elapsed=performance.now()-start;
      if(elapsed<ms)return requestAnimationFrame(step);
      const draws=window.wave.draws-old;
      resolve({mode:window.wave.mode,draws,callbacks:count,fps:Math.round(1000*draws/elapsed),width:document.querySelector('#ribbon').width});
    };
    requestAnimationFrame(step);
  }),ms);
  console.log(label,JSON.stringify(stats));
  return stats;
}

try {
  let page;
  if(desktop) {
    browser=await _electron.launch({executablePath:process.env.QUVYS_EXECUTABLE || (await import('electron')).default,
      args:[...args,'--user-data-dir='+profile,...process.env.QUVYS_EXECUTABLE?[]:[resolve('.')]]});
    page=await browser.firstWindow();
  } else {
    browser=await chromium.launch({executablePath:process.env.QUVYS_BROWSER,args});
    page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'no-preference'});
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url());
      if(u.protocol==='blob:')return r.continue();
      if(u.origin!=='https://fonoteka.test')return r.abort();
      if(u.pathname==='/api/session')return r.fulfill({json:{account:null,owned:[]}});
      if(u.pathname.startsWith('/api/'))return r.abort();
      const result=await worker.fetch(new Request(u));
      return r.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});
    });
  }
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(11000);
  await page.addInitScript(fallback=>{
    window.wave={draws:0,mode:'',samples:0,bass:0,air:0};
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(name,...args){
      if(fallback && name==='webgl')return null;
      const context=get.call(this,name,...args);
      if(this.id==='ribbon' && context) {
        window.wave.mode=name;
        const method=name==='webgl'?'drawArrays':'fillRect',original=context[method];
        context[method]=function(...args){window.wave.draws++;return original.apply(this,args);};
      }
      return context;
    };
    const read=AnalyserNode.prototype.getByteFrequencyData;
    AnalyserNode.prototype.getByteFrequencyData=function(bytes){
      read.call(this,bytes);
      const stats=window.wave;
      stats.samples++;
      stats.bass=Math.max(stats.bass,bytes[4]);
      stats.air=Math.max(stats.air,bytes[390]);
    };
  },fallback);
  if(desktop)await page.reload();else await page.goto('https://fonoteka.test');
  await page.click('#guest');
  await page.waitForFunction(()=>window.wave?.draws>5);
  const idle=await measure(page,2000,'idle');
  assert.ok(idle.draws>=idle.callbacks*.93);
  if(fallback)assert.equal(idle.mode,'2d');
  const shot=async name=>{if(output)await page.screenshot({path:join(output,(desktop?'app-':fallback?'2d-':'site-')+name+'.png')});};
  await shot('idle');
  await page.locator('#files').setInputFiles(fixture());await page.click('#save-list');
  await page.click('.track-row');await page.click('#home');
  await page.waitForFunction(()=>!document.getElementById('audio').paused);
  const playing=await measure(page,2150,'playing');
  assert.ok(playing.draws>=playing.callbacks*.93);
  await shot('low');
  await page.waitForFunction(()=>document.getElementById('audio').currentTime>6.5);
  await shot('high');
  const spectrum=await page.evaluate(()=>window.wave);
  console.log('spectrum',JSON.stringify(spectrum));
  assert.ok(spectrum.samples>5 && spectrum.bass>0 && spectrum.air>0);
  await page.click('#play');await page.click('#add-section');
  const hidden=await measure(page,300,'modal');assert.ok(hidden.draws<2);
  await page.keyboard.press('Escape');await page.emulateMedia({reducedMotion:'reduce'});
  const reduced=await measure(page,300,'reduced');assert.ok(reduced.draws<2);
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();await rm(profile,{recursive:true,force:true});
}
