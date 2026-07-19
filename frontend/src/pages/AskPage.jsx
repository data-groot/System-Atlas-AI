import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAtlas } from '../context/AtlasContext.jsx';
import { Markdown, ConfidenceChip, EvidenceCard, TracePath, DataTable, ChartView, ErrorBox } from '../components/shared.jsx';

const SUGGESTIONS = [
  'Explain how the orders page gets its data',
  'Where is the displayed order status stored?',
  'Which tables are related to customers?',
  'Show monthly revenue and detect unusual months',
  'Explain the payment flow',
  'Trace the order total from the database to the frontend',
];

/**
 * Investigation mode — the expanded Ask Atlas experience. Shares its
 * conversation with the side panel, so expanding mid-conversation keeps
 * everything: tool calls, evidence, traces, charts.
 */
export default function AskPage() {
  const atlas = useAtlas();
  const [question, setQuestion] = useState('');
  const [params, setParams] = useSearchParams();
  const bootRef = useRef(false);

  useEffect(() => {
    const q = params.get('q');
    if (q && !bootRef.current) {
      bootRef.current = true;
      setParams({}, { replace: true });
      atlas.ask(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ask(q) {
    const query = (q ?? question).trim();
    if (!query || atlas.busy) return;
    setQuestion('');
    await atlas.ask(query);
  }

  async function saveReport(item) {
    await api.saveReport(item.question.slice(0, 80), item.answer + evidenceAppendix(item));
    alert('Saved to Reports.');
  }

  const turns = [...atlas.conversation].reverse(); // newest first

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="page-title">Ask Atlas — Investigation</h1>
        {atlas.context?.label && <span className="chip accent">context: {atlas.context.label}</span>}
        {atlas.conversation.length > 0 && (
          <button className="ghost" style={{ marginLeft: 'auto' }} onClick={atlas.clear}>Clear conversation</button>
        )}
      </div>
      <p className="page-sub">The full workspace conversation — tool calls, evidence, traces, and charts. The side panel shares this history.</p>

      <div className="ask-box">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && ask()}
          placeholder="e.g. Where does the order status displayed on the dashboard come from?"
          disabled={atlas.busy}
          autoFocus
        />
        <button className="primary" onClick={() => ask()} disabled={atlas.busy}>
          {atlas.busy ? 'Analyzing…' : 'Ask'}
        </button>
      </div>

      {turns.length === 0 && (
        <div className="suggestions">
          {SUGGESTIONS.map((s) => (
            <div key={s} className="suggestion" onClick={() => ask(s)}>{s}</div>
          ))}
        </div>
      )}

      {atlas.error && <ErrorBox error={atlas.error} />}
      {atlas.busy && <div className="loading"><span className="spinner" /> Inspecting sources, walking the knowledge graph…</div>}

      {turns.map((item, idx) => (
        <div className="card" key={turns.length - idx}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8 }}>
            {item.question}
            {item.askedAbout && <span className="chip kind" style={{ marginLeft: 8 }}>about {item.askedAbout}</span>}
          </div>
          <div className="answer-meta">
            <ConfidenceChip level={item.confidence} />
            <span className="chip kind">intent: {item.intent}</span>
            <span className="chip kind">{item.composedBy === 'atlas-engine' ? 'deterministic engine' : `composed by ${item.composedBy}`}</span>
            {item.orchestration?.filter((o) => o.agent !== 'verification').map((o, i) => (
              <span key={`o${i}`} className={`chip ${o.status === 'completed' ? 'verified' : 'unverified'}`}
                title={`${o.toolsCalled.join(', ') || 'no tools'} · ${o.durationMs}ms`}>
                {o.status === 'completed' ? '✓' : '✗'} {o.agent} agent
              </span>
            ))}
            {item.verification && (
              <span className={`chip ${item.verification.unsupportedClaims?.length ? 'partial' : 'verified'}`}
                title={item.verification.unsupportedClaims?.map((u) => `${u.claim} (${u.reason})`).join(' | ') || 'all claims checked against the index'}>
                {item.verification.verifiedClaims} claims verified
                {item.verification.unsupportedClaims?.length ? ` · ${item.verification.unsupportedClaims.length} removed` : ''}
              </span>
            )}
            {item.agentSteps?.map((s, i) => (
              <span key={i} className="chip accent" title={String(s.input).slice(0, 120)}>
                🛠 {s.agent ? `${s.agent} · ` : ''}{s.tool}
              </span>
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
