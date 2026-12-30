// Web Push (VAPID + RFC 8291 aes128gcm) and the daily streak reminder scheduler.
// Zero dependencies: only Node's crypto, http2 and Intl.

import crypto from 'node:crypto';
import http2 from 'node:http2';
import https from 'node:https';

export function b64url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

// Apple's push service rejects placeholder contacts such as admin@localhost
// with 403 BadJwtToken. Use a resolvable https URL as the no-config fallback.
export const DEFAULT_VAPID_SUBJECT = 'https://github.com/jurassiklizard/hackchinesecompanion';

function isLocalHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return !host
    || host === 'localhost'
    || host === '::1'
    || /^127\./.test(host)
    || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
    || !host.includes('.')
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.invalid')
    || host.endsWith('.test')
    || host.endsWith('.example')
    || host === 'example.com'
    || host === 'example.org'
    || host === 'example.net';
}

/** True when a VAPID `sub` is accepted by strict services like Apple's. */
export function isValidVapidSubject(subject) {
  if (typeof subject !== 'string' || !subject.trim()) return false;
  let parsed;
  try { parsed = new URL(subject.trim()); } catch { return false; }
  if (parsed.protocol === 'mailto:') {
    const address = parsed.pathname;
    const at = address.lastIndexOf('@');
    if (at < 1 || at === address.length - 1) return false;
    return !isLocalHostname(address.slice(at + 1));
  }
  if (parsed.protocol === 'https:') return !isLocalHostname(parsed.hostname);
  return false;
}

function generateVapidKeys(subject) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rawPublic = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
  return {
    publicKey: b64url(rawPublic),
    privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    subject,
  };
}

function keysMatch(vapid) {
  try {
    const publicKey = crypto.createPublicKey(vapid.privateKey);
    const derived = b64url(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65));
    return derived === vapid.publicKey;
  } catch {
    return false;
  }
}

export function ensureVapidKeys(store, subject = DEFAULT_VAPID_SUBJECT) {
  const chosenSubject = isValidVapidSubject(subject) ? subject.trim() : DEFAULT_VAPID_SUBJECT;
  if (!store.state.vapid?.privateKey || !store.state.vapid?.publicKey) {
    store.state.vapid = generateVapidKeys(chosenSubject);
    store.save();
  } else if (!keysMatch(store.state.vapid)) {
    // A mismatched pair produces 403 BadJwtToken on strict push services.
    store.state.vapid = generateVapidKeys(chosenSubject);
    store.save();
  }
  if (store.state.vapid.subject !== chosenSubject) {
    store.state.vapid.subject = chosenSubject;
    store.save();
  }
  return store.state.vapid;
}

function signVapidJwt(audience, vapid) {
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64url(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: vapid.subject || DEFAULT_VAPID_SUBJECT,
  }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: crypto.createPrivateKey(vapid.privateKey),
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${b64url(signature)}`;
}

export function vapidHeaders(endpoint, vapid) {
  const audience = new URL(endpoint).origin;
  const jwt = signVapidJwt(audience, vapid);
  return { Authorization: `vapid t=${jwt}, k=${vapid.publicKey}` };
}

/** Non-secret diagnostics for a VAPID token (never returns the signature). */
export function describeVapidToken(endpoint, vapid, nowMs = Date.now()) {
  const audience = new URL(endpoint).origin;
  const jwt = signVapidJwt(audience, vapid);
  const [headerPart, payloadPart, signaturePart] = jwt.split('.');
  let header = null;
  let payload = null;
  let signatureOk = false;
  try { header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')); } catch { /* ignore */ }
  try { payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')); } catch { /* ignore */ }
  try {
    const rawPublic = Buffer.from(vapid.publicKey, 'base64url');
    const spki = Buffer.concat([
      Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'),
      rawPublic,
    ]);
    const key = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    signatureOk = crypto.verify('sha256', Buffer.from(`${headerPart}.${payloadPart}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signaturePart, 'base64url'));
  } catch { /* ignore */ }
  return { header, payload, signatureOk, audience, now: Math.floor(nowMs / 1000), publicKeyBytes: Buffer.from(vapid.publicKey, 'base64url').length };
}

function hkdfExtract(salt, ikm) {
  return crypto.createHmac('sha256', salt).update(ikm).digest();
}

function hkdfExpand(prk, info, length) {
  const chunks = [];
  let previous = Buffer.alloc(0);
  let counter = 1;
  let total = 0;
  while (total < length) {
    const hmac = crypto.createHmac('sha256', prk);
    hmac.update(previous);
    hmac.update(info);
    hmac.update(Buffer.from([counter]));
    previous = hmac.digest();
    chunks.push(previous);
    total += previous.length;
    counter += 1;
  }
  return Buffer.concat(chunks).subarray(0, length);
}

function hkdf(salt, ikm, info, length) {
  return hkdfExpand(hkdfExtract(salt, ikm), info, length);
}

