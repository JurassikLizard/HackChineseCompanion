// In-browser DEMO implementation of the proposed /api/v1 façade.
// It mirrors the observed protocol (create → /study cards → load_cards → attempts → local close)
// against synthetic data and persists its state in localStorage so the demo survives reloads.

import { ApiError } from './errors.js';
import { addDays, clamp, isoDate, round, seededRandom } from './util.js';
import {
  buildCounts, buildSeed, extraListEntries, CATALOGUE, MONTH_ABBR, NEW_SCHEMA,
  PRODUCTION_SCHEMA, REVIEW_SCHEMA, CUSTOM_TONE_COLORS, RELATIONS,
} from './demo-data.js';

const STORAGE_KEY = 'hc.demo.state.v2';
const USER_ID = 39858;
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const HSK_REF = 'exam:2:3';
const PERSONAL_REF = 'custom:59553';

const ALLOWED_PREFS = {
  dashboardVocabSizeStat: ['studied', 'recallable'],
  dashboardCharsStat: ['studied', 'seen', 'coverage'],
  dashboardReviewsStat: ['lifetime', 'current_month'],
  dashboardVelocityStat: ['lifetime', 'days_365', 'days_180', 'days_90', 'days_30', 'days_7'],
  dashboardRetentionStat: ['lifetime', 'days_365', 'days_180', 'days_90', 'days_30', 'days_7'],
};

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function startOfDay(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 12, 0, 0, 0);
}

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* demo keeps working in memory when storage is unavailable */
  }
}

