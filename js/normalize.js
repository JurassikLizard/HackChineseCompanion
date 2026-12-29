// Defensive normalisers for façade responses. The proposed API shapes are defined in
// API_SPECIFICATION.md; these helpers also accept raw-ish upstream shapes (e.g. Dashboard
// props embedded in an HTML page) so a thin adapter does not need to reshape everything.

import { fmtDate, round } from './util.js';

export function normalizeDefinitions(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (item == null) return null;
        if (typeof item === 'string') return { text: item, kind: 'common' };
        const text = item.text ?? item.definition ?? item.english ?? '';
        return { text: String(text), kind: item.kind || 'common' };
      })
      .filter((d) => d && d.text);
  }
  if (typeof value === 'string') {
    return value.split('/').map((t) => t.trim()).filter(Boolean).map((text) => ({ text, kind: 'common' }));
  }
  return [];
}

export function normalizeSentence(s) {
  if (!s || typeof s !== 'object') return null;
  const simplified = s.simplified ?? s.cn ?? s.chinese ?? '';
  const traditional = s.traditional ?? simplified;
  const english = s.english ?? s.en ?? '';
  const pinyin = s.pinyin ?? '';
  if (!simplified && !english) return null;
  return {
    id: s.id ?? null,
    simplified,
    traditional,
    pinyin,
    english,
    wordId: s.word_id ?? s.wordId ?? null,
    hsk2Level: s.hsk2_level ?? null,
    hsk3Level: s.hsk3_level ?? null,
    audioUrl: s.audio_url ?? s.audioUrl ?? null,
  };
}

/* ---------------------------- due summary ---------------------------- */

export function normalizeDueSummary(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const countsRaw = src.counts ?? src.wordCountsByStatus ?? {};
  const counts = { ...countsRaw };
  const dueNow = Number(
    src.dueNow ?? counts.due_now ?? counts.weak ?? 0,
  );
  const defaultsRaw = src.defaults ?? src;
  const defaults = {
    limit: defaultsRaw.limit ?? defaultsRaw.preferredStudyLimit ?? 'words',
    minutes: Number(defaultsRaw.minutes ?? defaultsRaw.desiredStudyDuration ?? 10),
    words: Number(defaultsRaw.words ?? defaultsRaw.preferredStudyWords ?? 10),
  };
  const lists = (src.lists ?? src.userLists ?? []).map((l) => ({
    userFocusId: l.userFocusId ?? l.id ?? null,
    name: l.name ?? 'List',
    numUnstudied: Number(l.numUnstudied ?? l.num_unstudied ?? 0),
    numWeak: Number(l.numWeak ?? l.num_weak ?? 0),
    link: l.link ?? null,
    ref: l.ref ?? null,
  }));
  return { dueNow: Number.isFinite(dueNow) ? dueNow : 0, counts, defaults, lists };
}

export function normalizeLauncher(raw) {
  const src = raw?.launcher ?? raw ?? {};
  const counts = src.wordCountsByStatus ?? src.word_counts_by_status ?? {};
  return {
    cramMode: Boolean(src.cramMode ?? src.cram_mode ?? false),
    desiredStudyDuration: Number(src.desiredStudyDuration ?? src.desired_study_duration ?? 10),
    preferredStudyLimit: src.preferredStudyLimit ?? src.preferred_study_limit ?? 'words',
    preferredStudyWords: Number(src.preferredStudyWords ?? src.preferred_study_words ?? 10),
    counts,
    userFoundationLevel: src.userFoundationLevel ?? null,
    assumptionCheckQuota: src.assumptionCheckQuota ?? 0,
    newWordQuota: src.newWordQuota ?? 0,
    numUnstudiedWordsInQueue: src.numUnstudiedWordsInQueue ?? 0,
    userLists: (src.userLists ?? src.lists ?? []).map((l) => normalizeUserList(l, 'user')),
    blackFridayPercentOff: src.blackFridayPercentOff ?? null,
  };
}

/* ------------------------------- words ------------------------------- */

