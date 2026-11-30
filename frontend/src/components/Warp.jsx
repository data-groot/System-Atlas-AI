import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const COLORS = ['#ffffff', '#ffe730', '#49ffcb', '#f9d4f4', '#bfe3ff', '#ff6b00'];
const NAV_AT = 560;   // ms: navigate under the flash
const DONE_AT = 1000; // ms: overlay removed

/**
 * Light-speed transition between the book and a feature page.
 *   warp(to, 'in')  — leaving the book: streaks fly outward, flash, new page.
 *   warp(to, 'out') — back to the book: streaks rush inward, flash, book zooms in.
 * Fires a window event so any component can trigger it without prop drilling.
 */
export function warp(to, dir = 'in') {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.dispatchEvent(new CustomEvent('warp-nav', { detail: { to } }));
    return;
  }
  if (dir === 'out') sessionStorage.setItem('sa-warp-arrive', '1');
  window.dispatchEvent(new CustomEvent('warp', { detail: { to, dir } }));
}

/** Mounted once in the app shell; renders the overlay and performs the navigation. */
export function WarpLayer() {
  const navigate = useNavigate();
  const [run, setRun] = useState(null); // { to, dir, id, phase }

  useEffect(() => {
    const onWarp = (e) => setRun({ ...e.detail, id: Date.now(), phase: 'go' });
    const onNav = (e) => navigate(e.detail.to);
    window.addEventListener('warp', onWarp);
    window.addEventListener('warp-nav', onNav);
    return () => { window.removeEventListener('warp', onWarp); window.removeEventListener('warp-nav', onNav); };
  }, [navigate]);

  useEffect(() => {
    if (!run) return undefined;
    const t1 = setTimeout(() => { navigate(run.to); setRun((r) => r && { ...r, phase: 'exit' }); }, NAV_AT);
    const t2 = setTimeout(() => setRun(null), DONE_AT);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [run?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const streaks = useMemo(() => Array.from({ length: 90 }, (_, i) => ({
    a: `${(i * 137.508) % 360}deg`,             // golden-angle spread
    d: `${((i * 53) % 220) / 1000}s`,
    c: COLORS[i % COLORS.length],
    w: `${1 + (i % 3)}px`,
  })), []);

  if (!run) return null;
  return (
    <div className={`warp ${run.dir} ${run.phase}`} aria-hidden>
      <div className="warp-streaks">
        {streaks.map((s, i) => (
          <span key={i} style={{ '--a': s.a, '--d': s.d, '--c': s.c, '--w': s.w }} />
        ))}
      </div>
      <div className="warp-core" />
      <div className="warp-flash" />
    </div>
  );
}
