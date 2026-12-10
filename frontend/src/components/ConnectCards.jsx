import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { pickSources, filesFromDrop, zipSources, inspectZip } from '../sourceZip.js';

const KINDS = [
  { id: 'repo', icon: '⌥', bg: 'var(--sky)', title: 'Repository', blurb: 'Map code: routes, calls, SQL, data flow.', formats: ['Folder', '.zip', 'JS/TS', 'Python'] },
  { id: 'database', icon: '⛁', bg: 'var(--mint)', title: 'Database', blurb: 'Schema, relationships and read-only queries.', formats: ['.db', '.sqlite', 'DDL'] },
  { id: 'dataset', icon: '▦', bg: 'var(--yellow)', title: 'Dataset', blurb: 'Profile columns, stats and anomalies.', formats: ['.csv'] },
];

/**
 * "Connect a source" dialog: pick a source type, then fill a focused form.
 * `run(action, message)` comes from OverviewPage and resolves true on success.
 */
export default function ConnectSourceModal({ onClose, busy, run, mode, customConnected, error }) {
  const [kind, setKind] = useState(null);
  const done = () => onClose();

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const current = KINDS.find((k) => k.id === kind);

  // Portal to <body>: .page keeps a transform from its entrance animation, which
  // would otherwise trap this fixed overlay inside the page column.
  return createPortal(
    <div className="modal-overlay" onMouseDown={() => !busy && onClose()}>
      <div className="connect-modal" role="dialog" aria-modal="true" aria-label="Connect a source" onMouseDown={(e) => e.stopPropagation()}>
        <div className="connect-head" style={{ background: current?.bg || 'var(--pink)' }}>
          {current
            ? <button className="connect-back" onClick={() => setKind(null)} disabled={busy} aria-label="Back to source types">←</button>
            : <span className="connect-step">1 / 2</span>}
          <h2>{current ? `Connect a ${current.title.toLowerCase()}` : 'Connect a source'}</h2>
          <button className="connect-close" onClick={onClose} disabled={busy} aria-label="Close">✕</button>
        </div>

        <div className="connect-body">
          {error && kind && <div className="error-box" style={{ marginBottom: 16 }}>{error}</div>}
          {!current && (
            <div className="connect-kinds">
              {KINDS.map((k, i) => (
                <button key={k.id} className="connect-kind" style={{ '--bg': k.bg, animationDelay: `${i * 0.06}s` }} onClick={() => setKind(k.id)}>
                  <span className="connect-kind-icon">{k.icon}</span>
                  <span className="connect-kind-title">{k.title}</span>
                  <span className="connect-kind-blurb">{k.blurb}</span>
                  <span className="connect-kind-formats">{k.formats.map((f) => <code key={f}>{f}</code>)}</span>
                  <span className="connect-kind-go">Choose →</span>
                </button>
              ))}
            </div>
          )}
          {kind === 'repo' && <RepoForm busy={busy} run={run} appMode={mode} onDone={done} />}
          {kind === 'dataset' && <DatasetForm busy={busy} run={run} onDone={done} />}
          {kind === 'database' && <DatabaseForm busy={busy} run={run} customConnected={customConnected} onDone={done} />}
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ----------------------------------------------------------------- shared */

/** Hover/focus info bubble: shows on hover or keyboard focus, hides on leave. */
export function InfoTip({ label = 'More info', children }) {
  return (
    <span className="infotip">
      <button type="button" className="infotip-btn" aria-label={label}>i</button>
      <span className="infotip-pop" role="tooltip">{children}</span>
    </span>
  );
}

/** Big drag-and-drop target backed by a native file input. */
function Dropzone({ accept, file, onFile, hint, disabled }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={`dropzone${over ? ' over' : ''}${file ? ' has-file' : ''}${disabled ? ' disabled' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !disabled) onFile(f); }}
    >
      <input type="file" accept={accept} disabled={disabled}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      <span className="dropzone-icon">{file ? '✓' : '↑'}</span>
      <span className="dropzone-title">{file ? file.name : <>Drop a file here or <u>browse</u></>}</span>
      <span className="dropzone-hint">{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB · click to change` : hint}</span>
    </label>
  );
}

function Segmented({ value, onChange, options }) {
  return (
    <div className="segmented">
      {options.map(([v, l]) => (
        <button key={v} type="button" className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

function FieldLabel({ children, tip }) {
  return <div className="field-label">{children}{tip}</div>;
}

/* -------------------------------------------------------------- repository */

const REPO_TYPES = (
  <>
    <span className="ft-row"><span className="ft-tier deep">Deep analysis</span></span>
    <span className="ft-exts">.js .jsx .ts .tsx .py</span>
    <span className="ft-note">Tracing, endpoints, call graphs and SQL.</span>
    <span className="ft-row"><span className="ft-tier">Structure &amp; chat</span></span>
    <span className="ft-exts">.go .java .kt .rb .php .cs .rs .c/.cpp .sql .html .css .vue .svelte .md .yml .toml</span>
    <span className="ft-note">Anything else (Jupyter <code>.ipynb</code>, binaries, images) is skipped. <code>node_modules</code>, <code>.git</code>, <code>dist</code>, <code>build</code> and <code>coverage</code> are ignored automatically.</span>
  </>
);

function RepoForm({ busy, run, appMode, onDone }) {
  // Hosted mode: server-local folder paths make no sense for public users.
  const allowLocalPath = appMode !== 'production';
  const { uploadMb } = useAuth() || {};
  const [mode, setMode] = useState('folder');
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [zipFile, setZipFile] = useState(null);
  const [folder, setFolder] = useState(null); // pickSources() result
  const mb = (b) => `${(b / 1024 / 1024).toFixed(b < 1024 * 1024 ? 2 : 1)} MB`;
  // Server names: letters, digits, space . _ - (max 64), starting with a letter/digit.
  const safeName = (raw) => raw.replace(/[()[\]{}]/g, '').replace(/[^\w .-]/g, '-').trim().replace(/^[^\w]+/, '').slice(0, 64) || 'repo';
  const tooBig = (bytes) => uploadMb && bytes > uploadMb * 1024 * 1024;

  async function uploadZip() {
    const info = await inspectZip(zipFile);
    if (info && info.source === 0 && info.macMeta > 0) {
      throw new Error(`This zip only contains macOS metadata files (${info.macMeta.toLocaleString()} "._" files), not your code. That happens when a folder is zipped while its files are online-only in iCloud or OneDrive. Use "Upload folder" instead, or make the files available offline and zip again.`);
    }
    if (info && info.source === 0) throw new Error(`No source files in this zip (${info.files.toLocaleString()} files, none of them code SystemAtlas reads).`);
    if (tooBig(zipFile.size)) {
      throw new Error(`This zip is ${mb(zipFile.size)}; uploads are capped at ${uploadMb} MB. Use "Upload folder" instead: it sends only your source files (no node_modules, .git or virtualenvs), which is usually a few MB.`);
    }
    return api.addRepoZipBinary(name.trim() || safeName(zipFile.name.replace(/\.zip$/i, '')), zipFile);
  }
  async function uploadFolder() {
    if (!folder.keep.length) throw new Error(`No source files in "${folder.root}" (${folder.skipped.toLocaleString()} files skipped: dependencies, build output, binaries).`);
    const blob = await zipSources(folder.keep);
    if (tooBig(blob.size)) throw new Error(`Even source-only, "${folder.root}" is ${mb(blob.size)} (cap ${uploadMb} MB). Upload one project folder at a time.`);
    return api.addRepoZipBinary(name.trim() || safeName(folder.root), blob);
  }

  async function submit() {
    const done = (r) => `Repository "${r.name}" uploaded and indexed (${r.files} files, ${r.kind}).`;
    const ok = mode === 'path'
      ? await run(() => api.addRepoPath(name.trim(), path.trim()), (r) => `Repository "${r.name}" connected and indexed (${r.files} files, ${r.kind}).`)
      : await run(mode === 'zip' ? uploadZip : uploadFolder, done);
    if (ok) onDone();
  }
  const canSubmit = mode === 'path' ? name.trim() && path.trim() : mode === 'zip' ? Boolean(zipFile) : Boolean(folder);
  const modes = [['folder', 'Upload folder'], ['zip', 'Upload .zip'], ...(allowLocalPath ? [['path', 'Local path']] : [])];
  const placeholder = mode === 'zip' && zipFile ? zipFile.name.replace(/\.zip$/i, '') : mode === 'folder' && folder ? safeName(folder.root) : 'my-service';

  return (
    <div className="connect-form">
      <Segmented value={mode} onChange={setMode} options={modes} />

      <FieldLabel tip={<InfoTip label="Supported file types">{REPO_TYPES}</InfoTip>}>
        {mode === 'zip' ? 'Source archive' : mode === 'folder' ? 'Project folder' : 'Folder path'}
      </FieldLabel>
      {mode === 'zip' && <Dropzone accept=".zip" file={zipFile} onFile={setZipFile} disabled={busy} hint={`A .zip of your repository${uploadMb ? ` (up to ${uploadMb} MB)` : ''}`} />}
      {mode === 'folder' && <FolderDrop picked={folder} onPick={(items) => setFolder(pickSources(items))} disabled={busy} mb={mb} />}
      {mode === 'path' && <input className="wide" placeholder="C:\path\to\your\repo" value={path} onChange={(e) => setPath(e.target.value)} />}

      <FieldLabel>Name <span className="optional">{mode === 'path' ? '' : 'optional'}</span></FieldLabel>
      <input className="wide" placeholder={placeholder} value={name} onChange={(e) => setName(e.target.value)} />

      <div className="connect-actions">
        <button className="primary" disabled={busy || !canSubmit} onClick={submit}>
          {busy ? <><span className="spinner inline" /> Indexing…</> : 'Connect & index →'}
        </button>
      </div>
    </div>
  );
}

/** Folder picker / drop target. Only source files are kept; the count of skipped files is shown. */
function FolderDrop({ picked, onPick, disabled, mb }) {
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const fromInput = (list) => onPick([...list].map((f) => ({ path: f.webkitRelativePath || f.name, file: f })));
  return (
    <label
      className={`dropzone${over ? ' over' : ''}${picked ? ' has-file' : ''}${disabled ? ' disabled' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        e.preventDefault(); setOver(false);
        if (disabled) return;
        setReading(true);
        try { const items = await filesFromDrop(e.dataTransfer); if (items) onPick(items); } finally { setReading(false); }
      }}
    >
      <input type="file" webkitdirectory="" directory="" multiple disabled={disabled}
        onChange={(e) => { const l = e.target.files; if (l?.length) fromInput(l); e.target.value = ''; }} />
      <span className="dropzone-icon">{reading ? '…' : picked ? '✓' : '↑'}</span>
      <span className="dropzone-title">
        {reading ? 'Reading folder…' : picked ? `${picked.root}/` : <>Drop a project folder here or <u>browse</u></>}
      </span>
      <span className="dropzone-hint">
        {picked
          ? `${picked.keep.length.toLocaleString()} source files · ${mb(picked.bytes)} · skipped ${picked.skipped.toLocaleString()} (dependencies, builds, binaries) · click to change`
          : 'Only source files are uploaded; node_modules, .git, virtualenvs and build output stay on your machine'}
      </span>
    </label>
  );
}

/* ----------------------------------------------------------------- dataset */

function DatasetForm({ busy, run, onDone }) {
  const [file, setFile] = useState(null);
  async function submit() {
    const csv = await file.text();
    const ok = await run(() => api.uploadDataset(file.name.replace(/\.csv$/i, ''), csv), `Dataset "${file.name}" uploaded and indexed.`);
    if (ok) onDone();
  }
  return (
    <div className="connect-form">
      <FieldLabel tip={<InfoTip label="CSV requirements"><span className="ft-note">A CSV with a header row. Columns are typed (number, date, category) and profiled automatically, including missing values and anomalies.</span></InfoTip>}>
        CSV file
      </FieldLabel>
      <Dropzone accept=".csv" file={file} onFile={setFile} disabled={busy} hint="Comma-separated, with a header row" />
      <div className="connect-actions">
        <button className="primary" disabled={busy || !file} onClick={submit}>
          {busy ? <><span className="spinner inline" /> Profiling…</> : 'Upload & profile →'}
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- database */

function DatabaseForm({ busy, run, customConnected, onDone }) {
  const [mode, setMode] = useState('upload');
  const [file, setFile] = useState(null);
  const [ddl, setDdl] = useState('');
  const [ddlName, setDdlName] = useState('');

  async function submit() {
    const ok = mode === 'upload'
      ? await run(() => api.uploadDatabaseFile(file.name.replace(/\.(db|sqlite3?)$/i, ''), file),
          (r) => `Database "${r.name}" uploaded: ${r.tables} tables indexed, read-only live queries enabled.`)
      : await run(() => api.connectDatabase({ type: 'ddl', ddl, name: ddlName.trim() || 'pasted schema' }),
          (r) => `Schema connected: ${r.tables} tables indexed (structure only).`);
    if (ok) onDone();
  }
  async function loadSqlFile(f) { setDdl(await f.text()); setDdlName(f.name); }

  return (
    <div className="connect-form">
      {customConnected && <div className="connect-warn">A custom database is already connected. Connecting another replaces it.</div>}
      <Segmented value={mode} onChange={setMode} options={[['upload', 'SQLite file'], ['ddl', 'Schema only (DDL)']]} />

      {mode === 'upload' ? (
        <>
          <FieldLabel tip={<InfoTip label="About SQLite uploads"><span className="ft-note">Upload a <code>.db</code>, <code>.sqlite</code> or <code>.sqlite3</code> file up to 100 MB. It's stored in your workspace and opened <strong>read-only</strong>: tables, relationships and live queries, never writes.<br /><br />Live Postgres, MySQL and Snowflake connections are coming later.</span></InfoTip>}>
            Database file
          </FieldLabel>
          <Dropzone accept=".db,.sqlite,.sqlite3" file={file} onFile={setFile} disabled={busy} hint=".db · .sqlite · .sqlite3, up to 100 MB" />
        </>
      ) : (
        <>
          <FieldLabel tip={<InfoTip label="About schema-only mode"><span className="ft-note">Paste <code>CREATE TABLE</code> statements when you don't want to upload real data. You get structure and relationships; live queries aren't available in this mode.</span></InfoTip>}>
            CREATE TABLE statements
            <label className="link-btn">
              load .sql file
              <input type="file" accept=".sql,.txt,.ddl" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) loadSqlFile(f); }} />
            </label>
          </FieldLabel>
          <textarea className="wide" rows={7} placeholder={'CREATE TABLE orders (\n  id INTEGER PRIMARY KEY,\n  customer_id INTEGER REFERENCES customers(id)\n);'} value={ddl} onChange={(e) => setDdl(e.target.value)} />
        </>
      )}

      <div className="connect-actions">
        <button className="primary" disabled={busy || (mode === 'upload' ? !file : !ddl.trim())} onClick={submit}>
          {busy ? <><span className="spinner inline" /> Indexing…</> : mode === 'upload' ? 'Upload & index →' : 'Connect schema →'}
        </button>
      </div>
    </div>
  );
}
