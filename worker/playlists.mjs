// uid comes from the authenticated server session, never from a playlist link.
// Each change uses the revision read from the provider. Never retry a write.
export async function writePlaylist({uid,op,kind,source,title,tracks}, request, describe, ErrorType) {
  const invalid = message => { throw new ErrorType(400,message); };
  if (!/^\d{1,20}$/.test(uid || '')) throw new ErrorType(401,'Сначала подключи Яндекс.');
  const base = '/users/'+uid+'/playlists/';
  const post = (path,data) => request(base+path,{},new URLSearchParams(data));
  function checked(list, id) {
    const item = list && describe(list);
    if (!item || !item.key.startsWith(uid+'/') || (id && item.key !== uid+'/'+id))
      throw new ErrorType(409,'Яндекс не подтвердил изменение твоего плейлиста. Обнови коллекцию.');
    return item;
  }
  const valid = id => typeof id==='string' && /^[1-9]\d{0,14}$/.test(id);
  async function owned(id) {
    if (!valid(id)) invalid('Выбери свой плейлист.');
    const list=await request(base+id,{});
    checked(list,id);
    return list;
  }
  if (op==='create' || op==='rename') {
    if (typeof title!=='string' || !title.trim() || title.length>96) invalid('Проверь название плейлиста.');
    if (op==='create') return checked(await post('create',{title:title.trim(),visibility:'private'}));
    await owned(kind);
    return checked(await post(kind+'/name',{value:title.trim()}),kind);
  }
  if(op==='delete') {
    await owned(kind);
    if(await post(kind+'/delete',{})!=='ok') throw new ErrorType(409,'Яндекс не подтвердил удаление. Обнови коллекцию.');
    return {deleted:true};
  }
  if(!['add','move','remove'].includes(op) || !Array.isArray(tracks) || !tracks.length || tracks.length>40)
    invalid('Выбери от 1 до 40 треков Яндекс Музыки.');
  const ids=new Set();
  for (const row of tracks) {
    if(typeof row?.id!=='string' || typeof row.albumId!=='string' || !/^\d{1,20}$/.test(row.id) || !/^\d{1,20}$/.test(row.albumId) || ids.has(row.id))
      invalid('Для трека нет данных альбома или он выбран дважды.');
    ids.add(row.id);
  }
  if (op==='move' && (!valid(source) || source===kind)) invalid('Выбери два разных плейлиста.');
  const keysOf = rows => rows.map(t=>String(t?.id ?? t?.track?.id).split(':')[0]);
  async function prepare(id,removing) {
    const list=await owned(id);
    const rows=list.tracks || [];
    if (!Number.isSafeInteger(list.revision) || !Array.isArray(rows) || (list.trackCount!=null && list.trackCount!==rows.length))
      throw new ErrorType(409,'Яндекс вернул неполный плейлист. Обнови коллекцию.');
    const keys=keysOf(rows);
    let diff;
    if(removing) {
      const indexes=tracks.map(t=>keys.indexOf(t.id));
      if(indexes.some(i=>i<0 || keys.lastIndexOf(keys[i])!==i)) throw new ErrorType(409,'В плейлисте есть дубли или состав уже изменился. Обнови его.');
      diff=indexes.sort((a,b)=>b-a).map(i=>({op:'delete',from:i,to:i+1}));
    } else {
      if(keys.some(k=>ids.has(k))) throw new ErrorType(409,'В плейлисте уже есть выбранный трек. Состав сохранён.');
      diff=[{op:'insert',at:rows.length,tracks:tracks.map(({id,albumId})=>({id,albumId}))}];
    }
    return async()=>{
      const updated=await post(id+'/change',{kind:id,revision:list.revision,diff:JSON.stringify(diff)});
      const item=checked(updated,id);
      if (!(updated.revision>list.revision) || item.count!==rows.length+(removing?-1:1)*tracks.length)
        throw new ErrorType(409,'Обнови коллекцию, чтобы проверить результат.');
      // Some responses contain only a summary. Confirm every inserted track
      // before the second half of a move can touch the source playlist.
      if (op==='move' && !removing) {
        const result=Array.isArray(updated.tracks) && updated.tracks.length===item.count ? updated : await owned(id);
        const present=new Set(keysOf(result.tracks || []));
        if (result.revision!==updated.revision || tracks.some(t=>!present.has(t.id)))
          throw new ErrorType(409,'Не удалось проверить копию. Исходный плейлист сохранён. Обнови коллекцию.');
      }
      return item;
    };
  }
  const apply = await prepare(kind,op==='remove');
  const remove = op==='move' ? await prepare(source,true) : null;
  const target = await apply();
  if (!remove) return target;
  try { return {...target,source:await remove()}; }
  catch { return {...target,partial:true}; }
}
