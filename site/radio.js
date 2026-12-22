// Album suffixes and reissued recordings can give a song several catalog IDs.
const baseId = track => String(track.id).split(":")[0];
const normalize = value => String(value || "").normalize("NFKC").toLowerCase()
  .replaceAll("ё", "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function recording(track) {
  const title = normalize(track.title);
  const artist = normalize(track.artist);
  return title && artist ? artist + "\n" + title : "";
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
  try {
    localStorage.setItem(keyFor(uid), JSON.stringify(saved));
    memory.delete(uid);
  } catch { memory.set(uid, saved); }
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
export async function discover({wave, queue, uid, disliked, fetchPage, valid}) {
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
    if (fresh.length) return fresh.map(track => ({...track, cursor}));
  }
  const error = new Error("Пока только повторы. Попробуй другую настройку волны или повтори позже.");
  error.code = "no_fresh_tracks";
  throw error;
}
