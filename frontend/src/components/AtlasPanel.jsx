import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAtlas } from '../context/AtlasContext.jsx';
import { Markdown, ErrorBox } from './shared.jsx';
import { api } from '../api.js';

const DEFAULT_SUGGESTIONS = [
  'What does this workspace contain?',
  'Trace the order total from the database to the frontend',
  'Which tables are related to customers?',
];

/**
 * The context-aware Ask Atlas side panel. Docked right, always aware of what
 * the user is looking at; "Expand" opens the full investigation page with the
 * same conversation.
 */
export default function AtlasPanel() {
  const atlas = useAtlas();
  const navigate = useNavigate();
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [atlas.conversation.length, atlas.busy, atlas.open]);

  if (!atlas.open) return null;

  const suggestions = atlas.context?.suggestions?.length ? atlas.context.suggestions : DEFAULT_SUGGESTIONS;

  async function submit() {
    const q = atlas.draft.trim();
    if (!q || atlas.busy) return;
    atlas.setDraft('');
    await atlas.ask(q);
  }

  return (
    <aside className="atlas-panel slide-in">
      <div className="atlas-head">
        <div style={{ minWidth: 0 }}>
          <div className="atlas-title">✦ Ask Atlas</div>
          <div className="atlas-context" title={atlas.context?.detail || ''}>
            {atlas.context?.label ? <>about <strong>{atlas.context.label}</strong></> : 'about the whole workspace'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="ghost" title="Open investigation mode" onClick={() => { navigate('/ask'); }}>⤢ Expand</button>
          <button className="ghost" onClick={() => atlas.setOpen(false)}>×</button>
        </div>
      </div>

      <div className="atlas-scroll" ref={scrollRef}>
        {atlas.conversation.length === 0 && !atlas.busy && (
          <div className="atlas-empty">
            <div style={{ marginBottom: 10, color: 'var(--text-muted)', fontSize: 12.5 }}>
              Grounded in the indexed evidence of every connected source. Try:
            </div>
            {suggestions.map((s) => (
              <div key={s} className="suggestion" style={{ display: 'block', marginBottom: 6 }} onClick={() => atlas.ask(s)}>{s}</div>
            ))}
          </div>
        )}

        {atlas.conversation.map((t, i) => (
          <div key={i} className="atlas-turn">
            <div className="atlas-q">
              {t.question}
              {t.askedAbout && <span className="chip kind" style={{ marginLeft: 6 }}>{t.askedAbout}</span>}
            </div>
            <div className="atlas-a">
              <Markdown text={t.answer} />
              {t.orchestration && (
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
                  {t.orchestration.filter((o) => o.agent !== 'verification').map((o, j) => (
                    <span key={j} className={`chip ${o.status === 'completed' ? 'verified' : 'unverified'}`}
                      title={`${o.toolsCalled.join(', ') || 'no tools'} · ${o.durationMs}ms`}>
                      {o.status === 'completed' ? '✓' : '✗'} {o.agent} agent
                    </span>
                  ))}
                  {t.verification && (
                    <span className={`chip ${t.verification.unsupportedClaims?.length ? 'partial' : 'verified'}`}
                      title={t.verification.unsupportedClaims?.map((u) => u.claim).join(' | ') || ''}>
                      {t.verification.verifiedClaims} claims verified
                      {t.verification.unsupportedClaims?.length ? ` · ${t.verification.unsupportedClaims.length} removed` : ''}
                    </span>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
                {t.agentSteps?.map((s, j) => (
                  <span key={j} className="chip accent" title={String(s.input).slice(0, 120)}>
                    🛠 {s.agent ? `${s.agent} · ` : ''}{s.tool}
                  </span>
                ))}
                <span style={{ flex: 1 }} />
                <button className="ghost" style={{ fontSize: 11, padding: '3px 9px' }}
                  onClick={() => api.saveReport(t.question, t.answer).then(() => atlas.setError(null)).catch((e) => atlas.setError(e.message))}>
                  Save
                </button>
              </div>
            </div>
          </div>
        ))}

        {atlas.busy && <div className="loading" style={{ padding: '8px 0' }}><span className="spinner" /> Analyzing…</div>}
        {atlas.error && <ErrorBox error={atlas.error} />}
      </div>

      <div className="atlas-input">
        <input
          placeholder={atlas.context?.label ? `Ask about ${atlas.context.label}…` : 'Ask about your workspace…'}
          value={atlas.draft}
          onChange={(e) => atlas.setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <button className="primary" disabled={atlas.busy} onClick={submit}>→</button>
      </div>
    </aside>
  );
}
