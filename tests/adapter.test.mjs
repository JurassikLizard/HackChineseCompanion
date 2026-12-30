import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { EncryptedStore } from '../adapter/state.mjs';
import { HackChineseUpstream, parseReactProps, parseMetaCsrf } from '../adapter/upstream.mjs';
import { createFacade } from '../adapter/facade.mjs';
import { encryptPayload, reminderDue, computeStreakForDate, buildReminderMessage, createReminderScheduler, vapidHeaders, ensureVapidKeys, sendWebPush, isValidVapidSubject, DEFAULT_VAPID_SUBJECT } from '../adapter/push.mjs';

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function htmlPage(components, { csrf = 'meta-token' } = {}) {
  const tags = Object.entries(components)
    .map(([cls, props]) => `<div data-react-class="${cls}" data-react-props="${escAttr(JSON.stringify(props))}"></div>`)
    .join('\n');
  return `<!doctype html><html><head><meta name="csrf-token" content="${csrf}" /></head><body>${tags}</body></html>`;
}

function makeUpstreamMock() {
  const state = {
    calls: [],
    prefs: {
      preferredStudyLimit: 'words', preferredStudyWords: 10, desiredStudyDuration: 10,
      study2Eligible: false, dashboardCharsStat: 'studied',
    },
    counts: { weak: 2, strong: 5, due_now: 2, studied: 7, hard: 1, recallable: 5, strong_all_types: 5, chars_studied: '5', chars_seen: '10' },
    signedIn: false,
    attempts: [],
  };
  const headers = (extra = {}) => {
    const h = new Headers({ 'content-type': 'text/html; charset=utf-8' });
    if (Array.isArray(extra)) for (const [k, v] of extra) h.append(k, v);
    else for (const [k, v] of Object.entries(extra)) h.set(k, v);
    return h;
  };
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? String(init.body) : '';
    const cookie = init.headers?.Cookie || init.headers?.cookie || '';
    state.calls.push({ path: u.pathname, method, body, headers: init.headers || {}, cookie });

    if (u.pathname === '/users/sign_in' && method === 'GET') {
      if (state.signedIn && cookie.includes('remember_user_token=remember123')) {
        // Devise redirects already signed-in sessions away from the sign-in page.
        return new Response('', { status: 302, headers: headers([['location', '/dashboard']]) });
      }
      return new Response(htmlPage({}, { csrf: 'login-token' }).replace('</head>', '<input type="hidden" name="authenticity_token" value="hidden-token"/></head>'), {
        status: 200, headers: headers([['set-cookie', '_hackchinese_session=pre; Path=/; HttpOnly; Secure']]),
      });
    }
    if (u.pathname === '/users/sign_in' && method === 'POST') {
      const form = new URLSearchParams(body);
      if (form.get('authenticity_token') !== 'login-token' || form.get('user[email]') !== 'me@example.com' || form.get('user[password]') !== 'secret') {
        return new Response('bad', { status: 422, headers: headers() });
      }
      state.signedIn = true;
      const h = headers([['location', '/dashboard'], ['content-type', 'text/html']]);
      h.append('set-cookie', '_hackchinese_session=post; Path=/; HttpOnly; Secure');
      h.append('set-cookie', 'remember_user_token=remember123; Path=/; Expires=Thu, 28 Jan 2027 22:43:08 GMT; HttpOnly; Secure');
      return new Response('', { status: 302, headers: h });
    }

    const authed = state.signedIn && cookie.includes('remember_user_token=remember123');
    if (!authed) {
      const h = headers([['location', '/users/sign_in']]);
      return new Response('', { status: 302, headers: h });
    }

    if (u.pathname === '/dashboard') {
      const prefs = { ...state.prefs };
      const props = {
        token: 'dash-token',
        userPreferences: prefs,
        wordCountsByStatus: { ...state.counts },
        userFocuses: [
          { id: 176741, name: 'Personal List', num_unstudied: 0, num_weak: 0, num_strong: 0, link: '/custom_focuses/59553', visibility: 'private' },
          { id: 210277, name: 'HSK 2.0 Level 2', num_unstudied: 3, num_weak: 2, num_strong: 5, link: '/exams/HSK%202.0%20(2011)/exam_levels/3', visibility: 'official' },
        ],
        consistency: { 2026: { 12: { days: { 27: 600, 28: 900 } } } },
        studySessionStats: { everyday: 3, total: 4 },
        attemptsStats: { attempts: [{ month_abbr: 'Dec', count: 10 }], one_year_max: 100, lifetime: 500 },
        velocityStats: { lifetime: 1.2, days_7: 0.5 },
        retentionStats: { lifetime: 0.8, days_7: 0.9 },
        futureReviews: { 30: 2, days: [{ 'date-m': 'Dec', 'date-d': '29', 'date-wd': 'Tu', reviews: 2 }] },
        historicBrainRecords: [{ num_words_known: 7, num_words_strong: 5, num_words_weak: 2, date: 'Dec 28' }],
        memoryDecayPaused: false,
        userRange: 30,
        userVocabGrowthRange: 60,
      };
      return new Response(htmlPage({ Dashboard: props }), {
        status: 200, headers: headers([['set-cookie', `_hackchinese_session=rot-${state.calls.length}; Path=/; HttpOnly; Secure`]]),
      });
    }
    if (u.pathname === '/study_sessions/new') {
      const props = {
        token: 'launcher-token', cramMode: false, desiredStudyDuration: 10, preferredStudyLimit: 'words', preferredStudyWords: 10,
        wordCountsByStatus: { ...state.counts }, userFoundationLevel: 16, assumptionCheckQuota: 5, newWordQuota: 10,
        numUnstudiedWordsInQueue: 3,
        userLists: [{ id: 176741, name: 'Personal List', num_unstudied: 0, num_weak: 0, num_strong: 0, link: '/custom_focuses/59553', visibility: 'private' }],
        blackFridayPercentOff: null,
      };
      return new Response(htmlPage({ SimpleStaticLauncher: props }), { status: 200, headers: headers() });
    }
    if (u.pathname === '/study_sessions/create' && method === 'POST') {
      if (init.headers['X-CSRF-Token'] !== 'dash-token') return new Response('csrf', { status: 422, headers: headers() });
      const parsed = JSON.parse(body);
      state.created = parsed;
      return new Response(JSON.stringify({ path: '/study' }), { status: 200, headers: headers({ 'content-type': 'application/json' }) });
    }
    if (u.pathname === '/study') {
      const cards = [133326, 184840].map((id, i) => ({
        type: 'weak', word_id: id, simplified: i === 0 ? '唱歌' : '知道', traditional: i === 0 ? '唱歌' : '知道',
        epinyin: i === 0 ? 'chàng gē' : 'zhī dào', opinyin: i === 0 ? 'chàng gē' : 'zhī dào',
        common_definitions: ['def'], hard: false, note: null,
        sentence: { id: 555, simplified: '例句', english: 'example', pinyin: 'lì jù' },
        word_audio_url: 'https://s3.example/w.mp3', sentence_audio_url: 'https://s3.example/s.mp3',
      }));
      const props = {
        studySessionId: 4242, limitType: 'words', limitValue: 2, numWeakMemories: 2,
        token: 'study-token', initCards: cards, wordIds: cards.map((c) => c.word_id),
        reviewSchema: [{ character: true, q_pinyin: true, r_no_think_so: true }],
        newSchema: [{ character: true, q_pinyin: true, r_no_think_so: true }],
        productionSchema: [{ english: true, q_pinyin_from_english: true, r_no_think_so: true }],
        trainProduction: true, characterSet: 'simplified', userAutoPlay: true,
      };
      return new Response(htmlPage({ StudySession: props }), { status: 200, headers: headers() });
    }
    if (u.pathname === '/study_sessions/load_cards' && method === 'POST') {
      if (init.headers['X-CSRF-Token'] !== 'study-token') return new Response('csrf', { status: 422, headers: headers() });
      return new Response(JSON.stringify({ cards: [] }), { status: 200, headers: headers({ 'content-type': 'application/json' }) });
    }
    if (u.pathname === '/attempts' && method === 'POST') {
      if (init.headers['X-CSRF-Token'] !== 'study-token') return new Response('csrf', { status: 422, headers: headers() });
      const parsed = JSON.parse(body);
      state.attempts.push(parsed);
      state.counts = { ...state.counts, weak: 1, due_now: 1, strong: 6, studied: 7 };
      return new Response(JSON.stringify({ message: 'attempts created successfully' }), { status: 200, headers: headers({ 'content-type': 'application/json' }) });
    }
    if (u.pathname === '/words') {
      const props = {
        token: 'words-token',
        userWordsObject: {
          184840: { userWordId: 2, wordId: 184840, status: 'weak', baseStatus: 'weak', opinyin: 'zhī dào', spinyin: 'zhidao', simplified: '知道', traditional: '知道', interval: 2, daysSinceLastReview: 1, daysOverdue: 2, strength: 0, lifetimeFailTotal: 1, lifetimeSuccessTotal: 1, definitions: [{ text: 'to know', kind: 'common' }], isHard: false },
          133326: { userWordId: 1, wordId: 133326, status: 'strong', baseStatus: 'strong', opinyin: 'chàng gē', spinyin: 'changge', simplified: '唱歌', traditional: '唱歌', interval: 100, daysSinceLastReview: 0, daysOverdue: 0, strength: 90, lifetimeFailTotal: 0, lifetimeSuccessTotal: 2, definitions: [{ text: 'to sing', kind: 'common' }], isHard: true },
        },
      };
      return new Response(htmlPage({ UserWords: props }), { status: 200, headers: headers() });
    }
    if (u.pathname === '/words/133326') {
      const props = {
        token: 'word-token',
        word: { id: 133326, simplified: '唱歌', traditional: '唱歌', epinyin: 'chàng gē', opinyin: 'chàng gē', english: 'to sing' },
        commonDefinitions: ['to sing a song'],
        sentences: [{ id: 555, simplified: '我唱歌不好听。', english: "I can't sing well.", pinyin: 'Wǒ chànggē bù hǎotīng.' }],
        compounds: [], components: [],
        listsWithWord: [{ name: 'HSK 2.0 Level 2', id: 3, url: '/exams/x' }], userListsWithWord: [],
        userWord: { id: 1, word_id: 133326, interval: 100, lifetime_fail_total: 0, lifetime_success_total: 2, review_due_date: '2027-01-01T00:00:00Z' },
        userWordStatus: 'strong', userWordBaseStatus: 'strong', isHard: true, isSnoozed: false, snoozeExpiresIn: null,
        userWordNote: { note: '' }, wordAttempts: [{ id: 1, study_session_id: 4242, word_id: 133326, result: 'pass', attempt_date: '2026-12-28T00:00:00Z', interval: 100 }],
        viewer: { loggedIn: true },
      };
      return new Response(htmlPage({ 'Dictionary/Entry': props }), { status: 200, headers: headers() });
    }
    if (u.pathname === '/lists') {
      const props = {
        token: 'lists-token',
        userFocuses: [
          { id: 176741, name: 'Personal List', num_unstudied: 0, num_weak: 0, num_strong: 0, link: '/custom_focuses/59553', visibility: 'private' },
          { id: 210277, name: 'HSK 2.0 Level 2', num_unstudied: 3, num_weak: 2, num_strong: 5, link: '/exams/HSK%202.0%20(2011)/exam_levels/3', visibility: 'official' },
        ],
        personalLists: [{ id: 59553, name: 'Personal List', personal: true, user_id: 39858, desc: 'me@example.com', visibility: 'private' }],
        privateLists: [{ id: 59553, name: 'Personal List', personal: true, user_id: 39858, desc: 'me@example.com', visibility: 'private' }],
        communityLists: [{ id: 60372, name: 'Idioms', desc: '500 idioms', visibility: 'community' }],
        exams: [{ id: 2, name: 'YCT' }, { id: 1, name: 'HSK 2.0 (2011)' }],
        textbooks: [{ id: 1, title: 'HSK Standard Course', desc: 'Book' }],
        topics: [], frequencyLists: [], popularLists: [], thirdParties: [], schools: [], gradedReaders: [], communities: [], podcasts: [], sharedLists: [], syncLists: [],
      };
      return new Response(htmlPage({ TopNav: props }), { status: 200, headers: headers() });
    }
    if (u.pathname === '/custom_focuses/59553') {
      const props = {
        token: 'custom-token', focusId: 70844, customFocusId: 59553, userFocusId: 176741,
        originalStatus: 'complete', originalListTitle: 'Personal List', listWordsObject: {}, exitPath: '/custom_focuses/59553',
      };
      return new Response(htmlPage({ ListView: props }), { status: 200, headers: headers() });
    }
    if (u.pathname.startsWith('/exams/') && u.pathname.includes('/exam_levels/3')) {
      const list = {
        token: 'exam-token', focusId: 6, customFocusId: null, userFocusId: 210277,
        originalStatus: 'queued', originalListTitle: 'HSK 2.0 Level 2',
        listWordsObject: {
          133326: { wordId: 133326, simplified: '唱歌', opinyin: 'chàng gē', definitions: [{ text: 'to sing', kind: 'common' }], status: 'strong', interval: 100, isHard: false },
          999: { wordId: 999, simplified: '新', opinyin: 'xīn', definitions: [{ text: 'new', kind: 'common' }], status: 'unstudied', interval: null, isHard: false },
        },
        exitPath: '/exams/HSK%202.0%20(2011)/exam_levels/3',
      };
      const topNav = { token: 'meta-token', exam: { id: 1, name: 'HSK 2.0 (2011)' }, examLevel: { id: 3, name: 'HSK 2.0 Level 2', exam_id: 1 } };
      return new Response(htmlPage({ TopNav: topNav, ListView: list }), { status: 200, headers: headers() });
    }
    if (u.pathname === '/set_study_options' && method === 'POST') {
      if (init.headers['X-CSRF-Token'] !== 'dash-token') return new Response('csrf', { status: 422, headers: headers() });
      const parsed = JSON.parse(body);
      state.prefs[parsed.option] = parsed.choice;
      return new Response('$("#x").html("ok")', { status: 200, headers: headers({ 'content-type': 'text/javascript' }) });
    }
    if (u.pathname === '/word_audio/133326') {
      if (init.headers['X-CSRF-Token'] !== 'word-token') return new Response('csrf', { status: 422, headers: headers() });
      return new Response(JSON.stringify({ data: { word_audio_url: 'https://s3.example/w.mp3?sig=1' } }), { status: 200, headers: headers({ 'content-type': 'application/json' }) });
    }
    if (u.pathname === '/sentence_audio/555') {
      if (!['words-token', 'word-token'].includes(init.headers['X-CSRF-Token'])) return new Response('csrf', { status: 422, headers: headers() });
      return new Response(JSON.stringify({ data: { sentence_audio_url: 'https://s3.example/s.mp3?sig=1' } }), { status: 200, headers: headers({ 'content-type': 'application/json' }) });
    }
    return new Response('not found', { status: 404, headers: headers() });
  };
  return { fetchImpl, state };
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-adapter-test-'));
  const store = new EncryptedStore({ dataDir: dir, secret: 'test-secret' });
  const mock = makeUpstreamMock();
  const upstream = new HackChineseUpstream({
    baseUrl: 'https://www.hackchinese.com',
    fetchImpl: mock.fetchImpl,
    getCookies: () => store.getCookies(),
    setCookies: (c) => store.setCookies(c),
  });
  const sent = [];
  const sendPush = async (sub, payload, vapid) => { sent.push({ sub, payload, vapid }); return { status: 201 }; };
  const facade = createFacade({ store, upstream, env: {}, sendPush, logger: { warn() {}, error() {} } });
  return { dir, store, upstream, facade, mock, sent };
}

