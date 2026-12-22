import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient,origin} from '../backend.mjs';
const request=(path,method='GET')=>new Request(origin+path,{method});
test('isolated shell and guest mode',async()=>{
  const client=createClient({});
  assert.equal((await client.handle(request('/'))).status,200);
  assert.equal((await client.handle(new Request('https://example.com/'))).status,403);
  assert.equal((await client.handle(request('/api/library?uid=1'))).status,403);
  assert.equal((await client.handle(request('/api/connect','POST'))).status,405);
  assert.equal((await client.connect('invalid')).status,400);
});
test('account handling, persistence, logout and no token in responses',async t=>{
  const sample='test-only-'.repeat(4);
  let saved=null;
  const client=createClient({save:value=>{saved=value;},erase:()=>{saved=null;}});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(new URL(url).origin,'https://api.music.yandex.net');
    assert.equal(options.redirect,'manual');
    assert.equal(options.headers.Authorization,'OAuth '+sample);
    return Response.json({result:url.endsWith('/account/status')?{account:{uid:42,displayName:'Test'}}:[]});
  });
  const result=await client.connect(sample,true);
  assert.equal(result.status,200);assert.equal(saved,sample);assert.ok(!(await result.text()).includes(sample));
  assert.equal((await client.handle(request('/api/library?uid=777'))).status,403);
  await client.handle(request('/api/session','DELETE'));
  assert.equal(saved,null);assert.equal((await (await client.handle(request('/api/session'))).json()).account,null);
});
test('denied token is never saved',async t=>{
  let stored=false;
  const client=createClient({save:()=>{stored=true;}});
  t.mock.method(globalThis,'fetch',async()=>Response.json({}, {status:403}));
  assert.equal((await client.connect('mock-denied-'.repeat(4),true)).status,403);
  assert.equal(stored,false);
});

import {clientId} from '../oauth.mjs';

function oauthFixture(t, {library=200,likes=200,owner=clientId}={}) {
  const calls=[];
  let saved=null;
  const token='test-only-'.repeat(4);
  const client=createClient({save:value=>{saved=value;},erase:()=>{saved=null;}});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const u=new URL(url);
    calls.push(u.pathname);
    assert.equal(options.redirect,u.hostname==='login.yandex.ru'?'error':'manual');
    assert.equal(options.headers.Authorization,'OAuth '+token);
    assert.equal(u.searchParams.has('oauth_token'),false);
    if(u.href==='https://login.yandex.ru/info?format=json')
      return Response.json({id:'42',client_id:owner,display_name:'Test'});
    assert.equal(u.origin,'https://api.music.yandex.net');
    if(u.pathname==='/users/42/playlists/list')return Response.json({result:[]},{status:library});
    if(u.pathname==='/users/42/likes/tracks')return Response.json({result:{library:{tracks:[]}}},{status:likes});
    throw Error('unexpected endpoint');
  });
  return {client,token,calls,get saved(){return saved;}};
}

test('OAuth identity and collection do not depend on the Music account-status endpoint',async t=>{
  const c=oauthFixture(t);
  const result=await (await c.client.connectOAuth(c.token,true)).json();
  assert.deepEqual(result.account,{uid:'42',name:'Test'});
  assert.deepEqual(c.calls,['/info','/users/42/playlists/list']);
  assert.ok(c.saved);
  assert.equal((await c.client.restore(c.saved)).status,200);
  assert.equal(c.calls[2],'/info');
  assert.equal(JSON.stringify(result).includes(c.token),false);
  assert.equal((await c.client.handle(request('/api/library?uid=100'))).status,403);
});

test('likes can be available independently from playlists',async t=>{
  const c=oauthFixture(t,{library:403});
  const result=await (await c.client.connectOAuth(c.token,false)).json();
  assert.equal(result.account.uid,'42');
  assert.equal(result.libraryStatus,403);
  assert.deepEqual(c.calls,['/info','/users/42/playlists/list','/users/42/likes/tracks']);
  assert.equal(c.saved,null);
});

test('confirmed ID without Music access retains only the name and logs out',async t=>{
  const c=oauthFixture(t,{library:403,likes:403});
  const result=await (await c.client.connectOAuth(c.token,true)).json();
  assert.deepEqual(result,{account:null,owned:[],identity:'Test',musicStatus:403});
  assert.equal(c.saved,null);
  assert.deepEqual(await (await c.client.handle(request('/api/session'))).json(),result);
  assert.equal((await c.client.handle(request('/api/library?uid=42'))).status,403);
  await c.client.handle(request('/api/session','DELETE'));
  assert.equal((await (await c.client.handle(request('/api/session'))).json()).identity,undefined);
});

test('no music scope makes no Music request and wrong application identity is rejected',async t=>{
  const c=oauthFixture(t);
  const result=await (await c.client.connectOAuth(c.token,true,false)).json();
  assert.equal(result.identity,'Test');
  assert.deepEqual(c.calls,['/info']);
  assert.equal(c.saved,null);
  const other=oauthFixture(t,{owner:'another-client'});
  assert.equal((await other.client.connectOAuth(other.token,true)).status,403);
  assert.deepEqual(other.calls,['/info']);
  assert.equal(other.saved,null);
});
