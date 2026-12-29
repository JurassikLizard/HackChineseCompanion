import test from 'node:test';
import assert from 'node:assert/strict';

import { createDemoAdapter } from '../js/demo-adapter.js';
import { buildSeed, REVIEW_SCHEMA, PRODUCTION_SCHEMA } from '../js/demo-data.js';
import * as N from '../js/normalize.js';
import { HttpAdapter, wrapDemoAdapter } from '../js/api.js';
import { ApiError } from '../js/errors.js';
import { computeStreak, lastNDays, calendarWeeks, sumSeconds, heatLevel } from '../js/stats.js';
import { parseHash, round, isoDate, addDays } from '../js/util.js';

const newAdapter = () => wrapDemoAdapter(createDemoAdapter({ latency: 0, storageKey: `hc.test.${Math.random()}` }));

test('seed: counts and observed card ordering', async () => {
  const seed = buildSeed(new Date(2026, 11, 28, 12));
  const adapter = await newAdapter();
  const due = await adapter.getDueSummary();
  assert.equal(due.dueNow, 34);
  assert.equal(due.counts.weak, 34);
  assert.equal(due.counts.strong, 15);
  assert.equal(due.counts.studied, 49);
  assert.equal(due.counts.hard, 4);
  assert.equal(due.defaults.words, 10);

  const weak = Object.values(seed.words).filter((w) => w.status === 'weak').sort((a, b) => b.daysOverdue - a.daysOverdue);
  assert.deepEqual(
    weak.slice(0, 10).map((w) => w.simplified),
    ['唱歌', '知道', '钱', '生日', '生病', '学习', '太', '少', '号', '谁'],
  );
  assert.deepEqual(
    weak.slice(10, 20).map((w) => w.simplified),
    ['真', '帮助', '玩', '眼睛', '宾馆', '先生', '多', '穿', '报纸', '能'],
  );
});

test('demo session: observed create → cards → attempts → local close flow', async () => {
  const adapter = await newAdapter();
  const session = await adapter.createSession({ limit: 'words', words: 10, minutes: 10, mode: 'everyday', userFocusIds: [] });
  assert.equal(session.cards.length, 10);
  assert.deepEqual(
    session.cards.map((c) => c.wordId),
    [133326, 184840, 214489, 180673, 180808, 142055, 139603, 144929, 200849, 204913],
  );
  assert.equal(session.studySessionId, undefined); // façade shape uses sessionId
  assert.ok(session.sessionId > 2329930);
  assert.equal(session.schemas.review.length, 4);
  assert.equal(session.schemas.production.length, 2);
  assert.equal(session.training.trainProduction, true);

  const loaded = await adapter.loadCards(session.sessionId, []);
  assert.deepEqual(loaded, { cards: [] });
  await assert.rejects(() => adapter.loadCards(session.sessionId + 999, []), (err) => err instanceof ApiError && err.code === 'session_expired');

  // pass on first card
  const first = session.cards[0];
  const accepted = await adapter.submitAttempt(session.sessionId, { wordId: first.wordId, result: 'pass', elapsedStudyTime: 6.435 });
  assert.equal(accepted.accepted, true);
  // duplicates are refused by the demo adapter (attempts are non-idempotent upstream)
  await assert.rejects(
    () => adapter.submitAttempt(session.sessionId, { wordId: first.wordId, result: 'fail', elapsedStudyTime: 7 }),
    (err) => err.code === 'already_recorded',
  );
  // unknown word / bad result / foreign session
  await assert.rejects(() => adapter.submitAttempt(session.sessionId, { wordId: 777777, result: 'pass', elapsedStudyTime: 7 }), (err) => err.code === 'upstream_rejected');
  await assert.rejects(() => adapter.submitAttempt(session.sessionId, { wordId: session.cards[1].wordId, result: 'block', elapsedStudyTime: 7 }), (err) => err.code === 'upstream_rejected');
  await assert.rejects(() => adapter.submitAttempt(1, { wordId: first.wordId, result: 'pass', elapsedStudyTime: 7 }), (err) => err.code === 'session_expired');

  // fail on second card: still leaves the due bucket (server schedules a short interval)
  const second = session.cards[1];
  await adapter.submitAttempt(session.sessionId, { wordId: second.wordId, result: 'fail', elapsedStudyTime: 10.122 });

  const due = await adapter.getDueSummary();
  assert.equal(due.dueNow, 32);
  assert.equal(due.counts.weak, 32);
  assert.equal(due.counts.strong, 17);

  const passed = await adapter.getWord(133326);
  assert.equal(passed.status, 'strong');
  assert.equal(passed.userWord.lifetimeSuccessTotal, 2);
  assert.ok(passed.userWord.interval > 20);
  assert.equal(passed.attempts[0].result, 'pass');
  assert.equal(passed.attempts[0].studySessionId, session.sessionId);

  const failed = await adapter.getWord(184840);
  assert.equal(failed.status, 'strong');
  assert.equal(failed.userWord.lifetimeFailTotal, 4);
  assert.ok(failed.userWord.interval > 0 && failed.userWord.interval < 4);
  assert.equal(failed.attempts[0].result, 'fail');

  const progress = await adapter.getProgress();
  assert.equal(progress.sessions.everyday, 73); // 72 → 73, as after one observed session
  assert.equal(progress.sessions.total, 75);
  assert.equal(progress.counts.due_now, 32);
  assert.equal(progress.forecast.days.length, 365);
  assert.equal(progress.history.length, 60);
  assert.ok(progress.forecast.buckets['30'] >= 32);

  const done = await adapter.completeSession(session.sessionId, 30);
  assert.equal(done.completed, true);
  assert.equal(done.attemptedCount, 2);
  assert.equal(done.counts.due_now, 32);
  await assert.rejects(() => adapter.loadCards(session.sessionId, []), (err) => err.code === 'session_expired');

  // completing again is an idempotent local close
  const doneAgain = await adapter.completeSession(session.sessionId, 30);
  assert.equal(doneAgain.completed, true);
});