test('adapter: props parsing, entity decoding and meta csrf', () => {
  const html = htmlPage({ Dashboard: { token: 't', name: 'Ä & "quoted" <x>' } }, { csrf: 'meta-1' });
  assert.equal(parseMetaCsrf(html), 'meta-1');
  const props = parseReactProps(html);
  assert.equal(props.Dashboard.token, 't');
  assert.equal(props.Dashboard.name, 'Ä & "quoted" <x>');
});

test('adapter: login, cookie rotation, encrypted state and full old-flow façade', async () => {
  const { dir, store, facade, mock, upstream } = setup();
  try {
    // Unauthenticated API call is rejected.
    let r = await facade({ method: 'GET', pathname: '/api/v1/study/due-summary' });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'unauthenticated');

    // Login through the adapter.
    r = await facade({ method: 'POST', pathname: '/api/v1/auth/login', body: { email: 'me@example.com', password: 'secret' } });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    const auth = { authorization: `Bearer ${r.body.token}` };
    const loginCall = mock.state.calls.find((c) => c.path === '/users/sign_in' && c.method === 'POST');
    assert.ok(loginCall.body.includes('authenticity_token=login-token'));
    assert.ok(!loginCall.body.includes('hidden-token'));

    // Cookies are encrypted at rest and rotate after responses.
    const rawState = fs.readFileSync(store.statePath, 'utf8');
    assert.equal(rawState.includes('remember123'), false);
    assert.equal(rawState.includes('me@example.com'), false);
    assert.match(store.getCookies()._hackchinese_session.value, /^rot-/);

    // Due summary
    r = await facade({ method: 'GET', pathname: '/api/v1/study/due-summary', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.dueNow, 2);
    assert.equal(r.body.defaults.words, 10);
    assert.equal(r.body.lists.length, 2);
    assert.equal(r.body.lists[1].ref, 'exam:HSK 2.0 (2011):3');
    assert.equal(JSON.stringify(r.body).includes('token'), false);

    // Launcher
    r = await facade({ method: 'GET', pathname: '/api/v1/study/launcher', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.preferredStudyWords, 10);
    assert.equal(r.body.userLists[0].ref, 'custom:59553');

    // Progress
    r = await facade({ method: 'GET', pathname: '/api/v1/progress', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.counts.chars_studied, 5);
    assert.equal(r.body.preferences.dashboardCharsStat, 'studied');
    assert.equal(r.body.forecast.buckets['30'], 2);
    assert.equal(JSON.stringify(r.body).includes('dash-token'), false);

    // Words + word detail
    r = await facade({ method: 'GET', pathname: '/api/v1/words', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 2);
    assert.equal(r.body.items[0].wordId, 133326); // sorted by wordId
    r = await facade({ method: 'GET', pathname: '/api/v1/words/133326', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.word.simplified, '唱歌');
    assert.equal(r.body.attempts[0].result, 'pass');
    assert.equal(JSON.stringify(r.body).includes('word-token'), false);
    r = await facade({ method: 'GET', pathname: '/api/v1/words/nope', headers: auth });
    assert.equal(r.status, 404);

    // Lists: personal list is not duplicated in privateLists; desc email stripped
    r = await facade({ method: 'GET', pathname: '/api/v1/lists', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.catalogue.privateLists.length, 0);
    assert.equal(r.body.catalogue.communityLists[0].ref, 'custom:60372');
    assert.equal(r.body.catalogue.exams[0].ref, null);
    assert.equal(JSON.stringify(r.body).includes('me@example.com'), false);

    r = await facade({ method: 'GET', pathname: '/api/v1/lists/custom/59553', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.title, 'Personal List');
    assert.equal(r.body.kind, 'custom');
    r = await facade({ method: 'GET', pathname: '/api/v1/lists/exam/HSK%202.0%20(2011)/3', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.title, 'HSK 2.0 Level 2');
    assert.equal(r.body.subtitle, 'HSK 2.0 (2011) · HSK 2.0 Level 2');
    assert.equal(Object.keys(r.body.listWordsObject).length, 2);
    // encoded ref route
    r = await facade({ method: 'GET', pathname: `/api/v1/lists/${encodeURIComponent('exam:HSK 2.0 (2011):3')}`, headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.kind, 'exam');

    // Study session: create -> cards -> attempt (one per word, duplicate refused) -> complete
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions', headers: auth, body: { limit: 'words', words: 2, minutes: 10, mode: 'everyday', userFocusIds: [] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.sessionId, 4242);
    assert.equal(r.body.initCards.length, 2);
    assert.equal(JSON.stringify(r.body).includes('study-token'), false);
    assert.deepEqual(mock.state.created, { study_session: { limit: 'words', minutes: 10, words: 2, mode: 'everyday', user_focus_ids: [] } });

    // Unsupported options are rejected without calling upstream.
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions', headers: auth, body: { mode: 'cram' } });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'not_supported');
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions', headers: auth, body: { userFocusIds: [210277] } });
    assert.equal(r.body.error.code, 'not_supported');
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions', headers: auth, body: { limit: 'minutes' } });
    assert.equal(r.body.error.code, 'not_supported');

    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/cards', headers: auth, body: { excludeWordIds: [] } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { cards: [] });

    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/attempts', headers: auth, body: { wordId: 133326, result: 'pass', elapsedStudyTime: 6.435 } });
    assert.equal(r.status, 200);
    assert.equal(r.body.accepted, true);
    assert.deepEqual(mock.state.attempts[0], { study_session_id: 4242, elapsed_study_time: 6.435, attempt: { result: 'pass', word_id: 133326 } });
    // duplicate attempt refused
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/attempts', headers: auth, body: { wordId: 133326, result: 'fail', elapsedStudyTime: 7 } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'already_recorded');
    // unknown word / bad result / wrong session
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/attempts', headers: auth, body: { wordId: 999, result: 'pass', elapsedStudyTime: 7 } });
    assert.equal(r.status, 422);
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/attempts', headers: auth, body: { wordId: 184840, result: 'block', elapsedStudyTime: 7 } });
    assert.equal(r.status, 422);
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/1/attempts', headers: auth, body: { wordId: 184840, result: 'pass', elapsedStudyTime: 7 } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'session_expired');

    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/complete', headers: auth, body: { elapsedStudyTime: 12 } });
    assert.equal(r.status, 200);
    assert.equal(r.body.completed, true);
    assert.equal(r.body.attemptedCount, 1);
    assert.equal(r.body.counts.due_now, 1);
    // completing again is an idempotent local close
    r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions/4242/complete', headers: auth, body: {} });
    assert.equal(r.status, 200);

    // Dashboard stat whitelist + persistence
    r = await facade({ method: 'PATCH', pathname: '/api/v1/preferences/dashboard-stat', headers: auth, body: { option: 'dashboardCharsStat', choice: 'coverage' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { option: 'dashboardCharsStat', choice: 'coverage', persisted: true });
    r = await facade({ method: 'PATCH', pathname: '/api/v1/preferences/dashboard-stat', headers: auth, body: { option: 'darkMode', choice: 'true' } });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'not_supported');
    r = await facade({ method: 'PATCH', pathname: '/api/v1/preferences/dashboard-stat', headers: auth, body: { option: 'dashboardCharsStat', choice: 'bogus' } });
    assert.equal(r.body.error.code, 'not_supported');

    // Audio uses scoped tokens
    r = await facade({ method: 'GET', pathname: '/api/v1/audio/word/133326', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.url, 'https://s3.example/w.mp3?sig=1');
    r = await facade({ method: 'GET', pathname: '/api/v1/audio/sentence/555', headers: auth });
    assert.equal(r.status, 200);
    assert.equal(r.body.url, 'https://s3.example/s.mp3?sig=1');

    // Logout revokes token + wipes jar
    r = await facade({ method: 'POST', pathname: '/api/v1/auth/logout', headers: auth, body: {} });
    assert.equal(r.status, 200);
    r = await facade({ method: 'GET', pathname: '/api/v1/study/due-summary', headers: auth });
    assert.equal(r.status, 401);
    assert.equal(upstream.hasCookies, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('adapter: login works when an upstream session is already stored', async () => {
  const { dir, facade, upstream } = setup();
  try {
    let r = await facade({ method: 'POST', pathname: '/api/v1/auth/login', body: { email: 'me@example.com', password: 'secret' } });
    assert.equal(r.status, 200);
    assert.ok(upstream.hasCookies);

    // Signing in again while the old session cookies are still in the jar must
    // not fail with "upstream_rejected ... (HTTP 302)".
    r = await facade({ method: 'POST', pathname: '/api/v1/auth/login', body: { email: 'me@example.com', password: 'secret' } });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);

    // The stale session must not mask bad credentials either.
    r = await facade({ method: 'POST', pathname: '/api/v1/auth/login', body: { email: 'me@example.com', password: 'wrong' } });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'unauthenticated');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('adapter: v2 study2Eligible accounts are refused with pending review', async () => {
  const { dir, store, facade, mock } = setup();
  try {
    mock.state.prefs.study2Eligible = true;
    mock.state.signedIn = true;
    store.setCookies({ remember_user_token: { value: 'remember123', expiresAt: null } });
    const r = await facade({ method: 'POST', pathname: '/api/v1/study-sessions', headers: { authorization: 'Bearer x' }, body: {} });
    // auth fails first; use anon env facade instead
    assert.equal(r.status, 401);
    const f2 = createFacade({ store, upstream: (await import('../adapter/upstream.mjs')).HackChineseUpstream ? new HackChineseUpstream({
      fetchImpl: mock.fetchImpl, getCookies: () => store.getCookies(), setCookies: (c) => store.setCookies(c),
    }) : null, env: { ADAPTER_ALLOW_ANON: '1' }, logger: { warn() {}, error() {} } });
    const r2 = await f2({ method: 'POST', pathname: '/api/v1/study-sessions', body: {} });
    assert.equal(r2.status, 422);
    assert.equal(r2.body.error.code, 'not_supported_pending_review');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('push: VAPID headers, RFC 8291 encryption shape and reminder logic', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-push-test-'));
  try {
    const store = new EncryptedStore({ dataDir: dir, secret: 'test-secret' });
    const vapid = ensureVapidKeys(store);
    assert.ok(vapid.publicKey.length >= 80);
    assert.equal(vapid.subject, DEFAULT_VAPID_SUBJECT);
    assert.equal(isValidVapidSubject('mailto:admin@localhost'), false);
    assert.equal(isValidVapidSubject('mailto:me@example.com'), false);
    assert.equal(isValidVapidSubject('mailto:me@realdomain.dev'), true);
    assert.equal(isValidVapidSubject('https://hackchinese.com/contact'), true);
    assert.equal(isValidVapidSubject('mailto:me@localhost'), false);
    // Existing placeholder subjects are upgraded in place without changing keys.
    store.state.vapid.subject = 'mailto:admin@localhost';
    assert.equal(ensureVapidKeys(store, 'mailto:admin@localhost').subject, DEFAULT_VAPID_SUBJECT);
    assert.equal(store.state.vapid.publicKey, vapid.publicKey);
    // A mismatched key pair is regenerated instead of causing BadJwtToken forever.
    const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
    store.state.vapid.privateKey = other.export({ format: 'pem', type: 'pkcs8' }).toString();
    const repaired = ensureVapidKeys(store);
    assert.notEqual(repaired.publicKey, vapid.publicKey);
    const headers = vapidHeaders('https://push.example.com/send/abc', vapid);
    assert.match(headers.Authorization, /^vapid t=[^.]+\.[^.]+\.[^,]+, k=/);
    const jwt = /t=([^,]+)/.exec(headers.Authorization)[1];
    const [h, p, s] = jwt.split('.');
    assert.equal(JSON.parse(Buffer.from(h, 'base64url').toString()).alg, 'ES256');
    assert.equal(JSON.parse(Buffer.from(p, 'base64url').toString()).aud, 'https://push.example.com');
    assert.equal(Buffer.from(s, 'base64url').length, 64);

    // Build a valid subscription key pair for the user agent.
    const ecdh = crypto.createECDH('prime256v1');
    const uaPublic = ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    const sub = { endpoint: 'https://push.example.com/send/abc', keys: { p256dh: uaPublic.toString('base64url'), auth: auth.toString('base64url') } };
    const body = encryptPayload(sub, { title: 'Hi', body: 'There' });
    assert.equal(body.length > 21 + 65 + 16, true);
    assert.equal(body.subarray(20, 21)[0], 65);
    assert.equal(body[20 + 65 - 65], body[20]); // salt/header sanity
    // header: salt(16) rs(4)=4096 idlen(1)=65 asPublic(65)
    assert.equal(body.readUInt32BE(16), 4096);
    assert.equal(body[20], 65);

    // Reminder due logic
    const now = new Date('2026-12-28T20:05:00Z');
    assert.equal(reminderDue({ enabled: true, time: '20:00', timezone: 'UTC', lastSentDate: null }, now).localDate, '2026-12-28');
    assert.equal(reminderDue({ enabled: true, time: '21:00', timezone: 'UTC', lastSentDate: null }, now), null);
    assert.equal(reminderDue({ enabled: false, time: '20:00', timezone: 'UTC' }, now), null);
    assert.equal(reminderDue({ enabled: true, time: '20:00', timezone: 'UTC', lastSentDate: '2026-12-28' }, now), null);

    const consistency = { 2026: { 12: { days: { 26: 400, 27: 500, 28: 0 } } } };
    const streak = computeStreakForDate(consistency, { year: 2026, month: 12, day: 28 });
    assert.equal(streak.current, 2);
    assert.equal(streak.todaySeconds, 0);
    const msg = buildReminderMessage({ streak: 2, dueNow: 2, studiedToday: false });
    assert.match(msg.title, /2-day streak/);
    assert.match(msg.body, /2 words due/);
    assert.equal(buildReminderMessage({ streak: 2, dueNow: 2, studiedToday: true }), null);
    const plain = buildReminderMessage({ streak: 2, dueNow: 2, studiedToday: false, includeStreak: false });
    assert.doesNotMatch(plain.title, /streak/);
    assert.match(plain.title, /review/i);

    // subscription stores the notification management options
    const rec = store.upsertSubscription(sub, { enabled: true, time: '20:00', timezone: 'UTC', onlyWhenDue: false, includeStreak: false, skipIfStudied: false });
    assert.equal(rec.reminder.onlyWhenDue, false);
    assert.equal(rec.reminder.includeStreak, false);
    assert.equal(rec.reminder.skipIfStudied, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('push: HTTP/1.1 primary, HTTP/2 fallback and test endpoint diagnostics', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-push-fallback-'));
  try {
    const store = new EncryptedStore({ dataDir: dir, secret: 'test-secret' });
    const vapid = ensureVapidKeys(store);
    const ecdh = crypto.createECDH('prime256v1');
    const sub = {
      endpoint: 'https://push.example.com/send/abc',
      keys: { p256dh: ecdh.generateKeys().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
    };
    let h1Called = false;
    let h2Called = false;
    const res = await sendWebPush(sub, { title: 'Hi' }, vapid, {
      http2PostImpl: async () => { h2Called = true; return { status: 201, body: '' }; },
      httpsPostImpl: async (endpoint, headers, body) => {
        h1Called = true;
        assert.equal(headers['content-encoding'], 'aes128gcm');
        assert.ok(headers.Authorization.startsWith('vapid t='));
        assert.ok(body.length > 0);
        return { status: 201, body: '' };
      },
    });
    assert.equal(h1Called, true);
    assert.equal(h2Called, false);
    assert.equal(res.status, 201);

    // If HTTP/1.1 transport fails, fall back to HTTP/2.
    const res2 = await sendWebPush(sub, { title: 'Hi' }, vapid, {
      httpsPostImpl: async () => { throw new Error('ECONNRESET'); },
      http2PostImpl: async () => ({ status: 201, body: '' }),
    });
    assert.equal(res2.status, 201);

    // A timeout may already have delivered the push, so it must not be retried.
    let retried = false;
    await assert.rejects(() => sendWebPush(sub, { title: 'Hi' }, vapid, {
      httpsPostImpl: async () => { throw new Error('Push service timed out.'); },
      http2PostImpl: async () => { retried = true; return { status: 201 }; },
    }), /timed out/i);
    assert.equal(retried, false);

    // The test route surfaces push service status/message for the UI and logs.
    store.upsertSubscription(sub, { enabled: true });
    const warnings = [];
    const facade = createFacade({
      store,
      upstream: {},
      env: { ADAPTER_ALLOW_ANON: '1' },
      sendPush: async () => ({ status: 403, body: 'VAPID public key mismatch' }),
      logger: { warn: (m) => warnings.push(m), error() {} },
    });
    const r = await facade({ method: 'POST', pathname: '/api/v1/push/test', body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.sent, 0);
    assert.equal(r.body.failed, 1);
    assert.equal(r.body.results[0].status, 403);
    assert.match(r.body.results[0].message, /VAPID public key mismatch/);
    assert.ok(warnings.some((w) => /403/.test(w)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('push: scheduler sends once per day at the chosen local time and handles 410', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-sched-test-'));
  try {
    const store = new EncryptedStore({ dataDir: dir, secret: 'test-secret' });
    const ecdh = crypto.createECDH('prime256v1');
    const uaPublic = ecdh.generateKeys();
    const sub = { endpoint: 'https://push.example.com/send/abc', keys: { p256dh: uaPublic.toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
    store.upsertSubscription(sub, { enabled: true, time: '20:00', timezone: 'UTC' });
    const upstream = {
      async dashboard() {
        return {
          consistency: { 2026: { 12: { days: { 27: 500, 28: 0 } } } },
          wordCountsByStatus: { due_now: 3, weak: 3 },
        };
      },
    };
    const sent = [];
    const scheduler = createReminderScheduler({
      store, upstream, logger: { warn() {}, error() {} },
      now: () => new Date('2026-12-28T20:01:00Z'),
      sendPush: async (s, payload) => { sent.push(payload); return { status: 201 }; },
    });
    await scheduler.tick();
    assert.equal(sent.length, 1);
    assert.match(sent[0].title, /1-day streak/);
    assert.match(sent[0].body, /3 words due/);
    // second tick same day: no duplicate
    await scheduler.tick();
    assert.equal(sent.length, 1);

    // 410 removes the subscription
    store.upsertSubscription(sub, { enabled: true, time: '20:00', timezone: 'UTC' });
    store.updateReminder(sub.endpoint, { lastSentDate: null });
    const scheduler2 = createReminderScheduler({
      store, upstream, logger: { warn() {}, error() {} },
      now: () => new Date('2026-12-29T20:01:00Z'),
      sendPush: async () => ({ status: 410 }),
    });
    await scheduler2.tick();
    assert.equal(store.getSubscriptions().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('push: scheduler respects onlyWhenDue, includeStreak and skipIfStudied options', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-sched-opts-'));
  try {
    const store = new EncryptedStore({ dataDir: dir, secret: 'test-secret' });
    const ecdh = crypto.createECDH('prime256v1');
    const uaPublic = ecdh.generateKeys();
    const sub = { endpoint: 'https://push.example.com/send/abc', keys: { p256dh: uaPublic.toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
    store.upsertSubscription(sub, { enabled: true, time: '20:00', timezone: 'UTC', onlyWhenDue: true, includeStreak: true, skipIfStudied: true });
    const upstream = {
      async dashboard() {
        return {
          consistency: { 2026: { 12: { days: { 27: 500, 28: 0 } } } },
          wordCountsByStatus: { due_now: 0, weak: 0 },
        };
      },
    };
    const sent = [];
    const scheduler = createReminderScheduler({
      store, upstream, logger: { warn() {}, error() {} },
      now: () => new Date('2026-12-28T20:01:00Z'),
      sendPush: async (s, payload) => { sent.push(payload); return { status: 201 }; },
    });
    await scheduler.tick();
    assert.equal(sent.length, 0); // onlyWhenDue and nothing due -> skipped for the day
    assert.equal(store.getSubscriptions()[0].reminder.lastSentDate, '2026-12-28');

    // New day, studied today, but skipIfStudied is disabled -> send without streak count.
    store.upsertSubscription(sub, { enabled: true, time: '20:00', timezone: 'UTC', onlyWhenDue: false, includeStreak: false, skipIfStudied: false });
    const upstreamStudied = {
      async dashboard() {
        return {
          consistency: { 2026: { 12: { days: { 28: 600 } } } },
          wordCountsByStatus: { due_now: 4, weak: 4 },
        };
      },
    };
    const scheduler2 = createReminderScheduler({
      store, upstream: upstreamStudied, logger: { warn() {}, error() {} },
      now: () => new Date('2026-12-29T20:01:00Z'),
      sendPush: async (s, payload) => { sent.push(payload); return { status: 201 }; },
    });
    await scheduler2.tick();
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0].title, /streak/);
    assert.match(sent[0].body, /4 words due/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
