export const languages = Object.freeze({ru:'Русский',en:'English',es:'Español',fr:'Français',de:'Deutsch',pt:'Português',zh:'简体中文',ja:'日本語'});
const supported = key => Object.hasOwn(languages,key);
const key = 'quvys.language';
const browser = typeof document !== 'undefined';
export function resolveLanguage(choice, preferences) {
  if (typeof choice==='string' && supported(choice)) return choice;
  for (const pref of preferences) {
    const base=String(pref).toLowerCase().split(/[-_]/)[0];
    if (supported(base)) return base;
  }
  return 'en';
}
let selected='auto', dictionary={}, sequence=0;
export let locale='ru';
if (browser) {
  try { selected=localStorage.getItem(key)||'auto'; } catch {}
  if (!supported(selected)) selected='auto';
}
export function translate(text, params) {
  if (typeof text!=='string') return text;
  const source=text.trim();
  const result=Object.hasOwn(dictionary,source) ? text.replace(source,()=>dictionary[source]) : text;
  return params ? result.replace(/\{(\w+)\}/g,(slot,k)=>Object.hasOwn(params,k)?String(params[k]):slot) : result;
}
const counters={ru:['трек','трека','треков'],en:['track','tracks'],es:['pista','pistas'],fr:['titre','titres'],pt:['faixa','faixas'],de:['Titel','Titel'],ja:['曲'],zh:['首歌曲']};
let numbers, rules;
export function trackCount(count, language=locale) {
  const words=counters[language];
  const form=(language===locale?rules:null)?.select(count) ?? new Intl.PluralRules(language).select(count);
  const name=words[form==='one'?0:form==='few'?1:words.length-1] || words[0];
  const value=(language===locale?numbers:null)?.format(count) ?? new Intl.NumberFormat(language).format(count);
  return value+(words.length===1?'':' ')+name;
}
const bindings=[];
// Capture the original HTML once, before any account or song data is rendered.
function bindTemplate() {
  const walker=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
    const n=walker.currentNode, original=n.data;
    if (/[А-Яа-яЁё]/.test(original)) bindings.push(()=>{if(n.isConnected)n.data=translate(original);});
  }
  for (const attr of ['title','aria-label','placeholder','content','alt']) {
    for (const el of document.querySelectorAll('['+attr+']')) {
      const source=el.getAttribute(attr);
      if (!/[А-Яа-яЁё]/.test(source)) continue;
      let last=source;
      bindings.push(()=>{if(el.getAttribute(attr)===last) el.setAttribute(attr,last=translate(source));});
    }
  }
}
const controls=[];
function reflect() {
  for (const select of controls) {
    select.value=selected;
    select.options[0].textContent=translate('Как в системе')+' · '+languages[resolveLanguage('auto',[...(navigator.languages||[]),navigator.language])];
    select.setAttribute('aria-label',translate('Язык интерфейса'));
    select.parentElement.title=translate('Язык интерфейса')+' · '+languages[locale];
    select.previousElementSibling.textContent=locale.toUpperCase();
  }
}
async function apply(choice,save=false) {
  if(choice!=='auto'&&!supported(choice))choice='auto';
  const ticket=++sequence;
  const next=resolveLanguage(choice,[...(navigator.languages||[]),navigator.language]);
  const nextDict=next==='ru'?{}:(await import('./lang-'+next+'.js'+new URL(import.meta.url).search)).default;
  if(ticket!==sequence)return;
  // Only application-owned controls may be retranslated in place. Never scan names, files or lyrics.
  const reverse=new Map();
  for(const [source,value] of Object.entries(dictionary))if(!reverse.has(value))reverse.set(value,source);
  const fixed=[];
  for (const el of document.querySelectorAll('#login-note,#return-step,#paste-step,#connect-local,#guest,#yandex-start,#auth-error,#permissions,#select-many,#pick-all,#hero-title,#collection-note,#now-title,#now-artist,#stage-source,#play,#stage-play,#mute,#repeat,#wave,#like,#dislike,#stage-like,#stage-dislike,#words-play')) {
    for(const attr of ['title','aria-label']) {
      const current=el.getAttribute(attr);
      if(current)fixed.push(()=>el.setAttribute(attr,translate(reverse.get(current)??current)));
    }
    if (el.children.length || ['stage-source','now-title','now-artist'].includes(el.id) && !document.getElementById('expand-player').disabled)continue;
    const current=el.textContent;
    if(current)fixed.push(()=>{el.textContent=translate(reverse.get(current)??current);});
  }
  selected=choice;locale=next;dictionary=nextDict;
  numbers=new Intl.NumberFormat(locale);rules=new Intl.PluralRules(locale);
  document.documentElement.lang=locale==='zh'?'zh-Hans':locale;
  for (const update of [...bindings,...fixed])update();
  reflect();window.desktop?.setLanguage?.(locale);
  if(save)try{localStorage.setItem(key,choice);}catch{}
  document.dispatchEvent(new Event('quvyslanguage'));
}
if (browser) {
  bindTemplate();
  for(const select of document.querySelectorAll('.language select')) {
    select.add(new Option('Auto','auto'));
    for(const [id,name]of Object.entries(languages))select.add(new Option(name,id));
    controls.push(select);
    select.onchange=()=>apply(select.value,true).catch(()=>{reflect();window.alert(translate('Нужно подключение к интернету.'));});
  }
  try { await apply(selected); } catch { try { await apply('en'); } catch { reflect(); } }
  window.addEventListener('languagechange',()=>{if(selected==='auto')void apply('auto').catch(reflect);});
}