test('demo session: only 5 words, and empty session when due pool is exhausted', async () => {
  const adapter = await newAdapter();
  const small = await adapter.createSession({ words: 5, limit: 'words', minutes: 10, mode: 'everyday' });
  assert.equal(small.cards.length, 5);
  assert.equal(small.limitValue, 5);
  for (const c of small.cards) await adapter.submitAttempt(small.sessionId, { wordId: c.wordId, result: 'pass', elapsedStudyTime: 3 });
  await adapter.completeSession(small.sessionId, 20);
  assert.equal((await adapter.getDueSummary()).dueNow, 29);

  // unsupported modes surface not_supported instead of guessing
  await assert.rejects(() => adapter.createSession({ mode: 'cram' }), (err) => err.code === 'not_supported');

  const big = await adapter.createSession({ words: 50, limit: 'words', minutes: 10, mode: 'everyday' });
  assert.equal(big.cards.length, 29);
});

test('demo: dashboard display preferences whitelist', async () => {
  const adapter = await newAdapter();
  let res = await adapter.setDashboardStat('dashboardCharsStat', 'coverage');
  assert.deepEqual(res, { option: 'dashboardCharsStat', choice: 'coverage', persisted: true });
  const progress = await adapter.getProgress();
  assert.equal(progress.preferences.dashboardCharsStat, 'coverage');

  await assert.rejects(() => adapter.setDashboardStat('darkMode', 'false'), (err) => err.code === 'not_supported');
  await assert.rejects(() => adapter.setDashboardStat('dashboardCharsStat', 'bogus'), (err) => err.code === 'not_supported');
});

test('demo: lists catalogue and list details', async () => {
  const adapter = await newAdapter();
  const lists = await adapter.getLists();
  assert.equal(lists.userLists.length, 2);
  const refs = lists.userLists.map((l) => l.ref);
  assert.ok(refs.includes('exam:2:3'));
  assert.ok(refs.includes('custom:59553'));

  const exam = await adapter.getList({ ref: 'exam:2:3' });
  assert.equal(exam.title, 'HSK 2.0 Level 2');
  assert.equal(exam.items.length, 79); // 49 studied + 30 unstudied
  assert.equal(exam.counts.weak, 34);
  assert.equal(exam.counts.strong, 15);
  assert.equal(exam.counts.unstudied, 30);
  assert.equal(exam.counts.total, 79);
  assert.ok(exam.items.some((it) => it.status === 'unstudied' && it.interval === null));

  const personal = await adapter.getList({ ref: 'custom:59553' });
  assert.equal(personal.items.length, 0);
  assert.equal(personal.status, 'complete');

  await assert.rejects(() => adapter.getList({ ref: 'community:9001' }), (err) => err.code === 'not_found');
});

