import { charts } from './charts.mjs';
import { buildBody, buildMockBody } from './payload.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const source = params.get('mode') === 'live' ? 'live' : 'demo';
const dose = (p) => `${p.sets} × ${p.reps} · ${p.weight} kg`;
function make(tag, text, style) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (style) el.className = style;
  return el;
}
async function request(url, input) {
  const response = await fetch(
    url,
    input
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }
      : {}
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Please reload this page.', { cause: 'service' });
  return data;
}
function notice(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}
function account(view, live) {
  $('mode').textContent = live ? 'My Hevy' : 'Demo mode';
  $('account').hidden = !view.configured;
  $('connect').hidden = view.connected;
  if (view.modelLiveRetention) {
    $('connection-ai').textContent = 'Connecting does not send data to AI. If you later choose AI, Alibaba Cloud Model Studio (Qwen) receives a training summary. Retention: ' + view.modelLiveRetention;
  }
  if (view.modelAvailable) {
    const provider = view.modelProvider;
    $('ai-provider').textContent = provider;
    $('ask').textContent = 'Send summary to ' + provider;
  }
  $('use-demo').hidden = !live;
  $('use-live').hidden = !view.connected || live;
  $('logout').hidden = !view.connected;
  $('connect').onclick = () => $('connection').showModal();
  $('stay').onclick = () => $('connection').close();
  $('logout').onclick = async () => {
    try {
      await request('/api/logout', {});
      location.replace('/?mode=demo');
    } catch {
      notice('Could not sign out. Check your connection and retry.');
    }
  };
  const messages = new Map([
    ['denied', 'Connection cancelled. You can still try everything in demo mode.'],
    ['expired', 'This sign-in link expired or was invalid. Start a new connection to Hevy.'],
    ['auth_error', 'Hevy could not complete sign-in. Reconnect when ready, or try the demo below.'],
    ['unconfigured', 'Hevy is not configured here. Demo mode works offline.'],
  ]);
  notice(messages.get(params.get('notice')) || view.notice);
}

