import test from 'node:test';
import assert from 'node:assert/strict';
import { modelBudget, modelSettings } from '../src/model.mjs';
import { createCoach } from '../src/coach.mjs';
import { demo } from '../src/demo.mjs';
import { analyse } from '../src/analysis.mjs';
import { modelAnswer } from './fixture.mjs';
import { randomUUID } from 'node:crypto';

test('overlapping demo calls share one provider request and a failure is not cached', async () => {
  let release, calls = 0;
  const coach = createCoach(modelSettings({ MODEL_API_KEY: randomUUID() }), async () => {
    if (++calls === 1) return new Promise(resolve => { release = resolve; });
    return modelAnswer();
  }, Date.now);
  const data = { mode: 'demo', ...demo, ...analyse(demo) };
  const first = coach(data, { ask: true });
  const second = coach(data, { ask: true });
  assert.equal(calls, 1);
  release(new Response(null, { status: 429 }));
  assert.equal((await first).coach, 'rules');
  assert.equal((await second).coach, 'rules');
  assert.equal((await coach(data, { ask:true })).coach, 'model');
  assert.equal(calls, 2);
});

test('concurrency slots are released on errors and busy requests do not use the daily allowance', async () => {
  const budget = modelBudget(() => 0);
  let release;
  const hold = () => new Promise(resolve => { release = resolve; });
  const blocked = budget(null, hold);
  const failed = budget(null, async () => { throw Error('mock failure'); });
  const limited = await budget(null, () => assert.fail('should not call upstream'));
  assert.equal(limited.coachFallback, 'rate_limited');
  await assert.rejects(failed, /mock failure/);
  assert.equal(await budget(null, () => 1), 1);
  release();
  await blocked;
  for (let i=3; i<500; i++) assert.equal(await budget(null, () => 1), 1);
  assert.equal((await budget({}, () => assert.fail())).coachFallback, 'rate_limited');
});

test('each session gets its own 30 calls and daily quotas reset at Shanghai midnight', async () => {
  let now = Date.parse('2026-12-14T23:00:00+08:00');
  const budget = modelBudget(() => now);
  const a = {}, b = {};
  for (let i=0; i<30; i++) {
    assert.equal(await budget(a, () => 1), 1);
    now += 60_000;
  }
  assert.equal((await budget(a, () => assert.fail())).coachFallback, 'rate_limited');
  assert.equal(await budget(b, () => 1), 1);
  now = Date.parse('2026-12-15T00:00:00+08:00');
  assert.equal(await budget(a, () => 1), 1);
});
