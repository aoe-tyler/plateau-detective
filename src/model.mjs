import { createHmac, randomBytes } from 'node:crypto';
import { isIP, SocketAddress } from 'node:net';

const salt = randomBytes(32);
const opaque = value => createHmac('sha256', salt).update(value).digest('base64url');

// Tie an account to its OAuth grant, never to a session cookie or rotating access token.
export function modelUser(id) {
  const value = typeof id === 'string' ? id.trim() : Number.isSafeInteger(id) ? String(id) : '';
  return value ? opaque('user:' + value) : 'unidentified';
}

function normalizeIP(address) {
  if (typeof address !== 'string' || address.includes('%')) return;
  const version = isIP(address);
  if (!version) return;
  const family = version === 6 ? 'ipv6' : 'ipv4';
  return new SocketAddress({ address, family }).address.replace(/^::ffff:(?=\d+\.)/, '');
}

export function modelIP(req, secure) {
  const peer = normalizeIP(req.socket.remoteAddress);
  // Only the local cloudflared connector may supply the original HTTPS client address.
  if (secure && (peer === '127.0.0.1' || peer === '::1') && req.headers['x-forwarded-proto'] === 'https') {
    return normalizeIP(req.headers['cf-connecting-ip']) ?? peer;
  }
  return peer ?? 'unknown';
}

function limits(env) {
  function limit(value, fallback) {
    const raw = value?.trim();
    if (!raw) return fallback;
    // Invalid explicit values fail closed. Zero is also a deliberate off switch.
    return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0;
  }
  return {
    user: limit(env.MODEL_USER_DAILY_LIMIT, 10),
    ip: limit(env.MODEL_IP_DAILY_LIMIT, 20),
    global: limit(env.MODEL_GLOBAL_DAILY_LIMIT, 100),
  };
}

// Keep legacy credentials tied to OpenAI. Only the server can choose a destination.
export function modelSettings(env) {
  // A workspace key is never used with a different provider, even on misconfiguration.
  if (env.QWEN_API_KEY || env.QWEN_BASE_URL || env.QWEN_MODEL) {
    const base = env.QWEN_BASE_URL?.trim();
    const key = env.QWEN_API_KEY?.trim();
    const name = env.QWEN_MODEL?.trim() || 'qwen-plus';
    if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cn-beijing\.maas\.aliyuncs\.com\/compatible-mode\/v1$/.test(base ?? '') ||
        !/^sk-ws-[A-Za-z0-9._~-]{12,4090}$/.test(key ?? '') || !/^qwen-[a-z0-9][a-z0-9.-]{0,69}$/.test(name)) return {};
    const retention = env.QWEN_HEVY_RETENTION?.trim();
    const modelLiveRetention = env.QWEN_HEVY_ENABLED === 'true' && retention && /^[ -~]{5,240}$/.test(retention) ? retention : null;
    return {
      modelEndpoint: base + '/chat/completions', model: name, modelKey: key, modelProvider: 'Qwen',
      modelLiveRetention, modelLimits: limits(env),
    };
  }
  const key = env.MODEL_API_KEY?.trim();
  const base = env.MODEL_BASE_URL?.trim();
  const model = env.MODEL_NAME?.trim();
  if (/^sk-ws-/.test(key ?? '')) return {};
  const deepseekKey = env.DEEPSEEK_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const legacy = !key && !base && !model && !deepseekKey && openaiKey;
  const raw = base || (legacy ? 'https://api.openai.com/v1' : 'https://api.deepseek.com');
  let url;
  try {
    url = new URL(raw);
  } catch {
    return {};
  }
  if (url.protocol !== 'https:' || url.username || url.password || /[?#]/.test(raw)) return {};
  const deepseek = url.origin === 'https://api.deepseek.com';
  const openai = url.origin === 'https://api.openai.com';
  let name = model, credential = key, provider = url.hostname;
  if (deepseek) {
    name ||= 'deepseek-flash';
    credential ||= deepseekKey;
    provider = 'DeepSeek';
  } else if (openai) {
    name ||= env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini';
    credential ||= openaiKey;
    provider = 'OpenAI';
  }
  if (!name) return {};
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
  return {
    modelEndpoint: url.href, model: name, modelKey: credential, modelProvider: provider,
    modelLimits: limits(env),
  };
}

// Single server. Reserve all three allowances synchronously, including for cached demo results.
export function modelBudget(now, cap = limits({})) {
  const users = new Map(), ips = new Map();
  let day, used = 0, active = 0;
  return async ({ user, ip = 'unknown' }, call, upstream = true) => {
    const time = now();
    const today = Math.floor((time + 8 * 3600_000) / 86400_000);
    if (today !== day) {
      day = today;
      used = 0;
      users.clear();
      ips.clear();
    }
    const ipKey = opaque('ip:' + ip);
    const userKey = user ?? 'anonymous:' + ipKey;
    const requests = ips.get(ipKey) ?? 0;
    const quota = users.get(userKey) ?? { calls: 0, recent: [] };
    if (used >= cap.global || requests >= cap.ip || quota.calls >= cap.user) {
      return { coachFallback: 'daily_limit' };
    }
    quota.recent = quota.recent.filter(t => time - t < 60_000);
    if (quota.recent.length >= 3 || (upstream && active >= 2)) return { coachFallback: 'rate_limited' };
    quota.calls++;
    quota.recent.push(time);
    users.set(userKey, quota);
    ips.set(ipKey, requests + 1);
    used++;
    if (!upstream) return call();
    active++;
    try {
      return await call();
    } finally {
      active--;
    }
  };
}
