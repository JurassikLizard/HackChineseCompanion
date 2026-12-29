// Shared UI primitives: toasts, modal dialogs, loading/error states, small HTML builders.

import { esc } from './util.js';
import { icon } from './icons.js';
import { friendlyErrorMessage, isAuthError } from './errors.js';

/* ------------------------------- toasts ------------------------------- */

export function toast(message, { type = 'info', duration = 3400 } = {}) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info';
  el.innerHTML = `<span class="toast__icon">${icon(ic, 18)}</span><span class="toast__msg">${esc(message)}</span>`;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('is-in'));
  const remove = () => {
    el.classList.remove('is-in');
    setTimeout(() => el.remove(), 220);
  };
  setTimeout(remove, duration);
  el.addEventListener('click', remove);
}

/* ------------------------------- modal ------------------------------- */

let openModals = 0;

export function openModal({ title = '', html = '', actions = [], dismissible = true, className = '', onClose = null }) {
  const root = document.getElementById('modal-root');
  if (!root) return { close() {} };
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const titleId = `modal-title-${Date.now()}`;
  backdrop.innerHTML = `
    <div class="modal ${esc(className)}" role="dialog" aria-modal="true" ${title ? `aria-labelledby="${titleId}"` : ''}>
      <div class="modal__head">
        ${title ? `<h2 class="modal__title" id="${titleId}">${esc(title)}</h2>` : '<span></span>'}
        ${dismissible ? `<button class="btn btn--icon btn--ghost modal__close" type="button" aria-label="Close dialog">${icon('x', 20)}</button>` : ''}
      </div>
      <div class="modal__body">${html}</div>
      ${actions.length ? `<div class="modal__actions">${actions.map((a, i) => `<button type="button" class="btn ${a.kind === 'primary' ? 'btn--primary' : a.kind === 'danger' ? 'btn--danger' : 'btn--ghost'}" data-modal-action="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}
    </div>`;
  const previousFocus = document.activeElement;
  let closed = false;

  function close(result) {
    if (closed) return;
    closed = true;
    openModals = Math.max(0, openModals - 1);
    document.removeEventListener('keydown', onKey, true);
    backdrop.classList.remove('is-in');
    setTimeout(() => backdrop.remove(), 180);
    if (onClose) onClose(result);
    if (previousFocus && typeof previousFocus.focus === 'function') {
      try { previousFocus.focus(); } catch { /* ignore */ }
    }
  }

  function onKey(e) {
    if (e.key === 'Escape' && dismissible) {
      e.preventDefault();
      close(false);
    }
    if (e.key === 'Tab') {
      const focusables = Array.from(backdrop.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.disabled && el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  actions.forEach((a, i) => {
    const btn = backdrop.querySelector(`[data-modal-action="${i}"]`);
    btn?.addEventListener('click', async () => {
      if (typeof a.onClick === 'function') {
        const keepOpen = await a.onClick(close);
        if (keepOpen !== true) close(true);
      } else {
        close(true);
      }
    });
  });

  backdrop.querySelector('.modal__close')?.addEventListener('click', () => close(false));
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop && dismissible) close(false);
  });

  root.appendChild(backdrop);
  openModals++;
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => {
    backdrop.classList.add('is-in');
    const preferred = backdrop.querySelector('[data-autofocus]') || backdrop.querySelector('.modal__body button, .modal__body input, .modal__actions .btn--primary, .modal__actions .btn--danger, .modal__close');
    preferred?.focus();
  });
  return { close };
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let decided = false;
    openModal({
      title,
      html: `<p class="modal__text">${esc(message)}</p>`,
      dismissible: true,
      onClose: () => { if (!decided) resolve(false); },
      actions: [
        { label: cancelLabel, kind: 'ghost', onClick: () => { decided = true; resolve(false); } },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => { decided = true; resolve(true); } },
      ],
    });
  });
}

/* --------------------------- loading / errors --------------------------- */

