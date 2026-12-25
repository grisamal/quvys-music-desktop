import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {clientId,legacyClientId,legacyTokenUrl,createOAuth,manualTokenUrl} from '../oauth.mjs';
import {parseManualToken} from '../site/token.js';

test('manual login and the login guide explicitly select the Yandex token display page',async()=>{
  const u=new URL(manualTokenUrl);
  assert.equal(u.origin+u.pathname,'https://oauth.yandex.ru/authorize');
  assert.deepEqual([...u.searchParams],[['response_type','token'],['client_id',clientId],
    ['redirect_uri','https://oauth.yandex.ru/verification_code']]);
  const old=new URL(legacyTokenUrl);
  assert.equal(old.origin+old.pathname,'https://oauth.yandex.ru/authorize');
  assert.deepEqual([...old.searchParams],[['response_type','token'],['client_id',legacyClientId]]);
  assert.equal(legacyClientId,'23cabbbdc6cd418abb4b39c32c41195d');
  const guide=await readFile(new URL('../LOGIN.md',import.meta.url),'utf8');
  assert.ok(guide.includes(']('+manualTokenUrl+')'));
  assert.ok(guide.includes(']('+legacyTokenUrl+')'));
});
test('manual token field accepts a bare token or an address returned from Yandex',()=>{
  const token='A'.repeat(27)+'_-';
  assert.equal(parseManualToken(token),token);
  assert.equal(parseManualToken('OAuth '+token),token);
  assert.equal(parseManualToken('https://oauth.yandex.ru/verification_code#access_token='+token+'&expires_in=3600'),token);
  assert.equal(parseManualToken('https://music.yandex.ru/#access_token='+token),token);
  assert.equal(parseManualToken('https://oauth.yandex.ru/verification_code?access_token='+encodeURIComponent(token+'/=')),token+'/=');
  assert.equal(parseManualToken('1234567'),null);
  assert.equal(parseManualToken('https://oauth.yandex.ru/verification_code'),null);
});

function setup(t){
  let params,stored,calls=0;
  const oauth=createOAuth(async url=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://oauth.yandex.ru');
    assert.equal(u.pathname,'/authorize');
    params=u.searchParams;
    assert.equal(params.get('response_type'),'code');
    assert.equal(params.get('redirect_uri'),'https://oauth.yandex.ru/verification_code');
    assert.equal(params.get('code_challenge_method'),'S256');
  },async(token,save)=>{
    stored={token,save};
    return Response.json({account:{uid:'42'}});
  });
  t.mock.method(globalThis,'fetch',async(url,{body,redirect})=>{
    calls++;
    assert.equal(url,'https://oauth.yandex.ru/token');assert.equal(redirect,'error');
    assert.equal(body.get('code'),'0123456');
    assert.equal(body.get('client_secret'),null);
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),params.get('code_challenge'));
    return Response.json({access_token:'test-only'});
  });
  return {oauth,get params(){return params;},get stored(){return stored;},get calls(){return calls;}};
}
test('Yandex code is exchanged once by the initiating client',async t=>{
  const c=setup(t);assert.ok((await c.oauth.begin()).ready);
  assert.deepEqual(await c.oauth.finish('0123456',true),{account:{uid:'42'}});
  assert.deepEqual(c.stored,{token:'test-only',save:true});
  assert.ok((await c.oauth.finish('0123456')).message);assert.equal(c.calls,1);
});
test('rejects token fragments, foreign origins, wrong state, malformed and stale codes',async t=>{
  const c=setup(t);await c.oauth.begin();
  const url='https://oauth.yandex.ru/verification_code?code=0123456&state='+c.params.get('state');
  for(const s of ['123',url+'#access_token=invalid',url.replace('oauth.yandex.ru','example.org'),url+'bad',url+'&code=0123456'])
    assert.ok((await c.oauth.finish(s)).message);
  assert.equal(c.calls,0);assert.ok((await c.oauth.finish(url)).account);
  await c.oauth.begin();c.oauth.cancel();assert.ok((await c.oauth.finish('0123456')).message);assert.equal(c.calls,1);
});

