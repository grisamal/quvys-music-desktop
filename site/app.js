import { translate as uiText, locale as uiLanguage, trackCount, setLabel } from './i18n.js';
import { setupMobile } from './mobile.js';
import { discover, heard, learn, flushRadio } from "./radio.js";
import { animateWave } from "./visual.js";
import { configure, observePlayback } from './mood.js';
import { setupPlayer } from "./player.js";
import { setupVolume } from './volume.js';
import { setupMedia } from './media.js';
import { $, browserID, desktop, web, preference, glyph } from './ui.js';
import { collections } from './collections.js';
import { snapshot, metadata } from './library.js';
import { setupLogin } from './login.js';

// Old manual links could return a fragment to the web callback for sign-in
// by code. Discard it before restoring the session. Never log in from a URL.
const oldTokenLink = web && /(?:^#|&)access_token=/.test(location.hash);
const returnedFromLogin = new URLSearchParams(location.search).get('login');
if (oldTokenLink || returnedFromLogin) history.replaceState(null,'','/');

document.body.classList.toggle('phone-layout',!desktop);
setupMobile();
let player;
const browser = web ? browserID() : null;
$('get-app').hidden = !web;
$('mini').hidden = $('equalize').hidden = !desktop;
$('screen').hidden = !desktop && !document.fullscreenEnabled;
let audio = $("audio");
let standby = $("standby");
const currentTrack=()=>state.queue[state.current];
let preparation = null;
const demo = {
  key: "653a7ef1-2f03-2fe0-b023-a29e03228246",
  url: "https://music.yandex.ru/playlists/653a7ef1-2f03-2fe0-b023-a29e03228246",
  title: "В кроличьей норе",
  label: uiText("Пример"),
  art: "https://music-avatars.music.yandex.net/get-music-user-playlist/27701/653503978.1154.79831ru/200x200?1670935780749",
};
const state = {
  account: null, owned: [], saved: readSaved(), selected: null,
  likes: [], tracks: [], displayLimit: 80, queue: [], queueIsLikes: false,
  current: -1, selectionRequest: 0, playbackRequest: 0,
};
const library = collections({state,button,text,notify,select,renderTracks,renderLibrary,setTrackHeader,filteredTracks,plural,openAdd,queueNext,requestJson});
const openAuth = setupLogin({state,requestJson,showAccount,renderLibrary});

function readSaved() {
  try {
    const data = JSON.parse(localStorage.getItem("fonoteka-playlists") || "[]");
    return Array.isArray(data) ? data.filter((item) => item?.key && item.title && item.url) : [];
  } catch {
    return [];
  }
}

function persistSaved() {
  try {
    localStorage.setItem("fonoteka-playlists", JSON.stringify(state.saved));
  } catch {
    notify(uiText("Браузер не смог сохранить плейлист для следующего сеанса."));
  }
}

function sharedKey(value) {
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || !/^music\.yandex\.(?:ru|com|by|kz|uz|am|kg|tj|az|md|ge)$/i.test(url.hostname)) return null;
  let path = url.pathname;
  if (path === "/iframe/" && url.hash) path = url.hash.slice(1);
  const old = path.match(/^(?:\/users\/|\/?(?:iframe\/)?playlist\/)([\w.-]{1,100})(?:\/playlists)?\/(\d{1,15})(?:\/|$)/);
  if (old) return old[1] + "/" + old[2];
  return path.match(/^\/(?:iframe\/)?playlists?\/((?:ps\.)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/i)?.[1] ?? null;
}

function sessionExpired() {
  if (state.account) disconnect();
  notify(uiText("Сеанс завершён. Подключи Яндекс ещё раз."));
}

async function requestJson(path, { background = false, ...options } = {}) {
  if (browser) options.headers = {...options.headers,'X-Fonoteka-Client':browser};
  const timeout = AbortSignal.timeout(path==='/api/connect'?130000:path==='/api/playlists'?55000:25000);
  options.signal = options.signal ? AbortSignal.any([options.signal,timeout]) : timeout;
  const response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store" });
  const result = await response.json().catch(() => ({}));
  options.signal?.throwIfAborted();
  if (response.headers.get("X-Fonoteka-Session-Expired") === "1") {
    // A speculative request must never stop the track that is still playing.
    if (background) throw Object.assign(new Error(uiText("Сессия истекла")), { code: "session_expired" });
    sessionExpired();
  }
  if (!response.ok) {
    const source = result.message || "Сайт не смог загрузить данные. Попробуй ещё раз.";
    const error = new Error(uiText(source));
    error.source = source;
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  return result;
}

function api(path, query = {}, options) {
  return requestJson("/api/" + path + "?" + new URLSearchParams(query), options);
}

function sessionRequest(method) {
  return requestJson("/api/session",{method});
}

function icon(name) {
  const span = document.createElement("span");
  span.className = "icon";
  span.textContent = name;
  span.setAttribute("aria-hidden", "true");
  return span;
}

function text(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function button(className) {
  const element = document.createElement("button");
  element.className = className;
  element.type = "button";
  return element;
}

function tile(url, symbol = "album") {
  const element = document.createElement("span");
  element.className = "tile";
  element.append(icon(symbol));
  if (url) {
    const image = new Image();
    image.alt = "";
    image.loading = "lazy";
    image.decoding = 'async';
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = url;
    element.append(image);
  }
  return element;
}

function plural(count) {
  return trackCount(count);
}

function time(seconds) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

let toastTimer;
function notify(message, undo) {
  const toast = $("stage").open ? $("stage-status") : $("toast");
  $("toast").hidden = $("stage-status").hidden = true;
  toast.textContent = message;
  if (undo) {
    const action = button('undo'); action.textContent = uiText('Отменить');
    action.onclick = () => {toast.hidden=true;undo();}; toast.append(action);
  }
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, undo ? 7000 : 4200);
}

function showError(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function libraryItems() {
  const items = state.account
    ? [{ key: "likes", title: uiText("Мне нравится"), url: "https://music.yandex.ru/collection", label: uiText("Треки с лайком") }, ...state.owned, ...state.saved]
    : [demo, ...state.saved];
  const saved = Array.from(new Map(items.reverse().map((item) => [item.key, item])).values()).reverse();
  return [...library.items(), ...saved];
}

function playlistArt(item) {
  const art=tile(item.art, item.key==='likes'?'graphic_eq':'album');
  if (item.key==='likes') {
    art.classList.add('liked-cover'); art.replaceChildren($('like').querySelector('svg').cloneNode(true));
  } else {
    art.classList.add('disc','hue-'+([...item.title].reduce((sum,x)=>(sum*31+x.codePointAt(0))>>>0,0)%6));
  }
  return art;
}

function renderLibrary() {
  const items = libraryItems();
  $("library-list").replaceChildren(...items.filter((item) => item.key !== demo.key).map((item) => {
    const row = button("side-playlist");
    row.setAttribute("aria-current", String(state.selected?.key === item.key));
    row.append(playlistArt(item), text("span", item.title));
    library.card(row,item);
    row.addEventListener("click", () => void select(item));
    return row;
  }));
  $("playlist-grid").replaceChildren(...items.map((item) => {
    const row = button("playlist-card");
    row.setAttribute("aria-current", String(state.selected?.key === item.key));
    const label = item.label ?? ((item.count == null ? uiText("Плейлист") : plural(item.count)) + (item.local?uiText(' · На устройстве'):uiText(' · Яндекс')));
    const copy = text("span", "", "card-copy");
    copy.append(text("strong", item.title), text("small", label));
    row.append(playlistArt(item), copy);
    library.card(row,item);
    row.addEventListener("click", () => void select(item));
    const container = text('div','','card-shell');container.append(row);
    if (row.classList.contains('writable')) {
      const menu = button('button-icon card-more'); menu.ariaLabel=uiText('Действия · ')+item.title;
      menu.append(glyph('more')); menu.onclick=()=>library.menu(item);container.append(menu);
    }
    return container;
  }));
  $("side-hint").hidden = Boolean(state.account || state.identity || items.length>1);
  $("sync").hidden = !state.account;
  $("account-label").textContent = state.account ? state.account.name : uiText("Войти");
  $("account").title = state.account ? uiText("Отключить Яндекс") : uiText("Подключить Музыку");
  $("account").ariaLabel = state.account ? state.account.name + uiText(" · Отключить Яндекс") : uiText("Подключить Музыку");
  if (state.identity) {
    $("account-label").textContent=state.identity;
    $("account").title=$("account").ariaLabel=uiText("Выйти из Яндекс ID");
  }
  $("permissions").hidden=!(state.identity && state.musicStatus===403);
  $("permissions").textContent=uiText("Другой способ входа");
  $("hero-title").hidden = $("hero-description").hidden = $("hero-action").hidden = !!state.account;
  $("discover").hidden = $("tune").hidden = $("wave").hidden = !state.account;
  $("hero-title").textContent = uiText("Моя волна");
  $("hero-description").textContent = uiText("Войди, чтобы слушать персональные рекомендации");
  $("hero-action").className = state.account ? "button quiet" : "button primary";
  $("hero-action").replaceChildren(icon(state.account ? "queue_music" : "headphones"),
    text("span", state.account ? uiText("К плейлистам") : uiText("Подключить Яндекс")));
  if (state.identity) {
    $("hero-title").textContent=uiText("Фонотека");
    const reason={
      0:uiText("Ты вошёл без доступа к Музыке. Можно подключить её отдельно."),
      401:uiText("Музыка не приняла авторизацию приложения."),
      403:uiText("Яндекс не дал Quvys доступ к личной музыке. Здесь доступны поиск и фрагменты."),
      409:uiText("Профиль Музыки не совпадает с Яндекс ID."),
      429:uiText("Слишком много запросов. Повтори вход чуть позже."),
      502:uiText("Сервис Музыки временно недоступен. Попробуй позже.")
    }[state.musicStatus] || uiText("Не удалось подключить личную коллекцию.");
    $("hero-description").textContent=uiText("Яндекс ID подключён. ")+reason;
    $("hero-action").hidden=false;
    $("hero-action").textContent=state.musicStatus===403 ? uiText("Открыть Яндекс Музыку") : uiText("Подключить Музыку");
  }
  $("collection-note").textContent = library.items().length ? '' : uiText('Добавь свои файлы или плейлист по ссылке.');
  $("collection-note").hidden = !$("collection-note").textContent;
}

function trackSummary() {
  const item = state.selected;
  if (!item) return '';
  const count = item.key === 'likes' ? state.likes.length : state.tracks.length;
  if (item.local) return plural(count) + uiText(' · На устройстве');
  if (item.key === 'search' && !count) return uiText('По этому запросу треков нет');
  if (!count) return uiText('Пока нет доступных треков');
  return plural(count) + (state.account ? '' : uiText(' · Доступные фрагменты'));
}

function selectionTitle(item) {
  if (item.key === 'likes') return uiText('Мне нравится');
  if (item.key === 'wave') return uiText('Моя волна');
  if (item.key === 'search') return uiText('Треки · ') + item.q;
  return item.title;
}

function setTrackHeader(item, message = trackSummary) {
  item.title = selectionTitle(item);
  $("track-heading").textContent = item.title;
  setLabel($("tracks-note"), message);
  $("open-playlist").hidden = !item.url;
  if(item.url) $("open-playlist").href = item.url;
  $('add-files').hidden = !item.local;
  $('empty-list').hidden = !item.local || Boolean(item.tracks.length);
  $("remove-list").hidden = !state.saved.some((saved) => saved.key === item.key);
}

async function likesBatch(offset, likes = state.likes, options) {
  const ids = likes.slice(offset, offset + 50);
  if (!ids.length) return [];
  const rows = await api("tracks", { ids: ids.join(",") }, options);
  const byId = new Map(rows.map((item) => [item.id.split(":")[0], item]));
  return ids.map((id) => byId.get(id.split(":")[0])).filter(Boolean);
}

async function select(item, prefetched = null) {
  library.reset();
  if (!item.catalog) closeSearch(false);
  const request = ++state.selectionRequest;
  state.selected = item;
  state.tracks = [];
  state.likes = [];
  state.displayLimit = 80;
  $("filter").value = "";
  $("tracks").hidden = false;
  $("track-tools").hidden = true;
  $("more-tracks").hidden = true;
  $("track-list").replaceChildren();
  trackRows.clear();
  setTrackHeader(item, 'Загружаем треки…');
  renderLibrary();
  if (item.key !== "wave" && item.key !== "search") $("tracks").scrollIntoView({ block: "start", behavior: "instant" });
  if (item.key !== "wave" && item.key !== "search") $("track-heading").focus({ preventScroll: true });
  try {
    if (item.key === "wave") {
      const first = await moreWave(item, [], () => request === state.selectionRequest);
      if (request !== state.selectionRequest) return;
      state.tracks = first;
      setTrackHeader(item, 'Персональные рекомендации Яндекс Музыки');
      renderTracks();
      if (state.tracks.length && item.startRequest === state.playbackRequest) void playSelection(0);
      return;
    }
    if (item.local) {
      state.tracks = item.tracks;
    } else if (item.key === "likes") {
      const likes = await api("likes", { uid: state.account.uid });
      const tracks = await likesBatch(0, likes);
      if (request !== state.selectionRequest) return;
      state.likes = likes;
      state.likesOffset = Math.min(50, likes.length);
      state.tracks = tracks;
    } else {
      const data = prefetched ?? await api("playlist", { key: item.key });
      if (request !== state.selectionRequest) return;
      state.selected = { ...data.info, key: item.key };
      state.tracks = data.tracks;
    }
    setTrackHeader(state.selected);
    renderTracks();
  } catch (error) {
    if (request === state.selectionRequest) {
      setTrackHeader(item, error.source || error.message);
      if (item.key === "wave") notify(error.message);
    }
  }
}

function filteredTracks() {
  const query = $("filter").value.trim().toLocaleLowerCase(uiLanguage);
  const rows = state.tracks.map((track, index) => ({ track, index }));
  return !query ? rows : rows.filter(({ track }) =>
    (track.title + " " + track.artist + " " + track.album).toLocaleLowerCase(uiLanguage).includes(query));
}

// A track can occur more than once. Avoid scanning the entire playlist on a skip.
const trackRows = new Map();
let markedId;
function markPlaying(track) {
  if (markedId === track.id) return;
  for (const row of trackRows.get(markedId) || []) row.setAttribute('aria-current','false');
  markedId = track.id;
  for (const row of trackRows.get(markedId) || []) row.setAttribute('aria-current','true');
}

function renderTracks({append = false} = {}) {
  const list = $('track-list');
  const filtered = !!$('filter').value.trim();
  const start = append && !filtered ? list.childElementCount : 0;
  const rows = filtered ? filteredTracks() : state.tracks;
  markedId = currentTrack()?.id;
  $("track-tools").hidden = !state.tracks.length;
  if (!start) { trackRows.clear(); list.replaceChildren(); }
  list.append(...rows.slice(start, state.displayLimit).map((entry,i) => {
    const {track,index} = filtered ? entry : {track:entry,index:start+i};
    const item = document.createElement("li");
    const row = button("track-row");
    row.dataset.trackId = track.id;
    if (!trackRows.has(track.id)) trackRows.set(track.id,[]);
    trackRows.get(track.id).push(row);
    row.setAttribute("aria-current", String(markedId === track.id));
    const position = text("span", "", "track-position");
    position.append(text("span", String(index + 1), "track-num"), icon("play_arrow"));
    const copy = text("span", "");
    copy.append(text("span", track.title, "track-name"), text("small", track.artist));
    row.append(position, tile(track.art), copy, text("small", track.album, "album-name"), text("span", track.duration ? time(track.duration) : '—', "track-time"));
    item.append(row);
    library.trackRow(item,row,track,()=>playSelection(index));
    return item;
  }));
  if (!rows.length && $("filter").value.trim()) {
    $("track-list").append(text("li", uiText("В загруженных треках совпадений нет."), "empty-line"));
  }
  $("more-tracks").hidden = rows.length <= state.displayLimit &&
    !state.selected?.more && !(state.selected?.key === "likes" && state.likesOffset < state.likes.length);
}

async function expandLikes() {
  if (state.likesOffset >= state.likes.length) return;
  const offset = state.likesOffset;
  const likes = state.likes;
  const batch = await likesBatch(offset);
  if (state.likes !== likes || state.likesOffset !== offset) return;
  state.likesOffset = Math.min(offset + 50, likes.length);
  state.tracks.push(...batch);
}

function setPlayingLabel(sync = true) {
  const paused = isPaused();
  const symbol = paused ? 'play_arrow' : 'pause';
  for (const button of [$('words-play'),$('play')]) {
    if (button.firstElementChild?.textContent !== symbol) button.replaceChildren(icon(symbol));
  }
  $("play").ariaLabel = paused ? uiText("Воспроизвести") : uiText("Пауза");
  $('words-play').ariaLabel = $('play').ariaLabel;
  $("play").title = $("play").ariaLabel;
  if ($('phone-options').open) showMenuPlayer();
  if (sync) player?.controls();
}

function updateSmallCover() {
  const image=$('now-cover'), src=currentTrack()?.art;
  if (!src) { image.hidden=true; image.removeAttribute('src'); }
  else if (image.getAttribute('src')!==src) { image.hidden=false; image.src=src; }
}
$('stage').addEventListener('close',updateSmallCover);

function setPlayer(track = null) {
  scrubbing=null;
  updateActions(track);
  if ($('words').open && track?.filename) $('words').close();
  if ($("words").open && track && track.id !== wordsId) void loadWords(track);
  if (track) {
    $('now-title').textContent = track.title;
    $('now-artist').textContent = track.artist;
  } else {
    setLabel($('now-title'), 'Трек не выбран');
    setLabel($('now-artist'), 'Выбери музыку из плейлиста');
  }
  if (!$('stage').open) updateSmallCover();
  $("open-track").hidden = !track?.url;
  if (track?.url) $("open-track").href = track.url;
  $("play").disabled = !track;
  $("previous").disabled = !track;
  $("next").disabled = !track;
  $("preview-label").hidden = true;
  setPlayingLabel(false);
  player?.render();
  if ($('desk-panel').open && $('panel-body').classList.contains('queue')) renderQueue();
}

function paintRange(range) {
  const min = Number(range.min), span = Number(range.max) - min;
  range.style.setProperty('--range-ratio', span > 0 ? (range.valueAsNumber - min) / span : 0);
}

function timeline() {
  const length = Number.isFinite(audio.duration) && audio.duration>0 ? audio.duration : currentTrack()?.duration;
  const duration = Number.isFinite(length) && length>0 ? length : 0;
  const elapsed = audio.readyState ? audio.currentTime : state.resumeAt || 0;
  return {duration,position:Math.max(0,Math.min(duration,elapsed || 0))};
}

let scrubbing;
function paintSeek(range) {
  const elapsed=time(range.valueAsNumber), total=time(range.disabled ? 0 : +range.max);
  range.setAttribute('aria-valuetext',elapsed+uiText(' из ')+total);
  const [start,end]=range.parentElement.querySelectorAll('span');
  if (start.textContent!==elapsed) start.textContent=elapsed;
  if (end.textContent!==total) end.textContent=total;
  paintRange(range);
}
function setTimeline() {
  syncWords();
  const {duration,position}=timeline();
  for(const range of quickSeeks) {
    if (scrubbing===range || (range.id==='menu-seek' && !$('phone-options').open)) continue;
    if (range.disabled!==!duration) range.disabled=!duration;
    if (+range.max!==(duration||1)) range.max=duration||1;
    range.value=position;
    paintSeek(range);
  }
  player?.progress();
}

function resetAudio(element, retainedURL) {
  element.pause();
  if (element.hasAttribute("src")) {
    if(element.src.startsWith('blob:') && element.src!==retainedURL) URL.revokeObjectURL(element.src);
    element.removeAttribute("src");
    element.load();
  }
}

function cancelPreparation(retainedURL) {
  stopBlend();
  clearTimeout(preparation?.timer);
  clearTimeout(preparation?.retryTimer);
  preparation?.controller.abort();
  preparation = null;
  resetAudio(standby,retainedURL);
}

async function streamFor(track, full, options) {
  if (track.filename) {
    const file = await library.file(track.id);
    options?.signal?.throwIfAborted();
    return {url:URL.createObjectURL(file),preview:false};
  }
  const result = await api("audio", full ? { id: track.id, full: 1 } : { id: track.id }, options);
  if (full && result.preview) throw new Error(uiText("Яндекс выдал только фрагмент. Повтори запрос или открой трек в Яндекс Музыке."));
  if (!result.url) throw new Error(uiText("Не удалось получить ссылку на трек."));
  return result;
}

function moreWave(wave, queue, valid, options) {
  const account = state.account;
  return discover({
    wave, queue, uid: account?.uid, disliked: ratings.dislikes, liked:ratings.likes,
    fetchPage: query => api("wave", query, options),
    valid: () => account === state.account && !options?.signal?.aborted && valid()
  });
}

async function ensureQueued(index, options) {
  const queue = state.queue;
  if (state.wave && !queue[index]) {
    const wave = state.wave;
    const valid = () => queue === state.queue && wave === state.wave && !queue[index];
    if (!wave.pending || wave.pending.queue !== queue || wave.pending.signal?.aborted) {
      const job = { queue, signal:options?.signal };
      wave.pending = job;
      job.done = moreWave(wave, queue, valid, options).then(rows => {
        if (!valid() || !rows.length) return;
        queue.push(...rows);
        if (state.selected === wave) {
          state.tracks = [...queue];
          renderTracks({append:true});
        }
        player?.upNext();
      }).finally(() => { if (wave.pending === job) wave.pending = null; });
    }
    await wave.pending.done;
    return;
  }
  while (!queue[index] && state.queueIsLikes && state.queueOffset < state.queueLikes.length) {
    const offset = state.queueOffset;
    const batch = await likesBatch(offset, state.queueLikes, options);
    if (queue !== state.queue || offset !== state.queueOffset) return;
    state.queueOffset = Math.min(offset + 50, state.queueLikes.length);
    queue.push(...batch);
    player?.upNext();
  }
}

let loop=1;
function successor() {
  if(loop===2 && state.current>=0)return state.current;
  const index = state.current + 1;
  return state.wave || state.queue[index] || (state.queueIsLikes && state.queueOffset < state.queueLikes.length) ? index : 0;
}

function retryPreparation(slot) {
  if (!slot || preparation !== slot || slot.retried || slot.retryTimer) return;
  slot.retryTimer = setTimeout(() => {
    if (preparation !== slot || audio.ended) return;
    cancelPreparation();
    prepareNext(true);
  }, 1500);
}

// Only the immediate successor is buffered. Reuse an in-flight lookup
// if the listener presses Next before the URL arrives.
function prepareNext(retried = false) {
  if(loop===0 && successor()===0 && !state.wave)return;
  if (preparation || audio.paused || state.current < 0) return;
  if (!state.queue.length) return;
  const index = successor();
  const slot = { index, retried, attempts: retried ? 1 : 0, controller: new AbortController(), result: null, pending: null };
  preparation = slot;
  const options = { background: true, signal: slot.controller.signal };
  slot.pending = (async () => {
    slot.timer = setTimeout(() => slot.controller.abort(), 10000);
    try {
      slot.queued = ensureQueued(index, options);
      await slot.queued;
      if (preparation !== slot || !state.queue[index]) return;
      slot.attempts++;
      slot.stream = streamFor(state.queue[index], Boolean(state.account), options);
      const result = await slot.stream;
      if (preparation !== slot) return;
      slot.result = result;
      standby.src = result.url;
      standby.load();
    } catch (error) {
      if (preparation !== slot) return;
      if (error.code === "no_fresh_tracks") {
        slot.exhausted = error.message;
        return;
      }
      slot.expired = error.code === "session_expired";
      if (!slot.expired && (!error.status || error.status >= 500 || error.status === 429)) retryPreparation(slot);
    } finally {
      clearTimeout(slot.timer);
      slot.pending = null;
    }
  })();
}

function swapPlayers() {
  stopBlend(false);
  const old = audio;
  old.pause();
  if (standby.volume !== old.volume) standby.volume = old.volume;
  if (standby.muted !== old.muted) standby.muted = old.muted;
  standby.playbackRate = old.playbackRate;
  old.id = "standby";
  standby.id = "audio";
  audio = standby;
  standby = old;
}

const maxRetries = 3;
let active = null;

function clearAttempt() {
  if (!active) return;
  clearTimeout(active.timer);
  active.controller.abort();
  active = null;
}

function watch(attempt) {
  clearTimeout(attempt.timer);
  attempt.timer = setTimeout(() => failed(attempt), 12000);
}

function failed(attempt) {
  if (!attempt || active !== attempt || attempt.request !== state.playbackRequest) return;
  const { index, retry, skipped, request } = attempt;
  const position = Math.max(attempt.position, audio.currentTime || 0);
  clearAttempt();
  cancelPreparation();
  resetAudio(audio);
  setPlayingLabel();syncMedia();
  if (attempt.pauseRequested) {
    state.resumeAt=position;
    showResume(position);
    return;
  }
  if (retry < maxRetries) {
    setLabel($('now-artist'), () => uiText('Повтор загрузки')+' · '+(retry+1)+' / '+maxRetries);
    setTimeout(() => {
      if (request === state.playbackRequest) void playIndex(index, null, retry + 1, skipped, position);
    }, 500 * (retry + 1));
    return;
  }
  if (state.wave ? skipped + 1 >= 5 : skipped + 1 >= state.queue.length && successor() < state.queue.length) {
    $("now-artist").textContent = state.queue[index].artist;
    notify(uiText("Не удалось загрузить ни один трек. Проверь подключение и нажми воспроизведение."));
    return;
  }
  notify(uiText("Не удалось загрузить трек. Переходим к следующему."));
  void next(false, skipped + 1);
}

async function playIndex(index, prepared = null, retry = 0, skipped = 0, position = 0, loading = null) {
  const track = state.queue[index];
  if (!track) return;
  cancelQueueSave();
  state.resumeAt = position;
  clearAttempt();
  const request = ++state.playbackRequest;
  if (!retry || listening?.track !== track) finishListening("skip");
  const attempt = { request, index, retry, skipped, position, loading:!prepared, pauseRequested:false,
    controller: loading?.controller ?? new AbortController() };
  active = attempt;
  watch(attempt);
  state.current = index;
  if (prepared) {
    preparation = null;
    swapPlayers();
  } else {
    cancelPreparation();
    resetAudio(audio);
  }
  try {
    let result = prepared;
    if (!result) {
      const stream = loading?.stream ?? streamFor(track, Boolean(state.account), { signal: attempt.controller.signal });
      setPlayer(track);
      setLabel($('now-artist'), 'Загружаем аудио…');
      setTimeline();
      syncMedia();
      markPlaying(track);
      result = await stream;
      if (active !== attempt || state.playbackRequest !== request) return;
      attempt.loading = false;
      audio.src = result.url;
      // A seek from the lock screen may have arrived during the URL lookup.
      if (attempt.position > 0) audio.currentTime = attempt.position;
    }
    // With a buffered successor, play in the ended event itself, before UI
    // work or any network round trip. Some browsers grant playback per element.
    if (attempt.pauseRequested) clearTimeout(attempt.timer);
    const started = attempt.pauseRequested ? null : audio.play();
    if (prepared) {
      resetAudio(standby);
      setPlayer(track);
      setTimeline();
      markPlaying(track);
    }
    $("preview-label").hidden = !result.preview;
    if (result.preview) setLabel($('now-artist'), () => [track.artist, uiText('Фрагмент')].filter(Boolean).join(' · '));
    else $('now-artist').textContent = track.artist;
    syncMedia();
    await started;
  } catch (error) {
    if (active !== attempt || state.playbackRequest !== request) return;
    if (error.name==='AbortError' && audio.paused && !attempt.loading) return;
    if (loading && error.code === 'session_expired') return sessionExpired();
    if (prepared) {
      // Reuse the previously playing element on a per-element autoplay block.
      if (error.name !== "NotAllowedError") return failed(attempt);
      swapPlayers();
      cancelPreparation(prepared.url);
      audio.src = prepared.url;
      try {
        await audio.play();
        return;
      } catch (retryError) {
        if (active !== attempt || state.playbackRequest !== request) return;
        if (retryError.name==='AbortError' && audio.paused) return;
        error = retryError;
      }
    }
    if (error.name !== "NotAllowedError") return failed(attempt);
    clearTimeout(attempt.timer);
    setPlayingLabel();syncMedia();
    $("now-artist").textContent = track.artist;
    notify(uiText("Нажми кнопку воспроизведения в плеере."));
  }
}

function playSelection(index) {
  state.resumeAt = 0;
  state.queueTitle = state.selected?.title;
  state.queueSource = ['likes','wave','search'].includes(state.selected?.key)
    ? {key:state.selected.key, q:state.selected.q} : null;
  state.queue = [...state.tracks];
  state.wave = state.selected?.key === "wave" ? state.selected : null;
  state.queueIsLikes = state.selected?.key === "likes";
  state.queueLikes = state.likes;
  state.queueOffset = state.likesOffset;
  return playIndex(index);
}

function queueNext(tracks) {
  if(!currentTrack()) {
    state.queue=tracks.map(metadata);state.current=0;state.queueTitle=uiText('Очередь');
    state.queueSource={key:'queue'};
    state.resumeAt=0;state.queueIsLikes=false;state.wave=null;
    setPlayer(currentTrack());setTimeline();
  } else {
    cancelPreparation();
    const ids = new Set(tracks.map(t=>t.id));
    state.queue = [...state.queue.slice(0,state.current+1),...tracks.map(metadata),
      ...state.queue.slice(state.current+1).filter(t=>!ids.has(t.id))];
    if (state.wave && state.selected===state.wave) {state.tracks=[...state.queue];renderTracks();}
    player?.upNext();prepareNext();
  }
  rememberQueue(true);notify(uiText('В очереди: ')+plural(tracks.length));
}

let profileScope = '', lastSave = 0, saveTimer;
function cancelQueueSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
}
function rememberQueue(force=false) {
  if (force) cancelQueueSave();
  if (!profileScope || !currentTrack() || (!force && (saveTimer || Date.now()-lastSave<5000))) return;
  lastSave=Date.now();
  const position=audio.ended ? 0 : timeline().position;
  preference.set('quvys.resume.'+profileScope,JSON.stringify(snapshot(state.queue,state.current,position,state.queueTitle)));
}
function profileChanged() {
  const scope = String(state.account?.uid || 'guest');
  if(scope===profileScope)return;
  flushRadio();
  rememberQueue(true);
  profileScope=scope;
  if(state.queue.length) {
    state.playbackRequest++;clearAttempt();cancelPreparation();resetAudio(audio);
    state.current=-1;state.queue=[];state.wave=null;state.queueIsLikes=false;state.queueSource=null;
    listening=null;state.resumeAt=0;setPlayer();setTimeline();syncMedia();
  }
  void library.load(scope);
  try {settings=JSON.parse(preference.get('radio-settings.'+scope,preference.get('radio-settings','{}')));} catch {settings={};}
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) settings = {};
  drawSettings();
  try {
    const saved=JSON.parse(preference.get('quvys.resume.'+scope,'null'));
    if(!Array.isArray(saved?.queue)||!saved.queue[saved.current]?.id)return;
    state.queue=saved.queue;state.current=saved.current;state.queueTitle=saved.title;
    state.resumeAt=saved.position || 0;
    setPlayer(currentTrack());
    setTimeline();
    if (state.resumeAt) showResume(state.resumeAt);
  } catch { /* Invalid or expired local snapshot. */ }
}
function savePlayback() { rememberQueue(true); flushRadio(); }
window.addEventListener('pagehide',savePlayback);
document.addEventListener('visibilitychange',()=>{if(document.hidden)savePlayback();syncMedia();});

async function next(automatic = false, skipped = 0) {
  if(automatic && loop===0 && successor()===0 && !state.wave)return;

  if (!state.queue.length) return;
  const request = state.playbackRequest;
  const index = loop === 2 && (!automatic || skipped)
    ? (state.wave || state.queue[state.current+1] || (state.queueIsLikes && state.queueOffset < state.queueLikes.length) ? state.current+1 : 0)
    : successor();
  let slot = preparation;
  if (slot && !automatic && slot.index !== index) {
    // A manual skip overrides the repeat-one preload, even at the end of a song.
    cancelPreparation();
    slot = null;
  }
  // Manual navigation should change the cover and title on this gesture,
  // even if the background URL lookup is slow. Transfer the same request and
  // its cancellation controller to the foreground player, never fetch twice.
  if (!automatic && !skipped && slot?.pending) {
    // At the end of a wave, wait only for track metadata. prepareNext handles
    // any rejection and records whether the station or session ended.
    if (!slot.stream) await slot.queued.catch(() => {});
    if (request !== state.playbackRequest || preparation !== slot) return;
    if (slot.pending && slot.stream) {
      clearTimeout(slot.timer);
      preparation = null;
      return playIndex(index, null, slot.attempts - 1, 0, 0, slot);
    }
  }
  if (slot?.pending) {
    await slot.pending;
    if (slot !== preparation) return;
  }
  if (request !== state.playbackRequest || (automatic && !audio.ended)) return;
  if (slot && slot === preparation && slot.index === index) {
    if (slot.expired) return sessionExpired();
    if (slot.exhausted) {
      cancelPreparation();
      notify(slot.exhausted);
      return;
    }
    if (slot.result && !standby.error) return playIndex(index, slot.result, slot.attempts - 1, skipped);
  }
  if (!state.queue[index]) {
    try {
      await ensureQueued(index);
    } catch (error) {
      if (request === state.playbackRequest) notify(error.message);
      return;
    }
    if (request !== state.playbackRequest || (automatic && !audio.ended)) return;
  }
  if (state.queue[index]) return playIndex(index, null, slot?.index === index ? slot.attempts : 0, skipped);
  if (!state.wave && state.queue.length) return playIndex(0, null, 0, skipped);
}

function previous() {
  if (state.current > 0) return playIndex(state.current - 1);
  seekTo(0);
}

function isPaused() {
  return active?.loading ? active.pauseRequested : audio.paused;
}
async function toggle() {
  if (active?.loading) {
    // Keep the lookup, but honour a pause before it can start the new source.
    active.pauseRequested=!active.pauseRequested;
    setPlayingLabel();syncMedia();
    if (active.pauseRequested) rememberQueue(true);
  } else if (!audio.paused) audio.pause();
  else if (!audio.src) await playIndex(state.current,null,0,0,state.resumeAt || 0);
  else {
    const request=state.playbackRequest;
    if (active) active.pauseRequested=false;
    try {
      await audio.play();
    } catch (error) {
      if (request!==state.playbackRequest || error.name==='AbortError') return;
      await playIndex(state.current);
    }
  }
}

function showAccount(profile) {
  cancelPreparation();
  state.account = profile.account;
  state.identity = null;
  state.musicStatus = null;
  profileChanged();
  state.ratingsReady = loadRatings();
  state.owned = profile.owned;
  if (profile.libraryStatus) notify(uiText("Не удалось загрузить плейлисты. Нажми «Обновить коллекцию»."));
  renderLibrary();
  prepareNext();
}

function setAuthBusy(busy) {
  $("account").disabled = busy;
  $("hero-action").disabled = busy;
}

async function restoreAccount() {
  setAuthBusy(true);
  const reason=oldTokenLink ? null : returnedFromLogin;
  const messages={expired:uiText("Время входа истекло. Попробуй ещё раз."),failed:uiText("Не удалось завершить вход через Яндекс ID."),cancelled:uiText("Вход отменён."),busy:uiText("Сервис занят. Повтори вход позже."),setup:uiText("Вход пока не настроен."),profile:uiText("Вход выполнен. Яндекс не предоставил доступ к личной музыке.")};
  try {
    const profile=await sessionRequest("GET");
    state.identity=profile.identity || null;
    state.musicStatus=profile.musicStatus;
    if (profile.account) showAccount(profile);
    else renderLibrary();
    if (reason!=="profile" && messages[reason]) notify(messages[reason]);
  } catch(error) {notify(error.message);}
  finally {setAuthBusy(false);}
}

function disconnect() {
  rememberQueue(true);
  state.selectionRequest++;
  state.playbackRequest++;
  clearAttempt();
  listening = null;
  ratings = { likes:new Set(), dislikes:new Set() };
  $("words").close();
  closeSearch(false);
  state.account = null;
  state.owned = [];
  state.selected = null;
  state.tracks = [];
  state.current = -1;
  state.wave = null;
  state.queue = [];
  state.queueIsLikes = false;
  cancelPreparation();
  resetAudio(audio);
  syncMedia();
  state.identity=null;
  $("tracks").hidden = true;
  setPlayer();
  setTimeline();
  profileChanged();
  renderLibrary();
}

function openAdd() {
  showError("add-error", "");
  $("add-dialog").showModal();
}

$('add').addEventListener('click',openAdd);
$('brand').onclick=()=>$('home').click();
$("account").addEventListener("click", async () => {
  if (!state.account && !state.identity) {
    openAuth();
    return;
  }
  if(!confirm(uiText('Выйти из Яндекс ID на этом устройстве?')))return;
  setAuthBusy(true);
  try {
    await sessionRequest("DELETE");
    disconnect();
    notify(uiText("Яндекс отключён."));
  } catch (error) {
    notify(error.message);
  } finally {
    setAuthBusy(false);
  }
});
async function startWave(restartWave = false) {
  if (!state.account) return openAuth();
  if (state.wave && !audio.ended && currentTrack() && !restartWave) return toggle();
  $("discover").disabled = $("wave").disabled = true;
  $("wave").setAttribute("aria-busy","true");
  try {
    const account=state.account;
    await Promise.race([state.ratingsReady,new Promise(resolve=>setTimeout(resolve,1200))]);
    if(state.account===account) await select({ key: "wave", title: uiText("Моя волна"), settings: {...settings}, url: "https://music.yandex.ru/", startRequest: state.playbackRequest });
  } finally {
    $("discover").disabled = $("wave").disabled = false;
    $("wave").removeAttribute("aria-busy");
  }
}
$("wave").addEventListener("click", () => void startWave());
$("permissions").addEventListener("click",openAuth);
$("hero-action").addEventListener("click", () => {
  if (state.identity && state.musicStatus===403) {
    window.open("https://music.yandex.ru/","_blank","noopener,noreferrer");
    return;
  }
  if (state.identity) return openAuth();
  if (state.account) $("collection-title").scrollIntoView({ block: "start" });
  else openAuth();
});
$("home").addEventListener("click", () => {closeSearch(true);state.selected=null;state.tracks=[];library.reset();renderLibrary();window.scrollTo({top:0});});
for (const element of document.querySelectorAll("[data-close]")) {
  element.addEventListener("click", () => element.closest("dialog").close());
}
$("add-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  showError("add-error", "");
  try {
    const key = sharedKey($("playlist-link").value);
    if (!key) throw new Error(uiText("Вставь ссылку на плейлист из Яндекс Музыки."));
    submit.disabled = true;
    const data = await api("playlist", { key });
    const item = data.info;
    if (!state.saved.some((saved) => saved.key === item.key) && !state.owned.some((owned) => owned.key === item.key)) {
      state.saved.push(item);
      persistSaved();
    }
    $("playlist-link").value = "";
    $("add-dialog").close();
    await select(item, data);
  } catch (error) {
    showError("add-error", error.message);
  } finally {
    submit.disabled = false;
  }
});
$("sync").addEventListener("click", async () => {
  const account = state.account;
  $("sync").disabled = true;
  try {
    const owned = await api("library", { uid: account.uid });
    if (state.account !== account) return;
    state.owned = owned;
    state.ratingsReady=loadRatings();
    renderLibrary();
    notify(uiText("Коллекция обновилась."));
  } catch (error) {
    notify(error.message);
  } finally {
    $("sync").disabled = false;
  }
});
$("remove-list").addEventListener("click", () => {
  state.saved = state.saved.filter((item) => item.key !== state.selected?.key);
  persistSaved();
  state.selectionRequest++;
  state.selected = null;
  state.tracks = [];
  $("tracks").hidden = true;
  renderLibrary();
});
$("filter").addEventListener("input", renderTracks);
$("more-tracks").addEventListener("click", async () => {
  $("more-tracks").disabled = true;
  try {
    if (state.selected?.more) {
      const current = state.selected;
      const data = await api("search",{q:current.q,page:current.page+1});
      if (current !== state.selected) return;
      current.page++;
      current.more = data.more;
      state.tracks.push(...data.tracks);
      setLabel($('tracks-note'), trackSummary);
    }
    if (state.selected?.key === "likes" && filteredTracks().length <= state.displayLimit) await expandLikes();
    if (state.selected) {
      state.displayLimit += 80;
      renderTracks();
    }
  } catch (error) {
    notify(error.message);
  } finally {
    $("more-tracks").disabled = false;
  }
});
$("play-all").addEventListener("click", () => {
  const row = filteredTracks()[0];
  if (row) void playSelection(row.index);
});
$("play").addEventListener("click", () => void toggle());
$("next").addEventListener("click", () => void next());
$("previous").addEventListener("click", previous);
function showResume(position) {
  const artist = currentTrack().artist;
  setLabel($('now-artist'), () => uiText('Продолжить с ')+time(position)+' · '+artist);
}