export function normalizeWordSnapshot(raw) {
  const src = raw ?? {};
  const list = Array.isArray(src) ? src : (src.items ?? src.words ?? []);
  const items = list.map((w) => ({
    wordId: w.wordId ?? w.word_id ?? w.id,
    userWordId: w.userWordId ?? w.user_word_id ?? w.userWord?.id ?? null,
    status: w.status ?? 'unstudied',
    baseStatus: w.baseStatus ?? w.base_status ?? w.status ?? 'unstudied',
    simplified: w.simplified ?? '',
    traditional: w.traditional ?? w.simplified ?? '',
    opinyin: w.opinyin ?? w.epinyin ?? '',
    spinyin: w.spinyin ?? w.tpinyin ?? '',
    definitions: normalizeDefinitions(w.definitions ?? w.common_definitions),
    interval: w.interval ?? null,
    strength: w.strength ?? null,
    daysSinceLastReview: w.daysSinceLastReview ?? w.days_since_last_review ?? null,
    daysOverdue: w.daysOverdue ?? w.days_overdue ?? 0,
    lifetimeFailTotal: w.lifetimeFailTotal ?? w.lifetime_fail_total ?? 0,
    lifetimeSuccessTotal: w.lifetimeSuccessTotal ?? w.lifetime_success_total ?? 0,
    isHard: Boolean(w.isHard ?? w.is_hard ?? w.hard ?? false),
    longestPeriodRemembered: w.longestPeriodRemembered ?? w.longest_period_remembered ?? 0,
    retentionRate: w.retentionRate ?? w.retention_rate ?? null,
    snoozed: Boolean(w.snoozed ?? false),
    snoozeExpiresIn: w.snoozeExpiresIn ?? null,
    masteryOverride: Boolean(w.masteryOverride ?? w.mastery_override ?? false),
    dateLearned: w.dateLearned ?? w.date_learned ?? null,
    isFormerLeech: Boolean(w.isFormerLeech ?? w.is_former_leech ?? false),
  }));
  return { items, total: Number(src.total ?? items.length) };
}

export function normalizeWordDetail(raw) {
  const src = raw ?? {};
  const word = src.word && typeof src.word === 'object' ? src.word : src;
  const definitions = normalizeDefinitions(
    src.definitions ?? src.commonDefinitions ?? word.definitions ?? word.common_definitions,
  );
  const sentences = (src.sentences ?? (word.sentence ? [word.sentence] : [])).map(normalizeSentence).filter(Boolean);
  const relations = src.relations ?? {};
  const membership = src.membership ?? {};
  const flagsRaw = src.flags ?? {};
  const userWord = src.userWord ?? src.user_word ?? null;
  const attemptsRaw = src.attempts ?? src.wordAttempts ?? [];
  const attempts = (Array.isArray(attemptsRaw) ? attemptsRaw : []).map((a) => ({
    id: a.id ?? null,
    studySessionId: a.studySessionId ?? a.study_session_id ?? null,
    wordId: a.wordId ?? a.word_id ?? word.id ?? null,
    result: a.result ?? '',
    attemptDate: a.attemptDate ?? a.attempt_date ?? a.created_at ?? null,
    lastReviewedDate: a.lastReviewedDate ?? a.last_reviewed_date ?? null,
    interval: a.interval ?? 0,
    new: Boolean(a.new ?? false),
    assumedKnown: Boolean(a.assumedKnown ?? a.assumed_known ?? false),
  }));
  const noteVal = src.note ?? src.userWordNote ?? src.user_word_note ?? '';
  const noteText = typeof noteVal === 'string' ? noteVal : (noteVal?.note ?? noteVal?.text ?? '');
  return {
    word: {
      id: word.id ?? word.wordId ?? word.word_id ?? null,
      simplified: word.simplified ?? '',
      traditional: word.traditional ?? word.simplified ?? '',
      english: word.english ?? definitions.map((d) => d.text).join('/'),
      epinyin: word.epinyin ?? word.opinyin ?? '',
      opinyin: word.opinyin ?? word.epinyin ?? '',
      tpinyin: word.tpinyin ?? '',
      spinyin: word.spinyin ?? '',
      etones: word.etones ?? '',
      otones: word.otones ?? word.etones ?? '',
      epinyinTones: word.epinyinTones ?? word.etones ?? '',
      opinyinTones: word.opinyinTones ?? word.otones ?? word.etones ?? '',
      score: word.score ?? null,
      sentencesCount: word.sentences_count ?? sentences.length,
      dictionaryStatus: word.status ?? null,
    },
    definitions,
    sentences,
    compounds: relations.compounds ?? src.compounds ?? [],
    components: relations.components ?? src.components ?? [],
    listsWithWord: membership.listsWithWord ?? src.listsWithWord ?? [],
    userListsWithWord: membership.userListsWithWord ?? src.userListsWithWord ?? [],
    userWord: userWord
      ? {
          id: userWord.id ?? null,
          wordId: userWord.word_id ?? userWord.wordId ?? word.id ?? null,
          createdAt: userWord.created_at ?? userWord.createdAt ?? null,
          updatedAt: userWord.updated_at ?? userWord.updatedAt ?? null,
          lastReviewedDate: userWord.last_reviewed_date ?? userWord.lastReviewedDate ?? null,
          reviewDueDate: userWord.review_due_date ?? userWord.reviewDueDate ?? null,
          interval: userWord.interval ?? null,
          failStreak: userWord.fail_streak ?? userWord.failStreak ?? 0,
          lifetimeFailTotal: userWord.lifetime_fail_total ?? userWord.lifetimeFailTotal ?? 0,
          lifetimeSuccessTotal: userWord.lifetime_success_total ?? userWord.lifetimeSuccessTotal ?? 0,
          longestPeriodRemembered: userWord.longest_period_remembered ?? userWord.longestPeriodRemembered ?? 0,
          strength: userWord.strength ?? null,
          retentionRate: userWord.retention_rate ?? userWord.retentionRate ?? null,
          masteryOverride: Boolean(userWord.mastery_override ?? userWord.masteryOverride ?? false),
          blocked: Boolean(userWord.blocked ?? false),
          assumedKnown: Boolean(userWord.assumed_known ?? userWord.assumedKnown ?? false),
          memorized: Boolean(userWord.memorized ?? false),
        }
      : null,
    status: src.status ?? src.userWordStatus ?? userWord?.status ?? null,
    baseStatus: src.baseStatus ?? src.userWordBaseStatus ?? null,
    flags: {
      isHard: Boolean(flagsRaw.isHard ?? src.isHard ?? false),
      isSnoozed: Boolean(flagsRaw.isSnoozed ?? src.isSnoozed ?? src.snoozed ?? false),
      snoozeExpiresIn: flagsRaw.snoozeExpiresIn ?? src.snoozeExpiresIn ?? null,
      memoryDecayPauseDate: flagsRaw.memoryDecayPauseDate ?? src.memoryDecayPauseDate ?? null,
    },
    note: { text: String(noteText ?? '') },
    attempts,
    viewer: src.viewer ?? { loggedIn: true, admin: false, activeSubscription: false },
  };
}

