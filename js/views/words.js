// Vocabulary snapshot (/api/v1/words) with local filtering & sorting.

import { esc, fmtInt, fmtInterval, debounce } from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { ui } from '../store.js';
import { showError, loadingHtml, statusBadge, definitionsText } from '../ui.js';

const SORTS = {
  default: { label: 'Default (word id)', fn: (a, b) => a.wordId - b.wordId },
  overdue: { label: 'Most overdue', fn: (a, b) => (b.daysOverdue || 0) - (a.daysOverdue || 0) || a.wordId - b.wordId },
  weakest: { label: 'Weakest strength', fn: (a, b) => (a.strength ?? 999) - (b.strength ?? 999) },
  pinyin: { label: 'Pinyin A–Z', fn: (a, b) => String(a.spinyin || a.opinyin).localeCompare(String(b.spinyin || b.opinyin)) },
  learned: { label: 'Recently learned', fn: (a, b) => new Date(b.dateLearned || 0) - new Date(a.dateLearned || 0) },
};

const FILTERS = [
  ['all', 'All'],
  ['weak', 'Due'],
  ['strong', 'Scheduled'],
  ['hard', 'Hard'],
];

export async function render(container, ctx) {
  container.innerHTML = `<div class="page">
    <div class="page-head"><div><p class="eyebrow">Vocabulary</p><h1 class="page-title">Words</h1></div></div>
    ${loadingHtml('Loading words…')}
  </div>`;

  const api = createClient();
  let data;
  try {
    data = await api.getWords();
  } catch (err) {
    if (!ctx.alive()) return;
    const wrap = container.querySelector('.page');
    if (wrap) {
      wrap.innerHTML = `<div class="page-head"><div><p class="eyebrow">Vocabulary</p><h1 class="page-title">Words</h1></div></div><div id="words-error"></div>`;
      showError(wrap.querySelector('#words-error'), err, () => ctx.rebuild());
    }
    return;
  }
  if (!ctx.alive()) return;

  const items = data.items || [];
  const dueCount = items.filter((w) => w.status === 'weak').length;
  const strongCount = items.filter((w) => w.status === 'strong').length;
  const hardCount = items.filter((w) => w.isHard).length;

  const filterCounts = {
    all: items.length,
    weak: dueCount,
    strong: strongCount,
    hard: hardCount,
  };

  container.innerHTML = `
    <div class="page words-page">
      <div class="page-head">
        <div>
          <p class="eyebrow">Vocabulary</p>
          <h1 class="page-title">Words</h1>
          <p class="page-sub">${fmtInt(data.total ?? items.length)} words</p>
        </div>
      </div>

      <div class="mini-stats mini-stats--3" aria-label="Status summary">
        <div class="mini-stat mini-stat--due"><span class="mini-stat__value">${fmtInt(dueCount)}</span><span class="mini-stat__label">Due</span></div>
        <div class="mini-stat mini-stat--strong"><span class="mini-stat__value">${fmtInt(strongCount)}</span><span class="mini-stat__label">Scheduled</span></div>
        <div class="mini-stat mini-stat--hard"><span class="mini-stat__value">${fmtInt(hardCount)}</span><span class="mini-stat__label">Hard</span></div>
      </div>

      <div class="toolbar">
        <label class="search">
          <span class="search__icon">${icon('search', 18)}</span>
          <input class="search__input" type="search" id="word-search" placeholder="Search hanzi, pinyin or meaning" autocomplete="off" spellcheck="false" aria-label="Search words">
        </label>
        <div class="chips" role="group" aria-label="Filter by status">
          ${FILTERS.map(([key, label]) => `<button type="button" class="chip ${key === 'all' ? 'is-active' : ''}" data-filter="${key}" aria-pressed="${key === 'all'}">${esc(label)} <span class="chip__count">${fmtInt(filterCounts[key])}</span></button>`).join('')}
        </div>
        <div class="toolbar__row">
          <label class="select-wrap">
            <span class="sr-only">Sort words</span>
            <select class="select" id="word-sort" aria-label="Sort words">
              ${Object.entries(SORTS).map(([key, s]) => `<option value="${key}">${esc(s.label)}</option>`).join('')}
            </select>
          </label>
        </div>
      </div>

      <div id="words-list" class="word-list" aria-live="polite"></div>
    </div>`;

  const listEl = container.querySelector('#words-list');
  const searchEl = container.querySelector('#word-search');
  const sortEl = container.querySelector('#word-sort');
  let filter = 'all';
  let query = '';
  let sortKey = 'default';

  function matches(w) {
    if (filter === 'weak' && w.status !== 'weak') return false;
    if (filter === 'strong' && w.status !== 'strong') return false;
    if (filter === 'hard' && !w.isHard) return false;
    if (!query) return true;
    const q = query.toLowerCase();
    const hay = [
      w.simplified, w.traditional, w.opinyin, w.spinyin, w.tpinyin,
      ...w.definitions.map((d) => d.text),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  }

  function rowHtml(w) {
    const secondary = w.traditional && w.traditional !== w.simplified ? `<span class="word-row__trad">${esc(w.traditional)}</span>` : '';
    const meta = w.status === 'weak'
      ? `<span class="word-row__meta word-row__meta--due">${w.daysOverdue > 0 ? `${fmtInt(w.daysOverdue)}d overdue` : 'Due now'}</span>`
      : `<span class="word-row__meta">next in ${esc(fmtInterval(w.interval))}</span>`;
    return `
      <a class="word-row" href="#/words/${encodeURIComponent(w.wordId)}">
        <span class="word-row__hanzi">
          <span class="word-row__simp">${esc(w.simplified)}</span>
          ${secondary}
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
          ${meta}
        </span>
      </a>`;
  }

  function paint() {
    const filtered = items.filter(matches).sort(SORTS[sortKey].fn);
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">
        <div class="empty-state__icon">${icon('search', 26)}</div>
        <h3>No words match</h3>
        <p>Try another search or clear the filter.</p>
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

  ui.dueNow = dueCount;
  ctx.setDue?.(dueCount);
  paint();
}
