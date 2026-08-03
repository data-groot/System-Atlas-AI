import { useState } from 'react';
import { api } from '../api.js';

/** The three "connect a source" forms, shown from the Overview page. */
export function AddRepoCard({ busy, run, mode: appMode = 'demo' }) {
  // Hosted mode: server-local folder paths make no sense for public users.
  const allowLocalPath = appMode !== 'production';
  const [mode, setMode] = useState(allowLocalPath ? 'path' : 'zip');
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
      const ok = await run(
        () => api.addRepoZipBinary(name.trim() || zipFile.name.replace(/\.zip$/i, ''), zipFile),
        (r) => `Repository "${r.name}" uploaded and indexed (${r.files} files, ${r.kind}).`
      );
      if (ok) { setName(''); setZipFile(null); }
    }
  }

  const canSubmit = mode === 'path' ? name.trim() && path.trim() : Boolean(zipFile);

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <h3>⌥ Add a repository</h3>
      {allowLocalPath && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          <button className={mode === 'path' ? '' : 'ghost'} onClick={() => setMode('path')}>Local folder</button>
          <button className={mode === 'zip' ? '' : 'ghost'} onClick={() => setMode('zip')}>Upload .zip</button>
        </div>
      )}
      <input style={{ width: '100%', marginBottom: 8 }} placeholder="Repository name" value={name} onChange={(e) => setName(e.target.value)} />

      <div className="filetype-box">
        <div className="ft-row">
          <span className="ft-tier deep">Deep analysis</span>
          <span className="ft-exts">.js .jsx .ts .tsx .py</span>
          <span className="ft-note">— tracing, endpoints, call graphs, SQL</span>
        </div>
        <div className="ft-row">
          <span className="ft-tier">Indexed for structure &amp; chat</span>
          <span className="ft-exts">.go .java .kt .rb .php .cs .rs .c/.cpp .sql .html .css .vue .svelte .md .yml .toml</span>
        </div>
        <div className="ft-foot">Anything else (incl. Jupyter <code>.ipynb</code>, binaries, images) is skipped. Zip the source folder — <code>node_modules</code>, <code>.git</code>, <code>dist</code>, <code>build</code>, <code>coverage</code> are ignored automatically.</div>
      </div>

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
      {mode === 'zip' && (
        <div style={{ color: 'var(--text-muted)', fontSize: 11.5, marginTop: 8, lineHeight: 1.5 }}>
          Tip: upload a <strong>source-only</strong> zip. Very large uploads may be rejected by the host, and excluding dependencies keeps indexing fast.
        </div>
      )}
    </div>
  );
}

export function AddDatasetCard({ busy, run }) {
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
        CSV with a header row. Columns are typed and profiled automatically.
      </p>
      <label className="btn primary" style={{ display: 'inline-block' }}>
        {busy ? 'Working…' : 'Choose CSV file…'}
        <input type="file" accept=".csv" style={{ display: 'none' }} onChange={upload} disabled={busy} />
      </label>
    </div>
  );
}

export function ConnectDatabaseCard({ busy, run, customConnected }) {
  const [mode, setMode] = useState('upload');
  const [ddl, setDdl] = useState('');
  const [ddlName, setDdlName] = useState('');

  // Users upload a SQLite file or paste DDL — no backend-local paths.
  // Live Postgres/MySQL/Snowflake connections are a future advanced feature
  // (they require auth, per-user workspaces, and secure credential storage).
  async function uploadDbFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await run(
      () => api.uploadDatabaseFile(file.name.replace(/\.(db|sqlite3?)$/i, ''), file),
      (r) => `Database "${r.name}" uploaded — ${r.tables} tables indexed, read-only live queries enabled.`
    );
  }

  async function submitDdl() {
    const ok = await run(
      () => api.connectDatabase({ type: 'ddl', ddl, name: ddlName.trim() || 'pasted schema' }),
      (r) => `Schema connected — ${r.tables} tables indexed (structure only).`
    );
    if (ok) { setDdl(''); setDdlName(''); }
  }

  async function uploadDdlFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDdl(await file.text());
    setDdlName(file.name);
  }

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <h3>⛁ Connect a database</h3>
      {customConnected && (
        <p style={{ color: 'var(--warning)', fontSize: 12, marginTop: 0 }}>
          A custom database is connected — connecting another replaces it.
        </p>
      )}
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <button className={mode === 'upload' ? '' : 'ghost'} onClick={() => setMode('upload')}>Upload SQLite file</button>
        <button className={mode === 'ddl' ? '' : 'ghost'} onClick={() => setMode('ddl')}>Paste schema DDL</button>
      </div>

      {mode === 'upload' ? (
        <>
          <div style={{ color: 'var(--text-muted)', fontSize: 11.5, marginBottom: 10, lineHeight: 1.5 }}>
            Best when you have the data: upload a <code>.db</code>, <code>.sqlite</code>, or <code>.sqlite3</code> file
            (max <strong>100&nbsp;MB</strong>). It's stored in your workspace and opened <strong>read-only</strong> —
            tables, relationships, and live queries, never writes.
          </div>
          <label className="btn primary" style={{ display: 'inline-block' }}>
            {busy ? 'Indexing…' : 'Choose database file…'}
            <input type="file" accept=".db,.sqlite,.sqlite3" style={{ display: 'none' }} onChange={uploadDbFile} disabled={busy} />
          </label>
        </>
      ) : (
        <>
          <div style={{ color: 'var(--text-muted)', fontSize: 11.5, marginBottom: 8, lineHeight: 1.5 }}>
            Best when you don't want to upload real data: paste <code>CREATE TABLE</code> statements
            (or upload a <code>.sql</code> file). You get table structure and relationships —
            live data queries aren't available in this mode.
          </div>
          <textarea rows={3} style={{ width: '100%', marginBottom: 8 }} placeholder="CREATE TABLE …" value={ddl} onChange={(e) => setDdl(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="primary" disabled={busy || !ddl.trim()} onClick={submitDdl}>
              {busy ? 'Connecting…' : 'Connect schema'}
            </button>
            <label className="btn ghost" style={{ display: 'inline-block' }}>
              …or upload .sql file
              <input type="file" accept=".sql,.txt,.ddl" style={{ display: 'none' }} onChange={uploadDdlFile} />
            </label>
          </div>
        </>
      )}
      <div style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 10 }}>
        Live Postgres / MySQL / Snowflake connections are coming later — they need authentication and
        secure credential storage, so the MVP sticks to files.
      </div>
    </div>
  );
}