/* ------------------------------- lists ------------------------------- */

export function makeListRef(item, fallbackKind = 'list') {
  if (item?.ref != null && String(item.ref)) return String(item.ref);
  if (item?.kind != null && item?.id != null) return `${item.kind}:${item.id}`;
  if (item?.link) return String(item.link);
  if (item?.id != null) return `${fallbackKind}:${item.id}`;
  return `${fallbackKind}:${item?.name ?? item?.title ?? 'unknown'}`;
}

export function normalizeUserList(item, fallbackKind = 'user') {
  const l = item ?? {};
  return {
    ref: makeListRef(l, fallbackKind),
    kind: l.kind ?? null,
    id: l.id ?? null,
    userFocusId: l.userFocusId ?? l.id ?? null,
    name: l.name ?? l.title ?? 'List',
    numUnstudied: Number(l.numUnstudied ?? l.num_unstudied ?? 0),
    numAssumed: Number(l.numAssumed ?? l.num_assumed ?? 0),
    numWeak: Number(l.numWeak ?? l.num_weak ?? 0),
    numStrong: Number(l.numStrong ?? l.num_strong ?? 0),
    numMemorized: Number(l.numMemorized ?? l.num_memorized ?? 0),
    link: l.link ?? null,
    visibility: l.visibility ?? null,
    syncList: Boolean(l.syncList ?? l.sync_list ?? false),
  };
}

const CATALOGUE_KEYS = [
  'exams', 'textbooks', 'topics', 'frequencyLists', 'communityLists', 'popularLists',
  'thirdParties', 'schools', 'gradedReaders', 'communities', 'podcasts',
  'privateLists', 'sharedLists', 'syncLists',
];

