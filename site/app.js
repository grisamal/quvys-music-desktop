import { discover, heard } from "./radio.js";
import { animateWave } from "./visual.js";
import { setupPlayer } from "./player.js";

let player;
const $ = (id) => document.getElementById(id);
let audio = $("audio");
let standby = $("standby");
let preparation = null;
const demo = {
  key: "653a7ef1-2f03-2fe0-b023-a29e03228246",
  url: "https://music.yandex.ru/playlists/653a7ef1-2f03-2fe0-b023-a29e03228246",
  title: "В кроличьей норе",
  label: "Пример",
  art: "https://music-avatars.music.yandex.net/get-music-user-playlist/27701/653503978.1154.79831ru/200x200?1670935780749",
};
const state = {
  account: null, owned: [], saved: readSaved(), selected: null,
  likes: [], tracks: [], displayLimit: 80, queue: [], queueIsLikes: false,
  current: -1, selectionRequest: 0, playbackRequest: 0,
};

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
    notify("Браузер не смог сохранить плейлист для следующего сеанса.");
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
  notify("Сеанс завершён. Подключи Яндекс ещё раз.");
}

async function requestJson(path, { background = false, ...options } = {}) {
  const response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store" });
  const result = await response.json().catch(() => ({}));
  options.signal?.throwIfAborted();
  if (response.headers.get("X-Fonoteka-Session-Expired") === "1") {
    // A speculative request must never stop the track that is still playing.
    if (background) throw Object.assign(new Error("Сессия истекла"), { code: "session_expired" });
    sessionExpired();
  }
  if (!response.ok) {
    const error = new Error(result.message || "Сайт не смог загрузить данные. Попробуй ещё раз.");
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
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = url;
    element.append(image);
  }
  return element;
}

function plural(count) {
  return count + " " + ({ one: "трек", few: "трека", many: "треков", other: "треков" })[new Intl.PluralRules("ru").select(count)];
}

function time(seconds) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

let toastTimer;
function notify(message) {
  const toast = $("stage").open ? $("stage-status") : $("toast");
  $("toast").hidden = $("stage-status").hidden = true;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4200);
}

