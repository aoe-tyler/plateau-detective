import test from 'node:test';
import assert from 'node:assert/strict';
import { using } from './fixture.mjs';
import { buildBody, buildMockBody } from '../public/payload.mjs';

async function setup(t, options) {
  const f = await using(t, options);
  await f.login();
  const view = (await f.call('/api/dashboard?mode=live')).data;
  const first = view.plan[0];
  const approval = {
    draftId: view.draftId,
    confirm: true,
    lifts: [first.lift],
    payload: buildBody([first]),
  };
  return { f, view, approval, send: (body) => f.call('/api/routines', body) };
}
test('Demo local preview has only the selection, no live draft and zero requests to Hevy', async (t) => {
  const f = await using(t);
  await f.login();
  const v = (await f.call('/api/dashboard?mode=demo')).data;
  assert.equal(v.mode, 'demo');
  const payload = buildMockBody([v.plan[1]], v.lifts);
  assert.equal(payload.routine.exercises.length, 1);
  assert.equal(payload.routine.exercises[0].demo_lift, 'Barbell Row');
  assert.equal((await f.call('/api/routines', { confirm: true, payload, lifts: ['row'] })).status, 409);
  assert.equal(f.log.writes.length + f.log.reads.length, 0);
});
test('Review and cancel = 0 POST. Unconfirmed, changed, duplicate and unknown selection rejected', async (t) => {
  const { f, approval, send } = await setup(t);
  assert.equal(f.log.writes.length, 0);
  for (const change of [
    { confirm: false },
    { payload: {} },
    { lifts: [] },
    { lifts: ['noSuchLift'] },
    { lifts: [...approval.lifts, ...approval.lifts] },
  ]) {
    assert.equal((await send({ ...approval, ...change })).status, 400);
  }
  assert.equal((await f.call('/api/routines', approval, 'https://elsewhere.example')).status, 403);
  assert.equal(f.log.writes.length, 0);
});
test('Concurrent confirm, repeat and page reload with identical body = 1 POST /v1/routines', async (t) => {
  const { f, approval, send } = await setup(t);
  const replies = await Promise.all([send(approval), send(approval), send(approval)]);
  assert.ok(replies.some((r) => r.status === 201));
  await send(approval);
  const next = (await f.call('/api/dashboard?mode=live')).data;
  await send({ ...approval, draftId: next.draftId });
  assert.deepEqual(f.log.writes, [approval.payload]);
  const [exercise] = approval.payload.routine.exercises;
  assert.equal(exercise.exercise_template_id, approval.lifts[0]);
  assert.equal(exercise.sets[0].type, 'normal');
  assert.equal(approval.payload.routine.exercises.length, 1);
  console.log('Approved 1 exercise. Concurrent + repeat + reload =', f.log.writes.length, 'upstream POST');
});
test('403 free limit, scope denial, throttling, uncertain outcome and 401 stay distinct. No POST retries', async (t) => {
  for (const [writeError, errorCode, match] of [
    [403, undefined, /4 routines/i],
    [403, 'permission', /permission/i],
    [429, 'rate', /later/i],
    [400, 'invalid', /rejected/i],
    [401, 'expired', /reconnect/i],
    [503, 'unknown', /check Hevy/i],
    ['network', undefined, /check Hevy/i],
  ]) {
    const { f, approval, send } = await setup(t, { writeError, errorCode });
    const result = await send(approval);
    assert.equal(result.status, writeError === 'network' ? 502 : writeError);
    assert.match(result.data.error, match);
    await send(approval);
    assert.equal(f.log.writes.length, 1);
  }
});
test('Logged out and expired draft cannot write', async (t) => {
  const { f, approval, send } = await setup(t);
  f.tick(16 * 60000);
  assert.equal((await send(approval)).status, 409);
  await f.call('/api/logout', {});
  assert.equal((await send(approval)).status, 401);
  assert.equal(f.log.writes.length, 0);
});
test('Switching to demo revokes an unconfirmed live draft', async (t) => {
  const { f, approval, send } = await setup(t);
  await f.call('/api/dashboard?mode=demo');
  assert.equal((await send(approval)).status, 409);
  assert.equal(f.log.writes.length, 0);
});
test('Unknown write result stays locked after a new page and fresh draft', async (t) => {
  const { f, approval, send } = await setup(t, { writeError: 'network' });
  assert.equal((await send(approval)).status, 502);
  const { data } = await f.call('/api/dashboard?mode=live');
  assert.equal((await send({ ...approval, draftId: data.draftId })).status, 409);
  assert.equal(f.log.writes.length, 1);
});
