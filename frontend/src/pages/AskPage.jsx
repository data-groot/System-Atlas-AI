import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Markdown, ConfidenceChip, EvidenceCard, TracePath, DataTable, ChartView, ErrorBox } from '../components/shared.jsx';

const SUGGESTIONS = [
  'Explain how the orders page gets its data',
  'Where is the displayed order status stored?',
  'Which tables are related to customers?',
  'Show monthly revenue and detect unusual months',
  'Explain the payment flow',
  'Explain the authentication flow',
  'I joined the payments team — what should I understand first?',
  'Generate the system architecture',
  'Trace the order total from the database to the frontend',
];

export default function AskPage() {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [params, setParams] = useSearchParams();
  const bootRef = useRef(false);

  // Question handed off from the home hero (?q=...).
  useEffect(() => {
    const q = params.get('q');
    if (q && !bootRef.current) {
      bootRef.current = true;
      setParams({}, { replace: true });
      ask(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ask(q) {
    const query = (q ?? question).trim();
    if (!query || busy) return;
    setBusy(true);
    setError(null);
    setQuestion('');
    try {
      // history state is newest-first; send the last turns in chronological order.
      const priorTurns = [...history].reverse().slice(-6).map((h) => ({ question: h.question, answer: h.answer }));
      const result = await api.ask(query, priorTurns);
      setHistory((h) => [result, ...h]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveReport(item) {
    const title = item.question.slice(0, 80);
    await api.saveReport(title, item.answer + evidenceAppendix(item));
    alert('Saved to Reports.');
  }

  return (
    <>
      <h1 className="page-title">Ask Atlas</h1>
      <p className="page-sub">Natural-language questions over your repositories, database, and datasets — every answer is evidence-backed.</p>

      <div className="ask-box">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && ask()}
          placeholder="e.g. Where does the order status displayed on the dashboard come from?"
          disabled={busy}
          autoFocus
        />
        <button className="primary" onClick={() => ask()} disabled={busy}>
          {busy ? 'Analyzing…' : 'Ask'}
        </button>
      </div>

      {history.length === 0 && (
        <div className="suggestions">
          {SUGGESTIONS.map((s) => (
            <div key={s} className="suggestion" onClick={() => ask(s)}>{s}</div>
          ))}
        </div>
      )}

      {error && <ErrorBox error={error} />}
      {busy && <div className="loading">Inspecting sources, walking the knowledge graph…</div>}

      {history.map((item, idx) => (
        <div className="card" key={history.length - idx}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8 }}>{item.question}</div>
          <div className="answer-meta">
            <ConfidenceChip level={item.confidence} />
            <span className="chip kind">intent: {item.intent}</span>
            <span className="chip kind">{item.composedBy === 'atlas-engine' ? 'deterministic engine' : `composed by ${item.composedBy}`}</span>
            {item.agentSteps?.map((s, i) => (
              <span key={i} className="chip accent" title={String(s.input).slice(0, 120)}>🛠 {s.tool}</span>
            ))}
            <span style={{ flex: 1 }} />
            <button className="ghost" onClick={() => saveReport(item)}>Save as report</button>
          </div>

          <Markdown text={item.answer} />

          {item.chart && <div style={{ marginTop: 16 }}><ChartView spec={item.chart} /></div>}

          {item.sql && (
            <>
              <div className="section-label">Generated query (validated read-only)</div>
              <pre><code>{item.sql}</code></pre>
            </>
          )}

          {item.table && item.table.rows?.length > 0 && (
            <>
              <div className="section-label">Result rows</div>
              <DataTable columns={item.table.columns} rows={item.table.rows} max={15} />
            </>
          )}

          {item.trace && item.trace.length > 0 && (
            <>
              <div className="section-label">Cross-layer trace</div>
              <TracePath steps={item.trace[0]} />
              {item.trace.length > 1 && (
                <details>
                  <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12.5 }}>
                    {item.trace.length - 1} more verified path(s)
                  </summary>
                  {item.trace.slice(1).map((t, i) => (
                    <div key={i} style={{ marginTop: 14 }}><TracePath steps={t} /></div>
                  ))}
                </details>
              )}
            </>
          )}

          {item.evidence?.length > 0 && (
            <details open={!item.trace}>
              <summary className="section-label" style={{ cursor: 'pointer' }}>
                Evidence ({item.evidence.length})
              </summary>
              <div style={{ marginTop: 8 }}>
                {item.evidence.map((e, i) => <EvidenceCard key={i} e={e} />)}
              </div>
            </details>
          )}

          {item.followups?.length > 0 && (
            <div className="suggestions" style={{ marginTop: 14, marginBottom: 0 }}>
              {item.followups.map((f) => (
                <div key={f} className="suggestion" onClick={() => ask(f)}>{f}</div>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

function evidenceAppendix(item) {
  if (!item.evidence?.length) return '';
  return (
    '\n\n---\n**Evidence**\n' +
    item.evidence.map((e) => `- ${e.label} — \`${e.file}${e.line ? `:${e.line}` : ''}\``).join('\n')
  );
}
