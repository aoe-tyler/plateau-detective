import test from 'node:test';
import assert from 'node:assert/strict';
import { demo } from '../src/demo.mjs';
import { analyse, mapHistory } from '../src/analysis.mjs';
import { using, workout, templates, today } from './fixture.mjs';

test('Demo, live and fallback dashboards share top-level, lift, workout, set, trend and plan fields', async t=>{
  const f=await using(t);
  await f.login();
  const live=(await f.call('/api/dashboard?mode=live')).data;
  const demo=(await f.call('/api/dashboard?mode=demo')).data;
  const guest=await using(t,{unconfigured:true});
  const fallback=(await guest.call('/api/dashboard?mode=live')).data;
  const keys=value=>Object.keys(value).sort();
  const fields = v => [v,v.lifts[0],v.workouts[0],v.workouts[0].sets[0],v.plan[0],
    v.analysis[v.lifts[0].id],v.analysis[v.lifts[0].id].points[0],v.volume[0],v.balance].map(keys);
  for(const v of [demo,fallback]){
    assert.deepEqual(fields(v),fields(live));
    assert.equal(v.draftId,null);
    assert.equal(v.routineCount,null);
    assert.ok(v.lifts.every(l=>l.weighted===true));
    assert.ok(v.plan.every(p=>p.modelReason===null));
  }
  assert.equal(typeof live.draftId,'string');
  assert.equal(live.routineCount,1);
  const newLive=(await f.call('/api/dashboard?mode=live')).data;
  const lc=(await f.call('/api/coach',{mode:'live',draftId:newLive.draftId})).data;
  const dc=(await f.call('/api/coach',{mode:'demo'})).data;
  assert.deepEqual(keys(lc),keys(dc));
  assert.equal(dc.draftId,null);
});
test('Demo 36 workouts, W08 99.2 kg, W09–12 plateau, 48/32 and 112 primary sets', () => {
  const report = analyse(demo);
  assert.equal(demo.workouts.length, 36);
  assert.deepEqual(report.flagged, ['bench', 'ohp']);
  assert.equal(report.analysis.bench.baseline.e1rm.toFixed(1), '99.2');
  assert.equal(report.analysis.bench.peak.toFixed(1), '99.2');
  assert.equal(report.analysis.ohp.peak.toFixed(1), '57.0');
  assert.equal(report.analysis.squat.stalled, false);
  assert.deepEqual(report.balance, { push: 48, pull: 32, total: 80, pushPct: 60 });
  assert.deepEqual(report.previous, { push: 36, pull: 28, total: 64, pushPct: 56 });
  assert.equal(
    report.volume.flatMap((v) => v.values).reduce((a, b) => a + b),
    112
  );
});
test('Week/day mapping uses the last 84 Shanghai dates, ignores warmups and duplicates', () => {
  const data = mapHistory(
    [workout(84), workout(83), workout(83), workout(0), workout(-1)],
    templates,
    today
  );
  assert.deepEqual(
    data.workouts.map((w) => [w.week, w.day]),
    [
      [1, 1],
      [12, 7],
    ]
  );
  assert.deepEqual(data.workouts[1].sets, [
    { lift: 'liftA', kg: 85, reps: 5, type: 'work' },
    { lift: 'liftB', kg: 65, reps: 5, type: 'work' },
  ]);
  assert.equal(data.lifts[0].muscle, 'Chest');
  assert.equal(data.lifts[1].pattern, 'pull');
  assert.ok(!JSON.stringify(data).includes('start_time'));
});
test('Missing week is unknown, single uses actual kg, 11 reps counts volume only', () => {
  const w = workout(1);
  w.exercises[0].sets.push(
    { type: 'failure', weight_kg: 101, reps: 1 },
    { type: 'dropset', weight_kg: 100, reps: 11 }
  );
  const report = analyse(mapHistory([workout(28), w], templates, today));
  assert.equal(report.analysis.liftA.latest.e1rm, 101);
  assert.equal(report.analysis.liftA.stalled, null);
  assert.equal(report.balance.push, 3);
  assert.deepEqual(report.flagged, []);
});
test('Unrounded gains break a plateau. Empty weeks and zero upper-body sets stay finite', () => {
  const data = mapHistory(
    [28, 21, 14, 7, 0].map((d) => workout(d, d ? 85 : 85.001)),
    templates,
    today
  );
  const report = analyse(data);
  assert.equal(report.analysis.liftA.stalled, false);
  const empty = analyse({ lifts: data.lifts, workouts: [] });
  assert.equal(empty.analysis.liftA.latest, null);
  assert.equal(empty.balance.pushPct, null);
});
test('A switch to demo stops outstanding pagination before a late page can restore write access', async (t) => {
  let release, arrived;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const reading = new Promise((resolve) => {
    arrived = resolve;
  });
  const f = await using(t, {
    onPage: async (key, page, signal) => {
      if (key === 'workouts' && page === 1) {
        arrived(signal);
        await wait;
      }
    },
  });
  await f.login();
  const loading = f.call('/api/dashboard?mode=live');
  const signal = await reading;
  await f.call('/api/dashboard?mode=demo');
  release();
  const response = await loading;
  assert.ok(signal.aborted);
  assert.equal(response.data.mode, 'demo');
  assert.ok(!response.data.draftId);
  assert.ok(!f.log.reads.includes('workouts/2'));
});
test('Shanghai midnight moves a working set into the correct week', () => {
  const before = { ...workout(7), start_time: '2026-12-07T15:59:59Z' };
  const after = { ...workout(6), start_time: '2026-12-07T16:00:00Z' };
  const data = mapHistory([before, after], templates, today);
  assert.deepEqual(
    data.workouts.map((w) => [w.week, w.day]),
    [
      [11, 7],
      [12, 1],
    ]
  );
});
test('Assisted, missing templates and nonpositive weights do not produce e1RM prescriptions', () => {
  const w = workout(0, 0);
  const report = analyse(mapHistory([w], [{ ...templates[0], type: 'bodyweight_assisted_reps' }], today));
  assert.ok(Object.values(report.analysis).every((v) => v.latest === null));
  assert.equal(report.balance.push, 1);
});
test('Paged Hevy reads (10/10/100) include oldest in-range sets, exclude older history', async (t) => {
  const f = await using(t, {
    data: {
      workouts: [...Array.from({ length: 21 }, (_, i) => workout(i)), workout(83), workout(84)],
      routines: Array.from({ length: 11 }, (_, id) => ({ id })),
      exercise_templates: [...Array.from({ length: 100 }, (_, i) => ({ id: 'x' + i })), ...templates],
    },
  });
  await f.login();
  const view = (await f.call('/api/dashboard?mode=live')).data;
  assert.equal(view.mode, 'live');
  assert.equal(view.workouts.length, 22);
  assert.equal(view.routineCount, 11);
  assert.equal(view.lifts.length, 2);
  assert.equal(view.workouts[0].week, 1);
  assert.deepEqual(f.log.readSizes, { workouts: 10, routines: 10, exercise_templates: 100 });
  assert.deepEqual(f.log.reads.sort(), [
    'exercise_templates/1',
    'exercise_templates/2',
    'routines/1',
    'routines/2',
    'workouts/1',
    'workouts/2',
    'workouts/3',
  ]);
});
test('Demo fallback with no configuration, empty history or invalid page never issues a write draft', async (t) => {
  for (const options of [
    { unconfigured: true },
    { data: { workouts: [] } },
    { malformed: true },
    { readError: 429 },
  ]) {
    const f = await using(t, options);
    if (!options.unconfigured) await f.login();
    const view = (await f.call('/api/dashboard?mode=live')).data;
    assert.equal(view.mode, 'demo');
    assert.equal(view.workouts.length, 36);
    assert.ok(view.notice);
    assert.ok(!view.draftId);
    assert.deepEqual(f.log.writes, []);
    if (options.unconfigured) assert.deepEqual(f.log.reads, []);
  }
});
