import { assets } from "./assets.mjs";
// Only cache bytes of bundled public files, bounded by the build manifest.
const decodedAssets = new Map();
import {writePlaylist} from './playlists.mjs';

const API = "https://api.music.yandex.net";
const ownerPattern = /^[a-zA-Z0-9._-]{1,100}$/;
const uuidPattern = /^(?:ps\.)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const trackPattern = /^\d{1,20}(?::\d{1,20})?$/;


const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
    "img-src 'self' https://*.yandex.ru https://*.yandex.net https://*.yandex.com",
    "media-src 'self' blob: https://*.yandex.ru https://*.yandex.net https://*.yandex.com",
    "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  ].join("; "),
};

class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(data, status = 200) {
  return Response.json(data, { status, headers });
}

function cleanText(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function safeYandexUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password &&
        /\.(?:yandex\.(?:net|ru|com))$/i.test(url.hostname)) return url;
  } catch {
    // Invalid upstream URL.
  }
  return null;
}

function cover(template, size) {
  if (typeof template !== "string" || !template) return "";
  const url = template.startsWith("https://") ? template : "https://" + template;
  return safeYandexUrl(url.replace(/%%/g, size + "x" + size))?.href ?? "";
}

function playlist(row) {
  const who = row.owner?.uid ?? row.uid;
  const uuid = uuidPattern.test(row.playlistUuid) ? row.playlistUuid : "";
  const kind = Number(row.kind);
  const old = /^\d+$/.test(who) && Number.isSafeInteger(kind) && kind >= 0;
  if (!old && !uuid) return null;
  const login = row.owner?.login;
  const owner = typeof login === "string" && ownerPattern.test(login) ? login : who;
  return {
    key: old ? who + "/" + kind : uuid,
    title: cleanText(row.title, "Без названия"),
    count: Number.isSafeInteger(row.trackCount) ? row.trackCount : null,
    art: cover(row.cover?.uri ?? row.cover?.itemsUri?.[0] ?? row.coverWithoutText?.uri, 200),
    url: old && owner ? "https://music.yandex.ru/users/" + owner + "/playlists/" + kind
      : "https://music.yandex.ru/playlists/" + uuid,
  };
}

function track(row) {
  const id = String(row.id);
  if (!trackPattern.test(id)) return null;
  const album = row.albums?.[0];
  return {
    id,
    title: cleanText(row.title, "Без названия") + (row.version ? " · " + cleanText(row.version) : ""),
    artist: (row.artists || []).map((item) => cleanText(item.name)).filter(Boolean).join(", "),
    album: cleanText(album?.title),
    genre: cleanText(album?.genre || row.genre),
    bpm: Number.isFinite(row.bpm) ? row.bpm : undefined,
    art: cover(row.coverUri ?? album?.coverUri, 100),
    duration: Number.isFinite(row.durationMs) ? Math.max(0, row.durationMs / 1000) : 0,
    url: /^\d+$/.test(album?.id) ? "https://music.yandex.ru/album/" + album.id + "/track/" + id : "https://music.yandex.ru/track/" + id,
  };
}

async function fetchYandex(url, options, timeout, read) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url.href, { ...options, redirect: "manual", signal: controller.signal });
    return await read(response);
  } finally {
    clearTimeout(timer);
  }
}

