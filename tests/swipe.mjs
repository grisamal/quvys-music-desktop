// Run with the same muted Brave/Playwright setup as tests/phones.mjs. All
// catalog, cover and media responses are local fixtures, even on a live UI.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const {chromium}=await import(process.env.QUVYS_PLAYWRIGHT||'playwright');
const browser=await chromium.launch({executablePath:process.env.QUVYS_BROWSER,args:['--mute-audio','--disable-background-networking','--disable-gpu']});
const origin=process.env.MUSIC_TEST_ORIGIN||'https://music.test';
const errors=[];
const tracks=Array.from({length:16},(_,i)=>({id:String(i+1),title:`Track ${i+1}`,artist:'Test',duration:200,
  art:`${origin}/fixture/${i+1}/100x100` }));
try {
  const page=await browser.newPage({isMobile:true,hasTouch:true,deviceScaleFactor:1,viewport:{width:390,height:844},
    locale:'ru-RU',reducedMotion:'no-preference',userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/137.0 Mobile Safari/537.36'});
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6500);
  const cdp=await page.context().newCDPSession(page);
  const audio=[];
  let holdAudio, holdArt, wavePage;
  await page.addInitScript(tracks=>{
    localStorage.setItem('quvys.welcome.3','1');
    localStorage.setItem('quvys.resume.101',JSON.stringify({queue:tracks,current:1,position:12,title:'Queue'}));
    // Do not start any actual media or contact a music provider.
    HTMLMediaElement.prototype.play=async()=>{};
    HTMLMediaElement.prototype.load=()=>{};
    Object.defineProperty(HTMLMediaElement.prototype,'src',{set(value){this.dataset.source=value;},get(){return this.dataset.source||'';}});
  },tracks);
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();
    if(u.pathname.startsWith('/fixture/')){
      const id=Number(u.pathname.split('/')[2]);
      if (holdArt?.id===id && u.pathname.endsWith('600x600')) await holdArt.promise;
      if(id===4 && u.pathname.endsWith('600x600'))return r.abort();
      return r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="hsl(${id*50},65%,55%)"/></svg>`});
    }
    if(u.pathname==='/api/session')return r.fulfill({json:{account:{uid:'101',name:'Test'},owned:[{key:'101/22',title:'Queue'}]}});
    if(u.pathname==='/api/wave'){
      if (u.searchParams.has('queue')) {
        await wavePage;
        return r.fulfill({json:{tracks:[tracks[11]]}});
      }
      return r.fulfill({json:{tracks:[tracks[10]]}});
    }
    if(u.pathname==='/api/playlist')return r.fulfill({json:{info:{key:'example',title:'Queue'},tracks}});
    if(u.pathname==='/api/audio'){
      const id=u.searchParams.get('id');audio.push(id);
      if (holdAudio?.id===id) await holdAudio.promise;
      return r.fulfill({json:{url:origin+'/silent/'+id}});
    }
    if(u.pathname.startsWith('/api/'))return r.fulfill({json:[]});
    if(process.env.MUSIC_TEST_ORIGIN)return r.continue();
    const res=await worker.fetch(new Request(u));return r.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
  });
  await page.goto(origin);await page.waitForSelector('#expand-player:enabled');
  await page.click('.playlist-card[data-key="101/22"]');await page.waitForSelector('.track-row');
  await page.click('#expand-player');await page.waitForSelector('#stage-art');
  await page.evaluate(async()=>{await document.fonts.ready;await document.querySelector('#stage-art').decode();
    window.originalRow=document.querySelector('.track-row');
    const center=el=>{const box=el.getBoundingClientRect();return box.x+box.width/2;};
    window.coverOffset=(el=document.querySelector('#stage-art'))=>center(el)-window.anchor;
  });
  const frames=(n=2)=>page.evaluate(n=>new Promise(done=>{function tick(){if(--n)requestAnimationFrame(tick);else done();}requestAnimationFrame(tick);}),n);
  let x,y;
  async function touch(type,dx=0,dy=0){
    if(type==='touchStart'){
      const b=await page.locator('#sleeve').boundingBox();x=b.x+b.width/2;y=b.y+b.height/2;
      await page.evaluate(v=>window.anchor=v,x);
    }
    await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:['touchEnd','touchCancel'].includes(type)?[]:[{x:x+dx,y:y+dy,id:1}]});
  }
  async function drag(dx,dy=0){
    await touch('touchStart');
    for(const ratio of [.25,.5,.75,1])await touch('touchMove',dx*ratio,dy*ratio);
    await frames();
  }
  const offset=()=>page.evaluate(()=>window.coverOffset());
  const title=()=>page.textContent('#stage-title');
  async function settled(index){
    await page.waitForFunction(i=>document.querySelector('#stage-title').textContent==='Track '+i &&
      document.querySelector('#sleeve').getAnimations({subtree:true}).every(a=>a.playState!=='running') && Math.abs(window.coverOffset())<1,index);
    await frames();assert.equal(await title(),`Track ${index}`);
    assert.equal(await page.locator('#stage-art').count(),1);
    await page.waitForFunction(i=>document.querySelector('#stage-art')?.src.includes(`/fixture/${i}/`),index);
    assert.match(await page.getAttribute('#stage-art','src'),new RegExp(`/fixture/${index}/`));
    assert.match(await page.getAttribute('#stage-glow','src'),new RegExp(`/fixture/${index}/`));
    assert.ok(await page.locator('.cover-face').count()<=3);
  }
  await drag(-115,6);
  assert.ok(await page.locator('#stage').evaluate(el=>el.scrollWidth===el.clientWidth),
    'adjacent covers must stay inside the viewport during a drag');
  const start=await page.evaluate(()=>{window.outgoing=document.querySelector('#stage-art');return window.coverOffset();});
  const stack=await page.evaluate(()=>{
    const front=window.outgoing.parentElement;
    const rear=[...front.parentElement.children].find(n=>n.style.left==='100%');
    const tilt=new DOMMatrixReadOnly(getComputedStyle(front).transform);
    return {roll:tilt.m12,yaw:tilt.m13,incoming:window.coverOffset(rear),
      overlap:front.getBoundingClientRect().right-rear.getBoundingClientRect().left,
      opacity:Number(getComputedStyle(rear).opacity),above:+front.style.zIndex>+rear.style.zIndex};
  });
  assert.ok(Math.abs(stack.roll)>.03 && Math.abs(stack.yaw)>.08,'outgoing sleeve should tilt on both axes');
  assert.ok(stack.above && stack.overlap>50 && stack.opacity>.4 && stack.incoming>0 && stack.incoming<115,
    'incoming sleeve should emerge from behind the front cover');
  await touch('touchEnd');
  const samples=await page.evaluate(()=>new Promise(resolve=>{const xs=[];function tick(){
    if (!window.outgoing.isConnected) return resolve(xs);
    xs.push(Math.round(window.coverOffset(window.outgoing)));if(xs.length<6)requestAnimationFrame(tick);else resolve(xs);
  }requestAnimationFrame(tick);}));
  console.log('115px left drag: center moved',Math.round(start),'px; first six release frames:',samples);
  await settled(3);
  assert.ok(Math.abs(start+115)<2,'cover should follow the finger');
  assert.ok(samples.length && samples.every((v,i)=>v<=(i?samples[i-1]:start)+2),'outgoing cover jumped backwards');
  assert.ok(await page.evaluate(()=>window.originalRow.isConnected),'playlist was rebuilt during swipe');
  await drag(28);const partial=await offset();await touch('touchEnd');
  assert.ok(partial>22);await settled(3);
  await drag(-112);await touch('touchCancel');await settled(3);
  await drag(99);await touch('touchEnd');await settled(2);
  // Hold the first release frame so a slow runner also catches the outgoing
  // cover while it is on top. Pull it back, overshoot and immediately reverse.
  await drag(-84);
  await page.evaluate(()=>{
    window.outgoing=document.querySelector('#stage-art');
    document.addEventListener('pointerup',()=>{
      for(const a of document.querySelector('#sleeve').getAnimations({subtree:true})) {a.pause();a.currentTime=0;}
    },{once:true});
  });
  await touch('touchEnd');await touch('touchStart');
  const outgoing=()=>page.evaluate(()=>window.coverOffset(window.outgoing));
  const held=await outgoing();assert.ok(Math.abs(held+84)<2,'rebase moved the outgoing cover');
  await touch('touchMove',26);await frames();
  assert.ok(Math.abs(await outgoing()-held-26)<2,'pulling the front cover back must follow the finger');
  await touch('touchMove',123);await frames();assert.ok(Math.abs(await outgoing())<2);
  await touch('touchMove',102);await frames();assert.ok(Math.abs(await outgoing()+21)<2,'sticky edge after overshoot');
  await touch('touchEnd');await settled(2);
  await drag(-111);
  const fraction=()=>page.evaluate(()=>window.coverOffset()/document.querySelector('.cover-rail').getBoundingClientRect().width);
  const beforeResize=await fraction();
  await page.evaluate(()=>{document.querySelector('#sleeve').style.width='260px';});await frames(3);
  assert.ok(Math.abs(await fraction()-beforeResize)<.01,'resizing should preserve swipe progress');
  await touch('touchCancel');await settled(2);
  await page.evaluate(()=>{document.querySelector('#sleeve').style.removeProperty('width');});await frames(2);
  await drag(-90);await touch('touchEnd');await touch('touchStart');await frames(1);
  const grabbed=await offset();
  await touch('touchMove',-95);await frames();
  assert.ok(Math.abs(await offset()-grabbed+95)<2,'second gesture must start at the displayed position');
  await touch('touchEnd');await settled(4);
  await page.waitForFunction(()=>document.querySelector('#stage-art').naturalWidth>0);
  // Interrupt every glide before it settles, even on a slow runner. Send the
  // release immediately after the last move, before the next animation frame.
  const burst=await page.evaluateHandle(()=>{
    const host=document.querySelector('#sleeve');
    const counts=[],shifts=[];
    function hold(){
      const animations=host.getAnimations({subtree:true});
      const motion=animations.find(a=>a.effect.target.classList.contains('cover-rail'));
      if (motion) {
        const [start,end]=motion.effect.getKeyframes().map(k=>new DOMMatrixReadOnly(k.transform).m41);
        shifts.push(Math.round(start-end));
      }
      for(const a of animations){a.pause();a.currentTime=a.effect.getTiming().duration*.32;}
      counts.push(host.querySelectorAll('.cover-face').length);
    }
    document.addEventListener('pointerup',hold);
    return ()=>{
      document.removeEventListener('pointerup',hold);
      for(const a of host.getAnimations({subtree:true})) a.play();
      return {counts,shifts};
    };
  });
  for(let i=5;i<=14;i++){
    await touch('touchStart');await touch('touchMove',-118);await touch('touchEnd');
    assert.equal(await title(),'Track '+i);
    assert.equal(await page.locator('#stage-art').count(),1);
  }
  const {counts,shifts}=await burst.evaluate(f=>f());await burst.dispose();
  console.log('10 interrupted swipes: live covers',counts.join(','),'release distances (px)',shifts.join(','));
  assert.equal(counts.length,10);assert.ok(Math.max(...counts)<=4,'offscreen covers accumulated');
  assert.equal(shifts.length,10);assert.ok(shifts[0]>0 && shifts[0]<290,'last move was lost');
  await settled(14);assert.ok(await page.evaluate(()=>window.originalRow.isConnected));
  // Skip twice in a single frame. The first cover can still be under the
  // finger but the next reversal must select the logical previous track.
  const rapid=await page.evaluate(()=>{
    const button=id=>document.getElementById('stage-'+id);
    const first=document.querySelector('#stage-art');
    button('next').click();button('next').click();button('previous').click();
    return [button('title').textContent,first.isConnected,document.querySelectorAll('.cover-face').length];
  });
  assert.equal(rapid[0],'Track 15');assert.equal(rapid[1],true);assert.ok(rapid[2]<=4);
  await settled(15);
  const peak=await page.evaluate(()=>{
    let peak=0;
    for (let i=0;i<12;i++) {
      document.querySelector('#stage-next').click();
      peak=Math.max(peak,document.querySelectorAll('.cover-face').length);
    }
    return peak;
  });
  assert.ok(peak<=5);await settled(11);
  // The high-resolution image may decode during a gesture. Apply it only
  // once the cover settles, without requesting a second upgrade.
  let allowArt;
  holdArt={id:16,promise:new Promise(resolve=>{allowArt=resolve;})};
  const startedArt=page.waitForRequest(r=>r.url()===origin+'/fixture/16/600x600');
  const readyArt=page.waitForResponse(r=>r.url()===origin+'/fixture/16/600x600');
  await page.click('#stage-list');await page.click('#stage-queue button:last-child');await settled(16);
  await startedArt;await drag(82);allowArt();await readyArt;await frames(4);
  assert.match(await page.getAttribute('#stage-art','src'),/16\/100x100$/);
  await touch('touchCancel');await settled(16);
  await page.waitForFunction(()=>document.querySelector('#stage-art').src.endsWith('/16/600x600'));
  await page.click('#stage-list');await page.click('#stage-queue button:nth-child(4)');await settled(4);
  await page.click('#stage-previous');await settled(3);
  await page.click('#stage-next');await settled(4);
  await page.click('#stage-list');await page.click('#stage-queue button:first-child');await settled(1);
  await drag(110);await touch('touchEnd');await settled(1);
  await page.click('#stage-list');await page.click('#stage-queue button:last-child');await settled(tracks.length);
  await drag(-110);await touch('touchEnd');await settled(1);
  await page.setViewportSize({width:844,height:390});await frames();
  await drag(-92,4);await touch('touchEnd');await settled(2);
  await page.emulateMedia({reducedMotion:'reduce'});await drag(-90);assert.ok(Math.abs(await offset())<1);
  await touch('touchEnd');await settled(3);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await drag(4,105);await touch('touchEnd');await page.waitForSelector('#stage',{state:'hidden'});
  await page.click('#expand-player');await settled(3);
  // Hold a speculative lookup open. A manual swipe should update immediately,
  // adopt it once and allow the user to swipe again before it completes.
  async function backgroundLookup(id){
    let release;
    holdAudio={id,promise:new Promise(resolve=>{release=resolve;})};
    const started=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/audio' && new URL(r.url()).searchParams.get('id')===id);
    await page.evaluate(()=>{
      const audio=document.querySelector('#audio');
      Object.defineProperty(audio,'paused',{value:false,configurable:true});
      audio.dispatchEvent(new Event('playing'));
    });
    await started;
    return release;
  }
  const count=audio.length;
  const release=await backgroundLookup('4');
  try { await drag(-120);await touch('touchEnd');await settled(4); }
  finally {release();}
  await page.waitForFunction(()=>document.querySelector('#audio').src.endsWith('/silent/4'));
  assert.deepEqual(audio.slice(count),['4']);
  const releaseLate=await backgroundLookup('5');
  try {
    await drag(-110);await touch('touchEnd');await settled(5);
    await drag(-100);await touch('touchEnd');await settled(6);
  } finally {releaseLate();}
  await frames(3);assert.equal(await title(),'Track 6');
  assert.match(await page.locator('#audio').evaluate(el=>el.src),/\/silent\/6$/);

  // Even when repeat-one is waiting for audio, a manual skip takes priority.
  await page.evaluate(()=>{Object.defineProperty(document.querySelector('#audio'),'paused',{value:true,configurable:true});document.querySelector('#repeat').click();});
  const releaseRepeat=await backgroundLookup('6');
  await page.evaluate(()=>{
    const audio=document.querySelector('#audio');
    Object.defineProperty(audio,'ended',{value:true,configurable:true});
    audio.dispatchEvent(new Event('ended'));
  });
  try {await drag(-95);await touch('touchEnd');await settled(7);}
  finally { releaseRepeat(); }
  await frames();assert.equal(await title(),'Track 7');

  // A delayed wave page must not block dismissal or start a second URL lookup.
  await page.click('#stage-close');
  await page.evaluate(()=>{
    const audio=document.querySelector('#audio');
    delete audio.ended;delete audio.paused;
    document.querySelector('#repeat').click();
  });
  let releasePage,releaseURL;
  const waveStart = audio.length;
  wavePage=new Promise(resolve=>{releasePage=resolve;});
  holdAudio={id:'12',promise:new Promise(resolve=>{releaseURL=resolve;})};
  await page.click('#wave');
  await page.waitForFunction(()=>document.querySelector('#audio').src.endsWith('/silent/11'));
  await page.click('#expand-player');await page.waitForSelector('#stage-art');
  await settled(11);
  const loadingPage=page.waitForRequest(r=>r.url().includes('/api/wave?')&&new URL(r.url()).searchParams.has('queue'));
  await page.evaluate(()=>{
    const audio=document.querySelector('#audio');
    Object.defineProperty(audio,'paused',{value:false,configurable:true});
    audio.dispatchEvent(new Event('playing'));
  });
  await loadingPage;
  try {
    await drag(-105);await touch('touchEnd');
    await drag(2,110);await touch('touchEnd');await page.waitForSelector('#stage',{state:'hidden'});
    await page.click('#expand-player');await settled(11);
    await drag(-108);await touch('touchEnd');
    await drag(2,34);releasePage();
    await page.waitForFunction(()=>document.querySelector('#stage-title').textContent==='Track 12');
    await touch('touchMove',2,115);await touch('touchEnd');
    await page.waitForSelector('#stage',{state:'hidden'});
    await page.click('#expand-player');await settled(12);
  } finally {releasePage();releaseURL();}
  await page.waitForFunction(()=>document.querySelector('#audio').src.endsWith('/silent/12'));
  assert.equal(audio.slice(waveStart).filter(id=>id==='12').length,1);
  assert.deepEqual(errors,[]);
  console.log('Stack depth, touch, release, cancel, reverse, resize, rapid swipes, fallback, buttons, queue, landscape, reduced motion, slow audio, repeat-one, pending wave and close/reopen OK');
} finally {await browser.close();}
