import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, DataTable, EmptyState } from '../components/shared.jsx';
import ErDiagram from '../components/ErDiagram.jsx';
import FindingsList from '../components/FindingsList.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

const TABS = ['overview', 'schema', 'relationships', 'usage', 'sql', 'findings'];
const TAB_LABELS = {
  overview: 'Overview', schema: 'Schema', relationships: 'Relationships',
  usage: 'Usage', sql: 'SQL Workbench', findings: 'Findings',
};

/** Dedicated workspace for the connected database. */
export default function DatabaseWorkspace() {
  const { tab = 'overview' } = useParams();
  const [schema, setSchema] = useState(null);
  const [flows, setFlows] = useState(null);
  const [findings, setFindings] = useState(null);
  const [dbMeta, setDbMeta] = useState(null);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const atlas = useAtlas();

  useEffect(() => {
    Promise.all([api.schema(), api.flows(), api.findings('database'), api.workspace()])
      .then(([s, f, fi, w]) => { setSchema(s); setFlows(f); setFindings(fi); setDbMeta(w.sources.database); })
      .catch(setError);
  }, []);

  useEffect(() => {
    atlas.setContext({
      scope: 'database',
      label: selected ? `table ${selected}` : 'the connected database',
      detail: `${TAB_LABELS[tab]} tab`,
      suggestions: selected
        ? [`What is the purpose of the ${selected} table?`, `Who reads and writes ${selected}?`, `Does ${selected} contain sensitive columns?`]
        : ['Explain the relationships between these tables', 'Which tables are related to customers?', 'Which table is most used by code?'],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selected]);

  // table → endpoints map, derived from flow data-access paths.
  const tableEndpoints = useMemo(() => {
    if (!flows) return new Map();
    const map = new Map();
    for (const f of flows) {
      for (const path of f.dataAccess) {
        const table = path[path.length - 1]?.node.label;
        if (!table) continue;
        if (!map.has(table)) map.set(table, { endpoints: new Set(), components: new Set() });
        map.get(table).endpoints.add(f.title);
        const comp = f.consumers[0]?.[0]?.node.label;
        if (comp) map.get(table).components.add(comp);
      }
    }
    return map;
  }, [flows]);

  if (error) return <><Link className="back-link" to="/">← Overview</Link><ErrorBox error={error} /></>;
  if (!schema || !flows || !findings || !dbMeta) return <Loading />;

  if (dbMeta.active === 'none') {
    return (
      <>
        <Link className="back-link" to="/">← Overview</Link>
        <EmptyState glyph="⛁" title="No database connected">
          Connect one from the workspace page — upload a SQLite file for live read-only queries,
          or paste CREATE TABLE statements for structure-only analysis.
          <div style={{ marginTop: 14 }}>
            <button className="primary" onClick={() => navigate('/')}>Go to workspace</button>
          </div>
        </EmptyState>
      </>
    );
  }

  const table = schema.tables.find((t) => t.name === selected);

  return (
    <>
      <Link className="back-link" to="/">← Overview</Link>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="page-title">{dbMeta.label.split(' (')[0]}</h1>
        <span className="chip kind">{dbMeta.active === 'ddl' ? 'schema-only' : 'SQLite'}</span>
        <span className="chip verified">read-only</span>
        <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
          {schema.tables.length} tables · {schema.relationships.length} relationships
        </span>
        <span style={{ flex: 1 }} />
        <button className="ghost" onClick={() => navigate('/cross/architecture')}>View connections across workspace →</button>
      </div>

      <div className="tabs" style={{ marginTop: 14 }}>
        {TABS.map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => navigate(`/sources/database/${t}`)}>
            {TAB_LABELS[t]}{t === 'findings' && findings.length > 0 ? ` (${findings.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab schema={schema} dbMeta={dbMeta} tableEndpoints={tableEndpoints} setSelected={(n) => { setSelected(n); navigate('/sources/database/schema'); }} />}

      {tab === 'schema' && (
        <div className="fade-in split">
          <div className="list-pane card" style={{ padding: 10 }}>
            <div className="list-group" style={{ paddingTop: 4 }}>Tables</div>
            {schema.tables.map((t) => (
              <div key={t.name} className={`list-item ${selected === t.name ? 'active' : ''}`} onClick={() => setSelected(selected === t.name ? null : t.name)}>
                <div className="li-title">{t.name}</div>
                <div className="li-sub">{t.columns.length} columns{t.foreignKeys.length ? ` · → ${t.foreignKeys.map((f) => f.refTable).join(', ')}` : ''}</div>
              </div>
            ))}
          </div>
          <div>
            {table ? <TableDetail table={table} tableEndpoints={tableEndpoints} setSelected={setSelected} atlas={atlas} /> : (
              <div className="empty"><div className="glyph">⛁</div>Select a table to explore its columns, keys, and code references.</div>
            )}
          </div>
        </div>
      )}

      {tab === 'relationships' && (
        <div className="fade-in">
          <div className="card" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <input placeholder="Find a table…" style={{ width: 260 }}
              onChange={(e) => {
                const q = e.target.value.toLowerCase();
                const hit = q ? schema.tables.find((t) => t.name.toLowerCase().includes(q)) : null;
                setSelected(hit ? hit.name : null);
              }} />
            <span style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>
              Click a table to isolate its relationships; arrows point from the referencing table.
            </span>
          </div>
          <div className="card">
            <ErDiagram schema={schema} selected={selected} onSelect={setSelected} />
          </div>
        </div>
      )}

      {tab === 'usage' && (
        <div className="fade-in grid cols-2">
          {schema.tables.map((t) => {
            const linked = tableEndpoints.get(t.name);
            return (
              <div className="card" key={t.name}>
                <h3><span className="tile-icon db" style={{ width: 26, height: 26, fontSize: 13 }}>⛁</span> {t.name}</h3>
                {t.usage.length > 0 ? t.usage.map((u, i) => (
                  <div key={i} style={{ fontSize: 12.6, marginBottom: 4 }}>
                    <code>{u.fn}</code> <span className={`chip ${u.type === 'writes' ? 'partial' : 'kind'}`} style={{ fontSize: 10 }}>{u.type}</span>
                    <span style={{ color: 'var(--text-muted)' }}> — {u.file}:{u.line}</span>
                  </div>
                )) : <div style={{ color: 'var(--text-muted)', fontSize: 12.6 }}>No code references.</div>}
                {linked && (
                  <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {[...linked.endpoints].map((e) => <span key={e} className="chip accent">{e}</span>)}
                    {[...linked.components].map((c) => <span key={c} className="chip kind">◈ {c}</span>)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'sql' && <SqlWorkbench liveQueries={dbMeta.liveQueries} />}

      {tab === 'findings' && <div className="fade-in"><FindingsList findings={findings} /></div>}
    </>
  );
}

function OverviewTab({ schema, dbMeta, tableEndpoints, setSelected }) {
  const mostUsed = schema.tables
    .map((t) => ({ t, refs: t.usage.length + (tableEndpoints.get(t.name)?.endpoints.size || 0) }))
    .sort((a, b) => b.refs - a.refs)
    .slice(0, 4);
  const connectedRepos = [...new Set(schema.tables.flatMap((t) => t.usage.map((u) => u.file.split('/')[0])))];

  return (
    <div className="fade-in">
      <div className="catalog-facts" style={{ marginBottom: 14 }}>
        <Fact label="tables" value={schema.tables.length} />
        <Fact label="columns" value={schema.tables.reduce((n, t) => n + t.columns.length, 0)} />
        <Fact label="foreign keys" value={schema.relationships.length} />
        <Fact label="connected repos" value={connectedRepos.length} />
      </div>
      <div className="grid cols-2">
        <div className="card">
          <h3>Most-used tables</h3>
          {mostUsed.map(({ t, refs }) => (
            <div key={t.name} className="list-item" onClick={() => setSelected(t.name)}>
              <div className="li-title">{t.name}</div>
              <div className="li-sub">{refs} code/endpoint references · {t.columns.length} columns</div>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>Connected repositories</h3>
          {connectedRepos.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No indexed code touches this database.</div>}
          {connectedRepos.map((r) => (
            <div key={r} style={{ fontSize: 13, marginBottom: 5 }}>
              <Link to={`/sources/repo/${encodeURIComponent(r)}/data-usage`}>⌥ {r} — view its data usage →</Link>
            </div>
          ))}
          <div style={{ marginTop: 10, color: 'var(--text-muted)', fontSize: 12.3 }}>
            {dbMeta.liveQueries ? 'Live read-only queries enabled through the SQL safety gate.' : 'Schema-only source — live queries unavailable.'}
          </div>
        </div>
      </div>
    </div>
  );
}

function TableDetail({ table, tableEndpoints, setSelected, atlas }) {
  const linked = tableEndpoints.get(table.name);
  return (
    <div className="card slide-in" key={table.name}>
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <code>{table.name}</code>
        <span style={{ flex: 1 }} />
        <button className="ghost" style={{ fontSize: 11.5 }} onClick={() => atlas.openWith(null, `What is the purpose of the ${table.name} table and who uses it?`)}>
          Explain purpose
        </button>
        <button className="ghost" style={{ fontSize: 11.5 }} onClick={() => atlas.openWith(null, `List everything that reads or writes the ${table.name} table, with file locations.`)}>
          Show all consumers
        </button>
      </h3>
      <div className="grid cols-2">
        <div>
          <div className="section-label" style={{ marginTop: 4 }}>Columns</div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Name</th><th>Type</th><th>Constraints</th></tr></thead>
              <tbody>
                {table.columns.map((c) => (
                  <tr key={c.name}>
                    <td className="mono" style={{ background: 'none' }}>{c.name}</td>
                    <td>{c.type}</td>
                    <td style={{ fontSize: 12 }}>
                      {[c.primaryKey && 'PK', c.notNull && 'NOT NULL', c.unique && 'UNIQUE', c.enumValues && `∈ {${c.enumValues.join(', ')}}`].filter(Boolean).join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <div className="section-label" style={{ marginTop: 4 }}>Relationships</div>
          {table.related.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No foreign-key relationships.</div>}
          {table.related.map((r) => (
            <div key={r.table + r.via} style={{ fontSize: 12.8, marginBottom: 5 }}>
              {r.direction} <a style={{ cursor: 'pointer' }} onClick={() => setSelected(r.table)}><code>{r.table}</code></a>
              <span className="mono" style={{ background: 'none', color: 'var(--text-muted)' }}> ON {r.via}</span>
            </div>
          ))}
          <div className="section-label">Used in code</div>
          {table.usage.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No code references found.</div>}
          {table.usage.map((u, i) => (
            <div key={i} style={{ fontSize: 12.8, marginBottom: 5 }}>
              <code>{u.fn}</code> <span className={`chip ${u.type === 'writes' ? 'partial' : 'kind'}`} style={{ fontSize: 10 }}>{u.type}</span>
              <span style={{ color: 'var(--text-muted)' }}> — {u.file}:{u.line}</span>
            </div>
          ))}
          {linked && linked.endpoints.size > 0 && (
            <>
              <div className="section-label">Endpoints touching this table</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[...linked.endpoints].map((e) => <span key={e} className="chip accent">{e}</span>)}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SqlWorkbench({ liveQueries }) {
  const [sql, setSql] = useState("SELECT status, COUNT(*) AS orders, ROUND(SUM(total_amount),2) AS total\nFROM orders GROUP BY status ORDER BY total DESC");
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  async function run() {
    setError(null);
    try {
      setResult(await api.query(sql));
    } catch (err) {
      setResult(null);
      setError(err.message);
    }
  }

  return (
    <div className="fade-in card">
      <h3>SQL Workbench <span className="chip verified" style={{ marginLeft: 8 }}>read-only enforced</span></h3>
      {!liveQueries && (
        <div className="error-box" style={{ marginBottom: 10 }}>
          The connected source is schema-only (DDL) — live queries are unavailable.
        </div>
      )}
      <textarea rows={4} style={{ width: '100%' }} value={sql} onChange={(e) => setSql(e.target.value)} />
      <div style={{ marginTop: 8 }}>
        <button className="primary" onClick={run} disabled={!liveQueries}>Run query</button>
        <span style={{ color: 'var(--text-muted)', fontSize: 12, marginLeft: 10 }}>
          Single SELECT only — mutations and schema changes are rejected before execution.
        </span>
      </div>
      {error && <div style={{ marginTop: 10 }}><ErrorBox error={error} /></div>}
      {result && (
        <div style={{ marginTop: 12 }} className="fade-in">
          <DataTable columns={result.columns} rows={result.rows} max={40} />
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