test('normalisers accept raw upstream-style props as well as proposed façade shapes', () => {
  // due summary from raw dashboard props
  const due = N.normalizeDueSummary({
    wordCountsByStatus: { weak: 10, strong: 5, due_now: 10, studied: 15 },
    userLists: [{ id: 5, name: 'My list', num_weak: 8, num_unstudied: 2 }],
    preferredStudyWords: 12,
    desiredStudyDuration: 15,
  });
  assert.equal(due.dueNow, 10);
  assert.equal(due.defaults.words, 12);
  assert.equal(due.defaults.minutes, 15);
  assert.equal(due.lists[0].numWeak, 8);

  // raw /study StudySession props
  const session = N.normalizeSession({
    studySessionId: 2329931,
    limitType: 'words',
    limitValue: 10,
    numWeakMemories: 133,
    wordIds: [133326],
    initCards: [{
      type: 'weak', word_id: 133326, simplified: '唱歌', traditional: '唱歌',
      epinyin: 'chàng gē', opinyin: 'chàng gē', etones: '41', otones: '41',
      common_definitions: ['to sing a song'], hard: false, note: null,
      sentence: { id: 535, simplified: '我唱歌不好听。', english: "I can't sing well.", pinyin: 'Wǒ chànggē bù hǎotīng.' },
      word_audio_url: 'https://example.invalid/w.mp3', sentence_audio_url: 'https://example.invalid/s.mp3',
    }],
    reviewSchema: REVIEW_SCHEMA,
    productionSchema: PRODUCTION_SCHEMA,
    trainProduction: true,
    dark: true,
    characterSet: 'simplified',
    token: 'secret-token-should-not-leak',
    study2Eligible: false,
  });
  assert.equal(session.sessionId, 2329931);
  assert.equal(session.cards[0].wordId, 133326);
  assert.deepEqual(session.cards[0].definitions, [{ text: 'to sing a song', kind: 'common' }]);
  assert.equal(session.schemas.review.length, 4);
  assert.equal(session.training.trainProduction, true);
  assert.equal(session.display.characterSet, 'simplified');
  assert.equal(session.unsupportedFlow, false);
  assert.equal(JSON.stringify(session).includes('secret-token'), false);

  // v2 flag is surfaced rather than silently running the old flow
  const v2 = N.normalizeSession({ studySessionId: 1, cards: [], study2Eligible: true });
  assert.equal(v2.unsupportedFlow, true);

  // raw Dashboard props
  const progress = N.normalizeProgress({
    wordCountsByStatus: { studied: 163, weak: 123, strong: 40, due_now: 123, chars_studied: '87', chars_seen: '192' },
    studySessionStats: { everyday: 74, total: 76 },
    attemptsStats: { attempts: [{ month_abbr: 'jan', count: 231 }], one_year_max: 587, lifetime: 1295 },
    velocityStats: { lifetime: 0.46, days_7: 0.0 },
    retentionStats: { lifetime: 0.69 },
    futureReviews: { days: [{ 'date-m': 'Dec', 'date-d': '29', 'date-wd': 'Tu', reviews: 0 }, { 'date-m': 'Feb', 'date-d': '22', 'date-wd': 'Mo', reviews: 1 }], 30: 123, 365: 123 },
    historicBrainRecords: [{ num_words_known: 163, num_words_strong: 40, num_words_weak: 123, date: 'Dec 27' }],
    consistency: { 2026: { 12: { days_with_elapsed_time_over_300: 1, days: { 27: 800, 28: 900 } } } },
    userPreferences: { dashboardCharsStat: 'studied' },
  });
  assert.equal(progress.counts.due_now, 123);
  assert.equal(progress.sessions.everyday, 74);
  assert.equal(progress.forecast.days[1].reviews, 1);
  assert.equal(progress.forecast.days[0].label, 'Dec 29');
  assert.equal(progress.forecast.buckets['30'], 123);
  assert.equal(progress.forecast.buckets['180'], null);
  assert.equal(progress.history[0].strong, 40);
  assert.equal(progress.preferences.dashboardCharsStat, 'studied');

  // raw word detail (Dictionary/Entry style)
  const detail = N.normalizeWordDetail({
    word: { id: 212376, simplified: '都', traditional: '都', english: 'all/both/entirely', epinyin: 'dōu', opinyin: 'dōu' },
    commonDefinitions: ['all', 'both', 'entirely'],
    sentences: [{ id: 230, simplified: '每个人都有自己的梦想。', english: 'Everyone has their own dreams.' }],
    compounds: [{ id: 221858, simplified: '首都', opinyin: 'shǒu dū', definitions: [{ text: 'capital (city)', kind: 'common' }], status: 'strong' }],
    components: [],
    listsWithWord: [{ name: 'HSK 2.0 Level 1', id: 7, url: '/exams/x' }],
    userWord: { id: 14780739, word_id: 212376, interval: 120.83, lifetime_fail_total: 6, lifetime_success_total: 5, review_due_date: '2027-03-03T08:32:18.602-05:00' },
    userWordStatus: 'strong',
    userWordBaseStatus: 'strong',
    isHard: false,
    isSnoozed: false,
    userWordNote: { id: null, note: '', created_at: null },
    wordAttempts: [{ id: 81041212, study_session_id: 2273373, result: 'pass', attempt_date: '2026-11-02T12:36:08.561-05:00', interval: 120, new: false, assumed_known: false }],
    viewer: { loggedIn: true, admin: false, activeSubscription: true },
  });
  assert.equal(detail.word.simplified, '都');
  assert.equal(detail.definitions.length, 3);
  assert.equal(detail.status, 'strong');
  assert.equal(detail.userWord.lifetimeFailTotal, 6);
  assert.equal(detail.attempts[0].studySessionId, 2273373);
  assert.equal(detail.attempts[0].result, 'pass');
  assert.equal(detail.compounds[0].simplified, '首都');
  assert.equal(detail.listsWithWord[0].name, 'HSK 2.0 Level 1');
  assert.equal(detail.note.text, '');

  // raw ListView props
  const list = N.normalizeListDetail({
    focusId: 6, customFocusId: null, userFocusId: 210277, originalStatus: 'queued',
    originalListTitle: 'HSK 2.0 Level 2',
    listWordsObject: {
      1: { wordId: 1, simplified: '一', opinyin: 'yī', definitions: [{ text: 'one', kind: 'common' }], status: 'strong', interval: 295.9, isHard: false },
      2: { wordId: 2, simplified: '二', opinyin: 'èr', definitions: [{ text: 'two', kind: 'common' }], status: 'unstudied', interval: null, isHard: false },
    },
  }, 'exam:2:3');
  assert.equal(list.title, 'HSK 2.0 Level 2');
  assert.equal(list.items.length, 2);
  assert.equal(list.counts.strong, 1);
  assert.equal(list.counts.unstudied, 1);
  assert.equal(list.status, 'queued');

  // word snapshot (items shape and raw-ish shape)
  const snap = N.normalizeWordSnapshot({ items: [{ wordId: 1, simplified: '大', opinyin: 'dà', definitions: [{ text: 'big', kind: 'common' }], status: 'weak', daysOverdue: 115 }], total: 1 });
  assert.equal(snap.items[0].daysOverdue, 115);
  assert.equal(snap.items[0].definitions[0].text, 'big');

  // audio URL variants
  assert.equal(N.normalizeAudioUrl({ data: { word_audio_url: 'https://s3.example/w' } }, 'word'), 'https://s3.example/w');
  assert.equal(N.normalizeAudioUrl({ data: { sentence_audio_url: 'https://s3.example/s' } }, 'sentence'), 'https://s3.example/s');
  assert.equal(N.normalizeAudioUrl({ url: 'https://s3.example/u' }, 'word'), 'https://s3.example/u');
  assert.equal(N.normalizeAudioUrl({}, 'word'), null);
});

