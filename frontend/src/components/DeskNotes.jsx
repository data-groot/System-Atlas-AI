import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';

// Plain-English headline per deterministic finding category.
const CATEGORY = {
  'missing-guard': { title: 'endpoints without an auth guard', color: 'var(--yellow)' },
  'unresolved-call': { title: 'frontend calls with no matching endpoint', color: '#ffd2c2' },
  'unconsumed-endpoint': { title: 'endpoints nothing in the workspace calls', color: 'var(--sky)' },
  'unused-component': { title: 'components never rendered', color: 'var(--pink)' },
  'duplicate-sql': { title: 'SQL queries duplicated across files', color: 'var(--mint)' },
  'high-connectivity': { title: 'hotspots everything depends on', color: '#fff' },
};
const SEVERITY_RANK = { serious: 0, warning: 1, info: 2 };

const scopeLink = (scope) => {
  if (scope.startsWith('repo:')) return `/sources/repo/${encodeURIComponent(scope.slice(5))}/findings`;
  if (scope.startsWith('dataset:')) return `/sources/dataset/${encodeURIComponent(scope.slice(8))}/findings`;
  if (scope === 'database') return '/sources/database/findings';
  return '/cross/architecture';
};
const scopeName = (scope) => scope.replace(/^(repo|dataset):/, '').replace(/^cross$/, 'cross-system');

/**
 * "Atlas notes": deterministic findings grouped by category and pinned to the
 * desk next to the book as sticky notes. Each links to the source with most hits.
 */
export default function DeskNotes({ refreshKey }) {
  const [findings, setFindings] = useState(null);
  useEffect(() => { api.findings().then(setFindings).catch(() => setFindings([])); }, [refreshKey]);

  if (!findings) return <aside className="desk-notes" aria-busy="true" />;

  const groups = Object.values(findings.reduce((acc, f) => {
    (acc[f.category] ||= { category: f.category, severity: f.severity, items: [] }).items.push(f);
    if (SEVERITY_RANK[f.severity] < SEVERITY_RANK[acc[f.category].severity]) acc[f.category].severity = f.severity;
    return acc;
  }, {})).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.items.length - a.items.length);

  return (
    <aside className="desk-notes" aria-label="Atlas notes">
      <div className="desk-head">
        <span className="desk-kicker">Atlas notes</span>
        <span className="desk-count">{findings.length} findings</span>
      </div>
      {groups.length === 0 && (
        <div className="sticky" style={{ '--note': 'var(--mint)', '--tilt': '-1.5deg' }}>
          <div className="sticky-n">0</div>
          <div className="sticky-title">Nothing flagged. Your workspace looks clean.</div>
        </div>
      )}
      {groups.slice(0, 5).map((g, i) => {
        const meta = CATEGORY[g.category] || { title: g.category.replace(/-/g, ' '), color: '#fff' };
        const byScope = g.items.reduce((m, f) => m.set(f.scope, (m.get(f.scope) || 0) + 1), new Map());
        const topScope = [...byScope.entries()].sort((a, b) => b[1] - a[1])[0][0];
        return (
          <Link key={g.category} to={scopeLink(topScope)} className="sticky"
            style={{ '--note': meta.color, '--tilt': `${i % 2 ? 1.6 : -1.8}deg`, '--i': i }}>
            <span className={`sticky-sev ${g.severity}`}>{g.severity}</span>
            <div className="sticky-n">{g.items.length}</div>
            <div className="sticky-title">{meta.title}</div>
            <ul className="sticky-eg">
              {g.items.slice(0, 2).map((f, k) => <li key={k}>{f.title}</li>)}
            </ul>
            <div className="sticky-foot">
              <span>{[...byScope.keys()].slice(0, 2).map(scopeName).join(' · ')}{byScope.size > 2 ? ` +${byScope.size - 2}` : ''}</span>
              <span>Review →</span>
            </div>
          </Link>
        );
      })}
    </aside>
  );
}
