// Keep legacy credentials tied to OpenAI. Only the server can choose a destination.
export function modelSettings(env) {
  const key = env.MODEL_API_KEY?.trim();
  const base = env.MODEL_BASE_URL?.trim();
  const model = env.MODEL_NAME?.trim();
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
  return { modelEndpoint: url.href, model: name, modelKey: credential, modelProvider: provider };
}

// Budget one running server. Count attempts before awaiting the provider, including failures.
export function modelBudget(now) {
  const sessions = new WeakMap();
  let day, used = 0, active = 0;
  return async (session, call) => {
    const time = now();
    const today = Math.floor((time + 8 * 3600_000) / 86400_000);
    if (today !== day) {
      day = today;
      used = 0;
    }
    if (active >= 2 || used >= 500) return { coachFallback: 'rate_limited' };
    if (session) {
      const previous = sessions.get(session);
      const quota = previous?.day === day ? previous : { day, calls: 0, recent: [] };
      quota.recent = quota.recent.filter(t => time - t < 60_000);
      if (quota.calls >= 30 || quota.recent.length >= 3) return { coachFallback: 'rate_limited' };
      quota.calls++;
      quota.recent.push(time);
      sessions.set(session, quota);
    }
    used++;
    active++;
    try {
      return await call();
    } finally {
      active--;
    }
  };
}
