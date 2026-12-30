// App shell + hash router. Views are plain modules that render into #view.

import { parseHash, qs, fmtInt } from './util.js';
import { icon, brandMark } from './icons.js';
import { getSettings, updateSettings, applyTheme, on, ui, emit } from './store.js';
import { toast, closeAllModals } from './ui.js';
import { stopAudio } from './audio.js';
import { createClient } from './api.js';
import * as welcomeView from './views/welcome.js';
import * as homeView from './views/home.js';
import * as studyView from './views/study.js';
import * as wordsView from './views/words.js';
import * as wordView from './views/word.js';
import * as progressView from './views/progress.js';
import * as listsView from './views/lists.js';
import * as listView from './views/list.js';
import * as settingsView from './views/settings.js';

const app = document.getElementById('app');
const topbar = document.getElementById('topbar');
const tabbar = document.getElementById('tabbar');
const viewEl = document.getElementById('view');

const VIEWS = {
  welcome: welcomeView,
  home: homeView,
  study: studyView,
  words: wordsView,
  word: wordView,
  progress: progressView,
  lists: listsView,
  list: listView,
  settings: settingsView,
};

const TITLES = {
  welcome: 'Welcome',
  home: 'Home',
  study: 'Study',
  words: 'Words',
  word: 'Word',
  progress: 'Progress',
  lists: 'Lists',
  list: 'List',
  settings: 'Settings',
};

const TABS = [
  ['home', 'Home', 'home', ['home']],
  ['words', 'Words', 'book', ['words', 'word']],
  ['progress', 'Progress', 'chart', ['progress']],
  ['lists', 'Lists', 'layers', ['lists', 'list']],
  ['settings', 'Settings', 'settings', ['settings']],
];

let cleanups = [];
let guard = null;
let renderedKey = null;
let renderedHash = '#/home';
let renderSeq = 0;
let currentRoute = null;

/* ------------------------------ shell ------------------------------ */

function updateOnline() {
  ui.online = navigator.onLine;
  const offlinePill = document.getElementById('topbar-offline');
  if (offlinePill) offlinePill.hidden = ui.online;
  const hint = document.getElementById('online-hint');
  if (hint) hint.textContent = ui.online ? 'Online' : 'Offline';
  document.documentElement.classList.toggle('is-offline', !ui.online);
}

function updateInstallButton() {
  const btn = document.getElementById('topbar-install');
  if (btn) btn.hidden = !ui.installPrompt;
  const settingsBtn = document.querySelector('[data-action="install"]');
  if (settingsBtn && ui.installPrompt) settingsBtn.disabled = false;
}

function updateDuePill() {
  const el = document.getElementById('topbar-due');
  if (el) el.textContent = ui.dueNow == null ? '—' : fmtInt(ui.dueNow);
  const pill = topbar.querySelector('.pill--due');
  if (pill) pill.hidden = ui.dueNow == null;
}

let dueFetching = false;

/** Populate the top-bar due pill when the user lands directly on a page that does not fetch it. */
async function refreshDue() {
  if (ui.dueNow != null || dueFetching || !getSettings().mode) return;
  dueFetching = true;
  try {
    const due = await createClient().getDueSummary();
    ui.dueNow = Number(due.dueNow) || 0;
    updateDuePill();
  } catch {
    /* the pill simply stays hidden until a view loads the due summary */
  } finally {
    dueFetching = false;
  }
}

