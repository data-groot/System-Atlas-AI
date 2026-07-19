import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox, EmptyState } from '../components/shared.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

const TYPE_TO_KIND = {
  component: 'repo', apiFunction: 'repo', endpoint: 'repo',
  serviceFunction: 'repo', repositoryFunction: 'repo',
  table: 'database', column: 'database', dataset: 'dataset',
};

/** Global search across graph nodes and source code. */
export default function CrossSearchPage() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const atlas = useAtlas();

  async function search() {
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setResults(await api.search(q.trim()));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openNode(n) {
    const kind = TYPE_TO_KIND[n.type];
    if (kind === 'database') navigate('/sources/database/schema');
    else if (n.file) {
      const repo = n.file.split('/')[0];
      const rel = n.file.split('/').slice(1).join('/');
      navigate(`/sources/repo/${encodeURIComponent(repo)}/code?file=${encodeURIComponent(rel)}`);
    }
  }

  return (
    <>
      <h1 className="page-title">Global Search</h1>
      <p className="page-sub">Search every graph node and every line of indexed source across all connected repositories.</p>

      <div className="ask-box">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()}
          placeholder="Function, endpoint, table, column, config key, any text…" autoFocus />
        <button className="primary" onClick={search} disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
      </div>

      {error && <ErrorBox error={error} />}

      {results && (
        <div className="grid cols-2">
          <div className="card">
            <h3>Graph nodes ({results.nodes.length})</h3>
            {results.nodes.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No matches.</div>}
            {results.nodes.map((n) => (
              <div key={n.id} className="list-item" onClick={() => openNode(n)}>
                <div className="li-title">{n.label}</div>
                <div className="li-sub">{n.type}{n.file ? ` · ${n.file}${n.line ? `:${n.line}` : ''}` : ''}</div>
              </div>
            ))}
          </div>
          <div className="card">
            <h3>Code matches ({results.code.length})</h3>
            {results.code.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No matches.</div>}
            {results.code.map((c, i) => (
              <div key={i} className="list-item"
                onClick={() => navigate(`/sources/repo/${encodeURIComponent(c.repo)}/code?file=${encodeURIComponent(c.file)}`)}>
                <div className="li-title">{c.repo}/{c.file}:{c.line}</div>
                <div className="li-sub mono" style={{ background: 'none' }}>{c.text}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {results && results.nodes.length === 0 && results.code.length === 0 && (
        <EmptyState glyph="⌕" title="Nothing found">
          Try a function name, route path, table, or column — or{' '}
          <a style={{ cursor: 'pointer' }} onClick={() => atlas.openWith(null, `Where in this workspace is "${q}" handled?`)}>ask Atlas instead</a>.
        </EmptyState>
      )}
    </>
  );
}
