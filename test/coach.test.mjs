import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { using, modelAnswer, modelDecisions } from './fixture.mjs';

test('Rule coach reproduces three prescriptions, each with evidence, action and expected effect', async (t) => {
  const f = await using(t);
  const v = (await f.call('/api/dashboard?mode=demo')).data;
  assert.equal(v.coach, 'rules');
  assert.deepEqual(
    v.plan.map((p) => [p.lift, p.sets, p.reps, p.weight]),
    [
      ['bench', 3, 5, 77.5],
      ['row', 4, 8, 60],
      ['ohp', 2, 6, 45],
    ]
  );
  assert.ok(v.plan.every((p) => p.evidence && p.action && p.effect));
  assert.equal(f.log.models.length, 0);
});
test('Model can propose less volume without inventing weights or exercise IDs', async (t) => {
  const f = await using(t, {
    model: () => modelAnswer(),
  });
  const { data } = await f.call('/api/coach', { mode: 'demo' });
  assert.equal(data.coach, 'model');
  assert.deepEqual(data.plan.map(p => p.modelReason), modelDecisions.map(d => d.reason));
  const request = f.log.models[0];
  assert.equal(request.model, 'deepseek-flash');
  assert.deepEqual(request.response_format, { type: 'json_object' });
  assert.deepEqual(request.thinking, { type: 'disabled' });
  assert.equal(request.max_tokens, 500);
  assert.match(request.messages[0].content, /JSON object with exactly 3 choices/);
  assert.match(request.messages[0].content, /"choices":\[\{"choice":/);
  assert.equal(data.plan[0].sets, 1);
  assert.equal(data.plan[0].weight, 85);
  assert.match(data.plan[0].effect, /volume/);
  assert.equal(f.log.writes.length, 0);
});
test('Model only on explicit request, anonymised input and bounded choices. No Hevy writes', async (t) => {
  const f = await using(t, {
    model: () => modelAnswer(modelDecisions.slice(0, 2)),
  });
  await f.login();
  const view = (await f.call('/api/dashboard?mode=live')).data;
  assert.equal(f.log.models.length, 0);
  const r = await f.call('/api/coach', { mode: 'live', draftId: view.draftId });
  assert.equal(r.data.coach, 'model');
  assert.equal(r.data.plan.length, 2);
  assert.equal(r.data.plan[0].modelReason, modelDecisions[0].reason);
  assert.notEqual(r.data.plan[0].modelReason, r.data.plan[0].evidence);
  assert.notEqual(r.data.draftId, view.draftId);
  assert.doesNotMatch(JSON.stringify(f.log.models), /liftA|liftB|private-user|Barbell|start_time|notes/);
  assert.ok(!Object.hasOwn(f.log.models[0], 'store'));
  assert.match(f.log.models[0].messages[0].content, /exactly 2 choices/);
  assert.equal(f.log.writes.length, 0);
});
test('Unavailable, rejected and invalid model outputs fall back to usable rule coach', async (t) => {
  for (const model of [
    undefined,
    () => {
      throw Error('unavailable');
    },
    () => new Response('', { status: 429 }),
    () => Response.json({ choices: [{ message: { content: '{"choices":["invent"]}' } }] }),
  ]) {
    const f = await using(t, { model });
    const r = await f.call('/api/coach', { mode: 'demo' });
    assert.equal(r.status, 200);
    assert.equal(r.data.coach, 'rules');
    assert.equal(r.data.plan.length, 3);
    assert.ok(r.data.plan.every(p => p.modelReason === null));
    assert.ok(r.data.coachFallback);
  }
});

test('Invalid model reasons reject the whole response without mixing AI and rule items', async t => {
  const invalid = [undefined, null, 3, [], {}, '   ', 'a'.repeat(161), '<b>text</b>',
    'some\ntext', 'visit https://example.org', 'unseen\u202Etext'];
  for (const reason of invalid) {
    const choices=modelDecisions.map((d,i)=>i===1 ? {...d,reason}:d);
    const f=await using(t,{model:()=>modelAnswer(choices)});
    const {data}=await f.call('/api/coach',{mode:'demo'});
    assert.equal(data.coach,'rules');
    assert.equal(data.coachFallback,'invalid_response');
    assert.ok(data.plan.every(p=>p.modelReason===null));
    assert.equal(data.plan[0].sets,3);
    assert.equal(f.log.writes.length,0);
  }
});

test('Markdown list markers in a model reason reject the entire batch', async (t) => {
  for (const prefix of ['', '  ']) {
    for (const marker of ['-', '*', '+', '1.']) {
      const reason = `${prefix}${marker} Training data looks stable.`;
      await t.test(JSON.stringify(reason), async (t) => {
        const choices = modelDecisions.map((d, i) => i === 1 ? { ...d, reason } : d);
        const f = await using(t, { model: () => modelAnswer(choices) });
        const rules = (await f.call('/api/dashboard?mode=demo')).data;
        const { status, data } = await f.call('/api/coach', { mode: 'demo' });
        assert.equal(status, 200);
        assert.equal(data.coach, 'rules');
        assert.equal(data.coachFallback, 'invalid_response');
        assert.deepEqual(data.plan, rules.plan);
        assert.equal(f.log.writes.length, 0);
      });
    }
  }
});

test('Model accepts plain reasons with numbers and hyphens', async (t) => {
  const reasons = [
    'Training stayed stable across 4 weeks of top-set data.',
    '  4 weeks of pulling data support a repeat set.  ',
    '82.5 kg remained the best load in the four-week window.',
  ];
  const choices = modelDecisions.map((d, i) => ({ ...d, reason: reasons[i] }));
  const f = await using(t, { model: () => modelAnswer(choices) });
  const { data } = await f.call('/api/coach', { mode: 'demo' });
  assert.equal(data.coach, 'model');
  assert.equal(data.coachFallback, null);
  assert.deepEqual(data.plan.map((p) => p.modelReason), reasons.map((reason) => reason.trim()));
});

test('Model accepts a 160-character plain reason but no unrecognised prescription fields', async t=>{
  const choices=structuredClone(modelDecisions);
  choices[0].reason='a'.repeat(160);
  const f=await using(t,{model:()=>modelAnswer(choices)});
  const {data}=await f.call('/api/coach',{mode:'demo'});
  assert.equal(data.plan[0].modelReason,choices[0].reason);
  f.tick(10 * 60_000); // Exercise a new response after the synthetic result expires.
  choices[0].weight=200;
  assert.equal((await f.call('/api/coach',{mode:'demo'})).data.coach,'rules');
});

test('DeepSeek alias and custom compatible bases use the server configuration only', async t => {
  for (const [options, provider, name] of [
    [{ keyName: 'DEEPSEEK_API_KEY' }, 'DeepSeek', 'deepseek-flash'],
    [{
      modelBase: 'https://api.deepseek.com/v1/',
      modelName: 'deepseek-v4-pro',
      expectedEndpoint: 'https://api.deepseek.com/v1/chat/completions',
    }, 'DeepSeek', 'deepseek-v4-pro'],
    [{
      modelBase: 'https://models.example.org/private/route/v1///',
      modelName: 'example-chat',
      expectedEndpoint: 'https://models.example.org/private/route/v1/chat/completions',
    }, 'models.example.org', 'example-chat'],
  ]) {
    const f = await using(t, { ...options, model: () => modelAnswer() });
    const dashboard = await f.call('/api/dashboard?mode=demo');
    assert.equal(dashboard.data.modelAvailable, true);
    assert.equal(dashboard.data.modelProvider, provider);
    assert.doesNotMatch(dashboard.raw, /private\/route|modelKey|modelEndpoint/);
    assert.equal(f.log.models.length, 0);
    const { data } = await f.call('/api/coach', { mode: 'demo', model: 'ignored', baseURL: 'https://ignored.invalid/' });
    assert.equal(data.coach, 'model');
    const [req] = f.log.models;
    assert.equal(req.model, name);
    assert.deepEqual(req.response_format, { type: 'json_object' });
    assert.equal('thinking' in req, provider === 'DeepSeek');
    assert.equal('store' in req, false);
  }
});

test('legacy OpenAI configuration retains its own endpoint, schema and no-store setting', async t => {
  const f = await using(t, {
    keyName: 'OPENAI_API_KEY', model: () => modelAnswer(),
    expectedEndpoint: 'https://api.openai.com/v1/chat/completions',
  });
  assert.equal((await f.call('/api/dashboard?mode=demo')).data.modelProvider, 'OpenAI');
  assert.equal((await f.call('/api/coach', { mode:'demo' })).data.coach, 'model');
  const [req] = f.log.models;
  assert.equal(req.store, false);
  assert.ok(!('thinking' in req));
  assert.equal(req.response_format.type, 'json_schema');
  const item = req.response_format.json_schema.schema.properties.choices.items;
  assert.deepEqual(item.required, ['choice', 'reason']);
  assert.equal(item.additionalProperties, false);
});

test('bad model configuration or credentials for another provider keep the rules available', async t => {
  for (const options of [
    { modelBase: 'not a URL' }, { modelBase: 'http://gateway.example/v1' },
    { modelBase: 'https://user:pass@gateway.example/v1' },
    { modelBase: 'https://gateway.example/v1?param=x' }, { modelBase: 'https://gateway.example/v1#test' },
    { modelBase: 'https://api.deepseek.com', keyName: 'OPENAI_API_KEY' },
    { modelBase: 'https://gateway.example/v1', keyName: 'DEEPSEEK_API_KEY' },
  ]) {
    const f = await using(t, { model: () => modelAnswer(), modelName: 'example', ...options });
    const view = (await f.call('/api/dashboard?mode=demo')).data;
    assert.equal(view.modelAvailable, false);
    assert.equal(view.modelProvider, null);
    const r = await f.call('/api/coach', { mode: 'demo' });
    assert.equal(r.data.coachFallback, 'unconfigured');
    assert.deepEqual(r.data.plan,view.plan);
    assert.equal(f.log.models.length,0);
  }
});

test('DeepSeek empty, truncated, refused or malformed completions fall back as one batch without retry', async t => {
  const valid = JSON.stringify({choices:modelDecisions});
  for (const [content, finish, refusal] of [
    ['   ', 'stop'], [valid, 'length'], [valid, 'content_filter'], [valid, 'stop', 'refused'],
    ['{', 'stop'], [JSON.stringify({ choices: modelDecisions, other: true }), 'stop'],
    [JSON.stringify({ choices: modelDecisions.slice(1) }), 'stop'],
    [JSON.stringify({ choices: [{choice:'other',reason:'Invalid action.'}, ...modelDecisions.slice(1)] }), 'stop'],
  ]) {
    const f = await using(t, { model: () => Response.json({ choices:[
      {finish_reason:finish,message:{content,refusal,reasoning_content:'private model output'}},
    ]}) });
    const rules = (await f.call('/api/dashboard?mode=demo')).data;
    const r = await f.call('/api/coach',{mode:'demo'});
    assert.equal(r.status,200);
    assert.equal(r.data.coach,'rules');
    assert.deepEqual(r.data.plan,rules.plan);
    assert.equal(f.log.models.length,1);
    assert.doesNotMatch(r.raw+JSON.stringify(f.log.diagnostics), /private model output/);
    assert.equal(f.log.writes.length,0);
  }
});

test('cache only synthetic successes and never reuse them for live data', async t => {
  const f = await using(t, { model: async () => {
    return modelAnswer(f.log.models.length === 2 ? modelDecisions.slice(0, 2) : modelDecisions);
  } });
  const demo = () => f.call('/api/coach', { mode:'demo' });
  assert.equal((await demo()).data.coach,'model');
  assert.equal((await demo()).data.coach,'model');
  assert.equal(f.log.models.length,1);
  await f.login();
  const {data} = await f.call('/api/dashboard?mode=live');
  const live = await f.call('/api/coach',{mode:'live',draftId:data.draftId});
  assert.equal(live.data.coach,'model');
  assert.equal(live.data.plan.length,2);
  assert.equal(f.log.models.length,2);
  f.tick(600_000);
  await demo();
  assert.equal(f.log.models.length,3);
});

test('live quota falls back to rules and keeps the draft usable', async t => {
  const f = await using(t,{model:()=>modelAnswer(modelDecisions.slice(0,2))});
  await f.login();
  let {data} = await f.call('/api/dashboard?mode=live');
  const original = data.plan;
  for (let i=0;i<4;i++) {
    ({data}=await f.call('/api/coach',{mode:'live',draftId:data.draftId}));
    assert.equal(data.coach,i<3?'model':'rules');
  }
  assert.equal(data.coachFallback,'rate_limited');
  assert.deepEqual(data.plan,original);
  assert.equal(f.log.models.length,3);
  f.tick(60000);
  const retry=await f.call('/api/coach',{mode:'live',draftId:data.draftId});
  assert.equal(retry.data.coach,'model');
  assert.equal(f.log.writes.length,0);
});

test('anonymous demo cannot bypass quotas via a cache hit, body fields, or later login', async t => {
  const f = await using(t, { model: () => modelAnswer(), limits: { MODEL_IP_DAILY_LIMIT: '1' } });
  const rules = (await f.call('/api/dashboard?mode=demo')).data.plan;
  const ask = () => f.call('/api/coach', { mode:'demo', ip:'192.0.2.5', user:'ignored' });
  assert.equal((await f.call('/api/coach', { mode:'demo' })).data.coach, 'model');
  for (const login of [false, true]) {
    if (login) await f.login();
    const {data, status} = await ask();
    assert.equal(status, 200);
    assert.equal(data.coachFallback, 'daily_limit');
    assert.equal(data.coach, 'rules');
    assert.deepEqual(data.plan, rules);
  }
  assert.equal(f.log.models.length, 1);
});

test('live account daily quota survives refresh, mode changes and new sessions', async t => {
  let id = 'private-alice';
  const f = await using(t, {
    model: () => modelAnswer(modelDecisions.slice(0, 2)), userId: () => id,
    limits: { MODEL_USER_DAILY_LIMIT: '1' },
  });
  async function live(expected) {
    const {data: view} = await f.call('/api/dashboard?mode=live');
    const response = await f.call('/api/coach', {mode:'live', draftId:view.draftId});
    assert.equal(response.status, 200);
    assert.equal(response.data.coach, expected);
    assert.ok(response.data.draftId);
    if (expected === 'rules') {
      assert.equal(response.data.coachFallback, 'daily_limit');
      assert.deepEqual(response.data.plan, view.plan);
    }
    assert.doesNotMatch(response.raw + JSON.stringify(f.log), /private-alice|private-bob|127\.0\.0\.1/);
  }
  await f.login();
  await live('model');
  f.tick(3600_000);
  await live('rules');
  assert.ok(f.log.grants.includes('refresh_token'));
  assert.equal((await f.call('/api/coach', {mode:'demo'})).data.coachFallback, 'daily_limit');
  await f.login();
  await live('rules');
  id = 'private-bob';
  await f.login();
  await live('model');
  assert.equal(f.log.models.length, 2);
  assert.equal(f.log.writes.length, 0);
});

test('anonymous user and global limits apply on day one, reset at Shanghai midnight', async t => {
  for (const name of ['MODEL_USER_DAILY_LIMIT', 'MODEL_GLOBAL_DAILY_LIMIT']) {
    const f = await using(t, { model: () => modelAnswer(), limits: { [name]: '1' } });
    const ask = async () => (await f.call('/api/coach', { mode:'demo' })).data;
    assert.equal((await ask()).coach, 'model');
    f.tick(12 * 3600_000 - 1);
    assert.equal((await ask()).coachFallback, 'daily_limit');
    assert.equal(f.log.models.length, 1);
    f.tick(1);
    assert.equal((await ask()).coach, 'model');
    assert.equal(f.log.models.length, 2);
  }
});

test('disabled or invalid limits block provider calls without disabling the local plan', async t => {
  for (const cap of ['0', 'malformed']) {
    const f = await using(t, { model: () => modelAnswer(), limits: { MODEL_GLOBAL_DAILY_LIMIT: cap } });
    const {data} = await f.call('/api/coach', {mode:'demo'});
    assert.equal(data.coachFallback, 'daily_limit');
    assert.equal(data.plan.length, 3);
    assert.equal(f.log.models.length, 0);
  }
});

test('anonymous HTTPS clients share the global cap while keeping their own IP allowance', async t => {
  const origin = 'https://plateau.example.org';
  const f = await using(t, {
    redirectUri: origin + '/oauth/callback', model: () => modelAnswer(),
    limits: { MODEL_IP_DAILY_LIMIT: '1', MODEL_GLOBAL_DAILY_LIMIT: '2' },
  });
  const ask = (ip, forwarded) => new Promise((resolve, reject) => {
    const req = request(f.origin + '/api/coach', { method: 'POST', headers: {
      origin, host: new URL(origin).host, 'content-type': 'application/json',
      'x-forwarded-proto': 'https', 'cf-connecting-ip': ip, 'x-forwarded-for': forwarded,
    } }, res => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => resolve(JSON.parse(raw)));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ mode: 'demo' }));
  });
  assert.equal((await ask('192.0.2.1', '192.0.2.2')).coach, 'model');
  assert.equal((await ask('::ffff:192.0.2.1', '192.0.2.3')).coachFallback, 'daily_limit');
  assert.equal((await ask('192.0.2.2', '192.0.2.3')).coach, 'model');
  assert.equal((await ask('192.0.2.3', '192.0.2.4')).coachFallback, 'daily_limit');
  assert.equal(f.log.models.length, 1);
  assert.doesNotMatch(JSON.stringify(f.log), /192\.0\.2\./);
});
