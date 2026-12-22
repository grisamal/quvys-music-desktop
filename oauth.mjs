import {createHash, randomBytes} from 'node:crypto';

const clientId = '3f92e302ba6b48b3a1f37e9ac1a1689d';
const redirect = 'https://oauth.yandex.ru/verification_code';
const nonce = () => randomBytes(32).toString('base64url');
const lifetime = 10 * 60 * 1000;

function readCode(input, state) {
  let value = typeof input === 'string' ? input.trim() : '';
  if (value.length > 1024) return '';
  if (value.startsWith('https://')) {
    let url;
    try { url = new URL(value); } catch { return ''; }
    if (url.origin + url.pathname !== redirect || url.username || url.password || url.hash ||
        url.searchParams.has('access_token') || url.searchParams.getAll('code').length !== 1 ||
        url.searchParams.getAll('state').length !== 1 || url.searchParams.get('state') !== state) return '';
    value = url.searchParams.get('code');
  }
  // Keep the code as text. Numeric conversion loses leading zeros and can
  // round 16-digit values. Only accept separators between digit groups.
  if (!/^[0-9]+(?:[\s\u200B\u2010\u2011-]+[0-9]+)*$/u.test(value)) return '';
  const digits = value.replace(/[\s\u200B\u2010\u2011-]/gu, '');
  return digits.length === 7 || digits.length === 16 ? digits : '';
}

function exchangeFailure(response, data) {
  if (!response) return 'Нет связи с Яндекс OAuth. Проверь подключение и запроси новый код.';
  if (response.status === 429) return 'Яндекс ограничил частоту входов. Подожди немного и запроси новый код.';
  if (response.status >= 500) return 'Яндекс OAuth временно недоступен. Попробуй войти позже.';
  switch (data?.error) {
    case 'bad_verification_code':
      return 'Яндекс отклонил формат кода. Запроси новый код и скопируй его целиком со страницы Яндекс OAuth.';
    case 'invalid_grant':
      return 'Код устарел, уже использован или относится к другой попытке. Нажми «Войти с Яндекс ID» и вставь новый код.';
    case 'invalid_client':
    case 'unauthorized_client':
      return 'Яндекс не разрешил вход этому приложению. Нужно проверить настройки приложения в Яндекс OAuth.';
    case 'invalid_scope':
      return 'Яндекс отклонил запрошенные права. Проверь разрешения приложения для Музыки.';
    default:
      return 'Яндекс не подтвердил вход. Запроси новый код через «Войти с Яндекс ID».';
  }
}

export function createOAuth(openBrowser, connect) {
  let pending;
  async function begin() {
    const verifier = nonce();
    const state = nonce();
    const flow = {verifier, state, expires: Date.now() + lifetime};
    pending = flow;
    const params = new URLSearchParams({
      response_type:'code', client_id:clientId, redirect_uri:redirect,
      scope:'login:info music:api-public', state, code_challenge_method:'S256',
      code_challenge:createHash('sha256').update(verifier).digest('base64url')
    });
    try {
      await openBrowser('https://oauth.yandex.ru/authorize?' + params);
      return {ready:true};
    } catch {
      if (pending === flow) pending = undefined;
      return {restart:true, message:'Не удалось открыть браузер. Проверь браузер по умолчанию.'};
    }
  }
  async function finish(input, save) {
    const flow = pending;
    if (!flow || flow.expires <= Date.now()) {
      pending = undefined;
      return {restart:true, message:'Открой Яндекс заново и получи новый код.'};
    }
    const code = readCode(input, flow.state);
    if (!code) return {inputError:true, message:'Вставь 7 или 16 цифр со страницы Яндекс OAuth. Пробелы можно оставить. Не вводи пароль или код из SMS.'};
    pending = undefined;
    const response = await fetch('https://oauth.yandex.ru/token', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
      body:new URLSearchParams({grant_type:'authorization_code',code,client_id:clientId,
        code_verifier:flow.verifier,redirect_uri:redirect})
    }).catch(() => null);
    const data = response ? await response.json().catch(() => null) : null;
    if (!response?.ok || data?.error || typeof data?.access_token !== 'string')
      return {restart:true, message:exchangeFailure(response, data)};
    if (typeof data.scope === 'string' && !data.scope.split(/\s+/).includes('music:api-public'))
      return {restart:true, message:'Яндекс ID подтвердил вход, но не предоставил доступ к Музыке. Можно слушать фрагменты.'};
    const result = await connect(data.access_token, save === true);
    if ([401,403].includes(result.status))
      return {restart:true, message:'Яндекс ID подтвердил вход, но API Яндекс Музыки отказал в доступе. Проверь разрешения приложения для Музыки.'};
    const profile = await result.json();
    return result.ok ? profile : {restart:true, message:profile.message};
  }
  return {begin,finish,cancel(){pending=undefined;}};
}
