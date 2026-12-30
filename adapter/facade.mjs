// JSON façade routes (/api/v1/*) over the Hack Chinese upstream client.
// Response shapes match API_SPECIFICATION.md and the PWA's normalisers.

import crypto from 'node:crypto';
import { ApiError, err } from './errors.mjs';
import { normalizeCounts, safeName } from './upstream.mjs';
import { ensureVapidKeys, sendWebPush, DEFAULT_VAPID_SUBJECT, describeVapidToken } from './push.mjs';
import { normalizeTime } from './state.mjs';

const ALLOWED_PREFS = {
  dashboardVocabSizeStat: ['studied', 'recallable'],
  dashboardCharsStat: ['studied', 'seen', 'coverage'],
  dashboardReviewsStat: ['lifetime', 'current_month'],
  dashboardVelocityStat: ['lifetime', 'days_365', 'days_180', 'days_90', 'days_30', 'days_7'],
  dashboardRetentionStat: ['lifetime', 'days_365', 'days_180', 'days_90', 'days_30', 'days_7'],
};

const CATALOGUE_KEYS = [
  'exams', 'textbooks', 'topics', 'frequencyLists', 'communityLists', 'popularLists',
  'thirdParties', 'schools', 'gradedReaders', 'communities', 'podcasts',
  'privateLists', 'sharedLists', 'syncLists',
];

const CUSTOM_LIST_KEYS = new Set(['personalLists', 'privateLists', 'communityLists', 'sharedLists', 'syncLists']);

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Turn an upstream list link into an opaque façade list ref. */
export function refFromLink(link) {
  if (!link) return null;
  const custom = /\/custom_focuses\/(\d+)/.exec(String(link));
  if (custom) return `custom:${custom[1]}`;
  const exam = /\/exams\/([^/]+)\/exam_levels\/(\d+)/.exec(String(link));
  if (exam) {
    let name = exam[1];
    try { name = decodeURIComponent(name); } catch { /* keep raw */ }
    return `exam:${name}:${exam[2]}`;
  }
  return null;
}

function mapUserList(l) {
  const link = l?.link ?? null;
  const id = l?.id ?? l?.userFocusId ?? l?.user_focus_id ?? null;
  return {
    userFocusId: id == null ? null : num(id, null),
    name: l?.name ?? l?.title ?? 'List',
    numUnstudied: num(l?.num_unstudied ?? l?.numUnstudied),
    numAssumed: num(l?.num_assumed ?? l?.numAssumed),
    numWeak: num(l?.num_weak ?? l?.numWeak),
    numStrong: num(l?.num_strong ?? l?.numStrong),
    numMemorized: num(l?.num_memorized ?? l?.numMemorized),
    link,
    ref: refFromLink(link) ?? (l?.customFocusId ? `custom:${l.customFocusId}` : null),
    visibility: l?.visibility ?? null,
    syncList: Boolean(l?.sync_list ?? l?.syncList),
  };
}

export function mapDueSummary(props) {
  const counts = normalizeCounts(props?.wordCountsByStatus || {});
  const prefs = props?.userPreferences || {};
  const dueNow = num(props?.dueNow ?? counts.due_now ?? counts.weak);
  return {
    dueNow,
    counts,
    defaults: {
      limit: prefs.preferredStudyLimit || 'words',
      minutes: num(prefs.desiredStudyDuration, 10),
      words: num(prefs.preferredStudyWords, 10),
    },
    lists: (props?.userFocuses || []).map(mapUserList),
  };
}

export function mapProgress(props) {
  return {
    counts: normalizeCounts(props?.wordCountsByStatus || {}),
    sessions: props?.studySessionStats || {},
    attempts: props?.attemptsStats || {},
    velocity: props?.velocityStats || {},
    retention: props?.retentionStats || {},
    forecast: {
      days: props?.futureReviews?.days || [],
      buckets: Object.fromEntries(['30', '60', '90', '180', '365'].map((k) => [k, props?.futureReviews?.[k] ?? null])),
    },
    history: props?.historicBrainRecords || [],
    consistency: props?.consistency || {},
    preferences: props?.userPreferences || {},
    flags: {
      memoryDecayPaused: Boolean(props?.memoryDecayPaused),
      maxWords: props?.maxWords ?? null,
      userRange: props?.userRange ?? null,
      userVocabGrowthRange: props?.userVocabGrowthRange ?? null,
    },
  };
}

