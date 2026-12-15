import { randomBytes } from 'node:crypto';
import { modelSettings, modelUser } from './model.mjs';
import {diagnose,transportFailure} from './diagnostics.mjs';

const tokenEndpoint = 'https://hevy.com/api/token';
const minute = 60_000;
const nonce = () => randomBytes(32).toString('base64url');

export function settings(env) {
  const portText = env.PORT || '3000';
  if(!/^[1-9]\d{0,4}$/.test(portText) || Number(portText)>65535) throw Error('Invalid PORT');
  const redirectUri = env.HEVY_REDIRECT_URI || 'http://localhost:'+portText+'/oauth/callback';
  const url = new URL(redirectUri);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (
    !(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.href.includes('#') ||
    url.search ||
    ['/', '/healthz', '/privacy','/app.mjs','/charts.mjs','/payload.mjs','/style.css'].includes(url.pathname) ||
    /^\/(api|auth)\//.test(url.pathname)
  ) {
    throw new Error('Invalid HEVY_REDIRECT_URI');
  }
  return {
    host:'0.0.0.0',
    port:Number(portText),
    redirectUri,
    origin: url.origin,
    callback: url.pathname,
    secure: url.protocol === 'https:',
    client: env.HEVY_CLIENT_ID,
    secret: env.HEVY_CLIENT_SECRET,
    configured: Boolean(env.HEVY_CLIENT_ID && env.HEVY_CLIENT_SECRET),
    ...modelSettings(env),
  };
}

export class PublicError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const reconnect = () => new PublicError(401, 'Please reconnect Hevy to continue.');

export function auth(config, transport, now) {
  const sessions = new Map();
  const name = config.secure ? '__Host-pd' : 'pd';
  function cookie(res, id, seconds) {
    res.setHeader(
      'Set-Cookie',
      name +
        '=' +
        id +
        '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
        seconds +
        (config.secure ? '; Secure' : '')
    );
  }
  function discard(session) {
    if (!session) return;
    sessions.delete(session.id);
    session.pending?.controller.abort();
    session.pending = null;
    session.tokens = session.draft = session.state = null;
  }
  function prune() {
    for (const s of sessions.values()) {
      if (s.until <= now()) discard(s);
      else if (s.draft?.until <= now()) s.draft = null;
    }
  }
  // Bound inactive in-memory sessions even when no further requests arrive.
  const timer = setInterval(prune, minute);
  timer.unref();
  function current(req) {
    const id = req.headers.cookie
      ?.split(/;\s*/)
      .find((c) => c.startsWith(name + '='))
      ?.slice(name.length + 1);
    const s = sessions.get(id);
    if (s && s.until <= now()) {
      discard(s);
      return;
    }
    return s;
  }
  function issue(res, fields, lifetime) {
    const s = { id: nonce(), until: now() + lifetime, ...fields };
    sessions.set(s.id, s);
    cookie(res, s.id, lifetime / 1000);
    return s;
  }
  async function exchange(fields) {
    const stage=fields.grant_type==='refresh_token'?'oauth.refresh':'oauth.exchange';
    try {
    const response = await transport(tokenEndpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...fields, client_id: config.client, client_secret: config.secret }),
    });
    if (!response.ok) {
      diagnose(stage,'upstream_http',response.status);
      throw reconnect();
    }
    const { access_token, refresh_token, expires_in, user_id } = (await response.json()) ?? {};
    if (
      ![access_token, refresh_token].every((t) => typeof t === 'string' && t.length > 0) ||
      !Number.isFinite(expires_in) ||
      expires_in <= 0
    ) {
      diagnose(stage,'invalid_response',502);
      throw reconnect();
    }
    const tokens = { access: access_token, refresh: refresh_token, expires: now() + expires_in * 1000 };
    return { tokens, user: modelUser(user_id) };
    } catch(error) {
      if(!(error instanceof PublicError)) transportFailure(stage,error);
      throw reconnect();
    }
  }
  function begin(s, res) {
    if (!config.configured) return '/?mode=demo&notice=unconfigured';
    discard(s);
    const { state } = issue(res, { state: nonce() }, 10 * minute);
    const url = new URL('https://hevy.com/oauth/authorize');
    url.search = new URLSearchParams({ client_id: config.client, redirect_uri: config.redirectUri, state });
    return url.href;
  }
  async function callback(s, res, params) {
    if (!s?.state || params.getAll('state').length !== 1 || params.get('state') !== s.state)
      throw new PublicError(
        400,
        'This sign-in link has expired or is invalid. Start again from the home page.'
      );
    s.state = null; // Claim before the first await. A second callback cannot reuse this state.
    if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code')) {
      logout(s, res);
      return '/?mode=demo&notice=' + (params.get('error') === 'access_denied' ? 'denied' : 'auth_error');
    }
    try {
      const { tokens, user } = await exchange({ grant_type: 'authorization_code', code: params.get('code') });
      if (!sessions.has(s.id) || s.until <= now()) throw reconnect();
      discard(s);
      issue(res, { tokens, user, submissions: new Map() }, 8 * 60 * minute);
      return '/?mode=live';
    } catch (error) {
      if(!(error instanceof PublicError)) diagnose('oauth.callback','unexpected',500);
      if (sessions.has(s.id)) logout(s, res);
      return '/?mode=demo&notice=auth_error';
    }
  }
  function logout(s, res) {
    discard(s);
    cookie(res, '', 0);
  }
  async function access(s, rejected) {
    if (!s?.tokens || s.until <= now()) throw reconnect();
    // Ignore a late 401 for an already rotated token. All readers wait for the same refresh.
    if (s.refreshing) return s.refreshing;
    if (s.tokens.expires > now() + 30000 && s.tokens.access !== rejected) return s.tokens.access;
    s.refreshing = exchange({ grant_type: 'refresh_token', refresh_token: s.tokens.refresh })
      .then(({ tokens }) => {
        if (!sessions.has(s.id) || s.until <= now()) throw reconnect();
        s.tokens = tokens;
        return tokens.access;
      })
      .catch(() => {
        discard(s);
        throw reconnect();
      })
      .finally(() => {
        s.refreshing = null;
      });
    return s.refreshing;
  }
  function close() {
    clearInterval(timer);
    for (const s of sessions.values()) discard(s);
  }
  return { current, begin, callback, logout, access, discard, close };
}
