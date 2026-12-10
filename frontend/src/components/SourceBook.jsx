import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Spark } from '../pages/Landing.jsx';
import { warp } from './Warp.jsx';

const pad = (n) => String(n).padStart(2, '0');
const KIND = {
  repo: { label: 'Repository', icon: '⌥', color: 'var(--sky)' },
  database: { label: 'Database', icon: '⛁', color: 'var(--mint)' },
  dataset: { label: 'Dataset', icon: '▦', color: 'var(--yellow)' },
};

export const sourcePath = (s) =>
  s.kind === 'repo' ? `/sources/repo/${encodeURIComponent(s.id)}`
  : s.kind === 'database' ? '/sources/database'
  : `/sources/dataset/${encodeURIComponent(s.id)}`;
export const sourceChapterId = (kind, id) => `src-${kind}-${id}`;

/** Cross-system + workspace chapters. `stat(ws)` returns [value, label] pairs. */
export const TOOL_CHAPTERS = [
  { id: 'arch', section: 'Cross-system', icon: '⬡', color: 'var(--yellow)', title: 'Architecture Map', to: '/cross/architecture',
    desc: 'A zoomable map of every component, endpoint, tool, repository function and table, with data flow drawn from static analysis. Start in Overview, drill into Detailed, then trace any path end to end.',
    stat: (ws) => [[ws.graph.nodes, 'graph nodes'], [ws.graph.edges, 'edges']] },
  { id: 'flows', section: 'Cross-system', icon: '⇄', color: 'var(--pink)', title: 'End-to-End Flows', to: '/cross/flows',
    desc: 'Every indexed endpoint, traced from the UI component that calls it down to the tables it reads and writes, with the code at each hop.',
    stat: (ws) => [[ws.endpoints, 'endpoints'], [ws.components, 'components']] },
  { id: 'impact', section: 'Cross-system', icon: '◎', color: '#ff9f85', title: 'Blast Radius', to: '/cross/impact',
    desc: 'About to change a table, column, endpoint or function? See everything that depends on it, ring by ring, ranked by risk, with a files-to-touch checklist for your PR.',
    stat: (ws) => [[ws.graph.edges, 'dependencies mapped']] },
  { id: 'drift', section: 'Cross-system', icon: '⌖', color: '#b8f5a0', title: 'Drift Radar', to: '/cross/drift',
    desc: 'Where your code and your real data disagree: columns the code expects that don\'t exist, values in the data no code handles, NULLs the code doesn\'t expect, and dead columns. Every finding shows the code line and the rows that prove it.',
    stat: () => [] },
  { id: 'search', section: 'Cross-system', icon: '⌕', color: 'var(--sky)', title: 'Global Search', to: '/cross/search',
    desc: 'Search code, symbols, endpoints and tables across every connected source at once.',
    stat: () => [] },
  { id: 'reports', section: 'Workspace', icon: '▤', color: 'var(--mint)', title: 'Reports', to: '/reports',
    desc: 'Answers from Ask Atlas that you saved, kept as shareable reports.', stat: () => [] },
  { id: 'settings', section: 'Workspace', icon: '⚙', color: '#ffffff', title: 'Settings', to: '/settings',
    desc: 'Workspace mode, LLM provider and indexing details.', stat: () => [] },
];

/**
 * The workspace as a ring-bound book. Cover = workspace; inside cover = contents;
 * right page = the current chapter (start, a source, or a cross-system tool).
 * The current chapter lives in ?p= so other pages can link back to it.
 */
