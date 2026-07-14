import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';

const TABS = ['Overview', 'API surface', 'Files'];

export default function RepoDetailPage() {
  const { name } = useParams();
  const [repo, setRepo] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('Overview');
  const [openFile, setOpenFile] = useState(null);
  const [fileFilter, setFileFilter] = useState('');

  useEffect(() => {
    api.repos()
      .then((repos) => {
        const found = repos.find((r) => r.name === decodeURIComponent(name));
        if (!found) throw new Error(`Repository "${name}" not found in the index.`);
        setRepo(found);
      })
      .catch(setError);
  }, [name]);

  async function showFile(path) {
    try {
      setOpenFile(await api.file(repo.name, path));
    } catch (err) {
      setError(err.message);
    }
  }

  if (error) return <><Link className="back-link" to="/repos">← All repositories</Link><ErrorBox error={error} /></>;
  if (!repo) return <Loading />;

  const components = repo.files.filter((f) => f.isComponent);
  const filteredFiles = repo.files.filter((f) => !fileFilter || f.path.toLowerCase().includes(fileFilter.toLowerCase()));

  return (
    <>
      <Link className="back-link" to="/repos">← All repositories</Link>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="page-title">{repo.name}</h1>
        <span className="chip kind">{repo.kind}</span>
        {repo.version && <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>v{repo.version}</span>}
      </div>
      <p className="page-sub">{repo.description || `${repo.files.length} source files indexed.`}</p>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => { setTab(t); setOpenFile(null); }}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Overview' && (
        <div className="fade-in">
          <div className="grid cols-2">
            <div className="card">
              <h3>Stack & dependencies</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {repo.stack.map((s) => <span key={s} className="chip accent">{s}</span>)}
                {repo.stack.length === 0 && <span style={{ color: 'var(--text-muted)' }}>Not detected</span>}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                {repo.dependencies.length ? `Dependencies: ${repo.dependencies.join(', ')}` : 'No dependency manifest found.'}
              </div>
            </div>
            <div className="card">
              <h3>Entry points — start reading here</h3>
              {repo.entryPoints.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>None detected.</div>}
              {repo.entryPoints.map((e) => (
                <div key={e.path} style={{ fontSize: 12.8, marginBottom: 6 }}>
                  <a onClick={() => { setTab('Files'); showFile(e.path); }} style={{ cursor: 'pointer' }} className="mono">{e.path}</a>
                  <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{e.reason}</div>
                </div>
              ))}
            </div>
          </div>

          {repo.envVars.length > 0 && (
            <div className="card">
              <h3>Environment variables</h3>
              {repo.envVars.map((v) => (
                <div key={v.name} style={{ fontSize: 12.8, marginBottom: 5 }}>
                  <code>{v.name}</code>
                  <span style={{ color: 'var(--text-muted)' }}> — {v.usages.map((u) => `${u.file}:${u.line}`).join(', ')}</span>
                </div>
              ))}
            </div>
          )}

          {components.length > 0 && (
            <div className="card">
              <h3>Components ({components.length})</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {components.map((c) => (
                  <span key={c.path} className="suggestion" onClick={() => { setTab('Files'); showFile(c.path); }}>
                    {c.path.split('/').pop()}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'API surface' && (
        <div className="fade-in">
          {repo.endpoints.length === 0 && repo.apiClientFunctions.length === 0 && (
            <div className="card" style={{ color: 'var(--text-muted)' }}>No HTTP surface detected in this repository.</div>
          )}
          {repo.endpoints.length > 0 && (
            <div className="card">
              <h3>Endpoints exposed ({repo.endpoints.length})</h3>
              {repo.endpoints.map((e) => (
                <div key={`${e.method}${e.rawPath}${e.line}`} style={{ fontSize: 13, marginBottom: 7, display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <code>{e.method} {e.rawPath}</code>
                  {e.middleware.length > 0 && <span className="chip kind">🔒 {e.middleware.join(', ')}</span>}
                  <a onClick={() => { setTab('Files'); showFile(e.file); }} style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12 }}>
                    {e.file}:{e.line}
                  </a>
                  <Link to="/flows" style={{ fontSize: 12 }}>view flow →</Link>
                </div>
              ))}
            </div>
          )}
          {repo.apiClientFunctions.length > 0 && (
            <div className="card">
              <h3>Outgoing API calls ({repo.apiClientFunctions.length})</h3>
              {repo.apiClientFunctions.map((f) => (
                <div key={f.name} style={{ fontSize: 13, marginBottom: 7 }}>
                  <code>{f.name}()</code>
                  <span style={{ color: 'var(--text-muted)' }}> → {f.method} {f.rawPath} — {f.file}:{f.line}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'Files' && (
        <div className="fade-in split">
          <div className="list-pane card" style={{ padding: 10 }}>
            <input
              style={{ width: '100%', marginBottom: 8 }}
              placeholder={`Filter ${repo.files.length} files…`}
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
            />
            {filteredFiles.map((f) => (
              <div
                key={f.path}
                className={`list-item ${openFile?.path === f.path ? 'active' : ''}`}
                onClick={() => showFile(f.path)}
              >
                <div className="li-title">{f.path}</div>
                <div className="li-sub">
                  {f.loc} loc{f.isComponent ? ' · component' : ''}{f.sqlCount ? ` · ${f.sqlCount} SQL` : ''}
                </div>
              </div>
            ))}
          </div>
          <div>
            {openFile ? (
              <div className="card slide-in" key={openFile.path}>
                <h3 className="mono" style={{ background: 'none' }}>{openFile.path}</h3>
                <pre style={{ maxHeight: '65vh', overflowY: 'auto' }}><code>{openFile.source}</code></pre>
              </div>
            ) : (
              <div className="empty">
                <div className="glyph">⌘</div>
                Select a file to view its source.
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