function seekTo(seconds,fast=false) {
  if (!currentTrack() || !Number.isFinite(seconds)) return;
  const {duration}=timeline();
  if (!duration && seconds!==0) return;
  const position=Math.max(0,Math.min(duration,seconds));
  if (!audio.readyState) {
    state.resumeAt=position;
    if (active) active.position=position;
    else { showResume(position); rememberQueue(true); }
  }
  if (audio.hasAttribute('src')) {
    if (fast && audio.readyState && typeof audio.fastSeek==='function') audio.fastSeek(position);
    else audio.currentTime=position;
  }
  setTimeline();syncMedia();
}
function skipBy(seconds) { seekTo(timeline().position+seconds); }
const syncMedia = setupMedia({getAudio:()=>audio,getTrack:()=>active ? currentTrack() : null,
  timeline,seekTo,skipBy,next,previous,isPaused,toggle});

function showMenuPlayer() {
  const track=currentTrack();
  $('menu-player').hidden=!track;
  if (!track) return;
  $('menu-title').textContent=track.title;
  const button=$('menu-play');
  button.ariaLabel=$('play').ariaLabel;
  button.firstElementChild.textContent=isPaused()?'play_arrow':'pause';
}
$('phone-more').addEventListener('click',()=>{showMenuPlayer();setTimeline();});
for(const id of ['previous','play','next']) $('menu-'+id).onclick=()=>$(id).click();
const quickSeeks=[$('seek'),$('menu-seek')];
for (const range of quickSeeks) {
  // Keep timeupdate from pulling the thumb back under the user's finger.
  range.oninput=()=>{scrubbing=range;paintSeek(range);};
  range.onchange=()=>{scrubbing=null;seekTo(range.valueAsNumber);};
  range.onpointercancel=range.onblur=()=>{if(scrubbing===range){scrubbing=null;setTimeline();}};
}
const closeVolume = setupVolume(() => audio, paintRange);
$("now-cover").addEventListener("error", () => { $("now-cover").hidden = true; });

