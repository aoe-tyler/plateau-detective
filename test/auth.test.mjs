import test from 'node:test';
import assert from 'node:assert/strict';
import { using } from './fixture.mjs';
import { settings } from '../src/auth.mjs';

test('OAuth default localhost and HTTPS-only non-loopback redirects', () => {
  assert.equal(settings({}).redirectUri, 'http://localhost:3000/oauth/callback');
  assert.throws(() => settings({ HEVY_REDIRECT_URI: 'http://example.com/callback' }));
  assert.equal(
    settings({ HEVY_REDIRECT_URI: 'https://example.com/connect' }).redirectUri,
    'https://example.com/connect'
  );
});
test('OAuth authorization, server exchange, session rotation, replay denial and logout', async (t) => {
  const f = await using(t);
  const { start, end } = await f.login();
  assert.equal(start.url.origin + start.url.pathname, 'https://hevy.com/oauth/authorize');
  assert.equal(start.url.searchParams.get('redirect_uri'), f.redirectUri);
  assert.equal(start.url.searchParams.get('client_id'), f.client);
  assert.ok(start.url.searchParams.get('state').length >= 32);
  assert.match(start.set, /HttpOnly.*SameSite=Lax/i);
  assert.notEqual(end.set.split(';')[0], start.set.split(';')[0]);
  assert.equal((await f.call(start.callback)).status, 400);
  assert.deepEqual(f.log.grants, ['authorization_code']);
  assert.equal((await f.call('/api/logout', {}, 'https://elsewhere.example')).status, 403);
  const out = await f.call('/api/logout', {});
  assert.match(out.set, /Max-Age=0/);
  assert.equal((await f.call('/api/dashboard?mode=live')).data.mode, 'demo');
});
test('OAuth wrong state, expired state and denial never exchange code', async (t) => {
  const f = await using(t);
  const a = await f.begin();
  assert.equal((await f.call(a.callback + 'bad')).status, 400);
  const b = await f.begin();
  f.tick(601000);
  assert.equal((await f.call(b.callback)).status, 400);
  const c = await f.begin();
  assert.match(
    (await f.call(c.callback.replace('code=test-code', 'error=access_denied'))).location,
    /denied/
  );
  assert.deepEqual(f.log.grants, []);
});
test('OAuth exchange failure sanitized, no signed-in session', async (t) => {
  const f = await using(t, { tokenFail: true });
  const a = await f.begin();
  const response = await f.call(a.callback);
  assert.match(response.location, /auth_error/);
  assert.equal((await f.call('/api/dashboard?mode=live')).data.mode, 'demo');
});
test('A browser with expired callback gets a clean recovery URL and 8-hour sessions expire', async (t) => {
  const f = await using(t);
  const expired = await fetch(f.origin + '/oauth/callback?code=unused&state=missing', {
    headers: { Accept: 'text/html' },
    redirect: 'manual',
  });
  assert.equal(expired.headers.get('location'), '/?mode=demo&notice=expired');
  await f.login();
  f.tick(8 * 60 * 60 * 1000);
  const view = (await f.call('/api/dashboard?mode=live')).data;
  assert.equal(view.connected, false);
  assert.equal(view.mode, 'demo');
});
test('Concurrent pagination coalesces refresh and rotates once on each expiry', async (t) => {
  const f = await using(t);
  await f.login();
  for (let i = 0; i < 2; i++) {
    f.tick(3600001);
    const requests = await Promise.all(Array.from({ length: 3 }, () => f.call('/api/dashboard?mode=live')));
    assert.ok(requests.every((r) => r.data.mode === 'live'));
  }
  assert.deepEqual(f.log.grants, ['authorization_code', 'refresh_token', 'refresh_token']);
});
test('Early 401 on reads refreshes once. Failed refresh discards access', async (t) => {
  for (const refreshFail of [false, true]) {
    const f = await using(t, { early401: true, refreshFail });
    await f.login();
    const view = (await f.call('/api/dashboard?mode=live')).data;
    assert.equal(view.mode, refreshFail ? 'demo' : 'live');
    if (refreshFail) assert.equal(view.connected, false);
    assert.equal(f.log.grants.length, 2);
  }
});
