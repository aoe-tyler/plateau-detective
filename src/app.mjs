import { readFile } from 'node:fs/promises';
import { auth, settings, PublicError } from './auth.mjs';
import { hevy } from './hevy.mjs';
import { demo } from './demo.mjs';
import { analyse } from './analysis.mjs';
import { createCoach } from './coach.mjs';
import { modelIP } from './model.mjs';
import { confirm, getDraft, saveDraft } from './approval.mjs';
import {withDiagnostics,diagnose} from './diagnostics.mjs';

const assets = new Map([
  ['/', 'index.html'],
  ['/privacy', 'privacy.html'],
  ['/app.mjs', 'app.mjs'],
  ['/payload.mjs', 'payload.mjs'],
  ['/charts.mjs', 'charts.mjs'],
  ['/style.css', 'style.css'],
]);
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript' };
const demoReport = { mode: 'demo', ...demo, ...analyse(demo) };
const htmlText = text => text.replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const defaultIssue = 'Could not complete this request. Please reload and try again.';

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
function redirect(res, location, status=303) {
  res.writeHead(status, { Location: location });
  res.end();
}

async function readJson(req, origin) {
  if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new PublicError(403, 'Please use this app to make changes.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16384) throw new PublicError(413, 'This selection is too large.');
    chunks.push(chunk);
  }
  try {
    const obj = JSON.parse(Buffer.concat(chunks).toString());
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {}
  throw new PublicError(400, 'Invalid request. Reload this page.');
}

export function createApp({ env = {}, transport = fetch, now = Date.now, log=console.error } = {}) {
  const config = settings(env);
  const localRedirect = (res, path) => redirect(res,config.secure ? config.origin+path : path);
  const sessions = auth(config, transport, now);
  const api = hevy(sessions, transport);
  const coach = createCoach(config, transport, now);
  async function dashboard(s, live) {
    // Share one live read across tabs. Leaving live mode retires pending reads and approvals.
    if (live && s?.pending) return s.pending.promise;
    if (s) {
      s.pending?.controller.abort();
      s.pending = null;
      s.draft = null;
    }
    if (!live || !s?.tokens) return report(s, live);
    const controller = new AbortController();
    const pending = { controller, promise: report(s, true, controller.signal) };
    s.pending = pending;
    try {
      return await pending.promise;
    } finally {
      controller.abort();
      if (s.pending === pending) s.pending = null;
    }
  }
  async function report(s, live, signal) {
    let data = demoReport;
    let notice = '';
    if (live && s?.tokens) {
      try {
        const source = await api.read(s, now(), signal);
        signal.throwIfAborted();
        if (!source.workouts.length)
          notice = 'No working sets in the last 12 weeks. Explore the demo or try syncing again.';
        else data = { mode: 'live', ...source, ...analyse(source) };
      } catch (error) {
        if (!signal.aborted) diagnose('dashboard','unexpected',error instanceof PublicError ? error.status:500);
        notice = error instanceof PublicError ? error.message : 'Could not load Hevy. Try syncing again.';
      }
    } else if (live)
      notice = config.configured
        ? 'Connect Hevy to load your history.'
        : 'Hevy is not configured here. You can explore this demo offline.';
    const result = await coach(data);
    if (data.mode === 'live' && signal.aborted) return report(s, false);
    const draftId = data.mode === 'live' ? saveDraft(s, data, result.plan, now) : null;
    const modelAvailable = Boolean(config.modelKey && (data.mode === 'demo' || config.modelLiveRetention));
    return {
      ...data,
      ...result,
      notice,
      draftId,
      connected: Boolean(s?.tokens),
      configured: config.configured,
      modelAvailable,
      modelProvider: modelAvailable ? config.modelProvider : null,
      modelLiveRetention: config.modelLiveRetention ?? null,
    };
  }

  async function handler(req, res) {
    let stage='request';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    try {
      // Platform probes may use an internal Host header. They never touch a session or an upstream.
      if((req.method==='GET'||req.method==='HEAD') && req.url==='/healthz'){
        return json(res,200,{ok:true});
      }
      const url = new URL(req.url, config.origin);
      if (url.origin !== config.origin || req.headers.host !== url.host)
        throw new PublicError(400, 'Open the app using the configured address.');
      const path = url.pathname;
      if(config.secure) {
        // The deployment terminates TLS at the edge. Origin and cookie policy come only from
        // configuration. A local connector can also supply an IP for the AI quota.
        const proto=req.headers['x-forwarded-proto'];
        if(proto!==undefined && proto!=='https' && proto!=='http')
          throw new PublicError(400,'Invalid proxy protocol.');
        if(proto==='http') {
          if(!['GET','HEAD'].includes(req.method)) throw new PublicError(400,'Use HTTPS to submit changes.');
          if(path===config.callback) return localRedirect(res,'/?mode=demo&notice=expired');
          return redirect(res,config.origin+path+url.search,308);
        }
        res.setHeader('Strict-Transport-Security','max-age=86400');
      } else if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
        throw new PublicError(403,'Local mode is available only on this computer.');
      }
      if (req.method === 'GET' && assets.has(path)) {
        stage='static';
        const file = assets.get(path);
        let content = await readFile(new URL('../public/' + file, import.meta.url));
        if (path === '/privacy') {
          const disclosure = config.modelLiveRetention
            ? 'Connected Hevy summaries are sent only when you ask for AI. Provider retention: ' + config.modelLiveRetention
            : 'Connected Hevy data is not sent to any AI provider. External AI is currently available only for synthetic Demo data.';
          const provider = config.modelKey ? (config.modelProvider === 'Qwen' ? 'Alibaba Cloud Model Studio (Qwen), Beijing region' : config.modelProvider) : 'None (AI is not configured)';
          const policy = config.modelProvider === 'Qwen' ? '' : ' hidden';
          content = content.toString()
            .replace('<!-- AI_SHARING_STATUS -->', () => htmlText(disclosure))
            .replace('<!-- AI_PROVIDER -->', () => htmlText(provider))
            .replace(' id="qwen-policy"', ' id="qwen-policy"' + policy);
        }
        res.writeHead(200, { 'Content-Type': mime[file.split('.').pop()] + '; charset=utf-8' });
        return res.end(content);
      }
      stage='session';
      const s = sessions.current(req);
      if (req.method === 'GET') {
        if (path === '/auth/login') {
          if (req.headers['sec-fetch-site'] === 'cross-site')
            throw new PublicError(403, 'Start sign-in on this site.');
          const destination=sessions.begin(s, res);
          return destination.startsWith('/') ? localRedirect(res,destination) : redirect(res,destination);
        }
        if (path === config.callback) {
          stage='oauth.callback';
          try {
            return localRedirect(res, await sessions.callback(s, res, url.searchParams));
          } catch (error) {
            if (error.status === 400 && req.headers.accept?.includes('text/html'))
              return localRedirect(res, '/?mode=demo&notice=expired');
            throw error;
          }
        }
        if (path === '/api/dashboard') {
          stage='dashboard';
          return json(res, 200, await dashboard(s, url.searchParams.get('mode') === 'live'));
        }
      }
      if (req.method === 'POST') {
        stage='request';
        const input = await readJson(req, config.origin);
        if (path === '/api/logout') {
          sessions.logout(s, res);
          return json(res, 200, { loggedOut: true });
        }
        if (path === '/api/routines') {
          stage='approval';
          return json(res, 201, await confirm(s, input, now, api));
        }
        if (path === '/api/coach') {
          stage='model';
          const request = { ask: true, user: s?.user, ip: modelIP(req, config.secure) };
          if (input.mode === 'demo')
            return json(res, 200, {...await coach(demoReport, request),draftId:null});
          if (input.mode !== 'live') throw new PublicError(400, 'Choose a data source.');
          const draft = getDraft(s, input.draftId, now);
          if (draft.claimed) throw new PublicError(409, 'Reload to start a new session plan.');
          if (config.modelLiveRetention && input.shareWithQwen !== true)
            throw new PublicError(400, 'Confirm sharing your summary with Qwen before asking for AI.');
          const result = await coach(draft.data, request);
          if (getDraft(s, input.draftId, now).claimed)
            throw new PublicError(409, 'The routine was already submitted.');
          const draftId = saveDraft(s, draft.data, result.plan, now);
          return json(res, 200, { ...result, draftId });
        }
      }
      json(res, 404, { error: 'Page not found.' });
    } catch (error) {
      if(error instanceof PublicError) diagnose(stage,'request_rejected',error.status);
      else diagnose(stage,'unexpected',500);
      if (res.headersSent) return res.end();
      if (error instanceof PublicError) json(res, error.status, { error: error.message });
      else json(res, 500, { error: defaultIssue });
    }
  }
  const app = withDiagnostics(handler, log);
  app.close = sessions.close;
  return app;
}
