// Study session: the observed old-flow review loop.
// create → cards from session response → mount load_cards → 2-step or 4-step self-assessment
// → one POST attempt per word (pass/fail decided locally) → refill call once when <3 remain
// → local relearn of failed cards → optional local production phase → local close.

import {
  esc, fmtInt, fmtSeconds, round, prefersReducedMotion,
} from '../util.js';
import { icon } from '../icons.js';
import { createClient } from '../api.js';
import { getSettings } from '../store.js';
import { playWord, playSentence, stopAudio } from '../audio.js';
import { toast, errorPanelHtml, loadingHtml, confirmDialog } from '../ui.js';
import { friendlyErrorMessage, isAuthError } from '../errors.js';

const FALLBACK_PRODUCTION = [
  { english: true, q_pinyin_from_english: true, r_no_think_so: true },
  { character: true, pinyin: true, word_audio: true, english: true, r_no_yes: true, q_do_you_know_confirm: true },
];

// Review sequences are chosen in Settings. Negative answers always jump straight
// to ANSWER_STEP, which shows the full answer with a single "I got it" button.
const ANSWER_FIELDS = {
  character: true, pinyin: true, word_audio: true, english: true,
  sentence: true, sentence_cn: true, sentence_en: true, note: true,
};
const ANSWER_STEP = { ...ANSWER_FIELDS, answerOnly: true, prompt: '' };
const TWO_STEP_REVIEW = [
  { character: true, prompt: 'Do you think you know it?', decision: { negative: 'No', positive: 'Yes' } },
  { ...ANSWER_FIELDS, prompt: 'Did you know it?', decision: { negative: 'No', positive: 'Yes' } },
];
const FOUR_STEP_REVIEW = [
  { character: true, prompt: 'Do you remember the pinyin?', decision: { negative: 'Not yet', positive: 'Think so' } },
  { character: true, pinyin: true, word_audio: true, prompt: 'Did you remember the pinyin?', decision: { negative: 'Missed it', positive: 'Got it' } },
  { character: true, pinyin: true, prompt: 'What does it mean?', decision: { negative: 'Not yet', positive: 'Think so' } },
  { ...ANSWER_FIELDS, prompt: 'Did you know it?', decision: { negative: 'Missed it', positive: 'Got it' } },
];

