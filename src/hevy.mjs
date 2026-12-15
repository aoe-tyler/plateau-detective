import { PublicError } from './auth.mjs';
import { inWindow, mapHistory } from './analysis.mjs';
import {diagnose,transportFailure} from './diagnostics.mjs';

const api = 'https://api.hevyapp.com/v1/';
const unknown = 'The save could not be verified. Check Hevy before trying again.';
const unavailable = 'Hevy could not load your history. Try again later.';
const badPage = () => new PublicError(502, unavailable);

async function failure(response, writing) {
  const status = response.status;
  if (status === 401) return new PublicError(401, 'Your session ended. Reconnect Hevy to continue.');
  if (status === 403) {
    const code = await response
      .json()
      .then((data) => data?.error)
      .catch(() => null);
    if (writing && code === 'routine-limit-exceeded')
      return new PublicError(
        403,
        'Hevy Free allows 4 routines outside programs. Free a slot in Hevy or upgrade to Pro, then review again.'
      );
    return new PublicError(
      403,
      writing
        ? 'Hevy denied permission to create this routine. Check the app’s routine permissions.'
        : 'Hevy denied read permission. Check access to workouts, exercises and routines.'
    );
  }
  if (status === 429) return new PublicError(429, 'Hevy’s request limit was reached. Try again later.');
  if (writing && [400, 404, 422].includes(status))
    return new PublicError(
      status,
      'Hevy rejected this plan. Refresh your workouts and review the selected exercises.'
    );
  return new PublicError(status >= 400 && status <= 599 ? status : 502, writing ? unknown : unavailable);
}

export function hevy(auth, transport) {
  async function request(session, path, payload, signal) {
    const stage=payload?'hevy.write':'hevy.read';
    const send = (token) => {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(12000);
      return transport(api + path, {
        method: payload ? 'POST' : 'GET',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Authorization: 'Bearer ' + token,
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });
    };
    try {
      signal?.throwIfAborted();
      const token = await auth.access(session);
      let response = await send(token);
      signal?.throwIfAborted();
      // Never replay a write, including 401 and ambiguous upstream failures.
      if (!payload && response.status === 401) {
        await response.body?.cancel();
        response = await send(await auth.access(session, token));
      }
      if (response.status === 401) auth.discard(session);
      if (!response.ok) {
        diagnose(stage,'upstream_http',response.status);
        throw await failure(response, Boolean(payload));
      }
      if (payload) {
        if (response.status !== 201) {
          diagnose(stage,'invalid_response',502);
          throw new PublicError(502, unknown);
        }
        await response.body?.cancel();
        return;
      }
      return await response.json();
    } catch (error) {
      if (error instanceof PublicError) throw error;
      if (!signal?.aborted) transportFailure(stage,error);
      throw new PublicError(502, payload ? unknown : unavailable);
    }
  }
  async function pages(s, signal, key, size, visit) {
    // The OpenAPI contract makes no guarantee about chronological order.
    for (let page = 1; ; page++) {
      const result = await request(s, key + '?page=' + page + '&pageSize=' + size, undefined, signal);
      if (
        result?.page !== page ||
        !Number.isInteger(result.page_count) ||
        result.page_count < 0 ||
        !Array.isArray(result[key]) ||
        result[key].length > size
      ) {
        diagnose('hevy.read','invalid_response',502);
        throw badPage();
      }
      for (const row of result[key]) visit(row);
      if (page >= result.page_count) break;
    }
  }
  async function read(s, timestamp, signal) {
    const history = [],
      templates = [];
    let routineCount = 0;
    await Promise.all([
      pages(s, signal, 'workouts', 10, (w) => {
        if (inWindow(w.start_time, timestamp)) history.push(w);
      }),
      pages(s, signal, 'exercise_templates', 100, (t) => templates.push(t)),
      pages(s, signal, 'routines', 10, () => routineCount++),
    ]);
    return { ...mapHistory(history, templates, timestamp), routineCount };
  }
  return { read, write: (session, payload) => request(session, 'routines', payload) };
}
