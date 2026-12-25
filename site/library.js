import { translate as uiText } from './i18n.js';
// Metadata and the user's own audio stay in the same IndexedDB transaction.
// A playlist never stores playback URLs, a radio cursor or account credentials.
export function metadata(track) {
  const {id,title,artist,album,art,duration,url,filename,genre,bpm} = track;
  return {id,title,artist,album,art,duration,url,filename,genre,bpm};
}

export function editLibrary(original, action) {
  const lists = original.map(list => ({...list, tracks:[...list.tracks]}));
  const find = key => {
    const list = lists.find(list => list.key === key);
    if (!list) throw Error(uiText('Плейлист уже изменён в другом окне. Открой его заново.'));
    return list;
  };
  const {type, key, from, before} = action;
  const title = action.title?.trim();
  if (['create','rename'].includes(type)) {
    if (!title || title.length > 96) throw Error(uiText('Укажи название от 1 до 96 символов.'));
    if (lists.some(l => l.key !== key && l.title.toLowerCase() === title.toLowerCase()))
      throw Error(uiText('Такой плейлист уже есть. Выбери другое название.'));
  }
  if (type === 'delete') {
    find(key);
    return lists.filter(l => l.key !== key);
  }
  if (type === 'rename') {
    find(key).title = title;
    return lists;
  }
  if (type === 'create') lists.unshift({key, title, local:true, tracks:[]});
  const target = find(key);
  const ids = new Set();
  const tracks = (action.tracks || []).filter(t => t.id && !ids.has(t.id) && ids.add(t.id)).map(metadata);
  const remove = list => {
    const remaining = list.tracks.filter(t => !ids.has(t.id));
    if (list.tracks.length - remaining.length !== ids.size) throw Error(uiText('Состав плейлиста изменился. Повтори выбор.'));
    list.tracks = remaining;
  };
  if (type === 'remove') remove(target);
  else if (type === 'order') {
    if (ids.has(before)) return original;
    remove(target);
    const i = before ? target.tracks.findIndex(t => t.id === before) : target.tracks.length;
    if (i < 0) throw Error(uiText('Трек переместили в другом окне. Повтори действие.'));
    target.tracks.splice(i,0,...tracks);
  } else if (['create','add','move'].includes(type)) {
    const existing = new Set(target.tracks.map(t => t.id));
    if (type === 'move' && tracks.some(t => existing.has(t.id)))
      throw Error(uiText('В целевом плейлисте уже есть такой трек. Исходный плейлист сохранён.'));
    const fresh = tracks.filter(t => !existing.has(t.id));
    if (tracks.length && !fresh.length) throw Error(uiText('Эти треки уже есть в плейлисте.'));
    target.tracks.push(...fresh);
    if (type === 'move') remove(find(from));
  } else throw Error(uiText('Неизвестное действие.'));
  return lists;
}

let db;
function open() {
  return db ??= new Promise((resolve,reject) => {
    const request = indexedDB.open('quvys-library',1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('profiles');
      request.result.createObjectStore('files');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function read(store, key) {
  const database = await open();
  return new Promise((resolve,reject) => {
    const request = database.transaction(store).objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function libraryFor(scope) {
  return (await read('profiles',scope))?.lists ?? [];
}
export async function originalFile(scope, id) {
  const file = await read('files',[scope,id]);
  if (!file) throw Error(uiText('Файла уже нет на этом устройстве.'));
  return file;
}
const filesIn = lists => new Set(lists.flatMap(l => l.tracks.filter(t => t.filename).map(t => t.id)));

export async function commit(scope, action, files = []) {
  const database = await open();
  return new Promise((resolve,reject) => {
    const tx = database.transaction(['profiles','files'],'readwrite');
    const profiles = tx.objectStore('profiles'), media = tx.objectStore('files');
    const request = profiles.get(scope);
    let result, failure;
    request.onsuccess = () => {
      try {
        const {lists = [], previous = [], revision} = request.result || {};
        const undo = action.type === 'undo';
        if (undo && (!action.revision || revision !== action.revision)) throw Error(uiText('Уже есть более новые изменения.'));
        const next = undo ? previous : editLibrary(lists, action);
        result = {lists:next, previous:undo ? [] : lists, revision:crypto.randomUUID()};
        const keep = filesIn([...result.lists,...result.previous]);
        for (const id of filesIn([...lists,...previous])) if (!keep.has(id)) media.delete([scope,id]);
        for (const {id, file} of files) media.put(file,[scope,id]);
        profiles.put(result,scope);
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || Error(tx.error?.name === 'QuotaExceededError'
      ? uiText('Недостаточно места. Освободи место и повтори импорт.') : uiText('Не удалось сохранить изменения на устройстве.')));
  });
}

export function fileTrack(file) {
  if (!file.size || !/\.(mp3|flac|wav|m4a|aac|opus|ogg|oga|webm)$/i.test(file.name)) throw Error(uiText('Выбери непустые аудиофайлы: MP3, FLAC, WAV, M4A, AAC, Opus, Ogg или WebM.'));
  const name = file.name.replace(/\.[^.]+$/, '');
  const [first,...rest] = name.split(/\s+[-–—]\s+/);
  return {id:'file:'+crypto.randomUUID(), filename:file.name, artist:rest.length ? first : uiText('Мой файл'),
    title:rest.join(' — ') || name, album:uiText('На устройстве'), duration:0, art:''};
}

// A bounded, paused snapshot. Never persist access URLs or start playback on launch.
export function snapshot(queue, index, position, title) {
  if (!queue[index]) return null;
  const offset = Math.max(0,index-20);
  return {queue:queue.slice(offset,index+61).map(metadata), current:index-offset,
    position:Math.max(0,Math.floor(position || 0)), title};
}
