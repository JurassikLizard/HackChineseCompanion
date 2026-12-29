// List contents / exam level (/api/v1/lists/{ref}). Read-only vocabulary list.

import { esc, fmtInt, fmtInterval, debounce } from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { showError, loadingHtml, statusBadge, definitionsText } from '../ui.js';

const FILTERS = [
  ['all', 'All'],
  ['weak', 'Due'],
  ['strong', 'Scheduled'],
  ['unstudied', 'Unstudied'],
  ['hard', 'Hard'],
];

const SORTS = {
  default: { label: 'List order', fn: (a, b) => a.wordId - b.wordId },
  overdue: { label: 'Most overdue', fn: (a, b) => (b.daysOverdue || 0) - (a.daysOverdue || 0) || a.wordId - b.wordId },
  pinyin: { label: 'Pinyin A–Z', fn: (a, b) => String(a.spinyin || a.opinyin).localeCompare(String(b.spinyin || b.opinyin)) },
  interval: { label: 'Longest interval', fn: (a, b) => (b.interval ?? -1) - (a.interval ?? -1) },
};

function statusLabel(status) {
  if (status === 'queued') return '<span class="badge badge--weak">In progress</span>';
  if (status === 'complete') return '<span class="badge badge--strong">Complete</span>';
  return status ? `<span class="badge badge--muted">${esc(status)}</span>` : '';
}

