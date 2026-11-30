import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';
import ConnectSourceModal from '../components/ConnectCards.jsx';
import WorkspaceBook from '../components/SourceBook.jsx';
import DeskNotes from '../components/DeskNotes.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

/**
 * Workspace home: the whole workspace as a book (cover = workspace, chapters =
 * sources + cross-system tools). Owns connect/remove and their notices.
 */
export default function OverviewPage() {
  const [catalog, setCatalog] = useState(null);
  const [workspace, setWorkspace] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState(null); // source pending removal confirmation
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

  return (
    <>
      <div className="book-alerts">
        {error && !showConnect && <ErrorBox error={error} />}
        {notice && <div className="notice-box">{notice}</div>}
        {workspace.meta.sourceErrors?.length > 0 && (
          <div className="error-box" style={{ marginBottom: 14 }}>
            {workspace.meta.sourceErrors.map((e, i) => <div key={i}><strong>{e.source}</strong>: {e.error}</div>)}
          </div>
        )}
      </div>

      <div className="desk">
      <DeskNotes refreshKey={catalog.indexedAt} />
      <div className="desk-book">
      <WorkspaceBook
        catalog={catalog}
        workspace={workspace}
        renderFacts={(s) => <SourceFacts s={s} />}
        onConnect={() => setShowConnect(true)}
        onAsk={(s) => atlas.openWith({
          scope: s.kind === 'repo' ? `repo:${s.id}` : s.kind === 'dataset' ? `dataset:${s.id}` : 'database',
          label: s.name,
          detail: `${s.kind} source`,
        })}
        canRemove={removable}
        onRemove={setConfirmTarget}
        busy={busy}
      />
      <p className="book-footnote">Last indexed {timeAgo(catalog.indexedAt)}</p>
      </div>
      </div>

      {showConnect && (
        <ConnectSourceModal
          onClose={() => setShowConnect(false)}
          busy={busy}
          run={run}
          mode={catalog.mode}
          customConnected={workspace.sources.database.custom}
          error={error}
        />
      )}

      {confirmTarget && createPortal(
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
        </div>,
        document.body
      )}
    </>
  );
}

/** Per-kind stack line + key numbers for a source's book page. */
function SourceFacts({ s }) {
  return (
    <>
      {s.health === 'error' && <span className="chip unverified">⚠ index error</span>}
      <Facts s={s} />
    </>
  );
}

function Facts({ s }) {
  if (s.kind === 'repo') return (
    <>
      <div className="tile-sub" style={{ marginTop: 8 }}>{s.stack.length ? s.stack.join(' · ') : 'stack not detected'}</div>
      <div className="catalog-facts">
        <Fact label="files" value={s.files} />
        <Fact label="components" value={s.components} />
        <Fact label="endpoints" value={s.endpoints} />
        <Fact label="functions" value={s.functions} />
      </div>
    </>
  );
  if (s.kind === 'database') return (
    <>
      <div className="tile-sub" style={{ marginTop: 8 }}>{s.type}{s.liveQueries ? ' · read-only live queries' : ' · schema-only'}</div>
      <div className="catalog-facts">
        <Fact label="tables" value={s.tables} />
        <Fact label="relationships" value={s.relationships} />
      </div>
    </>
  );
  return (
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