for (const element of [audio, standby]) {
  element.addEventListener("error", () => {
    if (element === standby && element.error && preparation?.result) retryPreparation(preparation);
  });
  const onActive = (event, handler) => element.addEventListener(event, () => {
    if (element === audio) handler();
  });
  for (const event of ["durationchange", "timeupdate", "loadedmetadata", "emptied"]) onActive(event, setTimeline);
  for (const event of ['durationchange','loadedmetadata','playing','pause','seeked','ratechange','ended','emptied']) onActive(event,syncMedia);
  onActive('timeupdate',()=>syncMedia(true));
  for (const event of ["play", "pause", "ended"]) onActive(event, setPlayingLabel);
  onActive("seeking",()=>{ if (listening) listening.seeking=true; });
  onActive("seeked",()=>{
    if (listening) {listening.last=audio.currentTime; listening.seeking=false;}
    if (audio.paused && audio.hasAttribute('src')) rememberQueue(true);
  });
  onActive("timeupdate", countListening);
  onActive('timeupdate',()=>{if(!audio.paused)rememberQueue();});
  onActive('pause',()=>{if(audio.hasAttribute('src'))rememberQueue(true);});
  onActive("playing", () => {
    state.resumeAt = 0;
    // Coalesce snapshots during quick skips. Pause, hide and profile changes
    // still flush the current position synchronously.
    clearTimeout(saveTimer);
    saveTimer = setTimeout(()=>rememberQueue(true),350);
    startListening();
    player?.controls();
    if (active) {
      clearTimeout(active.timer);
      active.skipped = 0;
      active.position = 0;
    }
    prepareNext();
  });
  onActive("waiting", () => {
    if (active && !audio.paused && !audio.ended) watch(active);
  });
  onActive("pause", () => {
    if (active && audio.paused && !audio.error && audio.hasAttribute("src")) clearTimeout(active.timer);
  });
  onActive("error", () => {
    if (audio.error && audio.hasAttribute("src")) failed(active);
  });
  onActive("ended", () => { if (element.ended) { finishListening("trackFinished"); void next(true); } });
}
renderLibrary();

