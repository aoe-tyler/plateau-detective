import assert from 'node:assert/strict';
import { withBrowser, capture } from './screen.mjs';
import { fixture, workout, templates, modelAnswer, modelDecisions } from './fixture.mjs';
import { fileURLToPath } from 'node:url';
const shot = (page, name) =>
  page.screenshot({
    path: fileURLToPath(new URL('../evidence/' + name + '.png', import.meta.url)),
    animations: 'disabled',
  });

async function scenario(options, run) {
  const f = await fixture(options);
  try {
    await withBrowser(f.origin, async (page) => {
      const requests = [];
      page.on('request', (req) => requests.push(req.method() + ' ' + new URL(req.url()).pathname));
      const login = async () => {
        const redirect = await page.context().request.get(f.origin + '/auth/login', { maxRedirects: 0 });
        const state = new URL(redirect.headers().location).searchParams.get('state');
        await page.goto(f.origin + '/oauth/callback?code=test-code&state=' + state);
        await page.waitForSelector('#case-count:not(:empty)');
        await page.waitForSelector('#heat-grid .cell');
      };
      await run({ page, requests, f, login });
    });
  } finally {
    await f.close();
  }
}

await scenario({ unconfigured: true }, async ({ page, requests, f }) => {
  await page.goto(f.origin + '/?mode=demo');
  await page.waitForSelector('#marks button');
  await page.context().setOffline(true);
  await capture(page, 'after');
  assert.equal(await page.locator('#stat-value').textContent(), '99.2');
  assert.equal(await page.locator('#marks .is-flagged').count(), 4);
  assert.equal(await page.locator('#trace .trace-flagged').count(), 1);
  assert.equal(await page.locator('#heat-grid .cell').count(), 20);
  assert.match(await page.textContent('#volume-value'), /48 push.*32 pull/);
  for (const lift of ['squat', 'deadlift', 'row', 'ohp', 'bench']) {
    await page.click('[data-lift="' + lift + '"]');
    assert.equal(await page.locator('.mark.is-flagged').count(), ['bench', 'ohp'].includes(lift) ? 4 : 0);
  }
  await page.focus('.mark.is-current');
  await page.keyboard.press('ArrowLeft');
  assert.match(await page.textContent('#point-week'), /11/);
  await page.keyboard.press('Home');
  assert.match(await page.textContent('#point-week'), /01/);
  await page.click('[data-muscle="Chest"][data-week="11"]');
  assert.match(await page.textContent('#volume-value'), /9 working sets/);
  await page.click('#texture');
  await page.click('#theme');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.evaluate(() => document.querySelector('#volume').scrollIntoView());
  await shot(page, 'dark-320');
  await page.click('#theme');
  await page.click('[data-evidence="ohp"]');
  assert.equal(await page.getAttribute('[data-lift="ohp"]', 'aria-pressed'), 'true');
  await page.click('a[href="#plan"]');
  const reviewY = await page.locator('#review').evaluate((el) => el.getBoundingClientRect().top);
  assert.ok(reviewY >= 0 && reviewY < 760);
  console.log('320px shortcut: Review button top after one tap =', Math.round(reviewY), 'px');
  assert.ok(await page.locator('#review').isDisabled());
  const selection = page.locator('#plan-items input');
  await selection.first().check();
  await selection.last().check();
  const before = requests.length;
  await page.click('#review');
  assert.ok(await page.isVisible('#preview'));
  assert.equal(await page.locator('#approval').evaluate((el) => el.scrollWidth - el.clientWidth), 0);
  await shot(page, 'preview-320');
  const preview = await page.textContent('#preview');
  assert.deepEqual(
    JSON.parse(preview).routine.exercises.map((e) => e.demo_lift),
    ['Barbell Bench Press', 'Barbell Overhead Press']
  );
  assert.equal(await page.locator('#approval-list li').count(), 2);
  await page.click('#cancel');
  assert.ok(!(await page.isVisible('#receipt')));
  await page.click('#review');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#approval', { state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'review');
  assert.equal(requests.length, before);
  await page.click('#review');
  await page.click('#confirm');
  await page.waitForSelector('#receipt');
  assert.equal(await page.textContent('#payload'), preview);
  await shot(page, 'receipt-320');
  assert.match(await page.textContent('#receipt-title'), /would POST/);
  assert.equal(requests.length, before);
  assert.equal(f.log.writes.length + f.log.grants.length + f.log.models.length, 0);
  await selection.first().uncheck();
  assert.ok(!(await page.isVisible('#receipt')));
  console.log(
    'Offline demo: 5 lifts, 4 red diamonds, dashed line, 20 cells, 48/32, keyboard, hatch, dark OK'
  );
  console.log(
    'Offline demo: preview 2 selected, cancel + Escape = 0 requests, receipt matches preview, edits clear it'
  );
});

