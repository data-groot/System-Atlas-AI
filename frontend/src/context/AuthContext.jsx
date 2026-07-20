import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { setTokenProvider } from '../api.js';

/**
 * Authentication state for the app.
 *
 * Boot: fetch /api/config (public). If the backend doesn't require auth
 * (demo mode), the app behaves exactly as before — no login, shared local
 * workspace. If auth is required, initialize Firebase Auth (Google sign-in)
 * from the server-provided public web config and gate the app on a session.
 */
const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [status, setStatus] = useState('loading'); // loading | open | signed-out | signed-in | unconfigured
  const [user, setUser] = useState(null);
  const [fb, setFb] = useState(null); // { auth, provider, signInWithPopup, signOut }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await (await fetch('/api/config')).json();
        if (cancelled) return;
        if (!cfg.authRequired) { setStatus('open'); return; }
        if (!cfg.firebase?.apiKey) { setStatus('unconfigured'); return; }

        const { initializeApp } = await import('firebase/app');
        const { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } =
          await import('firebase/auth');
        const app = initializeApp(cfg.firebase);
        const auth = getAuth(app);
        setFb({ auth, provider: new GoogleAuthProvider(), signInWithPopup, signOut });
        setTokenProvider(async () => {
          const u = auth.currentUser;
          return u ? u.getIdToken() : null;
        });
        onAuthStateChanged(auth, (u) => {
          if (cancelled) return;
          setUser(u ? { uid: u.uid, name: u.displayName, email: u.email, photo: u.photoURL } : null);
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
    login: async () => { if (fb) await fb.signInWithPopup(fb.auth, fb.provider); },
    logout: async () => { if (fb) await fb.signOut(fb.auth); },
  }), [status, user, fb]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