function showError(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function libraryItems() {
  const items = state.account
    ? [{ key: "likes", title: "Мне нравится", url: "https://music.yandex.ru/collection", label: "Треки с лайком" }, ...state.owned, ...state.saved]
    : [demo, ...state.saved];
  return Array.from(new Map(items.reverse().map((item) => [item.key, item])).values()).reverse();
}

function renderLibrary() {
  const items = libraryItems();
  $("library-list").replaceChildren(...items.filter((item) => item.key !== demo.key).map((item) => {
    const row = button("side-playlist");
    row.setAttribute("aria-current", String(state.selected?.key === item.key));
    row.append(tile(item.art, item.key === "likes" ? "graphic_eq" : "album"), text("span", item.title));
    row.addEventListener("click", () => void select(item));
    return row;
  }));
  $("playlist-grid").replaceChildren(...items.map((item) => {
    const row = button("playlist-card");
    row.setAttribute("aria-current", String(state.selected?.key === item.key));
    const label = item.label ?? (item.count == null ? "Плейлист" : plural(item.count));
    const copy = text("span", "", "card-copy");
    copy.append(text("strong", item.title), text("small", label));
    row.append(tile(item.art, item.key === "likes" ? "graphic_eq" : "album"), copy, icon("play_arrow"));
    row.addEventListener("click", () => void select(item));
    return row;
  }));
  $("side-hint").hidden = Boolean(state.account || state.identity || state.saved.length);
  $("sync").hidden = !state.account;
  $("account-label").textContent = state.account ? state.account.name : "Подключить Музыку";
  $("account").title = state.account ? "Отключить Яндекс" : "Подключить Музыку";
  $("account").ariaLabel = state.account ? state.account.name + " · Отключить Яндекс" : "Подключить Музыку";
  if (state.identity) {
    $("account-label").textContent=state.identity;
    $("account").title=$("account").ariaLabel="Выйти из Яндекс ID";
  }
  $("permissions").hidden=!(state.identity && state.musicStatus===403);
  $("permissions").textContent="Другой способ входа";
  $("hero-title").hidden = $("hero-description").hidden = $("hero-action").hidden = !!state.account;
  $("discover").hidden = $("tune").hidden = $("wave").hidden = !state.account;
  $("hero-title").textContent = "Моя волна";
  $("hero-description").textContent = "Войди, чтобы слушать персональные рекомендации";
  $("hero-action").className = state.account ? "button quiet" : "button primary";
  $("hero-action").replaceChildren(icon(state.account ? "queue_music" : "headphones"),
    text("span", state.account ? "К плейлистам" : "Подключить Яндекс"));
  if (state.identity) {
    $("hero-title").textContent="Фонотека";
    const reason={
      0:"Ты вошёл без доступа к Музыке. Можно подключить её отдельно.",
      401:"Музыка не приняла авторизацию приложения.",
      403:"Яндекс не дал Quvys доступ к личной музыке. Здесь доступны поиск и фрагменты.",
      409:"Профиль Музыки не совпадает с Яндекс ID.",
      429:"Слишком много запросов. Повтори вход чуть позже.",
      502:"Сервис Музыки временно недоступен. Попробуй позже."
    }[state.musicStatus] || "Не удалось подключить личную коллекцию.";
    $("hero-description").textContent="Яндекс ID подключён. "+reason;
    $("hero-action").hidden=false;
    $("hero-action").textContent=state.musicStatus===403 ? "Открыть Яндекс Музыку" : "Подключить Музыку";
  }
  $("collection-note").textContent = state.account
    ? (state.owned.length ? "" : "Можешь добавить плейлист из Яндекс Музыки по ссылке.")
    : "Открой пример или добавь свой плейлист по ссылке.";
  $("collection-note").hidden = !$("collection-note").textContent;
}

function setTrackHeader(item, message) {
  $("track-heading").textContent = item.title;
  $("tracks-note").textContent = message;
  $("open-playlist").href = item.url;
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
  setTrackHeader(item, "Загружаем треки…");
  renderLibrary();
  if (item.key !== "wave" && item.key !== "search") $("tracks").scrollIntoView({ block: "start", behavior: "instant" });
  if (item.key !== "wave" && item.key !== "search") $("track-heading").focus({ preventScroll: true });
  try {
    if (item.key === "wave") {
      const first = await moreWave(item, [], () => request === state.selectionRequest);
      if (request !== state.selectionRequest) return;
      state.tracks = first;
      setTrackHeader(item, "Персональные рекомендации Яндекс Музыки");
      renderTracks();
      if (state.tracks.length && item.startRequest === state.playbackRequest) void playSelection(0);
      return;
    }
    if (item.key === "likes") {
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
    const count = state.selected.key === "likes" ? state.likes.length : state.tracks.length;
    const message = count ? plural(count) + (!state.account ? " · Доступные фрагменты" : "") : "Пока нет доступных треков";
    setTrackHeader(state.selected, message);
    renderTracks();
  } catch (error) {
    if (request === state.selectionRequest) {
      setTrackHeader(item, error.message);
      if (item.key === "wave") notify(error.message);
    }
  }
}

function filteredTracks() {
  const query = $("filter").value.trim().toLocaleLowerCase("ru");
  return state.tracks.map((track, index) => ({ track, index })).filter(({ track }) =>
    (track.title + " " + track.artist + " " + track.album).toLocaleLowerCase("ru").includes(query));
}

function renderTracks() {
  const rows = filteredTracks();
  const current = state.queue[state.current];
  $("track-tools").hidden = !state.tracks.length;
  $("track-list").replaceChildren(...rows.slice(0, state.displayLimit).map(({ track, index }) => {
    const item = document.createElement("li");
    const row = button("track-row");
    row.dataset.trackId = track.id;
    row.setAttribute("aria-current", String(current?.id === track.id));
    const position = text("span", "", "track-position");
    position.append(text("span", String(index + 1), "track-num"), icon("play_arrow"));
    const copy = text("span", "");
    copy.append(text("span", track.title, "track-name"), text("small", track.artist));
    row.append(position, tile(track.art), copy, text("small", track.album, "album-name"), text("span", time(track.duration), "track-time"));
    row.addEventListener("click", () => void playSelection(index));
    item.append(row);
    return item;
  }));
  if (!rows.length && $("filter").value.trim()) {
    $("track-list").append(text("li", "В загруженных треках совпадений нет.", "empty-line"));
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

function setPlayingLabel() {
  const paused = audio.paused;
  $("words-play").replaceChildren(icon(paused ? "play_arrow" : "pause"));
  $("play").replaceChildren(icon(paused ? "play_arrow" : "pause"));
  $("play").ariaLabel = paused ? "Воспроизвести" : "Пауза";
  $("play").title = $("play").ariaLabel;
  player?.controls();
}

function setPlayer(track = null) {
  updateActions(track);
  if ($("words").open && track && track.id !== wordsId) void loadWords(track);
  $("now-title").textContent = track?.title || "Трек не выбран";
  $("now-artist").textContent = track ? track.artist : "Выбери музыку из плейлиста";
  $("now-cover").hidden = !track?.art;
  if (track?.art) $("now-cover").src = track.art;
  else $("now-cover").removeAttribute("src");
  $("open-track").hidden = !track;
  if (track) $("open-track").href = track.url;
  $("play").disabled = !track;
  $("previous").disabled = !track;
  $("next").disabled = !track;
  $("preview-label").hidden = true;
  setPlayingLabel();
  player?.render();
}

function setTimeline() {
  syncWords();
  const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  $("elapsed").textContent = time(audio.currentTime);
  $("duration").textContent = time(duration);
  $("seek").disabled = !duration;
  $("seek").max = duration || 1;
  $("seek").value = audio.currentTime || 0;
  player?.progress();
}

function resetAudio(element) {
  element.pause();
  if (element.hasAttribute("src")) {
    element.removeAttribute("src");
    element.load();
  }
}

function cancelPreparation() {
  stopBlend();
  clearTimeout(preparation?.retryTimer);
  preparation?.controller.abort();
  preparation = null;
  resetAudio(standby);
}

async function streamFor(track, full, options) {
  const result = await api("audio", full ? { id: track.id, full: 1 } : { id: track.id }, options);
  if (full && result.preview) throw new Error("Яндекс выдал только фрагмент. Повтори запрос или открой трек в Яндекс Музыке.");
  if (!result.url) throw new Error("Не удалось получить ссылку на трек.");
  return result;
}

function moreWave(wave, queue, valid, options) {
  const account = state.account;
  return discover({
    wave, queue, uid: account?.uid, disliked: ratings.dislikes,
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
          renderTracks();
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
    const timer = setTimeout(() => slot.controller.abort(), 10000);
    try {
      await ensureQueued(index, options);
      if (preparation !== slot || !state.queue[index]) return;
      slot.attempts++;
      const result = await streamFor(state.queue[index], Boolean(state.account), options);
      if (preparation !== slot) return;
      slot.result = result;
      standby.src = result.url;
      standby.load();
    } catch (error) {
      if (error.code === "no_fresh_tracks") {
        slot.exhausted = error.message;
        return;
      }
      slot.expired = error.code === "session_expired";
      if (!slot.expired && (!error.status || error.status >= 500 || error.status === 429)) retryPreparation(slot);
    } finally {
      clearTimeout(timer);
      slot.pending = null;
    }
  })();
}

function swapPlayers() {
  stopBlend(false);
  const old = audio;
  old.pause();
  standby.volume = old.volume;
  standby.muted = old.muted;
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
  $("play").disabled = false;
  if (retry < maxRetries) {
    $("now-artist").textContent = `Повтор загрузки · ${retry + 1} из ${maxRetries}`;
    setTimeout(() => {
      if (request === state.playbackRequest) void playIndex(index, null, retry + 1, skipped, position);
    }, 500 * (retry + 1));
    return;
  }
  if (state.wave ? skipped + 1 >= 5 : skipped + 1 >= state.queue.length && successor() < state.queue.length) {
    $("now-artist").textContent = state.queue[index].artist;
    notify("Не удалось загрузить ни один трек. Проверь подключение и нажми воспроизведение.");
    return;
  }
  notify("Не удалось загрузить трек. Переходим к следующему.");
  void next(false, skipped + 1);
}

async function playIndex(index, prepared = null, retry = 0, skipped = 0, position = 0) {
  const track = state.queue[index];
  if (!track) return;
  clearAttempt();
  const request = ++state.playbackRequest;
  if (!retry || listening?.track !== track) finishListening("skip");
  const attempt = { request, index, retry, skipped, position, controller: new AbortController() };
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
      setPlayer(track);
      $("play").disabled = true;
      $("now-artist").textContent = "Загружаем аудио…";
      setTimeline();
      if (state.tracks.length) renderTracks();
      result = await streamFor(track, Boolean(state.account), { signal: attempt.controller.signal });
      if (active !== attempt || state.playbackRequest !== request) return;
      audio.src = result.url;
      if (position > 0) audio.currentTime = position;
    }
    // With a buffered successor, play in the ended event itself, before UI
    // work or any network round trip. Some browsers grant playback per element.
    const started = audio.play();
    if (prepared) {
      resetAudio(standby);
      setPlayer(track);
      setTimeline();
      for (const row of $("track-list").querySelectorAll(".track-row")) {
        row.setAttribute("aria-current", String(row.dataset.trackId === track.id));
      }
    }
    $("preview-label").hidden = !result.preview;
    $("now-artist").textContent = [track.artist, result.preview ? "Фрагмент" : ""].filter(Boolean).join(" · ");
    if ("mediaSession" in navigator && "MediaMetadata" in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title, artist: track.artist, album: track.album,
        artwork: track.art ? [{ src: track.art }] : [],
      });
    }
    await started;
  } catch (error) {
    if (active !== attempt || state.playbackRequest !== request) return;
    if (prepared) {
      // Reuse the previously playing element on a per-element autoplay block.
      if (error.name !== "NotAllowedError") return failed(attempt);
      swapPlayers();
      cancelPreparation();
      audio.src = prepared.url;
      try {
        await audio.play();
        return;
      } catch (retryError) {
        if (active !== attempt || state.playbackRequest !== request) return;
        error = retryError;
      }
    }
    if (error.name !== "NotAllowedError") return failed(attempt);
    clearTimeout(attempt.timer);
    $("now-artist").textContent = track.artist;
    notify("Нажми кнопку воспроизведения в плеере.");
  } finally {
    if (state.playbackRequest === request) $("play").disabled = false;
  }
}