async function metadata(path, token, query = {}, refresh = false, body = undefined) {
  const url = new URL(path, API);
  if (url.origin !== API) throw new Error("Invalid API origin");
  url.search = new URLSearchParams(query);
  const requestHeaders = { "Accept": "application/json", "User-Agent": "QuvysMusic/1.0 Local" };
  if (token) requestHeaders.Authorization = "OAuth " + token;
  if (refresh) requestHeaders["Cache-Control"] = "no-cache";
  const options = { headers: requestHeaders };
  if (body !== undefined) {
    const form = body instanceof URLSearchParams;
    requestHeaders["Content-Type"] = form ? "application/x-www-form-urlencoded" : "application/json";
    options.method = "POST";
    options.body = form ? body.toString() : JSON.stringify(body);
  }
  return fetchYandex(url, options, 10000, async (response) => {
    if (!response.ok) {
      const status = response.status;
      if (path === "/account/status" && (status === 401 || status === 403)) {
        const payload = await response.json().catch(() => null);
        const reason = payload?.error ?? payload?.result;
        const name = String(reason?.name || "").toLowerCase();
        const message = String(reason?.message || "").toLowerCase();
        const kinds = [
          ["scope", /insufficient.scope|missing.scope|permission.scope/],
          ["client", /invalid.client|client.{0,30}(forbidden|not allowed|blocked)|application.{0,30}(forbidden|not allowed|blocked)/],
          ["expired", /expired/], ["invalid-token", /invalid.token|token.{0,16}invalid/],
          ["region", /country|geographic|region/], ["access-denied", /forbidden|access.denied|not.authorized/]
        ];
        const category = kinds.find(([,pattern]) => pattern.test(name+" "+message))?.[0] || "unspecified";
        console.warn("Music profile rejection",status,category);
      }
      if (status === 401) throw new ApiError(status, "Яндекс не принял токен. Подключи аккаунт ещё раз.");
      if (status === 403 && token) throw new ApiError(status, "Яндекс отклонил запрос. Проверь права приложения.");
      if (status === 403 || status === 451) throw new ApiError(status, "Яндекс Музыка ограничила доступ из этой сети.");
      if (status === 404) throw new ApiError(status, "Яндекс не нашёл эту подборку или трек.");
      if (status === 409) throw new ApiError(status, "Коллекция изменилась. Обнови её перед повтором.");
      if (status === 429) throw new ApiError(status, "Яндекс получил слишком много запросов. Попробуй чуть позже.");
      throw new ApiError(502, "Яндекс Музыка вернула ошибку (" + status + ").");
    }
    const data = await response.json();
    if (!Object.hasOwn(data, "result")) throw new ApiError(502, "Яндекс Музыка вернула неожиданный ответ.");
    return data.result;
  });
}

function requireAccount(token, uid) {
  if (!token || !/^\d{1,20}$/.test(uid ?? "")) throw new ApiError(401, "Сначала подключи Яндекс.");
}

const shifts = [[7,12,17,22], [5,9,14,20], [4,11,16,23], [6,10,15,21]];
const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
function md5(text) {
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 128;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(bytes.length) * 8n, true);
  let hash = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < padded.length; offset += 64) {
    let [a, b, c, d] = hash;
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const word = [i, 5 * i + 1, 3 * i + 5, 7 * i][round] & 15;
      const mixed = [(b & c) | (~b & d), (d & b) | (~d & c), b ^ c ^ d, c ^ (b | ~d)][round];
      const sum = (a + mixed + constants[i] + view.getInt32(offset + word * 4, true)) | 0;
      const shift = shifts[round][i % 4];
      [a, b, c, d] = [d, (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0, b, c];
    }
    hash = hash.map((value, i) => (value + [a, b, c, d][i]) | 0);
  }
  const result = new DataView(new ArrayBuffer(16));
  hash.forEach((value, i) => result.setInt32(i * 4, value, true));
  return Array.from(new Uint8Array(result.buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function audioFormats(items) {
  if (!Array.isArray(items)) throw new ApiError(502, "Яндекс вернул неожиданный список вариантов аудио.");
  return items.filter((item) => item?.codec === "mp3" && item.downloadInfoUrl)
    .sort((a, b) => Number(Boolean(a.preview)) - Number(Boolean(b.preview)) || b.bitrateInKbps - a.bitrateInKbps);
}

async function resolveAudio(id, token, requireFull) {
  if (!trackPattern.test(id ?? "")) throw new ApiError(400, "Неверный номер трека.");
  if (requireFull && !token) throw new ApiError(401, "Для полного трека снова подключи Яндекс.");
  const infoPath = "/tracks/" + id + "/download-info";
  const signedIn = Boolean(token);
  let formats = audioFormats(await metadata(infoPath, token, {}, signedIn));
  let variant = signedIn ? formats.find((item) => item.preview !== true) : formats[0];
  if (signedIn && !variant) {
    const receivedPreview = formats.length > 0;
    await new Promise((resolve) => setTimeout(resolve, 300));
    formats = audioFormats(await metadata(infoPath, token, {}, true));
    variant = formats.find((item) => item.preview !== true);
    if (!variant && (receivedPreview || formats.length)) {
      throw new ApiError(409, "Яндекс пока не выдал полный трек. Можно повторить запрос или открыть его в Яндекс Музыке.", "full_audio_unavailable");
    }
  }
  if (!variant) throw new ApiError(404, "Яндекс не выдал поток для этого трека.");
  const manifestUrl = safeYandexUrl(variant.downloadInfoUrl);
  if (!manifestUrl) throw new ApiError(502, "Яндекс вернул неизвестный адрес аудио.");
  const xml = await fetchYandex(manifestUrl, {}, 8000, (response) => {
    if (!response.ok) throw new ApiError(502, "Не удалось получить аудио от Яндекса.");
    return response.text();
  });
  const field = (tag) => xml.match(new RegExp("<" + tag + ">([^<>]+)</" + tag + ">"))?.[1];
  const host = field("host");
  const path = field("path")?.replaceAll("&amp;", "&");
  const timestamp = field("ts");
  const salt = field("s");
  if (!host || !/^[a-z0-9.-]+$/i.test(host) || !safeYandexUrl("https://" + host) ||
      !path || !/^\/(?!\/)[^\s#]+$/.test(path) || !/^[0-9a-f]{1,32}$/i.test(timestamp ?? "") || !salt) {
    throw new ApiError(502, "Яндекс вернул неизвестный формат аудио.");
  }
  const signature = md5("XGRlBW9FXlekgbPrRHuSiA" + path.slice(1) + salt);
  return { url: "https://" + host + "/get-mp3/" + signature + "/" + timestamp + path, preview: Boolean(variant.preview) };
}

// Keep upstream radio identifiers server-side. Only the same account can continue a wave.
const waves = new Map();
async function waveOwner(token) { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))).join("."); }