function setupCase(view) {
  const live = view.mode === 'live';
  const byId = new Map(view.lifts.map((l) => [l.id, l]));
  const name = (id) => byId.get(id).name;
  const { balance, previous } = view;
  let snapshot = null,
    busy = false,
    submitted = false;
  account(view, live);
  $('case-count').textContent = `${view.flagged.length} of ${view.lifts.length} flagged`;
  $('case-meta').textContent = `${view.workouts.length} ${live ? 'Hevy' : 'simulated'} workouts`;
  $('source').textContent = live
    ? `Hevy · ${view.routineCount} existing routines · Last 84 days through today (Shanghai)`
    : 'Hevy Labs · Synthetic training data · Simulation only';
  $('layout').hidden = false;
  const selectLift = charts(view);
  $('ai-demo-only').hidden = !live || view.modelAvailable;
  $('ai-summary-kind').textContent = live ? 'your training summary:' : 'synthetic Demo';
  $('ai-live-retention').textContent = live && view.modelLiveRetention ? 'Provider retention: ' + view.modelLiveRetention : '';

  function renderCoach() {
    const model = view.coach === 'model';
    $('coach-source').textContent =
      `03 / ${model ? 'AI coach · ' + view.modelProvider : 'Coach · Rules'}${live ? '' : ' · Demo'}`;
    const compare = balance.total
      ? `W09–12 · ${balance.push} push / ${balance.pull} pull sets` +
        (previous.total ? ` (W05–08 · ${previous.push} / ${previous.pull})` : '')
      : 'No upper-body split is available yet.';
    const intro = make('a', compare);
    intro.href = '#volume';
    $('coach-intro').replaceChildren(intro);
    $('clues').replaceChildren();
    for (const p of view.plan) {
      const li = make('li'),
        content = make('div'),
        header = make('strong');
      const link = make('a', byId.get(p.lift).short);
      link.href = '#trends';
      link.dataset.evidence = p.lift;
      link.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        selectLift(p.lift, true);
      };
      header.append(link);
      const trend = view.analysis[p.lift];
      if (trend.stalled) header.append(' · 4 weeks flat');
      const facts=make('p','','server-evidence');
      if(model) facts.append(make('span','Training data','source-label'));
      facts.append(document.createTextNode(p.evidence));
      content.append(header,facts);
      if(model && p.modelReason) {
        const reason=make('p','','model-reason');
        reason.append(make('span','Model reason','source-label'),make('span',p.modelReason,'reason-text'));
        content.append(reason);
      }
      content.append(make('p',p.action,'action'),make('p',p.effect,'outcome'));
      li.append(content);
      $('clues').append(li);
    }
    $('ai-options').hidden = !view.modelAvailable || !view.plan.length;
    $('plan-items').replaceChildren();
    view.plan.forEach((p, i) => {
      const label = make('label', '', 'plan-item'),
        input = make('input'),
        text = make('span');
      input.type = 'checkbox';
      input.value = String(i);
      const top = view.analysis[p.lift].latest;
      text.append(
        make('span', name(p.lift), 'plan-name'),
        make('span', `Last best · ${top.kg} kg × ${top.reps}`, 'plan-detail')
      );
      label.append(input, text, make('span', dose(p), 'plan-dose'));
      $('plan-items').append(label);
    });
    if (!view.plan.length) {
      $('plan-intro').textContent =
        'No weighted set of 1–10 reps in week 12. Log one to get a proposal, or explore the demo.';
      $('write-note').hidden = true;
    }
    updatePlan();
  }
  const selectedItems = () =>
    [...$('plan-items').querySelectorAll('input:checked')].map((box) => view.plan[Number(box.value)]);
  function updatePlan() {
    const count = selectedItems().length;
    $('plan-count').textContent = `${count} / ${view.plan.length} selected`;
    $('review').disabled = busy || submitted || !count;
    $('receipt').hidden = true;
    $('receipt').querySelector('details').open = false;
    $('payload').textContent = $('receipt-title').textContent = $('receipt-description').textContent = '';
  }
  function lock(value) {
    busy = value;
    $('plan-items').disabled = $('ask').disabled = $('logout').disabled = value || submitted;
    $('review').disabled = value || submitted || !selectedItems().length;
    $('confirm').disabled = $('cancel').disabled = value;
  }

  if (live) {
    $('approval-kind').textContent = 'Approval required / Hevy';
    $('approval-title').textContent = 'Create this routine in Hevy?';
    $('approval-text').textContent =
      'Only these exercises will be saved in a new routine. Existing routines will stay unchanged.';
    $('confirm').textContent = 'Create in Hevy';
    $('write-note').textContent =
      'Nothing is preselected. Only final confirmation creates a new routine in Hevy.';
  }
  $('plan-items').onchange = updatePlan;
  $('review').onclick = () => {
    const items = selectedItems();
    if (!items.length || busy || submitted) return;
    const payload = live ? buildBody(items) : buildMockBody(items, view.lifts);
    snapshot = { payload, lifts: items.map((p) => p.lift), draftId: view.draftId };
    $('approval-list').replaceChildren(...items.map((p) => make('li', `${name(p.lift)} — ${dose(p)}`)));
    $('preview').textContent = JSON.stringify(payload, null, 2);
    $('preview').parentElement.open = true;
    $('approval').showModal();
    $('preview').scrollTop = 0;
  };
  function clearPreview() {
    snapshot = null;
    $('preview').textContent = '';
    $('approval-list').replaceChildren();
  }
  $('cancel').onclick = () => {
    if (!busy) {
      clearPreview();
      $('approval').close();
    }
  };
  $('approval').oncancel = (e) => {
    if (busy) e.preventDefault();
    else clearPreview();
  };
  $('confirm').onclick = async () => {
    if (!$('approval').open || busy || !snapshot || submitted) return;
    const approved = snapshot;
    snapshot = null;
    lock(true);
    if (live) $('confirm').textContent = 'Saving…';
    try {
      if (live) {
        const result = await request('/api/routines', { ...approved, confirm: true });
        if (result.created !== true) throw new Error();
      }
      $('receipt-title').textContent = live ? 'Created in Hevy' : 'would POST /v1/routines';
      const n = approved.lifts.length;
      $('receipt-description').textContent =
        `${n} exercise${n === 1 ? '' : 's'} ` +
        (live
          ? 'saved to your new routine.'
          : 'approved for simulation. No network request was sent and nothing was saved to Hevy.');
      $('payload').textContent = JSON.stringify(approved.payload, null, 2);
      $('receipt').hidden = false;
    } catch (error) {
      $('write-error').textContent =
        error.cause === 'service'
          ? error.message
          : 'The save could not be verified. Check Hevy before trying again.';
      $('write-error').hidden = false;
    } finally {
      submitted = live;
      clearPreview();
      $('approval').close();
      lock(false);
      $('logout').disabled = false;
      if (live) {
        $('reload').hidden = false;
        $('plan-count').textContent = $('receipt').hidden ? 'Review required' : 'Saved';
        $('review').hidden = true;
      }
      giveFocus($('receipt').hidden ? 'write-error' : 'receipt');
    }
  };
  function giveFocus(id) {
    $(id).focus({ preventScroll: true });
    $(id).scrollIntoView({ block: 'nearest' });
  }
  $('ask').onclick = async () => {
    if (busy || submitted) return;
    lock(true);
    $('coach-state').textContent = 'Checking your training summary…';
    try {
      const response = await request('/api/coach', {
        mode: view.mode, draftId: view.draftId,
        ...(live && view.modelProvider === 'Qwen' ? { shareWithQwen: true } : {}),
      });
      Object.assign(view, response);
      renderCoach();
      $('coach-state').textContent =
        view.coach === 'model'
          ? 'AI suggestions ready. Review the new selection below.'
          : view.coachFallback === 'daily_limit'
          ? 'Daily AI limit reached. Showing the local rule coach. Limits reset at midnight in Shanghai.'
          : view.coachFallback === 'rate_limited'
          ? 'Too many AI requests right now. Showing the local rule coach. Try again in a minute.'
          : view.coachFallback==='invalid_response'
          ? 'The AI response was incomplete or invalid. Showing the local rule coach.'
          : 'AI is unavailable. Showing the local rule coach.';
    } catch {
      $('coach-state').textContent = 'Keeping your current plan. You can still review it below.';
    } finally {
      lock(false);
    }
  };
  renderCoach();
}

$('theme').onclick = (e) => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  e.currentTarget.setAttribute('aria-pressed', String(dark));
};
if (source === 'live') {
  notice('Reading your last 12 weeks from Hevy…');
  $('loading-demo').hidden = false;
}
request('/api/dashboard?mode=' + source)
  .then(setupCase)
  .catch(() => {
    $('mode').textContent = 'Offline';
    $('layout').hidden = true;
    notice('Could not load your case file. Check that the local server is running.');
    $('retry').hidden = false;
  })
  .finally(() => {
    $('loading-demo').hidden = true;
  });
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
