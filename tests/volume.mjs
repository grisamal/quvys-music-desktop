// Touch controls work without network audio, even when run on a deployed page.
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const {chromium}=await import(process.env.QUVYS_PLAYWRIGHT || 'playwright');
const origin=process.env.MUSIC_TEST_ORIGIN || 'https://music.test';
const browser=await chromium.launch({executablePath:process.env.QUVYS_BROWSER,args:['--mute-audio','--disable-background-networking','--disable-gpu']});
try {
  for (const locked of [false,true]) {
    const page=await browser.newPage({viewport:{width:320,height:568},isMobile:true,hasTouch:true,
      userAgent:locked ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1' : 'Mozilla/5.0 (Linux; Android 15) Mobile Safari/537.36',
      locale:'ru-RU',reducedMotion:'reduce',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.addInitScript(locked=>{
      localStorage.setItem('quvys.welcome.3','1');
      localStorage.setItem('quvys.resume.guest',JSON.stringify({queue:[{id:'1',title:'First',artist:'Artist',duration:90},{id:'2',title:'Second'}],current:0,position:14}));
      if (locked) Object.defineProperty(HTMLMediaElement.prototype,'volume',{get:()=>1,set:()=>{}});
    },locked);
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if (u.origin!==origin) return route.abort();
      if (u.pathname.startsWith('/api/')) return route.fulfill({json:{account:null,owned:[]}});
      if (process.env.MUSIC_TEST_ORIGIN) return route.continue();
      const res=await worker.fetch(new Request(u));
      return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
    });
    const cdp=await page.context().newCDPSession(page);
    async function drag(selector,points) {
      const box=await page.locator(selector).boundingBox();
      for (const [i,p] of points.entries()) await cdp.send('Input.dispatchTouchEvent',{
        type:i ? 'touchMove':'touchStart',touchPoints:[{x:box.x+box.width*p,y:box.y+box.height/2,id:1}]
      });
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }
    async function check(level,muted) {
      const data=await page.evaluate(()=>({players:[...document.querySelectorAll('audio')].map(a=>[a.volume,a.muted]),
        values:[...document.querySelectorAll('.volume-level')].map(s=>[s.valueAsNumber,Number(s.style.getPropertyValue('--range-ratio'))]),
        percent:document.querySelector('#stage .volume-percent').textContent}));
      assert.deepEqual(data.players,[[level,muted],[level,muted]]);
      if (locked) return;
      const value=muted ? 0 : level;
      assert.deepEqual(data.values,Array(3).fill([value,value]));
      assert.equal(data.percent,Math.round(value*100)+'%');
    }
    await page.goto(origin);await page.waitForSelector('#expand-player:enabled');
    await page.evaluate(()=>document.fonts.ready);
    for (const [width,height] of [[320,568],[390,844],[568,320],[667,375],[844,390],[1024,768]]) {
      await page.setViewportSize({width,height});
      await page.tap('#volume-open');
      const quick=locked ? '#volume-panel .volume-hint':'#quick-volume';
      assert.ok(await page.isVisible(quick));
      const panel=await page.locator('#volume-panel').boundingBox();
      assert.ok(panel.x>=0 && panel.y>0 && panel.x+panel.width<=width);
      assert.equal(await page.isVisible('#quick-volume'),!locked);
      await page.tap('#volume-open');assert.ok(await page.isHidden('#volume-panel'));
      await page.tap('#expand-player');
      const geometry=await page.evaluate(locked=>{
        const strip=document.querySelector('#stage .sound-strip').getBoundingClientRect();
        const slider=document.querySelector(locked?'#stage .volume-hint':'#stage-volume');
        const r=slider.getBoundingClientRect();
        return {hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===slider,
          fits:strip.left>=0 && strip.right<=innerWidth+1 && strip.bottom<=innerHeight && strip.top>=document.querySelector('.stage-controls').getBoundingClientRect().bottom,
          width:r.width,height:r.height};
      },locked);
      assert.ok(geometry.fits && geometry.hit && (locked || geometry.width>=132 && geometry.height>=44),JSON.stringify({width,height,geometry}));
      assert.equal(await page.isVisible('#stage-volume'),!locked);
      await page.tap('#stage-close');
    }
    await page.setViewportSize({width:390,height:844});
    await page.tap('#volume-open');
    if (!locked) {
      await drag('#quick-volume',[.8,.55,.4,.29]);
      const value=Number(await page.inputValue('#quick-volume'));
      assert.ok(value>.22 && value<.34);await check(value,false);
      await page.keyboard.press('Escape');assert.ok(await page.isHidden('#volume-panel'));
      await page.reload();await page.waitForSelector('#expand-player:enabled');await check(value,false);
      await page.tap('#volume-open');await page.tap('#volume-panel button');await check(value,true);
      await page.tap('#expand-player');assert.ok(await page.isHidden('#volume-panel'));
      await page.tap('#stage-mute');await check(value,false);
      await page.press('#stage-volume','ArrowRight');
      const adjusted=Number((value+.01).toFixed(2));await check(adjusted,false);
      await drag('#stage-volume',[adjusted,.17,.08,.01,0]);await check(0,false);
      await page.tap('#stage-mute');await check(adjusted,false);
      assert.equal(await page.innerText('#stage-title'),'First');assert.equal(await page.inputValue('#stage-seek'),'14');
    } else {
      await page.tap('#volume-panel button');await check(1,true);
      await page.tap('#expand-player');await page.tap('#stage-mute');await check(1,false);
      assert.match(await page.innerText('#stage .volume-hint'),/кнопками устройства/);
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(locked?'System volume: device hint and mute':'Adjustable volume: touch, storage, arrows, mute and restore','OK, 6 sizes');
  }
} finally {await browser.close();}
