// Façade API client for the proposed /api/v1 routes (API_SPECIFICATION.md).
// Two back-ends share the same method surface:
//   - HttpAdapter: talks to a real adapter service (Option B) or any server implementing the façade.
//   - DemoAdapter: in-browser synthetic data so the PWA is fully usable out of the box.

import { ApiError, errorFromResponse } from './errors.js';
import * as N from './normalize.js';
import { createDemoAdapter } from './demo-adapter.js';
import { getSettings } from './store.js';

const enc = (v) => encodeURIComponent(String(v));

export class HttpAdapter {
  constructor({ baseUrl = '/api/v1', token = '', fetchImpl = null, timeoutMs = 25000 } = {}) {
    this.mode = 'live';
    this.baseUrl = String(baseUrl || '/api/v1').replace(/\/+$/, '');
    this.token = token || '';
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl || ((...args) => fetch(...args));
  }

  async request(path, { method = 'GET', body, timeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || this.timeoutMs);
    const headers = { Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const init = { method, headers, credentials: 'same-origin', cache: 'no-store', signal: controller.signal };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const url = `${this.baseUrl}/${String(path).replace(/^\/+/, '')}`;
    let res;
    try {
      res = await this.fetchImpl(url, init);
    } catch (err) {
      clearTimeout(timer);
      if (err && (err.name === 'AbortError' || controller.signal.aborted)) {
        throw new ApiError('upstream_unavailable', 'The adapter did not respond in time.', { retryable: true });
      }
      throw new ApiError('upstream_unavailable', 'Could not reach the adapter. Check the adapter URL and your connection.', { retryable: true });
    }
    let text = '';
    try {
      text = await res.text();
    } catch {
      clearTimeout(timer);
      throw new ApiError('upstream_unavailable', 'The adapter response was interrupted.', { retryable: true });
    }
    clearTimeout(timer);
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (res.ok) {
          throw new ApiError('upstream_rejected', 'The adapter returned a non-JSON response. Check that the URL points at the /api/v1 façade.', { status: res.status });
        }
        data = null;
      }
    }
    if (!res.ok) throw errorFromResponse(res.status, data);
    return data ?? {};
  }

  async getDueSummary() {
    return N.normalizeDueSummary(await this.request('study/due-summary'));
  }

  async getLauncher() {
    return N.normalizeLauncher(await this.request('study/launcher'));
  }

  async createSession(options = {}) {
    const body = {
      limit: options.limit ?? 'words',
      words: options.words,
      minutes: options.minutes,
      mode: options.mode ?? 'everyday',
      userFocusIds: options.userFocusIds ?? [],
    };
    if (body.words == null) delete body.words;
    if (body.minutes == null) delete body.minutes;
    const raw = await this.request('study-sessions', { method: 'POST', body, timeoutMs: 40000 });
    const session = N.normalizeSession(raw);
    if (!session.sessionId) {
      throw new ApiError('upstream_rejected', 'The adapter did not return a session id for the new study session.', { retryable: false });
    }
    if (!session.cards.length) {
      // An empty session is a valid response per spec (state is shown by the UI), but keep the id.
      return session;
    }
    return session;
  }

  async loadCards(sessionId, excludeWordIds = []) {
    const raw = await this.request(`study-sessions/${enc(sessionId)}/cards`, {
      method: 'POST',
      body: { excludeWordIds },
    });
    const cards = Array.isArray(raw?.cards) ? raw.cards.map(N.normalizeCard).filter((c) => c.wordId && c.simplified) : [];
    return { cards };
  }

  async submitAttempt(sessionId, { wordId, result, elapsedStudyTime }) {
    return this.request(`study-sessions/${enc(sessionId)}/attempts`, {
      method: 'POST',
      body: { wordId, result, elapsedStudyTime },
      timeoutMs: 30000,
    });
  }

  async completeSession(sessionId, elapsedStudyTime = 0) {
    return this.request(`study-sessions/${enc(sessionId)}/complete`, {
      method: 'POST',
      body: { elapsedStudyTime },
    });
  }

  async getProgress() {
    return N.normalizeProgress(await this.request('progress'));
  }

  async getWords() {
    return N.normalizeWordSnapshot(await this.request('words'));
  }

  async getWord(wordId) {
    return N.normalizeWordDetail(await this.request(`words/${enc(wordId)}`));
  }

  async getLists() {
    return N.normalizeLists(await this.request('lists'));
  }

  async getList(itemOrRef) {
    let path;
    let ref = '';
    if (typeof itemOrRef === 'string') {
      ref = itemOrRef;
      path = `lists/${enc(itemOrRef)}`;
    } else {
      ref = itemOrRef?.ref ?? '';
      if (itemOrRef?.kind != null && itemOrRef?.id != null) {
        // Spec §8.2 route: /lists/{kind}/{id}
        path = `lists/${enc(itemOrRef.kind)}/${enc(itemOrRef.id)}`;
      } else {
        path = `lists/${enc(ref)}`;
      }
    }
    return N.normalizeListDetail(await this.request(path), ref);
  }

  async setDashboardStat(option, choice) {
    return this.request('preferences/dashboard-stat', {
      method: 'PATCH',
      body: { option, choice },
    });
  }

  async getWordAudio(wordId) {
    const raw = await this.request(`audio/word/${enc(wordId)}`);
    return { url: N.normalizeAudioUrl(raw, 'word'), expiresIn: raw?.expiresIn ?? 3600 };
  }

  async getSentenceAudio(sentenceId) {
    const raw = await this.request(`audio/sentence/${enc(sentenceId)}`);
    return { url: N.normalizeAudioUrl(raw, 'sentence'), expiresIn: raw?.expiresIn ?? 3600 };
  }

  async login(email, password) {
    return this.request('auth/login', { method: 'POST', body: { email, password }, timeoutMs: 40000 });
  }

  async logout() {
    return this.request('auth/logout', { method: 'POST', body: {} });
  }

  async getPushKey() {
    return this.request('push/public-key');
  }

  async subscribePush(subscription, reminder) {
    return this.request('push/subscribe', { method: 'POST', body: { subscription, reminder } });
  }

  async unsubscribePush(endpoint) {
    return this.request('push/unsubscribe', { method: 'POST', body: { endpoint } });
  }

  async updateReminder(patch) {
    return this.request('push/reminder', { method: 'POST', body: patch });
  }

  async getPushStatus() {
    return this.request('push/status');
  }

  async sendTestPush(endpoint) {
    return this.request('push/test', { method: 'POST', body: endpoint ? { endpoint } : {} });
  }
}

