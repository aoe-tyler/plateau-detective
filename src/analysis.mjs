const day = 86_400_000;
const shanghaiDay = (ms) => Math.floor((ms + 8 * 3600_000) / day);
const offset = (start, now) => shanghaiDay(Date.parse(start)) - shanghaiDay(now) + 83;
export function inWindow(start, now) {
  const index = offset(start, now);
  return index >= 0 && index < 84 && Date.parse(start) <= now;
}

const push = new Set(['chest', 'shoulders', 'triceps']);
const pull = new Set(['upper_back', 'lats', 'traps', 'biceps']);
const work = new Set(['normal', 'failure', 'dropset']);
function describe(t, id, title) {
  const name = String(t?.title || title || 'Unlisted exercise').slice(0, 100);
  const group = t?.primary_muscle_group || 'other';
  const muscle =
    group === 'quadriceps' ? 'Quads' : group.charAt(0).toUpperCase() + group.slice(1).replaceAll('_', ' ');
  let pattern = push.has(group) ? 'push' : pull.has(group) ? 'pull' : 'other';
  if (/\b(deadlift|squat)\b/i.test(name)) pattern = 'legs';
  else if (/\b(rear delt|reverse fly|face pull)\b/i.test(name)) pattern = 'pull';
  return { id, name, short: name, muscle, pattern, weighted: t?.type === 'weight_reps' };
}

export function mapHistory(history, templates, now) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const seen = new Set(),
    lifts = new Map(),
    workouts = [];
  for (const w of history) {
    if (!inWindow(w.start_time, now) || (w.id && seen.has(w.id))) continue;
    seen.add(w.id);
    const index = offset(w.start_time, now);
    const sets = [];
    for (const ex of w.exercises ?? []) {
      const id = ex.exercise_template_id;
      if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) continue;
      for (const set of ex.sets ?? []) {
        if (!work.has(set.type)) continue;
        if (!lifts.has(id)) lifts.set(id, describe(byId.get(id), id, ex.title));
        sets.push({
          lift: id,
          kg: Number.isFinite(set.weight_kg) ? set.weight_kg : null,
          reps: Number.isInteger(set.reps) ? set.reps : null,
          type: 'work',
        });
      }
    }
    if (sets.length) workouts.push({ week: Math.floor(index / 7) + 1, day: (index % 7) + 1, sets });
  }
  workouts.sort((a, b) => a.week - b.week || a.day - b.day);
  return { workouts, lifts: [...lifts.values()] };
}

const epley = (set) => (set.reps === 1 ? set.kg : set.kg * (1 + set.reps / 30));
function trend(points) {
  const baseline = points[7],
    recent = points.slice(8);
  const complete = Boolean(baseline) && recent.every(Boolean);
  const peak = complete ? Math.max(...recent.map((p) => p.e1rm)) : null;
  const gain = complete ? peak - baseline.e1rm : null;
  return { points, baseline, latest: points[11], peak, gain, stalled: complete ? gain <= 1e-8 : null };
}
export function balanceFor(counts, start) {
  const totalFor = (pattern) => counts.slice(start, start + 4).reduce((n, c) => n + c[pattern], 0);
  const push = totalFor('push'),
    pull = totalFor('pull'),
    total = push + pull;
  return { push, pull, total, pushPct: total ? Math.round((100 * push) / total) : null };
}

export function analyse({ workouts, lifts }) {
  const byId = new Map(lifts.map((lift) => [lift.id, lift]));
  const points = new Map(lifts.map((l) => [l.id, Array(12).fill(null)]));
  const counts = Array.from({ length: 12 }, () => ({ push: 0, pull: 0 }));
  const muscles = new Map(lifts.map((l) => [l.muscle, [0, 0, 0, 0]]));
  for (const { week, sets } of workouts) {
    for (const set of sets) {
      const lift = byId.get(set.lift);
      if (!lift || set.type !== 'work') continue;
      if (week >= 9) muscles.get(lift.muscle)[week - 9]++;
      if (lift.pattern === 'push' || lift.pattern === 'pull') counts[week - 1][lift.pattern]++;
      if (lift.weighted === false || !(set.kg > 0) || !(set.reps >= 1 && set.reps <= 10)) continue;
      const value = epley(set),
        series = points.get(set.lift);
      if (!series[week - 1] || series[week - 1].e1rm < value)
        series[week - 1] = { ...set, week, e1rm: value };
    }
  }
  const analysis = Object.fromEntries([...points].map(([id, series]) => [id, trend(series)]));
  const flagged = lifts.filter((l) => analysis[l.id].stalled).map((l) => l.id);
  const order = ['Chest', 'Shoulders', 'Upper back', 'Quads', 'Posterior chain'];
  const rank = (name) => (order.includes(name) ? order.indexOf(name) : order.length);
  const volume = [...muscles]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([muscle, values]) => ({ muscle, values }));
  return { analysis, flagged, volume, balance: balanceFor(counts, 8), previous: balanceFor(counts, 4) };
}
