import test from 'node:test';
import assert from 'node:assert/strict';
import { modelBudget, modelSettings, modelIP, modelUser } from '../src/model.mjs';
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

test('concurrency and failed calls reserve quota, rejected calls do not consume it', async () => {
  const budget = modelBudget(() => 0, { user: 5, ip: 5, global: 3 });
  let release;
  const blocked = budget({}, () => new Promise(resolve => { release = resolve; }));
  const failed = budget({}, async () => { throw Error('mock failure'); });
  assert.equal((await budget({}, assert.fail)).coachFallback, 'rate_limited');
  await assert.rejects(failed, /mock failure/);
  assert.equal(await budget({ip:'different'}, () => 1), 1);
  assert.equal((await budget({ip:'third'}, assert.fail)).coachFallback, 'daily_limit');
  release();
  await blocked;
});

test('daily env defaults, explicit caps, zero and malformed limits', () => {
  const defaults = { user: 10, ip: 20, global: 100 };
  assert.deepEqual(modelSettings({ MODEL_IP_DAILY_LIMIT: '  ' }).modelLimits, defaults);
  assert.deepEqual(modelSettings({
    MODEL_USER_DAILY_LIMIT: ' 2 ', MODEL_IP_DAILY_LIMIT: '3', MODEL_GLOBAL_DAILY_LIMIT: '4',
  }).modelLimits, { user: 2, ip: 3, global: 4 });
  for (const invalid of ['0', '-1', '1.5', '5e3', '9999999999999999999', 'off']) {
    assert.deepEqual(modelSettings({ MODEL_IP_DAILY_LIMIT: invalid }).modelLimits, { ...defaults, ip: 0 });
  }
});

test('user across IPs, shared IP across users, global capacity and exact Shanghai day boundary', async () => {
  let now = Date.parse('2026-12-14T23:59:59.999+08:00');
  const budget = modelBudget(() => now, { user: 1, ip: 2, global: 3 });
  const ask = (user, ip) => budget({ user, ip }, () => 'ok');
  assert.equal(await ask('a','one'), 'ok');
  assert.equal((await ask('a','two')).coachFallback, 'daily_limit');
  assert.equal(await ask('b','one'), 'ok');
  assert.equal((await ask('c','one')).coachFallback, 'daily_limit');
  assert.equal(await ask('c','two'), 'ok');
  assert.equal((await ask('d','three')).coachFallback, 'daily_limit');
  now++;
  assert.equal(await ask('a','one'), 'ok');
  assert.equal(await ask('b','one'), 'ok');
});

test('account IDs stay opaque and missing OAuth identities share one fallback', () => {
  assert.equal(modelUser(42), modelUser('42'));
  assert.notEqual(modelUser('private-id'), 'private-id');
  assert.notEqual(modelUser('a'), modelUser('b'));
  assert.equal(modelUser(null), modelUser('  '));
  assert.equal(modelUser({}), modelUser(undefined));
});

test('only the local HTTPS connector supplies a valid, canonical client IP', () => {
  function ip(peer, header, secure = true, proto = 'https') {
    return modelIP({socket: {remoteAddress: peer}, headers: {
      'cf-connecting-ip': header, 'x-forwarded-proto': proto, 'x-forwarded-for': '192.0.2.66',
    }}, secure);
  }
  assert.equal(ip('::ffff:127.0.0.1', '2001:0DB8:0::1'), '2001:db8::1');
  assert.equal(ip('::1','::ffff:c000:0201'), '192.0.2.1');
  assert.equal(ip('203.0.113.1','192.0.2.1'), '203.0.113.1');
  assert.equal(ip('127.0.0.1','192.0.2.1', false), '127.0.0.1');
  assert.equal(ip('::1','192.0.2.1', true, 'http'), '::1');
  for (const invalid of [null, '192.0.2.1:80', '::1%foo', '192.0.2.1, 192.0.2.2', ['::1']]) {
    assert.equal(ip('::1', invalid), '::1');
  }
});

test('coalesced and cached demo requests count without allocating extra upstream slots', async () => {
  let release, calls = 0;
  const config = modelSettings({ MODEL_API_KEY: randomUUID(), MODEL_GLOBAL_DAILY_LIMIT: '3' });
  const coach = createCoach(config, () => new Promise(resolve => { calls++; release = resolve; }), Date.now);
  const data = { mode: 'demo', ...demo, ...analyse(demo) };
  const ask = ip => coach(data, { ask: true, ip });
  const first = ask('a'), second = ask('b');
  release(modelAnswer());
  assert.equal((await first).coach, 'model');
  assert.equal((await second).coach, 'model');
  assert.equal((await ask('c')).coach, 'model');
  assert.equal((await ask('d')).coachFallback, 'daily_limit');
  assert.equal(calls, 1);
});
