// Web Push subscription helpers for the daily streak reminder.
// Only works in live mode because the adapter holds the VAPID keys and sends the pushes.

import { createClient } from './api.js';
import { getSettings } from './store.js';

export function pushSupported() {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getRegistration() {
  if (!pushSupported()) throw new Error('Push notifications are not supported in this browser.');
  const reg = await navigator.serviceWorker.ready;
  return reg;
}

export function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  try {
    const reg = await getRegistration();
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/**
 * Subscribe this device and register (or update) the daily reminder on the adapter.
 * Must be called from a user gesture so the browser allows the permission prompt.
 */
export async function enableReminders({
  time = '20:00', timezone = localTimeZone(),
  onlyWhenDue = true, includeStreak = true, skipIfStudied = true,
} = {}) {
  if (getSettings().mode !== 'live') throw new Error('Reminders need a live adapter connection.');
  if (!pushSupported()) throw new Error('Push notifications are not supported in this browser.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted.');

  const api = createClient();
  const { publicKey } = await api.getPushKey();
  if (!publicKey) throw new Error('The adapter did not provide a push public key.');

  const reg = await getRegistration();
  const serverKey = urlBase64ToUint8Array(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // If the adapter's VAPID key changed, the browser's old subscription is
    // bound to the previous key and pushes will be rejected. Resubscribe.
    const existingKey = sub.options?.applicationServerKey
      ? new Uint8Array(sub.options.applicationServerKey)
      : null;
    const sameKey = existingKey
      && existingKey.length === serverKey.length
      && existingKey.every((b, i) => b === serverKey[i]);
    if (!sameKey) {
      try { await sub.unsubscribe(); } catch { /* ignore */ }
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: serverKey,
    });
  }
  const reminder = { enabled: true, time, timezone, onlyWhenDue, includeStreak, skipIfStudied };
  await api.subscribePush(sub.toJSON(), reminder);
  return { subscription: sub, reminder };
}

export async function updateReminder({ time, timezone, enabled, onlyWhenDue, includeStreak, skipIfStudied } = {}) {
  if (getSettings().mode !== 'live') throw new Error('Reminders need a live adapter connection.');
  const api = createClient();
  const sub = await currentSubscription();
  const patch = {};
  if (time !== undefined) patch.time = time;
  if (timezone !== undefined) patch.timezone = timezone;
  if (enabled !== undefined) patch.enabled = enabled;
  if (onlyWhenDue !== undefined) patch.onlyWhenDue = onlyWhenDue;
  if (includeStreak !== undefined) patch.includeStreak = includeStreak;
  if (skipIfStudied !== undefined) patch.skipIfStudied = skipIfStudied;
  if (sub?.endpoint) patch.endpoint = sub.endpoint;
  return api.updateReminder(patch);
}

export async function disableReminders() {
  const api = createClient();
  const sub = await currentSubscription().catch(() => null);
  if (sub) {
    try { await api.unsubscribePush(sub.endpoint); } catch { /* remove locally even if the adapter is offline */ }
    try { await sub.unsubscribe(); } catch { /* ignore */ }
  } else {
    try { await api.unsubscribePush(null); } catch { /* ignore */ }
  }
}

export async function sendTestReminder() {
  const api = createClient();
  const sub = await currentSubscription();
  return api.sendTestPush(sub?.endpoint || null);
}
