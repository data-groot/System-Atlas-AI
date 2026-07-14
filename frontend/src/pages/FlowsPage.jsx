import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Loading, ErrorBox, TracePath, EmptyState } from '../components/shared.jsx';

/**
 * Request Flows: master–detail. Left pane lists every endpoint grouped by
 * repository (so multi-repo workspaces show everything); the right pane shows
 * the selected endpoint's full path with evidence.
 */
export default function FlowsPage() {
  const [flows, setFlows] = useState(null);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    api.flows().then((f) => {
      setFlows(f);
      setSelectedId(f[0]?.id || null);
    }).catch(setError);
  }, []);

  const groups = useMemo(() => {
    if (!flows) return [];
    const byRepo = new Map();
    for (const flow of flows) {
      if (filter && !flow.title.toLowerCase().includes(filter.toLowerCase())) continue;
      const repo = flow.endpoint.file.split('/')[0] || 'unknown';
      if (!byRepo.has(repo)) byRepo.set(repo, []);
      byRepo.get(repo).push(flow);
    }
    return [...byRepo.entries()];
  }, [flows, filter]);

  if (error) return <ErrorBox error={error} />;
  if (!flows) return <Loading />;

  const flow = flows.find((f) => f.id === selectedId);

  return (
    <>
      <h1 className="page-title">Request Flows</h1>
      <p className="page-sub">Every indexed endpoint, grouped by repository. Select one to see who calls it, what guards it, and which tables it touches.</p>

      {flows.length === 0 && (
        <EmptyState glyph="⇄" title="No endpoints indexed">
          Connect a backend repository (Express, FastAPI, Flask…) from the Workspace page.
        </EmptyState>
      )}

      {flows.length > 0 && (
        <div className="split">
          <div className="list-pane card" style={{ padding: 10 }}>
            <input
              style={{ width: '100%', marginBottom: 6 }}
              placeholder={`Filter ${flows.length} endpoints…`}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {groups.map(([repo, repoFlows]) => (
              <div key={repo}>
                <div className="list-group">⌥ {repo}</div>
                {repoFlows.map((f) => (
                  <div
                    key={f.id}
                    className={`list-item ${f.id === selectedId ? 'active' : ''}`}
                    onClick={() => setSelectedId(f.id)}
                  >
                    <div className="li-title">{f.title}</div>
                    <div className="li-sub">
                      {f.consumers.length} consumer{f.consumers.length === 1 ? '' : 's'} · {f.dataAccess.length} data path{f.dataAccess.length === 1 ? '' : 's'}
                      {f.endpoint.middleware.length > 0 ? ' · 🔒' : ''}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div>
            {flow ? <FlowDetail key={flow.id} flow={flow} /> : (
              <div className="empty"><div className="glyph">⇄</div>Select an endpoint.</div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function FlowDetail({ flow }) {
  const consumer = flow.consumers[0] || [];
  const data = flow.dataAccess[0] || [];
  const chain = [...consumer, ...data.slice(1)];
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
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
          {tables.map((t) => <span key={t} className="chip accent">⛁ {t}</span>)}
          {tables.length === 0 && <span className="chip kind">no verified table access</span>}
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Full path</h3>
          {chain.length
            ? <TracePath steps={chain} />
            : <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No verified consumers found for this endpoint.</div>}
        </div>
        <div>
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
        </div>
      </div>
    </div>
  );
}
