import test from 'node:test';
import assert from 'node:assert/strict';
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
  const item = f.log.models[0].response_format.json_schema.schema.properties.choices.items;
  assert.deepEqual(item.required, ['choice','reason']);
  assert.equal(item.additionalProperties, false);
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
  assert.equal(f.log.models[0].store, false);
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
  choices[0].weight=200;
  assert.equal((await f.call('/api/coach',{mode:'demo'})).data.coach,'rules');
});
