// Run with a temporary profile so no existing account is restored or modified.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {manualTokenUrl,legacyTokenUrl} from '../oauth.mjs';
const {_electron} = await import(process.env.QUVYS_PLAYWRIGHT || 'playwright');
const profile=await mkdtemp(join(tmpdir(),'quvys-test-'));
const executablePath=process.env.QUVYS_EXECUTABLE || (await import('electron')).default;
// Silent 16-bit mono PCM, long enough to test the tray's ten-second steps.
const wav=Buffer.alloc(44+24*16000);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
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
  // Exercise the real Electron window-open handler without launching a browser.
  await app.evaluate(({shell})=>{
    globalThis.openedLinks=[];
    shell.openExternal=async url=>{globalThis.openedLinks.push(url);};
  });
  await page.click('#get-token');
  assert.deepEqual(await app.evaluate(()=>globalThis.openedLinks),[manualTokenUrl]);
  assert.ok(await page.locator('#auth-dialog[open] #local-key').isVisible());
  await page.click('#get-legacy-token');
  assert.deepEqual(await app.evaluate(()=>globalThis.openedLinks),[manualTokenUrl,legacyTokenUrl]);
  // The old link returns the token in the address bar. The field unwraps it
  // before passing the value to the main process.
  await app.evaluate(({ipcMain})=>{
    globalThis.signInTokens=[];
    ipcMain.removeHandler('sign-in');
    ipcMain.handle('sign-in',(_e,token)=>{globalThis.signInTokens.push(token);return {message:'Проверка токена'};});
  });
  await page.fill('#local-key','https://oauth.yandex.ru/verification_code#access_token='+'A'.repeat(27)+'_-'+'&expires_in=3600');
  await page.click('#connect-local');
  await page.locator('#auth-error').filter({hasText:'Проверка токена'}).waitFor();
  assert.deepEqual(await app.evaluate(()=>globalThis.signInTokens),['A'.repeat(27)+'_-']);
  assert.ok(await page.locator('#auth-dialog[open]').count());
  assert.equal(page.url(),'quvys://desktop/');
  await page.click('#guest');
  await page.click('#create-list');
  await page.fill('#list-name','Проверка приложения');
  await page.click('#save-list');
  await page.waitForSelector('.side-playlist');
  await page.reload();
  assert.equal(await page.locator('.side-playlist > span:last-child').first().innerText(),'Проверка приложения');
  await page.click('.side-playlist');
  const picker=page.waitForEvent('filechooser');
  await page.click('#add-files');
  await (await picker).setFiles(['Тишина','Второй'].map(title=>({name:`Тест — ${title}.wav`,mimeType:'audio/wav',buffer:wav})));
  await page.locator('.track-time').nth(1).waitFor();
  assert.equal(await page.locator('.track-time').first().textContent(),'0:24');
  const saved=join(profile,'original.wav');
  await app.evaluate(({session},path)=>{
    globalThis.downloadResult=new Promise(resolve=>{
      const timer=setTimeout(()=>resolve({state:'timeout'}),7000);
      session.defaultSession.once('will-download',(_e,item)=>{
        const name=item.getFilename();
        item.setSavePath(path);
        item.once('done',(_event,state)=>{clearTimeout(timer);resolve({name,state});});
      });
    });
  },saved);
  await page.click('.row-download');
  assert.deepEqual(await app.evaluate(()=>globalThis.downloadResult),{name:'Тест — Тишина.wav',state:'completed'});
  assert.deepEqual(await readFile(saved),wav);
  await page.click('.track-row');
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('audio')).some(a=>a.currentTime>.2&&!a.paused));
  await page.click('#play');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#now-title').textContent==='Тишина');
  assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('audio')).every(a=>a.paused)));
  await page.click('#expand-player');
  await page.fill('#stage-volume','0.32');
  assert.equal(await page.innerText('#stage .volume-percent'),'32%');
  await page.click('#stage-mute');
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('audio')].every(a=>a.muted && a.volume===.32)));
  await page.click('#stage-mute');await page.click('#stage-close');
  assert.equal(await page.inputValue('#volume'),'0.32');
  await page.click('#mini');
  await page.waitForSelector('body.compact');
  await page.waitForFunction(()=>innerWidth<=550 && innerHeight<=200);
  const playing=title=>page.waitForFunction(title=>{
    const a=document.querySelector('#audio');
    return document.querySelector('#now-title').textContent===title && !a.paused && a.currentTime>.05 && a.duration===24;
  },title);
  await page.click('#next');await playing('Второй');
  await page.click('#play');await page.fill('#seek','12');
  const pausedAt=p=>page.waitForFunction(p=>{
    const a=document.querySelector('#audio');return a.paused && !a.seeking && Math.abs(a.currentTime-p)<.1;
  },p);
  await pausedAt(12);
  const control=id=>app.evaluate(({BrowserWindow},id)=>BrowserWindow.getAllWindows()[0].webContents.send('control',id),id);
  await control('seekbackward');await pausedAt(2);
  await control('seekforward');await pausedAt(12);
  await page.click('#previous');await playing('Тишина');
  await control('next');await playing('Второй');
  await control('previous');await playing('Тишина');
  await page.click('#mini');
  await page.waitForSelector('body:not(.compact)');
  assert.deepEqual(errors,[]);
  console.log('Electron',await app.evaluate(({app})=>app.getVersion()),'launch, login UI, IndexedDB, silent WAV playback, download, resume and mini player passed.');
} finally {
  await app?.close();
  await rm(profile,{force:true,recursive:true});
}