await scenario({}, async ({ page, requests, f, login }) => {
  await login();
  assert.match(await page.textContent('#mode'), /Hevy/);
  assert.equal(await page.locator('#plan-items input:checked').count(), 0);
  await page.locator('#plan-items input').first().check();
  const before = requests.length;
  await page.click('#review');
  const payload = JSON.parse(await page.textContent('#preview'));
  assert.equal(payload.routine.exercises.length, 1);
  assert.ok(payload.routine.exercises[0].exercise_template_id);
  await page.click('#cancel');
  assert.equal(requests.length, before);
  assert.equal(f.log.writes.length, 0);
  await page.click('#review');
  await page.locator('#confirm').evaluate((button) => {
    button.click();
    button.click();
  });
  await page.waitForSelector('#receipt');
  assert.match(await page.textContent('#receipt-title'), /Created/);
  assert.deepEqual(f.log.writes, [payload]);
  assert.equal(requests.filter((r) => r === 'POST /api/routines').length, 1);
  console.log(
    'Fake live: review + cancel = 0 requests, double confirm = 1 POST /api/routines = 1 POST /v1/routines, exact selected payload'
  );
  await page.click('#use-demo');
  await page.waitForSelector('[data-lift="bench"]');
  await page.click('#use-live');
  await page.waitForSelector('[data-lift="liftA"]');
  await page.click('#logout');
  await page.waitForSelector('[data-lift="bench"]');
  assert.ok(!(await page.isVisible('#logout')));
  console.log('Fake live → demo → live → logout OK');
});

