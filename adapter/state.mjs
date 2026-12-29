// Small encrypted JSON store for cookies, adapter tokens, push subscriptions and VAPID keys.
// Everything sensitive lives in one AES-256-GCM encrypted file under adapter/data/.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EMPTY_STATE = () => ({
  version: 1,
  cookies: {},
  tokens: [],
  pushSubscriptions: [],
  vapid: null,
});

function deriveKey(secret) {
  return crypto.scryptSync(String(secret), 'hc-adapter-state-v1', 32);
}

function encrypt(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function decrypt(key, blob) {
  if (blob.length < 28) throw new Error('State file is truncated.');
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const data = blob.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export class EncryptedStore {
  constructor({ dataDir, secret = '', encryptionKey = null } = {}) {
    this.dataDir = dataDir || path.resolve(process.cwd(), 'adapter', 'data');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.statePath = path.join(this.dataDir, 'state.enc');

    if (encryptionKey) {
      this.key = encryptionKey;
    } else if (secret) {
      this.key = deriveKey(secret);
    } else {
      this.key = this.#loadOrCreateKey();
    }
    this.state = this.#load();
  }

  #loadOrCreateKey() {
    const keyPath = path.join(this.dataDir, 'secret.key');
    try {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
    } catch { /* create below */ }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 });
    return key;
  }

  #load() {
    try {
      const blob = fs.readFileSync(this.statePath);
      const parsed = JSON.parse(decrypt(this.key, blob));
      return { ...EMPTY_STATE(), ...parsed };
    } catch {
      return EMPTY_STATE();
    }
  }

  save() {
    const blob = encrypt(this.key, JSON.stringify(this.state));
    const tmp = `${this.statePath}.tmp`;
    fs.writeFileSync(tmp, blob, { mode: 0o600 });
    fs.renameSync(tmp, this.statePath);
  }

  /* ------------------------------ cookies ------------------------------ */

  getCookies() {
    return { ...this.state.cookies };
  }

  setCookies(cookies) {
    this.state.cookies = { ...cookies };
    this.save();
  }

  clearCookies() {
    this.state.cookies = {};
    this.save();
  }

  /* ---------------------------- access tokens --------------------------- */

  issueToken(ttlDays = 30) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(token);
    const now = Date.now();
    this.state.tokens = (this.state.tokens || []).filter((t) => t.expiresAt > now);
    this.state.tokens.push({ tokenHash, createdAt: now, expiresAt: now + ttlDays * 86400000 });
    this.save();
    return { token, expiresAt: new Date(now + ttlDays * 86400000).toISOString() };
  }

  hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
  }

  verifyToken(token) {
    if (!token) return false;
    const digest = this.hashToken(token);
    const now = Date.now();
    let ok = false;
    for (const entry of this.state.tokens || []) {
      const a = Buffer.from(entry.tokenHash, 'hex');
      const b = Buffer.from(digest, 'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b) && entry.expiresAt > now) ok = true;
    }
    return ok;
  }

  revokeToken(token) {
    const digest = this.hashToken(token);
    const before = (this.state.tokens || []).length;
    this.state.tokens = (this.state.tokens || []).filter((t) => t.tokenHash !== digest);
    if (this.state.tokens.length !== before) this.save();
  }

  /* -------------------------- push subscriptions ------------------------ */

  getSubscriptions() {
    return this.state.pushSubscriptions || [];
  }

  upsertSubscription(sub, reminder) {
    const endpoint = sub?.endpoint;
    if (!endpoint) throw new Error('Subscription endpoint missing.');
    const list = this.state.pushSubscriptions || [];
    const existing = list.find((s) => s.endpoint === endpoint);
    const record = {
      endpoint,
      keys: { p256dh: sub.keys?.p256dh || '', auth: sub.keys?.auth || '' },
      expirationTime: sub.expirationTime ?? null,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      reminder: {
        enabled: reminder?.enabled !== false,
        time: normalizeTime(reminder?.time) || existing?.reminder?.time || '20:00',
        timezone: reminder?.timezone || existing?.reminder?.timezone || 'UTC',
        onlyWhenDue: reminder?.onlyWhenDue ?? existing?.reminder?.onlyWhenDue ?? true,
        includeStreak: reminder?.includeStreak ?? existing?.reminder?.includeStreak ?? true,
        skipIfStudied: reminder?.skipIfStudied ?? existing?.reminder?.skipIfStudied ?? true,
        lastSentDate: existing?.reminder?.lastSentDate || null,
        lastAttemptDate: existing?.reminder?.lastAttemptDate || null,
        lastAttemptAt: existing?.reminder?.lastAttemptAt || null,
        lastAttemptOk: existing?.reminder?.lastAttemptOk ?? null,
      },
    };
    if (existing) Object.assign(existing, record);
    else list.push(record);
    this.state.pushSubscriptions = list;
    this.save();
    return record;
  }

  updateReminder(endpoint, patch) {
    const sub = (this.state.pushSubscriptions || []).find((s) => s.endpoint === endpoint);
    if (!sub) return null;
    sub.reminder = { ...sub.reminder, ...patch };
    sub.reminder.time = normalizeTime(sub.reminder.time) || '20:00';
    sub.updatedAt = new Date().toISOString();
    this.save();
    return sub;
  }

  removeSubscription(endpoint) {
    const before = (this.state.pushSubscriptions || []).length;
    this.state.pushSubscriptions = (this.state.pushSubscriptions || []).filter((s) => s.endpoint !== endpoint);
    if (this.state.pushSubscriptions.length !== before) this.save();
  }

  findSubscriptionByTokenHash(tokenHash) {
    return (this.state.pushSubscriptions || []).filter((s) => !s.tokenHash || s.tokenHash === tokenHash);
  }
}

export function normalizeTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
