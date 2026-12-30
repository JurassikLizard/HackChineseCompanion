// Welcome / connect screen. Shown before onboarding and reachable from Settings.

import { esc } from '../util.js';
import { icon, brandMark } from '../icons.js';
import { getSettings, updateSettings } from '../store.js';
import { testConnection, loginToAdapter } from '../api.js';
import { friendlyErrorMessage } from '../errors.js';
import { toast } from '../ui.js';

export function render(container, ctx) {
  const settings = getSettings();
  container.innerHTML = `
    <div class="welcome">
      <div class="hero-sky__clouds" aria-hidden="true"></div>
      <div class="hero-sky__grid" aria-hidden="true"></div>
      <header class="welcome__top">
        <span class="welcome__wordmark">${brandMark(28)}<span>HC Companion</span></span>
        <span class="welcome__badge">Unofficial</span>
      </header>

      <section class="welcome__hero">
        <p class="welcome__hanzi" lang="zh">学而时习之</p>
        <h1 class="welcome__title">Review Chinese.</h1>
        <p class="welcome__lead">Due reviews, vocabulary, lists and progress — offline-ready.</p>
      </section>

      <section class="welcome__panel" aria-label="Choose how to run the app">
        <div class="mode-grid">
          <article class="mode-card">
            <h2 class="mode-card__title">Try the demo</h2>
            <p class="mode-card__text">Sample vocabulary and history, stored on this device.</p>
            <div class="mode-card__preview" aria-hidden="true">
              <span class="mode-card__hanzi" lang="zh">你好</span>
              <span class="mode-card__pinyin">nǐ hǎo</span>
              <span class="mode-card__gloss">hello</span>
            </div>
            <button type="button" class="btn btn--primary btn--lg btn--block" data-action="demo">
              ${icon('play', 18)} Try the demo
            </button>
          </article>

          <article class="mode-card">
            <h2 class="mode-card__title">Connect your adapter</h2>
            <p class="mode-card__text">Use your own adapter. Your Hack Chinese password goes to the adapter and is never stored in this app.</p>
            <form class="form" id="connect-form" novalidate>
              <label class="field">
                <span class="field__label">Adapter URL</span>
                <input class="input" type="url" inputmode="url" name="baseUrl" id="baseUrl" autocomplete="off" spellcheck="false"
                  placeholder="https://your-adapter.example/api/v1" value="${esc(settings.baseUrl || '/api/v1')}" required>
              </label>
              <label class="field">
                <span class="field__label">Hack Chinese email</span>
                <input class="input" type="email" name="email" id="email" autocomplete="username" spellcheck="false" placeholder="you@example.com">
              </label>
              <label class="field">
                <span class="field__label">Password</span>
                <input class="input" type="password" name="password" id="password" autocomplete="current-password" placeholder="Sent only to your adapter">
              </label>
              <label class="field">
                <span class="field__label">Access token <span class="field__optional">optional</span></span>
                <input class="input" type="password" name="token" id="token" autocomplete="off" spellcheck="false"
                  placeholder="Use this instead of signing in" value="${esc(settings.token || '')}">
              </label>
              <div id="connect-feedback" class="form__feedback" aria-live="polite"></div>
              <div class="form__actions">
                <button type="submit" class="btn btn--soft btn--lg" data-action="connect">
                  ${icon('shield', 18)} Connect
                </button>
              </div>
            </form>
          </article>
        </div>
      </section>

      <p class="footnote welcome__foot">Unofficial. Not affiliated with Hack Chinese. Use only with your own account.</p>
    </div>`;

  const form = container.querySelector('#connect-form');
  const feedback = container.querySelector('#connect-feedback');
  const connectBtn = container.querySelector('[data-action="connect"]');

  container.querySelector('[data-action="demo"]')?.addEventListener('click', () => {
    updateSettings({ mode: 'demo' });
    ctx.navigate('#/home');
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const baseUrl = form.baseUrl.value.trim() || '/api/v1';
    const email = form.email.value.trim();
    const password = form.password.value;
    let token = form.token.value.trim();
    feedback.innerHTML = '';
    feedback.className = 'form__feedback';

    if (!token && (!email || !password)) {
      feedback.className = 'form__feedback form__feedback--error';
      feedback.innerHTML = `<p>${icon('alert', 16)} Enter your Hack Chinese email and password, or an access token.</p>`;
      return;
    }

    connectBtn.disabled = true;
    connectBtn.innerHTML = `<span class="spinner spinner--sm"></span> Connecting…`;
    try {
      if (!token) {
        const loggedIn = await loginToAdapter({ baseUrl, email, password });
        token = loggedIn.token;
      }
      const result = await testConnection({ baseUrl, token });
      updateSettings({ mode: 'live', baseUrl, token });
      toast(`Connected — ${result.dueNow} words due.`, { type: 'success' });
      ctx.navigate('#/home');
    } catch (err) {
      feedback.className = 'form__feedback form__feedback--error';
      feedback.innerHTML = `<p>${icon('alert', 16)} ${esc(friendlyErrorMessage(err))}</p>`;
    } finally {
      connectBtn.disabled = false;
      connectBtn.innerHTML = `${icon('shield', 18)} Connect`;
    }
  });
}
