// Hack Chinese upstream client: cookie jar with per-response rotation, form login,
// data-react-props parsing, scoped CSRF tokens and the observed old-flow endpoints.
//
// Only the account owner's own credentials are used, at normal human request rates.
// Nothing here logs cookies, tokens, credentials or signed audio URLs.

import { ApiError, err } from './errors.mjs';

const DEFAULT_BASE = 'https://www.hackchinese.com';
const REFERER_DASHBOARD = '/dashboard';
const CACHE_TTL_MS = 30_000;
const CACHE_KEYS = ['dashboard', 'launcher', 'words', 'lists'];

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, g) => {
    if (g[0] === '#') {
      const code = g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return m; }
      }
      return m;
    }
    return ENTITIES[g.toLowerCase()] ?? m;
  });
}

/** Extract every React component's props from a Hack Chinese HTML page. */
export function parseReactProps(html) {
  const out = {};
  const source = String(html ?? '');
  const patterns = [
    /data-react-class="([^"]+)"[^>]*?data-react-props="([^"]*)"/g,
    /data-react-props="([^"]*)"[^>]*?data-react-class="([^"]+)"/g,
  ];
  for (let i = 0; i < patterns.length; i++) {
    const re = patterns[i];
    let m;
    while ((m = re.exec(source))) {
      const cls = i === 0 ? m[1] : m[2];
      const raw = i === 0 ? m[2] : m[1];
      if (out[cls] !== undefined) continue;
      try {
        out[cls] = JSON.parse(decodeEntities(raw));
      } catch { /* ignore malformed component */ }
    }
  }
  return out;
}

export function parseMetaCsrf(html) {
  const source = String(html ?? '');
  const nameFirst = /<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i.exec(source);
  if (nameFirst) return nameFirst[1];
  const contentFirst = /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["']/i.exec(source);
  if (contentFirst) return contentFirst[1];
  const hidden = /name=["']authenticity_token["'][^>]*value=["']([^"']+)["']/i.exec(source);
  return hidden ? hidden[1] : null;
}

function parseSetCookie(header) {
  const parts = String(header).split(';').map((p) => p.trim());
  const first = parts.shift() || '';
  const eq = first.indexOf('=');
  if (eq < 1) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1).trim();
  let expiresAt = null;
  for (const attr of parts) {
    const [rawKey, ...rest] = attr.split('=');
    const key = rawKey.trim().toLowerCase();
    const val = rest.join('=').trim();
    if (key === 'max-age') {
      const sec = Number(val);
      if (Number.isFinite(sec)) expiresAt = Date.now() + sec * 1000;
    } else if (key === 'expires') {
      const t = Date.parse(val);
      if (Number.isFinite(t)) expiresAt = t;
    }
  }
  return { name, value, expiresAt };
}

function isRedirect(status) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeCounts(raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw || {})) {
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) out[key] = Number(value);
    else out[key] = value;
  }
  return out;
}

export function safeName(value) {
  return typeof value === 'string' && value.includes('@') ? '' : (value ?? '');
}

export class HackChineseUpstream {
  constructor({
    baseUrl = DEFAULT_BASE,
    fetchImpl = (...args) => fetch(...args),
    getCookies = () => ({}),
    setCookies = () => {},
    userAgent = 'Mozilla/5.0 (compatible; HCCompanionAdapter/1.0)',
    now = () => Date.now(),
    cacheTtlMs = CACHE_TTL_MS,
  } = {}) {
    this.baseUrl = String(baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
    this.origin = new URL(this.baseUrl).origin;
    this.fetchImpl = fetchImpl;
    this.getCookies = getCookies;
    this.setCookies = setCookies;
    this.userAgent = userAgent;
    this.now = now;
    this.cacheTtlMs = cacheTtlMs;

    this.cookies = { ...(getCookies() || {}) };
    this._chain = Promise.resolve();
    this._cache = new Map();
    this.activeSession = null;
  }

  /* ------------------------------ plumbing ------------------------------ */

  _enqueue(fn) {
    const run = this._chain.then(fn, fn);
    this._chain = run.catch(() => {});
    return run;
  }

  _cookieHeader() {
    const now = this.now();
    const parts = [];
    for (const [name, entry] of Object.entries(this.cookies)) {
      const value = typeof entry === 'string' ? entry : entry?.value;
      const expiresAt = typeof entry === 'object' ? entry?.expiresAt : null;
      if (!value) continue;
      if (expiresAt && expiresAt <= now) {
        delete this.cookies[name];
        continue;
      }
      parts.push(`${name}=${value}`);
    }
    return parts.join('; ');
  }

  _updateCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
    if (!list.length) return;
    let changed = false;
    for (const header of list) {
      const parsed = parseSetCookie(header);
      if (!parsed) continue;
      if (!parsed.value || (parsed.expiresAt && parsed.expiresAt <= this.now())) {
        if (this.cookies[parsed.name] !== undefined) {
          delete this.cookies[parsed.name];
          changed = true;
        }
      } else {
        this.cookies[parsed.name] = { value: parsed.value, expiresAt: parsed.expiresAt };
        changed = true;
      }
    }
    if (changed) this.setCookies(this.cookies);
  }