function renderTopbar() {
  const s = getSettings();
  const dark = document.documentElement.dataset.theme === 'dark';
  const modeLabel = s.mode === 'live' ? 'Live' : s.mode === 'demo' ? 'Demo' : 'Not connected';
  topbar.innerHTML = `
    <div class="topbar__inner">
      <a class="brand" href="${s.mode ? '#/home' : '#/welcome'}" aria-label="HC Companion home">
        ${brandMark(30)}
        <span class="brand__text">
          <span class="brand__name">HC Companion</span>
          <span class="brand__sub" data-mode="${s.mode || 'none'}">${escAttr(modeLabel)}</span>
        </span>
      </a>
      <div class="topbar__actions">
        <a class="pill pill--due" href="#/home" title="Words due now" aria-label="Words due now" ${ui.dueNow == null ? 'hidden' : ''}>
          ${icon('target', 14)}<span id="topbar-due">${ui.dueNow == null ? '—' : escAttr(fmtInt(ui.dueNow))}</span><span class="pill__word">due</span>
        </a>
        <span class="pill pill--offline" id="topbar-offline" ${ui.online ? 'hidden' : ''}>${icon('wifiOff', 14)} <span>Offline</span></span>
        <button type="button" class="pill pill--action topbar__install" id="topbar-install" aria-label="Install app" title="Install app" ${ui.installPrompt ? '' : 'hidden'}>${icon('download', 15)}<span>Install</span></button>
        <button type="button" class="pill pill--icon" data-action="theme-toggle" aria-label="Switch to ${dark ? 'light' : 'dark'} theme" title="Switch to ${dark ? 'light' : 'dark'} theme">${icon(dark ? 'sun' : 'moon', 16)}</button>
      </div>
    </div>`;
  topbar.querySelector('#topbar-install')?.addEventListener('click', promptInstall);
  topbar.querySelector('[data-action="theme-toggle"]')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    updateSettings({ theme: next });
    renderTopbar();
  });
  updateOnline();
  updateInstallButton();
}

function escAttr(v) {
  return String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function renderTabbar(activeTab = 'home') {
  tabbar.innerHTML = `<div class="tabbar__inner">
    ${TABS.map(([id, label, ic, names]) => {
      const active = names.includes(activeTab);
      return `<a class="tab ${active ? 'is-active' : ''}" href="#/${id}" ${active ? 'aria-current="page"' : ''}>
        <span class="tab__icon">${icon(ic, 21)}</span><span class="tab__label">${escAttr(label)}</span>
      </a>`;
    }).join('')}
  </div>`;
}

async function promptInstall() {
  if (!ui.installPrompt) {
    toast('Use your browser menu to install or add to home screen.', { type: 'info', duration: 4000 });
    return;
  }
  try {
    ui.installPrompt.prompt();
    const choice = await ui.installPrompt.userChoice;
    ui.installPrompt = null;
    emit('install');
    updateInstallButton();
    if (choice?.outcome === 'accepted') toast('Installing…', { type: 'success' });
  } catch {
    toast('Could not show the install prompt.', { type: 'error' });
  }
}

/* ------------------------------ routing ------------------------------ */

function resolveRoute(raw) {
  const s = getSettings();
  let { name, param, extra, query } = raw;
  if (!s.mode) {
    return { name: 'welcome', param: null, extra: [], query: {}, key: 'welcome' };
  }
  if (name === 'welcome') {
    return { name: 'welcome', param: null, extra: [], query: {}, key: 'welcome' };
  }
  if (name === 'words' && param) {
    return { name: 'word', param, extra, query, key: `word:${param}` };
  }
  if (name === 'lists' && param) {
    return { name: 'list', param, extra, query, key: `list:${param}` };
  }
  if (['home', 'study', 'words', 'progress', 'lists', 'settings'].includes(name)) {
    return { name, param: null, extra: [], query, key: name };
  }
  return { name: 'home', param: null, extra: [], query: {}, key: 'home' };
}

function runCleanups() {
  const fns = cleanups;
  cleanups = [];
  for (const fn of fns) {
    try {
      fn();
    } catch (err) {
      console.error('[app] cleanup error', err);
    }
  }
}

async function handleRoute() {
  const raw = parseHash(location.hash);
  const route = resolveRoute(raw);

  // Navigation guard (used by an active study session before it is finished).
  if (guard && route.key !== renderedKey) {
    let allowed = false;
    try {
      allowed = await guard(route);
    } catch {
      allowed = true;
    }
    if (!allowed) {
      if (location.hash !== renderedHash) {
        // Restore the previous hash; the resulting hashchange is ignored because the key matches.
        location.hash = renderedHash;
      }
      return;
    }
    guard = null;
  }

  if (route.key === renderedKey) return;

  // Keep the address bar in sync with canonical routes without adding history entries.
  const canonical = route.name === 'word'
    ? `#/words/${encodeURIComponent(route.param)}`
    : route.name === 'list'
      ? `#/lists/${encodeURIComponent(route.param)}`
      : `#/${route.name}`;
  if (!location.hash || location.hash === '#/' || (route.name === 'home' && raw.name !== 'home') || (route.name === 'welcome' && raw.name !== 'welcome')) {
    try {
      history.replaceState(null, '', `${location.pathname}${location.search}${canonical}`);
    } catch { /* ignore */ }
  }

  runCleanups();
  stopAudio();
  closeAllModals();
  guard = null;
  renderedKey = route.key;
  renderedHash = location.hash && location.hash.length > 1 ? location.hash : canonical;
  currentRoute = route;

  const seq = ++renderSeq;
  const alive = () => seq === renderSeq && currentRoute === route;

  const hideChrome = route.name === 'study' || route.name === 'welcome';
  app.dataset.chrome = hideChrome ? 'hidden' : 'visible';
  document.body.dataset.route = route.name;
  document.title = `${TITLES[route.name] || 'Home'} · HC Companion`;

  const tabFor = route.name === 'word' ? 'words' : route.name === 'list' ? 'lists' : route.name;
  if (!hideChrome) {
    renderTopbar();
    renderTabbar(tabFor);
    refreshDue();
  }
  viewEl.scrollTop = 0;
  window.scrollTo(0, 0);

  const ctx = {
    params: route.param,
    extra: route.extra,
    query: route.query,
    routeName: route.name,
    alive,
    navigate(hash) {
      if (location.hash === hash) return;
      location.hash = hash;
    },
    rebuild() {
      renderedKey = null;
      handleRoute();
    },
    onCleanup(fn) {
      if (typeof fn === 'function') cleanups.push(fn);
    },
    setGuard(fn) {
      guard = fn;
    },
    releaseGuard() {
      guard = null;
    },
    setDue(n) {
      const num = Number(n);
      if (Number.isFinite(num)) {
        ui.dueNow = num;
        updateDuePill();
      }
    },
    setTitle(title) {
      document.title = `${title} · HC Companion`;
    },
    promptInstall,
  };

  const view = VIEWS[route.name] || homeView;
  try {
    await view.render(viewEl, ctx);
  } catch (err) {
    if (!alive()) return;
    console.error('[app] view render failed', err);
    viewEl.innerHTML = `<div class="page"><div class="error-panel" role="alert">
      <div class="error-panel__icon">${icon('alert', 22)}</div>
      <div class="error-panel__text"><div class="error-panel__title">This screen failed to render</div>
      <p class="error-panel__msg">${escAttr(err?.message || 'Unexpected error')}</p></div>
      <div class="error-panel__actions"><button type="button" class="btn btn--soft btn--sm" id="view-retry">Retry</button></div>
    </div></div>`;
    viewEl.querySelector('#view-retry')?.addEventListener('click', () => {
      renderedKey = null;
      handleRoute();
    });
  }
}

/* ------------------------------ bootstrap ------------------------------ */

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[app] Service worker registration failed (app still works online):', err?.message || err);
    });
  });
}

