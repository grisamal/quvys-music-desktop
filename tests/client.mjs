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
