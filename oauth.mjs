import {createHash, randomBytes} from 'node:crypto';

const clientId = '3f92e302ba6b48b3a1f37e9ac1a1689d';
const redirect = 'https://oauth.yandex.ru/verification_code';
const nonce = () => randomBytes(32).toString('base64url');

export function createOAuth(openBrowser, connect) {
  let pending;
  async function begin() {
    const verifier = nonce();
    const state = nonce();
    pending = {verifier, state, expires: Date.now() + 300000};
    const params = new URLSearchParams({
      response_type:'code', client_id:clientId, redirect_uri:redirect,
      scope:'login:info music:api-public', state, code_challenge_method:'S256',
      code_challenge:createHash('sha256').update(verifier).digest('base64url')
    });
    try {
      await openBrowser('https://oauth.yandex.ru/authorize?' + params);
      return {ready:true};
    } catch {
      pending=undefined;
      return {message:'Не удалось открыть браузер. Проверь браузер по умолчанию.'};
    }
  }
  async function finish(input, save) {
    const flow=pending;
    if(!flow || flow.expires <= Date.now())return {message:'Открой Яндекс заново и получи новый код.'};
    let code=typeof input==='string'?input.trim():'';
    if(code.startsWith('https://')){
      let u;
      try{ u=new URL(code); }catch{}
      if(!u || u.origin+u.pathname!==redirect || u.username || u.password || u.hash ||
         u.searchParams.has('access_token') || u.searchParams.getAll('code').length!==1 ||
         u.searchParams.getAll('state').length!==1 || u.searchParams.get('state')!==flow.state)
        return {message:'Скопируй только цифры кода со страницы Яндекса.'};
      code=u.searchParams.get('code');
    }
    if(!/^\d{7}$/.test(code))return {message:'Нужны 7 цифр со страницы Яндекс OAuth. Не вводи пароль или код из SMS.'};
    pending=undefined;
    const response=await fetch('https://oauth.yandex.ru/token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      body:new URLSearchParams({grant_type:'authorization_code',code,client_id:clientId,
        code_verifier:flow.verifier,redirect_uri:redirect})
    }).catch(()=>null);
    if(!response?.ok)return {message:'Не удалось подтвердить код. Нажми «Войти с Яндекс ID» ещё раз.'};
    const data=await response.json().catch(()=>({}));
    if(typeof data.access_token!=='string'||(typeof data.scope==='string'&&!data.scope.split(/\s+/).includes('music:api-public')))
      return {message:'Яндекс не предоставил доступ к Музыке. Можно слушать фрагменты.'};
    return (await connect(data.access_token,save===true)).json();
  }
  return {begin,finish,cancel(){pending=undefined;}};
}