const makeChoices = () => ({
  mood:[uiText("Настроение"),{"":uiText("Любое"),active:uiText("Бодрое"),fun:uiText("Весёлое"),calm:uiText("Спокойное"),sad:uiText("Грустное")}],
  genre:[uiText("Жанр"),{"":uiText("Все"),pop:uiText("Поп"),allrock:uiText("Рок"),rap:uiText("Рэп"),electronics:uiText("Электроника"),indie:uiText("Инди"),metal:uiText("Метал"),phonkgenre:uiText("Фонк"),rusrap:uiText("Русский рэп"),techno:uiText("Техно"),house:uiText("Хаус"),kpop:"K-pop",classical:uiText("Классика"),dnb:"Drum & Bass",alternative:uiText("Альтернатива"),postpunk:uiText("Постпанк"),soul:uiText("Соул"),dance:uiText("Танцевальная")}],
  language:[uiText("Язык"),{"":uiText("Любой"),russian:uiText("Русский"),"not-russian":uiText("Иностранный"),"without-words":uiText("Без слов")}],
  mix:[uiText("Подборка"),{"":uiText("Всё"),favorite:uiText("Любимое"),discover:uiText("Незнакомое"),popular:uiText("Популярное")}]
});
let choices=makeChoices();
let settings = {};
function drawSettings() {
  const values = [];
  $("choices").replaceChildren();
  for (const [key,[title,items]] of Object.entries(choices)) {
    const group = document.createElement("fieldset");
    group.append(text("legend",title));
    if (!Object.hasOwn(items,settings[key])) settings[key]="";
    if (settings[key] && !(key === "mix" && settings[key] === "discover")) values.push(items[settings[key]]);
    for (const [value,name] of Object.entries(items)) {
      const label = text("label","");
      const radio = document.createElement("input");
      radio.type="radio"; radio.name=key; radio.value=value;
      radio.defaultChecked= !value; radio.checked= settings[key]===value;
      label.append(radio,text("span",name)); group.append(label);
    }
    $("choices").append(group);
  }
  $("discover").setAttribute("aria-pressed", String(settings.mix === "discover"));
  $("tune").lastElementChild.textContent=values.length ? values.join(" · ") : uiText("Настроить");
}
drawSettings();
$("discover").onclick = () => {
  settings.mix = settings.mix === "discover" ? "" : "discover";
  preference.set('radio-settings.'+profileScope,JSON.stringify(settings));
  drawSettings();
  void startWave(true);
};
$("tune").onclick=()=>{drawSettings();$("tuning").showModal();};
$("tune-form").onsubmit=e=>{
  e.preventDefault();
  settings=Object.fromEntries(new FormData(e.target));
  preference.set('radio-settings.'+profileScope,JSON.stringify(settings));
  $("tuning").close(); drawSettings(); void startWave(true);
};

