import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, EmptyState } from '../components/shared.jsx';
import { AddRepoCard, AddDatasetCard, ConnectDatabaseCard } from '../components/ConnectCards.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

const FILTERS = ['All', 'Repositories', 'Databases', 'Datasets'];
const FILTER_KIND = { Repositories: 'repo', Databases: 'database', Datasets: 'dataset' };

/**
 * Workspace Overview — a system catalog. Answers: what's connected, what type
 * each source is, whether indexing is healthy, what was discovered, and when.
 */
export default function OverviewPage() {
  const [catalog, setCatalog] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [filter, setFilter] = useState('All');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState(null); // source pending removal confirmation
  const navigate = useNavigate();
  const atlas = useAtlas();

  const refresh = () =>
    Promise.all([api.sources(), api.workspace()])
      .then(([s, w]) => {
        setCatalog(s); setWorkspace(w);
        // Let the sidebar (and anything else showing sources) refetch immediately.
        window.dispatchEvent(new Event('sources-changed'));
      })
      .catch(setError);

  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    atlas.setContext({ scope: 'workspace', label: 'the whole workspace', suggestions: null });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(action, successMessage) {
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await action();
      setNotice(typeof successMessage === 'function' ? successMessage(result) : successMessage);
      await refresh();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Only user-connected sources can be removed (the demo system is fixed).
  const removable = (s) => s.origin === 'user';

  async function doRemove(s) {
    setBusy(true); setError(null); setNotice(null);
    try {
      if (s.kind === 'repo') await api.removeRepo(s.id);
      else if (s.kind === 'dataset') await api.deleteDataset(s.id);
      else if (s.kind === 'database') await api.disconnectDatabase();
      await refresh();
      setNotice(`Removed "${s.name}" and re-indexed the workspace.`);
    } catch (err) {
      setError(`Could not remove "${s.name}": ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  if (error && !catalog) return <ErrorBox error={error} />;
  if (!catalog || !workspace) return <Loading label="Indexing workspace…" />;

  const sources = catalog.sources.filter((s) => filter === 'All' || s.kind === FILTER_KIND[filter]);
  const sourcePath = (s) =>
    s.kind === 'repo' ? `/sources/repo/${encodeURIComponent(s.id)}`
    : s.kind === 'database' ? '/sources/database'
    : `/sources/dataset/${encodeURIComponent(s.id)}`;

  return (
    <>
      <div className="catalog-head">
        <div>
          <h1 className="page-title">{catalog.workspace}</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            {catalog.sources.length} connected sources · Last indexed {timeAgo(catalog.indexedAt)}
          </p>
        </div>
        <button className={showConnect ? 'ghost' : 'primary'} onClick={() => setShowConnect((s) => !s)}>
          {showConnect ? '× Close' : '+ Connect source'}
        </button>
      </div>

      <div className="helper-box">
        <span className="helper-icon">✦</span>
        <div>
          <strong>How this workspace works.</strong> Connect a repository (zip or folder path), upload a CSV
          dataset, or connect a database — SystemAtlas indexes everything into one evidence-backed knowledge
          graph. Open any source card to inspect its architecture, endpoints, and data, use the Architecture
          page to see how systems connect, and ask Ask Atlas (✦, top right) questions about any of it.
        </div>
      </div>

      {error && <ErrorBox error={error} />}
      {notice && <div className="notice-box">{notice}</div>}
      {workspace.meta.sourceErrors?.length > 0 && (
        <div className="error-box" style={{ marginBottom: 14 }}>
          {workspace.meta.sourceErrors.map((e, i) => <div key={i}><strong>{e.source}</strong>: {e.error}</div>)}
        </div>
      )}

      {showConnect && (
        <div className="reveal">
          <div className="reveal-inner grid cols-3" style={{ margin: '14px 0 4px' }}>
            <AddRepoCard busy={busy} run={run} mode={catalog.mode} />
            <AddDatasetCard busy={busy} run={run} />
            <ConnectDatabaseCard busy={busy} run={run} customConnected={workspace.sources.database.custom} />
          </div>
        </div>
      )}

      {catalog.sources.length === 0 && !showConnect && (
        <EmptyState glyph="✦" title="Your workspace is empty">
          Connect your first source to get started — upload a repository zip, a CSV dataset,
          or a SQLite database.
          <div style={{ marginTop: 14 }}>
            <button className="primary" onClick={() => setShowConnect(true)}>+ Connect source</button>
          </div>
        </EmptyState>
      )}

      <div className="tabs" style={{ marginTop: 16 }}>
        {FILTERS.map((f) => (
          <button key={f} className={`tab ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>{f}</button>
        ))}
      </div>

      <div className="grid cols-2 stagger">
        {sources.map((s) => (
          <div key={`${s.kind}:${s.id}`}
            className="tile source-card clickable"
            onClick={() => navigate(sourcePath(s))}>
            <div className="source-head">
              <span className={`tile-icon ${s.kind === 'repo' ? 'repo' : s.kind === 'database' ? 'db' : 'data'}`}>
                {s.kind === 'repo' ? '⌥' : s.kind === 'database' ? '⛁' : '▦'}
              </span>
              <span className="source-name">{s.name}</span>
              <span style={{ flex: 1 }} />
              {s.health === 'error' && <span className="chip unverified">⚠ index error</span>}
              {removable(s) && (
                <button
                  className="card-remove"
                  title="Remove source"
                  aria-label={`Remove source ${s.name}`}
                  disabled={busy}
                  onClick={(e) => { e.stopPropagation(); setConfirmTarget(s); }}
                >✕</button>
              )}
            </div>

            {s.kind === 'repo' && (
              <>
                <div className="tile-sub" style={{ marginTop: 8 }}>
                  {s.stack.length ? s.stack.join(' · ') : 'stack not detected'}
                </div>
                <div className="catalog-facts">
                  <Fact label="files" value={s.files} />
                  <Fact label="components" value={s.components} />
                  <Fact label="endpoints" value={s.endpoints} />
                  <Fact label="functions" value={s.functions} />
                </div>
              </>
            )}
            {s.kind === 'database' && (
              <>
                <div className="tile-sub" style={{ marginTop: 8 }}>{s.type}{s.liveQueries ? ' · read-only live queries' : ' · schema-only'}</div>
                <div className="catalog-facts">
                  <Fact label="tables" value={s.tables} />
                  <Fact label="relationships" value={s.relationships} />
                </div>
              </>
            )}
            {s.kind === 'dataset' && (
              <>
                <div className="tile-sub" style={{ marginTop: 8 }}>
                  {s.columnTypes.number} numeric · {s.columnTypes.date} date · {s.columnTypes.string} categorical
                </div>
                <div className="catalog-facts">
                  <Fact label="rows" value={s.rows.toLocaleString()} />
                  <Fact label="columns" value={s.columns} />
                  <Fact label="missing values" value={s.missingValues} />
                </div>
              </>
            )}

            <div className="tile-foot">
              <span className="chip kind">{s.kind === 'repo' ? s.type : s.kind}</span>
              {s.origin === 'user' && <span className="chip partial">yours</span>}
              <span style={{ flex: 1 }} />
              <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>indexed {timeAgo(s.lastIndexed)}</span>
            </div>
          </div>
        ))}
      </div>

      {confirmTarget && (
        <div className="modal-overlay" onClick={() => setConfirmTarget(null)}>
          <div className="modal-card pop-in" role="dialog" aria-modal="true"
            aria-label={`Remove source ${confirmTarget.name}`} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Remove "{confirmTarget.name}"?</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.6 }}>
              This removes the source from your workspace and deletes everything indexed from it —
              extracted files, graph nodes and edges, request flows, and cached analysis.
              The workspace is re-indexed afterwards. This cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button className="ghost" onClick={() => setConfirmTarget(null)}>Cancel</button>
              <button className="danger" disabled={busy}
                onClick={() => { const s = confirmTarget; setConfirmTarget(null); doRemove(s); }}>
                Remove source
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Fact({ label, value }) {
  return (
    <div className="fact">
      <div className="fact-value">{value}</div>
      <div className="fact-label">{label}</div>
    </div>
  );
}

export function timeAgo(iso) {
  if (!iso) return 'unknown';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