test('HttpAdapter: paths, headers, bodies and error mapping', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/study-sessions')) return new Response(JSON.stringify({ sessionId: 2329931, studySessionId: 2329931, cards: [], wordIds: [], schemas: { review: [], new: [], production: [] } }), { status: 200 });
    if (url.endsWith('/attempts')) return new Response(JSON.stringify({ accepted: true }), { status: 200 });
    if (url.endsWith('/preferences/dashboard-stat')) return new Response(JSON.stringify({ error: { code: 'not_supported', message: 'nope', retryable: false } }), { status: 422 });
    if (url.endsWith('/words/404')) return new Response(JSON.stringify({ error: { code: 'not_found', message: 'Word missing', retryable: false } }), { status: 404 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const api = new HttpAdapter({ baseUrl: 'https://adapter.example/api/v1/', token: 'tok123', fetchImpl: fakeFetch });

  const session = await api.createSession({ limit: 'words', words: 10, minutes: 10, mode: 'everyday', userFocusIds: [] });
  assert.equal(session.sessionId, 2329931);
  assert.equal(calls[0].url, 'https://adapter.example/api/v1/study-sessions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok123');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), { limit: 'words', words: 10, minutes: 10, mode: 'everyday', userFocusIds: [] });

  await api.loadCards(2329931, []);
  assert.equal(calls[1].url, 'https://adapter.example/api/v1/study-sessions/2329931/cards');
  assert.deepEqual(JSON.parse(calls[1].init.body), { excludeWordIds: [] });

  await api.submitAttempt(2329931, { wordId: 133326, result: 'pass', elapsedStudyTime: 6.435 });
  assert.equal(calls[2].url, 'https://adapter.example/api/v1/study-sessions/2329931/attempts');
  assert.deepEqual(JSON.parse(calls[2].init.body), { wordId: 133326, result: 'pass', elapsedStudyTime: 6.435 });

  await api.completeSession(2329931, 42.5);
  assert.equal(calls[3].url, 'https://adapter.example/api/v1/study-sessions/2329931/complete');
  assert.equal(calls[3].init.method, 'POST');

  await assert.rejects(
    () => api.setDashboardStat('darkMode', 'true'),
    (err) => err instanceof ApiError && err.code === 'not_supported' && err.status === 422,
  );
  assert.equal(calls[4].init.method, 'PATCH');
  assert.equal(calls[4].url, 'https://adapter.example/api/v1/preferences/dashboard-stat');

  await assert.rejects(() => api.getWord(404), (err) => err.code === 'not_found' && err.status === 404);

  await api.getList({ kind: 'exam', id: 3, ref: null, preferKindId: true });
  assert.equal(calls[6].url, 'https://adapter.example/api/v1/lists/exam/3');
  await api.getList({ ref: 'exam:2:3' });
  assert.equal(calls[7].url, 'https://adapter.example/api/v1/lists/exam%3A2%3A3');

  // non-JSON OK response maps to upstream_rejected
  const badApi = new HttpAdapter({ baseUrl: '/api/v1', fetchImpl: async () => new Response('<html>hi</html>', { status: 200 }) });
  await assert.rejects(() => badApi.getDueSummary(), (err) => err.code === 'upstream_rejected');

  // network failure maps to retryable upstream_unavailable
  const offlineApi = new HttpAdapter({ baseUrl: '/api/v1', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(() => offlineApi.getProgress(), (err) => err.code === 'upstream_unavailable' && err.retryable === true);
});

test('derived stats: streak, last N days, calendar weeks', () => {
  const now = new Date(2026, 11, 28, 15, 0, 0);
  const consistency = {
    2026: {
      12: {
        days_with_elapsed_time_over_300: 4,
        days: { 25: 600, 26: 700, 27: 0, 28: 900 },
      },
    },
  };
  const streak = computeStreak(consistency, now);
  // With the 27th at 0 seconds the current streak is just today (1).
  assert.equal(streak.current, 1);
  assert.equal(streak.todaySeconds, 900);

  // If today has no time yet, the streak still counts through yesterday.
  const yesterday = computeStreak({ 2026: { 12: { days: { 25: 600, 26: 700, 27: 500, 28: 0 } } } }, now);
  assert.equal(yesterday.current, 3);

  const three = computeStreak({ 2026: { 12: { days: { 26: 500, 27: 500, 28: 500 } } } }, now);
  assert.equal(three.current, 3);

  const week = lastNDays(consistency, 7, now);
  assert.equal(week.length, 7);
  assert.equal(week[6].key, isoDate(now));
  assert.equal(week[5].seconds, 0);
  assert.equal(week[6].seconds, 900);
  assert.equal(sumSeconds(week), 2200);

  const weeks = calendarWeeks(consistency, 2026);
  assert.ok(weeks.length >= 52 && weeks.length <= 54);
  assert.ok(weeks.every((w) => w.length === 7));
  assert.equal(heatLevel(0), 0);
  assert.equal(heatLevel(900), 3);
  assert.equal(heatLevel(5000), 4);
});

test('utility helpers', () => {
  assert.deepEqual(parseHash('#/words/133326?kind=exam&id=3'), { name: 'words', param: '133326', extra: [], query: { kind: 'exam', id: '3' } });
  assert.deepEqual(parseHash(''), { name: 'home', param: null, extra: [], query: {} });
  assert.equal(parseHash('#/lists/exam%3A2%3A3').param, 'exam:2:3');
  assert.equal(round(6.4354, 3), 6.435);
  assert.equal(isoDate(addDays(new Date(2026, 11, 28, 12), 1)), '2026-12-29');
});
