// Use raster images and a restored queue (no playlist thumbnails in the DOM).
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const {chromium}=await import(process.env.QUVYS_PLAYWRIGHT||'playwright');
const browser=await chromium.launch({executablePath:process.env.QUVYS_BROWSER,args:['--mute-audio','--disable-gpu','--disable-background-networking']});
const origin=process.env.MUSIC_TEST_ORIGIN||'https://music.test';
try {
  const page=await browser.newPage({isMobile:true,hasTouch:true,deviceScaleFactor:2,viewport:{width:390,height:844},
    locale:'ru-RU',serviceWorkers:'block',reducedMotion:'no-preference'});
  page.setDefaultTimeout(8500);
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  const [small,large]=(await page.evaluate(()=>[100,600].map(n=>{
    const c=document.createElement('canvas'); c.width=c.height=n;
    const ctx=c.getContext('2d');
    for(let i=0;i<160;i++){
      ctx.fillStyle=`hsl(${i*51} 60% 55%)`;
      ctx.fillRect((i*37)%n,(i*23)%n,n/5,n/6);
    }
    return c.toDataURL('image/jpeg',.9).split(',')[1];
  }))).map(s=>Buffer.from(s,'base64'));
  let release;
  const slow=new Promise(resolve=>{release=resolve;});
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());if (u.origin!==origin) return r.abort();
    if(u.pathname.startsWith('/cover/')){
      const [, ,id,size]=u.pathname.split('/');
      requests.push(`${id}/${size}`);
      if(id==='5' && size==='100x100') await slow;
      return r.fulfill({contentType:'image/jpeg',body:size==='100x100'?small:large});
    }
    if(u.pathname==='/api/audio')return r.fulfill({json:{url:origin+'/none'}});
    if(u.pathname.startsWith('/api/'))return r.fulfill({json:{account:null,owned:[]}});
    if(process.env.MUSIC_TEST_ORIGIN)return r.continue();
    const res=await worker.fetch(new Request(u));
    return r.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
  });
  await page.addInitScript(origin=>{
    const queue=Array.from({length:48},(_,i)=>({id:String(i+1),title:'Art '+(i+1),duration:120,artist:'Fixture',art:`${origin}/cover/${i+1}/100x100`}));
    localStorage.setItem('quvys.welcome.3','1');
    localStorage.setItem('quvys.resume.guest',JSON.stringify({queue,current:1}));
    HTMLMediaElement.prototype.play=async()=>{};
    HTMLMediaElement.prototype.load=()=>{};
    Object.defineProperty(HTMLMediaElement.prototype,'src',{set(x){this.dataset.source=x;},get(){return this.dataset.source||'';}});
    const decode=HTMLImageElement.prototype.decode;
    window.decoded=[];
    HTMLImageElement.prototype.decode=async function(){
      await decode.call(this);
      window.decoded.push(new URL(this.src).pathname);
    };
  },origin);
  await page.goto(origin);await page.tap('#expand-player');
  const full=id=>page.waitForFunction(id=>{
    const image=document.querySelector('#stage-art');
    return image?.src.endsWith(`/cover/${id}/600x600`) && image.naturalWidth===600;
  },id);
  await full(2);
  const preloaded=await page.evaluate(()=>window.decoded.slice());
  const initial=new Set(requests);
  console.log('Before first swipe, explicit decodes:',preloaded,'distinct URLs:',initial.size);
  await page.evaluate(()=>{
    window.writes=[];
    const observer=new MutationObserver(list=>{for(const m of list)window.writes.push(m.target.id);});
    for(const id of ['now-cover','stage-glow'])observer.observe(document.getElementById(id),{attributes:true,attributeFilter:['src']});
    window.skipOnce=()=>{
      document.querySelector('#stage-next').click();
      for (const a of document.querySelector('#sleeve').getAnimations({subtree:true})) {
        a.pause();a.currentTime=a.effect.getTiming().duration*.35;
      }
    };
    window.skipOnce();window.skipOnce();window.skipOnce();
  });
  assert.equal(await page.innerText('#stage-title'),'Art 5');
  const ready=page.waitForResponse(r=>r.url().endsWith('/cover/5/100x100'));
  release();await ready;
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))));
  const mid=await page.evaluate(()=>({writes:window.writes.slice(),
    appeared:document.querySelector('#stage-art').parentElement.classList.contains('has-art')}));
  console.log('During interrupted motion: late thumbnail painted:',mid.appeared,'background/mini writes:',mid.writes.length);
  await page.evaluate(()=>{
    for (let i=0;i<9;i++)window.skipOnce();
    for (const a of document.querySelector('#sleeve').getAnimations({subtree:true})) a.play();
  });
  await full(14);
  await page.tap('#stage-close');
  await page.waitForFunction(()=>document.querySelector('#now-cover').src.endsWith('/14/100x100'));
  console.log('12 interrupted transitions, full-size requests:',requests.filter(p=>p.endsWith('/600x600')));
  assert.equal(mid.appeared,false,'late thumbnail changed a moving face');
  assert.equal(mid.writes.length,0,'offscreen artwork refreshed in mid-swipe');
  for(const id of [1,2,3,4])assert.ok(preloaded.includes(`/cover/${id}/100x100`),'thumbnail not decoded ahead: '+id);
  assert.ok(initial.size<=9 && initial.has('5/100x100'),'expected a bounded preload window');
  assert.deepEqual(requests.filter(p=>p.endsWith('/600x600')),['2/600x600','14/600x600']);
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
