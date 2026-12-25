import {clientId} from './oauth.mjs';
import worker from './dist/server/index.js';
import {randomUUID} from 'node:crypto';
export const origin='quvys://desktop';
export const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const error=(status,message='Запрос отклонён')=>json({message},status);
const api=(url,token,body)=>worker.fetch(new Request(url,{
  method:body?'POST':'GET',headers:token?{Authorization:'Bearer '+token}:{},body
}));
const savedOAuthPrefix = 'yandex-id-v1:';
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9._~+/-]{25,2048}={0,2}$/.test(value);

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const maxStreamRedirects = 5;

async function fetchStream(address, method, headers, signal) {
  let url = new URL(address);
  for (let hop = 0; hop <= maxStreamRedirects; hop++) {
    // The Music API may hand the stream off to a different Yandex CDN host.
    // Validate each hop before sending a request. Only Range is forwarded.
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/\.yandex\.(net|ru|com)$/.test(url.hostname)) break;
    const response = await fetch(url.href, { method, headers, redirect: 'manual', signal });
    if (!redirectStatuses.has(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || hop === maxStreamRedirects) break;
    try { url = new URL(location, url); } catch { break; }
  }
  return new Response(null, { status: 502 });
}

export function createClient(vault){
  let login=null,identity=null,epoch=0;
  const streams=new Map();
  async function profile(){
    const current=login;
    if(!current)return json({account:null,owned:[],...identity});
    const result=await api(origin+'/api/library?uid='+current.account.uid,current.token);
    if(login!==current)return error(409);
    return json({account:current.account,owned:result.ok?await result.json():[],libraryStatus:result.ok?null:result.status});
  }
  async function connect(token,save=false,restoring=false){
    if(!validToken(token))return error(400,'Проверь формат токена.');
    const gen=++epoch;
    const check=await api(origin+'/api/account',token);
    if(!check.ok)return error(check.status,[401,403].includes(check.status)?'Яндекс не разрешил доступ к Музыке. Проверь права токена.':'Яндекс не отвечает. Повтори попытку.');
    const account=await check.json();
    if(gen!==epoch)return error(409);
    if(!restoring){
      try{if(save)vault.save(token);else vault.erase();}
      catch{return error(503,'Хранилище недоступно. Сними отметку сохранения и повтори вход.');}
    }
    streams.clear();identity=null;login={account,token};return profile();
  }
  // Only tokens issued to this app by its PKCE flow may be used for ID.
  // A manually supplied Music key never goes to the ID service.
  async function connectOAuth(token, save=false, musicAllowed=true, restoring=false) {
    if (!validToken(token)) return error(400,'Яндекс вернул неподходящий ключ доступа.');
    const gen=++epoch;
    const response=await fetch('https://login.yandex.ru/info?format=json',{
      headers:{Authorization:'OAuth '+token,Accept:'application/json'},
      redirect:'error',signal:AbortSignal.timeout(9000)
    }).catch(()=>null);
    if (!response?.ok) return error(response?.status || 502,
      response?.status===401 ? 'Яндекс ID не подтвердил сеанс. Войди заново.' : 'Не удалось получить профиль Яндекс ID. Проверь подключение.');
    const user=await response.json().catch(()=>null);
    const uid=String(user?.id ?? '');
    if (user?.client_id!==clientId || !/^\d{1,20}$/.test(uid))
      return error(403,'Яндекс ID не подтвердил связь профиля с этим приложением.');
    if (gen!==epoch) return error(409);
    const name=String(user.display_name || user.login || 'Яндекс ID').slice(0,100);
    // The Music account status endpoint is separate from collection access.
    // Read only the signed-in user's ordinary library with the granted scope.
    const library=musicAllowed ? await api(origin+'/api/library?uid='+uid,token) : null;
    if (gen!==epoch) return error(409);
    const likes=library?.status===403 ? await api(origin+'/api/likes?uid='+uid,token) : null;
    if (gen!==epoch) return error(409);
    if (!library?.ok && !likes?.ok) {
      const musicStatus=likes?.status || library?.status || 403;
      console.info('Music permissions',library?.status || 'no-scope',likes?.status || 'not-requested');
      // Keep just the verified display name for this session. No denied key on disk.
      if (!restoring) {
        try { vault.erase(); } catch { return error(503,'Не удалось очистить предыдущий сохранённый вход.'); }
      }
      login=null;
      streams.clear();
      identity={identity:name,musicStatus};
      return profile();
    }
    const owned=library.ok ? await library.json() : [];
    if (gen!==epoch) return error(409);
    if (!restoring) {
      try { if(save)vault.save(savedOAuthPrefix+token); else vault.erase(); }
      catch { return error(503,'Хранилище недоступно. Сними отметку сохранения и повтори вход.'); }
    }
    identity=null;
    streams.clear();
    login={account:{uid,name},token};
    return json({account:login.account,owned,libraryStatus:library.ok?null:library.status});
  }
  async function restore(saved) {
    return saved.startsWith(savedOAuthPrefix)
      ? connectOAuth(saved.slice(savedOAuthPrefix.length),false,true,true)
      : connect(saved,false,true);
  }
  async function handle(request){
    const u=new URL(request.url),p=u.pathname,m=request.method;
    if(u.protocol!=='quvys:'||u.host!=='desktop'||u.username||u.password)return error(403);
    if(p==='/api/session'){
      if(m==='GET')return profile();
      if(m==='DELETE'){
        ++epoch;login=null;identity=null;streams.clear();
        try{vault.erase();}catch{return error(500,'Не удалось удалить сохранённый ключ.');}
        return profile();
      }
      return error(405);
    }
    if(p.startsWith('/stream/')){
      const url=streams.get(p.slice(8));
      if(!url||!['GET','HEAD'].includes(m))return error(404);
      const range=request.headers.get('range');
      const headers=range&&/^bytes=\d+-\d*$/.test(range)?{range}:{};
      const response=await fetchStream(url,m,headers,request.signal);
      const out=new Headers({'Cache-Control':'no-store','Content-Type':'audio/mpeg'});
      for(const key of ['accept-ranges','content-length','content-range'])if(response.headers.has(key))out.set(key,response.headers.get(key));
      return new Response(response.body,{headers:out,status:response.status});
    }
    if(['/api/library','/api/likes','/api/dislikes'].includes(p)&&(!login||u.searchParams.get('uid')!==login.account.uid))return error(403);
    if(m==='POST'&&['/api/rate','/api/feedback','/api/playlists'].includes(p)){
      if(!login)return error(401);
      const input=await request.json();
      return api(u,login.token,JSON.stringify({...input,uid:login.account.uid}));
    }
    if(m!=='GET')return error(405);
    const gen=epoch;
    const result=await api(u,login?.token);
    if(gen!==epoch&&p.startsWith('/api/'))return error(409);
    if(p!=='/api/audio'||!result.ok)return result;
    const data=await result.json(),id=randomUUID();
    if(streams.size>=32)streams.delete(streams.keys().next().value);
    streams.set(id,data.url);return json({...data,url:origin+'/stream/'+id});
  }
  return {handle,connect,connectOAuth,restore};
}
