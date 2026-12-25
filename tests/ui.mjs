// Optional integration suite. All API responses, accounts and track metadata are
// fixtures. No external requests, player audio or real credentials are needed.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import worker from '../dist/server/index.js';
import {manualTokenUrl,legacyTokenUrl} from '../oauth.mjs';
const {chromium} = await import(process.env.QUVYS_PLAYWRIGHT || 'playwright');
const executablePath = process.env.QUVYS_BROWSER;
const output = process.env.QUVYS_SCREENSHOTS;
const browser = await chromium.launch({executablePath, args:['--mute-audio','--disable-background-networking']});
const origin = 'https://fonoteka.test';
const errors=[];
const sample=['Электрический рассвет','Горизонт','Письма из будущего','Высота','Дорога домой','Тёплый воздух','Полярная станция','Ночное движение'];
const demo = sample.map((title,i)=>({id:String(i+20),title,artist:['Контур','Лето на крыше','Северный свет'][i%3],album:'Июнь',duration:175+i,url:'https://music.yandex.ru/album/123/track/'+(20+i)}));
const sizes=[[320,568],[360,640],[375,812],[390,844],[414,896],[430,932],[520,720],[568,320],[640,360],[667,375],[670,650],[671,410],[720,460],[760,590],[768,1024],[800,600],[801,600],[820,570],[844,390],[900,700],[950,650],[1000,600],[1001,650],[1024,768],[1100,680],[1152,648],[1280,720],[1366,768],[1440,900],[1920,1080]];
async function open(desktop=false, signed=false) {
  const page=await browser.newPage({viewport:{width:1380,height:880},reducedMotion:'reduce',locale:'ru-RU',acceptDownloads:true});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>{errors.push(e.message);console.error('Script error:',e.message);});
  page.on('console',msg=>{if(msg.type()==='error' && !msg.text().includes('Failed to load resource'))errors.push(msg.text().slice(0,100));});
  if(desktop)await page.addInitScript(()=>{
    window.desktop={cancel(){},onMode(fn){window.resizePlayer=fn;},onControl(){},begin:async()=>({ready:true}),finish:async()=>({message:'Код уже использован',restart:true}),login:async()=>({message:'Нет доступа'})};
  });
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    const json=data=>route.fulfill({json:data});
    if(u.pathname==='/api/session')return json(signed ? {account:{uid:'101',name:'Александр'},owned:[]} : {account:null,owned:[]});
    if(u.pathname==='/api/playlist')return json({info:{key:'demo',title:'Летние вечера',url:'https://music.yandex.ru/'},tracks:demo});
    if(u.pathname==='/api/search')return json({tracks:demo});
    if(u.pathname.startsWith('/api/'))return json([]);
    const result=await worker.fetch(new Request(route.request().url()));
    return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});
  });
  await page.goto(origin);
  await page.waitForSelector(signed?'#wave':'#auth-dialog[open]');
  await page.evaluate(()=>document.fonts.ready);
  return page;
}
const shot=async(page,name)=>{if(output)await page.screenshot({path:join(output,name+'.png'),animations:'disabled'});};
async function measure(page,stage,dimensions=sizes) {
  const issues=[];
  for(const [width,height]of dimensions){
    await page.setViewportSize({width,height});
    const problems=await page.evaluate(stage=>{
      const q=s=>document.querySelector(s), doc=document.documentElement, list=[];
      if(doc.scrollWidth>doc.clientWidth+1)list.push('document +'+(doc.scrollWidth-doc.clientWidth));
      const box=stage==='auth'?'#auth-dialog':stage==='stage'?'#stage':'.player';
      for(const sel of [box,'.sidebar','.topbar','.wave-tools','.actions','.timeline','.playback','.track-tools','.collection','.section-top','#library-dialog','.login-sheet']){
        const el=q(sel);if(el?.offsetWidth && el.scrollWidth-el.clientWidth>2)list.push(sel+' +'+(el.scrollWidth-el.clientWidth));
      }
      for(const el of q(box).querySelectorAll('button,input,a')){
        if(!el.offsetWidth)continue;
        const r=el.getBoundingClientRect();
        if(r.left<-1||r.right>innerWidth+1||stage!=='auth'&&(r.top<-1||r.bottom>innerHeight+1))list.push('outside '+el.id);
      }
      if (stage!=='auth' && stage!=='stage' && q('#seek').getBoundingClientRect().width<48)list.push('seek');
      return list;
    },stage);
    if(problems.length)issues.push([width,height,...problems]);
  }
  console.log(stage,dimensions.length,'sizes',issues.length?JSON.stringify(issues):'ok');
  if(issues.length)errors.push(stage+' layout');
}

