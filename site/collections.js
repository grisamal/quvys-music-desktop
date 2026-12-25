import { translate as uiText } from './i18n.js';
import {$, glyph} from './ui.js';
import {commit, fileTrack, libraryFor, originalFile} from './library.js';

export function collections({state, button, text, notify, select, renderTracks, renderLibrary, setTrackHeader, filteredTracks, plural, openAdd, queueNext, requestJson}) {
  const dialog = $('library-dialog'), actions = $('library-actions');
  let entries = [], scope = '', generation = 0, saving = false, drag, fileTarget;
  const checked = new Set();
  let selecting = false;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('quvys-library-v3') : null;
  const current = () => entries.find(item => item.key === state.selected?.key);
  const cloud = item => !!state.account && item?.key?.startsWith(state.account.uid+'/') && state.owned.some(x=>x.key===item.key);
  const editable = () => current() || (cloud(state.selected) ? state.selected : null);
  const items = () => entries.map(item => ({...item,count:item.tracks.length,art:item.tracks.find(t => t.art)?.art}));
  const chosen = () => state.tracks.filter(t => checked.has(t.id));

  function bulk() {
    $('bulk').hidden = !selecting;
    $('select-many').setAttribute('aria-pressed',String(selecting));
    $('select-many').textContent = selecting ? uiText('Готово') : uiText('Выбрать');
    $('bulk-menu').textContent = uiText('Действия · ')+checked.size;
    $('bulk-menu').disabled = !checked.size;
    $('pick-all').textContent = checked.size ? uiText('Снять выбор') : uiText('Выбрать все');
  }
  function reset() { selecting = false; checked.clear(); bulk(); }
  function refresh() {
    reset();
    if (state.selected?.local) {
      const item = current();
      if (item) {
        state.selected = item;
        state.tracks = item.tracks;
        setTrackHeader(item, plural(item.tracks.length)+uiText(' · На устройстве'));
        renderTracks();
      } else {
        state.selected = null; state.tracks = []; $('tracks').hidden = true;
      }
    }
    renderLibrary();
  }
  async function load(nextScope) {
    const serial = ++generation;
    if (scope !== nextScope) {
      scope = nextScope; entries = []; dialog.close(); reset();
      if (state.selected?.local) { state.selected = null; state.tracks = []; $('tracks').hidden = true; }
    }
    try {
      const data = await libraryFor(scope);
      if (serial !== generation) return;
      entries = data; refresh();
    } catch { notify(uiText('Хранилище недоступно. Разреши хранение данных для плейлистов.')); }
  }
  if (channel) channel.onmessage = e => { if (e.data === scope) void load(scope); };
  function fail(message) {
    if (!dialog.open) return notify(message);
    const error = $('library-error'); error.textContent = message; error.hidden = false;
    error.scrollIntoView({block:'nearest'});
  }
  async function save(action, message, files, visit = false) {
    if (saving) return;
    if (!scope) return fail(uiText('Подожди, пока загрузится профиль.'));
    const account = scope;
    saving = true; dialog.setAttribute('aria-busy','true');
    try {
      const data = await commit(account, action, files);
      channel?.postMessage(account);
      if (scope !== account) return;
      ++generation;
      entries = data.lists;
      dialog.close(); refresh();
      if (visit) await select(entries.find(l => l.key === action.key));
      const undo = action.type === 'undo' ? null : () => {
        if (account === scope) void save({type:'undo',revision:data.revision},uiText('Изменение отменено'));
      };
      notify(message, undo);
    } catch (error) { fail(error.message); }
    finally { saving = false; dialog.removeAttribute('aria-busy'); }
  }
  function sheet(title, hint='') {
    $('library-title').textContent = title;
    $('library-hint').textContent = hint;
    $('library-error').hidden = true;
    actions.replaceChildren();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  function option(label, name, fn, danger=false) {
    const el = button('menu-option'+(danger ? ' danger' : ''));
    el.append(glyph(name),text('span',label));
    el.onclick = fn; actions.append(el);
    return el;
  }
  async function remote(op,item,{title,tracks,source}={}) {
    if (saving) return;
    const account=state.account;
    if(!account || (item && !cloud(item)) || (source && !cloud(source)))return fail(uiText('Выбери свой плейлист Яндекса.'));
    const ids=tracks?.map(t=>({id:t.id.split(':')[0],albumId:t.url?.match(/\/album\/(\d+)\//)?.[1] || t.id.split(':')[1]}));
    if(ids?.length>40)return fail(uiText('Выбери до 40 треков за один раз.'));
    if(ids?.some(t=>!t.albumId))return fail(uiText('В Яндекс можно добавить только треки из каталога с указанным альбомом.'));
    saving=true;dialog.setAttribute('aria-busy','true');
    const action={op,kind:item?.key.split('/')[1],title,tracks:ids,source:source?.key.split('/')[1]};
    try {
      const changed=await requestJson('/api/playlists',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)});
      if(state.account!==account)return;
      dialog.close();reset();
      if(op==='create')state.owned.unshift(changed);
      else if(op==='delete') {
        state.owned=state.owned.filter(l=>l.key!==item.key);
        if(state.selected?.key===item.key) {
          state.selectionRequest++;state.selected=null;state.tracks=[];$('tracks').hidden=true;
        }
      } else {
        state.owned=state.owned.map(l=>l.key===changed.key ? changed : l.key===changed.source?.key ? changed.source : l);
      }
      renderLibrary();
      if(op==='create')await select(changed);
      else if(state.selected && [item?.key,source?.key].includes(state.selected.key))await select(state.selected);
      notify(changed.partial ? uiText('Копия добавлена. Удаление из первого плейлиста не подтверждено — обнови его.') : uiText('Изменения сохранены в Яндекс Музыке.'));
    } catch(e) {
      if (state.account===account) fail(e.status===403?uiText('Яндекс не разрешил запись. Можно создать копию на устройстве.') : e.status && e.status<500 ? e.message : uiText('Нет подтверждения от Яндекса. Обнови коллекцию перед повтором.'));
    } finally {saving=false;dialog.removeAttribute('aria-busy');}
  }
  function cloudTransfer(tracks,source,target,move) {
    const hint=move ? uiText('Сначала добавим треки в «{target}», затем уберём из «{source}». Изменения появятся на всех устройствах.',{target:target.title,source:source.title})
      : uiText('Добавить в «{target}» на всех устройствах?',{target:target.title});
    sheet(uiText('Яндекс Музыка · ')+plural(tracks.length),hint);
    option(move?uiText('Переместить'):uiText('Добавить'),'move',()=>remote(move?'move':'add',target,{tracks,source:move?source:null}));
    option(uiText('Отмена'),'more',()=>dialog.close());
  }
  function editor(item, tracks=[], files=[], title='') {
    sheet(item ? uiText('Переименовать') : uiText('Новый плейлист'),cloud(item) ? uiText('В Яндекс Музыке на всех устройствах.') : uiText('Хранится на этом устройстве в текущем профиле.'));
    const form = document.createElement('form'), field = document.createElement('input');
    field.id = 'list-name'; field.required = true; field.maxLength = 96; field.autocomplete = 'off';
    field.value = item?.title || title; field.placeholder = uiText('Например, «В дороге»');
    const label = text('label',uiText('Название'),'field'); label.append(field);
    const submit = button('button primary'); submit.type = 'submit'; submit.id = 'save-list';
    submit.textContent = item ? uiText('Сохранить') : uiText('Создать плейлист');
    form.append(label);
    const sync=document.createElement('input');sync.type='checkbox';sync.id='create-cloud';
    if(state.account && !item && !tracks.length){
      const row=text('label','','remember');row.append(sync,uiText('Создать в Яндекс Музыке · приватный'));form.append(row);
      sync.onchange=()=>{$('library-hint').textContent=sync.checked?uiText('Будет доступен в Яндексе на всех устройствах.'):uiText('Хранится на этом устройстве в текущем профиле.');};
    }
    form.append(submit); actions.append(form);
    form.onsubmit = e => {
      e.preventDefault();
      if(sync.checked || cloud(item))return void remote(item?'rename':'create',item,{title:field.value});
      const key = item?.key || 'local:'+crypto.randomUUID();
      void save({type:item?'rename':'create', key,title:field.value,tracks},item?uiText('Название изменено'):uiText('Плейлист создан'),files,!item);
    };
    field.focus(); field.select();
  }
  function menu(item) {
    sheet(item.title,item.local ? uiText('На устройстве · ')+plural(item.tracks.length) : uiText('Яндекс Музыка'));
    if (item.local) {
      option(uiText('Добавить аудиофайлы'),'upload',()=>pickFiles(item));
      option(uiText('Переименовать'),'edit',()=>editor(item));
      option(uiText('Создать копию'),'copy',()=>editor(null,item.tracks,[],item.title+uiText(' · копия')));
      option(uiText('Удалить плейлист'),'delete',()=>{
        sheet(uiText('Удалить «{name}»?',{name:item.title}), uiText('Оригиналы на диске и треки в других плейлистах сохранятся.'));
        option(uiText('Удалить'),'delete',()=>save({type:'delete',key:item.key},uiText('Плейлист удалён')),true);
        option(uiText('Отмена'),'move',()=>dialog.close());
      },true);
    } else {
      if(cloud(item)) {
        option(uiText('Переименовать в Яндексе'),'edit',()=>editor(item));
        option(uiText('Удалить из Яндекс Музыки'),'delete',()=>{
          sheet(uiText('Удалить «{name}» из Яндекс Музыки?',{name:item.title}), uiText('Плейлист исчезнет на всех устройствах. Это действие нельзя отменить.'));
          option(uiText('Удалить из аккаунта'),'delete',()=>remote('delete',item),true);
          option(uiText('Отмена'),'move',()=>dialog.close());
        },true);
      }
      if (item.key===state.selected?.key) {
        if (state.tracks.length) option(uiText('Создать свою копию · ')+plural(state.tracks.length),'copy',()=>editor(null,state.tracks,[],item.title));
        if (!$('remove-list').hidden) option(uiText('Убрать из коллекции'),'delete',()=>{dialog.close();$('remove-list').click();},true);
      }
      option(uiText('Добавить по ссылке'),'plus',()=>{dialog.close();openAdd();});
    }
  }
  function transfer(tracks,from,target,move) {
    return save({type:move?'move':'add',key:target.key,tracks,from},move?uiText('Перенесено в «{name}»',{name:target.title}):uiText('Добавлено в «{name}»',{name:target.title}));
  }
  function destination(tracks,source,move=false,files=[]) {
    sheet(move?uiText('Переместить в…'):uiText('Добавить в плейлист'),plural(tracks.length));
    if (!move) option(uiText('Новый плейлист'),'plus',()=>editor(null,tracks,files));
    if(!move || source?.local)for (const item of entries) if (item.key !== source?.key) {
      option(item.title,'move',()=>files.length
        ? save({type:'add',key:item.key,tracks},uiText('Файлы добавлены'),files,true)
        : transfer(tracks,source?.key,item,move));
    }
    if(!tracks.some(t=>t.filename) && (!move || cloud(source)))for(const item of state.owned.filter(cloud)) {
      if(item.key!==source?.key)option(uiText('Яндекс · ')+item.title,'move',()=>cloudTransfer(tracks,source,item,move));
    }
  }
  async function download(track) {
    const account = scope;
    try {
      const file = await originalFile(account,track.id);
      if (account !== scope) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file); link.download = file.name;
      document.body.append(link); link.click(); link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      dialog.close();
    } catch (e) {fail(e.message);}
  }
  function trackMenu(tracks) {
    const source = editable(), t = tracks[0];
    if (!t) return;
    sheet(tracks.length === 1 ? t.title : plural(tracks.length), tracks.length === 1 ? t.artist : uiText('Выбрано в плейлисте'));
    option(uiText('Добавить в плейлист'),'plus',()=>destination(tracks,source));
    if (source && (source.local ? entries : state.owned.filter(cloud)).length > 1) option(uiText('Переместить в другой плейлист'),'move',()=>destination(tracks,source,true));
    option(uiText('Слушать дальше'),'queue',()=>{dialog.close();queueNext(tracks);});
    if (tracks.length === 1 && t.filename) option(uiText('Скачать оригинал'),'download',()=>download(t));
    if (tracks.length === 1 && t.url) option(uiText('Открыть в Яндекс Музыке'),'move',()=>{
      dialog.close();window.open(t.url,'_blank','noopener,noreferrer');
    });
    if (cloud(source)) option(uiText('Убрать из плейлиста Яндекса'),'delete',()=>{
      sheet(uiText('Убрать из «{name}»?',{name:source.title}),plural(tracks.length)+uiText(' · На всех устройствах в Яндексе.'));
      option(uiText('Убрать'),'delete',()=>remote('remove',source,{tracks}),true);
      option(uiText('Отмена'),'move',()=>dialog.close());
    },true);
    if (source?.local) {
      const index = source.tracks.findIndex(x=>x.id===t.id);
      if (tracks.length===1 && index>0) option(uiText('Выше'),'arrow',()=>reorder(tracks,source.tracks[index-1].id));
      if (tracks.length===1 && index<source.tracks.length-1) option(uiText('Ниже'),'arrow',()=>reorder(tracks,source.tracks[index+2]?.id)).classList.add('down');
      option(uiText('Убрать из плейлиста'),'delete',()=>save({type:'remove',key:source.key,tracks},uiText('Убрано из плейлиста')),true);
    }
  }
  function reorder(tracks,before) {
    if (current()) void save({type:'order',key:current().key,tracks,before},uiText('Порядок изменён'));
  }
  function pickFiles(target) { dialog.close(); fileTarget = target; $('files').click(); }
  function readDuration(file) {
    return new Promise(resolve=>{
      const audio=document.createElement('audio'), url=URL.createObjectURL(file);
      audio.muted=true;audio.preload='metadata';
      const done=()=>{
        clearTimeout(timeout);
        const length=audio.duration;
        audio.onloadedmetadata=audio.onerror=null;
        audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url);
        resolve(Number.isFinite(length) ? length : 0);
      };
      const timeout=setTimeout(done,2500);
      audio.onloadedmetadata=audio.onerror=done;
      audio.src=url;
    });
  }
  async function importFiles(input,target) {
    try {
      const account=scope;
      const files = Array.from(input);
      if (!files.length) return;
      const tracks = files.map(fileTrack);
      if (files.length>6) notify(uiText('Читаем файлы: ')+files.length+'…');
      for (let start=0; start<files.length; start+=6) {
        await Promise.all(files.slice(start,start+6).map(async (file,i)=>{
          tracks[start+i].duration=await readDuration(file);
        }));
        if(account!==scope)return;
      }
      const records = files.map((file,i)=>({file,id:tracks[i].id}));
      if (target) void save({type:'add',key:target.key,tracks},uiText('Добавлено: ')+plural(files.length),records);
      else if (!entries.length) editor(null,tracks,records,uiText('Мои файлы'));
      else destination(tracks,null,false,records);
    } catch (e) {fail(e.message);}
  }
  function dropZone(el,accept,drop) {
    el.ondragover = e => {
      if (!accept(e)) return;
      e.preventDefault(); e.stopPropagation(); el.classList.add('drop-target');
      const sameStorage=el.closest('.music-row') || (el.dataset.key && drag?.source?.startsWith('local:')===el.dataset.key.startsWith('local:'));
      e.dataTransfer.dropEffect = drag?.source && sameStorage && !e.ctrlKey && !e.altKey ? 'move' : 'copy';
    };
    el.ondragleave = e => {if(!el.contains(e.relatedTarget))el.classList.remove('drop-target');};
    el.ondrop = e => {
      el.classList.remove('drop-target');
      if (!accept(e)) return;
      e.preventDefault();e.stopPropagation();drop(e);
    };
  }
  function card(el,item) {
    el.dataset.key = item.key;
    el.classList.toggle('writable', Boolean(item.local || cloud(item)));
    if(cloud(item)) {
      el.oncontextmenu = e => {e.preventDefault(); menu(item);};
      dropZone(el,()=>drag && drag.source!==item.key && !drag.tracks.some(t=>t.filename), e=>{
        const source = state.owned.find(l=>l.key===drag.source);
        cloudTransfer(drag.tracks,source,item,Boolean(source && !e.ctrlKey && !e.altKey));
      });
      return;
    }
    if (!item.local) return;
    el.oncontextmenu = e => {e.preventDefault(); menu(item);};
    dropZone(el,e=>drag ? drag.source !== item.key : e.dataTransfer.types.includes('Files'), e=>{
      if (drag) void transfer(drag.tracks,drag.source,item,Boolean(drag.source?.startsWith('local:') && !e.ctrlKey && !e.altKey));
      else importFiles(e.dataTransfer.files,item);
    });
  }
  function trackRow(li,row,track,play) {
    li.className = 'music-row';
    const toggle = () => {
      if (checked.has(track.id)) checked.delete(track.id); else checked.add(track.id);
      row.setAttribute('aria-pressed',String(checked.has(track.id)));bulk();
    };
    const tracks = () => checked.has(track.id) ? chosen() : [track];
    row.onclick = () => selecting ? toggle() : play();
    if (selecting) row.setAttribute('aria-pressed',String(checked.has(track.id)));
    li.oncontextmenu = e => {e.preventDefault();trackMenu(tracks());};
    row.draggable = true;
    row.ondragstart = e => {
      drag = {tracks:tracks(),source:editable()?.key};
      e.dataTransfer.setData('text/plain',track.title);e.dataTransfer.effectAllowed='copyMove';
      document.body.classList.add('dragging');
    };
    if (current()) dropZone(li,()=>drag?.source && drag.source === current()?.key,e=>{
      const a=li.getBoundingClientRect(), next=li.nextElementSibling?.querySelector('[data-track-id]');
      reorder(drag.tracks,e.clientY>a.top+a.height/2 ? next?.dataset.trackId : track.id);
    });
    const tool = (name, label, action) => {
      const b = button('button-icon row-'+name);
      b.append(glyph(name)); b.title = label; b.ariaLabel = label+' · '+track.title;
      b.onclick = action; li.append(b);
    };
    if (track.filename) tool('download',uiText('Скачать'),()=>download(track));
    tool('more',uiText('Действия'),()=>trackMenu(tracks()));
  }
  function endDrag() {
    drag = null;document.body.classList.remove('dragging');
    document.querySelectorAll('.drop-target').forEach(el=>el.classList.remove('drop-target'));
  }
  document.addEventListener('dragend',endDrag);
  document.addEventListener('dragover',e=>{ if(e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  document.addEventListener('drop',e=>{
    if(e.dataTransfer.files.length) {e.preventDefault();if(!document.querySelector('dialog[open]'))importFiles(e.dataTransfer.files,current());}
    endDrag();
  });
  $('pick-all').onclick=()=>{if(checked.size)checked.clear();else filteredTracks().forEach(({track})=>checked.add(track.id));bulk();renderTracks();};
  $('select-many').onclick=()=>{selecting=!selecting;checked.clear();bulk();renderTracks();};
  $('bulk-menu').onclick=()=>trackMenu(chosen());
  $('list-menu').onclick=()=>menu(state.selected);
  $('add-files').onclick=()=>pickFiles(current());
  $('files').onchange=e=>{importFiles(e.target.files,fileTarget);e.target.value='';};
  $('import-files').onclick=()=>pickFiles();
  for (const id of ['create-list','add-section']) {
    $(id).onclick=()=>editor();
    dropZone($(id),()=>Boolean(drag),()=>editor(null,drag.tracks));
  }
  return {items, load, reset, trackRow, card, menu, file:id=>originalFile(scope,id)};
}