  _baseHeaders() {
    const headers = { 'User-Agent': this.userAgent };
    const cookie = this._cookieHeader();
    if (cookie) headers.Cookie = cookie;
    return headers;
  }

  async _raw(pathname, { method = 'GET', headers = {}, body } = {}) {
    const url = this.baseUrl + pathname;
    const init = {
      method,
      headers: { ...this._baseHeaders(), ...headers },
      redirect: 'manual',
    };
    if (body !== undefined) init.body = body;
    let res;
    try {
      res = await this.fetchImpl(url, init);
    } catch (cause) {
      throw err.unavailable('Could not reach Hack Chinese. Check the adapter\u2019s network connection.', { retryable: true });
    }
    this._updateCookies(res);
    let text = '';
    try {
      text = await res.text();
    } catch {
      throw err.unavailable('The Hack Chinese response was interrupted.', { retryable: true });
    }
    return { res, status: res.status, headers: res.headers, text };
  }

  async _get(pathname, { referer = null } = {}) {
    let current = pathname;
    let ref = referer;
    for (let hops = 0; hops < 6; hops++) {
      const headers = ref ? { Referer: this.origin + ref } : {};
      const r = await this._raw(current, { method: 'GET', headers });
      if (isRedirect(r.status)) {
        const location = r.headers.get('location');
        if (!location) break;
        const next = new URL(location, this.baseUrl + current);
        if (next.origin !== this.origin) throw err.rejected('Hack Chinese redirected to an unexpected host.');
        current = next.pathname + next.search;
        ref = current;
        if (current.startsWith('/users/sign_in')) throw err.unauthenticated('Your Hack Chinese session has expired. Sign in again.');
        continue;
      }
      if (current.startsWith('/users/sign_in')) {
        throw err.unauthenticated('Your Hack Chinese session has expired. Sign in again.');
      }
      return r;
    }
    throw err.rejected('Too many redirects from Hack Chinese.');
  }

  async _postJson(pathname, payload, { token, referer }) {
    const headers = {
      Accept: '*/*',
      'Content-Type': 'application/json',
      Origin: this.origin,
      Referer: this.origin + referer,
    };
    if (token) headers['X-CSRF-Token'] = token;
    return this._raw(pathname, { method: 'POST', headers, body: JSON.stringify(payload) });
  }

  _assertOk(r, context) {
    if (r.status === 401 || r.status === 403) {
      throw err.unauthenticated('Your Hack Chinese session has expired. Sign in again.');
    }
    if (r.status === 429) throw err.rateLimited();
    if (r.status === 404) throw err.notFound(`${context} was not found.`);
    if (r.status < 200 || r.status >= 300) {
      throw err.rejected(`Hack Chinese rejected the ${context} request (HTTP ${r.status}).`, { status: r.status === 422 ? 422 : 502 });
    }
  }

