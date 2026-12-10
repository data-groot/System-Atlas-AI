import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAtlas } from '../context/AtlasContext.jsx';

const PAGES = [
  { label: 'Overview', hint: 'Workspace catalog', icon: '◈', to: '/' },
  { label: 'Architecture Map', hint: 'Cross-system', icon: '⬡', to: '/cross/architecture' },
  { label: 'End-to-End Flows', hint: 'Cross-system', icon: '⇄', to: '/cross/flows' },
  { label: 'Global Search', hint: 'Cross-system', icon: '⌕', to: '/cross/search' },
  { label: 'Blast Radius — what breaks if I change…', hint: 'Cross-system', icon: '◎', to: '/cross/impact' },
  { label: 'Drift Radar — code vs real data', hint: 'Cross-system', icon: '⌖', to: '/cross/drift' },
  { label: 'Ask Atlas — investigation mode', hint: 'Full page', icon: '✦', to: '/ask' },
  { label: 'Reports', hint: 'Workspace', icon: '▤', to: '/reports' },
  { label: 'Settings', hint: 'Workspace', icon: '⚙', to: '/settings' },
  { label: 'Landing page', hint: 'Public site', icon: '★', to: '/welcome' },
];
const KIND_ICON = { repo: '⌥', database: '⛁', dataset: '▦' };

/** ⌘K / Ctrl+K palette: jump to any page or source, or send the query to Ask Atlas. */
export default function CommandPalette({ open, setOpen }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [sources, setSources] = useState([]);
  const navigate = useNavigate();
  const atlas = useAtlas();
  const inputRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    setQ(''); setSel(0);
    api.sources().then((c) => setSources(c.sources || [])).catch(() => {});
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  const items = useMemo(() => {
    const srcItems = sources.map((s) => ({
      label: s.kind === 'database' ? s.name.split(' (')[0] : s.name,
      hint: s.kind, icon: KIND_ICON[s.kind],
      to: s.kind === 'repo' ? `/sources/repo/${encodeURIComponent(s.id)}`
        : s.kind === 'database' ? '/sources/database' : `/sources/dataset/${encodeURIComponent(s.id)}`,
    }));
    const needle = q.trim().toLowerCase();
    const list = [...PAGES, ...srcItems].filter((i) => !needle || i.label.toLowerCase().includes(needle) || i.hint.toLowerCase().includes(needle));
    if (needle) list.push({ label: `Ask Atlas: “${q.trim()}”`, hint: 'Question', icon: '✦', ask: q.trim() });
    return list;
  }, [q, sources]);

  if (!open) return null;

  const run = (item) => {
    setOpen(false);
    if (item.ask) atlas.openWith(null, item.ask);
    else navigate(item.to);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
    else if (e.key === 'Enter' && items[sel]) run(items[sel]);
    else if (e.key === 'Escape') setOpen(false);
  };

  return (
    <div className="cmdk-overlay" onMouseDown={() => setOpen(false)}>
      <div className="cmdk" role="dialog" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="cmdk-input">
          <span aria-hidden>⌕</span>
          <input ref={inputRef} value={q} placeholder="Jump to a page or source, or ask a question…"
            onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={onKeyDown} />
          <kbd>esc</kbd>
        </div>
        <div className="cmdk-list">
          {items.map((item, i) => (
            <button key={item.label + i} className={`cmdk-item${i === sel ? ' on' : ''}`}
              onMouseEnter={() => setSel(i)} onClick={() => run(item)}>
              <span className="cmdk-icon">{item.icon}</span>
              <span className="cmdk-label">{item.label}</span>
              <span className="cmdk-hint">{item.hint}</span>
            </button>
          ))}
          {!items.length && <div className="cmdk-empty">Nothing matches.</div>}
        </div>
      </div>
    </div>
  );
}
