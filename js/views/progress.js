// Progress dashboard: stats with the five dashboard display prefs, consistency,
// sessions, monthly attempts, forecast and vocabulary growth.

import {
  esc, fmtInt, fmtFloat, fmtRatio, fmtDurationWords, isoDate,
} from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { showError, loadingHtml, toast, errorBannerHtml } from '../ui.js';
import { computeStreak, calendarWeeks, heatLevel, lastNDays, sumSeconds } from '../stats.js';
import { friendlyErrorMessage } from '../errors.js';

const WINDOW_OPTIONS = [
  ['lifetime', 'Life'],
  ['days_365', '1y'],
  ['days_180', '180d'],
  ['days_90', '90d'],
  ['days_30', '30d'],
  ['days_7', '7d'],
];

const STAT_DEFS = [
  {
    key: 'dashboardVocabSizeStat',
    label: 'Vocabulary size',
    icon: 'book',
    options: [['studied', 'Studied'], ['recallable', 'Recallable']],
    compute: (p, choice) => {
      const c = p.counts || {};
      if (choice === 'studied') return { value: fmtInt(c.studied ?? 0), sub: `${fmtInt(c.weak ?? 0)} due · ${fmtInt(c.strong ?? 0)} scheduled` };
      return { value: fmtInt(c.recallable ?? c.strong ?? 0), sub: `${fmtInt(c.strong_all_types ?? c.strong ?? 0)} strong` };
    },
  },
  {
    key: 'dashboardCharsStat',
    label: 'Characters',
    icon: 'capacity',
    options: [['studied', 'Studied'], ['seen', 'Seen'], ['coverage', 'Coverage']],
    compute: (p, choice) => {
      const c = p.counts || {};
      const studied = Number(c.chars_studied) || 0;
      const seen = Number(c.chars_seen) || 0;
      if (choice === 'seen') return { value: fmtInt(seen), sub: 'characters seen' };
      if (choice === 'coverage') return { value: `${seen ? Math.round((studied / seen) * 100) : 0}%`, sub: `${fmtInt(studied)} of ${fmtInt(seen)}` };
      return { value: fmtInt(studied), sub: 'characters studied' };
    },
  },
  {
    key: 'dashboardReviewsStat',
    label: 'Reviews',
    icon: 'refresh',
    options: [['lifetime', 'Lifetime'], ['current_month', 'This month']],
    compute: (p, choice) => {
      const a = p.attempts || {};
      const months = Array.isArray(a.attempts) ? a.attempts : [];
      const monthRow = months[new Date().getMonth()];
      if (choice === 'current_month') {
        return { value: fmtInt(monthRow?.count ?? 0), sub: `${monthRow?.month_abbr || 'this month'} · peak ${fmtInt(a.one_year_max ?? 0)}` };
      }
      return { value: fmtInt(a.lifetime ?? 0), sub: `peak month ${fmtInt(a.one_year_max ?? 0)}` };
    },
  },
  {
    key: 'dashboardVelocityStat',
    label: 'Vocabulary velocity',
    icon: 'lightning',
    options: WINDOW_OPTIONS,
    compute: (p, choice) => {
      const val = (p.velocity || {})[choice];
      return { value: val == null ? '—' : fmtFloat(val, 2), sub: 'words per day' };
    },
  },
  {
    key: 'dashboardRetentionStat',
    label: 'Retention',
    icon: 'shield',
    options: WINDOW_OPTIONS,
    compute: (p, choice) => {
      const val = (p.retention || {})[choice];
      return { value: val == null ? '—' : fmtRatio(val), sub: 'recall rate' };
    },
  },
];

