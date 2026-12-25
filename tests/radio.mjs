import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, freshTracks, heard, learn, rank, flushRadio } from '../site/radio.js';

const song = (id, title = 'Трек ' + id, artist = 'Группа') => ({ id: String(id), title, artist });
const ids = tracks => tracks.map(item => item.id);
const options = () => ({wave: {settings: {mix:'discover'}}, queue: [], uid: 80, valid: () => true});

test('spreads artists across pages and preserves the provider cursor', async()=>{
  const batch=[song(2,'A','A'),song(3,'B','B'),song(4,'C','A'),song(5,'D','D')];
  const result=await discover({...options(),queue:[song(1,'V','A')],fetchPage:async()=>({tracks:batch,cursor:'next'})});
  assert.equal(result[0].artist,'B');
  assert.equal(result.every(t=>t.cursor==='next'),true);
  assert.deepEqual(ids(freshTracks([song(88,'Волны · Remastered 2024')],[song(3,'Волны')],42)),[]);
});
test('skips and completions stay local to a profile; discovery favors new tracks',()=>{
  const songs=[song(1,'A','One'),song(2,'B','Two')];
  learn(101,songs[0],-1);learn(101,songs[1],1);
  assert.equal(rank(songs,[],101)[0].id,'2');
  assert.equal(rank(songs,[],102)[0].id,'1');
  assert.equal(rank(songs,[],102,'discover',new Set(['1']))[0].id,'2');
  assert.equal(rank(songs,[],102,'favorite',new Set(['2']))[0].id,'2');
});

test('filters album suffixes, reissues, disliked tracks and duplicates on the initial page', () => {
  const songs = [song('1:9','Ещё  раз'),song('1:2','Alias'),song(2,'ЕЩЕ РАЗ!'),song(3,'Ещё раз · Live'),
    song(4,'Ещё раз','Другая группа'),song(5),song('5:9'),song(6)];
  assert.deepEqual(ids(freshTracks(songs, [], 12, new Set(['6']))), ['1:9','3','4','5']);
});

test('survives restart, separates accounts and does not remember unplayed suggestions', async t => {
  flushRadio();
  const store = new Map();
  let writes=0;
  const old = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(key,value)=>{writes++;store.set(key,value);},getItem:key=>store.get(key)
  }});
  t.after(() => old ? Object.defineProperty(globalThis,'localStorage',old) : delete globalThis.localStorage);
  heard(88,song('14:20','Тишина'));
  flushRadio();
  const { freshTracks: afterRestart } = await import('../site/radio.js?restart');
  const pages = [song(14),song(8,'Тишина'),song(10)];
  assert.deepEqual(ids(afterRestart(pages,[],88)),['10']);
  assert.deepEqual(ids(afterRestart(pages,[],88)),['10']);
  assert.deepEqual(ids(afterRestart(pages,[],89)),['14','8','10']);
  for (let i=0;i<320;i++) {heard(88,song(i));learn(88,song(i),-1);}
  assert.deepEqual(ids(freshTracks([song(0),song(319)],[],88)),['0']);
  assert.equal(writes,1);
  flushRadio();
  assert.equal(writes,3,'one history write and one artist write per burst');
  assert.equal(JSON.parse([...store.values()][0]).length,300);
  assert.deepEqual(ids(afterRestart([song(0),song(319)],[],88)),['0']);
});

test('keeps filtering without storage and excludes played tracks beyond the old 60-track window', () => {
  heard(77,song(50));
  const queue=Array.from({length:85},(_,i)=>song(i+100));
  assert.deepEqual(ids(freshTracks([song(50),song(100),song(222)],queue,77)),['222']);
});

test('advances past repeat-only pages and keeps the correct feedback cursor', async () => {
  const queries = [];
  const opts = options();
  opts.queue = Array.from({length:35},(_,i)=>song(i+1));
  opts.wave.cursor = 'first';
  const tracks = await discover({...opts,fetchPage: async query => {
    queries.push(query);
    const n=queries.length;
    return {cursor:'batch-'+n, tracks:n===3 ? [song(34),song(42),song(42)] : [song(1),song(2)]};
  }});
  assert.equal(queries.length,3);
  assert.equal(queries[0].cursor,'first');
  assert.equal(queries[0].queue.split(',').length,20);
  assert.ok(queries[1].queue.endsWith(',1,2'));
  assert.equal(queries[2].cursor,'batch-2');
  assert.equal(queries[2].mix,'discover');
  assert.deepEqual(ids(tracks),['42']);
  assert.equal(tracks[0].cursor,'batch-3');
});

test('bounded retries never recycle a stale queue and cancelled loads do not mutate a station', async () => {
  const opts = options();
  opts.queue = [song(4)];
  let calls = 0;
  const fetchPage = async () => ({cursor:String(++calls), tracks:[song(4)]});
  await assert.rejects(discover({...opts,fetchPage}), {code:'no_fresh_tracks'});
  assert.equal(calls,5);
  assert.deepEqual(ids(opts.queue),['4']);
  const before = structuredClone(opts.wave);
  assert.deepEqual(await discover({...opts,fetchPage,valid:()=>false}),[]);
  assert.deepEqual(opts.wave,before);
});