export function mapLauncher(props) {
  return {
    cramMode: Boolean(props?.cramMode),
    desiredStudyDuration: num(props?.desiredStudyDuration, 10),
    preferredStudyLimit: props?.preferredStudyLimit || 'words',
    preferredStudyWords: num(props?.preferredStudyWords, 10),
    wordCountsByStatus: normalizeCounts(props?.wordCountsByStatus || {}),
    userFoundationLevel: props?.userFoundationLevel ?? null,
    assumptionCheckQuota: props?.assumptionCheckQuota ?? 0,
    newWordQuota: props?.newWordQuota ?? 0,
    numUnstudiedWordsInQueue: props?.numUnstudiedWordsInQueue ?? 0,
    userLists: (props?.userLists || []).map(mapUserList),
    blackFridayPercentOff: props?.blackFridayPercentOff ?? null,
  };
}

function mapCatalogueItem(item, key) {
  const id = item?.id ?? item?.customFocusId ?? null;
  let ref = null;
  if (CUSTOM_LIST_KEYS.has(key) && id != null) ref = `custom:${id}`;
  else ref = refFromLink(item?.link ?? item?.url ?? null);
  return {
    name: item?.name ?? item?.title ?? 'Untitled',
    desc: safeName(item?.desc ?? item?.description ?? ''),
    preview: item?.preview ?? null,
    ref,
  };
}

export function mapLists(props) {
  const userLists = (props?.userFocuses || []).map(mapUserList);
  const userNames = new Set(userLists.map((l) => String(l.name).toLowerCase()));
  const catalogue = {};
  for (const key of CATALOGUE_KEYS) {
    let list = Array.isArray(props?.[key]) ? props[key] : [];
    if (key === 'privateLists') {
      // The user's own lists are already in userLists; avoid showing them twice.
      list = list.filter((it) => !userNames.has(String(it?.name ?? it?.title ?? '').toLowerCase()));
    }
    catalogue[key] = list.map((it) => mapCatalogueItem(it, key));
  }
  return { userLists, catalogue };
}

export function mapWordDetail(props) {
  const { token, personalLists, defaultList, ...rest } = props || {};
  return {
    ...rest,
    definitions: props?.commonDefinitions ?? props?.definitions ?? [],
    relations: {
      compounds: props?.compounds ?? [],
      components: props?.components ?? [],
    },
    membership: {
      listsWithWord: props?.listsWithWord ?? [],
      userListsWithWord: props?.userListsWithWord ?? [],
    },
    note: props?.userWordNote ?? { note: '' },
    attempts: props?.wordAttempts ?? props?.attempts ?? [],
  };
}

function mapSessionProps(props) {
  const { token, ...rest } = props || {};
  return { ...rest, sessionId: props?.studySessionId, study2Eligible: false };
}

function parseRef(rawRef) {
  const ref = String(rawRef || '');
  if (ref.startsWith('custom:')) {
    const id = ref.slice('custom:'.length);
    if (!/^\d+$/.test(id)) throw err.notFound('That list was not found.');
    return { kind: 'custom', path: `/custom_focuses/${id}`, ref: `custom:${id}` };
  }
  if (ref.startsWith('exam:')) {
    const parts = ref.split(':');
    const levelId = parts[parts.length - 1];
    const examName = parts.slice(1, -1).join(':');
    if (!examName || !/^\d+$/.test(levelId)) throw err.notFound('That list was not found.');
    return {
      kind: 'exam',
      examName,
      levelId,
      ref,
      path: `/exams/${encodeURIComponent(examName)}/exam_levels/${levelId}`,
    };
  }
  throw err.notFound('That list was not found.');
}

function mapListDetail(list, topNav, resolved) {
  const { token, ...rest } = list || {};
  const exam = topNav?.exam || null;
  const examLevel = topNav?.examLevel || null;
  const title = list.originalListTitle || examLevel?.name || (resolved.kind === 'custom' ? 'List' : 'Exam list');
  const subtitle = resolved.kind === 'exam'
    ? [exam?.name, examLevel?.name].filter(Boolean).join(' \u00b7 ') || null
    : null;
  return {
    ...rest,
    ref: resolved.ref,
    kind: resolved.kind,
    title,
    subtitle,
    exitPath: list.exitPath || resolved.path,
  };
}

function sanitizeReminder(reminder, fallbackTime = '20:00') {
  return {
    enabled: reminder?.enabled !== false,
    time: normalizeTime(reminder?.time) || fallbackTime,
    timezone: reminder?.timezone || 'UTC',
    onlyWhenDue: reminder?.onlyWhenDue !== false,
    includeStreak: reminder?.includeStreak !== false,
    skipIfStudied: reminder?.skipIfStudied !== false,
  };
}

function constantTimeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * @param {object} opts
 * @param {import('./state.mjs').EncryptedStore} opts.store
 * @param {import('./upstream.mjs').HackChineseUpstream} opts.upstream
 * @param {object} [opts.env]
 * @param {Function} [opts.sendPush]
 */
export function createFacade({ store, upstream, env = process.env, sendPush = sendWebPush, logger = console } = {}) {
  const adapterToken = env.ADAPTER_TOKEN || '';
  const allowAnon = /^(1|true|yes)$/i.test(String(env.ADAPTER_ALLOW_ANON || ''));
  const subject = env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT;

  function readToken(headers = {}) {
    const header = headers.authorization ?? headers.Authorization ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(String(header).trim());
    return m ? m[1] : '';
  }

  function isAuthorized(headers) {
    if (allowAnon) return true;
    const token = readToken(headers);
    if (!token) return false;
    if (adapterToken && constantTimeEqual(token, adapterToken)) return true;
    return store.verifyToken(token);
  }

  function requireAuth(headers) {
    if (!isAuthorized(headers)) throw err.unauthenticated();
    const token = readToken(headers);
    return { token, tokenHash: token ? store.hashToken(token) : null };
  }

  async function ensureUpstreamAuth() {
    if (!upstream.hasCookies && env.HC_EMAIL && env.HC_PASSWORD) {
      await upstream.login(env.HC_EMAIL, env.HC_PASSWORD);
    }
  }

  /** Reads may re-authenticate once with configured env credentials; writes never retry. */
  async function read(fn) {
    await ensureUpstreamAuth();
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'unauthenticated' && env.HC_EMAIL && env.HC_PASSWORD) {
        await upstream.login(env.HC_EMAIL, env.HC_PASSWORD);
        return fn();
      }
      throw e;
    }
  }

  async function write(fn) {
    await ensureUpstreamAuth();
    return fn();
  }

  return async function handleApi({ method = 'GET', pathname = '', query = {}, headers = {}, body = null } = {}) {
    let path = String(pathname || '');
    if (path.startsWith('/api/v1')) path = path.slice('/api/v1'.length);
    const segments = path.split('/').filter(Boolean).map(safeDecode);
    const m = String(method || 'GET').toUpperCase();
    const route = segments.join('/');
    const auth = () => requireAuth(headers);

    try {
      /* ------------------------------ auth ------------------------------ */

      if (m === 'POST' && route === 'auth/login') {
        const email = body?.email;
        const password = body?.password;
        if (!email || !password) throw new ApiError('upstream_rejected', 'Email and password are required.', { status: 422 });
        await upstream.login(String(email), String(password));
        const issued = store.issueToken();
        return { status: 200, body: { token: issued.token, expiresAt: issued.expiresAt } };
      }

      if (m === 'POST' && route === 'auth/logout') {
        const { token } = auth();
        if (token) store.revokeToken(token);
        await upstream.logout();
        return { status: 200, body: { ok: true } };
      }

      if (m === 'GET' && route === 'auth/me') {
        return { status: 200, body: { authenticated: isAuthorized(headers), hasUpstreamSession: upstream.hasCookies } };
      }

      /* ------------------------------ push ------------------------------ */

      if (m === 'GET' && route === 'push/public-key') {
        const vapid = ensureVapidKeys(store, subject);
        return { status: 200, body: { publicKey: vapid.publicKey } };
      }

      if (m === 'POST' && route === 'push/subscribe') {
        auth();
        const sub = body?.subscription;
        if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
          throw new ApiError('upstream_rejected', 'A valid push subscription is required.', { status: 422 });
        }
        const record = store.upsertSubscription(sub, sanitizeReminder(body?.reminder));
        return { status: 200, body: { subscribed: true, reminder: sanitizeReminder(record.reminder) } };
      }

      if ((m === 'POST' && (route === 'push/unsubscribe' || route === 'push/subscribe')) || (m === 'DELETE' && route === 'push/subscribe')) {
        auth();
        const endpoint = body?.endpoint;
        if (endpoint) store.removeSubscription(String(endpoint));
        else for (const s of store.getSubscriptions()) store.removeSubscription(s.endpoint);
        return { status: 200, body: { unsubscribed: true } };
      }

      if (m === 'POST' && route === 'push/reminder') {
        auth();
        const subs = store.getSubscriptions();
        const targets = body?.endpoint ? subs.filter((s) => s.endpoint === body.endpoint) : subs;
        if (!targets.length) throw err.notFound('No push subscription is registered.');
        const updated = [];
        for (const sub of targets) {
          const patch = {};
          if (body?.enabled !== undefined) patch.enabled = Boolean(body.enabled);
          if (body?.time !== undefined) {
            const time = normalizeTime(body.time);
            if (!time) throw new ApiError('upstream_rejected', 'time must be HH:MM.', { status: 422 });
            patch.time = time;
          }
          if (body?.timezone !== undefined) patch.timezone = String(body.timezone || 'UTC');
          if (body?.onlyWhenDue !== undefined) patch.onlyWhenDue = Boolean(body.onlyWhenDue);
          if (body?.includeStreak !== undefined) patch.includeStreak = Boolean(body.includeStreak);
          if (body?.skipIfStudied !== undefined) patch.skipIfStudied = Boolean(body.skipIfStudied);
          const rec = store.updateReminder(sub.endpoint, patch);
          if (rec) updated.push(sanitizeReminder(rec.reminder));
        }
        return { status: 200, body: { updated: updated.length, reminder: updated[0] || null } };
      }

      if (m === 'GET' && route === 'push/status') {
        auth();
        const list = store.getSubscriptions();
        return {
          status: 200,
          body: {
            subscribed: list.length > 0,
            subscriptions: list.map((s) => ({ endpoint: s.endpoint, reminder: sanitizeReminder(s.reminder) })),
          },
        };
      }

      if (m === 'POST' && route === 'push/test') {
        auth();
        const vapid = ensureVapidKeys(store, subject);
        const all = store.getSubscriptions();
        const targets = body?.endpoint ? all.filter((s) => s.endpoint === body.endpoint) : all;
        if (!targets.length) throw err.notFound('No push subscription is registered.');
        let sent = 0;
        let failed = 0;
        const results = [];
        for (const sub of targets) {
          try {
            const res = await sendPush(sub, {
              title: 'Notification',
              body: 'Reminders are working. See you at review time.',
              url: './#/home',
              tag: 'hc-test',
            }, vapid);
            if (res?.status === 404 || res?.status === 410) store.removeSubscription(sub.endpoint);
            if (res?.status >= 200 && res.status < 300) {
              sent += 1;
              results.push({ ok: true, status: res.status });
            } else {
              failed += 1;
              const detail = String(res?.body || '').replace(/\s+/g, ' ').trim().slice(0, 200);
              let tokenInfo = '';
              try {
                const info = describeVapidToken(sub.endpoint, vapid);
                tokenInfo = ` (VAPID sub=${info.payload?.sub} aud=${info.audience} exp=${info.payload?.exp} now=${info.now} alg=${info.header?.alg} sigOk=${info.signatureOk} kBytes=${info.publicKeyBytes})`;
              } catch { /* ignore */ }
              logger.warn?.(`[push] test notification rejected with HTTP ${res?.status || 0}${detail ? `: ${detail}` : ''}${tokenInfo}`);
              results.push({ ok: false, status: res?.status || 0, message: detail || `HTTP ${res?.status || 0}` });
            }
          } catch (e) {
            failed += 1;
            const message = String(e?.message || e || 'send failed');
            logger.warn?.(`[push] test notification failed: ${message}`);
            results.push({ ok: false, status: 0, message });
          }
        }
        return { status: 200, body: { sent, failed, results } };
      }

      /* --------------------------- study reads -------------------------- */

      if (m === 'GET' && route === 'study/due-summary') {
        auth();
        const props = await read(() => upstream.dashboard());
        return { status: 200, body: mapDueSummary(props) };
      }

      if (m === 'GET' && route === 'study/launcher') {
        auth();
        const props = await read(() => upstream.launcher());
        return { status: 200, body: mapLauncher(props) };
      }

      /* ------------------------- study sessions ------------------------- */

      if (m === 'POST' && route === 'study-sessions') {
        auth();
        const options = {
          limit: body?.limit ?? 'words',
          words: body?.words ?? 10,
          minutes: body?.minutes ?? 10,
          mode: body?.mode ?? 'everyday',
          userFocusIds: Array.isArray(body?.userFocusIds) ? body.userFocusIds : [],
        };
        const props = await write(() => upstream.createSession(options));
        return { status: 200, body: mapSessionProps(props) };
      }

      if (segments[0] === 'study-sessions' && segments.length >= 3 && m === 'POST') {
        auth();
        const sessionId = Number(segments[1]);
        if (!Number.isFinite(sessionId)) throw err.sessionExpired();
        const action = segments[2];

        if (action === 'cards') {
          const res = await write(() => upstream.loadCards(sessionId, body?.excludeWordIds ?? []));
          return { status: 200, body: res };
        }
        if (action === 'attempts') {
          const res = await write(() => upstream.submitAttempt(sessionId, {
            wordId: body?.wordId,
            result: body?.result,
            elapsedStudyTime: body?.elapsedStudyTime,
          }));
          return { status: 200, body: res };
        }
        if (action === 'complete') {
          await ensureUpstreamAuth();
          const res = await upstream.completeSession(sessionId);
          let counts = null;
          try {
            const props = await upstream.dashboard({ fresh: true });
            counts = normalizeCounts(props.wordCountsByStatus || {});
          } catch { /* counters are best-effort */ }
          return { status: 200, body: { ...res, counts } };
        }
      }

      /* ----------------------------- words ------------------------------ */

      if (m === 'GET' && route === 'words') {
        auth();
        const data = await read(() => upstream.words());
        return { status: 200, body: data };
      }

      if (m === 'GET' && segments[0] === 'words' && segments.length === 2) {
        auth();
        const wordId = segments[1];
        if (!/^\d+$/.test(wordId)) throw err.notFound('Word not found.');
        const props = await read(() => upstream.wordDetail(wordId));
        return { status: 200, body: mapWordDetail(props) };
      }

      /* ---------------------------- progress ---------------------------- */

      if (m === 'GET' && route === 'progress') {
        auth();
        const props = await read(() => upstream.dashboard());
        return { status: 200, body: mapProgress(props) };
      }

      /* ----------------------------- lists ------------------------------ */

      if (m === 'GET' && route === 'lists') {
        auth();
        const props = await read(() => upstream.lists());
        return { status: 200, body: mapLists(props) };
      }

      if (m === 'GET' && segments[0] === 'lists' && segments.length >= 2) {
        auth();
        let resolved;
        if (segments[1] === 'custom' && segments.length === 3) {
          resolved = parseRef(`custom:${segments[2]}`);
        } else if (segments[1] === 'exam' && segments.length === 4) {
          resolved = parseRef(`exam:${segments[2]}:${segments[3]}`);
        } else if (segments.length === 2) {
          resolved = parseRef(segments[1]);
        } else {
          throw err.notFound('That list was not found.');
        }
        let page = await read(() => upstream.listPage(resolved.path));
        // Support legacy `exam:{examId}:{levelId}` refs by resolving the exam name from /lists.
        if (resolved.kind === 'exam' && /^\d+$/.test(resolved.examName)) {
          const nav = await read(() => upstream.lists());
          const match = (nav.exams || []).find((ex) => String(ex.id) === resolved.examName);
          if (!match?.name) throw err.notFound('That exam was not found.');
          resolved = parseRef(`exam:${match.name}:${resolved.levelId}`);
          page = await read(() => upstream.listPage(resolved.path));
        }
        return { status: 200, body: mapListDetail(page.list, page.topNav, resolved) };
      }

      /* --------------------------- preferences -------------------------- */

      if (m === 'PATCH' && route === 'preferences/dashboard-stat') {
        auth();
        const option = body?.option;
        const choice = body?.choice;
        if (!Object.prototype.hasOwnProperty.call(ALLOWED_PREFS, option)) {
          throw err.notSupported(`Preference "${option}" is not one of the five observed dashboard options.`);
        }
        if (!ALLOWED_PREFS[option].includes(choice)) {
          throw err.notSupported(`Choice "${choice}" is not supported for ${option}.`);
        }
        const res = await write(() => upstream.setStudyOption(option, choice));
        if (!res.persisted) {
          throw err.rejected('Hack Chinese did not confirm the preference change.');
        }
        return { status: 200, body: res };
      }

      /* ----------------------------- audio ------------------------------ */

      if (m === 'GET' && segments[0] === 'audio' && segments.length === 3 && (segments[1] === 'word' || segments[1] === 'sentence')) {
        auth();
        const kind = segments[1];
        const id = segments[2];
        if (!/^\d+$/.test(id)) throw err.notFound('Audio not found.');
        const res = await read(() => upstream.getAudio(kind, id));
        return { status: 200, body: res };
      }

      throw err.notFound('Unknown API route.');
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status >= 500) logger.warn?.(`[adapter] ${e.code}: ${e.message}`);
        return { status: e.status || 400, body: e.toJSON() };
      }
      logger.error?.('[adapter] unexpected error', e?.message || e);
      const wrapped = err.unavailable('The adapter hit an unexpected error.', { retryable: false });
      return { status: wrapped.status, body: wrapped.toJSON() };
    }
  };
}