export function createDemoAdapter({ latency = 110, storageKey = STORAGE_KEY } = {}) {
  let state = loadState();

  function freshState() {
    const seed = buildSeed(new Date());
    seed.consistencyBuiltOn = isoDate(new Date());
    seed.notes = {};
    seed.attemptCounter = 82000000;
    return seed;
  }

  function loadState() {
    const raw = safeStorageGet(storageKey);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.words) {
          if (!parsed.notes) parsed.notes = {};
          if (!parsed.attemptCounter) parsed.attemptCounter = 82000000;
          return parsed;
        }
      } catch {
        /* fall through to fresh seed */
      }
    }
    const fresh = freshState();
    safeStorageSet(storageKey, JSON.stringify(fresh));
    return fresh;
  }

  function save() {
    safeStorageSet(storageKey, JSON.stringify(state));
  }

  function wait() {
    if (!latency) return Promise.resolve();
    const ms = latency * (0.65 + Math.random() * 0.7);
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function ensureConsistency() {
    const todayKey = isoDate(new Date());
    if (state.consistencyBuiltOn !== todayKey) {
      state.consistency = buildSeed(new Date()).consistency;
      state.consistencyBuiltOn = todayKey;
      save();
    }
  }

  function countsNow() {
    return buildCounts(state.words);
  }

  function hskSummary(counts) {
    return {
      ref: HSK_REF,
      userFocusId: 210277,
      name: 'HSK 2.0 Level 2',
      numUnstudied: extraListEntries().length,
      numWeak: counts.weak,
      numStrong: counts.strong,
      link: '/exams/HSK%202.0%20(2011)/exam_levels/3',
      visibility: 'official',
    };
  }

  function personalSummary() {
    return {
      ref: PERSONAL_REF,
      userFocusId: 176741,
      name: 'Personal List',
      numUnstudied: 0,
      numWeak: 0,
      numStrong: 0,
      link: '/custom_focuses/59553',
      visibility: 'private',
    };
  }

  function buildForecast() {
    const today = startOfDay(new Date());
    const schedule = new Map();
    for (const w of Object.values(state.words)) {
      let due = startOfDay(new Date(w.reviewDueAt));
      if (w.status === 'weak' || due < today) due = today;
      const key = isoDate(due);
      schedule.set(key, (schedule.get(key) || 0) + 1);
    }
    const days = [];
    for (let i = 0; i < 365; i++) {
      const d = addDays(today, i);
      const key = isoDate(d);
      days.push({
        date: key,
        'date-m': MONTH_SHORT[d.getMonth()],
        'date-d': String(d.getDate()),
        'date-wd': WEEKDAYS[d.getDay()],
        reviews: schedule.get(key) || 0,
      });
    }
    const buckets = {};
    for (const k of [30, 60, 90, 180, 365]) {
      buckets[String(k)] = days.slice(0, k).reduce((sum, d) => sum + d.reviews, 0);
    }
    return { days, buckets };
  }

  function buildHistory(counts) {
    // newest first, like historicBrainRecords; 60 daily records
    const out = [];
    const today = startOfDay(new Date());
    const drop = Math.min(Math.max(0, counts.strong - 2), 9);
    for (let i = 0; i < 60; i++) {
      const d = addDays(today, -i);
      const step = Math.round(drop * clamp(1 - i / 47, 0, 1));
      const strong = Math.max(0, counts.strong - step);
      out.push({
        num_words_known: counts.studied,
        num_words_strong: strong,
        num_strong_all_types: strong,
        num_memorized: 0,
        num_mastered: 0,
        num_snoozed: 0,
        num_leeches: 0,
        num_blocked: 0,
        num_words_assumed: 0,
        num_words_weak: Math.max(0, counts.studied - strong),
        date: `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`,
      });
    }
    return out;
  }

  function findActive(sessionId) {
    const active = state.activeSession;
    if (!active) {
      throw new ApiError('session_expired', 'This study session has ended. Start a new session from Home.', { status: 409, retryable: false });
    }
    if (Number(sessionId) !== Number(active.sessionId)) {
      throw new ApiError('session_expired', 'This study session is no longer active (a newer session may have replaced it).', { status: 409, retryable: false });
    }
    return active;
  }

  function wordToListItem(w) {
    return {
      wordId: w.wordId,
      simplified: w.simplified,
      traditional: w.traditional,
      opinyin: w.opinyin,
      spinyin: w.spinyin,
      definitions: w.definitions.map((d) => ({ text: d.text, kind: d.kind || 'common' })),
      interval: w.interval,
      strength: w.strength,
      daysSinceLastReview: w.daysSinceLastReview,
      daysOverdue: w.daysOverdue,
      status: w.status,
      baseStatus: w.baseStatus,
      dateAddedToList: w.dateLearned || null,
      isHard: Boolean(w.isHard),
      masteryOverride: Boolean(w.masteryOverride),
      snoozed: Boolean(w.snoozed),
      snoozeExpiresIn: w.snoozeExpiresIn ?? null,
    };
  }

  function wordToSnapshot(w) {
    return {
      userWordId: w.userWordId,
      wordId: w.wordId,
      status: w.status,
      baseStatus: w.baseStatus,
      opinyin: w.opinyin,
      spinyin: w.spinyin,
      simplified: w.simplified,
      traditional: w.traditional,
      interval: w.interval,
      daysSinceLastReview: w.daysSinceLastReview,
      daysOverdue: w.daysOverdue,
      strength: w.strength,
      lifetimeFailTotal: w.lifetimeFailTotal,
      lifetimeSuccessTotal: w.lifetimeSuccessTotal,
      isHard: Boolean(w.isHard),
      longestPeriodRemembered: w.longestPeriodRemembered,
      retentionRate: w.retentionRate,
      snoozed: Boolean(w.snoozed),
      snoozeExpiresIn: w.snoozeExpiresIn ?? null,
      masteryOverride: Boolean(w.masteryOverride),
      dateLearned: w.dateLearned,
      isFormerLeech: Boolean(w.isFormerLeech),
      definitions: w.definitions.map((d) => ({ text: d.text, kind: d.kind || 'common' })),
    };
  }

  function cardFromWord(w) {
    return {
      type: 'weak',
      originally_assumed: false,
      word_id: w.wordId,
      seen: false,
      previous_seen: false,
      simplified: w.simplified,
      traditional: w.traditional,
      epinyin: w.epinyin,
      opinyin: w.opinyin,
      tpinyin: w.tpinyin,
      etones: w.epinyinTones || w.etones || '',
      otones: w.opinyinTones || w.otones || w.etones || '',
      common_definitions: w.definitions.map((d) => d.text),
      proper_nouns: [],
      hard: Boolean(w.isHard),
      note: state.notes?.[w.wordId] || null,
      sentence: { ...w.sentence },
      num_times_marked_correct: 2,
      previous_num_times_marked_correct: 2,
      remaining_delay: 0,
      previous_remaining_delay: 0,
      word_audio_url: null,
      sentence_audio_url: null,
      send_status: 'not ready',
      result: null,
      first_result: null,
    };
  }

  const adapter = {
    mode: 'demo',

    async reset() {
      state = freshState();
      save();
      return { reset: true };
    },

    async getDueSummary() {
      await wait();
      const counts = countsNow();
      const prefs = state.preferences;
      return clone({
        dueNow: counts.due_now,
        counts,
        defaults: {
          limit: prefs.preferredStudyLimit,
          minutes: prefs.desiredStudyDuration,
          words: prefs.preferredStudyWords,
        },
        lists: [personalSummary(), hskSummary(counts)],
      });
    },

    async getLauncher() {
      await wait();
      const counts = countsNow();
      const prefs = state.preferences;
      return clone({
        cramMode: false,
        desiredStudyDuration: prefs.desiredStudyDuration,
        preferredStudyLimit: prefs.preferredStudyLimit,
        preferredStudyWords: prefs.preferredStudyWords,
        wordCountsByStatus: counts,
        userFoundationLevel: 16,
        assumptionCheckQuota: 5,
        newWordQuota: 10,
        numUnstudiedWordsInQueue: extraListEntries().length,
        userLists: [
          { ...personalSummary(), sort: 99760, numAssumed: 0, numMemorized: 0, sync_list: false },
          { ...hskSummary(counts), sort: 120587, numAssumed: 0, numMemorized: 0, sync_list: false },
        ],
        blackFridayPercentOff: null,
      });
    },

    async createSession(options = {}) {
      await wait();
      const prefs = state.preferences;
      const limit = options.limit ?? prefs.preferredStudyLimit ?? 'words';
      const minutes = Number(options.minutes ?? prefs.desiredStudyDuration ?? 10);
      const requestedWords = Number(options.words ?? prefs.preferredStudyWords ?? 10);
      const mode = options.mode ?? 'everyday';
      if (!['words', 'minutes'].includes(limit)) {
        throw new ApiError('upstream_rejected', `Unsupported limit type "${limit}". The demo supports "words" and "minutes".`, { status: 422 });
      }
      if (!Number.isInteger(requestedWords) || requestedWords < 1 || requestedWords > 50) {
        throw new ApiError('upstream_rejected', 'words must be an integer between 1 and 50.', { status: 422 });
      }
      if (mode !== 'everyday') {
        throw new ApiError('not_supported', `Mode "${mode}" was not observed in the captures; the demo only runs "everyday" sessions.`, { status: 422 });
      }
      const countsBefore = countsNow();
      const dueWords = Object.values(state.words)
        .filter((w) => w.status === 'weak')
        .sort((a, b) => (b.daysOverdue - a.daysOverdue) || (a.wordId - b.wordId));
      const selected = dueWords.slice(0, requestedWords);

      state.sessionCounter += 1;
      const sessionId = state.sessionCounter;
      const wordIds = selected.map((w) => w.wordId);
      state.activeSession = {
        sessionId,
        startedAt: new Date().toISOString(),
        attempted: {},
        wordIds,
        loadCardsCalls: 0,
      };
      save();

      const studied = countsBefore.studied;
      return clone({
        sessionId,
        limitType: limit,
        limitValue: limit === 'words' ? selected.length : minutes,
        numWeakMemories: countsBefore.due_now,
        cards: selected.map(cardFromWord),
        schemas: { review: REVIEW_SCHEMA, new: NEW_SCHEMA, production: PRODUCTION_SCHEMA },
        display: {
          highlightHard: true,
          simplifiedFont: 'kaiti',
          traditionalFont: 'cursive',
          characterSet: 'simplified',
          primaryScript: 'simplified',
          pinyinStyle: 'spoken',
          coloredCharacters: false,
          coloredPinyin: false,
          toneColorScheme: 'pleco',
          customToneColors: CUSTOM_TONE_COLORS,
          dark: true,
          userAutoCopy: true,
          userAutoPlay: true,
          userSentences: true,
        },
        training: { trainProduction: true },
        vocabularyLists: [{
          focusId: 6,
          title: 'HSK 2.0 Level 2',
          numWordsKnownAtStart: studied,
          numWordsKnownAtEnd: studied,
          wordIds: Object.keys(state.words).map(Number),
        }],
        study2Eligible: false,
      });
    },

    async loadCards(sessionId, excludeWordIds = []) {
      await wait();
      const active = findActive(sessionId);
      active.loadCardsCalls = (active.loadCardsCalls || 0) + 1;
      active.lastLoadCardsAt = new Date().toISOString();
      save();
      // Mirrors the observed old flow: every recorded load_cards call returned {"cards":[]}.
      return { cards: [] };
    },

    async submitAttempt(sessionId, { wordId, result, elapsedStudyTime } = {}) {
      await wait();
      const active = findActive(sessionId);
      const id = Number(wordId);
      if (!['pass', 'fail'].includes(result)) {
        throw new ApiError('upstream_rejected', 'Only "pass" and "fail" were observed on the wire; other result labels are not enabled.', { status: 422 });
      }
      if (typeof elapsedStudyTime !== 'number' || !Number.isFinite(elapsedStudyTime) || elapsedStudyTime < 0) {
        throw new ApiError('upstream_rejected', 'elapsedStudyTime must be a non-negative number of seconds.', { status: 422 });
      }
      if (active.attempted?.[id]) {
        throw new ApiError('already_recorded', 'An attempt for this word was already recorded in this session (attempts are not idempotent, so the demo refuses duplicates).', { status: 409, retryable: false });
      }
      if (!active.wordIds.includes(id)) {
        throw new ApiError('upstream_rejected', 'That word is not part of the active study session.', { status: 422 });
      }
      const w = state.words[id];
      if (!w) throw new ApiError('not_found', 'Word not found.', { status: 404 });

      const now = new Date();
      const rand = seededRandom((id + state.sessionCounter) >>> 0)();
      const pass = result === 'pass';
      const previousLastReviewed = w.lastReviewedAt;
      const oldInterval = Number(w.interval) || 7;
      let newInterval;
      if (pass) {
        const historyBoost = w.longestPeriodRemembered > 15 ? w.longestPeriodRemembered * 1.4 : 0;
        newInterval = clamp(round((oldInterval * 2.1 + 24 + historyBoost) * (0.94 + rand * 0.12), 4), 30, 365);
        w.lifetimeSuccessTotal += 1;
      } else {
        newInterval = clamp(round(0.25 + (w.lifetimeFailTotal % 5) * 0.11 + rand * 0.22, 4), 0.25, 3.9);
        w.lifetimeFailTotal += 1;
      }
      w.interval = newInterval;
      w.status = 'strong';
      w.baseStatus = 'strong';
      w.strength = pass ? round(99.9 + rand * 0.1, 3) : round(99.6 + rand * 0.35, 3);
      w.daysSinceLastReview = 0;
      w.daysOverdue = 0;
      w.lastReviewedAt = now.toISOString();
      w.reviewDueAt = addDays(now, Math.max(1, Math.ceil(newInterval))).toISOString();
      w.longestPeriodRemembered = round(Math.max(w.longestPeriodRemembered, Math.min(oldInterval, 90)), 3);
      const total = w.lifetimeSuccessTotal + w.lifetimeFailTotal;
      w.retentionRate = clamp(Math.round((w.lifetimeSuccessTotal / Math.max(1, total)) * 100), 0, 100);
      w.failStreak = pass ? 0 : (w.failStreak || 0) + 1;
      w.updatedAt = now.toISOString();

      state.attemptCounter = (state.attemptCounter || 82000000) + 1;
      const record = {
        id: state.attemptCounter,
        study_session_id: active.sessionId,
        word_id: id,
        word_score: null,
        last_reviewed_date: previousLastReviewed,
        attempt_date: now.toISOString(),
        result,
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
        interval: pass ? Math.round(newInterval) : 0,
        actual_interval: null,
        user_word_id: w.userWordId,
        new: false,
        assumed_known: false,
        user_id: USER_ID,
      };
      if (!Array.isArray(state.attempts[id])) state.attempts[id] = [];
      state.attempts[id].unshift(record);

      const isFirstAttempt = Object.keys(active.attempted || {}).length === 0;
      active.attempted = active.attempted || {};
      active.attempted[id] = { result, elapsedStudyTime: round(elapsedStudyTime, 3), at: now.toISOString() };

      if (isFirstAttempt) {
        // Observed flow: session counters increment while attempts persist individually.
        // Demo increments on the first recorded attempt so even an abandoned session counts.
        state.sessions.everyday = (state.sessions.everyday || 0) + 1;
        state.sessions.total = (state.sessions.total || 0) + 1;
      }
      const monthIdx = now.getMonth();
      const monthRow = state.attemptsStats.attempts[monthIdx];
      if (monthRow) {
        monthRow.count = (monthRow.count || 0) + 1;
        monthRow.month_abbr = MONTH_ABBR[monthIdx];
      }
      state.attemptsStats.lifetime = (state.attemptsStats.lifetime || 0) + 1;
      state.attemptsStats.one_year_max = Math.max(
        state.attemptsStats.one_year_max || 0,
        ...state.attemptsStats.attempts.map((a) => a.count || 0),
      );
      save();

      return clone({ accepted: true, wordId: id, result, recordedAt: now.toISOString() });
    },

    async completeSession(sessionId, elapsedStudyTime = 0) {
      await wait();
      const active = state.activeSession;
      let attemptedCount = 0;
      let completedId = Number(sessionId);
      if (active && Number(active.sessionId) === Number(sessionId)) {
        attemptedCount = Object.keys(active.attempted || {}).length;
        completedId = active.sessionId;
        state.completedSessions = state.completedSessions || [];
        state.completedSessions.unshift({
          sessionId: active.sessionId,
          completedAt: new Date().toISOString(),
          elapsedStudyTime: round(elapsedStudyTime, 3),
          attemptedCount,
        });
        state.completedSessions = state.completedSessions.slice(0, 20);
        state.activeSession = null;
        // Demo close is local only, exactly like the observed old flow (no upstream write).
        save();
      }
      return clone({ completed: true, sessionId: completedId, attemptedCount, counts: countsNow() });
    },

    async getProgress() {
      await wait();
      ensureConsistency();
      const counts = countsNow();
      return clone({
        counts,
        sessions: state.sessions,
        attempts: state.attemptsStats,
        velocity: state.velocity,
        retention: state.retention,
        forecast: buildForecast(),
        history: buildHistory(counts),
        consistency: state.consistency,
        preferences: state.preferences,
        flags: {
          memoryDecayPaused: false,
          maxWords: counts.studied,
          userRange: 30,
          userVocabGrowthRange: 60,
        },
      });
    },

    async getWords() {
      await wait();
      const items = Object.values(state.words)
        .sort((a, b) => a.wordId - b.wordId)
        .map(wordToSnapshot);
      return clone({ items, total: items.length });
    },

    async getWord(wordId) {
      await wait();
      const w = state.words[Number(wordId)];
      if (!w) throw new ApiError('not_found', `Word ${wordId} was not found in the demo vocabulary.`, { status: 404 });
      const rel = RELATIONS[w.wordId] || { compounds: [], components: [] };
      const attempts = (state.attempts[w.wordId] || []).map((a) => ({
        id: a.id,
        study_session_id: a.study_session_id ?? a.studySessionId,
        word_id: a.word_id ?? a.wordId ?? w.wordId,
        result: a.result,
        attempt_date: a.attempt_date ?? a.attemptDate,
        last_reviewed_date: a.last_reviewed_date ?? a.lastReviewedDate,
        interval: a.interval,
        new: Boolean(a.new),
        assumed_known: Boolean(a.assumed_known ?? a.assumedKnown),
      }));
      const noteText = state.notes?.[w.wordId] || '';
      return clone({
        word: {
          id: w.wordId,
          simplified: w.simplified,
          traditional: w.traditional,
          english: w.definitions.map((d) => d.text).join('/'),
          epinyin: w.epinyin,
          opinyin: w.opinyin,
          tpinyin: w.tpinyin,
          spinyin: w.spinyin,
          etones: w.epinyinTones,
          otones: w.opinyinTones,
          epinyinTones: w.epinyinTones,
          opinyinTones: w.opinyinTones,
          score: 22,
          sentences_count: 1,
          status: 'approved',
          created_at: '2018-07-09T02:01:33.780-04:00',
          updated_at: '2026-01-05T16:00:24.404-05:00',
        },
        definitions: w.definitions.map((d) => ({ text: d.text, kind: d.kind || 'common' })),
        sentences: [{ ...w.sentence, word_id: w.wordId }],
        relations: { compounds: rel.compounds || [], components: rel.components || [] },
        membership: {
          listsWithWord: w.inHsk2 !== false ? [{ name: 'HSK 2.0 Level 2', id: 6, url: '/exams/HSK%202.0%20(2011)/exam_levels/3' }] : [],
          userListsWithWord: [],
        },
        userWord: {
          id: w.userWordId,
          word_id: w.wordId,
          user_id: USER_ID,
          created_at: w.createdAt,
          updated_at: w.updatedAt,
          last_reviewed_date: w.lastReviewedAt,
          interval: w.interval,
          fail_streak: w.failStreak || 0,
          date_assumed_known: null,
          review_due_date: w.reviewDueAt,
          lifetime_fail_total: w.lifetimeFailTotal,
          lifetime_success_total: w.lifetimeSuccessTotal,
          hide_until_date: null,
          assumed_known: false,
          blocked: false,
          snooze_until_date: null,
          true_last_review_date: null,
          memorized: false,
          longest_period_remembered: w.longestPeriodRemembered,
          strength: w.strength,
          retention_rate: w.retentionRate,
          mastery_override: Boolean(w.masteryOverride),
          leech_override: false,
          preferred_cloze_sentence_id: null,
        },
        status: w.status,
        baseStatus: w.baseStatus,
        isHard: Boolean(w.isHard),
        isSnoozed: Boolean(w.snoozed),
        snoozeExpiresIn: w.snoozeExpiresIn ?? null,
        memoryDecayPauseDate: null,
        userWordNote: { id: null, user_id: null, word_id: null, note: noteText, created_at: null, updated_at: null },
        wordAttempts: attempts,
        viewer: { loggedIn: true, admin: false, activeSubscription: true },
      });
    },

    async getLists() {
      await wait();
      const counts = countsNow();
      const personal = { ...personalSummary(), personal: true, user_id: USER_ID, desc: '', teacher_id: null, dc_sync_list: false, sync_list: false };
      const hskUserList = { ...hskSummary(counts), sort: 120587, numAssumed: 0, numMemorized: 0, sync_list: false };
      const catalogue = clone(CATALOGUE);
      // Attach a ref to the one browsable exam entry so it opens the demo list detail page.
      catalogue.exams = catalogue.exams.map((e) => (e.id === 2 ? { ...e, ref: HSK_REF } : { ...e, ref: null }));
      return clone({
        userLists: [hskUserList, personal],
        catalogue: { ...catalogue, privateLists: [personal] },
      });
    },

    async getList(itemOrRef) {
      await wait();
      const ref = typeof itemOrRef === 'string'
        ? itemOrRef
        : (itemOrRef?.ref ?? (itemOrRef?.kind != null && itemOrRef?.id != null ? `${itemOrRef.kind}:${itemOrRef.id}` : ''));
      const counts = countsNow();
      if (ref === HSK_REF) {
        const studiedItems = Object.values(state.words).map(wordToListItem);
        const extras = extraListEntries();
        const items = [...studiedItems, ...extras].sort((a, b) => a.wordId - b.wordId);
        return clone({
          ref: HSK_REF,
          kind: 'exam',
          title: 'HSK 2.0 Level 2',
          subtitle: 'HSK 2.0 (2011) · Level 2',
          status: counts.weak > 0 ? 'queued' : 'complete',
          visibility: 'official',
          focusId: 6,
          userFocusId: 210277,
          counts: {
            weak: counts.weak,
            strong: counts.strong,
            unstudied: extras.length,
            hard: counts.hard,
            total: items.length,
          },
          items,
          exitPath: '/exams/HSK%202.0%20(2011)/exam_levels/3',
        });
      }
      if (ref === PERSONAL_REF) {
        return clone({
          ref: PERSONAL_REF,
          kind: 'custom',
          title: 'Personal List',
          subtitle: 'Custom list',
          status: 'complete',
          visibility: 'private',
          focusId: 70844,
          userFocusId: 176741,
          customFocusId: 59553,
          counts: { weak: 0, strong: 0, unstudied: 0, hard: 0, total: 0 },
          items: [],
          exitPath: '/custom_focuses/59553',
        });
      }
      throw new ApiError('not_found', `List "${ref || 'unknown'}" is not included in the demo catalogue.`, { status: 404 });
    },

    async setDashboardStat(option, choice) {
      await wait();
      if (!Object.prototype.hasOwnProperty.call(ALLOWED_PREFS, option)) {
        throw new ApiError('not_supported', `Dashboard option "${option}" was not observed on the wire and is not supported.`, { status: 422 });
      }
      if (!ALLOWED_PREFS[option].includes(choice)) {
        throw new ApiError('not_supported', `Choice "${choice}" is not one of the observed values for ${option}.`, { status: 422 });
      }
      state.preferences[option] = choice;
      save();
      return { option, choice, persisted: true };
    },

    async getWordAudio(wordId) {
      return { url: null, text: state.words[Number(wordId)]?.simplified || '', demo: true };
    },

    async getSentenceAudio(sentenceId) {
      const w = Object.values(state.words).find((x) => Number(x.sentence?.id) === Number(sentenceId));
      return { url: null, text: w?.sentence?.simplified || '', demo: true };
    },
  };

  return adapter;
}
