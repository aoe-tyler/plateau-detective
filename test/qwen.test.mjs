import test from 'node:test';
import assert from 'node:assert/strict';
import { modelSettings } from '../src/model.mjs';
import { using, modelAnswer, modelDecisions } from './fixture.mjs';

const base = 'https://test-space.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
const expectedEndpoint = base + '/chat/completions';
const options = { keyName: 'QWEN_API_KEY', expectedEndpoint, model: () => modelAnswer(), limits: { QWEN_BASE_URL: base } };

test('Qwen is pinned to the workspace, never sends its key to another endpoint, and fails closed', () => {
  const env = { QWEN_API_KEY: 'sk-ws-abcdefghij-12345', QWEN_BASE_URL: base, MODEL_API_KEY: 'legacy-fixture' };
  const valid = modelSettings(env);
  assert.equal(valid.model, 'qwen-plus');
  assert.equal(valid.modelProvider, 'Qwen');
  assert.equal(valid.modelEndpoint, expectedEndpoint);
  const dotted = 'sk-ws-H.' + 'X'.repeat(2048) + '.' + 'Y'.repeat(2039);
  assert.equal(modelSettings({...env,QWEN_API_KEY:dotted}).modelKey, dotted);
  assert.deepEqual(modelSettings({...env,QWEN_API_KEY:dotted+'X'}), {});
  assert.equal(valid.modelLiveRetention, null);
  assert.equal(modelSettings({ ...env, QWEN_MODEL: 'qwen-plus-2026-12-01' }).model, 'qwen-plus-2026-12-01');
  for (const url of ['https://example.com', base+':443', base+'#x', base+'?x', base+'/chat/completions', base.replace('maas.aliyuncs.com','maas.aliyuncs.com.example.net')]) {
    assert.deepEqual(modelSettings({...env,QWEN_BASE_URL:url}), {});
  }
  assert.deepEqual(modelSettings({MODEL_API_KEY: env.QWEN_API_KEY}), {});
  assert.deepEqual(modelSettings({...env,QWEN_API_KEY:''}), {});
  assert.equal(modelSettings({...env,QWEN_HEVY_ENABLED:'true'}).modelLiveRetention,null);
  assert.equal(modelSettings({...env,QWEN_HEVY_RETENTION:'Test retention, not enabled.'}).modelLiveRetention,null);
});

test('Qwen Demo uses JSON mode without thinking and the privacy notice names the configured provider', async t => {
  const f = await using(t, options);
  const privacy = await f.call('/privacy');
  assert.equal(privacy.status, 200);
  assert.match(privacy.raw, /Alibaba Cloud Model Studio \(Qwen\), Beijing region/);
  assert.match(privacy.raw, /Connected Hevy data is not sent/);
  assert.doesNotMatch(privacy.raw, /id="qwen-policy" hidden/);
  assert.equal(f.log.models.length, 0);
  assert.equal((await f.call('/api/dashboard?mode=demo')).data.modelProvider, 'Qwen');
  assert.equal((await f.call('/api/coach', {mode:'demo'})).data.coach,'model');
  const body = f.log.models[0];
  assert.equal(body.model, 'qwen-plus');
  assert.equal(body.enable_thinking, false);
  assert.deepEqual(body.response_format,{type:'json_object'});
  assert.equal(body.thinking, undefined);
  await f.login();
  const {data:live} = await f.call('/api/dashboard?mode=live');
  assert.equal(live.modelAvailable,false);
  assert.equal((await f.call('/api/coach',{mode:'live',draftId:live.draftId})).data.coachFallback,'demo_only');
  assert.equal(f.log.models.length, 1);
});

test('Enabled Qwen live flow discloses retention, sends only a summary after an explicit request, and keeps quota', async t => {
  const retention = 'Test-only <retention> statement: seven days.';
  const f = await using(t, { ...options, model: () => modelAnswer(modelDecisions.slice(0,2)), limits: {
    ...options.limits, QWEN_HEVY_ENABLED:'true', QWEN_HEVY_RETENTION:retention, MODEL_USER_DAILY_LIMIT:'1',
  }});
  assert.match((await f.call('/privacy')).raw, /Test-only &lt;retention&gt; statement/);
  await f.login();
  const {data:live} = await f.call('/api/dashboard?mode=live');
  assert.equal(live.modelAvailable,true);
  assert.equal(live.modelLiveRetention,retention);
  assert.equal(f.log.models.length,0);
  assert.equal((await f.call('/api/coach',{mode:'live',draftId:live.draftId})).status,400);
  assert.equal(f.log.models.length,0);
  const {data:coach} = await f.call('/api/coach',{mode:'live',draftId:live.draftId,shareWithQwen:true});
  assert.equal(coach.coach,'model');
  assert.equal(coach.plan.length,2);
  assert.doesNotMatch(JSON.stringify(f.log.models),/private-user|liftA|liftB|Barbell|start_time|notes/);
  const {data:limited} = await f.call('/api/coach',{mode:'live',draftId:coach.draftId,shareWithQwen:true});
  assert.equal(limited.coachFallback,'daily_limit');
  assert.equal(f.log.models.length,1);
  assert.equal(f.log.writes.length,0);
});
