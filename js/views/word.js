// Word detail (/api/v1/words/{wordId}): dictionary entry, SRS stats, sentences, relations, history.

import { esc, fmtInt, fmtFloat, fmtInterval, fmtIntervalLong, fmtDate, fmtDateTime, fmtRatio } from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { playWord, playSentence } from '../audio.js';
import { showError, loadingHtml, statusBadge, toast } from '../ui.js';

function relationHtml(rel) {
  if (!rel) return '';
  const defs = (rel.definitions || []).map((d) => d.text ?? d).join('; ');
  const id = rel.id ?? rel.wordId;
  const inner = `
    <span class="rel-card__hanzi">${esc(rel.simplified || '')}${rel.traditional && rel.traditional !== rel.simplified ? `<small>${esc(rel.traditional)}</small>` : ''}</span>
    <span class="rel-card__body">
      <span class="rel-card__pinyin">${esc(rel.opinyin || '')}</span>
      <span class="rel-card__defs">${esc(defs)}</span>
    </span>
    <span class="rel-card__status">${rel.status ? statusBadge(rel.status) : ''}</span>`;
  return id
    ? `<a class="rel-card" href="#/words/${encodeURIComponent(id)}">${inner}</a>`
    : `<div class="rel-card">${inner}</div>`;
}

