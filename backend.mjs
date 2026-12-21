import worker from './dist/server/index.js';
import {randomUUID} from 'node:crypto';
export const origin='quvys://desktop';
export const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const error=(status,message='Запрос отклонён')=>json({message},status);
const api=(url,token,body)=>worker.fetch(new Request(url,{
  method:body?'POST':'GET',headers:token?{Authorization:'Bearer '+token}:{},body
}));
export function createClient(vault){
  let login=null,epoch=0;
  const streams=new Map();
  async function profile(){
    const current=login;
    if(!current)return json({account:null,owned:[]});
    const result=await api(origin+'/api/library?uid='+current.account.uid,current.token);
    if(login!==current)return error(409);
    return json({account:current.account,owned:result.ok?await result.json():[],libraryStatus:result.ok?null:result.status});
  }
  async function connect(token,save=false,restoring=false){
    if(typeof token!=='string'||!/^[A-Za-z0-9._~+/-]{25,2048}={0,2}$/.test(token))return error(400,'Проверь формат токена.');
    const gen=++epoch;
    const check=await api(origin+'/api/account',token);
    if(!check.ok)return error(check.status,[401,403].includes(check.status)?'Яндекс не разрешил доступ к Музыке. Проверь права токена.':'Яндекс не отвечает. Повтори попытку.');
    const account=await check.json();
    if(gen!==epoch)return error(409);
    if(!restoring){
      try{if(save)vault.save(token);else vault.erase();}
      catch{return error(503,'Хранилище недоступно. Сними отметку сохранения и повтори вход.');}
    }
    streams.clear();login={account,token};return profile();
  }
  async function handle(request){
    const u=new URL(request.url),p=u.pathname,m=request.method;
    if(u.protocol!=='quvys:'||u.host!=='desktop'||u.username||u.password)return error(403);
    if(p==='/api/session'){
      if(m==='GET')return profile();
      if(m==='DELETE'){
        ++epoch;login=null;streams.clear();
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
      const response=await fetch(url,{headers,method:m,redirect:'error',signal:request.signal});
      const out=new Headers({'Cache-Control':'no-store','Content-Type':'audio/mpeg'});
      for(const key of ['accept-ranges','content-length','content-range'])if(response.headers.has(key))out.set(key,response.headers.get(key));
      return new Response(response.body,{headers:out,status:response.status});
    }
    if(['/api/library','/api/likes','/api/dislikes'].includes(p)&&(!login||u.searchParams.get('uid')!==login.account.uid))return error(403);
    if(m==='POST'&&['/api/rate','/api/feedback'].includes(p)){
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
  return {handle,connect};
}
