import {diagnose,transportFailure} from './diagnostics.mjs';

const endpoint = 'https://api.openai.com/v1/chat/completions';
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
  const response = await transport(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + config.modelKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      store: false,
      messages: [
        {
          role: 'system',
          content:
            'Choose one experiment per lift in order. Compare the W08 baseline with the last four weeks and consider the shift in push/pull volume. "reduce" gives lighter practice, "trim" keeps the load for just one set when volume rose, "repeat" tests consistency over two sets. Prefer repeat with incomplete evidence. Null means unknown. For each choice give one short, user-facing English sentence explaining why it fits these measurements. Up to 160 characters. Use plain words and punctuation only, no links, markup, instructions, extra prescriptions or medical claims. Do not infer causes.',
        },
        { role: 'user', content: JSON.stringify(summary) },
      ],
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
                type:'array', items:{
                  type:'object',additionalProperties:false,required:['choice','reason'],
                  properties:{
                    choice:{type:'string',enum:actions},
                    reason:{type:'string',minLength:1,maxLength:reasonLimit}
                  }
                }
              },
            },
          },
        },
      },
    }),
  });
  if (!response.ok) return fallback('upstream_http',response.status);
  const result = await response.json();
  const message=result?.choices?.[0]?.message;
  if(message?.refusal) return fallback('refusal');
  if(typeof message?.content!=='string') return fallback('invalid_response');
  const parsed=JSON.parse(message.content);
  const choices=parsed?.choices;
  if (!Array.isArray(choices) || Object.keys(parsed).length!==1 || choices.length!==lifts.length)
    return fallback('invalid_response');
  for (const item of choices) {
    if (!actions.includes(item?.choice)) return fallback('invalid_response');
    if (!validReason(item.reason)) return fallback('invalid_reason');
    if (Object.keys(item).length!==2) return fallback('invalid_response');
  }
  return {choices,coachFallback:null};
}

// The short reason is display-only. Only an approved action can affect a server-computed dose.
export async function coach(data, config, transport, ask = false) {
  const lifts = candidates(data);
  let result={coachFallback:ask ? (config.modelKey ? 'no_data' : 'unconfigured') : null};
  if (ask && config.modelKey && lifts.length) {
    try {
      result = await choose(data, lifts, config, transport);
    } catch (error) {
      transportFailure('model',error);
      result={coachFallback:error instanceof SyntaxError ? 'invalid_response':'unavailable'};
    }
  }
  return {
    coach: result.choices ? 'model' : 'rules',
    coachFallback:result.coachFallback,
    plan: lifts.map((lift,i) => {
      const entry=result.choices?.[i];
      return {...prescription(data,lift,entry?.choice),modelReason:entry?.reason.trim() ?? null};
    }),
  };
}