const post = (name,body)=>api(name,{},{
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),keepalive:true
});
let ratings={likes:new Set(),dislikes:new Set()};
let ratingPending=false;
function updateActions(track=currentTrack()) {
  $("lyrics").disabled=!track || !!track.filename;
  for (const kind of ["likes","dislikes"]) {
    const el=$(kind.slice(0,-1));
    el.disabled=!track || !!track.filename || ratingPending;
    const on=!!track && ratings[kind].has(track.id.split(":")[0]);
    el.setAttribute("aria-pressed",String(on));
    el.title=kind==="likes" ? (on?uiText("Убрать из любимых"):uiText("Добавить в любимые")) : (on?uiText("Снова рекомендовать"):uiText("Не рекомендовать"));
    el.setAttribute("aria-label",el.title);
  }
}
async function loadRatings() {
  const account=state.account;
  if (!account) return;
  await Promise.all(["likes","dislikes"].map(async kind=>{
    try {
      const ids=await api(kind,{uid:account.uid},{background:true});
      if (state.account===account && !ratingPending && Array.isArray(ids)) {
        ratings[kind]=new Set(ids.map(id=>String(id).split(":")[0]));
        updateActions();
      }
    } catch { /* Playback stays available if the collection cannot be read. */ }
  }));
}
async function rate(kind) {
  if (!state.account) return openAuth();
  const account=state.account, track=currentTrack();
  if (!track || ratingPending) return;
  const id=track.id.split(":")[0], remove=ratings[kind].has(id);
  const entry=listening?.track===track ? {...listening} : null;
  ratingPending=true; updateActions();
  try {
    await post("rate",{kind,id,remove});
    if (account!==state.account) return;
    if (remove) ratings[kind].delete(id);
    else {
      ratings[kind].add(id);
      ratings[kind==="likes"?"dislikes":"likes"].delete(id);
    }
    if (entry) sendEvent((remove?"un":"") + (kind==="likes"?"like":"dislike"),entry);
    if(!remove) learn(account.uid,track,kind==='likes'?2:-3);
    if (!remove && kind==='dislikes' && state.wave && currentTrack()===track) {
      cancelPreparation();
      state.queue=state.queue.filter((t,i)=>i<=state.current || t.id.split(':')[0]!==id);
      if (state.selected===state.wave) {state.tracks=[...state.queue];renderTracks();}
      void next();
    }
    notify(remove?uiText("Отметка снята"):kind==="likes"?uiText("Добавлено в «Мне нравится»"):uiText("Яндекс больше не будет рекомендовать этот трек"));
    if (state.selected?.key==="likes") {
      const selected=state.selected;
      const ids=await api("likes",{uid:account.uid});
      const rows=await likesBatch(0,ids);
      if (selected===state.selected) {
        state.likes=ids; state.likesOffset=Math.min(50,ids.length); state.tracks=rows;
        setTrackHeader(selected); renderTracks();
      }
    }
  } catch(e) { notify(e.message); }
  finally { ratingPending=false; updateActions(); }
}
$("like").onclick=()=>void rate("likes");
$("dislike").onclick=()=>void rate("dislikes");

