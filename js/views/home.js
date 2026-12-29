// Home: due summary, streak, user lists.

import { esc, fmtInt, fmtDurationWords, clamp } from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { getSettings } from '../store.js';
import { showError, loadingHtml } from '../ui.js';
import { computeStreak, lastNDays, sumSeconds } from '../stats.js';

let rememberedWords = null;

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function todayLabel(now = new Date()) {
  try {
    return now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  } catch {
    return '';
  }
}

function listHref(list) {
  if (!list?.ref) return '#/lists';
  const out = [`#/lists/${encodeURIComponent(list.ref)}`];
  const q = new URLSearchParams();
  if (list.userFocusId != null) q.set('focus', String(list.userFocusId));
  const qs = q.toString();
  return qs ? `${out[0]}?${qs}` : out[0];
}

export async function render(container, ctx) {
  container.innerHTML = `<div class="page">
    <div class="page-head"><div><p class="eyebrow">${esc(todayLabel())}</p><h1 class="page-title">${esc(greeting())}</h1></div></div>
    ${loadingHtml('Loading review summary…')}
  </div>`;

  const api = createClient();
  const settings = getSettings();
  const [dueRes, launcherRes, progressRes] = await Promise.allSettled([
    api.getDueSummary(),
    api.getLauncher(),
    api.getProgress(),
  ]);
  if (!ctx.alive()) return;
  if (dueRes.status === 'rejected') {
    const box = container.querySelector('.loading-block');
    const wrap = document.createElement('div');
    box?.replaceWith(wrap);
    showError(wrap, dueRes.reason, () => ctx.rebuild());
    return;
  }
  const due = dueRes.value;
  const launcher = launcherRes.status === 'fulfilled' ? launcherRes.value : null;
  const progress = progressRes.status === 'fulfilled' ? progressRes.value : null;
  ctx.setDue(due.dueNow);

  const isDemo = settings.mode !== 'live';
  const counts = due.counts || {};
  const studied = Number(counts.studied ?? (Number(counts.weak || 0) + Number(counts.strong || 0)));
  const dueNow = Number(due.dueNow || 0);
  const strong = Number(counts.strong ?? 0);
  const hard = Number(counts.hard ?? 0);
  const pct = studied > 0 ? clamp(dueNow / studied, 0, 1) : 0;

  const defaultWords = clamp(Number(due.defaults?.words ?? launcher?.preferredStudyWords ?? 10) || 10, 1, 50);
  const options = Array.from(new Set([5, 10, 15, 20, defaultWords])).filter((n) => n >= 1 && n <= 50).sort((a, b) => a - b);
  if (isDemo) {
    if (!options.includes(rememberedWords)) rememberedWords = defaultWords || 10;
  } else {
    rememberedWords = defaultWords;
  }
  const chosenWords = isDemo ? rememberedWords : defaultWords;
  const minutes = Number(due.defaults?.minutes ?? launcher?.desiredStudyDuration ?? 10) || 10;

  let streakHtml = '';
  if (progress) {
    const now = new Date();
    const streak = computeStreak(progress.consistency, now);
    const week = lastNDays(progress.consistency, 7, now);
    const weekTotal = sumSeconds(week);
    const maxSeg = Math.max(300, ...week.map((d) => d.seconds));
    const bars = week.map((d) => {
      const h = Math.max(4, Math.round((d.seconds / maxSeg) * 44));
      const day = d.date.toLocaleDateString('en-US', { weekday: 'narrow' });
      return `<div class="week-bar ${d.active ? 'is-active' : ''}" title="${esc(d.key)} · ${esc(fmtDurationWords(d.seconds))}">
        <div class="week-bar__track"><div class="week-bar__fill" style="height:${h}px"></div></div>
        <span class="week-bar__label">${esc(day)}</span>
      </div>`;
    }).join('');
    streakHtml = `
      <section class="card card--pad streak-card" aria-label="Study streak">
        <div class="streak-card__main">
          <div class="streak-card__flame ${streak.current > 0 ? 'is-lit' : ''}">${icon('flame', 24)}</div>
          <div>
            <div class="streak-card__value">${fmtInt(streak.current)} <span>day${streak.current === 1 ? '' : 's'}</span></div>
            <div class="streak-card__label">Current streak</div>
          </div>
          <div class="streak-card__week">
            <div class="streak-card__week-value">${esc(fmtDurationWords(weekTotal))}</div>
            <div class="streak-card__label">last 7 days</div>
          </div>
        </div>
        <div class="week-bars" aria-hidden="true">${bars}</div>
      </section>`;
  }

  const lists = Array.isArray(due.lists) ? due.lists : [];
  const listsHtml = lists.length
    ? `<section class="section" aria-labelledby="home-lists-title">
        <div class="section-head">
          <h2 class="section-title" id="home-lists-title">Your lists</h2>
          <a class="link" href="#/lists">All lists ${icon('chevronRight', 16)}</a>
        </div>
        <div class="list-card-stack">
          ${lists.map((l) => `
            <a class="list-row-card" href="${esc(listHref(l))}">
              <div class="list-row-card__icon">${icon(l.name?.includes('HSK') ? 'layers' : 'book', 20)}</div>
              <div class="list-row-card__body">
                <div class="list-row-card__name">${esc(l.name)}</div>
                <div class="list-row-card__meta">
                  <span class="badge badge--weak">${fmtInt(l.numWeak)} due</span>
                  <span class="badge badge--unstudied">${fmtInt(l.numUnstudied)} unstudied</span>
                </div>
              </div>
              <span class="list-row-card__chev">${icon('chevronRight', 18)}</span>
            </a>`).join('')}
        </div>
      </section>`
    : '';

  container.innerHTML = `
    <div class="page home">
      <div class="page-head">
        <div>
          <p class="eyebrow">${esc(todayLabel())}</p>
          <h1 class="page-title">${esc(greeting())}</h1>
        </div>
      </div>
      ${isDemo ? `<div class="demo-ribbon">${icon('info', 16)} <span>Demo data · stored on this device</span></div>` : ''}

      <section class="hero-card" aria-labelledby="due-title">
        <div class="hero-card__top">
          <div>
            <p class="hero-card__label" id="due-title">Due now</p>
            <div class="hero-card__number">${fmtInt(dueNow)}<span>${dueNow === 1 ? 'word' : 'words'}</span></div>
            <p class="hero-card__sub">${dueNow > 0
              ? `${fmtInt(strong)} scheduled ahead${hard > 0 ? ` · ${fmtInt(hard)} hard` : ''}`
              : studied > 0 ? `All caught up · ${fmtInt(studied)} words studied` : 'No studied words yet'}</p>
          </div>
          <div class="due-ring" style="--due-pct:${(pct * 100).toFixed(1)}" role="img" aria-label="${dueNow} of ${studied} studied words are due">
            <div class="due-ring__inner">
              <span class="due-ring__num">${Math.round(pct * 100)}%</span>
              <span class="due-ring__unit">of vocab</span>
            </div>
          </div>
        </div>
        <div class="hero-card__actions">
          ${dueNow > 0
            ? `<a class="btn btn--primary btn--lg hero-card__cta" href="#/study?words=${chosenWords}&minutes=${minutes}&limit=words">${icon('play', 20)} Start review · ${fmtInt(Math.min(chosenWords, dueNow))} words</a>`
            : `<button type="button" class="btn btn--primary btn--lg hero-card__cta" disabled>${icon('check', 20)} Nothing due right now</button>`}
          ${isDemo
            ? `<div class="stepper" role="group" aria-label="Words in this session">
                <button type="button" class="stepper__btn" data-action="dec" aria-label="Fewer words" ${chosenWords <= Math.min(...options) ? 'disabled' : ''}>${icon('minus', 18)}</button>
                <span class="stepper__value" aria-live="polite">${chosenWords} words</span>
                <button type="button" class="stepper__btn" data-action="inc" aria-label="More words" ${chosenWords >= Math.max(...options) ? 'disabled' : ''}>${icon('plus', 18)}</button>
              </div>`
            : `<div class="launcher-defaults">${icon('clock', 16)} ${esc(defaultWords)} words · ${esc(minutes)} min</div>`}
        </div>
      </section>

      ${streakHtml}
      ${listsHtml}
    </div>`;

  const updateStart = () => {
    if (!isDemo) return;
    const cta = container.querySelector('.hero-card__cta');
    if (cta && cta.tagName === 'A') {
      cta.setAttribute('href', `#/study?words=${rememberedWords}&minutes=${minutes}&limit=words`);
      cta.innerHTML = `${icon('play', 20)} Start review · ${fmtInt(Math.min(rememberedWords, dueNow))} words`;
    }
    const val = container.querySelector('.stepper__value');
    if (val) val.textContent = `${rememberedWords} words`;
    container.querySelector('[data-action="dec"]')?.toggleAttribute('disabled', rememberedWords <= Math.min(...options));
    container.querySelector('[data-action="inc"]')?.toggleAttribute('disabled', rememberedWords >= Math.max(...options));
  };
  container.querySelector('[data-action="dec"]')?.addEventListener('click', () => {
    if (!isDemo) return;
    rememberedWords = Math.max(Math.min(...options), rememberedWords - 5);
    updateStart();
  });
  container.querySelector('[data-action="inc"]')?.addEventListener('click', () => {
    if (!isDemo) return;
    rememberedWords = Math.min(Math.max(...options), rememberedWords + 5);
    updateStart();
  });
}
