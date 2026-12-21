import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createOAuth} from '../oauth.mjs';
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
