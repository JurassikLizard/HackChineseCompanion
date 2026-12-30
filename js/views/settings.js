// Settings: connection, daily reminder, appearance, app/offline, demo data, privacy.

import { esc } from '../util.js';
import { icon, brandMark } from '../icons.js';
import { getDemoAdapter, testConnection } from '../api.js';
import { getSettings, updateSettings, ui, emit } from '../store.js';
import { toast, confirmDialog } from '../ui.js';
import { friendlyErrorMessage } from '../errors.js';
import {
  pushSupported, enableReminders, disableReminders, updateReminder, sendTestReminder, localTimeZone,
} from '../push.js';

const THEMES = [['system', 'System'], ['dark', 'Dark'], ['light', 'Light']];
const REVIEW_STEPS = [[2, '2 steps'], [4, '4 steps']];
const CHARACTER_FONTS = [
  ['kaiti', 'Kaiti'],
  ['songti', 'Songti'],
  ['heiti', 'Heiti'],
  ['yuanti', 'Yuanti'],
  ['fangsong', 'Fangsong'],
];
const PREVIEW_FONTS = {
  kaiti: '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", "DFKai-SB", "Noto Serif CJK SC", "Songti SC", serif',
  songti: '"Songti SC", "STSong", "SimSun", "NSimSun", "Noto Serif CJK SC", "Source Han Serif SC", serif',
  heiti: '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "STHeiti", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif',
  yuanti: '"Yuanti SC", "STYuanti", "YouYuan", "Arial Rounded MT Bold", "Quicksand", "PingFang SC", sans-serif',
  fangsong: '"Fangsong SC", "STFangsong", "FangSong", "FangSong_GB2312", "Noto Serif CJK SC", serif',
};

function reminderStatusText() {
  if (!pushSupported()) return 'Push notifications are not supported in this browser.';
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
    return 'Notifications are blocked in your browser settings.';
  }
  return 'A daily push notification at your chosen local time.';
}

function reminderOptionHtml(id, label, hint, checked) {
  return `<div class="setting-row">
    <div>
      <div class="setting-row__label">${esc(label)}</div>
      <div class="setting-row__hint">${esc(hint)}</div>
    </div>
    <label class="switch">
      <input type="checkbox" id="${esc(id)}" ${checked ? 'checked' : ''}>
      <span class="switch__track" aria-hidden="true"></span>
      <span class="sr-only">${esc(label)}</span>
    </label>
  </div>`;
}

