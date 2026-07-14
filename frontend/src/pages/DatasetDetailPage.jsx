import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, DataTable, ChartView, Markdown } from '../components/shared.jsx';

const SUGGESTIONS = [
  'Summarize this dataset',
  'Show the distribution of the first column',
  'Are there outliers?',
  'Which columns look correlated?',
];

export default function DatasetDetailPage() {
  const { id } = useParams();
  const [dataset, setDataset] = useState(null);
  const [error, setError] = useState(null);
  const [question, setQuestion] = useState('');
  const [chat, setChat] = useState([]); // newest first
  const [busy, setBusy] = useState(false);
  const [sql, setSql] = useState("SELECT status, COUNT(*) AS orders, ROUND(SUM(total_amount),2) AS total\nFROM orders GROUP BY status ORDER BY total DESC");
  const [sqlResult, setSqlResult] = useState(null);
  const [sqlError, setSqlError] = useState(null);

  useEffect(() => {
    api.datasets()
      .then((all) => {
        const found = all.find((d) => d.id === decodeURIComponent(id));
        if (!found) throw new Error('Dataset not found.');
        setDataset(found);
      })
      .catch(setError);
  }, [id]);

  async function ask(q) {
    const query = (q ?? question).trim();
    if (!query || busy || !dataset) return;
    setBusy(true);
    setError(null);
    setQuestion('');
    try {
      const priorTurns = [...chat].reverse().slice(-6).map((c) => ({ question: c.question, answer: c.answer }));
      const result = await api.analyzeDataset(dataset.id, query, priorTurns);
      setChat((c) => [{ question: query, ...result }, ...c]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runSql() {
    setSqlError(null);
    try {
      setSqlResult(await api.query(sql));
    } catch (err) {
      setSqlResult(null);
      setSqlError(err.message);
    }
  }

  if (error && !dataset) return <><Link className="back-link" to="/data">← All datasets</Link><ErrorBox error={error} /></>;
  if (!dataset) return <Loading />;

  return (
    <>
      <Link className="back-link" to="/data">← All datasets</Link>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="page-title">{dataset.name}</h1>
        <span className="chip kind">{dataset.rowCount.toLocaleString()} rows</span>
        <span className="chip kind">{dataset.columns.length} columns</span>
      </div>
      <p className="page-sub">Profiled automatically — chat below, every number computed exactly over all rows.</p>

      <div className="card stagger">
        <h3>Ask the data</h3>
        <div className="ask-box" style={{ marginBottom: 10 }}>
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask()}
            placeholder="e.g. What is the average of the first column? Are there outliers?"
            autoFocus
          />
          <button className="primary" onClick={() => ask()} disabled={busy}>{busy ? 'Thinking…' : 'Ask'}</button>
        </div>
        {error && <ErrorBox error={error} />}
        {chat.length === 0 && (
          <div className="suggestions" style={{ marginBottom: 0 }}>
            {SUGGESTIONS.map((s) => (
              <div key={s} className="suggestion" onClick={() => ask(s)}>{s}</div>
            ))}
          </div>
        )}
        {chat.map((item, idx) => (
          <div key={chat.length - idx} className={idx === 0 ? 'pop-in' : ''}
               style={{ borderTop: idx === 0 && chat.length === 1 ? 'none' : '1px solid var(--border)', paddingTop: 14, marginBottom: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>{item.question}</div>
            <div className="answer-meta">
              <span className="chip kind">{item.composedBy === 'atlas-engine' ? 'deterministic engine' : `composed by ${item.composedBy}`}</span>
            </div>
            <Markdown text={item.answer} />
            {item.chart && <div style={{ marginTop: 12 }}><ChartView spec={item.chart} /></div>}
            {item.table?.rows?.length > 0 && (
              <details style={{ marginTop: 10 }}>
                <summary style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>
                  Underlying numbers ({item.table.rows.length} rows)
                </summary>
                <div style={{ marginTop: 8 }}>
                  <DataTable columns={item.table.columns} rows={item.table.rows} max={30} />
                </div>
              </details>
            )}
          </div>
        ))}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Column profile</h3>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Column</th><th>Type</th><th>Stats</th></tr></thead>
              <tbody>
                {dataset.columns.map((c) => (
                  <tr key={c.name}>
                    <td className="mono" style={{ background: 'none' }}>{c.name}</td>
                    <td>{c.type}</td>
                    <td style={{ fontSize: 12 }}>
                      {c.stats
                        ? `μ ${c.stats.mean?.toLocaleString()} · σ ${c.stats.std?.toLocaleString?.() ?? '—'} · [${c.stats.min?.toLocaleString()} … ${c.stats.max?.toLocaleString()}]`
                        : c.values
                          ? c.values.join(', ')
                          : `${c.distinctCount} distinct`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>Preview</h3>
          <DataTable columns={dataset.columns.map((c) => c.name)} rows={dataset.preview} max={8} />
        </div>
      </div>

      <details className="card">
        <summary style={{ fontWeight: 700, fontSize: 14 }}>
          SQL workbench <span className="chip verified" style={{ marginLeft: 8 }}>read-only enforced</span>
          <span style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: 12, marginLeft: 8 }}>— queries the connected database, not this CSV</span>
        </summary>
        <div style={{ marginTop: 12 }}>
          <textarea rows={4} style={{ width: '100%' }} value={sql} onChange={(e) => setSql(e.target.value)} />
          <div style={{ marginTop: 8 }}>
            <button className="primary" onClick={runSql}>Run query</button>
            <span style={{ color: 'var(--text-muted)', fontSize: 12, marginLeft: 10 }}>
              Single SELECT only — mutations and schema changes are rejected before execution.
            </span>
          </div>
          {sqlError && <div style={{ marginTop: 10 }}><ErrorBox error={sqlError} /></div>}
          {sqlResult && (
            <div style={{ marginTop: 12 }} className="fade-in">
              <DataTable columns={sqlResult.columns} rows={sqlResult.rows} max={40} />
            </div>
          )}
        </div>
      </details>
    </>
  );
}
