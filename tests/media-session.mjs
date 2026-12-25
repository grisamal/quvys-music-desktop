// Use real, silent media elements. Capture the callbacks offered to the OS:
// a desktop browser cannot display the iPhone or Android lock screen.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const {chromium} = await import(process.env.QUVYS_PLAYWRIGHT || 'playwright');
const origin = process.env.MUSIC_TEST_ORIGIN || 'https://music.test';
const browser = await chromium.launch({executablePath:process.env.QUVYS_BROWSER,
  args:['--mute-audio','--disable-gpu','--disable-background-networking']});
try {
  for (const ios of [false,true]) {
    const page = await browser.newPage({isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block',
      viewport:{width:390,height:844},userAgent:ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1' : 'Mozilla/5.0 (Linux; Android 15) Mobile Safari/537.36'});
    const errors=[];
    page.setDefaultTimeout(8500);
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      localStorage.setItem('quvys.welcome.3','1');
      const queue=[1,2,3,4].map(id=>({id:String(id),title:'Silent '+id,artist:'Fixture',duration:180}));
      localStorage.setItem('quvys.resume.guest',JSON.stringify({queue,current:0,position:0}));
      // Actual duration differs from the catalog duration, as for previews.
      function silence(seconds) {
        const samples=8000*seconds, bytes=new Uint8Array(44+samples), v=new DataView(bytes.buffer);
        bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '));
        bytes.set(new TextEncoder().encode('data'),36);
        for (const [k,n] of [[4,samples+36],[16,16],[24,8000],[28,8000],[40,samples]]) v.setUint32(k,n,true);
        for (const [k,n] of [[20,1],[22,1],[32,1],[34,8]]) v.setUint16(k,n,true);
        bytes.fill(128,44);
        return URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
      }
      const fetch=window.fetch;
      window.fetch=async (path,options)=>{
        const u=new URL(path,location.origin);
        if(u.pathname!=='/api/audio')return fetch(path,options);
        const id=Number(u.searchParams.get('id'));
        if(id===3 && window.blockThird) await new Promise(resolve=>{window.releaseThird=resolve;});
        return Response.json({url:silence(20+id),preview:true});
      };
      if (sessionStorage.getItem('unsupported')==='none') {
        Object.defineProperty(navigator,'mediaSession',{value:undefined});
        return;
      }
      const ms=navigator.mediaSession;
      if (sessionStorage.getItem('unsupported')==='partial') {
        Object.defineProperty(ms,'setPositionState',{value:undefined});
        const handle=ms.setActionHandler.bind(ms);
        window.actions={};
        ms.setActionHandler=(name,fn)=>{
          if(name==='seekto') throw new TypeError('Unsupported');
          handle(name,fn);window.actions[name]=fn;
        };
        return;
      }
      const handle=ms.setActionHandler.bind(ms),position=ms.setPositionState.bind(ms);
      window.actions={};
      ms.setActionHandler=(action,callback)=>{handle(action,callback);window.actions[action]=callback;};
      ms.setPositionState=value=>{position(value);window.lastPosition=value;};
    });
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==origin)return r.abort();
      if(u.pathname.startsWith('/api/'))return r.fulfill({json:{account:null,owned:[]}});
      if(process.env.MUSIC_TEST_ORIGIN)return r.continue();
      return worker.fetch(new Request(u)).then(async res=>r.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())}));
    });
    const act=(action,details={})=>page.evaluate(([action,details])=>{window.actions[action]({action,...details});},[action,details]);
    const at=(id,position,paused=false)=>page.waitForFunction(([id,p,paused])=>{
      const a=document.querySelector('#audio'),ms=navigator.mediaSession,s=window.lastPosition;
      return ms.metadata?.title==='Silent '+id && ms.playbackState===(paused?'paused':'playing') &&
        s?.duration===20+id && Math.abs(s.position-p)<1.5 && Math.abs(a.currentTime-p)<1.5 &&
        a.paused===paused && !a.seeking && document.querySelector('#standby').paused;
    },[id,position,paused]);
    await page.goto(origin);await page.waitForSelector('#play:enabled');
    await page.evaluate(()=>{window.first=document.querySelector('#audio');});
    await page.tap('#play');
    await page.waitForFunction(()=>!document.querySelector('#audio').paused && document.querySelector('#standby').readyState>=3)
      .catch(async error=>{console.error(errors,await page.evaluate(()=>[...document.querySelectorAll('audio')].map(a=>[a.readyState,a.error?.message])));throw error;});
    const keys=await page.evaluate(()=>Object.keys(window.actions).filter(k=>!!window.actions[k]));
    console.log(ios?'iOS profile':'Android profile',keys.join(', '));
    for (const action of ['play','pause','seekto','previoustrack','nexttrack']) assert.ok(keys.includes(action),action);
    for (const action of ['seekbackward','seekforward']) assert.equal(keys.includes(action),!ios,action);
    await at(1,0);await act('seekto',{seekTime:7,fastSeek:true});await at(1,7);
    await act('pause');await at(1,7,true);
    await act('seekto',{seekTime:0});await at(1,0,true);
    if(!ios){
      await act('seekforward',{seekOffset:12});await at(1,12,true);
      await act('seekbackward');await at(1,2,true);
      await act('seekbackward',{seekOffset:30});await at(1,0,true);
    }
    await act('play');await at(1,0);
    if (ios) await page.evaluate(()=>{
      // Some browsers grant background playback only to the first element.
      const other=document.querySelector('#standby');
      other.play=()=>{delete other.play;return Promise.reject(new DOMException('Blocked','NotAllowedError'));};
    });
    await act('nexttrack');await at(2,0);
    assert.equal(await page.evaluate(()=>document.querySelector('#audio')===window.first),ios);
    await act('seekto',{seekTime:9});await at(2,9);
    await act('previoustrack');await at(1,0);
    await page.evaluate(()=>{window.blockThird=true;});
    await page.tap('#next');await at(2,0);
    await page.waitForFunction(()=>!!window.releaseThird);
    await act('nexttrack');await page.waitForFunction(()=>document.querySelector('#now-title').textContent==='Silent 3');
    await act('seekto',{seekTime:8});await act('pause');
    await page.evaluate(()=>{window.blockThird=false;window.releaseThird();});await at(3,8,true);
    await act('play');await at(3,8);
    await page.tap('#previous');await at(2,0);
    await page.tap('#play');await at(2,0,true);
    await page.fill('#seek','15');await at(2,15,true);
    await page.tap('#phone-more');
    assert.equal(await page.innerText('#menu-title'),'Silent 2');
    assert.equal(await page.inputValue('#menu-seek'),'15');
    const box=await page.locator('#menu-seek').boundingBox();
    assert.ok(box.width>120 && box.height>=40,'touch seek target');
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);await at(2,11,true);
    await page.tap('#menu-next');await at(3,0);
    await page.tap('#menu-play');await at(3,0,true);
    await page.fill('#menu-seek','13');await at(3,13,true);
    await page.tap('#menu-previous');await at(2,0);
    await page.tap('#menu-play');await at(2,0,true);
    await page.tap('#phone-options [data-close]');
    await page.evaluate(()=>{document.querySelector('#audio').playbackRate=1.25;});
    await page.waitForFunction(()=>window.lastPosition.playbackRate===1.25);
    await act('seekto',{seekTime:999});await at(2,22,true);
    // A stopped play() promise must not retry a track after the user paused.
    await page.evaluate(()=>{
      const a=document.querySelector('#audio');
      window.abortedSource=a.src;
      a.play=()=>{delete a.play;return Promise.reject(new DOMException('Paused','AbortError'));};
    });
    await act('play');
    assert.ok(await page.evaluate(()=>{
      const a=document.querySelector('#audio');return a.paused && a.src===window.abortedSource;
    }));
    await page.evaluate(()=>{window.MediaMetadata=class {constructor(){throw Error('Missing metadata');}};});
    await act('previoustrack');
    await page.waitForFunction(()=>document.querySelector('#now-title').textContent==='Silent 1' && !document.querySelector('#audio').paused);
    await page.evaluate(mode=>sessionStorage.setItem('unsupported',mode),ios?'none':'partial');
    await page.reload();await page.waitForSelector('#play:enabled');
    await page.fill('#seek','6');
    await page.tap('#play');
    await page.waitForFunction(()=>{
      const a=document.querySelector('#audio');return !a.paused && a.readyState>=3 && Math.abs(a.currentTime-6)<1.5;
    });
    if (ios) await page.tap('#next');else await act('nexttrack');
    await page.waitForFunction(()=>document.querySelector('#now-title').textContent==='Silent 2' && !document.querySelector('#audio').paused);
    assert.deepEqual(errors,[]);
    console.log('Position, pause, scrubbing, previous, next, pending URL, menu, element handoff and interrupted play OK');
    await page.close();
  }
} finally {await browser.close();}
