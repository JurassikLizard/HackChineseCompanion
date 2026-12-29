// Small shared helpers: escaping, formatting, pinyin colouring, routing utilities.

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape a value for safe interpolation into HTML text or a quoted attribute. */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function htmlToEl(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html).trim();
  return tpl.content.firstElementChild;
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function round(n, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
}

export function fmtInt(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return Math.round(num).toLocaleString('en-US');
}

export function fmtFloat(n, digits = 1) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return num.toFixed(digits);
}

/** Accepts a 0–1 ratio or a 0–100 percentage and renders a percentage string. */
export function fmtRatio(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  const pct = num <= 1 ? num * 100 : num;
  return `${Math.round(pct)}%`;
}

export function fmtInterval(days) {
  const num = Number(days);
  if (days == null || !Number.isFinite(num)) return '—';
  if (num < 1) {
    const hours = Math.max(1, Math.round(num * 24));
    return `${hours}h`;
  }
  if (num < 30) return `${Math.round(num)}d`;
  if (num < 365) return `${(num / 30.44).toFixed(num < 100 ? 1 : 0)} mo`;
  return `${(num / 365).toFixed(1)} yr`;
}

export function fmtIntervalLong(days) {
  const num = Number(days);
  if (days == null || !Number.isFinite(num)) return 'Not scheduled';
  if (num < 1) return `${(num * 24).toFixed(1)} hours (${num.toFixed(2)} days)`;
  if (num < 60) return `${num.toFixed(1)} days`;
  return `${num.toFixed(1)} days · ${(num / 30.44).toFixed(1)} months`;
}

export function fmtSeconds(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function fmtDurationWords(totalSeconds) {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(value, { year = false } = {}) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${year ? `, ${d.getFullYear()}` : ''}`;
}

export function fmtDateTime(value) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${fmtDate(d, { year: true })} · ${hh}:${mm}`;
}

export function daysAgo(value, now = Date.now()) {
  if (!value) return null;
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now - t) / 86400000));
}

export function isoDate(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(date, days) {
  const d = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** Deterministic PRNG (mulberry32) so demo data is stable for a given seed. */
export function seededRandom(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TONE_COLORS = { 1: '#ff5c5c', 2: '#39c46d', 3: '#5b8dff', 4: '#c17bff', 5: '#9aa4b2' };

/**
 * Render pinyin with optional per-syllable tone colouring.
 * `tones` is a digit string aligned with whitespace-separated syllables (e.g. "41").
 */
export function renderPinyin(pinyin, tones, colored = false, customColors = null) {
  const text = String(pinyin ?? '');
  if (!text) return '';
  if (!colored) return `<span class="pinyin">${esc(text)}</span>`;
  const syllables = text.split(/\s+/);
  const digits = String(tones ?? '').split('');
  const palette = { ...TONE_COLORS };
  if (customColors && typeof customColors === 'object') {
    for (const k of Object.keys(customColors)) {
      if (customColors[k]) palette[k] = customColors[k];
    }
  }
  const parts = syllables.map((syl, i) => {
    if (!syl) return '';
    const tone = digits[i] && palette[digits[i]] ? digits[i] : '5';
    return `<span class="pinyin-syl" data-tone="${esc(tone)}" style="color:${esc(palette[tone])}">${esc(syl)}</span>`;
  });
  return `<span class="pinyin pinyin--colored">${parts.join(' ')}</span>`;
}

/** Convert a string to a stable non-negative integer seed. */
export function hashString(str) {
  let h = 2166136261;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function debounce(fn, ms = 150) {
  let t = null;
  return function debounced(...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

export function uniqueChars(text) {
  const set = new Set();
  for (const ch of String(text ?? '')) {
    if (/[\u3400-\u9fff]/.test(ch)) set.add(ch);
  }
  return set;
}

/** Parse `#/route/param?query` into `{ name, param, query }`. */
export function parseHash(hash = '') {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  const query = {};
  if (queryPart) {
    for (const pair of queryPart.split('&')) {
      if (!pair) continue;
      const [k, v = ''] = pair.split('=');
      try {
        query[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch {
        query[k] = v;
      }
    }
  }
  return { name: segments[0] || 'home', param: segments[1] || null, extra: segments.slice(2), query };
}

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}
