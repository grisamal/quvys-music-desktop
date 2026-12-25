// Run with a temporary profile so no existing account is restored or modified.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
const {_electron} = await import(process.env.QUVYS_PLAYWRIGHT || 'playwright');
const profile=await mkdtemp(join(tmpdir(),'quvys-test-'));
const executablePath=process.env.QUVYS_EXECUTABLE || (await import('electron')).default;
let app;
try {
  app=await _electron.launch({executablePath,timeout:20000,args:[
    '--user-data-dir='+profile,'--mute-audio','--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    ...process.env.QUVYS_EXECUTABLE ? [] : [resolve('.')]
  ]});
  const page=await app.firstWindow({timeout:12000});
  const errors=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.waitForSelector('#auth-dialog[open]').catch(e=>{console.error(page.url(),errors);throw e;});
  assert.equal(page.url(),'quvys://desktop/');
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  assert.equal(await page.evaluate(()=>typeof window.desktop?.begin),'function');
  await page.click('#fallback');
  assert.equal(await page.locator('#local-key').getAttribute('type'),'password');
  await page.click('#guest');
  await page.click('#create-list');
  await page.fill('#list-name','Проверка приложения');
  await page.click('#save-list');
  await page.waitForSelector('.side-playlist');
  await page.reload();
  assert.equal(await page.locator('.side-playlist > span:last-child').first().innerText(),'Проверка приложения');
  await page.click('#mini');
  await page.waitForSelector('body.compact');
  await page.waitForFunction(()=>innerWidth<=550 && innerHeight<=200);
  await page.click('#mini');
  await page.waitForSelector('body:not(.compact)');
  assert.deepEqual(errors,[]);
  console.log('Electron',await app.evaluate(({app})=>app.getVersion()),'launch, login UI, IndexedDB, reload, mini player and restore passed.');
} finally {
  await app?.close();
  await rm(profile,{force:true,recursive:true});
}