let listening=null, feedbackChain=Promise.resolve();
const startedWaves=new Set();
function sendEvent(event,entry) {
  if (!entry.cursor) return;
  const {cursor,id,seconds}=entry, account=state.account;
  feedbackChain=feedbackChain.then(async()=>{
    if (account!==state.account) return;
    await post("feedback",{cursor,id,event,seconds:Math.round(seconds)});
  }).catch(()=>{
    if (account && !account.warned) {
      account.warned=true;
      notify(uiText("Волна играет, но Яндекс не подтвердил обратную связь."));
    }
  });
}
function startListening() {
  const track=currentTrack();
  if (!state.wave || !track) return;
  if (!track.cursor) return;
  if (listening?.track !== track) heard(state.account?.uid, track);
  if (listening?.track===track) { listening.last=audio.currentTime; return; }
  listening={track,id:track.id,cursor:track.cursor,seconds:0,last:audio.currentTime};
  if (!startedWaves.has(track.cursor)) {
    startedWaves.add(track.cursor); sendEvent("radioStarted",listening);
  }
  sendEvent("trackStarted",listening);
}
function countListening() {
  if (!listening) return;
  const delta=audio.currentTime-listening.last;
  if (delta>0 && delta<2 && !audio.seeking && !listening.seeking) listening.seconds+=delta;
  listening.last=audio.currentTime;
}
function finishListening(event) {
  if (!listening) return;
  countListening();
  const {track,seconds}=listening;
  if (event==='trackFinished' || seconds>=Math.max(30,track.duration*.75)) learn(state.account?.uid,track,1);
  else if (event==='skip' && seconds<15) learn(state.account?.uid,track,-1);
  sendEvent(event,listening); listening=null;
}