async function waveBatch(token, params) {
  if (!token) throw new ApiError(401, "Для Моей волны подключи Яндекс.");
  const queue = (params.get("queue") || "").split(",").filter(Boolean);
  if (queue.length > 20 || !queue.every(id => trackPattern.test(id))) throw new ApiError(400, "Неверная очередь.");
  const owner = await waveOwner(token);
  const seeds = waveSeeds(params);
  const now = Date.now();
  for (const [key, value] of waves) if (value.expires < now) waves.delete(key);
  const cursor = params.get("cursor");
  const previous = waves.get(cursor);
  const session = previous?.owner === owner ? previous.id : null;
  let result;
  try {
    result = session
      ? await metadata("/rotor/session/" + encodeURIComponent(session) + "/tracks", token, {}, true, { queue })
      : await metadata("/rotor/session/new", token, {}, true, {
          seeds, includeTracksInResponse: true, queue,
        });
  } catch (error) {
    if ([401, 403, 429].includes(error.status)) throw error;
  }
  const parse = data => (Array.isArray(data?.sequence) ? data.sequence : [])
    .map(item => item?.track).filter(row => row && row.available !== false && row.type !== "podcast-episode")
    .map(track).filter(Boolean).slice(0, 30);
  let tracks = parse(result);
  let id = result?.radioSessionId || session;
  if (!tracks.length) {
    const query = { settings2: "true" };
    if (queue.length) query.queue = queue.at(-1);
    if (seeds.length > 1) throw new ApiError(502, "Яндекс не принял сочетание настроек. Попробуй другие.");
    result = await metadata("/rotor/station/" + seeds[0] + "/tracks", token, query, true);
    tracks = parse(result);
    id = null;
  }
  if (!tracks.length) throw new ApiError(502, "Яндекс не прислал треки для Моей волны. Попробуй ещё раз.");
  const next = session ? cursor : crypto.randomUUID();
  if (waves.size >= 512) waves.delete(waves.keys().next().value);
  const batches = session ? previous.batches : new Map();
  for (const row of tracks) batches.set(row.id, result.batchId);
  while (batches.size > 120) batches.delete(batches.keys().next().value);
  waves.set(next, {owner, id, batches, station:seeds[0], expires:now+3600000});
  return {tracks,cursor:next};
}

