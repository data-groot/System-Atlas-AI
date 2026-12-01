import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { currentUid, isGuestUid, requestContext, safeUid } from './context.js';

/**
 * Guest mode: try SystemAtlas without an account.
 *
 *  - Identity: Firebase *anonymous* sign-in. The auth middleware maps those
 *    tokens to a `guest_<uid>` workspace, isolated like any signed-in user.
 *  - Lifetime: GUEST_TTL_MIN (30) minutes from the anonymous sign-in time
 *    (the token's auth_time), so expiry is enforced the same on every instance.
 *  - Storage: nothing persistent. Guest files live under the OS temp dir
 *    (RAM-backed on Cloud Run) and are deleted when the session ends; the
 *    anonymous Firebase user is deleted too.
 *  - Limits: Ask Atlas questions per session + per day, sessions per IP per
 *    hour, concurrent guests, and a smaller upload size.
 */
const env = (k, d) => Number(process.env[k]) || d;
export const GUEST = {
  enabled: process.env.GUEST_MODE !== 'off',
  ttlMs: env('GUEST_TTL_MIN', 30) * 60_000,
  askLimit: env('GUEST_ASK_LIMIT', 10),
  dailyAskLimit: env('GUEST_DAILY_ASK_LIMIT', 200),
  sessionsPerIpHour: env('GUEST_SESSIONS_PER_IP_HOUR', 5),
  maxConcurrent: env('GUEST_MAX_CONCURRENT', 40),
  uploadMb: env('GUEST_UPLOAD_MB', 10),
};

export const GUEST_ROOT = path.join(os.tmpdir(), 'systematlas-guests');
export const guestDir = (uid) => path.join(GUEST_ROOT, safeUid(uid));

const sessions = new Map(); // guestUid → { startedAt, expiresAt, asks, firebaseUid }
const ipStarts = new Map(); // ip → [session start timestamps within the last hour]
const daily = { date: '', asks: 0 };
const purgeHooks = []; // (uid) => void, registered by stores that cache per-user state

/** Stores register a callback that drops their in-memory state for a uid. */
export function onGuestPurge(fn) { purgeHooks.push(fn); }

const fail = (status, code, error) => ({ ok: false, status, code, error });

/**
 * Admit (or re-admit) a guest request. `startedAt` is the anonymous sign-in
 * time in ms. Returns { ok, uid, session } or { ok:false, status, code, error }.
 */
export function admitGuest({ firebaseUid, startedAt, ip = 'unknown', now = Date.now() }) {
  if (!GUEST.enabled) return fail(403, 'guest_disabled', 'Guest mode is turned off. Sign in with Google to continue.');
  const uid = `guest_${firebaseUid}`;
  const expiresAt = startedAt + GUEST.ttlMs;
  if (now >= expiresAt) {
    purgeGuest(uid);
    return fail(401, 'guest_expired', `Your ${GUEST.ttlMs / 60_000}-minute guest session has ended and its data was deleted. Sign in with Google to keep working, or start a new guest session.`);
  }
  let session = sessions.get(uid);
  if (!session) {
    const recent = (ipStarts.get(ip) || []).filter((t) => now - t < 3_600_000);
    if (recent.length >= GUEST.sessionsPerIpHour) {
      return fail(429, 'guest_rate_limited', `Too many guest sessions from your network in the last hour (limit ${GUEST.sessionsPerIpHour}). Sign in with Google, or try again later.`);
    }
    if (sessions.size >= GUEST.maxConcurrent) {
      return fail(503, 'guest_busy', 'Guest mode is at capacity right now. Sign in with Google, or try again in a few minutes.');
    }
    ipStarts.set(ip, [...recent, now]);
    session = { startedAt, expiresAt, asks: 0, firebaseUid };
    sessions.set(uid, session);
  }
  return { ok: true, uid, session };
}

/** Express middleware: caps Ask Atlas (LLM) calls for guests, per session and per day. */
export function guestAskQuota(req, res, next) {
  const uid = currentUid();
  if (!isGuestUid(uid)) return next();
  const s = sessions.get(uid);
  if (!s) return res.status(401).json({ error: 'Guest session not found. Start a new one.', code: 'guest_expired' });
  const today = new Date().toISOString().slice(0, 10);
  if (daily.date !== today) { daily.date = today; daily.asks = 0; }
  if (s.asks >= GUEST.askLimit) {
    return res.status(429).json({ code: 'guest_quota', error: `Guest sessions include ${GUEST.askLimit} Ask Atlas questions, and you've used them all. Sign in with Google for unlimited questions.` });
  }
  if (daily.asks >= GUEST.dailyAskLimit) {
    return res.status(429).json({ code: 'guest_daily_quota', error: 'Guest Ask Atlas has reached its daily limit. Sign in with Google to keep asking, or come back tomorrow.' });
  }
  s.asks += 1;
  daily.asks += 1;
  next();
}

/** Express middleware: smaller upload cap for guests, checked before the body is read. */
export function guestUploadLimit(req, res, next) {
  if (!isGuestUid(currentUid())) return next();
  const bytes = Number(req.get('content-length') || 0);
  if (bytes > GUEST.uploadMb * 1024 * 1024) {
    return res.status(413).json({ code: 'guest_upload_limit', error: `Guest uploads are limited to ${GUEST.uploadMb} MB. Sign in with Google to upload larger sources.` });
  }
  next();
}

/** Public status for the current guest (drives the countdown pill). */
export function guestStatus(uid = currentUid()) {
  const s = sessions.get(uid);
  if (!s) return null;
  return { expiresAt: new Date(s.expiresAt).toISOString(), asksLeft: Math.max(0, GUEST.askLimit - s.asks), askLimit: GUEST.askLimit, uploadMb: GUEST.uploadMb };
}

/** Deletes everything a guest created: in-memory caches, temp files, the anonymous Firebase user. */
export function purgeGuest(uid, deleteFirebaseUser = deleteAnonymousUser) {
  if (!isGuestUid(uid)) return;
  const s = sessions.get(uid);
  sessions.delete(uid);
  // Run store hooks inside the guest's request context so per-uid lookups hit the right entries.
  requestContext.run({ uid }, () => purgeHooks.forEach((fn) => { try { fn(uid); } catch { /* best effort */ } }));
  fs.rmSync(guestDir(uid), { recursive: true, force: true });
  if (s?.firebaseUid && deleteFirebaseUser) deleteFirebaseUser(s.firebaseUid).catch(() => {});
}

let adminAuth = null;
async function deleteAnonymousUser(firebaseUid) {
  if (!adminAuth) {
    const { getAuth } = await import('firebase-admin/auth');
    adminAuth = getAuth();
  }
  await adminAuth.deleteUser(firebaseUid);
}

/** Sweep expired sessions every minute, so a closed tab still gets cleaned up. */
export function startGuestSweeper(intervalMs = 60_000) {
  const t = setInterval(() => {
    const now = Date.now();
    for (const [uid, s] of sessions) if (now >= s.expiresAt) purgeGuest(uid);
  }, intervalMs);
  t.unref();
  return t;
}

// Test-only: reset module state between tests.
export function _resetGuestsForTests() { sessions.clear(); ipStarts.clear(); daily.date = ''; daily.asks = 0; }
export const _sessionsForTests = sessions;
