const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktop',Object.freeze({
  setLanguage:language=>ipcRenderer.send('ui-language',language),
  begin:()=>ipcRenderer.invoke('oauth-start'),
  finish:(code,save)=>ipcRenderer.invoke('oauth-code',code,save===true),
  cancel:()=>ipcRenderer.send('oauth-cancel'),
  login:(token,remember)=>ipcRenderer.invoke('sign-in',token,remember===true),
  mini:()=>ipcRenderer.invoke('mini'),
  fullscreen:()=>ipcRenderer.invoke('fullscreen'),
  onMode:fn=>ipcRenderer.on('mode',(_,value)=>fn(value)),
  onControl:fn=>ipcRenderer.on('control',(_,value)=>fn(value))
}));
