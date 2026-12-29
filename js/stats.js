// Derived views over Dashboard consistency data.
// NOTE: Hack Chinese has no literal "streak" or "daily goal" field in the observed props.
// Anything computed here is explicitly labelled as a derived product feature in the UI.

import { addDays, isoDate } from './util.js';

/** Flatten consistency{year}{month}{days{day: seconds}} into a sorted array. */
export function collectDays(consistency, { fromYear, toYear } = {}) {
  const out = [];
  if (!consistency || typeof consistency !== 'object') return out;
  for (const yearKey of Object.keys(consistency)) {
    const year = Number(yearKey);
    if (!Number.isFinite(year)) continue;
    if (fromYear != null && year < fromYear) continue;
    if (toYear != null && year > toYear) continue;
    const months = consistency[yearKey] || {};
    for (const monthKey of Object.keys(months)) {
      const month = Number(monthKey);
      if (!Number.isFinite(month)) continue;
      const days = months[monthKey]?.days || {};
      for (const dayKey of Object.keys(days)) {
        const day = Number(dayKey);
        if (!Number.isFinite(day)) continue;
        const date = new Date(year, month - 1, day, 12, 0, 0, 0);
        if (Number.isNaN(date.getTime())) continue;
        out.push({ date, key: isoDate(date), year, month, day, seconds: Number(days[dayKey]) || 0 });
      }
    }
  }
  out.sort((a, b) => a.date - b.date);
  return out;
}

function dayLookup(consistency, now) {
  const map = new Map();
  const year = now.getFullYear();
  const flat = collectDays(consistency, { fromYear: year - 1, toYear: year });
  for (const d of flat) map.set(d.key, d.seconds);
  return map;
}

/**
 * Current streak: consecutive days (ending today, or yesterday if today has no time yet)
 * with more than `minSeconds` of study time.
 */
export function computeStreak(consistency, now = new Date(), minSeconds = 1) {
  const map = dayLookup(consistency, now);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  let cursor = today;
  let current = 0;
  if (!((map.get(isoDate(cursor)) || 0) > minSeconds)) {
    cursor = addDays(cursor, -1);
  }
  while ((map.get(isoDate(cursor)) || 0) > minSeconds) {
    current += 1;
    cursor = addDays(cursor, -1);
    if (current > 3660) break;
  }
  // Longest streak in the available data (bounded to last 400 days for speed/clarity).
  let longest = 0;
  let run = 0;
  let prev = null;
  for (let i = 399; i >= 0; i--) {
    const d = addDays(today, -i);
    const active = (map.get(isoDate(d)) || 0) > minSeconds;
    if (active) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
    prev = d;
  }
  return { current, longest: Math.max(longest, current), todaySeconds: map.get(isoDate(today)) || 0, minSeconds };
}

/** Last N days (oldest → newest), including today. */
export function lastNDays(consistency, n = 7, now = new Date()) {
  const map = dayLookup(consistency, now);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    const seconds = map.get(isoDate(d)) || 0;
    out.push({ date: d, key: isoDate(d), seconds, active: seconds > 0 });
  }
  return out;
}

export function sumSeconds(days) {
  return days.reduce((sum, d) => sum + (Number(d.seconds) || 0), 0);
}

/** Build a calendar matrix for a year: weeks of 7 days (Mon–Sun), padded with nulls. */
export function calendarWeeks(consistency, year) {
  const map = new Map();
  for (const d of collectDays(consistency, { fromYear: year, toYear: year })) map.set(d.key, d.seconds);
  const jan1 = new Date(year, 0, 1, 12, 0, 0, 0);
  const dec31 = new Date(year, 11, 31, 12, 0, 0, 0);
  const start = addDays(jan1, -((jan1.getDay() + 6) % 7)); // Monday on/before Jan 1
  const weeks = [];
  let week = [];
  let cursor = start;
  while (cursor <= dec31 || week.length) {
    if (cursor > dec31 && week.length === 0) break;
    if (cursor.getFullYear() === year) {
      week.push({ key: isoDate(cursor), date: new Date(cursor), seconds: map.get(isoDate(cursor)) || 0 });
    } else {
      week.push(null);
    }
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
    cursor = addDays(cursor, 1);
    if (weeks.length > 54) break;
  }
  if (week.length) weeks.push(week);
  return weeks;
}

export function heatLevel(seconds) {
  if (!seconds) return 0;
  if (seconds < 300) return 1;
  if (seconds < 900) return 2;
  if (seconds < 1800) return 3;
  return 4;
}
