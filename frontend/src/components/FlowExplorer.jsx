import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Loading, ErrorBox, TracePath, EmptyState } from './shared.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';
import './flowExplorer.css';

// Deterministic per-source accent so each system is easy to tell apart.
const GROUP_COLORS = ['#4f5fe0', '#0f9a6a', '#c27c00', '#c2418a', '#1890b8', '#7a5cf0'];
function colorFor(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return GROUP_COLORS[h % GROUP_COLORS.length];
}

/**
 * Endpoint flow explorer (master–detail). With `repoFilter`, shows only that
 * repository's endpoints — the source-level view. Selecting an endpoint sets
 * the Ask Atlas context so "this endpoint" resolves in the panel.
 */
export default function FlowExplorer({ repoFilter = null }) {
  const [flows, setFlows] = useState(null);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const atlas = useAtlas();

  useEffect(() => {
    api.flows().then((all) => {
      const scoped = repoFilter ? all.filter((f) => f.endpoint.file.split('/')[0] === repoFilter) : all;
      setFlows(scoped);
      setSelectedId(scoped[0]?.id || null);
      // All source groups start closed — click a source name to reveal its endpoints.
      setCollapsed(new Set(scoped.map((f) => f.endpoint.file.split('/')[0] || 'unknown')));
    }).catch(setError);
  }, [repoFilter]);

  const flow = flows?.find((f) => f.id === selectedId);

  // Keep the Atlas panel aware of the selected endpoint.
  useEffect(() => {
    if (!flow) return;
    atlas.setContext({
      scope: `repo:${flow.endpoint.file.split('/')[0]}`,
      label: flow.title,
      detail: `endpoint handled at ${flow.endpoint.file}:${flow.endpoint.line}`,
      suggestions: [
        `Explain the full flow of ${flow.title}`,
        `Which tables does ${flow.title} touch and why?`,
        flow.endpoint.middleware.length ? `How is ${flow.title} authenticated?` : `Should ${flow.title} be authenticated?`,
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, flows]);

  const groups = useMemo(() => {
    if (!flows) return [];
    const byRepo = new Map();
    for (const f of flows) {
      if (filter && !f.title.toLowerCase().includes(filter.toLowerCase())) continue;
      const repo = f.endpoint.file.split('/')[0] || 'unknown';
      if (!byRepo.has(repo)) byRepo.set(repo, []);
      byRepo.get(repo).push(f);
    }
    return [...byRepo.entries()];
  }, [flows, filter]);

  if (error) return <ErrorBox error={error} />;
  if (!flows) return <Loading />;

  if (flows.length === 0) {
    return (
      <EmptyState glyph="⇄" title="No endpoints indexed">
        {repoFilter ? 'This repository exposes no detected HTTP endpoints.' : 'Connect a backend repository to see request flows.'}
      </EmptyState>
    );
  }

  return (
    <div className="split flow-explorer">
      <div className="list-pane card" style={{ padding: 10 }}>
        <input
          style={{ width: '100%', marginBottom: 6 }}
          placeholder={`Filter ${flows.length} endpoints…`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {groups.map(([repo, repoFlows]) => {
          // A live filter always shows its matches; otherwise honor the toggle.
          const isCollapsed = !filter && collapsed.has(repo);
          return (
            <div key={repo}>
              {!repoFilter && (
                <div
                  className="list-group collapsible"
                  onClick={() => setCollapsed((prev) => {
                    const next = new Set(prev);
                    next.has(repo) ? next.delete(repo) : next.add(repo);
                    return next;
                  })}
                >
                  <span className="caret">{isCollapsed ? '▸' : '▾'}</span>
                  <span className="group-dot" style={{ background: colorFor(repo), color: colorFor(repo) }} />
                  <span className="group-name" style={{ color: colorFor(repo) }}>{repo}</span>
                  <span className="count">{repoFlows.length}</span>
                </div>
              )}
              {!isCollapsed && repoFlows.map((f) => (
                <div key={f.id} className={`list-item ${f.id === selectedId ? 'active' : ''}`} onClick={() => setSelectedId(f.id)}>
                  <div className="li-title">{f.title}</div>
                  <div className="li-sub">
                    {f.consumers.length} consumer{f.consumers.length === 1 ? '' : 's'} · {f.dataAccess.length} data path{f.dataAccess.length === 1 ? '' : 's'}
                    {f.endpoint.middleware.length > 0 ? ' · 🔒' : ''}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      <div className="flow-detail-col">
        {flow ? <FlowDetail key={flow.id} flow={flow} atlas={atlas} /> : (
          <div className="empty"><div className="glyph">⇄</div>Select an endpoint.</div>
        )}
      </div>
    </div>
  );
}

function FlowDetail({ flow, atlas }) {
  const consumer = flow.consumers[0] || [];
  const data = flow.dataAccess[0] || [];
  const chain = [...consumer, ...data.slice(1)];
  // Side column only when there is something to show; otherwise the path gets the full width.
  const hasSide = flow.consumers.length > 1 || flow.dataAccess.length > 1;
  const tables = [...new Set(flow.dataAccess.map((c) => c[c.length - 1]?.node.label).filter(Boolean))];

  return (
    <div className="slide-in">
      <div className="card">
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <code>{flow.title}</code>
          {flow.endpoint.middleware.length > 0 && <span className="chip kind">🔒 {flow.endpoint.middleware.join(', ')}</span>}
          <span style={{ flex: 1 }} />
          <span className="mono" style={{ background: 'none', color: 'var(--text-muted)', fontSize: 12 }}>
            {flow.endpoint.file}:{flow.endpoint.line}
          </span>
        </h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          {tables.map((t) => <span key={t} className="chip accent">⛁ {t}</span>)}
          {tables.length === 0 && <span className="chip kind">no verified table access</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="ghost" onClick={() => atlas.openWith(null, `Explain the full flow of ${flow.title}, including auth and data access.`)}>
            Explain flow
          </button>
          <button className="ghost" onClick={() => atlas.openWith(null, `What data does ${flow.title} read or write, and where is it stored?`)}>
            Show data access
          </button>
          <button className="ghost" onClick={() => atlas.openWith(null)}>✦ Ask Atlas</button>
        </div>
      </div>

      <div className={`grid ${hasSide ? 'cols-2' : ''}`}>
        <div className="card">
          <h3>Full path</h3>
          {chain.length
            ? <TracePath steps={chain} />
            : <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No verified consumers found for this endpoint.</div>}
        </div>
        {hasSide && <div>
          {flow.consumers.length > 1 && (
            <div className="card">
              <h3>Other consumers</h3>
              {flow.consumers.slice(1).map((c, i) => (
                <div key={i} style={{ fontSize: 12.8, marginBottom: 5 }}>
                  <code>{c[0]?.node.label}</code>
                  <span style={{ color: 'var(--text-muted)' }}> → {c.slice(1, 3).map((s) => s.node.label).join(' → ')}</span>
                </div>
              ))}
            </div>
          )}
          {flow.dataAccess.length > 1 && (
            <div className="card">
              <h3>Additional data access</h3>
              {flow.dataAccess.slice(1).map((c, i) => (
                <div key={i} style={{ fontSize: 12.8, marginBottom: 5 }}>
                  {c.map((s) => <code key={s.node.id} style={{ marginRight: 4 }}>{s.node.label}</code>)}
                </div>
              ))}
            </div>
          )}
        </div>}
      </div>
    </div>
  );
}
