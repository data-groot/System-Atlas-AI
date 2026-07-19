import { EmptyState } from './shared.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

const SEVERITY_CHIP = { serious: 'unverified', warning: 'partial', info: 'kind' };

/** Deterministic detected findings — facts from static analysis, not AI advice. */
export default function FindingsList({ findings }) {
  const atlas = useAtlas();

  if (!findings.length) {
    return (
      <EmptyState glyph="✓" title="No findings">
        Static analysis found nothing to flag for this source.
      </EmptyState>
    );
  }

  return (
    <>
      <p className="page-sub" style={{ marginBottom: 12 }}>
        Detected by static analysis over the knowledge graph — every finding is a verifiable fact, not an AI recommendation.
      </p>
      {findings.map((f, i) => (
        <div className="card" key={i} style={{ padding: '13px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={`chip ${SEVERITY_CHIP[f.severity]}`}>{f.severity}</span>
            <span className="chip kind">{f.category}</span>
            <strong style={{ fontSize: 13.5 }}>{f.title}</strong>
            <span style={{ flex: 1 }} />
            <button className="ghost" style={{ fontSize: 11.5, padding: '4px 10px' }}
              onClick={() => atlas.openWith(
                { scope: f.scope, label: f.title, detail: f.detail },
                `Explain this finding and how to address it: ${f.title}`
              )}>
              ✦ Ask Atlas
            </button>
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: 12.8, marginTop: 6 }}>{f.detail}</div>
          {f.evidence?.length > 0 && (
            <div style={{ marginTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {f.evidence.map((e, j) => (
                <span key={j} className="mono" style={{ background: 'none', fontSize: 11.5, color: 'var(--accent)' }}>
                  {e.file}{e.line ? `:${e.line}` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