export function render(container, ctx) {
  ctx.setTitle?.('Settings');
  const s = getSettings();
  const isLive = s.mode === 'live';
  const isStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
  const hasController = 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
  const timezone = s.reminderTimezone || localTimeZone();
  const reminderEnabled = Boolean(s.reminderEnabled);
  const reminderTime = s.reminderTime || '20:00';
  const reminderOnlyWhenDue = s.reminderOnlyWhenDue !== false;
  const reminderIncludeStreak = s.reminderIncludeStreak !== false;
  const reminderSkipIfStudied = s.reminderSkipIfStudied !== false;
  const reviewSteps = Number(s.reviewSteps) === 4 ? 4 : 2;
  const characterFont = PREVIEW_FONTS[s.characterFont] ? s.characterFont : 'kaiti';

  container.innerHTML = `
    <div class="page settings-page">
      <div class="page-head">
        <div>
          <p class="eyebrow">Settings</p>
          <h1 class="page-title">Settings</h1>
        </div>
      </div>

      <section class="card card--pad" aria-labelledby="conn-title">
        <div class="section-head">
          <h2 class="section-title" id="conn-title">Connection</h2>
          <span class="badge ${isLive ? 'badge--live' : 'badge--demo'}">${isLive ? 'Live' : 'Demo'}</span>
        </div>
        ${isLive ? `
          <dl class="kv">
            <div><dt>Adapter URL</dt><dd><code>${esc(s.baseUrl || '/api/v1')}</code></dd></div>
            <div><dt>Access token</dt><dd>${s.token ? 'Saved on this device' : 'Not set'}</dd></div>
          </dl>
          <div class="btn-row">
            <button type="button" class="btn btn--soft" data-action="test">${icon('shield', 18)} Test connection</button>
            <a class="btn btn--ghost" href="#/welcome">${icon('external', 18)} Change connection</a>
          </div>
          <div id="test-result" class="form__feedback" aria-live="polite"></div>
        ` : `
          <p class="card-text">You are using demo data stored only in this browser.</p>
          <div class="btn-row">
            <a class="btn btn--soft" href="#/welcome">${icon('shield', 18)} Connect an adapter</a>
          </div>
        `}
      </section>

      <section class="card card--pad" aria-labelledby="reminder-title">
        <div class="section-head">
          <h2 class="section-title" id="reminder-title">Daily reminder</h2>
          <span class="badge ${reminderEnabled ? 'badge--ok' : 'badge--muted'}">${reminderEnabled ? 'On' : 'Off'}</span>
        </div>
        ${isLive ? `
          <div class="setting-row">
            <div>
              <div class="setting-row__label">Streak reminder</div>
              <div class="setting-row__hint" id="reminder-hint">${esc(reminderStatusText())}</div>
            </div>
            <label class="switch">
              <input type="checkbox" id="reminder-enabled" ${reminderEnabled ? 'checked' : ''} ${pushSupported() ? '' : 'disabled'}>
              <span class="switch__track" aria-hidden="true"></span>
              <span class="sr-only">Enable daily reminder</span>
            </label>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-row__label">Reminder time</div>
              <div class="setting-row__hint">Local time · ${esc(timezone)}</div>
            </div>
            <input class="input input--time" type="time" id="reminder-time" value="${esc(reminderTime)}" aria-label="Reminder time">
          </div>
          ${reminderOptionHtml('reminder-only-due', 'Only when words are due', 'Skip the reminder on days when nothing is due.', reminderOnlyWhenDue)}
          ${reminderOptionHtml('reminder-include-streak', 'Include streak count', 'Show your current streak in the notification title.', reminderIncludeStreak)}
          ${reminderOptionHtml('reminder-skip-studied', 'Skip after studying', 'Do not notify on days you have already studied.', reminderSkipIfStudied)}
          <div class="btn-row">
            <button type="button" class="btn btn--soft" data-action="save-reminder">${icon('check', 18)} Save reminder</button>
            <button type="button" class="btn btn--ghost" data-action="test-reminder" ${reminderEnabled ? '' : 'disabled'}>Send test</button>
          </div>
          <div id="reminder-result" class="form__feedback" aria-live="polite"></div>
        ` : `
          <p class="card-text">Daily streak reminders need a live adapter connection, which sends the notifications.</p>
        `}
      </section>

      <section class="card card--pad" aria-labelledby="study-title">
        <div class="section-head">
          <h2 class="section-title" id="study-title">Study</h2>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row__label">Review steps</div>
            <div class="setting-row__hint">2 steps: do you think you know it, then did you know it. 4 steps adds pinyin and meaning checks.</div>
          </div>
          <div class="segmented" role="group" aria-label="Review steps">
            ${REVIEW_STEPS.map(([value, label]) => `<button type="button" class="segmented__btn ${reviewSteps === value ? 'is-active' : ''}" data-review-steps="${value}" aria-pressed="${reviewSteps === value}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row__label">Character font</div>
            <div class="setting-row__hint">Changes the Chinese character font across reviews and vocabulary.</div>
          </div>
          <div class="segmented segmented--wrap" role="group" aria-label="Character font">
            ${CHARACTER_FONTS.map(([value, label]) => `<button type="button" class="segmented__btn ${characterFont === value ? 'is-active' : ''}" data-character-font="${value}" aria-pressed="${characterFont === value}">${label}</button>`).join('')}
          </div>
        </div>
        <div class="character-preview" id="character-preview" style="font-family:${PREVIEW_FONTS[characterFont]}">你好 · 学习中文</div>
      </section>

      <section class="card card--pad" aria-labelledby="appearance-title">
        <div class="section-head">
          <h2 class="section-title" id="appearance-title">Appearance</h2>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row__label">Theme</div>
          </div>
          <div class="segmented" role="group" aria-label="Theme">
            ${THEMES.map(([value, label]) => `<button type="button" class="segmented__btn ${s.theme === value ? 'is-active' : ''}" data-theme-choice="${value}" aria-pressed="${s.theme === value}">${label}</button>`).join('')}
          </div>
        </div>
      </section>

      <section class="card card--pad" aria-labelledby="pwa-title">
        <div class="section-head">
          <h2 class="section-title" id="pwa-title">App &amp; offline</h2>
          <span class="badge ${hasController || isStandalone ? 'badge--ok' : 'badge--muted'}">${isStandalone ? 'Installed' : hasController ? 'Offline-ready' : 'Browser'}</span>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row__label">Install as an app</div>
            <div class="setting-row__hint">Works offline; live data still needs your adapter.</div>
          </div>
          <button type="button" class="btn btn--soft" data-action="install" ${isStandalone ? 'disabled' : ''}>${icon('download', 18)} ${isStandalone ? 'Installed' : 'Install'}</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-row__label">Connection status</div>
            <div class="setting-row__hint" id="online-hint">${navigator.onLine ? 'Online' : 'Offline'}</div>
          </div>
        </div>
      </section>

      <section class="card card--pad" aria-labelledby="demo-title">
        <div class="section-head">
          <h2 class="section-title" id="demo-title">Demo data</h2>
        </div>
        <p class="card-text">Restore the sample vocabulary, history and preferences on this device.</p>
        <div class="btn-row">
          <button type="button" class="btn btn--ghost" data-action="reset-demo">${icon('rotate', 18)} Reset demo data</button>
        </div>
      </section>

      <section class="card card--pad about-card" aria-labelledby="about-title">
        <div class="about-card__brand">${brandMark(40)}<div><div class="about-card__name">HC Companion</div><div class="about-card__ver">Unofficial · not affiliated with Hack Chinese</div></div></div>
        <h2 class="section-title" id="about-title">Data &amp; privacy</h2>
        <p class="card-text small">Connection settings and demo progress live in this browser. Your Hack Chinese cookies stay on your adapter; this app never stores your Hack Chinese password.</p>
        <div class="btn-row">
          <button type="button" class="btn btn--ghost btn--danger-text" data-action="wipe">${icon('trash', 18)} Clear local app data</button>
        </div>
      </section>
    </div>`;

  container.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateSettings({ theme: btn.dataset.themeChoice });
      container.querySelectorAll('[data-theme-choice]').forEach((b) => {
        const active = b.dataset.themeChoice === btn.dataset.themeChoice;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    });
  });

  container.querySelectorAll('[data-review-steps]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const steps = Number(btn.dataset.reviewSteps) === 4 ? 4 : 2;
      updateSettings({ reviewSteps: steps });
      container.querySelectorAll('[data-review-steps]').forEach((b) => {
        const active = Number(b.dataset.reviewSteps) === steps;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    });
  });

  container.querySelectorAll('[data-character-font]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const font = PREVIEW_FONTS[btn.dataset.characterFont] ? btn.dataset.characterFont : 'kaiti';
      updateSettings({ characterFont: font });
      container.querySelectorAll('[data-character-font]').forEach((b) => {
        const active = b.dataset.characterFont === font;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      const preview = container.querySelector('#character-preview');
      if (preview) preview.style.fontFamily = PREVIEW_FONTS[font];
    });
  });

  container.querySelector('[data-action="install"]')?.addEventListener('click', async () => {
    if (!ui.installPrompt) {
      toast('Use your browser menu to install or add to home screen.', { type: 'info', duration: 4000 });
      return;
    }
    try {
      ui.installPrompt.prompt();
      const choice = await ui.installPrompt.userChoice;
      ui.installPrompt = null;
      emit('install');
      if (choice?.outcome === 'accepted') toast('Installing…', { type: 'success' });
    } catch {
      toast('Could not show the install prompt.', { type: 'error' });
    }
  });

  container.querySelector('[data-action="test"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const out = container.querySelector('#test-result');
    out.className = 'form__feedback';
    out.innerHTML = '';
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.innerHTML = `<span class="spinner spinner--sm"></span> Testing…`;
    try {
      const res = await testConnection({ baseUrl: s.baseUrl, token: s.token });
      out.className = 'form__feedback form__feedback--ok';
      out.innerHTML = `<p>${icon('check', 16)} Connected — ${esc(res.dueNow)} words due.</p>`;
    } catch (err) {
      out.className = 'form__feedback form__feedback--error';
      out.innerHTML = `<p>${icon('alert', 16)} ${esc(friendlyErrorMessage(err))}</p>`;
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  });

  /* --------------------------- daily reminder --------------------------- */

  const reminderOut = container.querySelector('#reminder-result');
  const enabledInput = container.querySelector('#reminder-enabled');
  const timeInput = container.querySelector('#reminder-time');
  const onlyDueInput = container.querySelector('#reminder-only-due');
  const includeStreakInput = container.querySelector('#reminder-include-streak');
  const skipStudiedInput = container.querySelector('#reminder-skip-studied');

  function readReminderOptions() {
    return {
      time: timeInput?.value || '20:00',
      timezone,
      onlyWhenDue: onlyDueInput ? onlyDueInput.checked : true,
      includeStreak: includeStreakInput ? includeStreakInput.checked : true,
      skipIfStudied: skipStudiedInput ? skipStudiedInput.checked : true,
    };
  }

  function setReminderBadge(on) {
    const badge = container.querySelector('#reminder-title')?.closest('.section-head')?.querySelector('.badge');
    if (badge) {
      badge.textContent = on ? 'On' : 'Off';
      badge.className = `badge ${on ? 'badge--ok' : 'badge--muted'}`;
    }
    const testBtn = container.querySelector('[data-action="test-reminder"]');
    if (testBtn) testBtn.disabled = !on;
  }

  container.querySelector('[data-action="save-reminder"]')?.addEventListener('click', async (e) => {
    if (!reminderOut || !enabledInput || !timeInput) return;
    const btn = e.currentTarget;
    const enabled = enabledInput.checked;
    const opts = readReminderOptions();
    reminderOut.className = 'form__feedback';
    reminderOut.innerHTML = '';
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.innerHTML = `<span class="spinner spinner--sm"></span> Saving…`;
    try {
      if (enabled) {
        await enableReminders(opts);
        updateSettings({
          reminderEnabled: true,
          reminderTime: opts.time,
          reminderTimezone: timezone,
          reminderOnlyWhenDue: opts.onlyWhenDue,
          reminderIncludeStreak: opts.includeStreak,
          reminderSkipIfStudied: opts.skipIfStudied,
        });
        setReminderBadge(true);
        toast('Daily reminder saved.', { type: 'success' });
      } else {
        await disableReminders();
        updateSettings({
          reminderEnabled: false,
          reminderTime: opts.time,
          reminderOnlyWhenDue: opts.onlyWhenDue,
          reminderIncludeStreak: opts.includeStreak,
          reminderSkipIfStudied: opts.skipIfStudied,
        });
        setReminderBadge(false);
        toast('Daily reminder turned off.', { type: 'success' });
      }
      reminderOut.className = 'form__feedback form__feedback--ok';
      reminderOut.innerHTML = `<p>${icon('check', 16)} ${enabled ? `Reminder set for ${esc(opts.time)} (${esc(timezone)}).` : 'Reminders are off.'}</p>`;
    } catch (err) {
      reminderOut.className = 'form__feedback form__feedback--error';
      reminderOut.innerHTML = `<p>${icon('alert', 16)} ${esc(friendlyErrorMessage(err))}</p>`;
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  });

  // Changing reminder options while reminders are on updates the adapter right away.
  async function syncReminderOptions(message) {
    const opts = readReminderOptions();
    updateSettings({
      reminderTime: opts.time,
      reminderOnlyWhenDue: opts.onlyWhenDue,
      reminderIncludeStreak: opts.includeStreak,
      reminderSkipIfStudied: opts.skipIfStudied,
    });
    if (!enabledInput?.checked) return;
    try {
      await updateReminder({ ...opts, enabled: true });
      if (reminderOut) {
        reminderOut.className = 'form__feedback form__feedback--ok';
        reminderOut.innerHTML = `<p>${icon('check', 16)} ${esc(message)}</p>`;
      }
    } catch (err) {
      if (reminderOut) {
        reminderOut.className = 'form__feedback form__feedback--error';
        reminderOut.innerHTML = `<p>${icon('alert', 16)} ${esc(friendlyErrorMessage(err))}</p>`;
      }
    }
  }

  timeInput?.addEventListener('change', () => syncReminderOptions('Reminder time updated.'));
  [onlyDueInput, includeStreakInput, skipStudiedInput].forEach((input) => {
    input?.addEventListener('change', () => syncReminderOptions('Reminder options updated.'));
  });

  container.querySelector('[data-action="test-reminder"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await sendTestReminder();
      if (res.sent > 0) toast('Test notification sent.', { type: 'success' });
      else {
        const reason = res.results?.find((r) => !r.ok)?.message;
        toast(reason
          ? `The push service rejected the test notification: ${reason}`
          : 'The push service rejected the test notification.', { type: 'error' });
      }
    } catch (err) {
      toast(friendlyErrorMessage(err), { type: 'error' });
    } finally {
      btn.disabled = false;
    }
  });

  /* ----------------------------- demo / wipe ---------------------------- */

  container.querySelector('[data-action="reset-demo"]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Reset demo data?',
      message: 'This restores the demo vocabulary, history and preferences on this device.',
      confirmLabel: 'Reset',
    });
    if (!ok) return;
    await getDemoAdapter().reset();
    toast('Demo data reset.', { type: 'success' });
    ctx.rebuild?.();
  });

  container.querySelector('[data-action="wipe"]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Clear local app data?',
      message: 'This removes saved connection settings, your adapter token and demo progress from this browser.',
      confirmLabel: 'Clear everything',
      danger: true,
    });
    if (!ok) return;
    try { localStorage.removeItem('hc.settings.v1'); } catch { /* ignore */ }
    try { localStorage.removeItem('hc.demo.state.v2'); } catch { /* ignore */ }
    updateSettings({
      mode: null, token: '', baseUrl: '/api/v1', theme: 'system',
      reviewSteps: 2, characterFont: 'kaiti',
      reminderEnabled: false, reminderTime: '20:00', reminderTimezone: '',
      reminderOnlyWhenDue: true, reminderIncludeStreak: true, reminderSkipIfStudied: true,
    });
    location.hash = '#/welcome';
    location.reload();
  });
}
