import test from 'node:test';
import assert from 'node:assert/strict';
import {editLibrary, metadata, snapshot, fileTrack} from '../site/library.js';
import {writePlaylist} from '../worker/playlists.mjs';

const track = id => ({id:String(id),title:'Трек '+id,artist:'Группа',album:'',art:'',duration:120});
const create = (key,tracks) => ({type:'create',key,title:key,tracks});
const library = () => editLibrary(editLibrary([],create('b',[track(4)])),create('a',[track(1),track(2),track(3)]));
const ids = lists => lists.map(l=>l.tracks.map(t=>t.id).join(''));

test('create, trim, rename and delete one playlist without touching others',()=>{
  const lists = library();
  assert.throws(()=>editLibrary(lists,{type:'rename',key:'a',title:' '}));
  assert.throws(()=>editLibrary(lists,{type:'rename',key:'a',title:'B'}));
  const renamed=editLibrary(lists,{type:'rename',key:'a',title:' Зал '});
  assert.equal(renamed[0].title,'Зал');
  assert.deepEqual(ids(editLibrary(renamed,{type:'delete',key:'b'})),['123']);
  assert.equal(lists[0].title,'a');
});
test('move many atomically, suppress duplicate copies, refuse a stale move',()=>{
  const lists = library();
  const move={type:'move',key:'b',from:'a',tracks:[track(3),track(1)]};
  const moved=editLibrary(lists,move);
  assert.deepEqual(ids(moved),['2','431']);
  assert.deepEqual(ids(lists),['123','4']);
  assert.throws(()=>editLibrary(moved,move));
  assert.throws(()=>editLibrary(moved,{...move,tracks:[track(2),track(5)]}));
  assert.deepEqual(ids(editLibrary(moved,{...move,type:'add',tracks:[track(3),track(2)]})),['2','4312']);
});
test('stable reordering, removal, and no mutations when dropped on self',()=>{
  const lists=library();
  const order={type:'order',key:'a',tracks:[track(1)],before:'3'};
  assert.deepEqual(ids(editLibrary(lists,order)),['213','4']);
  assert.equal(editLibrary(lists,{...order,before:'1'}),lists);
  assert.deepEqual(ids(editLibrary(lists,{...order,type:'remove'})),['23','4']);
});
test('resume is bounded and cannot retain ephemeral radio or media fields',()=>{
  const input={...track(7),cursor:'transient',streamUrl:'temporary'};
  assert.equal(metadata(input).cursor,undefined);
  const snap=snapshot(Array(200).fill(input),90,55.6,'Очередь');
  assert.equal(snap.current,20);assert.equal(snap.queue.length,81);
  assert.equal(snap.position,55);assert.equal(snap.queue[0].streamUrl,undefined);
  assert.equal(snapshot([],0,33,''),null);
});
test('local import does not persist the source path or file contents in metadata',()=>{
  const t=fileTrack({name:'Группа — Вечер.FLAC',size:123,path:'/private'});
  assert.equal(t.title,'Вечер');assert.equal(t.artist,'Группа');assert.equal(t.path,undefined);
  assert.throws(()=>fileTrack({name:'нет.mp3',size:0}));
  assert.throws(()=>fileTrack({name:'трек.mp3.html',size:200}));
});

function provider(failOn) {
  const writes=[];
  const lists={'41':{key:'12/41',revision:5,tracks:[track(7)],trackCount:1},'42':{key:'12/42',revision:7,tracks:[],trackCount:0}};
  const request=async(path,query,body)=>{
    assert.ok(path.startsWith('/users/12/playlists/'));
    const [,kind,verb]=path.match(/playlists\/(\w+)(?:\/(\w+))?$/);
    if(!body)return lists[kind];
    writes.push([kind,verb,body]);
    if(kind===failOn)throw Error('write rejected');
    if(kind==='create')return lists['41'];
    if(verb==='delete')return 'ok';
    if(verb==='name')return lists[kind];
    const list=lists[kind];
    assert.equal(Number(body.get('revision')),list.revision);
    const tracks=kind==='41'?[]:[track(failOn==='wrong-track'?8:7)];
    return {...list,revision:list.revision+(failOn==='stale'?0:1),tracks,trackCount:tracks.length};
  };
  const edit=input=>writePlaylist({uid:'12',kind:'42',source:'41',tracks:[{id:'7',albumId:'3'}],...input},request,x=>({...x,count:x.trackCount}),Error);
  return {edit,writes,lists};
}
test('cloud transfer checks both lists and adds before removing',async()=>{
  const {edit,writes}=provider();
  const result=await edit({op:'move'});
  assert.deepEqual(writes.map(([kind,,body])=>[kind,JSON.parse(body.get('diff'))[0].op]),[['42','insert'],['41','delete']]);
  assert.equal(result.count,1);assert.equal(result.source.count,0);
});
test('rejected copy, stale selection or foreign playlist never deletes a track',async()=>{
  const {edit,writes}=provider('42');
  await assert.rejects(edit({op:'move'}));
  await assert.rejects(edit({op:'move',source:'42'}));
  await assert.rejects(edit({op:'delete',kind:'another/55'}));
  await assert.rejects(edit({op:'remove'}));
  assert.equal(writes.length,1);assert.equal(writes[0][0],'42');
  assert.equal((await provider('41').edit({op:'move'})).partial,true);
});
test('new cloud playlists are private, rename and delete target the owner',async()=>{
  const {edit,writes}=provider();
  await edit({op:'create',title:'А'});await edit({op:'rename',title:'Б'});
  assert.equal((await edit({op:'delete'})).deleted,true);
  assert.equal(writes[0][2].get('visibility'),'private');assert.equal(writes[1][2].get('value'),'Б');
});
test('an incorrect copy or revision leaves the original untouched',async()=>{
  for(const reason of ['wrong-track','stale']) {
    const {edit,writes}=provider(reason);
    await assert.rejects(edit({op:'move'}));
    assert.deepEqual(writes.map(([id])=>id),['42']);
  }
});
test('refuse duplicate selection, existing tracks, large batches and owner mismatch',async()=>{
  const {edit,writes,lists}=provider();
  const item={id:'7',albumId:'3'};
  for(const tracks of [[item,item],Array.from({length:41},(_,i)=>({...item,id:String(i+10)})),[{id:7,albumId:3}]])
    await assert.rejects(edit({op:'add',tracks}));
  await assert.rejects(edit({op:'add',kind:'41'}));
  lists['42'].key='999/42';
  await assert.rejects(edit({op:'delete'}));
  assert.equal(writes.length,0);
});
