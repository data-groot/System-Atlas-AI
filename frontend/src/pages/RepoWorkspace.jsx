import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';
import ArchitectureFlow from '../components/flow/ArchitectureFlow.jsx';
import FlowExplorer from '../components/FlowExplorer.jsx';
import FindingsList from '../components/FindingsList.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

const TABS = ['overview', 'architecture', 'flows', 'code', 'data-usage', 'findings'];
const TAB_LABELS = {
  overview: 'Overview', architecture: 'Architecture', flows: 'Request Flows',
  code: 'Code', 'data-usage': 'Data Usage', findings: 'Findings',
};

/** Dedicated workspace for one repository. */
export default function RepoWorkspace() {
  const { name, tab = 'overview' } = useParams();
  const repoName = decodeURIComponent(name);
  const [repo, setRepo] = useState(null);
  const [graph, setGraph] = useState(null);
  const [findings, setFindings] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const atlas = useAtlas();

  useEffect(() => {
    Promise.all([api.repos(), api.graph(), api.findings(`repo:${repoName}`)])
      .then(([repos, g, f]) => {
        const found = repos.find((r) => r.name === repoName);
        if (!found) throw new Error(`Repository "${repoName}" not found in the index.`);
        setRepo(found);
        setGraph(g);
        setFindings(f);
      })
      .catch(setError);
  }, [repoName]);

  useEffect(() => {
    if (!repo) return;
    atlas.setContext({
      scope: `repo:${repo.name}`,
      label: repo.name,
      detail: `${repo.kind} repository · ${TAB_LABELS[tab]} tab`,
      suggestions: [
        `What does ${repo.name} do?`,
        `Which files should a new developer read first in ${repo.name}?`,
        repo.kind === 'backend' ? `Which database tables does ${repo.name} touch?` : `Which endpoints does ${repo.name} call?`,
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, tab]);

  if (error) return <><Link className="back-link" to="/">← Overview</Link><ErrorBox error={error} /></>;
  if (!repo || !graph || !findings) return <Loading />;

  return (
    <>
      <Link className="back-link" to="/">← Overview</Link>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="page-title">{repo.name}</h1>
        <span className="chip kind">{repo.kind}</span>
        <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
          {repo.stack.join(' · ')}{repo.stack.length ? ' · ' : ''}{repo.files.length} files · indexed successfully
        </span>
        <span style={{ flex: 1 }} />
        <button className="ghost" onClick={() => navigate('/cross/architecture')}>View connections across workspace →</button>
      </div>

      <div className="tabs" style={{ marginTop: 14 }}>
        {TABS.map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`}
            onClick={() => navigate(`/sources/repo/${encodeURIComponent(repo.name)}/${t}`)}>
            {TAB_LABELS[t]}{t === 'findings' && findings.length > 0 ? ` (${findings.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab repo={repo} graph={graph} findings={findings} navigate={navigate} />}
      {tab === 'architecture' && (
        <div className="fade-in">
          <p className="page-sub" style={{ marginBottom: 12 }}>
            {repo.kind === 'frontend'
              ? 'Pages → components → API functions → the endpoints they call.'
              : 'Endpoints → tools → repository functions → the tables they touch.'}
          </p>
          <ArchitectureFlow initialScope={repo.name} />
        </div>
      )}
      {tab === 'flows' && <div className="fade-in"><FlowExplorer repoFilter={repo.name} /></div>}
      {tab === 'code' && <CodeTab repo={repo} />}
      {tab === 'data-usage' && <DataUsageTab repo={repo} graph={graph} />}
      {tab === 'findings' && (
        <div className="fade-in">
          <FindingsList findings={findings} />
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ overview

function OverviewTab({ repo, graph, findings, navigate }) {
  const endpoints = repo.endpoints || [];
  const services = repo.files.filter((f) => /services\//.test(f.path));
  const repositories = repo.files.filter((f) => /repositor/.test(f.path));
  const components = repo.files.filter((f) => f.isComponent);

  const tablesTouched = useMemo(() => {
    const mine = new Set(graph.nodes.filter((n) => n.repo === repo.name).map((n) => n.id));
    const tables = new Set();
    for (const e of graph.edges) {
      if (mine.has(e.from) && e.to.startsWith('table:') && (e.type === 'reads' || e.type === 'writes')) {
        tables.add(e.to.slice(6));
      }
    }
    return [...tables];
  }, [graph, repo.name]);

  const mostConnected = useMemo(() => {
    const degree = new Map();
    for (const e of graph.edges) {
      degree.set(e.from, (degree.get(e.from) || 0) + 1);
      degree.set(e.to, (degree.get(e.to) || 0) + 1);
    }
    return graph.nodes
      .filter((n) => n.repo === repo.name && n.file)
      .map((n) => ({ n, d: degree.get(n.id) || 0 }))
      .sort((a, b) => b.d - a.d)
      .slice(0, 4);
  }, [graph, repo.name]);

  const serious = findings.filter((f) => f.severity !== 'info');

  const synopsis = repo.kind === 'backend'
    ? `${repo.name} is a ${repo.stack.join(' + ') || 'backend'} service exposing ${endpoints.length} endpoint(s)` +
      (tablesTouched.length ? `, backed by ${tablesTouched.length} database table(s) (${tablesTouched.join(', ')})` : '') + '.'
    : repo.kind === 'frontend'
      ? `${repo.name} is a ${repo.stack.join(' + ') || 'frontend'} application with ${components.length} component(s), calling ${(repo.apiClientFunctions || []).length} backend endpoint(s).`
      : `${repo.name} contains ${repo.files.length} indexed source file(s).`;

  return (
    <div className="fade-in">
      <div className="card"><p style={{ margin: 0, color: 'var(--text-secondary)' }}>{synopsis}</p></div>

      <div className="catalog-facts" style={{ marginBottom: 14 }}>
        {endpoints.length > 0 && <Fact label="routes" value={endpoints.length} />}
        {services.length > 0 && <Fact label="tool modules" value={services.length} />}
        {repositories.length > 0 && <Fact label="repository modules" value={repositories.length} />}
        {components.length > 0 && <Fact label="components" value={components.length} />}
        {tablesTouched.length > 0 && <Fact label="tables used" value={tablesTouched.length} />}
        {(repo.envVars || []).length > 0 && <Fact label="env vars" value={repo.envVars.length} />}
        {serious.length > 0 && <Fact label="findings to review" value={serious.length} />}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Key files to understand first</h3>
          {repo.entryPoints.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No entry points detected.</div>}
          {repo.entryPoints.map((e) => (
            <div key={e.path} style={{ fontSize: 12.8, marginBottom: 6 }}>
              <a style={{ cursor: 'pointer' }} className="mono"
                onClick={() => navigate(`/sources/repo/${encodeURIComponent(repo.name)}/code?file=${encodeURIComponent(e.path)}`)}>
                {e.path}
              </a>
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{e.reason}</div>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>Most connected modules</h3>
          {mostConnected.map(({ n, d }) => (
            <div key={n.id} style={{ fontSize: 12.8, marginBottom: 6 }}>
              <code>{n.label}</code>
              <span style={{ color: 'var(--text-muted)' }}> — {d} graph links · {n.file.split('/').slice(1).join('/')}</span>
            </div>
          ))}
          {mostConnected.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No graph nodes for this repository.</div>}
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Stack & dependencies</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {repo.stack.map((s) => <span key={s} className="chip accent">{s}</span>)}
            {repo.stack.length === 0 && <span style={{ color: 'var(--text-muted)' }}>Not detected</span>}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            {repo.dependencies.length ? repo.dependencies.join(', ') : 'No dependency manifest found.'}
          </div>
        </div>
        <div className="card">
          <h3>Environment variables</h3>
          {(repo.envVars || []).length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>None detected.</div>}
          {(repo.envVars || []).map((v) => (
            <div key={v.name} style={{ fontSize: 12.8, marginBottom: 5 }}>
              <code>{v.name}</code>
              <span style={{ color: 'var(--text-muted)' }}> — {v.usages.map((u) => `${u.file}:${u.line}`).join(', ')}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------- code

function CodeTab({ repo }) {
  const [params] = useSearchParams();
  const [openFile, setOpenFile] = useState(null);
  const [fileFilter, setFileFilter] = useState('');
  const [fileError, setFileError] = useState(null);

  useEffect(() => {
    const preselect = params.get('file');
    if (preselect) showFile(preselect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function showFile(path) {
    try {
      setFileError(null);
      setOpenFile(await api.file(repo.name, path));
    } catch (err) {
      setFileError(err.message);
    }
  }

  const filtered = repo.files.filter((f) => !fileFilter || f.path.toLowerCase().includes(fileFilter.toLowerCase()));

  return (
    <div className="fade-in split">
      <div className="list-pane card" style={{ padding: 10 }}>
        <input style={{ width: '100%', marginBottom: 8 }} placeholder={`Filter ${repo.files.length} files…`}
          value={fileFilter} onChange={(e) => setFileFilter(e.target.value)} />
        {filtered.map((f) => (
          <div key={f.path} className={`list-item ${openFile?.path === f.path ? 'active' : ''}`} onClick={() => showFile(f.path)}>
            <div className="li-title">{f.path}</div>
            <div className="li-sub">{f.loc} loc{f.isComponent ? ' · component' : ''}{f.sqlCount ? ` · ${f.sqlCount} SQL` : ''}</div>
          </div>
        ))}
      </div>
      <div>
        {fileError && <ErrorBox error={fileError} />}
        {openFile ? (
          <div className="card slide-in" key={openFile.path}>
            <h3 className="mono" style={{ background: 'none' }}>{openFile.path}</h3>
            <pre style={{ maxHeight: '65vh', overflowY: 'auto' }}><code>{openFile.source}</code></pre>
          </div>
        ) : (
          <div className="empty"><div className="glyph">⌘</div>Select a file to view its source.</div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- data usage

function DataUsageTab({ repo, graph }) {
  const isBackend = repo.kind === 'backend';

  const tableUsage = useMemo(() => {
    if (!isBackend) return [];
    const mine = new Map(graph.nodes.filter((n) => n.repo === repo.name).map((n) => [n.id, n]));
    const byTable = new Map();
    for (const e of graph.edges) {
      if (!mine.has(e.from)) continue;
      const isTable = e.to.startsWith('table:');
      const isColumn = e.to.startsWith('column:');
      if (!isTable && !isColumn) continue;
      const table = isTable ? e.to.slice(6) : e.to.slice(7).split('.')[0];
      if (!byTable.has(table)) byTable.set(table, { reads: new Set(), writes: new Set(), columns: new Set() });
      const entry = byTable.get(table);
      const fnLabel = mine.get(e.from).label;
      (e.type === 'writes' ? entry.writes : entry.reads).add(fnLabel);
      if (isColumn) entry.columns.add(e.to.slice(7));
    }
    return [...byTable.entries()];
  }, [graph, repo.name, isBackend]);

  const sqlStatements = useMemo(
    () => repo.files.flatMap((f) => (f.sql || []).map((s) => ({ ...s, file: f.path }))),
    [repo]
  );

  const apiUsage = useMemo(() => {
    if (isBackend) return [];
    return (repo.apiClientFunctions || []).map((fn) => {
      const fnId = `apiFunction:${repo.name}/${fn.file}#${fn.name}`;
      const callers = graph.edges
        .filter((e) => e.to === fnId && e.type === 'calls')
        .map((e) => graph.nodes.find((n) => n.id === e.from)?.label)
        .filter(Boolean);
      return { ...fn, callers };
    });
  }, [graph, repo, isBackend]);

  return (
    <div className="fade-in">
      {isBackend ? (
        <>
          <div className="grid cols-2">
            {tableUsage.map(([table, u]) => (
              <div className="card" key={table}>
                <h3><span className="tile-icon db" style={{ width: 26, height: 26, fontSize: 13 }}>⛁</span> {table}</h3>
                {u.reads.size > 0 && <div style={{ fontSize: 12.8, marginBottom: 4 }}><span className="chip kind">reads</span> {[...u.reads].join(', ')}</div>}
                {u.writes.size > 0 && <div style={{ fontSize: 12.8, marginBottom: 4 }}><span className="chip partial">writes</span> {[...u.writes].join(', ')}</div>}
                {u.columns.size > 0 && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                    columns: {[...u.columns].map((c) => c.split('.')[1]).join(', ')}
                  </div>
                )}
              </div>
            ))}
            {tableUsage.length === 0 && <div className="card" style={{ color: 'var(--text-muted)' }}>No verified table access from this repository.</div>}
          </div>
          <div className="card">
            <h3>SQL statements ({sqlStatements.length})</h3>
            {sqlStatements.map((s, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <div className="mono" style={{ background: 'none', fontSize: 11.5, color: 'var(--text-muted)' }}>{s.file}:{s.line} · {s.operation}</div>
                <pre style={{ margin: '4px 0 0' }}><code>{s.statement}</code></pre>
              </div>
            ))}
            {sqlStatements.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No embedded SQL detected.</div>}
          </div>
        </>
      ) : (
        <div className="grid cols-2">
          {apiUsage.map((fn) => (
            <div className="card" key={fn.name}>
              <h3><code>{fn.name}()</code></h3>
              <div style={{ fontSize: 12.8, marginBottom: 6 }}>
                <span className="chip accent">{fn.method} {fn.rawPath}</span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                {fn.callers.length ? `Used by: ${fn.callers.join(', ')}` : 'No indexed component calls this function.'}
              </div>
            </div>
          ))}
          {apiUsage.length === 0 && <div className="card" style={{ color: 'var(--text-muted)' }}>No API client functions detected.</div>}
        </div>
      )}
    </div>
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