/** Encrypt a JSON payload for one PushSubscription using RFC 8291 aes128gcm. */
export function encryptPayload(subscription, payload) {
  const userAgentPublic = Buffer.from(subscription.keys?.p256dh || '', 'base64url');
  const authSecret = Buffer.from(subscription.keys?.auth || '', 'base64url');
  if (userAgentPublic.length !== 65 || authSecret.length !== 16) {
    throw new Error('Invalid push subscription keys.');
  }
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const sharedSecret = ecdh.computeSecret(userAgentPublic);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), userAgentPublic, asPublic]);
  const ikm = hkdf(authSecret, sharedSecret, keyInfo, 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);

  const plaintext = Buffer.concat([Buffer.from(JSON.stringify(payload), 'utf8'), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ciphertext]);
}

function http2Post(endpoint, headers, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint);
    const client = http2.connect(url.origin);
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      try { client.close(); } catch { /* ignore */ }
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('Push service timed out.')), timeoutMs);
    client.on('error', (e) => {
      clearTimeout(timer);
      finish(reject, e);
    });
    let req;
    try {
      req = client.request({
        ':method': 'POST',
        ':path': url.pathname + url.search,
        ...headers,
        'content-length': body.length,
      });
    } catch (e) {
      clearTimeout(timer);
      finish(reject, e);
      return;
    }
    let status = 0;
    let responseBody = '';
    req.on('response', (hdrs) => { status = Number(hdrs[':status']) || 0; });
    req.setEncoding('utf8');
    req.on('data', (chunk) => { if (responseBody.length < 500) responseBody += chunk; });
    req.on('end', () => {
      clearTimeout(timer);
      finish(resolve, { status, body: responseBody });
    });
    req.on('error', (e) => {
      clearTimeout(timer);
      finish(reject, e);
    });
    req.end(body);
  });
}

function httpsPost(endpoint, headers, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint);
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    const req = https.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        ...headers,
        'content-length': body.length,
      },
    }, (res) => {
      let responseBody = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (responseBody.length < 500) responseBody += chunk; });
      res.on('end', () => {
        finish(resolve, { status: res.statusCode || 0, body: responseBody });
      });
      res.on('error', (e) => finish(reject, e));
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Push service timed out.'));
    });
    req.on('error', (e) => finish(reject, e));
    req.end(body);
  });
}

export async function sendWebPush(subscription, payload, vapid, {
  ttl = 86400,
  urgency = 'normal',
  timeoutMs = 15000,
  http2PostImpl = http2Post,
  httpsPostImpl = httpsPost,
} = {}) {
  const body = encryptPayload(subscription, payload);
  const headers = {
    ...vapidHeaders(subscription.endpoint, vapid),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(ttl),
    urgency,
  };
  try {
    // HTTP/1.1 works across FCM, Mozilla, WNS and Apple. Apple's HTTP/2
    // responder rejects valid VAPID tokens with 403 BadJwtToken, so prefer
    // HTTP/1.1 and only fall back to HTTP/2 when the h1 transport fails.
    return await httpsPostImpl(subscription.endpoint, headers, body, timeoutMs);
  } catch (e) {
    // A timeout may mean the request was already delivered, so don't retry it.
    if (/timed out/i.test(String(e?.message || ''))) throw e;
    return http2PostImpl(subscription.endpoint, headers, body, timeoutMs);
  }
}

/* ------------------------- streak reminder logic ------------------------- */

function zonedParts(date, timeZone) {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour: Number(parts.hour),
      minute: Number(parts.minute),
    };
  } catch {
    const d = new Date(date);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
  }
}

export function reminderDue(reminder, now = new Date()) {
  if (!reminder?.enabled) return null;
  const target = /^(\d{2}):(\d{2})$/.exec(String(reminder.time || ''));
  if (!target) return null;
  const parts = zonedParts(now, reminder.timezone);
  const localDate = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  if (reminder.lastSentDate === localDate) return null;
  const nowMinutes = parts.hour * 60 + parts.minute;
  const targetMinutes = Number(target[1]) * 60 + Number(target[2]);
  // Send on/after the chosen local time, but not later than 4 hours after it.
  if (nowMinutes < targetMinutes || nowMinutes > targetMinutes + 240) return null;
  if (reminder.lastAttemptDate === localDate && reminder.lastAttemptOk === false) {
    const last = reminder.lastAttemptAt ? new Date(reminder.lastAttemptAt).getTime() : 0;
    if (now.getTime() - last < 30 * 60_000) return null;
  }
  return { localDate, ...parts };
}

export function computeStreakForDate(consistency, { year, month, day }) {
  const secondsByDate = new Map();
  for (const [y, months] of Object.entries(consistency || {})) {
    for (const [m, monthData] of Object.entries(months || {})) {
      for (const [d, sec] of Object.entries(monthData?.days || {})) {
        const key = `${y}-${String(Number(m)).padStart(2, '0')}-${String(Number(d)).padStart(2, '0')}`;
        secondsByDate.set(key, Number(sec) || 0);
      }
    }
  }
  const keyOf = (dt) => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  const localAsUtc = new Date(Date.UTC(year, month - 1, day, 12));
  const todayKey = keyOf(localAsUtc);
  const todaySeconds = secondsByDate.get(todayKey) || 0;
  let current = 0;
  let cursor = new Date(localAsUtc);
  if (!(todaySeconds > 0)) cursor = new Date(cursor.getTime() - 86400000);
  while ((secondsByDate.get(keyOf(cursor)) || 0) > 0) {
    current += 1;
    cursor = new Date(cursor.getTime() - 86400000);
    if (current > 3660) break;
  }
  return { current, longest: current, todaySeconds };
}