export function normalizeCatalogueItem(item, kind) {
  const it = item ?? {};
  const explicitRef = it.ref != null && String(it.ref) ? String(it.ref) : null;
  const kindResolved = it.kind ?? null;
  const idResolved = it.id ?? null;
  // Only offer navigation when the adapter supplied a ref or explicit kind+id.
  const navigable = Boolean(explicitRef || (kindResolved && idResolved));
  const resolvedRef = explicitRef ?? (navigable ? makeListRef(it, kind) : null);
  return {
    ...it,
    ref: resolvedRef,
    kind: kindResolved,
    id: idResolved,
    name: String(it.name ?? it.title ?? 'Untitled'),
    desc: String(it.desc ?? it.description ?? ''),
    preview: it.preview ?? null,
    navigable,
    hrefRef: resolvedRef,
  };
}

export function normalizeLists(raw) {
  const src = raw ?? {};
  const userListsRaw = src.userLists ?? src.userFocuses ?? [];
  const catRaw = src.catalogue ?? src.catalog ?? src;
  const catalogue = {};
  for (const key of CATALOGUE_KEYS) {
    const list = Array.isArray(catRaw?.[key]) ? catRaw[key] : [];
    catalogue[key] = list.map((it) => normalizeCatalogueItem(it, key));
  }
  // Community/private lists might be supplied in flat top-level arrays too (raw TopNav props).
  if (!src.catalogue && Array.isArray(src.communityLists)) {
    catalogue.communityLists = src.communityLists.map((it) => normalizeCatalogueItem({ ...it, ref: it.ref ?? `community:${it.id}` }, 'communityLists'));
  }
  if (!src.catalogue && Array.isArray(src.privateLists)) {
    catalogue.privateLists = src.privateLists.map((it) => normalizeCatalogueItem({ ...it, ref: it.ref ?? `private:${it.id}` }, 'privateLists'));
  }
  return {
    userLists: userListsRaw.map((it) => normalizeUserList(it, 'user')),
    catalogue,
  };
}

export function normalizeListDetail(raw, fallbackRef = '') {
  const src = raw ?? {};
  const rawItems = Array.isArray(src.items)
    ? src.items
    : Array.isArray(src.words)
      ? src.words
      : Object.values(src.listWordsObject ?? {});
  const items = rawItems.map((w) => ({
    wordId: w.wordId ?? w.word_id ?? w.id,
    simplified: w.simplified ?? '',
    traditional: w.traditional ?? w.simplified ?? '',
    opinyin: w.opinyin ?? w.epinyin ?? '',
    spinyin: w.spinyin ?? w.tpinyin ?? '',
    definitions: normalizeDefinitions(w.definitions ?? w.common_definitions),
    interval: w.interval ?? null,
    strength: w.strength ?? null,
    daysSinceLastReview: w.daysSinceLastReview ?? w.days_since_last_review ?? null,
    daysOverdue: w.daysOverdue ?? w.days_overdue ?? null,
    status: w.status ?? 'unstudied',
    baseStatus: w.baseStatus ?? w.status ?? 'unstudied',
    dateAddedToList: w.dateAddedToList ?? w.date_added_to_list ?? null,
    isHard: Boolean(w.isHard ?? w.hard ?? false),
    masteryOverride: Boolean(w.masteryOverride ?? false),
    snoozed: Boolean(w.snoozed ?? false),
    snoozeExpiresIn: w.snoozeExpiresIn ?? null,
  }));
  const computed = { weak: 0, strong: 0, unstudied: 0, hard: 0 };
  for (const it of items) {
    if (it.status === 'weak') computed.weak++;
    else if (it.status === 'strong') computed.strong++;
    else computed.unstudied++;
    if (it.isHard && it.status === 'weak') computed.hard++;
  }
  const countsSrc = src.counts ?? {};
  return {
    ref: makeListRef({ ref: src.ref ?? fallbackRef, link: src.link }, 'list'),
    kind: src.kind ?? null,
    title: src.title ?? src.originalListTitle ?? src.name ?? 'List',
    subtitle: src.subtitle ?? src.examLevelName ?? src.examName ?? null,
    status: src.status ?? src.originalStatus ?? null,
    visibility: src.visibility ?? src.customFocusVisibility ?? null,
    userFocusId: src.userFocusId ?? null,
    focusId: src.focusId ?? null,
    customFocusId: src.customFocusId ?? null,
    counts: {
      weak: Number(countsSrc.weak ?? sumsOr(computed.weak, src.numWeak)),
      strong: Number(countsSrc.strong ?? sumsOr(computed.strong, src.numStrong)),
      unstudied: Number(countsSrc.unstudied ?? sumsOr(computed.unstudied, src.numUnstudied)),
      hard: Number(countsSrc.hard ?? computed.hard),
      total: Number(countsSrc.total ?? items.length),
    },
    items,
    exitPath: src.exitPath ?? null,
  };
}