async function routeApi(url, token) {
  const param = (key) => url.searchParams.get(key);
  const uid = param("uid");
  switch (url.pathname) {
    case "/api/lyrics": return lyrics(param("id"),token);
    case "/api/dislikes": {
      requireAccount(token, uid);
      const data = await metadata("/users/" + uid + "/dislikes/tracks",token);
      return (data.library?.tracks || data.tracks || []).map(t=>String(t.id));
    }
    case "/api/search": {
      const q = param("q")?.trim();
      const page = Number(param("page") || 0);
      if (!q || q.length > 140 || !Number.isInteger(page) || page < 0 || page > 100) throw new ApiError(400,"Проверь запрос.");
      const data = await metadata("/search",token,{text:q,type:"all",page});
      const cards = (rows, artist) => (rows?.results || []).slice(0,10).filter(r=>/^[0-9]+$/.test(r.id)).map(r=>({
        id:String(r.id), title:cleanText(artist ? r.name : r.title), art:cover(r.cover?.uri || r.coverUri,200),
        artist: artist ? "Исполнитель" : (r.artists || []).map(a=>cleanText(a.name)).join(", ")
      }));
      return {tracks:(data.tracks?.results || []).map(track).filter(Boolean), artists:cards(data.artists,true),
        albums:cards(data.albums,false), playlists:(data.playlists?.results || []).map(playlist).filter(Boolean).slice(0,8),
        more:(page+1)*(data.tracks?.perPage || 20)<data.tracks?.total};
    }
    case "/api/catalog": {
      const id = param("id");
      if (!/^[0-9]{1,20}$/.test(id)) throw new ApiError(400,"Неверный номер.");
      const album = param("type")==="albums";
      const data = await metadata(album ? "/albums/"+id+"/with-tracks" : "/artists/"+id+"/tracks",token,album ? {} : {page:0,"page-size":100});
      return {tracks:(album ? data.volumes.flat() : data.tracks).map(track).filter(Boolean)};
    }
    case "/api/wave":
      return waveBatch(token, url.searchParams);
    case "/api/account": {
      if (!token) throw new ApiError(401, "Войди через Яндекс ID.");
      const result = await metadata("/account/status", token);
      const account = result?.account;
      if (!/^\d{1,20}$/.test(account?.uid ?? "")) throw new ApiError(401, "Токен не даёт доступ к аккаунту Яндекс Музыки.");
      return { uid: String(account.uid), name: cleanText(account.displayName, cleanText(account.login, "Аккаунт Яндекса")) };
    }
    case "/api/library": {
      requireAccount(token, uid);
      const rows = await metadata("/users/" + uid + "/playlists/list", token);
      return rows.map(playlist).filter(Boolean);
    }
    case "/api/likes": {
      requireAccount(token, uid);
      const result = await metadata("/users/" + uid + "/likes/tracks", token);
      return (result.library?.tracks ?? []).map((item) => String(item.id)).filter((id) => trackPattern.test(id));
    }
    case "/api/tracks": {
      if (!token) throw new ApiError(401, "Сначала подключи Яндекс.");
      const ids = (param("ids") ?? "").split(",");
      if (ids.length > 50 || !ids.every((id) => trackPattern.test(id))) throw new ApiError(400, "Неверный список треков.");
      const rows = await metadata("/tracks", token, { "track-ids": ids.join(",") });
      return rows.map(track).filter(Boolean);
    }
    case "/api/playlist": {
      const key = param("key") ?? "";
      const [owner, kind, extra] = key.split("/");
      let path;
      if (uuidPattern.test(key)) path = "/playlist/" + key;
      else if (extra === undefined && ownerPattern.test(owner) && /^\d{1,15}$/.test(kind ?? "")) {
        path = "/users/" + encodeURIComponent(owner) + "/playlists/" + kind;
      } else throw new ApiError(400, "Неверная ссылка на плейлист.");
      const result = await metadata(path, token);
      const info = playlist(result);
      if (!info) throw new ApiError(404, "Плейлист недоступен.");
      const rows = (result.tracks ?? []).map((item) => item.track).filter(Boolean).map(track).filter(Boolean);
      return { info, tracks: rows };
    }
    case "/api/audio":
      return resolveAudio(param("id"), token, param("full") === "1");
    default:
      throw new ApiError(404, "Страница не найдена.");
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const action = ["/api/rate","/api/feedback","/api/playlists"].includes(url.pathname);
    if (action ? request.method !== "POST" : request.method !== "GET" && request.method !== "HEAD") return json({ message: "Метод не поддерживается." }, 405);
    if (url.pathname.startsWith("/api/")) {
      const token = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9._~+/-]{25,2048}={0,2})$/)?.[1];
      try {
        if (action) return json(await change(url.pathname,token,await request.json()));
        return json(await routeApi(url, token));
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 502;
        if (!(error instanceof ApiError)) {
          const message = String(error?.message ?? "").replaceAll(/https?:\/\/[^\s]+/g, "(URL)").slice(0, 180);
          console.warn("Yandex request failed", url.pathname, error?.name, message);
        }
        return json({ message: error instanceof ApiError ? error.message : "Не удалось связаться с Яндекс Музыкой. Попробуй ещё раз.", code: error instanceof ApiError ? error.code : undefined }, status);
      }
    }
    const asset = assets[url.pathname === "/" ? "/index.html" : url.pathname];
    if (!asset || !Array.isArray(asset)) return new Response("Страница не найдена", { status: 404, headers });
    const [mime, encoded] = asset;
    let body = null;
    if (request.method !== 'HEAD') {
      if (!decodedAssets.has(asset)) decodedAssets.set(asset, typeof Buffer !== 'undefined'
        ? Buffer.from(encoded,'base64') : Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)));
      body = decodedAssets.get(asset);
    }
    return new Response(body, {
      headers: { ...headers, "Content-Type": mime, "Cache-Control": mime.startsWith("text/html") || mime.includes("manifest") ? "no-cache" : url.searchParams.get('v') === '__QUVYS_ASSET_REVISION__' ? "public, max-age=31536000, immutable" : "public, max-age=3600" },
    });
  },
};

