// Local settings + theme + tiny event bus. No account secrets are ever stored here:
// in live mode the optional adapter token is kept in localStorage on this device only.

const SETTINGS_KEY = 'hc.settings.v1';

const DEFAULT_SETTINGS = Object.freeze({
  mode: null, // 'demo' | 'live' | null (not onboarded)
  baseUrl: '/api/v1',
  token: '',
  theme: 'system', // 'system' | 'dark' | 'light'
  reduceMotion: false,
  reviewSteps: 2, // 2 | 4
  characterFont: 'kaiti', // 'kaiti' | 'songti' | 'heiti' | 'yuanti' | 'fangsong'
  reminderEnabled: false,
  reminderTime: '20:00',
  reminderTimezone: '',
  reminderOnlyWhenDue: true,
  reminderIncludeStreak: true,
  reminderSkipIfStudied: true,
});

function readSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let settings = readSettings();

export function getSettings() {
  return { ...settings };
}

export function updateSettings(patch) {
  settings = { ...settings, ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be unavailable (private mode); settings stay in memory */
  }
  applyTheme();
  emit('settings', getSettings());
  return getSettings();
}

export function clearSettings() {
  settings = { ...DEFAULT_SETTINGS };
  try {
    localStorage.removeItem(SETTINGS_KEY);
  } catch {
    /* ignore */
  }
  applyTheme();
  emit('settings', getSettings());
}

/* ---------- theme ---------- */

function effectiveTheme() {
  if (settings.theme === 'dark' || settings.theme === 'light') return settings.theme;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function applyTheme() {
  if (typeof document === 'undefined') return;
  const theme = effectiveTheme();
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.characterFont = settings.characterFont || 'kaiti';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f6f2ea' : '#0d1015');
}

/* ---------- event bus ---------- */

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => off(event, fn);
}

export function off(event, fn) {
  listeners.get(event)?.delete(fn);
}

export function emit(event, detail) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of Array.from(set)) {
    try {
      fn(detail);
    } catch (err) {
      console.error(`[store] listener error for ${event}`, err);
    }
  }
}

/** Shared UI flags that are not persisted. */
export const ui = {
  installPrompt: null,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  dueNow: null,
  activity: [], // recent activity feed for home screen (in-memory)
};