let searchSerial=0;
function closeSearch(clear) {
  searchSerial++;
  $("results").hidden=true; $("catalog").replaceChildren();
  $("hero").hidden=document.querySelector(".collection").hidden=false;
  $("clear-search").hidden=true;
  if (clear) {
    $("query").value="";
    state.selectionRequest++;
    $("tracks").hidden=true;
  }
}
$("clear-search").onclick=()=>closeSearch(true);
$("query").onsearch=()=>{ if (!$("query").value) closeSearch(true); };
$("global").onsubmit=async e=>{
  e.preventDefault();
  const q=$("query").value.trim();
  if (!q) return closeSearch(true);
  const serial=++searchSerial;
  state.selectionRequest++;
  $("clear-search").hidden=$("results").hidden=false;
  $("hero").hidden=$("tracks").hidden=document.querySelector(".collection").hidden=true;
  $("catalog").replaceChildren(setLabel(document.createElement('p'), 'Ищем музыку…'));
  window.scrollTo({top:0});
  try {
    const data=await api("search",{q});
    if (serial!==searchSerial) return;
    $("catalog").replaceChildren();
    for (const [key,label] of [['artists','Исполнители'],['albums','Альбомы'],['playlists','Плейлисты']]) {
      if (!data[key]?.length) continue;
      const rail=text("div","","rail "+key);
      for (const item of data[key]) {
        const card=button("result-card");
        const subtitle = key === 'artists' ? setLabel(document.createElement('small'),'Исполнитель')
          : item.artist ? text('small',item.artist) : setLabel(document.createElement('small'),key==='albums'?'Альбом':'Плейлист');
        card.append(tile(item.art),text('strong',item.title),subtitle);
        card.onclick=async()=>{
          if (key==="playlists") return select({...item,catalog:true});
          const request=++state.selectionRequest;
          card.disabled=true;
          try {
            const result=await api("catalog",{type:key,id:item.id});
            if (request!==state.selectionRequest) return;
            const info={key:key+item.id,catalog:true,title:item.title,url:"https://music.yandex.ru/"+(key==="albums"?"album/":"artist/")+item.id};
            await select(info,{info,tracks:result.tracks});
          } catch(error) {notify(error.message);}
          finally {card.disabled=false;}
        };
        rail.append(card);
      }
      $("catalog").append(setLabel(document.createElement('h2'),label),rail);
    }
    const info={key:"search",q,page:0,more:data.more,catalog:true,title:uiText("Треки · ")+q,url:"https://music.yandex.ru/search?text="+encodeURIComponent(q)};
    await select(info,{info,tracks:data.tracks});
    window.scrollTo({top:0});
  } catch(error) { if (serial===searchSerial) setLabel($('catalog'), error.source || error.message); }
};

