const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktop',Object.freeze({
  login:(token,remember)=>ipcRenderer.invoke('sign-in',token,remember===true),
  mini:()=>ipcRenderer.invoke('mini'),
  fullscreen:()=>ipcRenderer.invoke('fullscreen'),
  onMode:fn=>ipcRenderer.on('mode',(_,value)=>fn(value)),
  onControl:fn=>ipcRenderer.on('control',(_,value)=>fn(value))
}));
