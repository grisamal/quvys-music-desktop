import { translate as uiText } from './i18n.js';
// Album suffixes and reissued recordings can give a song several catalog IDs.
const baseId = track => String(track.id).split(":")[0];
const normalize = value => String(value || "").normalize("NFKC").toLowerCase()
  .replaceAll("ё", "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function recording(track) {
  const title = normalize(track.title).replace(/\s+(?:(?:19|20)\d\d\s+)?(?:remaster(?:ed)?|ремастер)(?:\s+(?:19|20)\d\d)?$/, '');
  const artist = normalize(track.artist);
  return title && artist ? artist + "\n" + title : "";
}

const artistKey = t => normalize(t.artist?.split(',')[0]);
const preferences = new Map();
const profileKey = uid => 'quvys.wave.artists.'+uid;
// Ranking sees every change immediately. Persist just the latest lists once
// the user stops skipping, or synchronously when the player is hidden.
const pending = new Map();
let saveTimer;
function saveLater(key, write) {
  pending.set(key,write);
  clearTimeout(saveTimer);
  if (globalThis.document?.hidden) flushRadio();
  else saveTimer=setTimeout(flushRadio,400);
}
export function flushRadio() {
  clearTimeout(saveTimer);
  for (const write of pending.values()) {
    try { write(); } catch { /* Continue with the in-memory values. */ }
  }
  pending.clear();
}
function weights(uid) {
  if (!preferences.has(uid)) {
    let values;
    try { values = new Map(JSON.parse(localStorage.getItem(profileKey(uid)) || '[]')); }
    catch { values = new Map(); }
    preferences.set(uid, values);
  }
  return preferences.get(uid);
}
export function learn(uid, track, weight) {
  const artist = artistKey(track);
  if (!artist || uid == null || track.filename) return;
  const data = weights(uid);
  const score = (Number(data.get(artist)) || 0)*.8 + weight;
  data.delete(artist);
  data.set(artist,Math.min(4,Math.max(-4,score)));
  while (data.size > 160) data.delete(data.keys().next().value);
  saveLater(profileKey(uid),()=>localStorage.setItem(profileKey(uid),JSON.stringify([...data])));
}

// Preserve provider order as a prior. Limit local reshuffling to a small page,
// and keep artists spaced out even across two consecutive recommendation pages.
export function rank(tracks, queue, uid, mix, liked) {
  const data = weights(uid), artists = queue.slice(-3).map(artistKey);
  const pool = tracks.map((track,i) => {
    const artist = artistKey(track), affinity = data.get(artist) || 0;
    const familiar = liked?.has(baseId(track));
    const boost = mix === 'discover' ? (familiar ? -12 : 0) + Math.min(0,affinity)
      : mix === 'favorite' ? (familiar ? 9 : 0) + affinity*2 : (familiar ? 1 : 0) + affinity;
    return {track,artist,score:boost-i*.45};
  });
  const result = [];
  while (pool.length) {
    let best=0, max=-Infinity;
    pool.forEach(({artist,score},i)=>{
      const distance = artists.length - artists.lastIndexOf(artist);
      if (artist && distance<=artists.length) score -= [0,40,13,6][distance] || 0;
      if (score>max) {best=i;max=score;}
    });
    const [chosen] = pool.splice(best,1);
    artists.push(chosen.artist); if(artists.length>3) artists.shift();
    result.push(chosen.track);
  }
  return result;
}

const maxRecent = 300;
const memory = new Map();
const keyFor = uid => "quvys.wave.recent.v1." + uid;

function recent(uid) {
  if (memory.has(uid)) return memory.get(uid);
  try {
    const rows = JSON.parse(localStorage.getItem(keyFor(uid)) || "[]");
    if (Array.isArray(rows)) return rows.slice(-maxRecent).filter(row =>
      row && typeof row.id === "string" && typeof row.song === "string");
  } catch { /* Private mode and storage quotas must not block playback. */ }
  return memory.get(uid) || [];
}

export function heard(uid, track) {
  if (uid == null || !track) return;
  const id = baseId(track), song = recording(track);
  const rows = recent(uid).filter(row => row.id !== id && (!song || row.song !== song));
  rows.push({id, song});
  const saved = rows.slice(-maxRecent);
  memory.set(uid,saved);
  saveLater(keyFor(uid),()=>{
    localStorage.setItem(keyFor(uid), JSON.stringify(saved));
    memory.delete(uid);
  });
}

export function freshTracks(tracks, queue, uid, disliked) {
  const history = recent(uid);
  const ids = new Set(history.map(row => row.id));
  const songs = new Set(history.map(row => row.song));
  for (const track of queue) {
    ids.add(baseId(track));
    songs.add(recording(track));
  }
  return tracks.filter(track => {
    const id = baseId(track), song = recording(track);
    if (ids.has(id) || (song && songs.has(song)) || disliked?.has(id)) return false;
    ids.add(id);
    songs.add(song);
    return true;
  });
}

// Advance the upstream session even when an entire page consists of repeats.
// Never record a track as heard just because it has been prefetched.
export async function discover({wave, queue, uid, disliked, liked, fetchPage, valid}) {
  let tail = wave.tail || queue.slice(-20).map(track => track.id);
  let cursor = wave.cursor;
  for (let pass = 0; pass < 5; pass++) {
    const query = {...wave.settings};
    if (tail.length) query.queue = tail.join(",");
    if (cursor && pass !== 3) query.cursor = cursor;
    const batch = await fetchPage(query);
    if (!valid()) return [];
    cursor = batch.cursor;
    const rows = batch.tracks || [];
    tail = [...new Set([...tail, ...rows.map(track => track.id)].reverse())].reverse().slice(-20);
    wave.tail = tail;
    wave.cursor = cursor;
    const fresh = freshTracks(rows, queue, uid, disliked);
    if (fresh.length) return rank(fresh,queue,uid,wave.settings.mix,liked).map(track => ({...track, cursor}));
  }
  const error = new Error(uiText("Пока только повторы. Попробуй другую настройку волны или повтори позже."));
  error.code = "no_fresh_tracks";
  throw error;
}