let demoAdapter = null;
let demoClient = null;

export function getDemoAdapter() {
  if (!demoAdapter) demoAdapter = createDemoAdapter();
  return demoAdapter;
}

/**
 * The demo adapter returns raw-ish façade shapes (close to upstream props); wrap it so
 * demo mode and live mode hand views exactly the same normalised objects.
 */
export function wrapDemoAdapter(adapter) {
  return {
    mode: 'demo',
    reset: (...args) => adapter.reset(...args),
    async getDueSummary() {
      return N.normalizeDueSummary(await adapter.getDueSummary());
    },
    async getLauncher() {
      return N.normalizeLauncher(await adapter.getLauncher());
    },
    async createSession(options) {
      const session = N.normalizeSession(await adapter.createSession(options));
      if (!session.sessionId) {
        throw new ApiError('upstream_rejected', 'The session response did not include a session id.', { retryable: false });
      }
      return session;
    },
    async loadCards(sessionId, excludeWordIds = []) {
      const raw = await adapter.loadCards(sessionId, excludeWordIds);
      const cards = Array.isArray(raw?.cards) ? raw.cards.map(N.normalizeCard).filter((c) => c.wordId && c.simplified) : [];
      return { cards };
    },
    async submitAttempt(sessionId, attempt) {
      return adapter.submitAttempt(sessionId, attempt);
    },
    async completeSession(sessionId, elapsedStudyTime = 0) {
      return adapter.completeSession(sessionId, elapsedStudyTime);
    },
    async getProgress() {
      return N.normalizeProgress(await adapter.getProgress());
    },
    async getWords() {
      return N.normalizeWordSnapshot(await adapter.getWords());
    },
    async getWord(wordId) {
      return N.normalizeWordDetail(await adapter.getWord(wordId));
    },
    async getLists() {
      return N.normalizeLists(await adapter.getLists());
    },
    async getList(itemOrRef) {
      const ref = typeof itemOrRef === 'string' ? itemOrRef : (itemOrRef?.ref ?? '');
      return N.normalizeListDetail(await adapter.getList(itemOrRef), ref);
    },
    async setDashboardStat(option, choice) {
      return adapter.setDashboardStat(option, choice);
    },
    async getWordAudio(wordId) {
      return adapter.getWordAudio(wordId);
    },
    async getSentenceAudio(sentenceId) {
      return adapter.getSentenceAudio(sentenceId);
    },
  };
}

/** Build a client for the current settings ('demo' by default until onboarded). */
export function createClient(settings = getSettings()) {
  if (settings.mode === 'live') {
    return new HttpAdapter({ baseUrl: settings.baseUrl || '/api/v1', token: settings.token || '' });
  }
  if (!demoClient) demoClient = wrapDemoAdapter(getDemoAdapter());
  return demoClient;
}

/** Test a live adapter configuration without changing saved settings. */
export async function testConnection({ baseUrl, token }) {
  const client = new HttpAdapter({ baseUrl, token, timeoutMs: 15000 });
  const summary = await client.getDueSummary();
  return { dueNow: summary.dueNow, lists: summary.lists.length };
}

/** Sign in through the adapter (it talks to Hack Chinese server-side). Returns an adapter token. */
export async function loginToAdapter({ baseUrl, email, password }) {
  const client = new HttpAdapter({ baseUrl, token: '', timeoutMs: 45000 });
  const res = await client.login(email, password);
  if (!res?.token) {
    throw new ApiError('upstream_rejected', 'The adapter did not return an access token.');
  }
  return { token: res.token, expiresAt: res.expiresAt || null };
}

export { ApiError };
