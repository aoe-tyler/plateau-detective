import test from 'node:test';
import assert from 'node:assert/strict';
import {using,modelAnswer} from './fixture.mjs';
import {buildBody} from '../public/payload.mjs';

function expectEvent(f, response, stage, category, status) {
  assert.match(response.requestId ?? '', /^[a-f0-9-]{36}$/);
  const events=f.log.diagnostics.map(line=>JSON.parse(line));
  for(const e of events) assert.deepEqual(Object.keys(e).sort(),['category','requestId','stage','status']);
  const found=events.find(e=>e.requestId===response.requestId && e.stage===stage);
  assert.ok(found,'diagnostic with matching response ID and stage');
  assert.equal(found.category,category);
  assert.equal(found.status,status);
  return found;
}

test('Correlated diagnostics distinguish model failures without fake tokens, request body or raw errors',async t=>{
  const cases=[
    [{model:()=>{},modelFailure:true},'transport',502],
    [{model:()=>new Response('private-upstream-detail',{status:429})},'upstream_http',429],
    [{model:()=>modelAnswer([{choice:'trim'},{choice:'repeat'}])},'invalid_reason',502],
    [{model:()=>modelAnswer()},'invalid_response',502],
    [{model:()=>new Response('bad json')},'invalid_json',502],
    [{model:()=>{throw new DOMException('private-upstream-detail','TimeoutError')}},'timeout',504]
  ];
  for(const [options,category,status] of cases){
    const f=await using(t,options);
    await f.login();
    const live=await f.call('/api/dashboard?mode=live');
    const response=await f.call('/api/coach',{mode:'live',draftId:live.data.draftId,private:'private-body'});
    assert.equal(response.status,200);
    assert.equal(response.data.coach,'rules');
    assert.notEqual(response.requestId,live.requestId);
    const e=expectEvent(f,response,'model',category,status);
    assert.ok(!f.log.diagnostics.join('').includes(live.data.draftId));
    assert.ok(!/private-body|test-code|Bearer|Barbell|modelKey|authorization|stack|payload/i.test(f.log.diagnostics.join('')));
    if(category==='invalid_reason') console.log('Captured redacted diagnostic',JSON.stringify(e));
  }
});
test('Unexpected 500 has a fresh server ID and a closed diagnostic schema', async t=>{
  const options={};
  const f=await using(t,options);
  await f.login();
  options.clockFail=true;
  const response=await f.call('/api/dashboard?mode=live&private=private-query');
  assert.equal(response.status,500);
  expectEvent(f,response,'session','unexpected',500);
  assert.ok(!f.log.diagnostics.join('').includes('private-query'));
  assert.ok(!response.raw.includes('private-clock-detail'));
});
test('OAuth exchange, refresh, Hevy read and write errors log only safe stage, category and status',async t=>{
  const f=await using(t,{tokenFail:true});
  const start=await f.begin();
  expectEvent(f,await f.call(start.callback),'oauth.exchange','upstream_http',400);
  const g=await using(t,{refreshFail:true});
  await g.login();
  g.tick(3600001);
  expectEvent(g,await g.call('/api/dashboard?mode=live'),'oauth.refresh','upstream_http',400);
  const h=await using(t,{readError:429});
  await h.login();
  expectEvent(h,await h.call('/api/dashboard?mode=live'),'hevy.read','upstream_http',429);
  const w=await using(t,{writeError:403});
  await w.login();
  const {data}=await w.call('/api/dashboard?mode=live');
  const result=await w.call('/api/routines',{draftId:data.draftId,confirm:true,lifts:[data.plan[0].lift],payload:buildBody([data.plan[0]])});
  expectEvent(w,result,'hevy.write','upstream_http',403);
  assert.equal(w.log.writes.length,1);
});