  _parseJson(text, context) {
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw err.rejected(`Hack Chinese returned an unexpected response for ${context}.`);
    }
  }

  _cacheGet(key) {
    const hit = this._cache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= this.now()) {
      this._cache.delete(key);
      return null;
    }
    return hit.value;
  }

  _cacheSet(key, value) {
    if (this.cacheTtlMs > 0) this._cache.set(key, { value, expiresAt: this.now() + this.cacheTtlMs });
    return value;
  }

  invalidateCaches(keys = CACHE_KEYS) {
    for (const key of keys) {
      if (key === 'words') {
        for (const k of Array.from(this._cache.keys())) if (k.startsWith('word:')) this._cache.delete(k);
      }
      this._cache.delete(key);
    }
  }

  get hasCookies() {
    return Boolean(this.cookies._hackchinese_session?.value || this.cookies.remember_user_token?.value);
  }

  /* -------------------------------- auth -------------------------------- */

  login(email, password) {
    return this._enqueue(async () => {
      if (!email || !password) throw err.rejected('Email and password are required.');
      let signIn = await this._raw('/users/sign_in', { method: 'GET' });
      if (isRedirect(signIn.status) && this._cookieHeader()) {
        // Existing adapter cookies are still signed in upstream, so Hack Chinese
        // bounces /users/sign_in to the dashboard. Drop them and request a fresh
        // form so the submitted credentials are actually checked.
        this.cookies = {};
        this.setCookies({});
        signIn = await this._raw('/users/sign_in', { method: 'GET' });
      }
      this._assertOk(signIn, 'sign-in page');
      const token = parseMetaCsrf(signIn.text);
      if (!token) throw err.rejected('Could not read the sign-in form from Hack Chinese.');

      const form = new URLSearchParams();
      form.set('authenticity_token', token);
      form.set('user[email]', String(email));
      form.set('user[password]', String(password));
      form.set('user[remember_me]', '1');
      form.set('commit', 'Sign in');

      const posted = await this._raw('/users/sign_in', {
        method: 'POST',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: this.origin,
          Referer: this.origin + '/users/sign_in',
        },
        body: form.toString(),
      });

      if (posted.status === 401 || posted.status === 403 || posted.status === 422) {
        throw err.unauthenticated('Hack Chinese rejected that email or password.');
      }
      if (posted.status >= 400) {
        throw err.unavailable(`Hack Chinese sign-in failed (HTTP ${posted.status}).`, { retryable: posted.status >= 500 });
      }

      const location = posted.headers.get('location') || '/dashboard';
      const next = new URL(location, this.baseUrl);
      if (next.origin !== this.origin || next.pathname.startsWith('/users/sign_in')) {
        throw err.unauthenticated('Hack Chinese rejected that email or password.');
      }

      // Follow to /dashboard and confirm the session works.
      let dashboard;
      try {
        dashboard = await this._get(next.pathname + next.search, { referer: '/users/sign_in' });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'unauthenticated') {
          throw err.unauthenticated('Hack Chinese rejected that email or password.');
        }
        throw e;
      }
      if (dashboard.status !== 200) throw err.unauthenticated('Hack Chinese sign-in did not complete.');
      const props = parseReactProps(dashboard.text);
      if (!props.Dashboard) throw err.unauthenticated('Hack Chinese sign-in did not complete.');
      this._cacheSet('dashboard', props.Dashboard);
      this.dashboardToken = props.Dashboard.token || parseMetaCsrf(dashboard.text) || null;
      this.activeSession = null;
      return props.Dashboard;
    });
  }

  logout() {
    return this._enqueue(async () => {
      this.cookies = {};
      this.setCookies({});
      this.invalidateCaches();
      this.activeSession = null;
      this.dashboardToken = null;
      return { ok: true };
    });
  }

  /* ------------------------------- reads -------------------------------- */

  dashboard({ fresh = false } = {}) {
    return this._enqueue(async () => {
      if (!fresh) {
        const cached = this._cacheGet('dashboard');
        if (cached) return cached;
      }
      const r = await this._get('/dashboard', { referer: REFERER_DASHBOARD });
      this._assertOk(r, 'dashboard');
      const props = parseReactProps(r.text);
      if (!props.Dashboard) throw err.rejected('Could not read dashboard data from Hack Chinese.');
      this.dashboardToken = props.Dashboard.token || parseMetaCsrf(r.text) || null;
      return this._cacheSet('dashboard', props.Dashboard);
    });
  }

  launcher({ fresh = false } = {}) {
    return this._enqueue(async () => {
      if (!fresh) {
        const cached = this._cacheGet('launcher');
        if (cached) return cached;
      }
      const r = await this._get('/study_sessions/new', { referer: REFERER_DASHBOARD });
      this._assertOk(r, 'study launcher');
      const props = parseReactProps(r.text);
      const launcher = props.SimpleStaticLauncher;
      if (!launcher) throw err.rejected('Could not read the study launcher from Hack Chinese.');
      return this._cacheSet('launcher', launcher);
    });
  }

  words({ fresh = false } = {}) {
    return this._enqueue(async () => {
      if (!fresh) {
        const cached = this._cacheGet('words');
        if (cached) return cached;
      }
      const r = await this._get('/words', { referer: REFERER_DASHBOARD });
      this._assertOk(r, 'vocabulary');
      const props = parseReactProps(r.text);
      const userWords = props.UserWords;
      if (!userWords || typeof userWords.userWordsObject !== 'object') {
        throw err.rejected('Could not read vocabulary data from Hack Chinese.');
      }
      const items = Object.values(userWords.userWordsObject)
        .filter((w) => w && typeof w === 'object')
        .sort((a, b) => toNumber(a.wordId ?? a.word_id) - toNumber(b.wordId ?? b.word_id));
      return this._cacheSet('words', { items, total: items.length });
    });
  }

  wordDetail(wordId, { fresh = false } = {}) {
    return this._enqueue(async () => {
      const key = `word:${wordId}`;
      if (!fresh) {
        const cached = this._cacheGet(key);
        if (cached) return cached;
      }
      const r = await this._get(`/words/${encodeURIComponent(wordId)}`, { referer: '/words' });
      if (r.status === 404) throw err.notFound(`Word ${wordId} was not found.`);
      this._assertOk(r, 'word page');
      const props = parseReactProps(r.text);
      const entry = props['Dictionary/Entry'];
      if (!entry || !entry.word) throw err.rejected('Could not read word details from Hack Chinese.');
      this.wordToken = entry.token || parseMetaCsrf(r.text) || null;
      this.wordTokenAt = this.now();
      return this._cacheSet(key, entry);
    });
  }

  lists({ fresh = false } = {}) {
    return this._enqueue(async () => {
      if (!fresh) {
        const cached = this._cacheGet('lists');
        if (cached) return cached;
      }
      const r = await this._get('/lists', { referer: REFERER_DASHBOARD });
      this._assertOk(r, 'lists');
      const props = parseReactProps(r.text);
      if (!props.TopNav) throw err.rejected('Could not read lists from Hack Chinese.');
      return this._cacheSet('lists', props.TopNav);
    });
  }

  listPage(upstreamPath) {
    return this._enqueue(async () => {
      const r = await this._get(upstreamPath, { referer: '/lists' });
      if (r.status === 404) throw err.notFound('That list was not found.');
      this._assertOk(r, 'list page');
      const props = parseReactProps(r.text);
      if (!props.ListView) throw err.rejected('Could not read the list from Hack Chinese.');
      return { list: props.ListView, topNav: props.TopNav || {}, metaToken: parseMetaCsrf(r.text) };
    });
  }

  /* --------------------------- study session ---------------------------- */

  createSession({ limit = 'words', words = 10, minutes = 10, mode = 'everyday', userFocusIds = [] } = {}) {
    return this._enqueue(async () => {
      const dashboard = await this._dashboardForWrite();
      const prefs = dashboard.userPreferences || {};
      if (prefs.study2Eligible === true) throw err.pendingReview();
      if (mode !== 'everyday') {
        throw err.notSupported(`Study mode "${mode}" was not observed upstream; only "everyday" sessions are enabled.`);
      }
      if (limit !== 'words') {
        throw err.notSupported(`Study limit "${limit}" was not observed upstream; only word-count sessions are enabled.`);
      }
      if (Array.isArray(userFocusIds) && userFocusIds.length) {
        throw err.notSupported('List-scoped sessions were not observed upstream, so userFocusIds must be empty.');
      }
      const numWords = Number(words);
      if (!Number.isInteger(numWords) || numWords < 1 || numWords > 50) {
        throw err.rejected('words must be an integer between 1 and 50.');
      }
      const token = this.dashboardToken;
      if (!token) throw err.rejected('No dashboard CSRF token is available.');

      const created = await this._postJson('/study_sessions/create', {
        study_session: {
          limit: 'words',
          minutes: Number(minutes) || 10,
          words: numWords,
          mode: 'everyday',
          user_focus_ids: [],
        },
      }, { token, referer: '/dashboard' });
      this._assertOk(created, 'session start');

      const study = await this._get('/study', { referer: '/dashboard' });
      this._assertOk(study, 'study page');
      const props = parseReactProps(study.text);
      const session = props.StudySession;
      if (!session) throw err.rejected('Could not read the study session from Hack Chinese.');
      const v2 = session.study2Eligible === true || props.TopNav?.userPreferences?.study2Eligible === true;
      if (v2) {
        this.activeSession = null;
        throw err.pendingReview();
      }
      const sessionId = toNumber(session.studySessionId ?? session.study_session_id, NaN);
      if (!Number.isFinite(sessionId)) throw err.rejected('The study session did not include an id.');

      const cards = Array.isArray(session.initCards) ? session.initCards : (Array.isArray(session.cards) ? session.cards : []);
      const wordIds = (Array.isArray(session.wordIds) ? session.wordIds : cards.map((c) => c?.word_id ?? c?.wordId))
        .map((id) => toNumber(id, NaN))
        .filter(Number.isFinite);
      for (const c of cards) {
        const id = toNumber(c?.word_id ?? c?.wordId, NaN);
        if (Number.isFinite(id) && !wordIds.includes(id)) wordIds.push(id);
      }

      this.activeSession = {
        sessionId,
        token: session.token || parseMetaCsrf(study.text) || null,
        wordIds,
        attempted: new Set(),
        createdAt: this.now(),
        v2: false,
      };
      return session;
    });
  }

  async _dashboardForWrite() {
    // Always use a freshly loaded dashboard so the CSRF token matches the current page state.
    const r = await this._get('/dashboard', { referer: REFERER_DASHBOARD });
    this._assertOk(r, 'dashboard');
    const props = parseReactProps(r.text);
    if (!props.Dashboard) throw err.rejected('Could not read dashboard data from Hack Chinese.');
    this.dashboardToken = props.Dashboard.token || parseMetaCsrf(r.text) || null;
    this._cacheSet('dashboard', props.Dashboard);
    return props.Dashboard;
  }

  _requireSession(sessionId) {
    const active = this.activeSession;
    if (!active || Number(active.sessionId) !== Number(sessionId)) {
      throw err.sessionExpired();
    }
    return active;
  }

  loadCards(sessionId, excludeWordIds = []) {
    return this._enqueue(async () => {
      const active = this._requireSession(sessionId);
      const ids = Array.isArray(excludeWordIds) ? excludeWordIds.map((v) => Number(v)).filter(Number.isFinite) : [];
      const r = await this._postJson('/study_sessions/load_cards', { study_session: { word_ids: ids } }, {
        token: active.token,
        referer: '/study',
      });
      this._assertOk(r, 'card refill');
      const data = this._parseJson(r.text, 'card refill');
      if (!Array.isArray(data.cards)) throw err.rejected('Hack Chinese returned an unexpected card refill response.');
      for (const card of data.cards) {
        if (!card || typeof card !== 'object' || !(card.simplified) || !(card.word_id ?? card.wordId)) {
          throw err.rejected('Hack Chinese returned a malformed card in the refill response.');
        }
        const id = toNumber(card.word_id ?? card.wordId, NaN);
        if (Number.isFinite(id) && !active.wordIds.includes(id)) active.wordIds.push(id);
      }
      return { cards: data.cards };
    });
  }

  submitAttempt(sessionId, { wordId, result, elapsedStudyTime } = {}) {
    return this._enqueue(async () => {
      const active = this._requireSession(sessionId);
      const id = Number(wordId);
      if (result !== 'pass' && result !== 'fail') {
        throw err.rejected('Only "pass" and "fail" were observed upstream.');
      }
      if (!Number.isFinite(elapsedStudyTime) || elapsedStudyTime < 0) {
        throw err.rejected('elapsedStudyTime must be a non-negative number of seconds.');
      }
      if (active.attempted.has(id)) {
        throw new ApiError('already_recorded', 'An attempt for this word was already recorded in this session.', { status: 409 });
      }
      if (!active.wordIds.includes(id)) {
        throw err.rejected('That word is not part of the active study session.');
      }

      let r;
      try {
        r = await this._postJson('/attempts', {
          study_session_id: active.sessionId,
          elapsed_study_time: Math.round(Number(elapsedStudyTime) * 1000) / 1000,
          attempt: { result, word_id: id },
        }, { token: active.token, referer: '/study' });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'upstream_unavailable') {
          // Never auto-retried: the attempt may or may not have been recorded.
          e.retryable = false;
          e.message = 'The attempt request did not complete. It may or may not have been recorded; check the word page before retrying.';
        }
        throw e;
      }
      this._assertOk(r, 'attempt');
      active.attempted.add(id);
      this.invalidateCaches(['dashboard', 'words', 'lists', 'launcher']);
      return { accepted: true, wordId: id, result };
    });
  }

  completeSession(sessionId) {
    return this._enqueue(async () => {
      const active = this.activeSession;
      if (active && Number(active.sessionId) === Number(sessionId)) {
        const attemptedCount = active.attempted.size;
        this.activeSession = null;
        this.invalidateCaches(['dashboard', 'words', 'lists', 'launcher']);
        return { completed: true, sessionId: Number(sessionId), attemptedCount, local: true };
      }
      return { completed: true, sessionId: Number(sessionId), attemptedCount: 0, local: true };
    });
  }

  /* ---------------------------- preferences ----------------------------- */

  setStudyOption(option, choice) {
    return this._enqueue(async () => {
      const dashboard = await this._dashboardForWrite();
      if (dashboard.userPreferences?.study2Eligible === true) throw err.pendingReview();
      const token = this.dashboardToken;
      const r = await this._postJson('/set_study_options', { option, choice }, { token, referer: '/dashboard' });
      this._assertOk(r, 'preference update');
      this.invalidateCaches(['dashboard']);
      const fresh = await this._dashboardForWrite();
      const persisted = fresh.userPreferences?.[option] === choice;
      return { option, choice, persisted };
    });
  }

  /* -------------------------------- audio ------------------------------- */

  async _audioToken() {
    if (this.wordToken && this.now() - (this.wordTokenAt || 0) < 5 * 60_000) return this.wordToken;
    const words = await this._get('/words', { referer: '/dashboard' });
    if (words.status === 200) {
      const props = parseReactProps(words.text);
      const token = props.UserWords?.token || parseMetaCsrf(words.text);
      if (token) {
        this.wordToken = token;
        this.wordTokenAt = this.now();
        return token;
      }
    }
    throw err.rejected('Could not obtain an audio request token from Hack Chinese.');
  }

  getAudio(kind, id) {
    return this._enqueue(async () => {
      const isWord = kind === 'word';
      const cacheKey = `audio:${kind}:${id}`;
      const cached = this._cacheGet(cacheKey);
      if (cached) return cached;

      let token;
      if (isWord) {
        const page = await this._get(`/words/${encodeURIComponent(id)}`, { referer: '/words' });
        this._assertOk(page, 'word page');
        const props = parseReactProps(page.text);
        token = props['Dictionary/Entry']?.token || parseMetaCsrf(page.text);
        if (token) {
          this.wordToken = token;
          this.wordTokenAt = this.now();
        }
      }
      if (!token) token = await this._audioToken();

      const path = isWord ? `/word_audio/${encodeURIComponent(id)}` : `/sentence_audio/${encodeURIComponent(id)}`;
      const referer = isWord ? `/words/${encodeURIComponent(id)}` : '/words';
      const r = await this._raw(path, {
        method: 'GET',
        headers: {
          Accept: '*/*',
          'Content-Type': 'application/json',
          'X-CSRF-Token': token,
          Origin: this.origin,
          Referer: this.origin + referer,
        },
      });
      if (r.status === 404) throw err.notFound('Audio is not available for this item.');
      this._assertOk(r, 'audio lookup');
      const data = this._parseJson(r.text, 'audio lookup');
      const url = isWord
        ? (data?.data?.word_audio_url ?? data?.word_audio_url ?? data?.url)
        : (data?.data?.sentence_audio_url ?? data?.sentence_audio_url ?? data?.url);
      if (!url) throw err.notFound('No audio URL was returned for this item.');
      const result = { url, expiresIn: 3600 };
      this._cacheSet(cacheKey, result);
      return result;
    });
  }
}