export async function render(container, ctx) {
  const api = createClient();
  const settings = getSettings();
  const isDemo = settings.mode !== 'live';
  let state = null;
  let disposed = false;
  let tickHandle = null;
  let quitModalOpen = false;

  ctx.onCleanup(() => {
    disposed = true;
    if (tickHandle) clearInterval(tickHandle);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('beforeunload', onBeforeUnload);
    stopAudio();
    if (state && state.session && !state.finalized) finalizeSession();
  });

  container.innerHTML = `<div class="study study--loading">
    <div class="study-loading">
      <div class="brand-mark brand-mark--pulse">学</div>
      <h1>Loading session…</h1>
      ${loadingHtml('')}
    </div>
  </div>`;

  // ---- 1. Resolve launcher defaults + create session --------------------------------
  const launcher = await api.getLauncher().catch(() => null);
  if (!ctx.alive() || disposed) return;

  const qWords = Number.parseInt(ctx.query.words, 10);
  const qMinutes = Number.parseInt(ctx.query.minutes, 10);
  const defaultWords = Number(launcher?.preferredStudyWords ?? 10) || 10;
  const defaultMinutes = Number(launcher?.desiredStudyDuration ?? 10) || 10;
  const words = Number.isInteger(qWords) && qWords >= 1 && qWords <= 50 ? qWords : defaultWords;
  const minutes = Number.isInteger(qMinutes) && qMinutes >= 1 && qMinutes <= 120 ? qMinutes : defaultMinutes;
  const limit = 'words';

  let session;
  try {
    session = await api.createSession({ limit, words, minutes, mode: 'everyday', userFocusIds: [] });
  } catch (err) {
    if (!ctx.alive() || disposed) return;
    renderStartError(container, ctx, err, () => ctx.rebuild());
    return;
  }
  if (!ctx.alive() || disposed) {
    // The session was created but the user already navigated away: close it locally.
    try { await api.completeSession(session.sessionId, 0); } catch { /* ignore */ }
    return;
  }

  if (session.unsupportedFlow) {
    renderUnsupportedFlow(container, ctx, session, api);
    return;
  }

  if (!session.cards.length) {
    await api.completeSession(session.sessionId, 0).catch(() => {});
    renderEmptySession(container, ctx, session, words, isDemo);
    return;
  }

  // ---- 2. Session state -------------------------------------------------------------
  state = {
    session,
    reviewSteps: Number(settings.reviewSteps) === 4 ? 4 : 2,
    phase: 'review', // 'review' | 'relearn' | 'production' | 'done'
    queue: [...session.cards],
    pos: 0,
    stepIndex: 0,
    mainCards: [],
    failedCards: [],
    cardStates: new Map(),
    counts: { answered: 0, pass: 0, fail: 0, relearned: 0, skippedRelearn: 0, productionDone: 0, productionShaky: 0 },
    submitting: false,
    submitError: null,
    refillTriggered: false,
    refillAtMountDone: false,
    productionSkipped: false,
    timer: { startedAt: Date.now(), pausedMs: 0, pausedAt: null, paused: false, manualPause: false },
    finalized: false,
    left: false,
  };

  function getCardState(card) {
    let cs = state.cardStates.get(card.wordId);
    if (!cs) {
      cs = { failedAny: false, recorded: false, result: null, productionShaky: false, showAnswer: false, autoPlayed: new Set() };
      state.cardStates.set(card.wordId, cs);
    }
    return cs;
  }

  function currentCard() {
    return state.queue[state.pos];
  }

  function stepsFor(card) {
    if (state.phase === 'production') {
      const production = state.session.schemas.production.length ? state.session.schemas.production : FALLBACK_PRODUCTION;
      return production;
    }
    return state.reviewSteps === 4 ? FOUR_STEP_REVIEW : TWO_STEP_REVIEW;
  }

  function currentStep() {
    const card = currentCard();
    const cs = card ? getCardState(card) : null;
    if (cs?.showAnswer) return ANSWER_STEP;
    const steps = stepsFor(card);
    return steps[Math.min(state.stepIndex, steps.length - 1)] || {};
  }

  // ---- 3. Timer ----------------------------------------------------------------------
  function elapsedSeconds() {
    const t = state.timer;
    const now = Date.now();
    let ms = now - t.startedAt - t.pausedMs;
    if (t.paused && t.pausedAt != null) ms -= now - t.pausedAt;
    return Math.max(0, ms / 1000);
  }

  function updateTimerDom() {
    const el = container.querySelector('.timer__value');
    if (el) el.textContent = fmtSeconds(elapsedSeconds());
  }

  function paintPauseDom() {
    const t = state.timer;
    const overlay = container.querySelector('#study-pause');
    if (overlay) {
      overlay.classList.toggle('is-visible', t.paused);
      overlay.setAttribute('aria-hidden', String(!t.paused));
      overlay.inert = !t.paused;
    }
    const btn = container.querySelector('[data-action="pause"]');
    if (btn) {
      btn.innerHTML = icon(t.paused ? 'play' : 'pause', 20);
      btn.setAttribute('aria-label', t.paused ? 'Resume timer' : 'Pause timer');
    }
    container.querySelector('.study')?.classList.toggle('is-paused', t.paused);
  }

  function pauseTimer(manual) {
    const t = state.timer;
    if (t.paused) {
      if (manual) t.manualPause = true;
      return;
    }
    t.paused = true;
    t.pausedAt = Date.now();
    t.manualPause = Boolean(manual);
    updateTimerDom();
    paintPauseDom();
  }

  function resumeTimer(forceManual) {
    const t = state.timer;
    if (!t.paused) return;
    if (!forceManual && t.manualPause) return;
    t.pausedMs += Date.now() - t.pausedAt;
    t.pausedAt = null;
    t.paused = false;
    if (forceManual) t.manualPause = false;
    updateTimerDom();
    paintPauseDom();
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') pauseTimer(false);
    else resumeTimer(false);
  }
  function onWindowBlur() {
    if (!quitModalOpen) pauseTimer(false);
  }
  function onWindowFocus() {
    resumeTimer(false);
  }

  function onBeforeUnload(e) {
    if (state && state.phase !== 'done' && !state.left && !state.finalized) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
    return undefined;
  }

  // ---- 4. Finalisation / leaving ------------------------------------------------------
  async function finalizeSession() {
    if (!state || state.finalized) return;
    state.finalized = true;
    try {
      await api.completeSession(state.session.sessionId, round(elapsedSeconds(), 3));
    } catch {
      /* local close only; a failure here does not lose recorded attempts */
    }
  }

  function requestGuard() {
    ctx.setGuard((nextRoute) => new Promise((resolve) => {
      if (!state || state.phase === 'done' || state.left) {
        resolve(true);
        return;
      }
      openQuitModal(() => resolve(true), () => resolve(false));
    }));
  }

  function openQuitModal(onConfirm, onCancel) {
    if (quitModalOpen) {
      // A dialog is already asking; treat this second request as "stay".
      if (onCancel) onCancel();
      return;
    }
    quitModalOpen = true;
    const attempted = state.counts.answered;
    const hasSession = Boolean(state.session?.sessionId);
    confirmDialog({
      title: 'End this session?',
      message: attempted > 0
        ? `${attempted} recorded answer${attempted === 1 ? '' : 's'} will stay saved. Remaining cards will not be answered.`
        : 'No answers have been recorded yet.',
      confirmLabel: 'End session',
      cancelLabel: 'Keep studying',
      danger: true,
    }).then((ok) => {
      quitModalOpen = false;
      if (ok) onConfirm();
      else onCancel();
    });
  }

  async function leaveTo(hash) {
    state.left = true;
    pauseTimer(false);
    await finalizeSession();
    ctx.releaseGuard();
    ctx.navigate(hash);
  }

  function requestQuit() {
    if (!state || state.phase === 'done') return;
    openQuitModal(() => { leaveTo('#/home'); }, () => {});
  }

  // ---- 5. Audio -----------------------------------------------------------------------
  async function playCardWord(card, quiet = false) {
    try {
      await playWord(api, { wordId: card.wordId, text: card.simplified, url: card.wordAudioUrl });
    } catch (err) {
      if (!quiet) toast(err.message || 'Audio is not available for this word.', { type: 'error' });
    }
  }

  async function playCardSentence(card, quiet = false) {
    const s = card.sentence;
    if (!s) return;
    try {
      await playSentence(api, { sentenceId: s.id, text: s.simplified, url: card.sentenceAudioUrl || s.audioUrl });
    } catch (err) {
      if (!quiet) toast(err.message || 'Sentence audio is not available.', { type: 'error' });
    }
  }

  // ---- 6. Flow --------------------------------------------------------------------------
  function startPhase(phase, queue) {
    state.phase = phase;
    state.queue = queue;
    state.pos = 0;
    state.stepIndex = 0;
    state.submitError = null;
    for (const card of queue) {
      const cs = getCardState(card);
      cs.showAnswer = false;
      cs.autoPlayed = new Set();
    }
    renderStudy();
    maybeAutoPlay();
  }

  function advanceAfterCard() {
    state.pos += 1;
    state.stepIndex = 0;
    state.submitError = null;
    if (state.pos >= state.queue.length) {
      if (state.phase === 'review') {
        if (state.failedCards.length) {
          startPhase('relearn', [...state.failedCards]);
          return;
        }
        startProductionOrDone();
        return;
      }
      if (state.phase === 'relearn') {
        startProductionOrDone();
        return;
      }
      if (state.phase === 'production') {
        showDone();
        return;
      }
    }
    renderStudy();
    maybeAutoPlay();
  }

  function startProductionOrDone() {
    const allCards = [...state.mainCards];
    if (state.session.training.trainProduction && state.session.schemas.production.length > 0 && allCards.length && !state.productionSkipped) {
      startPhase('production', allCards);
    } else {
      showDone();
    }
  }

  function skipRelearn() {
    if (state.phase !== 'relearn') return;
    state.counts.skippedRelearn += state.queue.length;
    startProductionOrDone();
  }

  function skipProduction() {
    if (state.phase !== 'production') return;
    state.productionSkipped = true;
    showDone();
  }

  async function completeCard() {
    if (!state || state.submitting) return;
    const card = currentCard();
    const cs = getCardState(card);

    if (state.phase !== 'review') {
      if (state.phase === 'relearn') state.counts.relearned += 1;
      if (state.phase === 'production') {
        state.counts.productionDone += 1;
        if (cs.productionShaky) state.counts.productionShaky += 1;
      }
      advanceAfterCard();
      return;
    }

    // Review phase: one attempt per word, decided locally.
    const result = cs.failedAny ? 'fail' : 'pass';
    if (cs.recorded) {
      advanceAfterCard();
      return;
    }
    state.submitting = true;
    state.submitError = null;
    renderStudy();
    const elapsed = round(elapsedSeconds(), 3);
    try {
      await api.submitAttempt(state.session.sessionId, { wordId: card.wordId, result, elapsedStudyTime: elapsed });
    } catch (err) {
      if (disposed || !ctx.alive()) return;
      state.submitting = false;
      state.submitError = err;
      renderStudy();
      return;
    }
    if (disposed || !ctx.alive()) return;
    state.submitting = false;
    cs.recorded = true;
    cs.result = result;
    state.counts.answered += 1;
    if (result === 'pass') state.counts.pass += 1;
    else {
      state.counts.fail += 1;
      state.failedCards.push(card);
    }
    state.mainCards.push(card);

    // Mirror the observed refill trigger: when fewer than 3 cards remain, call load_cards once more.
    const remaining = state.queue.length - (state.pos + 1);
    if (!state.refillTriggered && remaining < 3) {
      state.refillTriggered = true;
      try {
        const res = await api.loadCards(state.session.sessionId, []);
        const extra = (res?.cards || []).filter((c) => c && c.wordId && c.simplified);
        if (extra.length && !disposed) {
          for (const c of extra) {
            state.session.cards.push(c);
            state.queue.push(c);
          }
        }
      } catch {
        /* refill is best-effort; the current session continues with cards already loaded */
      }
    }
    if (disposed || !ctx.alive()) return;
    advanceAfterCard();
  }

  function decide(kind) {
    if (!state || state.submitting || state.phase === 'done') return;
    if (state.timer.paused && !state.timer.manualPause) resumeTimer(false);
    const card = currentCard();
    const cs = getCardState(card);
    const steps = stepsFor(card);
    const step = currentStep();
    const labels = decisionLabels(step);

    if (!labels) {
      if (kind !== 'next' && kind !== 'positive' && kind !== 'got-it') return;
      if (cs.showAnswer || step.answerOnly) {
        completeCard();
        return;
      }
      if (state.stepIndex + 1 < steps.length) {
        state.stepIndex += 1;
        renderStudy();
        maybeAutoPlay();
      } else {
        completeCard();
      }
      return;
    }

    if (kind !== 'negative' && kind !== 'positive') return;
    if (kind === 'negative') {
      // A "no" goes straight to the answer with only an "I got it" button.
      if (state.phase === 'production') cs.productionShaky = true;
      else cs.failedAny = true;
      cs.showAnswer = true;
      renderStudy();
      return;
    }
    if (state.stepIndex + 1 < steps.length) {
      state.stepIndex += 1;
      renderStudy();
      maybeAutoPlay();
    } else {
      completeCard();
    }
  }

  function maybeAutoPlay() {
    if (!state || state.timer.paused) return;
    const card = currentCard();
    if (!card) return;
    const step = currentStep();
    const display = state.session.display || {};
    const cs = getCardState(card);
    if (step.word_audio && display.userAutoPlay !== false) {
      const key = `${state.phase}:${state.stepIndex}`;
      if (!cs.autoPlayed.has(key)) {
        cs.autoPlayed.add(key);
        playCardWord(card, true);
      }
    }
  }

  // ---- 7. Rendering helpers ---------------------------------------------------------------
  function phaseLabel() {
    if (state.phase === 'relearn') return 'Practice';
    if (state.phase === 'production') return 'Production';
    return 'Review';
  }

  function decisionLabels(step) {
    if (step.answerOnly) return null;
    if (step.decision) return step.decision;
    if (step.q_do_you_know_confirm) return { negative: 'Still shaky', positive: 'I knew it' };
    if (step.r_no_think_so) return { negative: 'Not yet', positive: 'Think so' };
    if (step.q_do_you_know) return { negative: 'No', positive: 'Yes' };
    if (step.r_no_yes) return { negative: 'Missed it', positive: 'Got it' };
    return null;
  }

  function promptText(step) {
    if (step.prompt !== undefined) return { title: step.prompt, sub: '' };
    if (step.q_pinyin_from_english) return { title: 'Recall the pinyin', sub: '' };
    if (step.r_no_think_so) return { title: 'Do you think you know it?', sub: '' };
    if (step.q_do_you_know || step.q_do_you_know_confirm || step.r_no_yes) return { title: 'Did you know it?', sub: '' };
    return { title: '', sub: '' };
  }

  function stepBadgeText(card) {
    if (state.phase === 'relearn') return 'Practice';
    if (state.phase === 'production') return 'Production';
    if (card.type === 'new') return 'New word';
    return 'Due';
  }

  function segmentsHtml() {
    const cards = state.queue;
    return cards.map((card, i) => {
      const cs = getCardState(card);
      let cls = 'seg';
      if (i < state.pos) {
        if (state.phase === 'review') cls += cs.failedAny ? ' seg--fail' : ' seg--pass';
        else cls += ' seg--done';
      } else if (i === state.pos) cls += ' seg--current';
      else if (state.phase === 'review' && cs.recorded) cls += cs.failedAny ? ' seg--fail' : ' seg--pass';
      return `<span class="${cls}"></span>`;
    }).join('');
  }

  function cardInnerHtml(card, step, cs) {
    const display = state.session.display || {};
    const useTraditional = display.characterSet === 'traditional' || (display.characterSet !== 'simplified' && display.primaryScript === 'traditional');
    const mainHanzi = useTraditional ? (card.traditional || card.simplified) : card.simplified;
    const altHanzi = useTraditional ? card.simplified : card.traditional;
    const pinyin = useTraditional ? (card.opinyin || card.epinyin) : (card.epinyin || card.opinyin);
    const tones = useTraditional ? (card.otones || card.etones) : (card.etones || card.otones);
    const prompt = promptText(step);
    const defs = card.definitions || [];
    const sentence = card.sentence;
    const sentTrad = useTraditional;
    const sentCn = sentence ? (sentTrad ? (sentence.traditional || sentence.simplified) : sentence.simplified) : '';
    const showPinyin = Boolean(step.pinyin);
    const showHanzi = Boolean(step.character) || state.phase === 'production';
    const showWordAudio = Boolean(step.word_audio) || (state.phase === 'relearn' && showPinyin);
    const labels = decisionLabels(step);

    let html = '';
    if (card.hard && display.highlightHard !== false) {
      html += `<div class="study-card__flags"><span class="badge badge--hard">${icon('flame', 13)} Hard word</span></div>`;
    }
    if (showHanzi) {
      html += `<div class="study-card__hanzi-wrap ${showPinyin || step.english ? '' : 'study-card__hanzi-wrap--center'}">
        <div class="study-card__hanzi" lang="zh">${esc(mainHanzi)}</div>
        ${altHanzi && altHanzi !== mainHanzi ? `<div class="study-card__alt-hanzi" lang="zh">${esc(altHanzi)}</div>` : ''}
      </div>`;
    }
    if (showPinyin) {
      html += `<div class="study-card__pinyin">${pinyinHtmlLocal(pinyin, tones, display.coloredPinyin, display.customToneColors)}</div>`;
    }
    if (showWordAudio) {
      html += `<div class="study-card__audio-row">
        <button type="button" class="btn btn--audio" data-action="play-word">${icon('volume', 19)}<span>Word audio</span></button>
      </div>`;
    }
    if (prompt.title) {
      html += `<div class="study-card__prompt"><h2>${esc(prompt.title)}</h2>${prompt.sub ? `<p>${esc(prompt.sub)}</p>` : ''}</div>`;
    }
    if (step.english) {
      html += `<div class="study-card__answer">
        <ul class="study-card__defs">
          ${defs.length ? defs.map((d, i) => `<li class="${i === 0 ? 'is-primary' : ''}">${esc(d.text)}</li>`).join('') : '<li class="is-primary">No definition</li>'}
        </ul>
        ${card.properNouns?.length ? `<div class="study-card__proper">${esc(card.properNouns.join(', '))}</div>` : ''}
      </div>`;
    }
    if (step.sentence && sentence) {
      const showCn = step.sentence_cn !== false;
      const showEn = step.sentence_en !== false;
      html += `<div class="study-card__sentence">
        ${showCn ? `<div class="study-card__sentence-cn" lang="zh">${esc(sentCn)}</div>` : ''}
        ${sentence.pinyin ? `<div class="study-card__sentence-pinyin">${esc(sentence.pinyin)}</div>` : ''}
        ${showEn && sentence.english ? `<div class="study-card__sentence-en">${esc(sentence.english)}</div>` : ''}
        <button type="button" class="btn btn--audio btn--sm study-card__sentence-audio" data-action="play-sentence">${icon('volume', 16)}<span>Sentence audio</span></button>
      </div>`;
    }
    if (step.note && card.note) {
      html += `<div class="study-card__note">${icon('book', 15)} <span>${esc(card.note)}</span></div>`;
    }
    return { html, labels, hasDecision: Boolean(labels), showHanzi };
  }

  function pinyinHtmlLocal(pinyin, tones, colored, customColors) {
    const text = String(pinyin || '');
    if (!text) return '';
    if (!colored) return `<span class="pinyin">${esc(text)}</span>`;
    const palette = { 1: '#ff5c5c', 2: '#39c46d', 3: '#5b8dff', 4: '#c17bff', 5: '#9aa4b2', ...(customColors || {}) };
    const syllables = text.split(/\s+/);
    const digits = String(tones || '').split('');
    return `<span class="pinyin pinyin--colored">${syllables.map((syl, i) => {
      if (!syl) return '';
      const tone = digits[i] && palette[digits[i]] ? digits[i] : '5';
      return `<span class="pinyin-syl" style="color:${esc(palette[tone])}">${esc(syl)}</span>`;
    }).join(' ')}</span>`;
  }

  function phaseBannerHtml() {
    if (state.phase === 'relearn') {
      return `<div class="phase-banner phase-banner--relearn">
        <div class="phase-banner__text">${icon('rotate', 18)} <span><strong>Practice.</strong> Review the words you missed.</span></div>
        <button type="button" class="btn btn--ghost btn--sm" data-action="skip-relearn">Skip</button>
      </div>`;
    }
    if (state.phase === 'production') {
      return `<div class="phase-banner phase-banner--production">
        <div class="phase-banner__text">${icon('headphones', 18)} <span><strong>Production.</strong> Recall the pinyin from the meaning.</span></div>
        <button type="button" class="btn btn--ghost btn--sm" data-action="skip-production">Skip</button>
      </div>`;
    }
    return '';
  }

  function renderStudy() {
    if (!state || disposed) return;
    const card = currentCard();
    if (!card) return;
    const cs = getCardState(card);
    const steps = stepsFor(card);
    const step = currentStep();
    const content = cardInnerHtml(card, step, cs);
    const t = state.timer;
    const paused = t.paused;
    const posLabel = `${Math.min(state.pos + 1, state.queue.length)} / ${state.queue.length}`;
    const isAnswerView = Boolean(cs.showAnswer || step.answerOnly);
    const stepLabel = isAnswerView ? 'Answer' : `Step ${Math.min(state.stepIndex + 1, steps.length)} of ${steps.length}`;
    const display = state.session.display || {};
    const reduce = prefersReducedMotion();

    stopAudio();

    let actionsHtml = '';
    if (state.submitError) {
      actionsHtml = `<div class="study-submit-error" role="alert">
        <div class="study-submit-error__head">${icon('alert', 20)} <strong>Answer not recorded</strong></div>
        <p>${esc(friendlyErrorMessage(state.submitError))}</p>
        <p class="study-submit-error__hint">Nothing is retried automatically. Retry only if you are sure it was not saved.</p>
        <div class="btn-row">
          <button type="button" class="btn btn--primary" data-action="retry-submit">${icon('refresh', 18)} Retry</button>
          <button type="button" class="btn btn--ghost" data-action="quit">End session</button>
        </div>
        ${isAuthError(state.submitError) ? '<p class="study-submit-error__hint">Your session may have expired. Reconnect in Settings.</p>' : ''}
      </div>`;
    } else if (state.submitting) {
      actionsHtml = `<div class="study-saving" role="status"><span class="spinner spinner--sm"></span> Recording answer…</div>`;
    } else if (content.hasDecision) {
      actionsHtml = `<div class="study-card__actions" id="study-actions">
          <button type="button" class="btn btn--decision btn--decision-neg" data-decision="negative">
            <span class="key-hint">1</span><span>${esc(content.labels.negative)}</span>
          </button>
          <button type="button" class="btn btn--decision btn--decision-pos" data-decision="positive">
            <span>${esc(content.labels.positive)}</span><span class="key-hint">2</span>
          </button>
        </div>`;
    } else if (isAnswerView) {
      actionsHtml = `<div class="study-card__actions" id="study-actions">
          <button type="button" class="btn btn--primary btn--decision btn--decision-single" data-decision="got-it">
            <span>I got it</span><span class="key-hint">↵</span>
          </button>
        </div>`;
    } else {
      actionsHtml = `<div class="study-card__actions" id="study-actions">
          <button type="button" class="btn btn--primary btn--decision btn--decision-single" data-decision="next">
            <span>Continue</span><span class="key-hint">↵</span>
          </button>
        </div>`;
    }

    container.innerHTML = `
      <div class="study ${paused ? 'is-paused' : ''}" data-phase="${esc(state.phase)}">
        <header class="study__top">
          <button type="button" class="btn btn--icon btn--ghost" data-action="quit" aria-label="End session">${icon('x', 22)}</button>
          <div class="study__top-mid">
            <div class="study__phase">${esc(phaseLabel())}</div>
            <div class="study__progress-text">${esc(posLabel)}</div>
          </div>
          <div class="study__top-right">
            <span class="timer" aria-label="Elapsed study time"><span class="timer__icon">${icon('clock', 16)}</span><span class="timer__value">${esc(fmtSeconds(elapsedSeconds()))}</span></span>
            <button type="button" class="btn btn--icon btn--ghost" data-action="pause" aria-label="${paused ? 'Resume timer' : 'Pause timer'}">${icon(paused ? 'play' : 'pause', 20)}</button>
          </div>
        </header>
        <div class="study__bars" role="progressbar" aria-label="Session progress" aria-valuemin="0" aria-valuemax="${state.queue.length}" aria-valuenow="${Math.min(state.pos, state.queue.length)}">
          ${segmentsHtml()}
        </div>
        <main class="study__body">
          ${phaseBannerHtml()}
          <article class="study-card ${reduce ? '' : 'study-card--enter'} ${!content.showHanzi ? 'study-card--no-hanzi' : ''}" aria-live="polite">
            <div class="study-card__topline">
              <span class="study-card__badge">${esc(stepBadgeText(card))}</span>
              <span class="study-card__step">${esc(stepLabel)}</span>
            </div>
            <div class="study-card__content">${content.html}</div>
          </article>
          <div class="study__dock">
            ${actionsHtml}
            <div class="study__footer">
              ${content.hasDecision
                ? `<span class="kbd-hint"><kbd>1</kbd>/<kbd>←</kbd> ${esc(content.labels.negative)}</span>
                   <span class="kbd-hint"><kbd>2</kbd>/<kbd>→</kbd> ${esc(content.labels.positive)}</span>`
                : `<span class="kbd-hint"><kbd>Enter</kbd> ${isAnswerView ? 'I got it' : 'Continue'}</span>`}
              <span class="kbd-hint"><kbd>Esc</kbd> End session</span>
            </div>
          </div>
        </main>
        <div class="pause-overlay" id="study-pause" aria-hidden="true" ${paused ? '' : 'inert'}>
          <div class="pause-overlay__card">
            <div class="pause-overlay__icon">${icon('pause', 28)}</div>
            <h2>Paused</h2>
            <p>Your timer is stopped.</p>
            <button type="button" class="btn btn--primary btn--lg" data-action="resume">${icon('play', 18)} Resume</button>
          </div>
        </div>
      </div>`;

    // listeners for this render
    container.querySelector('[data-action="quit"]')?.addEventListener('click', requestQuit);
    container.querySelector('[data-action="pause"]')?.addEventListener('click', () => {
      if (state.timer.paused) resumeTimer(true);
      else pauseTimer(true);
    });
    container.querySelector('[data-action="resume"]')?.addEventListener('click', () => resumeTimer(true));
    container.querySelector('[data-action="skip-relearn"]')?.addEventListener('click', skipRelearn);
    container.querySelector('[data-action="skip-production"]')?.addEventListener('click', skipProduction);
    container.querySelector('[data-action="play-word"]')?.addEventListener('click', () => playCardWord(card));
    container.querySelector('[data-action="play-sentence"]')?.addEventListener('click', () => playCardSentence(card));
    container.querySelector('[data-action="retry-submit"]')?.addEventListener('click', () => completeCard());
    container.querySelectorAll('[data-decision]').forEach((btn) => {
      btn.addEventListener('click', () => decide(btn.dataset.decision));
    });
    container.querySelector('.study-card__hanzi')?.addEventListener('click', () => {
      if (state.phase === 'relearn') playCardWord(card, true);
    });
  }

  // ---- 8. Done / empty screens ------------------------------------------------------------
  function renderDone() {
    if (!state || disposed) return;
    state.phase = 'done';
    ctx.releaseGuard();
    stopAudio();
    const elapsed = elapsedSeconds();
    if (tickHandle) { clearInterval(tickHandle); tickHandle = null; }
    const counts = state.counts;
    const total = counts.answered;
    const dueBefore = state.session.numWeakMemories;
    finalizeSession();
    ctx.setDue?.(Math.max(0, dueBefore - total));

    container.innerHTML = `
      <div class="study-done">
        <div class="study-done__card">
          <div class="study-done__mark">${icon('check', 38)}</div>
          <h1 class="study-done__title">Session complete</h1>
          <p class="study-done__sub">${total > 0 ? `${total} answer${total === 1 ? '' : 's'} recorded.` : 'No answers were recorded.'}</p>
          <div class="study-done__stats">
            <div class="done-stat done-stat--pass"><span class="done-stat__value">${fmtInt(counts.pass)}</span><span class="done-stat__label">Passed</span></div>
            <div class="done-stat done-stat--fail"><span class="done-stat__value">${fmtInt(counts.fail)}</span><span class="done-stat__label">Missed</span></div>
            <div class="done-stat"><span class="done-stat__value">${esc(fmtSeconds(elapsed))}</span><span class="done-stat__label">Study time</span></div>
            <div class="done-stat"><span class="done-stat__value">${fmtInt(counts.relearned)}</span><span class="done-stat__label">Practiced</span></div>
          </div>
          ${counts.productionDone ? `<p class="study-done__note">${icon('headphones', 16)} Production: ${fmtInt(counts.productionDone)} card${counts.productionDone === 1 ? '' : 's'}${counts.productionShaky ? ` · ${fmtInt(counts.productionShaky)} shaky` : ''}.</p>` : ''}
          <div class="study-done__actions">
            <button type="button" class="btn btn--primary btn--lg" data-action="home">${icon('home', 18)} Back home</button>
            <a class="btn btn--ghost btn--lg" href="#/words">${icon('book', 18)} Browse words</a>
            <a class="btn btn--ghost btn--lg" href="#/progress">${icon('chart', 18)} View progress</a>
          </div>
        </div>
      </div>`;

    container.querySelector('[data-action="home"]')?.addEventListener('click', () => {
      state.left = true;
      ctx.releaseGuard();
      ctx.navigate('#/home');
    });
    container.querySelector('a[href="#/words"]')?.addEventListener('click', () => { state.left = true; ctx.releaseGuard(); });
    container.querySelector('a[href="#/progress"]')?.addEventListener('click', () => { state.left = true; ctx.releaseGuard(); });

    api.getDueSummary().then((d) => {
      if (disposed) return;
      ctx.setDue?.(d.dueNow);
    }).catch(() => {});
  }

  function showDone() {
    renderDone();
  }

  // ---- 9. Wiring -----------------------------------------------------------------------------
  renderStudy();
  maybeAutoPlay();
  requestGuard();

  tickHandle = setInterval(() => {
    if (state && !state.left) updateTimerDom();
  }, 250);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('beforeunload', onBeforeUnload);

  function onKeyDown(e) {
    if (!state || disposed || state.phase === 'done') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('#modal-root .modal-backdrop')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      requestQuit();
      return;
    }
    if (state.timer.paused) {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        resumeTimer(true);
      }
      return;
    }
    if (state.submitting) return;
    const card = currentCard();
    const cs = card ? getCardState(card) : null;
    const step = currentStep();
    const labels = decisionLabels(step);
    if (labels) {
      if (e.key === '1' || e.key === 'ArrowLeft') {
        e.preventDefault();
        decide('negative');
      } else if (e.key === '2' || e.key === 'ArrowRight') {
        e.preventDefault();
        decide('positive');
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      decide(cs?.showAnswer || step.answerOnly ? 'got-it' : 'next');
    }
    if (e.key.toLowerCase() === 'p') {
      e.preventDefault();
      pauseTimer(true);
    }
  }

  // Mount-time load_cards call — mirrors the browser bundle call at mount (once).
  if (!state.refillAtMountDone) {
    state.refillAtMountDone = true;
    Promise.resolve().then(async () => {
      try {
        const res = await api.loadCards(state.session.sessionId, []);
        const extra = (res?.cards || []).filter((c) => c && c.wordId && c.simplified);
        if (extra.length && !disposed && ctx.alive() && state && state.phase === 'review') {
          for (const c of extra) {
            state.session.cards.push(c);
            state.queue.push(c);
          }
          if (state.pos < state.queue.length) {
            updateTimerDom();
            // Only repaint the progress bars so the user's current card is not disturbed.
            const bars = container.querySelector('.study__bars');
            if (bars) bars.innerHTML = segmentsHtml();
          }
        }
      } catch {
        /* the mount-time refill call is best-effort; the session proceeds with the initial cards */
      }
    });
  }
}