test('grouped codes keep every digit including leading zeros and integers beyond Number precision', async t => {
  const values = [];
  t.mock.method(globalThis,'fetch',async(url,{body}) => {
    assert.equal(url,'https://oauth.yandex.ru/token');
    values.push(body.get('code'));
    return Response.json({access_token:'test-only',scope:'login:info music:api-public'});
  });
  const oauth=createOAuth(async()=>{},async()=>Response.json({account:{uid:'42'}}));
  for (const [input,expected] of [
    ['0012 3456\u00a07890\u202f1234','0012345678901234'],
    ['9999999999999999','9999999999999999'],
    ['1234-5678-9876-5432','1234567898765432'],
    ['001 23 45','0012345'],
  ]) {
    await oauth.begin();
    assert.ok((await oauth.finish(input)).account);
    assert.equal(values.at(-1),expected);
  }
  assert.equal(values.length,4);
});

test('rejects arbitrary text without a request, preserves the attempt and never exchanges twice', async t => {
  const pending=setup(t);
  await pending.oauth.begin();
  for (const input of ['123456','12345678','123456789012345','12345678901234567','text 0123456','0123456x','1234/567','123_4567','+0123456','']) {
    assert.equal((await pending.oauth.finish(input)).inputError,true);
  }
  assert.equal(pending.calls,0);
  const responses=await Promise.all([pending.oauth.finish('0123456'),pending.oauth.finish('0123456')]);
  assert.ok(responses[0].account);
  assert.equal(responses[1].restart,true);
  assert.equal(pending.calls,1);
});

test('the ten-minute attempt expires without sending a stale code', async t => {
  let now=100;
  t.mock.method(Date,'now',()=>now);
  const c=setup(t);
  await c.oauth.begin();
  now+=310000;
  assert.ok((await c.oauth.finish('0123456')).account);
  await c.oauth.begin();
  now+=600000;
  assert.equal((await c.oauth.finish('0123456')).restart,true);
  assert.equal(c.calls,1);
});

test('distinguishes expired, rejected, network and Music errors without echoing provider data', async t => {
  let response;
  const oauth=createOAuth(async()=>{},async(_token,_save,musicAllowed)=>
    Response.json({message:musicAllowed?'Ошибка API Яндекс Музыки':'Яндекс не предоставил доступ'}, {status:403}));
  t.mock.method(globalThis,'fetch',async()=>{if(!response)throw Error('offline');return response;});
  for (const [body,status,pattern] of [
    [{error:'invalid_grant'},400,/устарел/],
    [{error:'bad_verification_code'},400,/отклонил формат/],
    [{error:'invalid_client'},400,/настройки приложения/],
    [{},429,/частоту/],
    [null,0,/связи/],
    [{access_token:'test-only',scope:'login:info'},200,/не предоставил/],
    [{access_token:'test-only',scope:'music:api-public'},200,/API Яндекс Музыки/]
  ]) {
    response=body?Response.json({...body,error_description:'do not echo this'}, {status}):null;
    await oauth.begin();
    const result=await oauth.finish('1234567890123456');
    assert.equal(result.restart,true);
    assert.match(result.message,pattern);
    assert.doesNotMatch(JSON.stringify(result),/test-only|do not echo|1234567890123456/);
  }
});

test('mixed-case 16-character codes are opaque, including on the matching redirect', async t => {
  const values = [];
  let state;
  t.mock.method(globalThis,'fetch',async(url,{body}) => {
    assert.equal(url,'https://oauth.yandex.ru/token');
    values.push(body.get('code'));
    return Response.json({access_token:'test-only'});
  });
  const oauth=createOAuth(async url=>{state=new URL(url).searchParams.get('state');},async()=>Response.json({account:{uid:'42'}}));
  for (const [raw,expected] of [
    ['0aBc9xYzAbCdEfGH','0aBc9xYzAbCdEfGH'],
    ['aB_C-3xy77kP9qW8','aB_C-3xy77kP9qW8'],
    ['\u200bAb1C DEfg 2h3I 4j5K\u200e','Ab1CDEfg2h3I4j5K']
  ]) {
    await oauth.begin();
    assert.ok((await oauth.finish(raw)).account);
    assert.equal(values.at(-1),expected);
  }
  await oauth.begin();
  const link='https://oauth.yandex.ru/verification_code?code=0aBc9xYzAbCdEfGH&state='+state;
  assert.equal((await oauth.finish(link+'wrong')).inputError,true);
  assert.equal((await oauth.finish('0aBc9xYzAbCdEfGН')).inputError,true); // Cyrillic Н
  assert.ok((await oauth.finish(link)).account);
  assert.equal(values.at(-1),'0aBc9xYzAbCdEfGH');
  assert.equal(values.length,4);
});
