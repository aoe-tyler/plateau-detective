import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { strict as assert } from 'node:assert';
import { createApp } from '../src/app.mjs';

export const today = Date.parse('2026-12-14T12:00:00+08:00');
export const day = 86400000;
export const modelDecisions = [
  { choice: 'trim', reason: 'Pressing volume rose while the weekly best stayed flat.' },
  { choice: 'repeat', reason: 'The latest pulling sets provide a baseline for consistency.' },
  { choice: 'reduce', reason: 'A lower load gives room to practice after a flat month.' },
];
export function modelAnswer(choices = modelDecisions) {
  return Response.json({ choices: [{ message: { content: JSON.stringify({ choices }) } }] });
}
export const templates = [
  { id: 'liftA', type: 'weight_reps', title: 'Bench Press (Barbell)', primary_muscle_group: 'chest' },
  { id: 'liftB', type: 'weight_reps', title: 'Bent Over Row', primary_muscle_group: 'upper_back' },
];
export function workout(daysAgo, kg = 85) {
  return {
    id: 'day' + daysAgo,
    start_time: new Date(today - daysAgo * day).toISOString(),
    exercises: templates.map((t, i) => ({
      exercise_template_id: t.id,
      sets: [
        { type: 'warmup', weight_kg: 150, reps: 6 },
        { type: 'normal', weight_kg: kg - 20 * i, reps: 5 },
      ],
    })),
  };
}

export async function fixture(options = {}) {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const redirectUri = options.redirectUri ?? origin + '/oauth/callback';
  const client = randomUUID(),
    secret = randomUUID(),
    modelKey = options.keyName === 'QWEN_API_KEY' ? 'sk-ws-' + randomUUID() : randomUUID();
  const sensitive = [secret, modelKey];
  const env = { HEVY_REDIRECT_URI: redirectUri, ...options.limits };
  if (!options.unconfigured) Object.assign(env, { HEVY_CLIENT_ID: client, HEVY_CLIENT_SECRET: secret });
  if (options.model) {
    env[options.keyName ?? 'MODEL_API_KEY'] = modelKey;
    if (options.modelBase !== undefined) env.MODEL_BASE_URL = options.modelBase;
    if (options.modelName !== undefined) env.MODEL_NAME = options.modelName;
  }
  const log = { grants: [], reads: [], writes: [], models: [], violations: [], diagnostics: [] };
  let clock = today,
    access,
    refresh,
    cookie = '';
  const check = (condition, message) => {
    if (!condition) {
      log.violations.push(message);
      throw Error(message);
    }
  };
  async function transport(input, init) {
    const url = new URL(input),
      headers = new Headers(init.headers);
    if (url.href === 'https://hevy.com/api/token') {
      const form = new URLSearchParams(init.body);
      const grant = form.get('grant_type');
      log.grants.push(grant);
      check(
        init.method === 'POST' && form.get('client_id') === client && form.get('client_secret') === secret,
        'token form'
      );
      if (grant === 'refresh_token') {
        check(form.get('refresh_token') === refresh, 'stale refresh');
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (options.refreshFail) return Response.json({ error: secret }, { status: 400 });
      } else check(grant === 'authorization_code' && form.get('code') === 'test-code', 'code grant');
      if (options.tokenFail) return Response.json({ error: secret }, { status: 400 });
      access = randomUUID();
      refresh = randomUUID();
      sensitive.push(access, refresh);
      return Response.json({
        access_token: access,
        refresh_token: refresh,
        expires_in: 3600,
        token_type: 'Bearer',
        user_id: grant === 'refresh_token' ? undefined : options.userId ? options.userId() : 'private-user',
      });
    }
    if (url.href === (options.expectedEndpoint ?? 'https://api.deepseek.com/chat/completions')) {
      check(init.method === 'POST' && init.redirect === 'error', 'model transport');
      check(headers.get('content-type') === 'application/json', 'model content type');
      check(headers.get('authorization') === 'Bearer ' + modelKey, 'model header');
      log.models.push(JSON.parse(init.body));
      if (options.modelFailure) throw Error('private-upstream-detail ' + sensitive.join(' '));
      return options.model();
    }
    check(
      url.origin === 'https://api.hevyapp.com' && headers.get('authorization') === 'Bearer ' + access,
      'API request'
    );
    if (init.method === 'POST') {
      check(url.pathname === '/v1/routines', 'routine path');
      log.writes.push(JSON.parse(init.body));
      await new Promise((resolve) => setTimeout(resolve, 25));
      if (options.writeError === 'network') throw Error(secret);
      if (options.writeError)
        return Response.json(
          { error: options.errorCode ?? 'routine-limit-exceeded', message: secret },
          { status: options.writeError }
        );
      return Response.json({ routine: { id: 'saved', notes: secret } }, { status: 201 });
    }
    const key = url.pathname.slice('/v1/'.length);
    const page = Number(url.searchParams.get('page')),
      size = Number(url.searchParams.get('pageSize'));
    log.readSizes ??= {};
    log.readSizes[key] = size;
    log.reads.push(key + '/' + page);
    if (options.onPage) await options.onPage(key, page, init.signal);
    if (options.readError) return Response.json({ error: secret }, { status: options.readError });
    if (options.early401 && log.grants.length === 1) return new Response('', { status: 401 });
    const data = {
      workouts: Array.from({ length: 12 }, (_, i) => workout(i * 7)),
      routines: [{ id: 1 }],
      exercise_templates: templates,
      ...options.data,
    }[key];
    check(!!data && Number.isInteger(page) && page > 0 && size > 0, 'pagination');
    if (options.malformed) return Response.json({ page, page_count: 2 });
    return Response.json({
      page,
      page_count: Math.ceil(data.length / size),
      [key]: data.slice((page - 1) * size, page * size),
    });
  }
  const app = createApp({
    env, transport,
    now: () => {
      if (options.clockFail) throw Error('private-clock-detail ' + sensitive.join(' '));
      return clock;
    },
    log: line => log.diagnostics.push(line)
  });
  server.on('request', app);
  server.once('close', app.close);
  async function call(path, body, from = origin) {
    const headers = { cookie };
    if (body !== undefined) Object.assign(headers, { 'content-type': 'application/json', origin: from });
    const res = await fetch(origin + path, {
      headers,
      body: JSON.stringify(body),
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const raw = await res.text();
    const location = res.headers.get('location');
    for (const value of sensitive)
      assert.ok(![set, raw, location].join(' ').includes(value), 'sensitive response');
    return {
      status: res.status,
      requestId: res.headers.get('x-request-id'),
      location,
      set,
      raw,
      data: res.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : null,
    };
  }
  async function begin() {
    const res = await call('/auth/login');
    const url = new URL(res.location);
    const state = url.searchParams.get('state');
    return { ...res, url, callback: '/oauth/callback?code=test-code&state=' + state };
  }
  async function login() {
    const start = await begin();
    const end = await call(start.callback);
    assert.equal(end.location, '/?mode=live');
    return { start, end };
  }
  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(server.listening, false);
    for (const value of [...sensitive, client, 'test-code', 'private-upstream-detail','private-clock-detail']) {
      assert.ok(!log.diagnostics.join('').includes(value), 'sensitive value in diagnostic output');
    }
    assert.deepEqual(log.violations, []);
  }
  return { origin, redirectUri, client, log, call, login, begin, tick: (ms) => (clock += ms), close };
}
export async function using(t, options) {
  const f = await fixture(options);
  t.after(f.close);
  return f;
}