export function buildReminderMessage({ streak, dueNow, studiedToday, includeStreak = true }) {
  if (studiedToday) return null;
  const due = Number(dueNow) || 0;
  if (streak > 0 && includeStreak) {
    return {
      title: `Keep your ${streak}-day streak alive`,
      body: due > 0
        ? `${due} word${due === 1 ? '' : 's'} due today. A short review keeps the streak going.`
        : 'No words due right now — a quick practice keeps the streak going.',
      url: './#/home',
      tag: 'daily-streak-reminder',
    };
  }
  return {
    title: 'Time for today\u2019s review',
    body: due > 0
      ? `${due} word${due === 1 ? '' : 's'} due today. Start a session to begin a new streak.`
      : 'Start a short session today and begin a new streak.',
    url: './#/home',
    tag: 'daily-streak-reminder',
  };
}

/**
 * Create the reminder scheduler. `upstream` is used for fresh dashboard stats;
 * `sendPush` defaults to sendWebPush (injectable for tests).
 */
export function createReminderScheduler({ store, upstream, sendPush = sendWebPush, subject = DEFAULT_VAPID_SUBJECT, logger = console, now = () => new Date() } = {}) {
  let running = false;

  async function tick() {
    if (running) return;
    running = true;
    try {
      const vapid = ensureVapidKeys(store, subject);
      const stamp = now();
      const due = [];
      for (const sub of store.getSubscriptions()) {
        const timing = reminderDue(sub.reminder, stamp);
        if (timing) due.push({ sub, timing });
      }
      if (!due.length) return;

      let progress = null;
      let stats = null;
      try {
        progress = await upstream.dashboard({ fresh: true });
        stats = {
          consistency: progress.consistency || {},
          dueNow: progress.wordCountsByStatus?.due_now ?? progress.wordCountsByStatus?.weak ?? 0,
        };
      } catch (e) {
        stats = null;
      }

      for (const { sub, timing } of due) {
        const opts = sub.reminder || {};
        const streakInfo = stats
          ? computeStreakForDate(stats.consistency, { year: timing.year, month: timing.month, day: timing.day })
          : { current: 0, todaySeconds: 0 };
        const skipStudied = opts.skipIfStudied !== false && streakInfo.todaySeconds > 0;
        const skipNoDue = opts.onlyWhenDue !== false && stats !== null && (Number(stats.dueNow) || 0) === 0;
        const payload = (skipStudied || skipNoDue)
          ? null
          : buildReminderMessage({
              streak: streakInfo.current,
              dueNow: stats?.dueNow ?? 0,
              studiedToday: false,
              includeStreak: opts.includeStreak !== false,
            });
        const attemptAt = new Date().toISOString();
        if (!payload) {
          // Nothing to send today (already studied, or no due words with onlyWhenDue); mark handled.
          store.updateReminder(sub.endpoint, { lastSentDate: timing.localDate, lastAttemptDate: timing.localDate, lastAttemptAt: attemptAt, lastAttemptOk: true });
          continue;
        }
        try {
          const res = await sendPush(sub, payload, vapid);
          if (res?.status === 404 || res?.status === 410) {
            store.removeSubscription(sub.endpoint);
            continue;
          }
          if (res?.status >= 200 && res.status < 300) {
            store.updateReminder(sub.endpoint, {
              lastSentDate: timing.localDate,
              lastAttemptDate: timing.localDate,
              lastAttemptAt: attemptAt,
              lastAttemptOk: true,
              lastError: null,
            });
          } else {
            store.updateReminder(sub.endpoint, {
              lastAttemptDate: timing.localDate,
              lastAttemptAt: attemptAt,
              lastAttemptOk: false,
              lastError: `HTTP ${res?.status || 0}`,
            });
            logger.warn?.(`[push] reminder rejected with HTTP ${res?.status || 0}`);
          }
        } catch (e) {
          store.updateReminder(sub.endpoint, {
            lastAttemptDate: timing.localDate,
            lastAttemptAt: attemptAt,
            lastAttemptOk: false,
            lastError: e.message || 'send failed',
          });
          logger.warn?.(`[push] reminder failed: ${e.message || e}`);
        }
      }
    } finally {
      running = false;
    }
  }

  function start({ intervalMs = 60_000, initialDelayMs = 5_000 } = {}) {
    const first = setTimeout(() => { tick().catch(() => {}); }, initialDelayMs);
    const timer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
    first.unref?.();
    timer.unref?.();
    return () => { clearTimeout(first); clearInterval(timer); };
  }

  return { tick, start };
}