/* ------------------------------------------------------------------ */
/* Pre-session screens (kept outside the state machine)               */
/* ------------------------------------------------------------------ */

function renderStartError(container, ctx, err, onRetry) {
  const pendingReview = err?.code === 'not_supported_pending_review';
  container.innerHTML = `<div class="study-endpage">
    <div class="study-endpage__card">
      <div class="study-endpage__icon">${icon(pendingReview ? 'info' : 'alert', 30)}</div>
      <h1>${pendingReview ? 'Newer study flow not supported' : 'Could not start a session'}</h1>
      <p>${pendingReview
        ? 'This Hack Chinese account uses a newer study flow that this companion does not support yet.'
        : 'The session could not be created. Nothing was retried automatically.'}</p>
      ${pendingReview ? '' : errorPanelHtml(err, { retry: false })}
      <div class="btn-row">
        ${pendingReview ? '' : `<button type="button" class="btn btn--primary" data-action="retry-start">${icon('refresh', 18)} Try again</button>`}
        <button type="button" class="btn btn--ghost" data-action="go-home">${icon('home', 18)} Back home</button>
      </div>
    </div>
  </div>`;
  container.querySelector('[data-action="retry-start"]')?.addEventListener('click', onRetry);
  container.querySelector('[data-action="go-home"]')?.addEventListener('click', () => ctx.navigate('#/home'));
}