function playSelection(index) {
  state.queueTitle = state.selected?.title;
  state.queue = [...state.tracks];
  state.wave = state.selected?.key === "wave" ? state.selected : null;
  state.queueIsLikes = state.selected?.key === "likes";
  state.queueLikes = state.likes;
  state.queueOffset = state.likesOffset;
  return playIndex(index);
}

async function next(automatic = false, skipped = 0) {
  if(automatic && loop===0 && successor()===0 && !state.wave)return;

  if (!state.queue.length) return;
  const request = state.playbackRequest;
  const index = loop === 2 && (!automatic || skipped)
    ? (state.wave || state.queue[state.current+1] || (state.queueIsLikes && state.queueOffset < state.queueLikes.length) ? state.current+1 : 0)
    : successor();
  const slot = preparation;
  if (slot?.pending) await slot.pending;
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
  if (audio.currentTime > 3 && Number.isFinite(audio.duration)) audio.currentTime = 0;
  else if (state.current > 0) void playIndex(state.current - 1);
  else if (audio.src) audio.currentTime = 0;
}

async function toggle() {
  if (!audio.paused) audio.pause();
  else if (!audio.src) await playIndex(state.current);
  else {
    try {
      await audio.play();
    } catch {
      await playIndex(state.current);
    }
  }
}