let wordsId=null, lines=[], highlighted=-1, follow=true;
function syncWords(force=false) {
  if (!$("words").open) return;
  $("words-time").textContent=time(audio.currentTime);
  const index=lines.findLastIndex(line=>line.at<=audio.currentTime+.06);
  if (!force && index===highlighted) return;
  lines[highlighted]?.el.classList.remove("current");
  highlighted=index;
  if (index<0) return;
  const el=lines[index].el;
  el.classList.add("current");
  if (follow) $("lines").scrollTo({top:el.offsetTop-$("lines").clientHeight*.4,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
}
async function loadWords(track) {
  wordsId=track.id; lines=[]; highlighted=-1; follow=true;
  $("song").textContent=track.title; $("performer").textContent=track.artist;
  setLabel($('lines'),'Ищем текст…'); $("follow").hidden=true;
  $("words-play").replaceChildren(icon(audio.paused?"play_arrow":"pause"));
  try {
    const result=await api("lyrics",{id:track.id});
    if (wordsId!==track.id) return;
    for (const row of (result.synced || "").split("\n")) {
      const value=row.replace(/\[[^\]]+\]/g,"").trim();
      if (!value) continue;
      for (const match of row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) {
        const at=Number(match[1])*60+Number(match[2]);
        const el=button("lyric"); el.textContent=value;
        el.onclick=()=>{if (Number.isFinite(audio.duration)) {audio.currentTime=Math.min(at,audio.duration);follow=true;syncWords(true);}};
        lines.push({at,el});
      }
    }
    lines.sort((a,b)=>a.at-b.at);
    $("lines").replaceChildren(...lines.map(line=>line.el));
    $("lines").scrollTop=0;
    if (!lines.length) {
      if (result.instrumental || !result.plain) setLabel($('lines'),result.instrumental?'Инструментальная композиция':'Текст недоступен');
      else $('lines').textContent = result.plain;
    }
    $("follow").hidden=!lines.length; syncWords(true);
  } catch(error) {if (wordsId===track.id) setLabel($('lines'), error.source || error.message);}
}
$("lyrics").onclick=()=>{if(currentTrack()){$("words").showModal();void loadWords(currentTrack());}};
$("words").onclose=()=>{wordsId=null;lines=[];};
$("words-play").onclick=()=>void toggle();
for (const event of ["wheel","touchstart"]) $("lines").addEventListener(event,()=>{follow=false;},{passive:true});
$("follow").onclick=()=>{follow=true;syncWords(true);};
void restoreAccount().then(()=>{
  profileChanged();
  if (oldTokenLink) {
    openAuth(true);
    $('token-return').hidden=false;
  } else if (!state.account && (!preference.get('quvys.welcome.3') || returnedFromLogin)) {
    openAuth(Boolean(returnedFromLogin));
    if(returnedFromLogin) setLabel($('auth-error'),state.identity ? 'Яндекс ID подключён. Доступ к коллекции пока не предоставлен.' : 'Вход не завершён. Попробуй другой способ.');
  }
});

player = setupPlayer({state, getAudio: () => audio, playIndex, previous, next, toggle, time, seekTo, timeline, isPaused});


window.desktop?.onControl(id=>{
  if (id==='seekbackward' || id==='seekforward') skipBy(id==='seekforward' ? 10 : -10);
  else $(id)?.click();
});
window.desktop?.onMode(on=>{
  document.body.classList.toggle('compact',on);
  if (on) { closeVolume(); $('stage').close(); }
});
$("mini").onclick=()=>window.desktop.mini();
$("screen").onclick=()=>desktop ? window.desktop.fullscreen() : (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(()=>notify(uiText('Полноэкранный режим недоступен.')));
function showRepeat(){
  $("repeat").classList.toggle('one',loop===2);
  $("repeat").setAttribute("aria-pressed",String(loop!==0));
  $("repeat").title=[uiText("Без повтора"),uiText("Повтор плейлиста"),uiText("Повтор трека")][loop];
  $('repeat').ariaLabel=$('repeat').title;
  $('phone-repeat').textContent=$('repeat').title;
}
$("repeat").onclick=()=>{
  loop=(loop+1)%3;
  showRepeat();
  notify($("repeat").title);cancelPreparation();prepareNext();
};
$("shuffle").onclick=()=>{
  if(state.queue.length<2)return notify(uiText("Сначала включи плейлист."));
  // Shuffling a radio station must never put the played prefix back in rotation.
  const order = state.wave ? state.queue.slice(state.current+1) : state.queue.filter((_,i)=>i!==state.current);
  for(let i=order.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
  if (state.wave) {
    state.queue = [...state.queue.slice(0,state.current+1), ...order];
    if (state.selected === state.wave) { state.tracks=[...state.queue]; renderTracks(); }
  } else { state.queue=[state.queue[state.current],...order];state.current=0; }
  cancelPreparation();prepareNext();rememberQueue(true);notify(uiText("Очередь перемешана."));
};
function panel(name){
  $("panel-title").textContent=name;
  $("panel-body").classList.remove('queue');
  $("panel-body").replaceChildren();
  $("desk-panel").showModal();
  return $("panel-body");
}
$("queue-open").onclick=()=>{
  panel(uiText("Очередь")).classList.add('queue');
  renderQueue();
};
function renderQueue() {
  const body = $('panel-body');
  const focus = [...body.children].indexOf(document.activeElement);
  body.replaceChildren(...state.queue.map((track,i)=>{
    const row = button('nav-button');
    const current = i === state.current;
    row.setAttribute('aria-current', String(current));
    row.append(current ? icon('play_arrow') : text('span', String(i+1)),
      text('strong',track.title), text('small',track.artist));
    row.onclick=()=>{$("desk-panel").close();void playIndex(i);};
    return row;
  }));
  if(!state.queue.length)body.textContent=uiText("Выбери трек или плейлист.");
  if (focus >= 0) body.children[focus]?.focus({preventScroll:true});
  else body.children[state.current]?.scrollIntoView({block:'center'});
}
const levels=new Map();
let blending=false;
function stopBlend(reset=true){
  if(!blending)return;
  blending=false;
  for(const node of levels.values()){
    node.gain.cancelScheduledValues(ctx.currentTime);node.gain.value=1;
  }
  if(reset){standby.pause();if(standby.readyState)standby.currentTime=0;}
}
for(const el of [audio,standby]){
  el.addEventListener("pause",()=>{if(el===audio&&!el.ended)stopBlend();});
  el.addEventListener("seeking",()=>{if(el===audio)stopBlend();});
  el.addEventListener("timeupdate",()=>{
    if(!ctx||el!==audio||blending||el.paused||el.seeking||!preparation?.result||standby.readyState<3||preference.get('fade')!=='1')return;
    const left=el.duration-el.currentTime;if(!(left>0.3&&left<2.1))return;
    blending=true;standby.volume=el.volume;standby.muted=el.muted;
    const a=levels.get(el).gain,b=levels.get(standby).gain,t=ctx.currentTime;
    a.setValueAtTime(1,t);b.setValueAtTime(0,t);
    a.linearRampToValueAtTime(0,t+left);b.linearRampToValueAtTime(1,t+left);
    standby.play().catch(()=>stopBlend());
  });
}
const bands=[['Бас',120,'lowshelf'],['Середина',980,'peaking'],['Высокие',6000,'highshelf']];
let ctx,filters=[],analyser;
function initSound(){
  if(!ctx){
    ctx=new AudioContext();
    const input=ctx.createGain();let node=input;
    filters=bands.map(([,hz,kind],i)=>{
      const filter=ctx.createBiquadFilter();filter.type=kind;filter.frequency.value=hz;
      filter.gain.value=Number(preference.get("eq"+i))||0;node.connect(filter);node=filter;return filter;
    });
    analyser=ctx.createAnalyser();configure(analyser);node.connect(analyser);analyser.connect(ctx.destination);
    for(const element of [audio,standby]){
      const stage=ctx.createGain();levels.set(element,stage);ctx.createMediaElementSource(element).connect(stage);stage.connect(input);
    }
  }
  void ctx.resume();
}
// Web and loopback use native media elements, including on mobile browsers.
if (desktop) {
  document.addEventListener('pointerdown',initSound,{once:true});
  document.addEventListener('keydown',initSound,{once:true});
}
$("equalize").onclick=()=>{
  initSound();const body=panel(uiText("Эквалайзер"));
  bands.forEach(([title],i)=>{
    const label=document.createElement("label"),range=document.createElement("input"),value=document.createElement("span");
    range.type="range";range.min=-12;range.max=12;range.value=filters[i].gain.value;
    range.oninput=()=>{
      paintRange(range);
      filters[i].gain.setTargetAtTime(range.valueAsNumber,ctx.currentTime,.025);
      value.textContent=range.value+uiText(" дБ");
      preference.set("eq"+i,range.value);
    };
    range.oninput();label.append(uiText(title),range,value);body.append(label);
  });
  const fade=document.createElement("input"),option=document.createElement("label");
  fade.type="checkbox";fade.checked=preference.get("fade")==="1";
  fade.onchange=()=>{preference.set("fade",fade.checked?"1":"0");if(!fade.checked)stopBlend();};
  option.className="remember";option.append(fade,uiText("Плавный переход между треками · 2 с"));body.append(option);
  const reset=document.createElement("button");reset.className="button quiet";reset.textContent=uiText("Сбросить");
  reset.onclick=()=>body.querySelectorAll("input[type=range]").forEach(s=>{s.value=0;s.oninput();});body.append(reset);
};
const getAnalyser=desktop ? ()=>analyser : observePlayback([audio,standby]);
animateWave($('ribbon'),()=>audio,getAnalyser,currentTrack,()=>state.wave?.settings?.mood);

document.addEventListener('quvyslanguage',()=>{
  demo.label=uiText('Пример');
  choices=makeChoices();drawSettings();renderLibrary();
  if (state.selected && !$('tracks').hidden) {
    state.selected.title = selectionTitle(state.selected);
    $('track-heading').textContent = state.selected.title;
    renderTracks();
  }
  if (state.queueSource) state.queueTitle=state.queueSource.key==='queue' ? uiText('Очередь') : selectionTitle(state.queueSource);
  showRepeat();updateActions();setPlayingLabel();
});