await scenario({ writeError: 403 }, async ({ page, f, login }) => {
  await login();
  await page.locator('#plan-items input').last().check();
  await page.click('#review');
  await page.click('#confirm');
  await page.waitForSelector('#write-error');
  assert.match(await page.textContent('#write-error'), /4 routines/);
  assert.ok(!(await page.isVisible('#receipt')));
  assert.equal(f.log.writes.length, 1);
  console.log('Fake 403: actionable 4-routine limit, no false receipt, 1 POST');
});
await scenario({ data: { workouts: [] } }, async ({ page, login }) => {
  await login();
  assert.match(await page.textContent('#mode'), /Demo/);
  assert.match(await page.textContent('#notice'), /No working sets/);
  assert.equal(await page.locator('#marks button').count(), 12);
  console.log('Empty history → labelled demo with sync option OK');
});
await scenario(
  {
    data: {
      workouts: [workout(7)],
      exercise_templates: templates.map((t) => ({
        ...t,
        title: '<b>Long exercise</b> '.repeat(8),
        primary_muscle_group: 'quadriceps',
      })),
    },
  },
  async ({ page, login }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await login();
    assert.equal(await page.locator('.mark').count(), 1);
    assert.equal(await page.locator('#lift-controls b').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.doesNotMatch(await page.textContent('main'), /NaN|Infinity|undefined/);
    assert.ok(await page.locator('#review').isDisabled());
    console.log(
      'Missing weeks, long custom names and no push/pull: 320 px, no overflow or invented values'
    );
  }
);

await scenario(
  {
    model: () => modelAnswer(),
  },
  async ({ page, f }) => {
    await page.goto(f.origin + '/?mode=demo');
    await page.locator('#plan-items input').first().check();
    assert.equal(f.log.models.length, 0);
    await page.click('#ai-options summary');
    assert.equal(await page.textContent('#ask'), 'Send summary to DeepSeek');
    assert.match(await page.textContent('#ai-options'), /DeepSeek/);
    assert.doesNotMatch(await page.textContent('#ai-options'), /OpenAI/);
    await page.click('#ask');
    await page.waitForFunction(() =>
      document.querySelector('#coach-source').textContent.includes('AI coach · DeepSeek')
    );
    assert.equal(f.log.models.length, 1);
    assert.deepEqual(await page.locator('.model-reason .reason-text').allTextContents(),
      modelDecisions.map(item=>item.reason));
    assert.equal(await page.locator('#clues .server-evidence').count(),3);
    assert.match(await page.locator('.server-evidence').first().textContent(), /Training data.*99.2/);
    assert.match(await page.locator('.model-reason').first().textContent(), /Model reason/);
    await page.locator('#coach').screenshot({path:fileURLToPath(new URL('../evidence/coach-model.png',import.meta.url))});
    console.log('Three fake model reasons displayed separately from training evidence');
    assert.match(await page.locator('.plan-dose').first().textContent(), /1 × 5 · 85 kg/);
    assert.equal(await page.locator('#plan-items input:checked').count(), 0);
    assert.ok(await page.isDisabled('#review'));
    assert.equal(f.log.writes.length, 0);
    console.log(
      'Fake AI: first load = 0 calls, explicit opt-in = 1, new plan clears approval and cannot write'
    );
  }
);
await scenario({ model: () => modelAnswer(), limits: { MODEL_IP_DAILY_LIMIT: '1' } }, async ({ page, f }) => {
  await page.goto(f.origin + '/?mode=demo');
  await page.click('#ai-options summary');
  await page.click('#ask');
  await page.waitForSelector('.model-reason');
  await page.click('#ask');
  await page.waitForFunction(() => document.querySelector('#coach-state').textContent.includes('Daily AI limit'));
  assert.match(await page.textContent('#coach-state'), /local rule coach.*midnight in Shanghai/);
  assert.match(await page.textContent('#coach-source'), /Coach · Rules/);
  assert.equal(await page.locator('.model-reason').count(), 0);
  assert.equal(await page.locator('#plan-items input').count(), 3);
  assert.equal(f.log.models.length, 1);
});
await scenario({ model: () => modelAnswer() }, async ({ page, f, login }) => {
  await page.goto(f.origin + '/?mode=demo');
  await page.locator('footer').getByRole('link', { name: 'Privacy / AI data' }).click();
  await page.waitForURL('**/privacy');
  assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'Privacy / AI data');
  assert.match(await page.textContent('main'), /Apps and AI plugins/);
  await login();
  assert.ok(await page.locator('#ai-options').isHidden());
  assert.ok(await page.locator('#ai-demo-only').isVisible());
  assert.match(await page.textContent('#coach-source'), /Coach · Rules/);
  assert.ok((await page.locator('#plan-items input').count()) > 0);
  assert.equal(f.log.models.length, 0);
  assert.equal(f.log.writes.length, 0);
  console.log('Public privacy page and live rule-only coach verified');
});
await scenario({model:()=>modelAnswer([{choice:'trim'},{choice:'repeat',reason:'Missing data.'},{choice:'trim',reason:'Check form.'}])},async({page,f})=>{
  await page.goto(f.origin+'/?mode=demo');
  await page.click('#ai-options summary');
  await page.click('#ask');
  await page.waitForFunction(()=>document.getElementById('coach-state').textContent.includes('local rule coach'));
  assert.match(await page.textContent('#coach-state'),/incomplete|invalid/i);
  assert.match(await page.textContent('#coach-source'),/Rules/);
  assert.equal(await page.locator('.model-reason').count(),0);
  assert.equal(await page.locator('#plan-items input').count(),3);
  assert.equal(f.log.writes.length,0);
  await page.locator('#coach').screenshot({path:fileURLToPath(new URL('../evidence/coach-fallback.png',import.meta.url))});
  console.log('Missing reason → labelled rule fallback, zero model reasons and zero account writes');
});
await scenario({ unconfigured: true }, async ({ page, f }) => {
  let release, started;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const pending = new Promise((resolve) => {
    started = resolve;
  });
  await page.route('**/api/dashboard*', async (r) => {
    started();
    await hold;
    await r.fulfill({ status: 503, json: { error: 'temporarily offline' } });
  });
  await page.goto(f.origin + '/?mode=live');
  await pending;
  assert.match(await page.textContent('#notice'), /Reading/);
  assert.ok(await page.isHidden('#layout'));
  assert.ok(await page.isVisible('#loading-demo'));
  release();
  await page.waitForSelector('#retry');
  await page.unroute('**/api/dashboard*');
  await page.click('#retry a[href*="demo"]');
  await page.waitForSelector('#marks button');
  assert.match(await page.textContent('#mode'), /Demo/);
  console.log('Loading indicator, direct demo shortcut, failed load and retry to demo OK');
});
await scenario(
  {
    data: {
      workouts: [workout(0)],
      exercise_templates: templates.map((t) => ({ ...t, type: 'duration' })),
    },
  },
  async ({ page, login }) => {
    await login();
    assert.ok(await page.isHidden('.chart'));
    assert.equal(await page.locator('.cell').count(), 8);
    assert.ok(await page.isDisabled('#review'));
    assert.match(await page.textContent('#stat-week'), /No eligible/);
    console.log('No eligible weights: keeps muscle volume, no plateau or routine');
  }
);
console.log(
  'All 10 browser scenarios finished. Verified browser disconnect and HTTP server close for each.'
);