try {
  const page=await open(true);
  assert.equal(await page.locator('.hero .eyebrow').count(),0);
  await shot(page,'welcome');
  await page.click('#yandex-start');await page.waitForSelector('#yandex-code');
  await page.fill('#yandex-code','1234567');await page.click('#code-form button');
  await page.click('#fallback');
  assert.equal(await page.locator('#yandex-code').inputValue(),'');
  assert.equal(await page.locator('.alt-token strong').innerText(),'Не получилось войти по токену?');
  assert.ok(await page.isVisible('.alt-token #get-legacy-token'));
  assert.equal(await page.locator('#get-token').evaluate(a=>a.href),manualTokenUrl);
  await page.mouse.move(0,0);
  await shot(page,'token');await measure(page,'auth');
  await page.click('#guest');
  await page.setViewportSize({width:1280,height:800});
  const create=async name=>{await page.click('#add-section');await page.fill('#list-name',name);await page.click('#save-list');await page.waitForSelector('#library-dialog',{state:'hidden'});};
  await create('Альфа');await create('Бета');
  await page.locator('.playlist-card').filter({hasText:'Пример'}).click();
  await page.locator('.music-row').first().waitFor();
  await page.click('#select-many');
  await page.locator('.track-row').nth(0).click();await page.locator('.track-row').nth(1).click();
  const choose=label=>page.locator('#library-actions .menu-option').filter({hasText:label}).first().click();
  await page.click('#bulk-menu');await choose('Добавить в плейлист');await choose('Альфа');
  const side=title=>page.locator('.side-playlist').filter({hasText:title});
  await side('Альфа').click();await page.waitForSelector('.track-row');
  assert.equal(await page.locator('.track-row').count(),2);
  await page.locator('.track-row').first().dragTo(side('Бета'));
  await page.waitForFunction(()=>document.querySelectorAll('.track-row').length===1);
  await page.click('.undo');await page.waitForFunction(()=>document.querySelectorAll('.track-row').length===2);
  await page.locator('.row-more').first().click();await choose('Ниже');
  await page.waitForFunction(()=>document.querySelector('.track-name')?.textContent==='Горизонт');
  await page.locator('.row-more').first().click();await choose('Переместить');await choose('Бета');
  await side('Бета').click();await page.click('#list-menu');await choose('Переименовать');
  await page.fill('#list-name','Бета тест');await page.click('#save-list');await side('Бета тест').waitFor();
  await page.reload();await side('Бета тест').click();
  assert.equal(await page.locator('.track-name').first().textContent(),'Горизонт');
  await page.click('#list-menu');await choose('Удалить плейлист');await choose('Удалить');
  await side('Бета тест').waitFor({state:'detached'});
  await side('Альфа').click();
  const file=Buffer.from('non-audio fixture: round trip only');
  const picker=page.waitForEvent('filechooser');await page.click('#add-files');
  await (await picker).setFiles({name:'Артист — Файл.mp3',mimeType:'audio/mpeg',buffer:file});
  const download=page.waitForEvent('download');await page.click('.row-download');
  const item=await download;
  assert.equal(item.suggestedFilename(),'Артист — Файл.mp3');
  const {readFile} = await import('node:fs/promises');assert.deepEqual(await readFile(await item.path()),file);
  await page.locator('.row-more').first().click();await choose('Слушать дальше');
  await page.evaluate(()=>window.resizePlayer(true));
  await measure(page,'mini',[[410,136],[460,150],[520,176]]);
  await page.close();
  const site=await open();await site.click('#fallback');await site.click('#guest');await measure(site,'web');
  await site.setViewportSize({width:390,height:844});await shot(site,'web');
  // Model the extra redirect from older releases. The fragment must disappear
  // without submitting it or changing an existing sign-in.
  let submitted=false;
  site.on('request',r=>{if(r.method()==='POST')submitted=true;});
  await site.goto(origin+'/?login=expired#access_token=fixture-only&expires_in=10');
  await site.waitForSelector('#token-return');
  assert.equal(site.url(),origin+'/');
  assert.equal(await site.inputValue('#local-key'),'');
  assert.equal(submitted,false);
  await site.context().route('https://oauth.yandex.ru/**',r=>r.fulfill({contentType:'text/html',body:'<p>Fixture</p>'}));
  const popup=site.waitForEvent('popup');
  assert.equal(await site.locator('#get-legacy-token').evaluate(a=>a.href),legacyTokenUrl);
  await site.click('#get-token');
  const tab=await popup;
  assert.equal(tab.url(),manualTokenUrl);
  assert.equal(await tab.evaluate(()=>window.opener===null),true);
  await tab.close();
  assert.equal(site.url(),origin+'/');
  const oldPopup=site.waitForEvent('popup');
  await site.click('#get-legacy-token');
  const oldTab=await oldPopup;
  assert.equal(oldTab.url(),legacyTokenUrl);
  assert.equal(await oldTab.evaluate(()=>window.opener===null),true);
  await oldTab.close();
  // The old link leaves the token in the address bar. Pasting the whole
  // address must send only the token value to the server.
  const token='A'.repeat(27)+'_-';
  let posted=null;
  await site.route('**/api/token',async r=>{
    posted=JSON.parse(r.request().postData()).token;
    await r.fulfill({json:{identity:'Проверка',musicStatus:403}});
  });
  await site.fill('#local-key','https://oauth.yandex.ru/verification_code#access_token='+token+'&expires_in=3600');
  await site.click('#connect-local');
  await site.locator('#auth-error').filter({hasText:'доступа к Музыке нет'}).waitFor();
  assert.equal(posted,token);
  assert.ok(await site.locator('#auth-dialog[open] #local-key').isVisible());
  await site.click('#by-id');await site.click('#use-existing');
  assert.ok(await site.locator('#token-return').isHidden());
  await site.close();
  const signed=await open(true,true);
  await signed.evaluate(async demo=>{
    const {commit,snapshot}=await import('/library.js');
    const titles=['Утренний маршрут','Для работы','Когда стемнеет','Дальняя дорога','На повторе'];
    for (const [i,title] of titles.entries()) await commit('101',{type:'create',key:'local:'+i,title,tracks:demo.slice(i)});
    localStorage.setItem('quvys.resume.101',JSON.stringify(snapshot(demo,1,73,'Утренний маршрут')));
  },demo);
  await signed.reload();await signed.waitForSelector('.playlist-card[data-key="local:0"]');
  await signed.evaluate(()=>document.fonts.ready);
  assert.equal(await signed.locator('#now-title').textContent(),'Горизонт');
  assert.equal(await signed.locator('#seek').inputValue(),'73');
  const checkFill=async locator=>assert.ok(await locator.evaluate(input=>{
    const ratio=(input.valueAsNumber-Number(input.min))/(Number(input.max)-Number(input.min));
    return Math.abs(parseFloat(input.style.getPropertyValue('--range-ratio'))-ratio)<1e-6;
  }),'slider fill should follow value');
  await checkFill(signed.locator('#seek'));
  await checkFill(signed.locator('#volume'));
  await shot(signed,'desktop');
  await signed.locator('#volume').press('ArrowLeft');await checkFill(signed.locator('#volume'));
  await signed.click('#queue-open');
  assert.equal(await signed.locator('#panel-body [aria-current=true] strong').textContent(),'Горизонт');
  await signed.click('#desk-panel [data-close]');
  await signed.click('#equalize');
  const gain=signed.locator('#panel-body input[type=range]').first();
  await gain.press('ArrowLeft');await checkFill(gain);
  await signed.click('#panel-body .button');await checkFill(gain);
  assert.equal(await gain.inputValue(),'0');
  await signed.click('#desk-panel [data-close]');
  await signed.locator('.playlist-card[data-key="local:0"]').click();
  await signed.click('#expand-player');
  assert.equal(await signed.locator('#stage-elapsed').textContent(),'1:13');
  await signed.click('#stage-close');
  await signed.locator('#seek').press('ArrowRight');
  assert.ok(Number(await signed.locator('#seek').inputValue())>73);
  await checkFill(signed.locator('#seek'));
  await signed.locator('#now-title').evaluate(x=>x.textContent='Очень длинное название трека, '.repeat(8));
  await signed.locator('#track-heading').evaluate(x=>x.textContent='ДлинныйПлейлист'.repeat(6));
  await measure(signed,'tracks');
  await signed.click('#expand-player');await measure(signed,'stage');
  await signed.click('#stage-close');await signed.setViewportSize({width:390,height:844});
  await signed.locator('.row-more').first().click();await signed.getByText('Переместить в другой плейлист',{exact:true}).click();
  await signed.locator('#library-actions').getByText('Когда стемнеет').click();
  await signed.waitForFunction(()=>document.querySelectorAll('.track-row').length===7);
  console.log('Library, drag/drop, multi-select, download, mobile move and resume passed.');
  await signed.close();

  const cloud=await open(true,true), actions=[];
  const lists=new Map([['101/71',{key:'101/71',title:'Первый',count:1}]]);
  await cloud.route('**/api/session',r=>r.fulfill({json:{account:{uid:'101',name:'Профиль'},owned:[...lists.values()]}}));
  await cloud.route('**/api/playlist?*',r=>{
    const info=lists.get(new URL(r.request().url()).searchParams.get('key'));
    return r.fulfill({json:{info,tracks:info.count?[demo[0]]:[]}});
  });
  await cloud.route('**/api/playlists',r=>{
    const input=r.request().postDataJSON(),key='101/'+(input.kind||'72');
    actions.push(input);
    let json={key,title:input.title,count:0};
    if(input.op==='move') {
      const source=lists.get('101/'+input.source);source.count=0;
      json={...lists.get(key),count:1,source};
    }
    if(input.op==='delete'){lists.delete(key);json={deleted:true};}
    else lists.set(key,json);
    return r.fulfill({json});
  });
  await cloud.reload();await cloud.waitForSelector('.side-playlist[data-key="101/71"]');
  await cloud.click('#add-section');await cloud.fill('#list-name','Второй');
  await cloud.check('#create-cloud');await cloud.click('#save-list');
  await cloud.waitForSelector('.side-playlist[data-key="101/72"]');
  await cloud.click('#list-menu');await cloud.getByText('Переименовать в Яндексе',{exact:true}).click();
  await cloud.fill('#list-name','Новый');await cloud.click('#save-list');
  await cloud.locator('.side-playlist').filter({hasText:'Новый'}).waitFor();
  await cloud.click('.side-playlist[data-key="101/71"]');
  await cloud.locator('.track-row').first().dragTo(cloud.locator('.side-playlist[data-key="101/72"]'));
  assert.equal(actions.length,2);
  await cloud.getByText('Переместить',{exact:true}).click();
  await cloud.waitForSelector('.track-row',{state:'detached'});
  assert.deepEqual(actions[2],{op:'move',kind:'72',source:'71',tracks:[{id:'20',albumId:'123'}]});
  await cloud.click('#list-menu');await cloud.getByText('Удалить из Яндекс Музыки',{exact:true}).click();
  assert.equal(actions.length,3);
  await cloud.getByText('Удалить из аккаунта',{exact:true}).click();
  await cloud.waitForSelector('.side-playlist[data-key="101/71"]',{state:'detached'});
  assert.deepEqual(actions.map(a=>a.op),['create','rename','move','delete']);
  console.log('Cloud playlist actions and confirmations passed with fixtures.');
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