function sumsOr(computed, override) {
  return override != null ? override : computed;
}

/* ------------------------------ progress ------------------------------ */

export function normalizeProgress(raw) {
  const src = raw ?? {};
  const counts = { ...(src.counts ?? src.wordCountsByStatus ?? {}) };
  const sessions = { ...(src.sessions ?? src.studySessionStats ?? {}) };
  const attempts = { ...(src.attempts ?? src.attemptsStats ?? {}) };
  if (!Array.isArray(attempts.attempts)) attempts.attempts = [];
  const velocity = { ...(src.velocity ?? src.velocityStats ?? {}) };
  const retention = { ...(src.retention ?? src.retentionStats ?? {}) };

  const forecastRaw = src.forecast ?? src.futureReviews ?? {};
  const daysRaw = Array.isArray(forecastRaw.days) ? forecastRaw.days : [];
  const forecastDays = daysRaw.map((d) => {
    const date = d.date ?? null;
    const label = d.label ?? (date ? fmtDate(date) : [d['date-m'], d['date-d']].filter(Boolean).join(' '));
    return {
      date,
      label,
      weekday: d['date-wd'] ?? d.weekday ?? '',
      reviews: Number(d.reviews ?? 0),
    };
  });
  const bucketSrc = forecastRaw.buckets ?? forecastRaw;
  const buckets = {};
  for (const k of ['30', '60', '90', '180', '365']) {
    const v = bucketSrc?.[k];
    buckets[k] = v == null ? null : Number(v);
  }
  const forecast = { days: forecastDays, buckets };

  const historyRaw = src.history ?? src.historicBrainRecords ?? [];
  const history = (Array.isArray(historyRaw) ? historyRaw : []).map((h) => ({
    date: h.date ?? h.label ?? '',
    wordsKnown: Number(h.num_words_known ?? h.wordsKnown ?? h.numWordsKnown ?? 0),
    strong: Number(h.num_words_strong ?? h.strong ?? h.numStrong ?? 0),
    strongAllTypes: Number(h.num_strong_all_types ?? h.num_strong ?? h.strong ?? 0),
    weak: Number(h.num_words_weak ?? h.weak ?? h.numWeak ?? 0),
    memorized: Number(h.num_memorized ?? 0),
    mastered: Number(h.num_mastered ?? 0),
    leeches: Number(h.num_leeches ?? 0),
    blocked: Number(h.num_blocked ?? 0),
    assumed: Number(h.num_words_assumed ?? 0),
  }));

  const consistency = src.consistency && typeof src.consistency === 'object' ? src.consistency : {};
  const preferences = { ...(src.preferences ?? src.userPreferences ?? {}) };
  const flags = {
    memoryDecayPaused: Boolean(src.flags?.memoryDecayPaused ?? src.memoryDecayPaused ?? false),
    maxWords: src.flags?.maxWords ?? src.maxWords ?? counts.studied ?? null,
    userRange: src.flags?.userRange ?? src.userRange ?? null,
    userVocabGrowthRange: src.flags?.userVocabGrowthRange ?? src.userVocabGrowthRange ?? null,
  };
  return { counts, sessions, attempts, velocity, retention, forecast, history, consistency, preferences, flags };
}

/* ------------------------------ sessions ------------------------------ */

const DISPLAY_KEYS = [
  'highlightHard', 'simplifiedFont', 'traditionalFont', 'characterSet', 'primaryScript',
  'pinyinStyle', 'coloredCharacters', 'coloredPinyin', 'toneColorScheme', 'customToneColors',
  'dark', 'userAutoCopy', 'userAutoPlay', 'userSentences', 'userShortcutsReminder', 'userShortcutHints',
];

