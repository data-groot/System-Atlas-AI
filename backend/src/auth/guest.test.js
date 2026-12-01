import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { requestContext } from './context.js';
import {
  GUEST, admitGuest, guestAskQuota, guestUploadLimit, guestDir, onGuestPurge, purgeGuest,
  _resetGuestsForTests, _sessionsForTests,
} from './guest.js';

beforeEach(() => _resetGuestsForTests());

const MIN = 60_000;
// Minimal Express req/res stand-ins for the middleware.
const run = (uid, mw, headers = {}) => new Promise((resolve) => {
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
  const req = { get: (h) => headers[h.toLowerCase()] };
  requestContext.run({ uid }, () => mw(req, res, () => resolve({ status: 'next' })));
});

test('session lasts exactly the TTL from sign-in, then is refused and purged', () => {
  const t0 = 1_000_000;
  assert.equal(admitGuest({ firebaseUid: 'a', startedAt: t0, now: t0 + 1000 }).ok, true);
  assert.equal(admitGuest({ firebaseUid: 'a', startedAt: t0, now: t0 + GUEST.ttlMs - 1 }).ok, true);
  const late = admitGuest({ firebaseUid: 'a', startedAt: t0, now: t0 + GUEST.ttlMs });
  assert.equal(late.ok, false);
  assert.equal(late.code, 'guest_expired');
  assert.equal(_sessionsForTests.has('guest_a'), false);
});

test('new sessions per IP per hour are capped; re-admitting an existing session is free', () => {
  const now = Date.now();
  for (let i = 0; i < GUEST.sessionsPerIpHour; i++) {
    assert.equal(admitGuest({ firebaseUid: `u${i}`, startedAt: now, ip: '1.2.3.4', now }).ok, true);
  }
  assert.equal(admitGuest({ firebaseUid: 'u0', startedAt: now, ip: '1.2.3.4', now }).ok, true, 'existing session');
  const blocked = admitGuest({ firebaseUid: 'new', startedAt: now, ip: '1.2.3.4', now });
  assert.equal(blocked.code, 'guest_rate_limited');
  assert.equal(admitGuest({ firebaseUid: 'new', startedAt: now, ip: '5.6.7.8', now }).ok, true, 'other IPs unaffected');
  assert.equal(admitGuest({ firebaseUid: 'later', startedAt: now + 61 * MIN, ip: '1.2.3.4', now: now + 61 * MIN }).ok, true, 'window slides');
});

test('Ask Atlas quota: N questions per guest, signed-in users untouched', async () => {
  admitGuest({ firebaseUid: 'q', startedAt: Date.now() });
  for (let i = 0; i < GUEST.askLimit; i++) assert.equal((await run('guest_q', guestAskQuota)).status, 'next');
  const over = await run('guest_q', guestAskQuota);
  assert.equal(over.status, 429);
  assert.equal(over.body.code, 'guest_quota');
  assert.equal((await run('alice', guestAskQuota)).status, 'next');
});

test('guest uploads above the cap are rejected before the body is read', async () => {
  admitGuest({ firebaseUid: 'up', startedAt: Date.now() });
  const big = String(GUEST.uploadMb * 1024 * 1024 + 1);
  assert.equal((await run('guest_up', guestUploadLimit, { 'content-length': big })).status, 413);
  assert.equal((await run('guest_up', guestUploadLimit, { 'content-length': '1000' })).status, 'next');
  assert.equal((await run('alice', guestUploadLimit, { 'content-length': big })).status, 'next');
});

test('purge removes temp files, runs store hooks, deletes the anonymous user; ignores real users', async () => {
  admitGuest({ firebaseUid: 'p', startedAt: Date.now() });
  fs.mkdirSync(guestDir('guest_p'), { recursive: true });
  fs.writeFileSync(`${guestDir('guest_p')}/workspace.json`, '{}');
  const hooked = [];
  onGuestPurge((uid) => hooked.push(uid));
  const deleted = [];
  purgeGuest('guest_p', async (fbUid) => { deleted.push(fbUid); });
  assert.equal(fs.existsSync(guestDir('guest_p')), false);
  assert.ok(hooked.includes('guest_p'));
  assert.deepEqual(deleted, ['p']);
  purgeGuest('alice'); // no-op for non-guests
});