export function loadingHtml(label = 'Loading…') {
  return `<div class="loading-block" role="status" aria-live="polite">
    <span class="spinner" aria-hidden="true"></span>
    <span>${esc(label)}</span>
  </div>`;
}

export function skeletonCards(count = 3) {
  return `<div class="skeleton-stack" aria-hidden="true">${Array.from({ length: count }, () => '<div class="skeleton skeleton--card"></div>').join('')}</div>`;
}

export function errorPanelHtml(err, { retry = true, compact = false } = {}) {
  const auth = isAuthError(err);
  const code = err?.code ? `<span class="error-panel__code">${esc(err.code)}</span>` : '';
  return `<div class="error-panel ${compact ? 'error-panel--compact' : ''}" role="alert">
    <div class="error-panel__icon">${icon('alert', 22)}</div>
    <div class="error-panel__text">
      <div class="error-panel__title">${auth ? 'Connection needs attention' : 'Could not load this data'}</div>
      <p class="error-panel__msg">${esc(friendlyErrorMessage(err))}</p>
      ${code}
    </div>
    <div class="error-panel__actions">
      ${retry ? `<button type="button" class="btn btn--soft btn--sm" data-retry>${icon('refresh', 16)} Retry</button>` : ''}
      ${auth ? `<a class="btn btn--ghost btn--sm" href="#/settings">${icon('settings', 16)} Connection settings</a>` : ''}
    </div>
  </div>`;
}

export function showError(container, err, onRetry) {
  container.innerHTML = errorPanelHtml(err);
  container.querySelector('[data-retry]')?.addEventListener('click', () => onRetry?.());
}

export function errorBannerHtml(err) {
  return `<div class="error-banner" role="alert">${icon('alert', 18)}<span>${esc(friendlyErrorMessage(err))}</span></div>`;
}

/* --------------------------- small HTML builders --------------------------- */

export function statusBadge(status) {
  const s = String(status || 'unstudied').toLowerCase();
  const map = {
    weak: ['Due', 'badge--weak'],
    strong: ['Scheduled', 'badge--strong'],
    unstudied: ['Unstudied', 'badge--unstudied'],
    assumed: ['Assumed', 'badge--muted'],
    memorized: ['Memorized', 'badge--ok'],
    mastered: ['Mastered', 'badge--ok'],
    blocked: ['Blocked', 'badge--hard'],
    snoozed: ['Snoozed', 'badge--muted'],
  };
  const [label, cls] = map[s] || [s, 'badge--muted'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

export function definitionsText(defs, max = 3) {
  const list = Array.isArray(defs) ? defs : [];
  if (!list.length) return '';
  const shown = list.slice(0, max).map((d) => d.text ?? String(d)).join('; ');
  return list.length > max ? `${shown} +${list.length - max}` : shown;
}

export function pinyinHtml(pinyin, tones, opts = {}) {
  const { colored = false, customColors = null } = opts;
  const text = String(pinyin ?? '');
  if (!text) return '';
  if (!colored) return `<span class="pinyin">${esc(text)}</span>`;
  const palette = { 1: '#ff5c5c', 2: '#39c46d', 3: '#5b8dff', 4: '#c17bff', 5: '#9aa4b2', ...(customColors || {}) };
  const syllables = text.split(/\s+/);
  const digits = String(tones ?? '').split('');
  return `<span class="pinyin pinyin--colored">${syllables.map((syl, i) => {
    if (!syl) return '';
    const tone = digits[i] && palette[digits[i]] ? digits[i] : '5';
    return `<span class="pinyin-syl" data-tone="${esc(tone)}" style="color:${esc(palette[tone])}">${esc(syl)}</span>`;
  }).join(' ')}</span>`;
}

export function audioButton(action, label, extraAttrs = '') {
  return `<button type="button" class="btn btn--audio" data-action="${esc(action)}" ${extraAttrs}>${icon('volume', 18)}<span>${esc(label)}</span></button>`;
}

export function closeAllModals() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
  openModals = 0;
}
