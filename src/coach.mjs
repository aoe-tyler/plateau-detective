import {diagnose,transportFailure} from './diagnostics.mjs';
import { modelBudget } from './model.mjs';

const actions = ['reduce','repeat','trim'];
const reasonLimit = 160;

function validReason(value) {
  if (typeof value !== 'string' || value.length>reasonLimit*2 || [...value].length>reasonLimit) return false;
  // A single plain-language sentence, with no markup, links, control or direction characters.
  if (/^\s*(?:[-*+]|\d+\.)\s/u.test(value)) return false;
  return /\p{L}/u.test(value) &&
    /^[\p{L}\p{M}\p{N}\p{Zs}.,!?'"’“”()–—%×+&/\-]+$/u.test(value) && !/\bwww\./i.test(value);
}
function fallback(category,status=502) {
  diagnose('model',category,status);
  return {coachFallback: ['invalid_reason','invalid_json','invalid_response'].includes(category)
    ? 'invalid_response' : 'unavailable'};
}
const format = (n) => n.toFixed(1);

function candidates(data) {
  if (data.mode === 'demo') return ['bench', 'row', 'ohp'].map((id) => data.lifts.find((l) => l.id === id));
  const { balance, analysis } = data;
  const weaker = balance.push > balance.pull ? 'pull' : balance.push < balance.pull ? 'push' : null;
  const score = (lift) =>
    (analysis[lift.id].stalled ? 4 : 0) +
    (lift.pattern === weaker ? 2 : 0) +
    analysis[lift.id].points.filter(Boolean).length / 12;
  return data.lifts
    .filter((lift) => analysis[lift.id].latest)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 3);
}

function prescription(data, lift, choice) {
  const { latest, baseline, peak, stalled } = data.analysis[lift.id];
  const { push, pull } = data.balance;
  const { kg, reps } = latest;
  const under = lift.pattern === 'pull' ? pull < push : lift.pattern === 'push' && push < pull;
  const adjust = choice === 'reduce' || (!choice && (stalled || under));
  const base =
    stalled === null
      ? 'W12 top set was ' + kg + ' kg × ' + reps + '. Some comparison weeks are missing.'
      : 'W08 ' + format(baseline.e1rm) + ' kg → W09–12 best ' + format(peak) + ' kg e1RM.';
  const evidence = under
    ? push + ' push vs. ' + pull + ' pull sets in W09–12. Last top set ' + kg + ' kg × ' + reps + '.'
    : base;
  if (choice === 'trim')
    return {
      lift: lift.id,
      sets: 1,
      reps,
      weight: kg,
      evidence,
      action: 'Try a single set of ' + reps + ' at ' + kg + ' kg.',
      effect: 'Keep the load familiar while limiting session volume.',
    };
  let weight = kg,
    sets = 2,
    target = reps;
  if (adjust) {
    weight = Math.max(0.01, Math.floor(kg * 0.93 * 100) / 100);
    if (kg >= 25) weight = Math.floor((kg * 0.93) / 2.5) * 2.5;
    if (data.mode === 'demo') {
      if (lift.id === 'bench') sets = 3;
      if (lift.id === 'ohp') {
        weight = kg - 5;
        target = 6;
      }
      if (lift.id === 'row') {
        weight = kg - 7.5;
        sets = 4;
        target = 8;
      }
    }
  }
  const action = (adjust ? 'Lighten to ' : 'Repeat ') + sets + ' × ' + target + ' at ' + weight + ' kg.';
  const effect = adjust
    ? under
      ? 'Add practice for the less frequent movement.'
      : 'Leave more reps in reserve to check form.'
    : 'Check consistency before adding weight.';
  return { lift: lift.id, sets, reps: target, weight, evidence, action, effect };
}

function completionOptions(provider) {
  if (provider !== 'OpenAI') {
    // Both compatible providers require local validation of the JSON object.
    return {
      response_format: { type: 'json_object' },
      max_tokens: 500,
      ...(provider === 'Qwen' ? { enable_thinking: false } : {}),
      ...(provider === 'DeepSeek' ? { thinking: { type: 'disabled' } } : {}),
    };
  }
  return {
    store: false,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'next_session',
        strict: true,
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['choices'],
          properties: {
            choices: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['choice', 'reason'],
                properties: {
                  choice: { type: 'string', enum: actions },
                  reason: { type: 'string', minLength: 1, maxLength: reasonLimit },
                },
              },
            },
          },
        },
      },
    },
  };
}

