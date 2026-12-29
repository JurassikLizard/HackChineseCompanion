// Lists catalogue (/api/v1/lists): the learner's lists + read-only catalogue metadata.

import { esc, fmtInt } from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { showError, loadingHtml } from '../ui.js';

const SECTION_ORDER = [
  ['exams', 'Exams', 'layers'],
  ['frequencyLists', 'Frequency lists', 'chart'],
  ['textbooks', 'Textbooks', 'book'],
  ['topics', 'Topics', 'compass'],
  ['communityLists', 'Community lists', 'target'],
  ['popularLists', 'Popular lists', 'flame'],
  ['thirdParties', 'Third-party courses', 'external'],
  ['schools', 'Schools', 'shield'],
  ['gradedReaders', 'Graded readers', 'book'],
  ['communities', 'Communities', 'target'],
  ['podcasts', 'Podcasts', 'headphones'],
  ['privateLists', 'Private lists', 'layers'],
];

export function listDetailHref(item) {
  const q = new URLSearchParams();
  if (item?.kind != null) q.set('kind', String(item.kind));
  if (item?.id != null) q.set('id', String(item.id));
  const qs = q.toString();
  return `#/lists/${encodeURIComponent(item.ref)}${qs ? `?${qs}` : ''}`;
}

function userListCardHtml(l) {
  return `
    <a class="list-row-card list-row-card--rich" href="${esc(listDetailHref(l))}">
      <div class="list-row-card__icon">${icon(l.name?.includes('HSK') ? 'layers' : 'book', 20)}</div>
      <div class="list-row-card__body">
        <div class="list-row-card__name">${esc(l.name)}</div>
        <div class="list-row-card__meta">
          ${l.numWeak ? `<span class="badge badge--weak">${fmtInt(l.numWeak)} due</span>` : ''}
          ${l.numStrong ? `<span class="badge badge--strong">${fmtInt(l.numStrong)} scheduled</span>` : ''}
          ${l.numUnstudied ? `<span class="badge badge--unstudied">${fmtInt(l.numUnstudied)} unstudied</span>` : ''}
          ${!l.numWeak && !l.numStrong && !l.numUnstudied ? '<span class="badge badge--muted">Empty</span>' : ''}
        </div>
      </div>
      <span class="list-row-card__chev">${icon('chevronRight', 18)}</span>
    </a>`;
}

function catalogueItemHtml(item) {
  if (item.navigable) {
    return `
      <a class="cat-row cat-row--link" href="${esc(listDetailHref(item))}">
        <span class="cat-row__body">
          <span class="cat-row__name">${esc(item.name)}${item.preview ? ` <span class="cat-row__preview">${esc(item.preview)}</span>` : ''}</span>
          ${item.desc ? `<span class="cat-row__desc">${esc(item.desc)}</span>` : ''}
        </span>
        <span class="cat-row__chev">${icon('chevronRight', 18)}</span>
      </a>`;
  }
  return `
    <div class="cat-row cat-row--static">
      <span class="cat-row__body">
        <span class="cat-row__name">${esc(item.name)}</span>
        ${item.desc ? `<span class="cat-row__desc">${esc(item.desc)}</span>` : ''}
      </span>
      <span class="meta-tag">No contents</span>
    </div>`;
}

export async function render(container, ctx) {
  container.innerHTML = `<div class="page">
    <div class="page-head"><div><p class="eyebrow">Lists</p><h1 class="page-title">Lists</h1></div></div>
    ${loadingHtml('Loading lists…')}
  </div>`;

  const api = createClient();
  let data;
  try {
    data = await api.getLists();
  } catch (err) {
    if (!ctx.alive()) return;
    const page = container.querySelector('.page');
    const box = document.createElement('div');
    page.querySelector('.loading-block')?.replaceWith(box);
    showError(box, err, () => ctx.rebuild());
    return;
  }
  if (!ctx.alive()) return;

  const { userLists, catalogue } = data;
  // De-duplicate "Private lists" metadata against the user's own lists when the adapter repeats them.
  const userNames = new Set(userLists.map((l) => l.name));
  const userCount = userLists.length;

  const catalogueHtml = SECTION_ORDER.map(([key, label, ic]) => {
    let items = catalogue[key] || [];
    if (key === 'privateLists') items = items.filter((it) => !it.navigable && !userNames.has(it.name));
    if (!items.length) return '';
    return `
      <details class="cat-section" ${['exams', 'communityLists'].includes(key) || items.length <= 6 ? 'open' : ''}>
        <summary class="cat-section__summary">
          <span class="cat-section__title">${icon(ic, 18)} ${esc(label)} <span class="chip__count">${fmtInt(items.length)}</span></span>
          <span class="cat-section__meta">${icon('chevronDown', 16)}</span>
        </summary>
        <div class="cat-section__body">${items.map(catalogueItemHtml).join('')}</div>
      </details>`;
  }).join('');

  container.innerHTML = `
    <div class="page lists-page">
      <div class="page-head">
        <div>
          <p class="eyebrow">Lists</p>
          <h1 class="page-title">Lists</h1>
          <p class="page-sub">Your lists and the catalogue</p>
        </div>
      </div>

      <section class="section" aria-labelledby="your-lists-title">
        <div class="section-head">
          <h2 class="section-title" id="your-lists-title">Your lists <span class="chip__count">${fmtInt(userCount)}</span></h2>
        </div>
        ${userCount
          ? `<div class="list-card-stack">${userLists.map(userListCardHtml).join('')}</div>`
          : '<div class="empty-state empty-state--sm"><p>No lists yet.</p></div>'}
      </section>

      <section class="section" aria-labelledby="catalogue-title">
        <div class="section-head">
          <h2 class="section-title" id="catalogue-title">Catalogue</h2>
        </div>
        <div class="cat-stack">${catalogueHtml || '<div class="empty-state empty-state--sm"><p>No catalogue entries.</p></div>'}</div>
      </section>
    </div>`;
}
