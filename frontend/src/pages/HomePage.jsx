import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, CountUp } from '../components/shared.jsx';

export default function HomePage() {
  const [ws, setWs] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [ask, setAsk] = useState('');
  const navigate = useNavigate();

  const refresh = () => api.workspace().then(setWs).catch(setError);
  useEffect(() => { refresh(); }, []);

  async function run(action, successMessage) {
    setBusy(true);
    setError(null);
    setNotice(null);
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

  if (error && !ws) return <ErrorBox error={error} />;
  if (!ws) return <Loading label="Indexing workspace…" />;

  return (
    <>
      <section className="hero">
        <h1>{ws.meta.name}</h1>
        <p>{ws.meta.description}</p>
        <div className="hero-ask">
          <input
            placeholder="Ask anything about your code, schema, or data…"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask.trim() && navigate(`/ask?q=${encodeURIComponent(ask.trim())}`)}
          />
          <button className="primary" onClick={() => navigate(ask.trim() ? `/ask?q=${encodeURIComponent(ask.trim())}` : '/ask')}>
            Ask →
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-muted)' }}>
          <span className="live-dot" />
          {ws.llmEnabled
            ? <>Chat mode: <strong style={{ color: 'var(--text-secondary)' }}>{ws.llmProvider}</strong> — grounded in indexed evidence</>
            : <>Deterministic engine — set an API key in Settings to enable chat</>}
        </div>
      </section>

      <div className="stat-row stagger">
        <div className="stat-tile"><div className="value"><CountUp value={ws.sources.repos.length} /></div><div className="label">Repositories</div></div>
        <div className="stat-tile"><div className="value"><CountUp value={ws.sources.database.tables} /></div><div className="label">Database tables</div></div>
        <div className="stat-tile"><div className="value"><CountUp value={ws.endpoints} /></div><div className="label">API endpoints</div></div>
        <div className="stat-tile"><div className="value"><CountUp value={ws.graph.edges} /></div><div className="label">Verified graph links</div></div>
      </div>

      {error && <div style={{ margin: '12px 0' }}><ErrorBox error={error} /></div>}
      {notice && <div className="notice-box">{notice}</div>}
      {ws.meta.sourceErrors?.length > 0 && (
        <div className="error-box" style={{ marginBottom: 14 }}>
          {ws.meta.sourceErrors.map((e, i) => <div key={i}><strong>{e.source}</strong>: {e.error}</div>)}
        </div>
      )}

      <div className="section-label">
        Sources
        <button className="ghost" style={{ marginLeft: 'auto', fontSize: 12 }} onClick={() => setShowConnect((s) => !s)}>
          {showConnect ? '× Close' : '+ Connect a source'}
        </button>
      </div>

      {showConnect && (
        <div className="reveal">
          <div className="reveal-inner grid cols-3" style={{ marginBottom: 18 }}>
            <AddRepoCard busy={busy} run={run} />
            <AddDatasetCard busy={busy} run={run} />
            <ConnectDatabaseCard busy={busy} run={run} database={ws.sources.database} />
          </div>
        </div>
      )}

      <div className="grid cols-3 stagger">
        {ws.sources.repos.map((r) => (
          <div className="tile clickable" key={r.name} onClick={() => navigate(`/repos/${encodeURIComponent(r.name)}`)}>
            <h3><span className="tile-icon repo">⌥</span> {r.name}</h3>
            <div className="tile-sub">{r.stack.length ? r.stack.slice(0, 3).join(' · ') : 'stack not detected'} — {r.files} files</div>
            <div className="tile-foot">
              <span className="chip kind">{r.kind}</span>
              {r.origin === 'user' && <span className="chip partial">yours</span>}
              <span style={{ flex: 1 }} />
              {r.origin === 'user' && (
                <button className="ghost" disabled={busy}
                  onClick={(e) => { e.stopPropagation(); run(() => api.removeRepo(r.name), `Removed repository "${r.name}".`); }}>
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}

        <div className="tile clickable" onClick={() => navigate('/schema')}>
          <h3><span className="tile-icon db">⛁</span> Database</h3>
          <div className="tile-sub">{ws.sources.database.label}</div>
          <div className="tile-foot">
            <span className="chip kind">{ws.sources.database.tables} tables</span>
            <span className="chip kind">{ws.sources.database.relationships} relations</span>
            {ws.sources.database.custom && <span className="chip partial">yours</span>}
            <span style={{ flex: 1 }} />
            {ws.sources.database.custom && (
              <button className="ghost" disabled={busy}
                onClick={(e) => { e.stopPropagation(); run(() => api.disconnectDatabase(), 'Disconnected — reverted to the demo database.'); }}>
                Disconnect
              </button>
            )}
          </div>
        </div>

        {ws.sources.datasets.map((d) => (
          <div className="tile clickable" key={d.id} onClick={() => navigate(`/data/${encodeURIComponent(d.id)}`)}>
            <h3><span className="tile-icon data">▦</span> {d.name}</h3>
            <div className="tile-sub">{d.rows.toLocaleString()} rows × {d.columns} columns</div>
            <div className="tile-foot">
              <span className="chip kind">dataset</span>
              {d.origin === 'user' && <span className="chip partial">yours</span>}
              <span style={{ flex: 1 }} />
              {d.origin === 'user' && (
                <button className="ghost" disabled={busy}
                  onClick={(e) => { e.stopPropagation(); run(() => api.deleteDataset(d.id), `Removed dataset "${d.name}".`); }}>
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="section-label">Understand the system</div>
      <div className="grid cols-4 stagger">
        <InsightTile icon="⬡" title="Architecture Map" sub="Interactive cross-layer map of every verified connection" to="/architecture" navigate={navigate} />
        <InsightTile icon="⇄" title="Request Flows" sub="Every endpoint traced from UI to database" to="/flows" navigate={navigate} />
        <InsightTile icon="☰" title="Onboarding" sub="Personalized ramp-up guide for new engineers" to="/onboarding" navigate={navigate} />
        <InsightTile icon="▤" title="Reports" sub="Answers you saved from Ask Atlas" to="/reports" navigate={navigate} />
      </div>
    </>
  );
}

function InsightTile({ icon, title, sub, to, navigate }) {
  return (
    <div className="tile clickable" onClick={() => navigate(to)}>
      <h3><span className="tile-icon insight">{icon}</span> {title}</h3>
      <div className="tile-sub">{sub}</div>
    </div>
  );
}

// ------------------------------------------------------------- connect cards

function AddRepoCard({ busy, run }) {
  const [mode, setMode] = useState('path');
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [zipFile, setZipFile] = useState(null);

  async function submit() {
    if (mode === 'path') {
      const ok = await run(
        () => api.addRepoPath(name.trim(), path.trim()),
        (r) => `Repository "${r.name}" connected and indexed (${r.files} files, ${r.kind}).`
      );
      if (ok) { setName(''); setPath(''); }
    } else {
      if (!zipFile) return;
      const buf = await zipFile.arrayBuffer();
      const ok = await run(
        () => api.addRepoZip(name.trim() || zipFile.name.replace(/\.zip$/i, ''), arrayBufferToBase64(buf)),
        (r) => `Repository "${r.name}" uploaded and indexed (${r.files} files, ${r.kind}).`
      );
      if (ok) { setName(''); setZipFile(null); }
    }
  }

  const canSubmit = mode === 'path' ? name.trim() && path.trim() : Boolean(zipFile);

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <h3>⌥ Add a repository</h3>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <button className={mode === 'path' ? '' : 'ghost'} onClick={() => setMode('path')}>Local folder</button>
        <button className={mode === 'zip' ? '' : 'ghost'} onClick={() => setMode('zip')}>Upload .zip</button>
      </div>
      <input style={{ width: '100%', marginBottom: 8 }} placeholder="Repository name" value={name} onChange={(e) => setName(e.target.value)} />
      {mode === 'path' ? (
        <input style={{ width: '100%', marginBottom: 10 }} placeholder="C:\path\to\your\repo" value={path} onChange={(e) => setPath(e.target.value)} />
      ) : (
        <label className="btn" style={{ display: 'inline-block', marginBottom: 10 }}>
          {zipFile ? zipFile.name : 'Choose .zip file…'}
          <input type="file" accept=".zip" style={{ display: 'none' }} onChange={(e) => setZipFile(e.target.files?.[0] || null)} />
        </label>
      )}
      <div>
        <button className="primary" disabled={busy || !canSubmit} onClick={submit}>
          {busy ? 'Indexing…' : 'Connect & index'}
        </button>
      </div>
      <div style={{ color: 'var(--text-muted)', fontSize: 11.5, marginTop: 8 }}>
        Any language. JS/TS and Python get deep analysis incl. tracing; others are indexed for structure, SQL, and chat.
      </div>
    </div>
  );
}

function AddDatasetCard({ busy, run }) {
  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const csv = await file.text();
    await run(
      () => api.uploadDataset(file.name.replace(/\.csv$/i, ''), csv),
      `Dataset "${file.name}" uploaded and indexed.`
    );
  }

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <h3>▦ Upload a dataset</h3>
      <p style={{ color: 'var(--text-muted)', fontSize: 12.5, marginTop: 0 }}>
        CSV with a header row. Columns are typed and profiled automatically; then chat with the data in natural language.
      </p>
      <label className="btn primary" style={{ display: 'inline-block' }}>
        {busy ? 'Working…' : 'Choose CSV file…'}
        <input type="file" accept=".csv" style={{ display: 'none' }} onChange={upload} disabled={busy} />
      </label>
    </div>
  );
}

function ConnectDatabaseCard({ busy, run, database }) {
  const [mode, setMode] = useState('sqlite');
  const [dbPath, setDbPath] = useState('');
  const [ddl, setDdl] = useState('');
  const [ddlName, setDdlName] = useState('');

  async function submit() {
    if (mode === 'sqlite') {
      const ok = await run(
        () => api.connectDatabase({ type: 'sqlite', path: dbPath.trim() }),
        (r) => `SQLite database connected — ${r.tables} tables indexed, live read-only queries enabled.`
      );
      if (ok) setDbPath('');
    } else {
      const ok = await run(
        () => api.connectDatabase({ type: 'ddl', ddl, name: ddlName.trim() || 'uploaded DDL' }),
        (r) => `Schema connected — ${r.tables} tables indexed (schema-only).`
      );
      if (ok) { setDdl(''); setDdlName(''); }
    }
  }

  async function uploadDdlFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDdl(await file.text());
    setDdlName(file.name);
  }

  const canSubmit = mode === 'sqlite' ? dbPath.trim() : ddl.trim();

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <h3>⛁ Connect a database</h3>
      {database.custom && (
        <p style={{ color: 'var(--warning)', fontSize: 12, marginTop: 0 }}>
          A custom database is connected — connecting another replaces it.
        </p>
      )}
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <button className={mode === 'sqlite' ? '' : 'ghost'} onClick={() => setMode('sqlite')}>SQLite file</button>
        <button className={mode === 'ddl' ? '' : 'ghost'} onClick={() => setMode('ddl')}>Schema (DDL)</button>
      </div>
      {mode === 'sqlite' ? (
        <input style={{ width: '100%', marginBottom: 10 }} placeholder="C:\path\to\database.db" value={dbPath} onChange={(e) => setDbPath(e.target.value)} />
      ) : (
        <>
          <textarea rows={3} style={{ width: '100%', marginBottom: 8 }} placeholder="CREATE TABLE …" value={ddl} onChange={(e) => setDdl(e.target.value)} />
          <label className="btn ghost" style={{ display: 'inline-block', marginBottom: 10, marginRight: 8 }}>
            …or upload .sql file
            <input type="file" accept=".sql,.txt,.ddl" style={{ display: 'none' }} onChange={uploadDdlFile} />
          </label>
        </>
      )}
      <div>
        <button className="primary" disabled={busy || !canSubmit} onClick={submit}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </div>
  );
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
