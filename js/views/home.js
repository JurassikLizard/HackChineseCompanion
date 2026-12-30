// Home: sky hero with a frosted review launcher, then streak, stats and lists.

import { esc, fmtInt, fmtDurationWords, clamp } from '../util.js';
import { icon, brandMark } from '../icons.js';
import { createClient } from '../api.js';
import { getSettings } from '../store.js';
import { showError, loadingHtml } from '../ui.js';
import { computeStreak, lastNDays, sumSeconds } from '../stats.js';

let rememberedWords = null;
let rememberedMinutes = null;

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
  container.innerHTML = `<div class="page home">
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
    wrap.className = 'page home';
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
  const defaultMinutes = clamp(Number(due.defaults?.minutes ?? launcher?.desiredStudyDuration ?? 10) || 10, 1, 120);
  const wordOptions = Array.from(new Set([5, 10, 15, 20, 30, 45, 50, defaultWords]))
    .filter((n) => n >= 1 && n <= 50).sort((a, b) => a - b);
  const minuteOptions = Array.from(new Set([5, 10, 15, 20, 30, 45, 60, defaultMinutes]))
    .filter((n) => n >= 1 && n <= 120).sort((a, b) => a - b);
  if (!wordOptions.includes(rememberedWords)) rememberedWords = defaultWords;
  if (!minuteOptions.includes(rememberedMinutes)) rememberedMinutes = defaultMinutes;
  const chosenWords = rememberedWords;
  const chosenMinutes = rememberedMinutes;
  const minutes = chosenMinutes;

  const statusLine = dueNow > 0
    ? `${fmtInt(strong)} scheduled${hard > 0 ? ` · ${fmtInt(hard)} hard` : ''}`
    : studied > 0 ? `All caught up · ${fmtInt(studied)} studied` : 'No studied words yet';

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
          <div class="streak-card__flame ${streak.current > 0 ? 'is-lit' : ''}">${icon('flame', 22)}</div>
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
          <a class="btn btn--ghost btn--sm" href="#/lists">View all ${icon('arrowRight', 15)}</a>
        </div>
        <div class="list-card-stack">
          ${lists.map((l) => `
            <a class="list-row-card" href="${esc(listHref(l))}">
              <div class="list-row-card__icon">${icon(l.name?.includes('HSK') ? 'layers' : 'book', 18)}</div>
              <div class="list-row-card__body">
                <div class="list-row-card__name">${esc(l.name)}</div>
                <div class="list-row-card__meta">
                  <span class="list-row-card__meta-item list-row-card__meta-item--due">${fmtInt(l.numWeak)} due</span>
                  <span class="list-row-card__meta-item">${fmtInt(l.numUnstudied)} unstudied</span>
                </div>
              </div>
              <span class="list-row-card__chev">${icon('chevronRight', 18)}</span>
            </a>`).join('')}
        </div>
      </section>`
    : '';

  const startHref = `#/study?words=${chosenWords}&minutes=${minutes}&limit=words`;
  const startLabel = `Start review · ${fmtInt(Math.min(chosenWords, dueNow))}`;
  const startControl = dueNow > 0
    ? `<a class="btn btn--primary btn--lg hero-card__cta" href="${startHref}" aria-label="Start review: ${fmtInt(Math.min(chosenWords, dueNow))} words">${icon('play', 16)}<span>${startLabel}</span></a>`
    : `<button type="button" class="btn btn--primary btn--lg hero-card__cta" disabled>${icon('check', 16)}<span>Nothing due</span></button>`;

  container.innerHTML = `
    <div class="page home">
      <section class="hero-sky">
        <div class="hero-sky__clouds" aria-hidden="true"></div>
        <div class="hero-sky__grid" aria-hidden="true"></div>
        <div class="hero-sky__inner">
          <a class="announcement-link" href="#/progress">
            <span class="announcement-link__icon">${icon('sparkles', 14)}</span>
            <span>${esc(todayLabel())}${isDemo ? ' · Demo' : ''}</span>
            ${icon('arrowRight', 14)}
          </a>
          <p class="hero-hanzi" lang="zh">今日复习</p>
          <h1 class="hero-title">${esc(greeting())}</h1>

          <div class="study-deck">
            <span class="study-deck__ghost study-deck__ghost--back" aria-hidden="true"></span>
            <span class="study-deck__ghost study-deck__ghost--mid" aria-hidden="true"></span>
            <section class="study-deck__card" aria-labelledby="due-title">
              <div class="study-deck__top">
                <span class="study-deck__label" id="due-title">Due today</span>
                <span class="study-deck__tag">${Math.round(pct * 100)}% of studied</span>
              </div>
              <div class="study-deck__main">
                <div>
                  <p class="study-deck__count">${fmtInt(dueNow)}<span>${dueNow === 1 ? 'word' : 'words'}</span></p>
                  <p class="study-deck__meta">${esc(statusLine)}</p>
                </div>
                <span class="study-deck__stamp" lang="zh" aria-hidden="true">复</span>
              </div>
              <div class="study-deck__foot">
                <div class="study-deck__controls">
                  <div class="stepper" role="group" aria-label="Words in this session">
                    <button type="button" class="chip chip--toggle stepper__btn" data-action="dec-words" aria-label="Fewer words" ${chosenWords <= wordOptions[0] ? 'disabled' : ''}>${icon('minus', 14)}</button>
                    <span class="stepper__value chip chip--value" data-role="words-value" aria-live="polite">${chosenWords} words</span>
                    <button type="button" class="chip chip--toggle stepper__btn" data-action="inc-words" aria-label="More words" ${chosenWords >= wordOptions[wordOptions.length - 1] ? 'disabled' : ''}>${icon('plus', 14)}</button>
                  </div>
                  <div class="stepper" role="group" aria-label="Minutes in this session">
                    <button type="button" class="chip chip--toggle stepper__btn" data-action="dec-minutes" aria-label="Fewer minutes" ${chosenMinutes <= minuteOptions[0] ? 'disabled' : ''}>${icon('minus', 14)}</button>
                    <span class="stepper__value chip chip--value" data-role="minutes-value" aria-live="polite">${chosenMinutes} min</span>
                    <button type="button" class="chip chip--toggle stepper__btn" data-action="inc-minutes" aria-label="More minutes" ${chosenMinutes >= minuteOptions[minuteOptions.length - 1] ? 'disabled' : ''}>${icon('plus', 14)}</button>
                  </div>
                </div>
                ${startControl}
              </div>
            </section>
          </div>

          <nav class="glass-pills" aria-label="Quick links">
            <a class="button-glass-pill" href="#/words">${icon('book', 16)}<span>Vocabulary</span></a>
            <a class="button-glass-pill" href="#/lists">${icon('layers', 16)}<span>Lists</span></a>
            <a class="button-glass-pill" href="#/progress">${icon('chart', 16)}<span>Progress</span></a>
          </nav>
        </div>
      </section>

      <div class="home-body">
        ${streakHtml}
        ${listsHtml}

        <footer class="footer-light">
          <div class="footer-light__top">
            <div class="footer-light__brand">
              <a class="footer-light__wordmark" href="#/home">${brandMark(26)}<span>HC Companion</span></a>
              <p>Unofficial companion for Hack Chinese. Not affiliated with Hack Chinese.</p>
            </div>
            <div class="footer-light__col">
              <h3>Study</h3>
              <a href="#/home">Review</a>
              <a href="#/words">Vocabulary</a>
              <a href="#/lists">Lists</a>
            </div>
            <div class="footer-light__col">
              <h3>Insights</h3>
              <a href="#/progress">Progress</a>
              <a href="#/words">Word details</a>
              <a href="#/lists">Catalogue</a>
            </div>
            <div class="footer-light__col">
              <h3>App</h3>
              <a href="#/settings">Settings</a>
              <a href="#/settings">Reminders</a>
              <a href="#/welcome">Connection</a>
            </div>
          </div>
          <div class="footer-light__bottom">
            <span>HC Companion · ${isDemo ? 'Demo data' : 'Live adapter'}</span>
            <span>Use only with your own account</span>
          </div>
        </footer>
      </div>
    </div>`;

  const stepValue = (list, value, dir) => {
    const i = list.indexOf(value);
    if (i < 0) return value;
    return list[Math.min(list.length - 1, Math.max(0, i + dir))];
  };

  const updateStart = () => {
    const cta = container.querySelector('.hero-card__cta');
    if (cta && cta.tagName === 'A') {
      cta.setAttribute('href', `#/study?words=${rememberedWords}&minutes=${rememberedMinutes}&limit=words`);
      cta.setAttribute('aria-label', `Start review: ${fmtInt(Math.min(rememberedWords, dueNow))} words, ${rememberedMinutes} minutes`);
      cta.innerHTML = `${icon('play', 16)}<span>Start review · ${fmtInt(Math.min(rememberedWords, dueNow))}</span>`;
    }
    const wordsVal = container.querySelector('[data-role="words-value"]');
    if (wordsVal) wordsVal.textContent = `${rememberedWords} words`;
    const minutesVal = container.querySelector('[data-role="minutes-value"]');
    if (minutesVal) minutesVal.textContent = `${rememberedMinutes} min`;
    container.querySelector('[data-action="dec-words"]')?.toggleAttribute('disabled', rememberedWords <= wordOptions[0]);
    container.querySelector('[data-action="inc-words"]')?.toggleAttribute('disabled', rememberedWords >= wordOptions[wordOptions.length - 1]);
    container.querySelector('[data-action="dec-minutes"]')?.toggleAttribute('disabled', rememberedMinutes <= minuteOptions[0]);
    container.querySelector('[data-action="inc-minutes"]')?.toggleAttribute('disabled', rememberedMinutes >= minuteOptions[minuteOptions.length - 1]);
  };
  container.querySelector('[data-action="dec-words"]')?.addEventListener('click', () => {
    rememberedWords = stepValue(wordOptions, rememberedWords, -1);
    updateStart();
  });
  container.querySelector('[data-action="inc-words"]')?.addEventListener('click', () => {
    rememberedWords = stepValue(wordOptions, rememberedWords, 1);
    updateStart();
  });
  container.querySelector('[data-action="dec-minutes"]')?.addEventListener('click', () => {
    rememberedMinutes = stepValue(minuteOptions, rememberedMinutes, -1);
    updateStart();
  });
  container.querySelector('[data-action="inc-minutes"]')?.addEventListener('click', () => {
    rememberedMinutes = stepValue(minuteOptions, rememberedMinutes, 1);
    updateStart();
  });
}