function boot() {
  applyTheme();
  renderTopbar();
  renderTabbar('home');
  updateOnline();

  window.addEventListener('hashchange', () => { handleRoute(); });
  window.addEventListener('online', () => {
    updateOnline();
    if (getSettings().mode === 'live') toast('Back online.', { type: 'success', duration: 2000 });
  });
  window.addEventListener('offline', () => {
    updateOnline();
    if (getSettings().mode === 'live') toast('You are offline.', { type: 'info', duration: 2500 });
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    ui.installPrompt = e;
    updateInstallButton();
    emit('install');
  });
  window.addEventListener('appinstalled', () => {
    ui.installPrompt = null;
    updateInstallButton();
    toast('Installed.', { type: 'success' });
  });

  let lastConnectionKey = `${getSettings().mode}|${getSettings().baseUrl}|${getSettings().token}`;
  on('settings', () => {
    const s = getSettings();
    const key = `${s.mode}|${s.baseUrl}|${s.token}`;
    if (key !== lastConnectionKey) {
      lastConnectionKey = key;
      ui.dueNow = null;
      if (s.mode) refreshDue();
    }
    updateInstallButton();
  });

  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => {
      if (getSettings().theme === 'system') { applyTheme(); renderTopbar(); }
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  document.querySelector('.skip-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    const target = document.getElementById('view');
    if (target) {
      target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
  });

  // When a live request fails with an auth error, views render a "Connection settings" link themselves.
  setupServiceWorker();
  handleRoute();
}

boot();