function renderUnsupportedFlow(container, ctx, session, api) {
  ctx.releaseGuard?.();
  if (session?.sessionId) api.completeSession(session.sessionId, 0).catch(() => {});
  container.innerHTML = `<div class="study-endpage">
    <div class="study-endpage__card">
      <div class="study-endpage__icon">${icon('info', 30)}</div>
      <h1>Newer study flow not supported</h1>
      <p>This Hack Chinese account uses a newer study flow that this companion does not support yet.</p>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" data-action="go-home">${icon('home', 18)} Back home</button>
      </div>
    </div>
  </div>`;
  container.querySelector('[data-action="go-home"]')?.addEventListener('click', () => ctx.navigate('#/home'));
}

function renderEmptySession(container, ctx, session, words, isDemo) {
  container.innerHTML = `<div class="study-endpage">
    <div class="study-endpage__card">
      <div class="study-endpage__icon">${icon('check', 30)}</div>
      <h1>No cards to review</h1>
      <p>${isDemo ? 'Nothing is due in the demo right now.' : 'Nothing is due right now.'}</p>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" data-action="go-home">${icon('home', 18)} Back home</button>
        <a class="btn btn--ghost" href="#/progress">${icon('chart', 18)} Progress</a>
      </div>
    </div>
  </div>`;
  container.querySelector('[data-action="go-home"]')?.addEventListener('click', () => ctx.navigate('#/home'));
}
