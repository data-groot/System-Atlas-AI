import { requestContext } from './context.js';
import { IS_DEMO, AUTH_MODE, FIREBASE_PROJECT_ID, MAX_ZIP_MB } from '../config.js';
import { admitGuest, GUEST } from './guest.js';

/**
 * Authentication middleware.
 *
 * Modes (AUTH_MODE, via SYSTEMATLAS_AUTH):
 *  - 'firebase'        — verify a Firebase ID token from Authorization: Bearer.
 *                        The default whenever SYSTEMATLAS_MODE=production.
 *  - 'none'            — no auth; single shared 'demo' workspace.
 *                        The default in demo mode (local development).
 *  - 'insecure-header' — trust an X-Debug-Uid header. FOR LOCAL ISOLATION
 *                        TESTS ONLY; refuses to run unless explicitly set and
 *                        logs a loud warning at boot. Never deploy with this.
 */

let adminAuth = null;
async function firebaseAuth() {
  if (!adminAuth) {
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    if (!getApps().length) initializeApp({ projectId: FIREBASE_PROJECT_ID });
    adminAuth = getAuth();
  }
  return adminAuth;
}

export function authMiddleware() {
  if (AUTH_MODE === 'insecure-header') {
    console.warn('⚠️  SYSTEMATLAS_AUTH=insecure-header — auth is DISABLED and uids are taken from X-Debug-Uid. Local testing only.');
    return (req, res, next) => {
      const uid = String(req.get('X-Debug-Uid') || '');
      if (!uid) return res.status(401).json({ error: 'Not signed in.' });
      // Local guest testing: X-Debug-Uid "guest_<id>" + X-Debug-Guest-Start (ms epoch).
      if (uid.startsWith('guest_')) {
        const g = admitGuest({ firebaseUid: uid.slice(6), startedAt: Number(req.get('X-Debug-Guest-Start')) || Date.now(), ip: req.ip });
        if (!g.ok) return res.status(g.status).json({ error: g.error, code: g.code });
        return requestContext.run({ uid: g.uid }, next);
      }
      requestContext.run({ uid }, next);
    };
  }

  if (AUTH_MODE === 'none') {
    return (req, res, next) => requestContext.run({ uid: 'demo' }, next);
  }

  // firebase
  return async (req, res, next) => {
    const header = req.get('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Not signed in.' });
    try {
      const decoded = await (await firebaseAuth()).verifyIdToken(token);
      if (decoded.firebase?.sign_in_provider === 'anonymous') {
        const g = admitGuest({ firebaseUid: decoded.uid, startedAt: decoded.auth_time * 1000, ip: req.ip });
        if (!g.ok) return res.status(g.status).json({ error: g.error, code: g.code });
        return requestContext.run({ uid: g.uid }, next);
      }
      requestContext.run({ uid: decoded.uid, email: decoded.email || null }, next);
    } catch {
      return res.status(401).json({ error: 'Session expired or invalid — sign in again.' });
    }
  };
}

/** Public, non-sensitive config the frontend needs before sign-in. */
export function publicConfig() {
  return {
    mode: IS_DEMO ? 'demo' : 'production',
    authRequired: AUTH_MODE === 'firebase' || AUTH_MODE === 'insecure-header',
    // Firebase web config is public by design (locked to authorized domains).
    firebase: AUTH_MODE === 'firebase'
      ? {
          apiKey: process.env.FIREBASE_WEB_API_KEY || null,
          authDomain: process.env.FIREBASE_AUTH_DOMAIN || `${FIREBASE_PROJECT_ID}.firebaseapp.com`,
          projectId: FIREBASE_PROJECT_ID,
        }
      : null,
    // Cloud Run (K_SERVICE is set there) rejects request bodies over 32 MiB before they reach us.
    maxUploadMb: process.env.K_SERVICE ? Math.min(MAX_ZIP_MB, 32) : MAX_ZIP_MB,
    guest: AUTH_MODE === 'firebase' && GUEST.enabled
      ? { ttlMinutes: GUEST.ttlMs / 60_000, askLimit: GUEST.askLimit, uploadMb: GUEST.uploadMb }
      : null,
  };
}