function waveSeeds(params) {
  const genre = params.get("genre") || "";
  if (genre && !/^[a-z0-9-]{1,48}$/.test(genre)) throw new ApiError(400, "Неизвестный жанр.");
  const seeds = [genre ? "genre:" + genre : "user:onyourwave"];
  for (const [key, prefix, values] of [
    ["mood","settingMoodEnergy",["fun","active","calm","sad"]],
    ["language","settingLanguage",["russian","not-russian","without-words"]],
    ["mix","settingDiversity",["favorite","discover","popular"]]
  ]) {
    const value = params.get(key);
    if (!value) continue;
    if (!values.includes(value)) throw new ApiError(400, "Неизвестная настройка волны.");
    seeds.push(prefix + ":" + value);
  }
  return seeds;
}

async function change(path, token, body) {
  if (!token) throw new ApiError(401, "Подключи Яндекс.");
  if(path==='/api/playlists')return writePlaylist(body,(url,q,input)=>metadata(url,token,q,true,input),playlist,ApiError);
  const {uid,id,kind,remove,cursor,event,seconds} = body;
  if (!trackPattern.test(id)) throw new ApiError(400,"Неверный трек.");
  if (path === "/api/rate") {
    requireAccount(token, uid);
    if (!["likes","dislikes"].includes(kind) || typeof remove !== "boolean") throw new ApiError(400,"Неверная оценка.");
    const result = await metadata("/users/"+uid+"/"+kind+"/tracks/"+(remove?"remove":"add-multiple"),
      token,{},true,new URLSearchParams({"track-ids":id}));
    if (result?.revision == null && result !== "ok") throw new ApiError(502,"Яндекс не подтвердил оценку.");
    return {ok:true};
  }
  const wave = waves.get(cursor);
  if (!wave || wave.expires < Date.now() || wave.owner !== await waveOwner(token) || !wave.batches.has(id))
    throw new ApiError(409,"Сессия волны завершена.");
  if (!["radioStarted","trackStarted","trackFinished","skip","like","unlike","dislike","undislike"].includes(event)) throw new ApiError(400,"Неверное событие.");
  const data = {type:event,timestamp:new Date().toISOString()};
  if (event !== "radioStarted") data.trackId = id;
  if (event === "skip" || event === "trackFinished" || event === "dislike") data.totalPlayedSeconds = Math.min(86400,Math.max(0,Number(seconds)||0));
  const batchId = wave.batches.get(id);
  const from = "radio-mobile-" + wave.station.replace(":","-");
  if (wave.id) await metadata("/rotor/session/"+encodeURIComponent(wave.id)+"/feedback",token,{},true,{event:data,batchId,from});
  else await metadata("/rotor/station/"+wave.station+"/feedback",token,batchId?{"batch-id":batchId}:{},true,{...data,from});
  return {ok:true};
}

async function lyrics(id, token) {
  if (!trackPattern.test(id)) throw new ApiError(400,"Неверный трек.");
  const [row] = await metadata("/tracks",token,{"track-ids":id});
  if (!row?.title || !row.artists?.[0]?.name) throw new ApiError(404,"Текст не найден.");
  const query = {track_name:row.title,artist_name:row.artists[0].name};
  const duration = Math.round(row.durationMs/1000);
  const lookup = async (path,params) => {
    const response = await fetch("https://lrclib.net/api/"+path+"?"+new URLSearchParams(params),{
      headers:{"User-Agent":"Fonoteka/2.0 Local"},redirect:"error",signal:AbortSignal.timeout(6000)
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new ApiError(502,"Сервис текстов временно недоступен.");
    return response.json();
  };
  let match = await lookup("get",{...query,album_name:row.albums?.[0]?.title || "",duration});
  if (!match?.syncedLyrics && !match?.instrumental) {
    const results = await lookup("search",query).catch(()=>[]);
    const candidates = (results || []).filter(r=>Math.abs(r.duration-duration)<=3 && r.trackName?.toLowerCase()===row.title.toLowerCase());
    match = candidates.find(r=>r.syncedLyrics) || match || candidates[0];
  }
  if (!match) throw new ApiError(404,"Для этой записи текст не найден.");
  return {synced:match.syncedLyrics?.slice(0,80000),plain:match.plainLyrics?.slice(0,80000),instrumental:!!match.instrumental};
}
