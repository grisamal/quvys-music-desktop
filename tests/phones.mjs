import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {languages} from '../site/i18n.js';
const {chromium}=await import(process.env.QUVYS_PLAYWRIGHT||'playwright');
const browser=await chromium.launch({executablePath:process.env.QUVYS_BROWSER,args:['--mute-audio','--disable-background-networking']});
const errors=[];let sizes=0;
try{
 for(const [ua,platform] of [['iPhone; CPU iPhone OS 18_0 like Mac OS X','ios'],['Linux; Android 15; Pixel','android']]){
  const origin=process.env.MUSIC_TEST_ORIGIN||'https://music.test';
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'de-DE',reducedMotion:'reduce',userAgent:`Mozilla/5.0 (${ua}) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1`});
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,150));});page.setDefaultTimeout(6000);
  let searches=0;
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();
    if(u.pathname==='/api/search'){
      searches++;
      const track={id:'21',title:'Очередь',artist:'Library',album:'Album',duration:120};
      return r.fulfill({json:{artists:[{id:'31',title:'Library',artist:'Исполнитель'}],albums:[{id:'41',title:'Collection',artist:'Library'}],tracks:[track]}});
    }
    if(u.pathname.startsWith('/api/'))return r.fulfill({json:{account:null,owned:[]}});
    if(process.env.MUSIC_TEST_ORIGIN)return r.continue();
    const res=await worker.fetch(new Request(u));return r.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
  });
  await page.goto(origin);await page.waitForSelector('#auth-dialog[open]');assert.equal(await page.locator('html').getAttribute('lang'),'de');
  async function language(id,l){await page.selectOption('#'+id,l);await page.waitForFunction(v=>document.documentElement.lang.split('-')[0]===v,l);}
  await language('login-language','es');assert.equal(await page.getAttribute('#play','aria-label'),'Reproducir');
  await page.click('#use-existing');
  assert.match(await page.innerText('.alt-token strong'),/iniciar sesión con el token/);
  assert.ok(await page.isVisible('#get-legacy-token'));
  await page.click('#guest');await page.waitForSelector('#install-hint');
  assert.equal(await page.locator('#get-app').isVisible(),false);
  await page.click('#install-how');assert.match(await page.innerText('#install-steps'),platform==='ios'?/Safari/:/⋮/);await page.click('#install-done');
  await page.click('#phone-more');await page.click('#phone-install');await page.click('#install-guide [data-close]');
  await page.setViewportSize({width:844,height:390});
  await page.click('#phone-more');await page.click('#phone-install');
  assert.ok(await page.isVisible('#install-guide[open]'));await page.click('#install-done');
  await page.setViewportSize({width:390,height:844});
  if(platform==='android'){
    await page.evaluate(()=>{
      window.installClicks=0;
      const event=new Event('beforeinstallprompt',{cancelable:true});
      event.prompt=async()=>{window.installClicks++;};event.userChoice=Promise.resolve({outcome:'dismissed'});
      dispatchEvent(event);
    });
    await page.click('#phone-more');await page.click('#phone-install');
    assert.equal(await page.evaluate(()=>window.installClicks),0);
    await page.click('#native-install');assert.equal(await page.evaluate(()=>window.installClicks),1);
    assert.ok(await page.isHidden('#native-install'));await page.click('#install-done');
  }
  await page.click('#add-section');await page.fill('#list-name','Очередь');await page.click('#save-list');await page.waitForSelector('#library-dialog',{state:'hidden'});
  await page.fill('#query','テスト');
  for(const l of Object.keys(languages)){
    await language('app-language',l);assert.equal(await page.inputValue('#query'),'テスト');
    assert.ok((await page.locator('#playlist-grid').textContent()).includes('Очередь'));
    assert.equal(await page.getAttribute('#query','placeholder')==='Поиск музыки',l==='ru');
    for(const [width,height]of [[320,568],[390,844],[844,390],[667,375],[1280,800]]){
      await page.setViewportSize({width,height});const bad=await page.evaluate(()=>['html','.topbar','.player','.sidebar','.collection'].filter(s=>{const el=document.querySelector(s);return el&&el.clientWidth>0&&el.scrollWidth>el.clientWidth+2;}));
      assert.deepEqual(bad,[],l+' '+width+' '+bad);sizes++;
    }
  }
  await page.setViewportSize({width:390,height:844});await page.reload();await page.waitForFunction(()=>document.documentElement.lang==='ja' && document.querySelector('#phone-more').onclick);await page.waitForSelector('#phone-more');assert.equal(await page.locator('html').getAttribute('lang'),'ja');assert.ok(await page.isHidden('#install-hint'));
  await language('app-language','ru');await page.click('#phone-more');await page.click('#phone-install');
  if(process.env.QUVYS_SCREENSHOTS)await page.screenshot({path:process.env.QUVYS_SCREENSHOTS+'/'+platform+'.png'});
  await page.click('#install-done');await page.evaluate(()=>dispatchEvent(new Event('appinstalled')));await page.click('#phone-more');assert.ok(await page.isHidden('#phone-install'));
  await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true,configurable:true}));
  await page.evaluate(()=>localStorage.removeItem('quvys.installHint.v1'));
  await page.reload();await page.waitForFunction(()=>!!document.querySelector('#phone-more').onclick);
  assert.ok(await page.isHidden('#install-hint'));await page.click('#phone-more');assert.ok(await page.isHidden('#phone-install'));
  await page.click('#phone-options [data-close]');
  await page.fill('#query','Очередь');await page.press('#query','Enter');await page.waitForSelector('.track-row');
  await page.click('#select-many');await page.click('.track-row');
  await language('app-language','en');
  assert.deepEqual(await page.locator('#catalog h2').allTextContents(),['Artists','Albums']);
  assert.equal(await page.textContent('#track-heading'),'Tracks · Очередь');
  assert.equal(await page.textContent('#tracks-note'),'1 track · Previews available');
  assert.equal(await page.textContent('#bulk-menu'),'Actions · 1');
  assert.equal(await page.getAttribute('.row-more','aria-label'),'Actions · Очередь');
  assert.equal(await page.getAttribute('.track-row','aria-pressed'),'true');
  assert.equal(await page.textContent('.track-name'),'Очередь');
  assert.equal(await page.textContent('.artists strong'),'Library');
  assert.equal(await page.textContent('.artists small'),'Artist');
  await page.click('#phone-more');
  assert.equal((await page.textContent('[data-trigger="shuffle"]')).trim(),'Shuffle');
  await page.click('#phone-options [data-close]');
  await page.fill('#filter','nonexistent');await language('app-language','ja');
  assert.equal(await page.inputValue('#filter'),'nonexistent');
  assert.match(await page.textContent('.empty-line'),/[ぁ-んァ-ン]/);
  assert.equal(searches,1,'switching languages must not send another search');
  await page.close();
 }
 assert.deepEqual(errors,[]);console.log('Passed',sizes,'language / layout cases, iPhone & Android help, guest, menu, storage and reload');
}finally{await browser.close();}
