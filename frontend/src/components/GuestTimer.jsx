import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth, GUEST_ENDED_KEY } from '../context/AuthContext.jsx';

/**
 * Top-bar pill for guest sessions: live countdown + Ask Atlas questions left.
 * The server is the source of truth (expiresAt, asksLeft); at zero we sign the
 * guest out, which also asks the server to delete the workspace right away.
 */
export default function GuestTimer() {
  const auth = useAuth();
  const [status, setStatus] = useState(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    const load = () => api.guestStatus().then((s) => alive && s && setStatus(s)).catch(() => {});
    load();
    const poll = setInterval(load, 15_000); // picks up questions used
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(poll); clearInterval(tick); };
  }, []);

  const left = status ? Math.max(0, new Date(status.expiresAt).getTime() - now) : null;
  useEffect(() => {
    if (left === 0) {
      sessionStorage.setItem(GUEST_ENDED_KEY, '1');
      auth.logout();
    }
  }, [left === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!status) return <span className="guest-pill">Guest</span>;
  const m = Math.floor(left / 60_000);
  const s = String(Math.floor((left % 60_000) / 1000)).padStart(2, '0');
  const urgent = left < 120_000;

  return (
    <div className={`guest-pill${urgent ? ' urgent' : ''}`} role="timer" aria-label={`Guest session: ${m} minutes ${s} seconds left`}>
      <span className="guest-dot" aria-hidden />
      <b>Guest</b>
      <span className="guest-time">{m}:{s}</span>
      <span className="guest-asks" title="Ask Atlas questions left">✦ {status.asksLeft}/{status.askLimit}</span>
      <button className="guest-signin" onClick={auth.login} title="Starts your own private workspace (guest data is not carried over)">Sign in with Google</button>
      <button className="guest-end" onClick={auth.logout} title="End the session and delete everything now">End</button>
    </div>
  );
}