function showAccount(profile) {
  cancelPreparation();
  state.account = profile.account;
  state.identity = null;
  state.musicStatus = null;
  void loadRatings();
  state.owned = profile.owned;
  if (profile.libraryStatus) notify("Не удалось загрузить плейлисты. Нажми «Обновить коллекцию».");
  renderLibrary();
  prepareNext();
}

function setAuthBusy(busy) {
  $("account").disabled = busy;
  $("hero-action").disabled = busy;
}

async function restoreAccount() {
  setAuthBusy(true);
  const reason=new URLSearchParams(location.search).get("login");
  if (reason) history.replaceState(null,"","/");
  const messages={expired:"Время входа истекло. Попробуй ещё раз.",failed:"Не удалось завершить вход через Яндекс ID.",cancelled:"Вход отменён.",busy:"Сервис занят. Повтори вход позже.",setup:"Вход пока не настроен.",profile:"Вход выполнен. Яндекс не предоставил доступ к личной музыке."};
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
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
  state.identity=null;
  $("tracks").hidden = true;
  setPlayer();
  setTimeline();
  renderLibrary();
}

function openAdd() {
  showError("add-error", "");
  $("add-dialog").showModal();
}

let step=0;
const guide=[
 ["Твоя музыка. Твой ритм.","Открой любимые плейлисты и настрой «Мою волну». Начать можно без аккаунта — послушай фрагменты и попробуй поиск."],
 ["Доступ только на устройстве","Quvys Music — независимый клиент. Вход через Яндекс ID и запросы к Музыке идут прямо в Яндекс. Введённый вручную ключ получает только API Музыки. Для синхронных текстов название песни и артист отправляются в LRCLIB, когда ты открываешь текст."],
 ["Вход через Яндекс","На следующем шаге нажми «Войти с Яндекс ID». В браузере выбери свой аккаунт или создай новый. Проверь название music-quvys и разрешения. Подтверди доступ, если согласен."],
 ["Подключи Музыку","Открой Яндекс ID и разреши доступ. Вставь код со страницы oauth.yandex.ru/verification_code целиком. Сохрани заглавные и строчные буквы. Никому не отправляй код."]
];
function showStep(n){
  step=n;
  document.querySelectorAll(".dots i").forEach((dot,i)=>dot.classList.toggle("current",i<=n));
  $("step").textContent="ШАГ 0"+(n+1)+"   /   04";
  $("headline").textContent=guide[n][0];$("description").textContent=guide[n][1];
  $("auth-error").textContent="";
  $("yandex-code").removeAttribute("aria-invalid");
  $("back").hidden=n===0;$("skip").hidden=$("advance").hidden=n===3;
  $("direct-access").hidden=$("remember-row").hidden=n!==3;
  $("desktop-login").hidden=$("code-form").hidden=true;
  $("use-existing").textContent="У меня есть токен";
  $("local-key").value=$("yandex-code").value="";
  window.desktop.cancel();
  if(n===3)$("yandex-start").focus();
}
function openAuth(){
  $("auth-dialog").showModal();showStep(localStorage.getItem("welcomed")?3:0);
}
$("skip").onclick=()=>showStep(3);$("back").onclick=()=>showStep(Math.max(0,step-1));
$("advance").onclick=()=>showStep(Math.min(3,step+1));
$("guest").onclick=()=>$("auth-dialog").close();
const authDialog=$("auth-dialog");
let connecting=false;
authDialog.addEventListener("close",()=>{
  localStorage.setItem("welcomed","1");window.desktop.cancel();
  $("local-key").value=$("yandex-code").value="";
});
authDialog.addEventListener("cancel",e=>{if(connecting)e.preventDefault();});
$("use-existing").onclick=()=>{
  const existing=$("desktop-login").hidden;
  $("desktop-login").hidden=!existing;
  $("code-form").hidden=true;$("yandex-code").value=$("local-key").value="";
  $("use-existing").textContent=existing?"Скрыть поле токена":"У меня есть токен";
  $("auth-error").textContent="";
  if(existing)$("local-key").focus();
};
async function authorizeDesktop(action){
  if(connecting)return;
  connecting=true;
  authDialog.querySelectorAll("button").forEach(b=>b.disabled=true);
  $("yandex-code").readOnly=true;
  $("auth-error").textContent="Подключаемся…";
  try{
    const result=await action();
    if(result.ready){
      $("code-form").hidden=false;$("desktop-login").hidden=true;
      $("use-existing").textContent="У меня есть токен";
      $("auth-error").textContent="";$("yandex-code").focus();
    }else if(result.account){showAccount(result);authDialog.close();}
    else if(result.identity){
      state.identity=result.identity;
      state.musicStatus=result.musicStatus;
      renderLibrary();
      authDialog.close();
    }else {
      $("auth-error").textContent=result.message||"Нет доступа к Музыке.";
      if(result.inputError){
        $("yandex-code").setAttribute("aria-invalid","true");
        $("yandex-code").focus();
        $("yandex-code").select();
      }
      if(result.restart){
        $("code-form").hidden=true;
        $("yandex-code").value="";
      }
    }
  }catch{$("auth-error").textContent="Не удалось подключиться. Повтори вход.";}
  finally{
    connecting=false;
    $("yandex-code").readOnly=false;
    authDialog.querySelectorAll("button").forEach(b=>b.disabled=false);
  }
}
$("yandex-code").oninput=()=>{
  $("yandex-code").removeAttribute("aria-invalid");
  if(!connecting)$("auth-error").textContent="";
};
$("yandex-start").onclick=()=>{
  $("yandex-code").removeAttribute("aria-invalid");
  $("yandex-code").value=$("local-key").value="";
  void authorizeDesktop(()=>window.desktop.begin());
};
for(const [form,field,method] of [["desktop-login","local-key","login"],["code-form","yandex-code","finish"]]){
  $(form).onsubmit=e=>{
    e.preventDefault();
    if(connecting)return;
    const value=$(field).value.trim();
    if(method==="login" || value.length>48 || /[=:/#?]/.test(value))$(field).value="";
    void authorizeDesktop(()=>window.desktop[method](value,$("save-key").checked));
  };
}

for (const id of ["add", "add-section"]) $(id).addEventListener("click", openAdd);
$("account").addEventListener("click", async () => {
  if (!state.account && !state.identity) {
    openAuth();
    return;
  }
  setAuthBusy(true);
  try {
    await sessionRequest("DELETE");
    disconnect();
    notify("Яндекс отключён.");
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
    await select({ key: "wave", title: "Моя волна", settings: {...settings}, url: "https://music.yandex.ru/", startRequest: state.playbackRequest });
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
$("home").addEventListener("click", () => {closeSearch(true); window.scrollTo({top:0});});
for (const element of document.querySelectorAll("[data-close]")) {
  element.addEventListener("click", () => element.closest("dialog").close());
}
$("add-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  showError("add-error", "");
  try {
    const key = sharedKey($("playlist-link").value);
    if (!key) throw new Error("Вставь ссылку на плейлист из Яндекс Музыки.");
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
    void loadRatings();
    renderLibrary();
    notify("Коллекция обновилась.");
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
$("seek").addEventListener("input", () => { if (Number.isFinite(audio.duration)) audio.currentTime = +$("seek").value; });
$("volume").addEventListener("input", () => { audio.muted = false; audio.volume = +$("volume").value; });
$("mute").addEventListener("click", () => { audio.muted = !audio.muted; });
$("now-cover").addEventListener("error", () => { $("now-cover").hidden = true; });
function setVolumeLabel() {
  const muted = audio.muted || audio.volume === 0;
  $("mute").replaceChildren(icon(muted ? "volume_off" : "volume_up"));
  $("mute").ariaLabel = muted ? "Включить звук" : "Выключить звук";
  $("mute").title = $("mute").ariaLabel;
}

for (const element of [audio, standby]) {
  element.addEventListener("error", () => {
    if (element === standby && element.error && preparation?.result) retryPreparation(preparation);
  });
  const onActive = (event, handler) => element.addEventListener(event, () => {
    if (element === audio) handler();
  });
  onActive("volumechange", setVolumeLabel);
  for (const event of ["durationchange", "timeupdate", "loadedmetadata", "emptied"]) onActive(event, setTimeline);
  for (const event of ["play", "pause", "ended"]) onActive(event, setPlayingLabel);
  onActive("seeking",()=>{ if (listening) listening.seeking=true; });
  onActive("seeked",()=>{ if (listening) {listening.last=audio.currentTime; listening.seeking=false;} });
  onActive("timeupdate", countListening);
  onActive("playing", () => {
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
audio.volume = +$("volume").value;
if ("mediaSession" in navigator) {
  for (const [action, handler] of Object.entries({
    play: () => { if (state.current >= 0 && audio.paused) void toggle(); },
    pause: () => audio.pause(), nexttrack: () => void next(), previoustrack: previous,
  })) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Optional browser integration. */ }
  }
}
renderLibrary();

const choices = {
  mood:["Настроение",{"":"Любое",active:"Бодрое",fun:"Весёлое",calm:"Спокойное",sad:"Грустное"}],
  genre:["Жанр",{"":"Все",pop:"Поп",allrock:"Рок",rap:"Рэп",electronics:"Электроника",indie:"Инди",metal:"Метал",phonkgenre:"Фонк",rusrap:"Русский рэп",techno:"Техно",house:"Хаус",kpop:"K-pop",classical:"Классика",dnb:"Drum & Bass",alternative:"Альтернатива",postpunk:"Постпанк",soul:"Соул",dance:"Танцевальная"}],
  language:["Язык",{"":"Любой",russian:"Русский","not-russian":"Иностранный","without-words":"Без слов"}],
  mix:["Подборка",{"":"Всё",favorite:"Любимое",discover:"Незнакомое",popular:"Популярное"}]
};
let settings = {};
try { settings = JSON.parse(localStorage.getItem("radio-settings")) || {}; } catch {}
if (typeof settings !== "object" || Array.isArray(settings)) settings={};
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
  $("tune").lastElementChild.textContent=values.length ? values.join(" · ") : "Настроить";
}
drawSettings();
$("discover").onclick = () => {
  settings.mix = settings.mix === "discover" ? "" : "discover";
  try { localStorage.setItem("radio-settings",JSON.stringify(settings)); } catch {}
  drawSettings();
  void startWave(true);
};
$("tune").onclick=()=>{drawSettings();$("tuning").showModal();};
$("tune-form").onsubmit=e=>{
  e.preventDefault();
  settings=Object.fromEntries(new FormData(e.target));
  try { localStorage.setItem("radio-settings",JSON.stringify(settings)); } catch {}
  $("tuning").close(); drawSettings(); void startWave(true);
};

const post = (name,body)=>api(name,{},{
  method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),keepalive:true
});
let ratings={likes:new Set(),dislikes:new Set()};
let ratingPending=false;
const currentTrack=()=>state.queue[state.current];
function updateActions(track=currentTrack()) {
  $("lyrics").disabled=!track;
  for (const kind of ["likes","dislikes"]) {
    const el=$(kind.slice(0,-1));
    el.disabled=!track || ratingPending;
    const on=!!track && ratings[kind].has(track.id.split(":")[0]);
    el.setAttribute("aria-pressed",String(on));
    el.title=kind==="likes" ? (on?"Убрать из любимых":"Мне нравится") : (on?"Снова рекомендовать":"Не рекомендовать");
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
    notify(remove?"Отметка снята":kind==="likes"?"Добавлено в «Мне нравится»":"Яндекс больше не будет рекомендовать этот трек");
    if (state.selected?.key==="likes") {
      const selected=state.selected;
      const ids=await api("likes",{uid:account.uid});
      const rows=await likesBatch(0,ids);
      if (selected===state.selected) {
        state.likes=ids; state.likesOffset=Math.min(50,ids.length); state.tracks=rows;
        setTrackHeader(selected,plural(ids.length)); renderTracks();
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
      notify("Волна играет, но Яндекс не подтвердил обратную связь.");
    }
  });
}
function startListening() {
  const track=currentTrack();
  if (!state.wave || !track) return;
  if (listening?.track !== track) heard(state.account?.uid, track);
  if (!track.cursor) return;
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
  countListening(); sendEvent(event,listening); listening=null;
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
  $("catalog").replaceChildren(text("p","Ищем музыку…"));
  window.scrollTo({top:0});
  try {
    const data=await api("search",{q});
    if (serial!==searchSerial) return;
    $("catalog").replaceChildren();
    for (const [key,label] of [["artists","Исполнители"],["albums","Альбомы"],["playlists","Плейлисты"]]) {
      if (!data[key]?.length) continue;
      const rail=text("div","","rail "+key);
      for (const item of data[key]) {
        const card=button("result-card");
        card.append(tile(item.art),text("strong",item.title),text("small",item.artist || "Плейлист"));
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
      $("catalog").append(text("h2",label),rail);
    }
    const info={key:"search",q,page:0,more:data.more,catalog:true,title:"Треки · "+q,url:"https://music.yandex.ru/search?text="+encodeURIComponent(q)};
    await select(info,{info,tracks:data.tracks});
    window.scrollTo({top:0});
    if (!data.tracks.length) $("tracks-note").textContent="По этому запросу треков нет";
  } catch(error) { if (serial===searchSerial) $("catalog").textContent=error.message; }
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
  $("lines").textContent="Ищем текст…"; $("follow").hidden=true;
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
    if (!lines.length) $("lines").textContent=result.instrumental?"Инструментальная композиция":result.plain || "Текст недоступен";
    $("follow").hidden=!lines.length; syncWords(true);
  } catch(error) {if (wordsId===track.id) $("lines").textContent=error.message;}
}
$("lyrics").onclick=()=>{if(currentTrack()){$("words").showModal();void loadWords(currentTrack());}};
$("words").onclose=()=>{wordsId=null;lines=[];};
$("words-play").onclick=()=>void toggle();
for (const event of ["wheel","touchstart"]) $("lines").addEventListener(event,()=>{follow=false;},{passive:true});
$("follow").onclick=()=>{follow=true;syncWords(true);};
void restoreAccount().then(()=>{if(!state.account&&!localStorage.getItem("welcomed"))openAuth();});

player = setupPlayer({state, getAudio: () => audio, playIndex, previous, next, toggle, time});


window.desktop.onControl(id=>$(id)?.click());
window.desktop.onMode(on=>{document.body.classList.toggle("compact",on);if(on)$("stage").close();});
$("mini").onclick=()=>window.desktop.mini();
$("screen").onclick=()=>window.desktop.fullscreen();
$("repeat").onclick=()=>{
  loop=(loop+1)%3;
  $("repeat").textContent=loop===2?"↻¹":"↻";
  $("repeat").setAttribute("aria-pressed",String(loop!==0));
  $("repeat").title=["Без повтора","Повтор плейлиста","Повтор трека"][loop];
  notify($("repeat").title);cancelPreparation();prepareNext();
};
$("shuffle").onclick=()=>{
  if(state.queue.length<2)return notify("Сначала включи плейлист.");
  // Shuffling a radio station must never put the played prefix back in rotation.
  const order = state.wave ? state.queue.slice(state.current+1) : state.queue.filter((_,i)=>i!==state.current);
  for(let i=order.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
  if (state.wave) {
    state.queue = [...state.queue.slice(0,state.current+1), ...order];
    if (state.selected === state.wave) { state.tracks=[...state.queue]; renderTracks(); }
  } else { state.queue=[state.queue[state.current],...order];state.current=0; }
  cancelPreparation();prepareNext();notify("Очередь перемешана.");
};
function panel(name){
  $("panel-title").textContent=name;$("panel-body").replaceChildren();$("desk-panel").showModal();
  return $("panel-body");
}
$("queue-open").onclick=()=>{
  const body=panel("Очередь");
  if(!state.queue.length)body.textContent="Выбери трек или плейлист.";
  state.queue.forEach((track,i)=>{
    const row=document.createElement("button");row.className="nav-button";
    row.textContent=(i===state.current?"▶  ":(i+1)+".  ")+track.title+"  ·  "+track.artist;
    row.onclick=()=>{$("desk-panel").close();void playIndex(i);};body.append(row);
    if(i===state.current)requestAnimationFrame(()=>row.scrollIntoView({block:"center"}));
  });
};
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
    if(!ctx||el!==audio||blending||el.paused||el.seeking||!preparation?.result||standby.readyState<3||localStorage.getItem("fade")!=="1")return;
    const left=el.duration-el.currentTime;if(!(left>0.3&&left<2.1))return;
    blending=true;standby.volume=el.volume;standby.muted=el.muted;
    const a=levels.get(el).gain,b=levels.get(standby).gain,t=ctx.currentTime;
    a.setValueAtTime(1,t);b.setValueAtTime(0,t);
    a.linearRampToValueAtTime(0,t+left);b.linearRampToValueAtTime(1,t+left);
    standby.play().catch(()=>stopBlend());
  });
}
const bands=[["Бас",120,"lowshelf"],["Середина",980,"peaking"],["Высокие",6000,"highshelf"]];
let ctx,filters=[],analyser;
function initSound(){
  if(!ctx){
    ctx=new AudioContext();
    const input=ctx.createGain();let node=input;
    filters=bands.map(([,hz,kind],i)=>{
      const filter=ctx.createBiquadFilter();filter.type=kind;filter.frequency.value=hz;
      filter.gain.value=Number(localStorage.getItem("eq"+i))||0;node.connect(filter);node=filter;return filter;
    });
    analyser=ctx.createAnalyser();analyser.fftSize=256;node.connect(analyser);analyser.connect(ctx.destination);
    for(const element of [audio,standby]){
      const stage=ctx.createGain();levels.set(element,stage);ctx.createMediaElementSource(element).connect(stage);stage.connect(input);
    }
  }
  void ctx.resume();
}
document.addEventListener("pointerdown",initSound,{once:true});
document.addEventListener("keydown",initSound,{once:true});
$("equalize").onclick=()=>{
  initSound();const body=panel("Эквалайзер");
  bands.forEach(([title],i)=>{
    const label=document.createElement("label"),range=document.createElement("input"),value=document.createElement("span");
    range.type="range";range.min=-12;range.max=12;range.value=filters[i].gain.value;
    range.oninput=()=>{filters[i].gain.setTargetAtTime(+range.value,ctx.currentTime,.025);value.textContent=range.value+" дБ";localStorage.setItem("eq"+i,range.value);};
    range.oninput();label.append(title,range,value);body.append(label);
  });
  const fade=document.createElement("input"),option=document.createElement("label");
  fade.type="checkbox";fade.checked=localStorage.getItem("fade")==="1";
  fade.onchange=()=>{localStorage.setItem("fade",fade.checked?"1":"0");if(!fade.checked)stopBlend();};
  option.className="remember";option.append(fade,"Плавный переход между треками · 2 с");body.append(option);
  const reset=document.createElement("button");reset.className="button quiet";reset.textContent="Сбросить";
  reset.onclick=()=>body.querySelectorAll("input[type=range]").forEach(s=>{s.value=0;s.oninput();});body.append(reset);
};
const meter=new Uint8Array(128);
animateWave($("ribbon"), () => audio, () => {
  if (!analyser) return 0;
  analyser.getByteFrequencyData(meter);
  return (meter[1]+meter[2]+meter[3]+meter[4]+meter[5])/1275;
});
$("volume").value=localStorage.getItem("volume")??"0.8";audio.volume=+$("volume").value;
$("volume").addEventListener("input",()=>localStorage.setItem("volume",$("volume").value));