async function choose(data, lifts, config, transport) {
  const summary = {
    push: data.balance.push,
    pull: data.balance.pull,
    previousPush: data.previous.push,
    previousPull: data.previous.pull,
    lifts: lifts.map((lift) => {
      const { baseline, latest, peak, stalled } = data.analysis[lift.id];
      return {
        pattern: lift.pattern,
        baseline: baseline?.e1rm ?? null,
        peak,
        stalled,
        topKg: latest.kg,
        reps: latest.reps,
      };
    }),
  };
  const response = await transport(config.modelEndpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + config.modelKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      ...completionOptions(config.modelProvider),
      messages: [
        {
          role: 'system',
          content:
            'Choose one experiment per lift in order. Compare the W08 baseline with the last four weeks and consider the shift in push/pull volume. "reduce" gives lighter practice, "trim" keeps the load for just one set when volume rose, "repeat" tests consistency over two sets. Prefer repeat with incomplete evidence. Null means unknown. For each choice give one short, user-facing English sentence explaining why it fits these measurements. Up to 160 characters. Use plain words and punctuation only, no links, markup, instructions, extra prescriptions or medical claims. Do not infer causes. ' +
            'Return only a JSON object with exactly ' + lifts.length + ' choices, in input order. ' +
            'Example for one lift: {"choices":[{"choice":"repeat","reason":"The most recent set is a useful baseline."}]}',
        },
        { role: 'user', content: JSON.stringify(summary) },
      ],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return fallback('upstream_http', response.status);
  }
  const result = await response.json();
  const completion = result?.choices?.[0];
  const message = completion?.message;
  if (message?.refusal) return fallback('refusal');
  // JSON mode can return spaces even on stop. Never use a partial or truncated batch.
  if (!Array.isArray(result?.choices) || result.choices.length !== 1 ||
      (completion?.finish_reason !== undefined && completion.finish_reason !== 'stop') ||
      typeof message?.content !== 'string' || !message.content.trim()) {
    return fallback('invalid_response');
  }
  const parsed = JSON.parse(message.content);
  const choices = parsed?.choices;
  if (!Array.isArray(choices) || Object.keys(parsed).length !== 1 || choices.length !== lifts.length)
    return fallback('invalid_response');
  for (const item of choices) {
    if (!actions.includes(item?.choice)) return fallback('invalid_response');
    if (!validReason(item.reason)) return fallback('invalid_reason');
    if (Object.keys(item).length !== 2) return fallback('invalid_response');
  }
  return { choices, coachFallback: null };
}

// The cache contains only the fixed synthetic example. Never share a live response.
export function createCoach(config, transport, now) {
  const withinBudget = modelBudget(now, config.modelLimits);
  let demoPending, demoCache;

  function requestChoices(data, lifts, identity) {
    const call = () => choose(data, lifts, config, transport);
    if (data.mode !== 'demo') return withinBudget(identity, call);
    if (demoCache && demoCache.until > now()) return withinBudget(identity, () => demoCache.result, false);
    if (demoPending) return withinBudget(identity, () => demoPending, false);
    return withinBudget(identity, () => {
      demoPending = call().then(result => {
        if (result.choices) demoCache = { result, until: now() + 10 * 60_000 };
        return result;
      }).finally(() => { demoPending = null; });
      return demoPending;
    });
  }

  return async function coach(data, { ask = false, user, ip } = {}) {
    const lifts = candidates(data);
    const allowed = data.mode === 'demo' || (config.modelProvider === 'Qwen' && Boolean(config.modelLiveRetention));
    const fallbackReason = !allowed ? 'demo_only' : config.modelKey ? 'no_data' : 'unconfigured';
    let result = { coachFallback: ask ? fallbackReason : null };
    if (ask && allowed && config.modelKey && lifts.length) {
      try {
        result = await requestChoices(data, lifts, { user, ip });
      } catch (error) {
        transportFailure('model', error);
        result = { coachFallback: error instanceof SyntaxError ? 'invalid_response' : 'unavailable' };
      }
    }
    return {
      coach: result.choices ? 'model' : 'rules',
      coachFallback: result.coachFallback,
      plan: lifts.map((lift, i) => {
        const entry = result.choices?.[i];
        return { ...prescription(data, lift, entry?.choice), modelReason: entry?.reason.trim() ?? null };
      }),
    };
  };
}
