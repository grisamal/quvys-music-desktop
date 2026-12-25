import {createOAuth, manualTokenUrl, legacyTokenUrl} from './oauth.mjs';
import {app,BrowserWindow,protocol,safeStorage,ipcMain,Menu,Tray,shell,nativeImage,session} from 'electron';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import fs from 'node:fs';
import {createClient,origin,json} from './backend.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
const icon=join(root,'assets','quvys.png');
const path=join(app.getPath('userData'),'account.bin');
let win,tray,previous;
const secure=()=>safeStorage.isEncryptionAvailable()&&(process.platform!=='linux'||!['basic_text','unknown'].includes(safeStorage.getSelectedStorageBackend()));
const vault={
  save(value){
    if(!secure())throw Error();
    fs.writeFileSync(path+'.new',safeStorage.encryptString(value),{mode:0o600});
    fs.renameSync(path+'.new',path);
  },
  erase(){for(const f of [path,path+'.new'])fs.rmSync(f,{force:true});}
};
const client=createClient(vault);
protocol.registerSchemesAsPrivileged([{scheme:'quvys',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>{win?.show();win?.focus();});
  app.whenReady().then(async()=>{
    session.defaultSession.setPermissionRequestHandler((wc,p,cb)=>cb(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    protocol.handle('quvys',async req=>{
      try{return await client.handle(req);}catch{return json({message:'Нет связи с сервисом. Попробуй ещё раз.'},502);}
    });
    const restore=async()=>{
      if(!fs.existsSync(path)||!secure())return;
      try{await client.restore(safeStorage.decryptString(fs.readFileSync(path)));}catch{}
    };
    const valid=e=>e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&e.senderFrame.url===origin+'/';
    const oauth=createOAuth(url=>shell.openExternal(url),client.connectOAuth);
    ipcMain.handle('oauth-start',e=>valid(e)?oauth.begin():null);
    ipcMain.handle('oauth-code',(e,code,save)=>valid(e)?oauth.finish(code,save):null);
    ipcMain.on('oauth-cancel',e=>{if(valid(e))oauth.cancel();});
    ipcMain.handle('sign-in',async(e,token,remember)=>{
      if(!valid(e))throw Error();
      const response=await client.connect(token,remember===true);
      return response.json();
    });
    ipcMain.handle('fullscreen',e=>{if(valid(e)&&!previous)win.setFullScreen(!win.isFullScreen());});
    function mini(){
      if(win.isFullScreen())return;
      if(previous){
        win.setAlwaysOnTop(false);win.setMinimumSize(820,570);
        win.setBounds(previous.bounds);if(previous.max)win.maximize();previous=null;
      }else{
        previous={bounds:win.getNormalBounds(),max:win.isMaximized()};
        if(previous.max)win.unmaximize();
        win.setMinimumSize(410,136);win.setSize(520,176);win.setAlwaysOnTop(true);
      }
      win.webContents.send('mode',!!previous);
    }
    ipcMain.handle('mini',e=>{if(valid(e))mini();});
    win=new BrowserWindow({title:'Quvys Music',icon,width:1280,height:840,minWidth:820,minHeight:570,backgroundColor:'#000000',show:false,
      webPreferences:{preload:join(root,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,devTools:!app.isPackaged}});
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.webContents.setWindowOpenHandler(({url})=>{
      const u=new URL(url);
      if(u.href==='https://github.com/quvys/quvys-music-desktop/blob/main/LOGIN.md'||
        u.href===manualTokenUrl||u.href===legacyTokenUrl||
        (u.protocol==='https:'&&['music.yandex.ru','lrclib.net'].includes(u.host)&&!u.username&&!u.password))shell.openExternal(u.href);
      return {action:'deny'};
    });
    win.webContents.on('before-input-event',(e,k)=>{
      if(k.type==='keyDown'&&k.key==='Escape'){
        if(previous)mini();else if(win.isFullScreen())win.setFullScreen(false);
      }
    });
    Menu.setApplicationMenu(process.platform==='darwin'?Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]):null);
    try{
      tray=new Tray(nativeImage.createFromPath(icon).resize({width:20,height:20}));
      tray.setToolTip('Quvys Music');tray.on('click',()=>win.show());
      const menus={"ru": ["Открыть", "Пауза / Продолжить", "Дальше", "Назад", "Свернуть в трей", "Выйти"], "en": ["Open", "Play / Pause", "Next", "Previous", "Minimize to tray", "Quit"], "es": ["Abrir", "Reproducir / Pausa", "Siguiente", "Anterior", "Minimizar a la bandeja", "Salir"], "fr": ["Ouvrir", "Lecture / Pause", "Suivant", "Précédent", "Réduire dans la zone de notification", "Quitter"], "de": ["Öffnen", "Wiedergabe / Pause", "Weiter", "Zurück", "In den Infobereich minimieren", "Beenden"], "pt": ["Abrir", "Reproduzir / Pausar", "Próxima", "Anterior", "Minimizar para a bandeja", "Sair"], "zh": ["打开", "播放 / 暂停", "下一首", "上一首", "最小化到托盘", "退出"], "ja": ["開く", "再生 / 一時停止", "次の曲", "前の曲", "トレイに最小化", "終了"]};
      function setTray(language){
        const [open,toggle,next,back,minimize,quit]=menus[language];
        const seconds=new Intl.NumberFormat(language,{style:'unit',unit:'second',signDisplay:'always'});
        const controls=[[toggle,'play'],[back,'previous'],[next,'next'],
          [seconds.format(-10),'seekbackward'],[seconds.format(10),'seekforward']];
        tray.setContextMenu(Menu.buildFromTemplate([{label:open,click:()=>win.show()},
          ...controls.map(([label,id])=>({label,click:()=>win.webContents.send('control',id)})),
          {label:minimize,click:()=>win.hide()},{role:'quit',label:quit}]));
      }
      setTray('ru');
      ipcMain.on('ui-language',(e,code)=>{if(valid(e)&&typeof code==='string'&&Object.hasOwn(menus,code))setTray(code);});
    }catch{}
    win.on('closed',()=>app.quit());
    win.once('ready-to-show',()=>win.show());
    await restore();await win.loadURL(origin+'/');
  });
}