export function normalizeCard(c) {
  const src = c ?? {};
  const definitionsRaw = src.common_definitions ?? src.definitions ?? [];
  return {
    wordId: Number(src.word_id ?? src.wordId ?? src.id ?? 0),
    type: src.type ?? 'weak',
    simplified: src.simplified ?? '',
    traditional: src.traditional ?? src.simplified ?? '',
    epinyin: src.epinyin ?? src.opinyin ?? '',
    opinyin: src.opinyin ?? src.epinyin ?? '',
    tpinyin: src.tpinyin ?? '',
    spinyin: src.spinyin ?? '',
    etones: src.etones ?? '',
    otones: src.otones ?? src.etones ?? '',
    definitions: normalizeDefinitions(definitionsRaw),
    properNouns: Array.isArray(src.proper_nouns) ? src.proper_nouns : [],
    hard: Boolean(src.hard ?? false),
    note: src.note ?? null,
    sentence: normalizeSentence(src.sentence),
    wordAudioUrl: src.word_audio_url ?? src.wordAudioUrl ?? null,
    sentenceAudioUrl: src.sentence_audio_url ?? src.sentenceAudioUrl ?? null,
    previouslySeen: Boolean(src.previous_seen ?? src.previouslySeen ?? false),
    remainingDelay: src.remaining_delay ?? 0,
    originallyAssumed: Boolean(src.originally_assumed ?? false),
    numTimesMarkedCorrect: src.num_times_marked_correct ?? 0,
  };
}

export function normalizeSchemaSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.filter((s) => s && typeof s === 'object').map((s) => {
    const out = {};
    for (const [k, v] of Object.entries(s)) out[k] = Boolean(v);
    return out;
  });
}

export function normalizeSession(raw) {
  const src = raw?.session ?? raw ?? {};
  const cards = (src.cards ?? src.initCards ?? []).map(normalizeCard).filter((c) => c.wordId);
  const schemasRaw = src.schemas ?? {};
  const schemas = {
    review: normalizeSchemaSteps(schemasRaw.review ?? src.reviewSchema ?? []),
    new: normalizeSchemaSteps(schemasRaw.new ?? src.newSchema ?? schemasRaw.review ?? src.reviewSchema ?? []),
    production: normalizeSchemaSteps(schemasRaw.production ?? src.productionSchema ?? []),
  };
  const display = {};
  const displaySrc = src.display ?? {};
  for (const key of DISPLAY_KEYS) {
    if (displaySrc[key] !== undefined) display[key] = displaySrc[key];
    else if (src[key] !== undefined) display[key] = src[key];
  }
  const sessionId = Number(src.sessionId ?? src.study_session_id ?? src.studySessionId ?? 0);
  const wordIds = Array.isArray(src.wordIds)
    ? src.wordIds.map(Number)
    : Array.isArray(src.word_ids)
      ? src.word_ids.map(Number)
      : cards.map((c) => c.wordId);
  const study2 = Boolean(src.study2Eligible ?? src.study_2_eligible ?? src.flow === 'v2');
  return {
    sessionId,
    limitType: src.limitType ?? src.limit_type ?? 'words',
    limitValue: Number(src.limitValue ?? src.limit_value ?? cards.length),
    numWeakMemories: Number(src.numWeakMemories ?? src.num_weak_memories ?? 0),
    cards,
    wordIds,
    schemas,
    display,
    training: {
      trainProduction: Boolean(src.training?.trainProduction ?? src.trainProduction ?? src.train_production ?? false),
    },
    vocabularyLists: Array.isArray(src.vocabularyLists) ? src.vocabularyLists : [],
    study2Eligible: study2,
    unsupportedFlow: study2,
  };
}

/* ------------------------------- audio ------------------------------- */

export function normalizeAudioUrl(raw, kind = 'word') {
  if (!raw) return null;
  if (typeof raw === 'string') return raw;
  const direct = kind === 'word'
    ? (raw.url ?? raw.wordAudioUrl ?? raw.word_audio_url ?? raw.data?.word_audio_url)
    : (raw.url ?? raw.sentenceAudioUrl ?? raw.sentence_audio_url ?? raw.data?.sentence_audio_url);
  if (typeof direct === 'string' && direct) return direct;
  const alt = raw.data?.url ?? raw.data?.audio_url;
  return typeof alt === 'string' && alt ? alt : null;
}

/* ----------------------------- utilities ----------------------------- */

export function percentChange(current, previous) {
  if (previous == null || !Number.isFinite(Number(previous)) || Number(previous) === 0) return null;
  return round(((Number(current) - Number(previous)) / Number(previous)) * 100, 1);
}