export async function render(container, ctx) {
  const ref = ctx.params;
  const item = {
    ref,
    kind: ctx.query.kind ?? null,
    id: ctx.query.id ?? null,
  };
  container.innerHTML = `<div class="page">
    <a class="back-link" href="#/lists">${icon('back', 18)} Lists</a>
    ${loadingHtml('Loading list…')}
  </div>`;

  const api = createClient();
  let list;
  try {
    list = await api.getList(item.ref != null && item.kind == null && item.id == null ? { ref: item.ref } : item);
  } catch (err) {
    if (!ctx.alive()) return;
    const page = container.querySelector('.page');
    const box = document.createElement('div');
    page.querySelector('.loading-block')?.replaceWith(box);
    showError(box, err, () => ctx.rebuild());
    return;
  }
  if (!ctx.alive()) return;

  const items = list.items || [];
  const counts = list.counts || {};
  const filterCounts = {
    all: items.length,
    weak: items.filter((w) => w.status === 'weak').length,
    strong: items.filter((w) => w.status === 'strong').length,
    unstudied: items.filter((w) => w.status !== 'weak' && w.status !== 'strong').length,
    hard: items.filter((w) => w.isHard).length,
  };

  container.innerHTML = `
    <div class="page list-page">
      <a class="back-link" href="#/lists">${icon('back', 18)} Lists</a>

      <section class="list-hero card card--pad">
        <div class="list-hero__head">
          <div>
            <p class="eyebrow">${esc(list.kind === 'exam' ? 'Exam vocabulary' : list.kind === 'custom' ? 'Personal list' : 'List')}</p>
            <h1 class="page-title">${esc(list.title)}</h1>
            ${list.subtitle ? `<p class="page-sub">${esc(list.subtitle)}</p>` : ''}
          </div>
          <div class="list-hero__badges">${statusLabel(list.status)}${list.visibility ? `<span class="badge badge--muted">${esc(list.visibility)}</span>` : ''}</div>
        </div>
        <div class="mini-stats mini-stats--5" aria-label="List status counts">
          <div class="mini-stat"><span class="mini-stat__value">${fmtInt(counts.total ?? items.length)}</span><span class="mini-stat__label">Words</span></div>
          <div class="mini-stat mini-stat--due"><span class="mini-stat__value">${fmtInt(counts.weak ?? filterCounts.weak)}</span><span class="mini-stat__label">Due</span></div>
          <div class="mini-stat mini-stat--strong"><span class="mini-stat__value">${fmtInt(counts.strong ?? filterCounts.strong)}</span><span class="mini-stat__label">Scheduled</span></div>
          <div class="mini-stat mini-stat--hard"><span class="mini-stat__value">${fmtInt(counts.hard ?? filterCounts.hard)}</span><span class="mini-stat__label">Hard</span></div>
          <div class="mini-stat"><span class="mini-stat__value">${fmtInt(counts.unstudied ?? filterCounts.unstudied)}</span><span class="mini-stat__label">Unstudied</span></div>
        </div>
      </section>

      ${items.length ? `
      <div class="toolbar">
        <label class="search">
          <span class="search__icon">${icon('search', 18)}</span>
          <input class="search__input" type="search" id="list-search" placeholder="Search this list" autocomplete="off" spellcheck="false" aria-label="Search list">
        </label>
        <div class="chips" role="group" aria-label="Filter list words">
          ${FILTERS.map(([key, label]) => `<button type="button" class="chip ${key === 'all' ? 'is-active' : ''}" data-filter="${key}" aria-pressed="${key === 'all'}">${esc(label)} <span class="chip__count">${fmtInt(filterCounts[key])}</span></button>`).join('')}
        </div>
        <div class="toolbar__row">
          <label class="select-wrap">
            <span class="sr-only">Sort list words</span>
            <select class="select" id="list-sort" aria-label="Sort list words">
              ${Object.entries(SORTS).map(([key, s]) => `<option value="${key}">${esc(s.label)}</option>`).join('')}
            </select>
          </label>
          <span class="toolbar__hint" id="list-count"></span>
        </div>
      </div>
      <div id="list-words" class="word-list" aria-live="polite"></div>
      ` : `
      <div class="empty-state">
        <div class="empty-state__icon">${icon('layers', 28)}</div>
        <h3>This list is empty</h3>
        <a class="btn btn--soft" href="#/lists">Browse lists</a>
      </div>`}
    </div>`;

  if (!items.length) return;

  const listEl = container.querySelector('#list-words');
  const countEl = container.querySelector('#list-count');
  const searchEl = container.querySelector('#list-search');
  const sortEl = container.querySelector('#list-sort');
  let filter = 'all';
  let query = '';
  let sortKey = 'default';

  function matches(w) {
    if (filter === 'weak' && w.status !== 'weak') return false;
    if (filter === 'strong' && w.status !== 'strong') return false;
    if (filter === 'unstudied' && (w.status === 'weak' || w.status === 'strong')) return false;
    if (filter === 'hard' && !w.isHard) return false;
    if (!query) return true;
    const q = query.toLowerCase();
    const hay = [w.simplified, w.traditional, w.opinyin, w.spinyin, ...w.definitions.map((d) => d.text)].join(' ').toLowerCase();
    return hay.includes(q);
  }

  function rowHtml(w) {
    const isStudied = w.status === 'weak' || w.status === 'strong';
    const inner = `
      <span class="word-row__hanzi">
        <span class="word-row__simp">${esc(w.simplified)}</span>
        ${w.traditional && w.traditional !== w.simplified ? `<span class="word-row__trad">${esc(w.traditional)}</span>` : ''}
      </span>
      <span class="word-row__main">
        <span class="word-row__pinyin">${esc(w.opinyin)}</span>
        <span class="word-row__defs">${esc(definitionsText(w.definitions, 3))}</span>
      </span>
      <span class="word-row__side">
        <span class="word-row__badges">
          ${w.isHard ? `<span class="hard-dot" title="Marked hard">${icon('flame', 14)}</span>` : ''}
          ${statusBadge(w.status)}
        </span>
        ${w.status === 'weak'
          ? `<span class="word-row__meta word-row__meta--due">${w.daysOverdue > 0 ? `${fmtInt(w.daysOverdue)}d overdue` : 'Due now'}</span>`
          : w.status === 'strong' ? `<span class="word-row__meta">next in ${esc(fmtInterval(w.interval))}</span>` : '<span class="word-row__meta">not studied yet</span>'}
      </span>`;
    return isStudied
      ? `<a class="word-row" href="#/words/${encodeURIComponent(w.wordId)}">${inner}</a>`
      : `<div class="word-row word-row--static">${inner}</div>`;
  }

  function paint() {
    const filtered = items.filter(matches).sort(SORTS[sortKey].fn);
    countEl.textContent = `Showing ${fmtInt(filtered.length)} of ${fmtInt(items.length)} words`;
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">
        <div class="empty-state__icon">${icon('search', 26)}</div>
        <h3>No words match</h3>
        <p>Try a different search term or clear the status filter.</p>
        <button type="button" class="btn btn--soft" data-action="clear-filters">Clear filters</button>
      </div>`;
      listEl.querySelector('[data-action="clear-filters"]')?.addEventListener('click', () => {
        filter = 'all';
        query = '';
        searchEl.value = '';
        updateChips();
        paint();
      });
      return;
    }
    listEl.innerHTML = filtered.map(rowHtml).join('');
  }

  function updateChips() {
    container.querySelectorAll('[data-filter]').forEach((btn) => {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  container.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter;
      updateChips();
      paint();
    });
  });
  searchEl.addEventListener('input', debounce(() => {
    query = searchEl.value.trim();
    paint();
  }, 90));
  sortEl.addEventListener('change', () => {
    sortKey = sortEl.value;
    paint();
  });
  paint();
}