export async function render(container, ctx) {
  const wordId = ctx.params;
  container.innerHTML = `<div class="page">
    <a class="back-link" href="#/words">${icon('back', 18)} Words</a>
    ${loadingHtml('Loading word…')}
  </div>`;

  const api = createClient();
  let d;
  try {
    d = await api.getWord(wordId);
  } catch (err) {
    if (!ctx.alive()) return;
    const page = container.querySelector('.page');
    const box = document.createElement('div');
    page.querySelector('.loading-block')?.replaceWith(box);
    showError(box, err, () => ctx.rebuild());
    return;
  }
  if (!ctx.alive()) return;

  const w = d.word;
  const uw = d.userWord || {};
  const defs = d.definitions || [];
  const tradDiff = w.traditional && w.traditional !== w.simplified;
  const accentPinyin = w.epinyin || w.opinyin || '';
  const flags = d.flags || {};
  const status = d.status || 'unstudied';
  const sentences = d.sentences || [];
  const compounds = d.compounds || [];
  const components = d.components || [];
  const lists = d.listsWithWord || [];
  const userLists = d.userListsWithWord || [];
  const attempts = [...(d.attempts || [])].sort((a, b) => new Date(b.attemptDate || 0) - new Date(a.attemptDate || 0));
  const noteText = d.note?.text || '';

  const retention = uw.lifetimeSuccessTotal + uw.lifetimeFailTotal > 0
    ? fmtRatio(uw.lifetimeSuccessTotal / (uw.lifetimeSuccessTotal + uw.lifetimeFailTotal))
    : '—';

  container.innerHTML = `
    <div class="page word-page">
      <a class="back-link" href="#/words">${icon('back', 18)} Words</a>

      <section class="word-hero card card--pad">
        <div class="word-hero__top">
          <div class="word-hero__hanzi">
            <span class="word-hero__simp">${esc(w.simplified)}</span>
            ${tradDiff ? `<span class="word-hero__trad">${esc(w.traditional)}</span>` : ''}
          </div>
          <button type="button" class="btn btn--audio btn--audio-lg" data-action="play-word" aria-label="Play word audio">
            ${icon('volume', 22)}<span>Listen</span>
          </button>
        </div>
        <div class="word-hero__pinyin">${esc(accentPinyin)}</div>
        <div class="word-hero__badges">
          ${statusBadge(status)}
          ${flags.isHard ? `<span class="badge badge--hard">${icon('flame', 13)} Hard</span>` : ''}
          ${flags.isSnoozed ? '<span class="badge badge--muted">Snoozed</span>' : ''}
          ${uw.masteryOverride ? '<span class="badge badge--muted">Mastery override</span>' : ''}
          ${uw.blocked ? '<span class="badge badge--hard">Blocked</span>' : ''}
          ${uw.memorized ? '<span class="badge badge--ok">Memorized</span>' : ''}
        </div>
        <ul class="def-list">
          ${defs.map((def, i) => `<li class="${i === 0 ? 'def-list__item--primary' : ''}">${esc(def.text)}${def.kind && def.kind !== 'common' ? ` <span class="def-kind">${esc(def.kind)}</span>` : ''}</li>`).join('') || '<li class="muted">No definition</li>'}
        </ul>
        ${noteText ? `<div class="word-note">${icon('book', 16)} <span>${esc(noteText)}</span></div>` : ''}
      </section>

      <section class="section" aria-labelledby="srs-title">
        <h2 class="section-title" id="srs-title">Memory &amp; schedule</h2>
        <div class="stat-grid stat-grid--4">
          <div class="stat-card">
            <span class="stat-card__label">Interval</span>
            <span class="stat-card__value">${esc(fmtInterval(uw.interval))}</span>
            <span class="stat-card__sub">${esc(fmtIntervalLong(uw.interval))}</span>
          </div>
          <div class="stat-card">
            <span class="stat-card__label">Memory strength</span>
            <span class="stat-card__value">${uw.strength != null ? esc(fmtFloat(uw.strength, 1)) : '—'}</span>
            <span class="stat-card__sub"></span>
          </div>
          <div class="stat-card">
            <span class="stat-card__label">Retention</span>
            <span class="stat-card__value">${esc(retention)}</span>
            <span class="stat-card__sub">${fmtInt(uw.lifetimeSuccessTotal)} pass · ${fmtInt(uw.lifetimeFailTotal)} fail</span>
          </div>
          <div class="stat-card">
            <span class="stat-card__label">Last reviewed</span>
            <span class="stat-card__value stat-card__value--sm">${esc(fmtDate(uw.lastReviewedDate, { year: true }))}</span>
            <span class="stat-card__sub">${uw.reviewDueDate ? `due ${esc(fmtDate(uw.reviewDueDate, { year: true }))}` : ''}</span>
          </div>
        </div>
        <div class="detail-facts">
          <div><span>Longest remembered</span><strong>${esc(fmtInterval(uw.longestPeriodRemembered))}</strong></div>
          <div><span>Fail streak</span><strong>${fmtInt(uw.failStreak)}</strong></div>
          <div><span>Learned</span><strong>${esc(fmtDate(uw.createdAt ?? w.dateLearned, { year: true }))}</strong></div>
          ${lists.length ? `<div><span>In list${lists.length > 1 ? 's' : ''}</span><strong>${lists.map((l) => esc(l.name)).join(', ')}</strong></div>` : ''}
          ${userLists.length ? `<div><span>Your lists</span><strong>${userLists.map((l) => esc(l.name || 'List')).join(', ')}</strong></div>` : ''}
        </div>
      </section>

      ${sentences.length ? `
      <section class="section" aria-labelledby="sentences-title">
        <h2 class="section-title" id="sentences-title">Example sentence${sentences.length > 1 ? 's' : ''}</h2>
        <div class="sentence-stack">
          ${sentences.map((s, i) => `
            <article class="sentence-card card card--pad">
              <div class="sentence-card__head">
                <div class="sentence-card__cn">${esc(s.simplified)}</div>
                ${s.id != null ? `<button type="button" class="btn btn--audio btn--sm" data-action="play-sentence" data-index="${i}" aria-label="Play sentence audio">${icon('volume', 17)}<span>Play</span></button>` : ''}
              </div>
              ${s.traditional && s.traditional !== s.simplified ? `<div class="sentence-card__trad">${esc(s.traditional)}</div>` : ''}
              ${s.pinyin ? `<div class="sentence-card__pinyin">${esc(s.pinyin)}</div>` : ''}
              ${s.english ? `<div class="sentence-card__en">${esc(s.english)}</div>` : ''}
            </article>`).join('')}
        </div>
      </section>` : ''}

      ${(compounds.length || components.length) ? `
      <section class="section" aria-labelledby="relations-title">
        <h2 class="section-title" id="relations-title">Related words</h2>
        ${compounds.length ? `<h3 class="sub-title">Compounds</h3><div class="rel-grid">${compounds.map(relationHtml).join('')}</div>` : ''}
        ${components.length ? `<h3 class="sub-title">Components</h3><div class="rel-grid">${components.map(relationHtml).join('')}</div>` : ''}
      </section>` : ''}

      <section class="section" aria-labelledby="history-title">
        <div class="section-head">
          <h2 class="section-title" id="history-title">Review history</h2>
          <span class="section-meta">${fmtInt(attempts.length)} recorded attempt${attempts.length === 1 ? '' : 's'}</span>
        </div>
        ${attempts.length ? `
        <ol class="timeline">
          ${attempts.map((a) => `
            <li class="timeline__item ${a.result === 'pass' ? 'is-pass' : 'is-fail'}">
              <span class="timeline__dot" aria-hidden="true"></span>
              <div class="timeline__card">
                <div class="timeline__row">
                  <span class="badge ${a.result === 'pass' ? 'badge--strong' : 'badge--weak'}">${esc(a.result || 'attempt')}</span>
                  <span class="timeline__date">${esc(fmtDateTime(a.attemptDate))}</span>
                </div>
                <div class="timeline__meta">
                  <span>Stored interval: <strong>${a.interval ? `${fmtInt(a.interval)} d` : 'reset (0 d)'}</strong></span>
                  ${a.studySessionId != null ? `<span>Session <code>${esc(a.studySessionId)}</code></span>` : ''}
                  ${a.new ? '<span class="badge badge--muted">New word</span>' : ''}
                  ${a.assumedKnown ? '<span class="badge badge--muted">Assumed known</span>' : ''}
                </div>
              </div>
            </li>`).join('')}
        </ol>` : '<div class="empty-state empty-state--sm"><p>No review history yet.</p></div>'}
      </section>
    </div>`;

  container.querySelector('[data-action="play-word"]')?.addEventListener('click', async () => {
    try {
      await playWord(api, { wordId: w.id, text: w.simplified });
    } catch (err) {
      toast(err.message || 'Audio is not available for this word.', { type: 'error' });
    }
  });
  container.querySelectorAll('[data-action="play-sentence"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = sentences[Number(btn.dataset.index)];
      if (!s) return;
      try {
        await playSentence(api, { sentenceId: s.id, text: s.simplified, url: s.audioUrl });
      } catch (err) {
        toast(err.message || 'Sentence audio is not available.', { type: 'error' });
      }
    });
  });
}