function growthChart(history) {
  const pts = [...history].reverse();
  if (pts.length < 2) return '';
  const W = 640;
  const H = 190;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const max = Math.max(10, ...pts.map((p) => Math.max(p.strongAllTypes ?? p.strong, p.strong, p.weak, p.wordsKnown)));
  const stepX = plotW / (pts.length - 1);
  const xOf = (i) => padL + i * stepX;
  const yOf = (v) => padT + plotH - (Math.max(0, v) / max) * plotH;
  const pathOf = (key) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p[key] ?? 0).toFixed(1)}`).join(' ');
  const strongKey = pts.some((p) => p.strongAllTypes > 0) ? 'strongAllTypes' : 'strong';
  const strongPath = pathOf(strongKey);
  const weakPath = pathOf('weak');
  const areaPath = `${strongPath} L${xOf(pts.length - 1).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)} Z`;
  const gridVals = [0, Math.round(max / 2), max];
  const labels = [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  return `<svg class="growth-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Vocabulary growth over ${pts.length} days: weak vs strong words">
    <defs>
      <linearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--accent)" stop-opacity=".32"/>
        <stop offset="1" stop-color="var(--accent)" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${gridVals.map((v) => `<line x1="${padL}" x2="${W - padR}" y1="${yOf(v).toFixed(1)}" y2="${yOf(v).toFixed(1)}" class="growth-chart__grid"/><text x="${padL - 8}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" class="growth-chart__axis">${fmtInt(v)}</text>`).join('')}
    <path d="${areaPath}" fill="url(#growthFill)"/>
    <path d="${strongPath}" class="growth-chart__line growth-chart__line--strong"/>
    <path d="${weakPath}" class="growth-chart__line growth-chart__line--weak"/>
    ${labels.map((i) => `<text x="${xOf(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'}" class="growth-chart__axis">${esc(pts[i].date)}</text>`).join('')}
  </svg>`;
}

function statCardHtml(def, progress, prefs) {
  const choice = prefs[def.key];
  const active = def.options.some(([v]) => v === choice) ? choice : def.options[0][0];
  const computed = def.compute(progress, active);
  const multi = def.options.length > 2;
  return `
    <article class="pstat" data-stat-card="${esc(def.key)}">
      <div class="pstat__head">
        <span class="pstat__icon">${icon(def.icon, 18)}</span>
        <span class="pstat__label">${esc(def.label)}</span>
      </div>
      <div class="pstat__value">${esc(computed.value)}</div>
      <div class="pstat__sub">${esc(computed.sub)}</div>
      <div class="segmented segmented--sm ${multi ? 'segmented--wrap' : ''}" role="group" aria-label="${esc(def.label)} display">
        ${def.options.map(([value, label]) => `<button type="button" class="segmented__btn ${value === active ? 'is-active' : ''}" data-pref-key="${esc(def.key)}" data-pref-value="${esc(value)}" aria-pressed="${value === active}">${esc(label)}</button>`).join('')}
      </div>
    </article>`;
}

export async function render(container, ctx) {
  container.innerHTML = `<div class="page">
    <div class="page-head"><div><p class="eyebrow">Progress</p><h1 class="page-title">Progress</h1></div></div>
    ${loadingHtml('Loading progress…')}
  </div>`;

  const api = createClient();
  let progress;
  try {
    progress = await api.getProgress();
  } catch (err) {
    if (!ctx.alive()) return;
    const page = container.querySelector('.page');
    const box = document.createElement('div');
    page.querySelector('.loading-block')?.replaceWith(box);
    showError(box, err, () => ctx.rebuild());
    return;
  }
  if (!ctx.alive()) return;

  const prefs = { ...(progress.preferences || {}) };
  const now = new Date();
  const year = now.getFullYear();
  const counts = progress.counts || {};
  if (counts.due_now != null) ctx.setDue?.(Number(counts.due_now));
  const streak = computeStreak(progress.consistency, now);
  const week = lastNDays(progress.consistency, 7, now);
  const weekTotal = sumSeconds(week);
  const weeks = calendarWeeks(progress.consistency, year);
  const todayKey = isoDate(now);

  const heatHtml = weeks.map((weekDays) => `<div class="heatmap__week">${weekDays.map((d) => {
    if (!d) return '<span class="heatmap__cell heatmap__cell--empty"></span>';
    const level = heatLevel(d.seconds);
    const future = d.key > todayKey;
    return `<span class="heatmap__cell heat-${level} ${future ? 'is-future' : ''} ${d.key === todayKey ? 'is-today' : ''}" title="${esc(d.key)} · ${esc(fmtDurationWords(d.seconds))}"></span>`;
  }).join('')}</div>`).join('');

  const sessions = progress.sessions || {};
  const sessionItems = [
    ['Total', sessions.total],
    ['Everyday', sessions.everyday],
    ['Weak', sessions.weak],
    ['Assumed', sessions.assumed],
    ['Unstudied', sessions.unstudied],
    ['Strong', sessions.strong],
    ['Hard', sessions.hard],
    ['Cram', sessions.cram],
  ].filter(([, v]) => v != null);

  const months = Array.isArray(progress.attempts?.attempts) ? progress.attempts.attempts : [];
  const monthMax = Math.max(1, ...months.map((m) => m.count || 0));
  const monthsHtml = months.map((m, i) => {
    const h = Math.round(((m.count || 0) / monthMax) * 100);
    const isCurrent = i === now.getMonth();
    return `<div class="mbar ${isCurrent ? 'is-current' : ''}" title="${esc(m.month_abbr)} · ${fmtInt(m.count)} attempts">
      <span class="mbar__value">${m.count ? fmtInt(m.count) : ''}</span>
      <div class="mbar__track"><div class="mbar__fill" style="height:${Math.max(2, h)}%"></div></div>
      <span class="mbar__label">${esc(m.month_abbr)}</span>
    </div>`;
  }).join('');

  const forecast = progress.forecast || { days: [], buckets: {} };
  const fDays = (forecast.days || []).slice(0, 30);
  const fMax = Math.max(1, ...fDays.map((d) => d.reviews || 0));
  const forecastHtml = fDays.length
    ? `<div class="fchart" role="img" aria-label="Review forecast for the next 30 days">
        ${fDays.map((d, i) => `<div class="fbar ${i === 0 ? 'is-today' : ''} ${d.reviews ? 'has-load' : ''}" title="${esc(d.label)} · ${fmtInt(d.reviews)} review${d.reviews === 1 ? '' : 's'}">
          <div class="fbar__fill" style="height:${Math.max(3, Math.round((d.reviews / fMax) * 100))}%"></div>
        </div>`).join('')}
      </div>
      <div class="fchart__axis"><span>${esc(fDays[0]?.label ?? 'Today')}</span><span>${esc(fDays[Math.floor(fDays.length / 2)]?.label ?? '')}</span><span>${esc(fDays[fDays.length - 1]?.label ?? '')}</span></div>`
    : '<div class="empty-state empty-state--sm"><p>No forecast available.</p></div>';

  const bucketItems = [['30', '30 days'], ['60', '60 days'], ['90', '90 days'], ['180', '180 days'], ['365', '365 days']]
    .filter(([k]) => forecast.buckets?.[k] != null);

  const history = progress.history || [];
  const historyHtml = growthChart(history);

  container.innerHTML = `
    <div class="page progress-page">
      <div class="page-head">
        <div>
          <p class="eyebrow">Progress</p>
          <h1 class="page-title">Progress</h1>
        </div>
      </div>
      <div id="prefs-banner"></div>

      <section class="pstat-grid" id="pstat-grid" aria-label="Dashboard statistics">
        ${STAT_DEFS.map((def) => statCardHtml(def, progress, prefs)).join('')}
      </section>

      <section class="card card--pad streak-card streak-card--lg" aria-labelledby="consistency-title">
        <div class="section-head">
          <h2 class="section-title" id="consistency-title">Consistency</h2>
          <span class="section-meta">${fmtInt(year)}</span>
        </div>
        <div class="streak-grid">
          <div class="streak-grid__item">
            <div class="streak-card__flame ${streak.current > 0 ? 'is-lit' : ''}">${icon('flame', 22)}</div>
            <div><div class="streak-card__value">${fmtInt(streak.current)} <span>day${streak.current === 1 ? '' : 's'}</span></div><div class="streak-card__label">Current streak</div></div>
          </div>
          <div class="streak-grid__item">
            <div class="streak-grid__num">${fmtInt(streak.longest)}</div>
            <div class="streak-card__label">Longest streak</div>
          </div>
          <div class="streak-grid__item">
            <div class="streak-grid__num">${esc(fmtDurationWords(streak.todaySeconds))}</div>
            <div class="streak-card__label">Studied today</div>
          </div>
          <div class="streak-grid__item">
            <div class="streak-grid__num">${esc(fmtDurationWords(weekTotal))}</div>
            <div class="streak-card__label">Last 7 days</div>
          </div>
        </div>
        <div class="heatmap-wrap">
          <div class="heatmap" aria-label="Daily study time calendar for ${fmtInt(year)}">${heatHtml}</div>
        </div>
        <div class="heatmap-legend" aria-hidden="true">
          <span>Less</span><span class="heatmap__cell heat-0"></span><span class="heatmap__cell heat-1"></span><span class="heatmap__cell heat-2"></span><span class="heatmap__cell heat-3"></span><span class="heatmap__cell heat-4"></span><span>More</span>
        </div>
      </section>

      ${sessionItems.length ? `
      <section class="section" aria-labelledby="sessions-title">
        <h2 class="section-title" id="sessions-title">Study sessions</h2>
        <div class="pill-stats">
          ${sessionItems.map(([label, value]) => `<div class="pill-stat ${label === 'Total' ? 'pill-stat--accent' : ''}"><span class="pill-stat__value">${fmtInt(value)}</span><span class="pill-stat__label">${esc(label)}</span></div>`).join('')}
        </div>
      </section>` : ''}

      <section class="card card--pad" aria-labelledby="attempts-title">
        <div class="section-head">
          <h2 class="section-title" id="attempts-title">Reviews by month</h2>
          <span class="section-meta">${fmtInt(progress.attempts?.lifetime ?? 0)} lifetime · peak ${fmtInt(progress.attempts?.one_year_max ?? 0)}</span>
        </div>
        ${months.length ? `<div class="mchart" role="img" aria-label="Attempts per month for the last 12 months">${monthsHtml}</div>` : '<div class="empty-state empty-state--sm"><p>No monthly data.</p></div>'}
      </section>

      <section class="card card--pad" aria-labelledby="forecast-title">
        <div class="section-head">
          <h2 class="section-title" id="forecast-title">Review forecast</h2>
          <span class="section-meta">next 30 days</span>
        </div>
        ${forecastHtml}
        ${bucketItems.length ? `<div class="bucket-row">${bucketItems.map(([k, label]) => `<div class="bucket"><span class="bucket__value">${fmtInt(forecast.buckets[k])}</span><span class="bucket__label">${esc(label)}</span></div>`).join('')}</div>` : ''}
      </section>

      <section class="card card--pad" aria-labelledby="growth-title">
        <div class="section-head">
          <h2 class="section-title" id="growth-title">Vocabulary growth</h2>
          <span class="section-meta">${fmtInt(history.length)} days</span>
        </div>
        ${historyHtml
          ? `<div class="growth-wrap">${historyHtml}</div>
             <div class="legend"><span class="legend__item"><i class="legend__swatch legend__swatch--strong"></i> Strong</span><span class="legend__item"><i class="legend__swatch legend__swatch--weak"></i> Due / weak</span></div>`
          : '<div class="empty-state empty-state--sm"><p>No history yet.</p></div>'}
      </section>
    </div>`;

  const heatWrap = container.querySelector('.heatmap-wrap');
  if (heatWrap) heatWrap.scrollLeft = heatWrap.scrollWidth;

  const pageEl = container.querySelector('.progress-page');
  pageEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pref-key]');
    if (!btn || btn.disabled) return;
    const key = btn.dataset.prefKey;
    const value = btn.dataset.prefValue;
    if (prefs[key] === value) return;
    const previous = prefs[key];
    const card = btn.closest('[data-stat-card]');
    card?.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const res = await api.setDashboardStat(key, value);
      if (!ctx.alive()) return;
      if (res && res.persisted === false) throw new Error('The adapter did not confirm the change.');
      prefs[key] = value;
      const def = STAT_DEFS.find((d) => d.key === key);
      if (card && def) card.outerHTML = statCardHtml(def, progress, prefs);
    } catch (err) {
      if (!ctx.alive()) return;
      prefs[key] = previous;
      card?.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      const banner = container.querySelector('#prefs-banner');
      if (banner) banner.innerHTML = errorBannerHtml(new Error(`Could not save: ${friendlyErrorMessage(err)}`));
      toast(friendlyErrorMessage(err), { type: 'error' });
    }
  });
}
