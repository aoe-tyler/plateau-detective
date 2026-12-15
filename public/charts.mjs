export function charts({ lifts, analysis, volume, balance }) {
  const $ = (id) => document.getElementById(id);
  const kg = (v) => v.toFixed(1);
  const tag = (week) => 'W' + String(week).padStart(2, '0');
  const x = (i) => 3 + (94 * i) / 11;
  const sum = (list) => list.reduce((total, v) => total + v, 0);
  const byId = new Map(lifts.map((l) => [l.id, l]));
  // Account-supplied names are always inserted as text.
  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }
  function table(caption, headers, rows) {
    const t = node('table');
    t.createCaption().textContent = caption;
    const head = t.createTHead().insertRow(),
      body = t.createTBody();
    function header(row, text, scope) {
      const cell = node('th', '', text);
      cell.scope = scope;
      row.append(cell);
    }
    headers.forEach((h) => header(head, h, 'col'));
    for (const [name, ...cells] of rows) {
      const row = body.insertRow();
      header(row, name, 'row');
      for (const text of cells) row.insertCell().textContent = text;
    }
    return t;
  }

  let active, pinned, inspected;
  const buttons = new Map();
  function selectLift(id, focus = false) {
    active = id;
    pinned = null;
    for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === id));
    renderTrend(analysis[id], byId.get(id));
    if (focus) {
      $('trends').scrollIntoView({ block: 'start' });
      buttons.get(id).focus({ preventScroll: true });
      const control = $('lift-controls');
      control.scrollTop = buttons.get(id).offsetTop - control.offsetTop;
    }
  }

  function inspectPoint(index, show) {
    const p = analysis[active].points[index];
    if (!p) return;
    inspected = index;
    $('point-week').textContent = `Week ${String(p.week).padStart(2, '0')}`;
    $('point-value').textContent = `${kg(p.e1rm)} kg e1RM from ${p.kg} kg × ${p.reps} reps`;
    for (const mark of $('marks').children) {
      const i = Number(mark.dataset.point);
      mark.tabIndex = i === index ? 0 : -1;
      mark.classList.toggle('is-inspected', show && i === index);
      mark.setAttribute('aria-pressed', String(i === pinned));
    }
    const tip = $('inspect');
    $('crosshair').style.left = x(index) + '%';
    $('crosshair').hidden = tip.hidden = !show;
    if (show) {
      tip.textContent = `${tag(p.week)} · ${kg(p.e1rm)} kg`;
      const width = $('plot').clientWidth,
        tipWidth = tip.offsetWidth;
      tip.style.left =
        Math.max(0, Math.min(width - tipWidth, (width * x(index)) / 100 - tipWidth / 2)) + 'px';
    }
  }
  function restorePoint() {
    const focused = $('marks').contains(document.activeElement)
      ? Number(document.activeElement.dataset.point)
      : null;
    inspectPoint(
      pinned ?? focused ?? analysis[active].points.findLastIndex(Boolean),
      pinned !== null || focused !== null
    );
  }

  function renderTrend(info, lift) {
    const { points, stalled, baseline, peak, gain } = info;
    const latest = points.findLast(Boolean);
    $('stat-lift').textContent = lift.name;
    $('stat-value').textContent = latest ? kg(latest.e1rm) : '—';
    $('stat-week').textContent = latest ? `kg e1RM · Week ${latest.week}` : 'No eligible sets';
    $('stat-status').textContent =
      stalled === null ? 'More data needed' : stalled ? '! Plateau · 4 weeks' : '↗ Improving';
    $('stat-status').className = 'badge ' + (stalled ? 'flagged' : stalled === null ? '' : 'ontrack');
    $('review-tag').textContent = stalled ? '◆ Plateau' : '4-week review';
    $('trend-note').textContent =
      stalled === null
        ? 'A comparison needs a weighted set of 1–10 reps in each of weeks 8 through 12. Missing weeks stay blank.'
        : `W08 ${kg(baseline.e1rm)} kg → W09–12 best ${kg(peak)} kg. ` +
          (stalled
            ? 'Red diamonds mark four weeks without a new high.'
            : `Up ${gain < 0.05 ? '<0.1' : kg(gain)} kg in the review window.`);
    $('trend-table').replaceChildren(
      table(
        `${lift.name} · 12 weeks`,
        ['Week', 'Best set', 'e1RM (kg)'],
        points.map((p, i) => [tag(i + 1), p ? `${p.kg} kg × ${p.reps}` : '—', p ? kg(p.e1rm) : '—'])
      )
    );
    $('trend-readout').hidden = document.querySelector('.chart').hidden = !latest;
    const marks = $('marks');
    marks.replaceChildren();
    $('trace').replaceChildren();
    if (!latest) return;
    const values = points.filter(Boolean).map((p) => p.e1rm);
    const min = Math.min(...values),
      max = Math.max(...values);
    const step = Math.max(2.5, Math.ceil((max - min + 2) / 10) * 2.5);
    const floor = Math.floor((min - 1) / step) * step;
    const ceiling = floor + Math.ceil((max + 1 - floor) / step) * step;
    const y = (v) => 91 - ((v - floor) / (ceiling - floor)) * 79;
    const ticks = Array.from(
      { length: Math.round((ceiling - floor) / step) + 1 },
      (_, i) => floor + i * step
    );
    const zoneX = (x(7) + x(8)) / 2;
    // SVG markup contains only local constants and computed numbers. Gaps start a new path.
    const path = (start, end) =>
      points
        .map((p, i) =>
          p && i >= start && i <= end
            ? `${i === start || !points[i - 1] ? 'M' : 'L'}${x(i)},${y(p.e1rm)}`
            : ''
        )
        .join(' ');
    $('trace').innerHTML =
      `<rect x="${zoneX}" width="${100 - zoneX}" height="100" fill="var(--zone)"/>` +
      ticks.map((t) => `<line class="gridline" x1="0" x2="100" y1="${y(t)}" y2="${y(t)}"/>`).join('') +
      `<path class="trace" d="${path(0, stalled ? 7 : 11)}"/>` +
      (stalled ? `<path class="trace-flagged" d="${path(7, 11)}"/>` : '');
    $('y-labels').innerHTML = ticks
      .map((t) => `<span class="axis-label" style="top:${y(t)}%">${t}</span>`)
      .join('');
    $('x-labels').innerHTML = [0, 2, 4, 7, 9, 11]
      .map((i) => `<span class="axis-label" style="left:${x(i)}%">${tag(i + 1)}</span>`)
      .join('');
    points.forEach((p, i) => {
      if (!p) return;
      const flag = stalled && i >= 8;
      const mark = node(
        'button',
        'mark' + (p === latest ? ' is-current' : '') + (flag ? ' is-flagged' : '')
      );
      mark.dataset.point = i;
      mark.style.left = x(i) + '%';
      mark.style.setProperty('--y', y(p.e1rm) + '%');
      mark.setAttribute(
        'aria-label',
        `Week ${p.week}, ${kg(p.e1rm)} kg estimated max from ${p.kg} kg × ${p.reps} reps. ${flag ? 'Plateau. ' : ''}Pin value.`
      );
      mark.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'touch') inspectPoint(i, true);
      });
      mark.addEventListener('focus', () => inspectPoint(i, true));
      mark.addEventListener('click', () => {
        pinned = pinned === i ? null : i;
        inspectPoint(i, pinned !== null || document.activeElement === mark);
      });
      mark.addEventListener('keydown', (e) => {
        const next = {
          ArrowLeft: mark.previousElementSibling,
          ArrowRight: mark.nextElementSibling,
          Home: marks.firstElementChild,
          End: marks.lastElementChild,
        };
        if (Object.hasOwn(next, e.key)) {
          e.preventDefault();
          next[e.key]?.focus();
        }
        if (e.key === 'Escape') {
          pinned = null;
          inspectPoint(i, false);
        }
      });
      marks.append(mark);
    });
    inspectPoint(latest.week - 1, false);
  }

  function renderVolume() {
    const weeks = [9, 10, 11, 12];
    const level = (n) => (n === 0 ? 0 : n <= 3 ? 1 : n <= 5 ? 2 : n <= 7 ? 3 : 4);
    const readout = (label, value) => {
      $('volume-key').textContent = label;
      $('volume-value').textContent = value;
    };
    function interactive(button, label, key, value) {
      button.setAttribute('aria-label', label);
      for (const event of ['pointerenter', 'focus', 'click'])
        button.addEventListener(event, () => readout(key, value));
      return button;
    }
    $('heat-legend').innerHTML =
      'Sets: ' +
      ['0', '1–3', '4–5', '6–7', '8+']
        .map((n, i) => `<span class="swatch" data-level="${i}" aria-hidden="true"></span><span>${n}</span>`)
        .join('');
    const grid = $('heat-grid');
    grid.replaceChildren(
      node('span'),
      ...[...weeks.map(tag), 'Total'].map((v) => node('span', 'heat-week', v))
    );
    for (const { muscle, values } of volume) {
      grid.append(node('span', 'muscle', muscle));
      values.forEach((n, i) => {
        const cell = node('button', 'cell', n);
        Object.assign(cell.dataset, { muscle, week: weeks[i], sets: n, level: level(n) });
        grid.append(
          interactive(
            cell,
            `${muscle}, week ${weeks[i]}, ${n} working sets`,
            tag(weeks[i]),
            `${muscle}: ${n} working sets`
          )
        );
      });
      grid.append(node('span', 'row-total', sum(values)));
    }
    const { push, pull, total, pushPct } = balance;
    const rows = ['Push', 'Pull'].map((name, i) => {
      const count = i ? pull : push,
        share = total ? (i ? 100 - pushPct : pushPct) + '%' : '—';
      $('balance-labels').append(node('span', '', `${name} ${share} · ${count} sets`));
      if (count) {
        const part = node('button', 'balance-part ' + name.toLowerCase());
        part.dataset.balance = i;
        part.style.setProperty('--share', count);
        const detail = `${count} of ${total} upper-body sets (${share}).`;
        $('balance-bar').append(interactive(part, name + ': ' + detail, name, detail));
      }
      return [name, count, share];
    });
    $('balance-bar').hidden = !total;
    readout(
      'W09–W12',
      total
        ? `${push} push / ${pull} pull sets` + (pull ? ` · ${(push / pull).toFixed(2)} : 1` : '')
        : 'No classified upper-body sets.'
    );
    $('volume-table').replaceChildren(
      table(
        'Primary muscle work sets',
        ['Muscle', ...weeks.map(tag), 'Total'],
        volume.map(({ muscle, values }) => [muscle, ...values, sum(values)])
      ),
      table('Upper-body sets', ['Pattern', 'Sets', 'Share'], rows)
    );
  }

  const ordered = lifts
    .slice()
    .sort(
      (a, b) => Number(!analysis[a.id].points.some(Boolean)) - Number(!analysis[b.id].points.some(Boolean))
    );
  for (const lift of ordered) {
    const button = node('button', 'chip', lift.short);
    button.dataset.lift = lift.id;
    if (analysis[lift.id].stalled) {
      button.setAttribute('aria-label', lift.short + ', plateau flagged');
      button.append(node('span', 'flag-icon', '!'));
    }
    button.addEventListener('click', () => selectLift(lift.id));
    $('lift-controls').append(button);
    buttons.set(lift.id, button);
  }
  $('plot').addEventListener('pointerleave', restorePoint);
  $('marks').addEventListener('focusout', (e) => {
    if (!$('marks').contains(e.relatedTarget))
      inspectPoint(pinned ?? analysis[active].points.findLastIndex(Boolean), pinned !== null);
  });
  window.addEventListener('resize', () => {
    if (!$('inspect').hidden) inspectPoint(inspected, true);
  });
  $('texture').addEventListener('click', (e) =>
    e.currentTarget.setAttribute('aria-pressed', String($('volume').classList.toggle('texture')))
  );
  selectLift(ordered.find((l) => analysis[l.id].stalled)?.id ?? ordered[0].id);
  renderVolume();
  return selectLift;
}
