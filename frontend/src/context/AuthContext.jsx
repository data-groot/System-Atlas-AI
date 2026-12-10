import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { setTokenProvider } from '../api.js';

/**
 * Authentication state for the app.
 *
 * Boot: fetch /api/config (public). If the backend doesn't require auth
 * (demo mode), the app behaves exactly as before — no login, shared local
 * workspace. If auth is required, initialize Firebase Auth (Google sign-in)
 * from the server-provided public web config and gate the app on a session.
 *
 * Guest mode: Firebase anonymous sign-in. The server gives the anonymous uid a
 * time-limited (30 min), temp-storage-only workspace with the demo system preloaded.
 */
const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export const GUEST_ENDED_KEY = 'sa-guest-ended';

export function AuthProvider({ children }) {
  const [status, setStatus] = useState('loading'); // loading | open | signed-out | signed-in | unconfigured
  const [user, setUser] = useState(null);
  const [fb, setFb] = useState(null);
  const [guestCfg, setGuestCfg] = useState(null); // { ttlMinutes, askLimit, uploadMb } or null when disabled
  const [maxUploadMb, setMaxUploadMb] = useState(null); // server/platform request-size cap

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await (await fetch('/api/config')).json();
        if (cancelled) return;
        setMaxUploadMb(cfg.maxUploadMb || null);
        if (!cfg.authRequired) { setStatus('open'); return; }
        if (!cfg.firebase?.apiKey) { setStatus('unconfigured'); return; }
        setGuestCfg(cfg.guest || null);

        const { initializeApp } = await import('firebase/app');
        const { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInAnonymously, signOut } =
          await import('firebase/auth');
        const app = initializeApp(cfg.firebase);
        const auth = getAuth(app);
        setFb({ auth, provider: new GoogleAuthProvider(), signInWithPopup, signInAnonymously, signOut });
        setTokenProvider(async () => {
          const u = auth.currentUser;
          return u ? u.getIdToken() : null;
        });
        onAuthStateChanged(auth, (u) => {
          if (cancelled) return;
          setUser(u ? {
            uid: u.uid,
            name: u.isAnonymous ? 'Guest' : u.displayName,
            email: u.email,
            photo: u.photoURL,
            isGuest: u.isAnonymous,
          } : null);
          setStatus(u ? 'signed-in' : 'signed-out');
        });
      } catch {
        if (!cancelled) setStatus('unconfigured');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const value = useMemo(() => ({
    status,
    user,
    guestCfg,
    // Effective upload cap for this user, in MB (guests get a smaller one).
    uploadMb: user?.isGuest && guestCfg ? guestCfg.uploadMb : maxUploadMb,
    login: async () => {
      if (!fb) return;
      // Leaving a guest session for a real account: wipe the guest data first.
      if (fb.auth.currentUser?.isAnonymous) await endGuest(fb);
      await fb.signInWithPopup(fb.auth, fb.provider);
    },
    loginGuest: async () => {
      if (!fb) return;
      sessionStorage.removeItem(GUEST_ENDED_KEY);
      await fb.signInAnonymously(fb.auth);
    },
    logout: async () => {
      if (!fb) return;
      if (fb.auth.currentUser?.isAnonymous) await endGuest(fb);
      await fb.signOut(fb.auth);
    },
  }), [status, user, fb, guestCfg, maxUploadMb]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

/** Ask the server to delete the guest workspace now instead of waiting for expiry. */
async function endGuest(fb) {
  try {
    const token = await fb.auth.currentUser.getIdToken();
    await fetch('/api/guest', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  } catch { /* the expiry sweeper deletes it anyway */ }
}