export default function WorkspaceBook({ catalog, workspace, renderFacts, onConnect, onAsk, onRemove, canRemove, busy }) {
  const [params, setParams] = useSearchParams();

  const chapters = useMemo(() => [
    { id: 'start', section: 'Start', icon: '✦', color: 'var(--orange)', title: 'Start here', type: 'start' },
    ...catalog.sources.map((s) => ({ id: sourceChapterId(s.kind, s.id), section: 'Sources', icon: KIND[s.kind].icon, color: KIND[s.kind].color, title: s.name, type: 'source', s })),
    ...TOOL_CHAPTERS.map((t) => ({ ...t, type: 'tool' })),
  ], [catalog.sources]);

  const pIdx = chapters.findIndex((c) => c.id === params.get('p'));
  const [open, setOpen] = useState(() => pIdx >= 0 || sessionStorage.getItem('sa-book-open') === '1');
  const [idx, setIdx] = useState(Math.max(0, pIdx));
  const [turn, setTurn] = useState(null); // { from, dir } while a sheet is flipping
  // Arriving back from a feature via the reverse warp: zoom the book in once.
  const [arrive] = useState(() => sessionStorage.getItem('sa-warp-arrive') === '1');
  useEffect(() => { sessionStorage.removeItem('sa-warp-arrive'); }, []);

  useEffect(() => { sessionStorage.setItem('sa-book-open', open ? '1' : '0'); }, [open]);
  useEffect(() => { if (idx >= chapters.length) setIdx(chapters.length - 1); }, [chapters.length, idx]);

  const go = (i) => {
    if (i < 0 || i >= chapters.length || i === idx) return;
    if (open && !matchMedia('(prefers-reduced-motion: reduce)').matches) setTurn({ from: idx, dir: i > idx ? 1 : -1 });
    setIdx(i);
    setOpen(true);
    setParams({ p: chapters[i].id }, { replace: true });
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('.modal-overlay, .cmdk-overlay')) return;
      if (e.key === 'ArrowRight') go(idx + 1);
      else if (e.key === 'ArrowLeft') go(idx - 1);
      else if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const leaf = (i) => {
    const c = chapters[i];
    if (!c) return null;
    return (
      <Leaf c={c} i={i} total={chapters.length} go={go} close={() => setOpen(false)}>
        {c.type === 'start' && (
          <>
            <p className="leaf-lead">
              Every repository, database and dataset you connect is indexed into one evidence-backed knowledge graph.
              Turn the pages to explore each source, then use the cross-system chapters to see how they connect.
            </p>
            <ol className="leaf-steps">
              <li><b>Connect</b> a repo zip, a SQLite file or schema, or a CSV.</li>
              <li><b>Explore</b> each source: architecture, endpoints, schema, statistics.</li>
              <li><b>Trace & ask</b>: follow a value end to end, or ask Atlas (✦, top right, or Ctrl K).</li>
            </ol>
            <div className="leaf-actions">
              <button className="primary" onClick={onConnect}>+ Connect source</button>
              <button className="ghost" onClick={() => go(chapters.findIndex((x) => x.id === 'arch'))}>See the architecture →</button>
            </div>
          </>
        )}
        {c.type === 'source' && (
          <>
            <div className="leaf-body">{renderFacts(c.s)}</div>
            <div className="leaf-actions">
              <button className="primary" onClick={() => warp(sourcePath(c.s), 'in')}>Open workspace →</button>
              <button className="ghost" onClick={() => onAsk(c.s)}>✦ Ask about it</button>
              {canRemove(c.s) && <button className="ghost danger-text" disabled={busy} onClick={() => onRemove(c.s)}>Remove</button>}
            </div>
          </>
        )}
        {c.type === 'tool' && (
          <>
            <p className="leaf-lead">{c.desc}</p>
            {c.stat(workspace).length > 0 && (
              <div className="catalog-facts">
                {c.stat(workspace).map(([v, l]) => (
                  <div className="fact" key={l}><div className="fact-value">{v}</div><div className="fact-label">{l}</div></div>
                ))}
              </div>
            )}
            <div className="leaf-actions">
              <button className="primary" onClick={() => warp(c.to, 'in')}>Open {c.title} →</button>
            </div>
          </>
        )}
      </Leaf>
    );
  };

  // While turning back, the right page keeps the old chapter until the sheet lands on it.
  const baseIdx = turn && turn.dir < 0 ? turn.from : idx;
  const sections = ['Start', 'Sources', 'Cross-system', 'Workspace'];

  return (
    <div className={`book${open ? ' open' : ''}${arrive ? ' arrive' : ''}`}>
      <div className="book-stage">
        <div className="book-spread">
          <section className="book-page right" aria-hidden={!open}>
            {leaf(baseIdx)}
            <div className="book-tabs" role="tablist" aria-label="Chapters">
              {chapters.map((c, i) => (
                <button key={c.id} role="tab" aria-selected={i === idx}
                  className={`book-tab${i === idx ? ' on' : ''}`}
                  style={{ '--tab': c.color, '--i': i }}
                  onClick={() => go(i)} title={c.title}>
                  <span className="tab-ico">{c.icon}</span><span className="tab-name">{c.title}</span>
                </button>
              ))}
            </div>
          </section>

          {turn && (
            <div className={`turn-sheet ${turn.dir > 0 ? 'fwd' : 'back'}`} onAnimationEnd={() => setTurn(null)}>
              <div className="turn-face front">{leaf(turn.dir > 0 ? turn.from : idx)}</div>
              <div className="turn-face back" />
            </div>
          )}

          <div className="book-cover" onClick={() => !open && setOpen(true)}>
            <div className="cover-face front" role="button" tabIndex={open ? -1 : 0}
              aria-label={`Open ${catalog.workspace}`}
              onKeyDown={(e) => { if (!open && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(true); } }}>
              <span className="corner tl" /><span className="corner tr" /><span className="corner bl" /><span className="corner br" />
              <div className="cover-emblem">
                <Spark size={88} />
                <Spark className="e1" size={26} /><Spark className="e2" size={18} /><Spark className="e3" size={22} />
              </div>
              <div className="cover-title">{catalog.workspace}</div>
              <div className="cover-stats">
                <span><b>{pad(catalog.sources.length)}</b> sources</span>
                <span><b>{workspace.graph.nodes}</b> nodes</span>
                <span><b>{workspace.endpoints}</b> endpoints</span>
              </div>
              <div className="cover-btns">
                <span className="cover-cta">Open the book ↗</span>
                <button className="cover-connect" onClick={(e) => { e.stopPropagation(); onConnect(); }}>+ Connect source</button>
              </div>
            </div>
            <div className="cover-face back">
              <div className="toc-head">
                <span>Contents</span>
                <button className="ghost book-close" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>Close</button>
              </div>
              <div className="toc">
                {sections.map((sec) => {
                  const items = chapters.map((c, i) => [c, i]).filter(([c]) => c.section === sec);
                  return (
                    <div key={sec} className="toc-sec">
                      <div className="toc-sec-head">
                        {sec}
                        {sec === 'Sources' && <button className="toc-add" onClick={(e) => { e.stopPropagation(); onConnect(); }}>+ add</button>}
                      </div>
                      {items.length === 0 && <div className="toc-empty">Nothing connected yet.</div>}
                      {items.map(([c, i]) => (
                        <button key={c.id} className={i === idx ? 'on' : ''} onClick={(e) => { e.stopPropagation(); go(i); }}>
                          <span className="toc-dot" style={{ background: c.color }}>{c.icon}</span>
                          <span className="toc-name">{c.title}</span>
                          <span className="toc-leader" />
                          <span className="toc-page">{pad(i + 1)}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="toc-hint">← → turn pages · Esc closes · Ctrl K jumps anywhere</div>
            </div>
          </div>

          <div className="book-rings" aria-hidden>{[0, 1, 2, 3].map((r) => <span key={r} />)}</div>
        </div>
      </div>
    </div>
  );
}

function Leaf({ c, i, total, go, close, children }) {
  const KINDLBL = c.type === 'source' ? `${c.icon} ${KIND[c.s.kind].label}` : c.type === 'tool' ? `${c.icon} ${c.section}` : '✦ Welcome';
  return (
    <div className="book-leaf">
      <div className="leaf-kind" style={{ background: c.color }}>{KINDLBL}</div>
      <h2 className="leaf-title">{c.title}</h2>
      {children}
      <div className="leaf-foot">
        <button className="leaf-nav" disabled={i === 0} onClick={() => go(i - 1)} aria-label="Previous page">←</button>
        <span>p. {pad(i + 1)} / {pad(total)}</span>
        <button className="ghost leaf-close-m" onClick={close}>Close</button>
        <button className="leaf-nav" disabled={i === total - 1} onClick={() => go(i + 1)} aria-label="Next page">→</button>
      </div>
    </div>
  );
}

/** Maps an app route to its book chapter: { href back to that page of the book, title }. */
export function chapterFor(pathname) {
  const seg = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const tool = TOOL_CHAPTERS.find((t) => pathname.startsWith(t.to));
  if (tool) return { href: `/?p=${tool.id}`, title: tool.title };
  if (seg[0] === 'sources' && seg[1] === 'repo' && seg[2]) return { href: `/?p=${encodeURIComponent(sourceChapterId('repo', seg[2]))}`, title: seg[2] };
  if (seg[0] === 'sources' && seg[1] === 'database') return { href: `/?p=${sourceChapterId('database', 'database')}`, title: 'Database' };
  if (seg[0] === 'sources' && seg[1] === 'dataset' && seg[2]) return { href: `/?p=${encodeURIComponent(sourceChapterId('dataset', seg[2]))}`, title: 'Dataset' };
  if (seg[0] === 'ask') return { href: '/', title: 'Ask Atlas' };
  return null;
}

/** "← Back to the book" link that reopens the book on the current page's chapter. */
export function BackToBook() {
  const ch = chapterFor(useLocation().pathname);
  const href = ch ? ch.href : '/';
  return <Link className="back-link" to={href} onClick={(e) => { e.preventDefault(); warp(href, 'out'); }}>← Back to the book</Link>;
}
