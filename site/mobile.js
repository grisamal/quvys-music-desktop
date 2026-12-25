import { $,web,preference } from './ui.js';
import { translate as tr } from './i18n.js';
export function phonePlatform(ua,points=0) {
  if (/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/i.test(ua)&&points>1))return 'ios';
  if (/Android/i.test(ua))return 'android';
  return '';
}
export function setupMobile(){
  const platform=web?phonePlatform(navigator.userAgent,navigator.maxTouchPoints):'';
  const menu=$('phone-options'),guide=$('install-guide'),hint=$('install-hint');
  const standalone=matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)');
  const dismissed='quvys.installHint.v1';let hidden=!!preference.get(dismissed),installed=false,prompt;
  document.body.classList.toggle('mobile-site',!!platform);
  function update(){
    const unavailable=!platform||installed||standalone.matches||navigator.standalone===true;
    hint.hidden=unavailable||hidden;
    $('phone-install').hidden=unavailable;
    $('native-install').hidden=unavailable||!prompt;
    if(unavailable && guide.open)guide.close();
    $('install-platform').textContent=platform==='ios'?'iPhone / iPad · Safari':'Android';
    const steps=platform==='ios'?['Открой сайт в Safari.','Нажми «Поделиться» и выбери «На экран Домой».','Нажми «Добавить».']:['Открой меню браузера ⋮.','Выбери «Добавить на главный экран» или «Установить приложение».','Подтверди установку.'];
    $('install-steps').replaceChildren(...steps.map(label=>{const li=document.createElement('li');li.textContent=tr(label);return li;}));
  }
  function dismiss(){hidden=true;preference.set(dismissed,'1');update();}
  $('hide-install').onclick=dismiss;
  $('install-done').onclick=()=>{guide.close();dismiss();};
  $('install-how').onclick=$('phone-install').onclick=()=>{if(menu.open)menu.close();update();guide.showModal();};
  $('phone-more').onclick=()=>{
    $('phone-repeat').textContent=$('repeat').title;
    for(const action of menu.querySelectorAll('[data-trigger]'))action.hidden=$(action.dataset.trigger).hidden;
    menu.showModal();
  };
  for(const action of menu.querySelectorAll('[data-trigger]'))action.onclick=()=>{menu.close();$(action.dataset.trigger).click();};
  if(platform==='android')window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();prompt=e;update();});
  $('native-install').onclick=async()=>{
    if(!prompt)return;
    const event=prompt;prompt=null;update();
    try {await event.prompt();if((await event.userChoice).outcome==='accepted'){dismiss();guide.close();}}catch{update();}
  };
  window.addEventListener('appinstalled',()=>{installed=true;prompt=null;dismiss();});
  standalone.addEventListener?.('change',update);
  document.addEventListener('quvyslanguage',update);update();
}
