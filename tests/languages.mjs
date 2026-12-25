import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLanguage,trackCount,languages} from '../site/i18n.js';
import {readFile} from 'node:fs/promises';
import worker from '../dist/server/index.js';
test('language preference, system regions and fallback',()=>{
  assert.equal(resolveLanguage('pt',['ja']), 'pt');
  assert.equal(resolveLanguage('auto',['ar','fr-CA']), 'fr');
  assert.equal(resolveLanguage('__proto__',['zh-Hans']), 'zh');
  assert.equal(resolveLanguage('auto',['fi']), 'en');
  assert.equal(trackCount(22,'ru'),'22 трека');assert.equal(trackCount(2,'en'),'2 tracks');assert.equal(trackCount(3,'ja'),'3曲');
});
test('every shipped dictionary covers the source labels and preserves slots',async()=>{
  const keys=new Set();
  const html=await readFile('site/index.html','utf8');
  for (const m of html.matchAll(/>([^<>]*[А-Яа-яЁё][^<>]*)<|(?:content|placeholder|title|aria-label)="([^"]*[А-Яа-яЁё][^"]*)"/g))keys.add((m[1]||m[2]).trim());
  for (const file of ['app','collections','login','player','radio','library']) {
    const code=await readFile('site/'+file+'.js','utf8');
    for(const m of code.matchAll(/uiText\((['"])(.*?)\1/g))if(/[А-Яа-яЁё]/.test(m[2])) keys.add(m[2].trim());
  }
  const mobile=await readFile('site/mobile.js','utf8');
  for(const m of mobile.matchAll(/'([^'\n]*[А-Яа-яЁё][^'\n]*)'/g))keys.add(m[1]);
  assert.ok(keys.size>210);
  for(const lang of Object.keys(languages).filter(l=>l!=='ru')){
    const d=(await import('../site/lang-'+lang+'.js')).default;
    for(const key of keys){assert.ok(d[key]?.trim(),lang+': '+key);assert.deepEqual(d[key].match(/\{\w+\}/g)?.sort(),key.match(/\{\w+\}/g)?.sort());}
  }
});
test('home screen assets and public cache',async()=>{
  const asset=url=>worker.fetch(new Request('https://music.test/'+url));
  const manifest=await asset('manifest.webmanifest');assert.match(manifest.headers.get('content-type'),/manifest/);
  const app=await manifest.json();assert.equal(app.display,'standalone');assert.equal(app.start_url,'/');
  for(const icon of app.icons)assert.equal((await asset(icon.src.slice(1))).status,200);
  const home=await (await asset('')).text();
  const current=home.match(/src=\"\/(app\.js\?v=[a-f0-9]{12})\"/)[1];
  assert.match((await asset(current)).headers.get('cache-control'),/immutable/);
  assert.doesNotMatch((await asset('app.js?v=000000000000')).headers.get('cache-control'),/immutable/);
  assert.match((await asset('')).headers.get('cache-control'),/no-cache/);
});
