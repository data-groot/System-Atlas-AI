import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api.js';
import { TYPE_LABELS, STAGE_BY_TYPE, FLOW_EDGE_TYPES } from './flowModel.js';

const EDGE_EXPLANATIONS = {
  calls: 'Static analysis observed this function being imported and invoked at the evidence location.',
  requests: 'The HTTP method and normalized path of this client call match this endpoint exactly.',
  guarded_by: 'This middleware is applied at the mount point of the endpoint\'s router.',
  reads: 'A SQL statement inside this function selects from this table/column.',
  writes: 'A SQL statement inside this function inserts into or updates this table/column.',
  renders: 'This component appears in the other component\'s JSX at the evidence location.',
};

/**
 * Right-side contextual inspector: node details with code snippet and
 * evidence-backed connections, or edge details with the exact evidence line.
 * Displays only data present in the graph — nothing is invented.
 */
export default function FlowInspector({
  selection, node, laidNode, graph, detailed, trace,
  onSelectNode, onTrace, onClose, onAskAtlas,
}) {
  const navigate = useNavigate();
  const [snippet, setSnippet] = useState(null);
  const [copied, setCopied] = useState(false);

  const isEdge = selection?.kind === 'edge';
  const edge = isEdge ? selection.edge : null;

  // Fetch a code snippet around the node's line (repos only — schema files
  // live outside the indexed repo tree).
  useEffect(() => {
    setSnippet(null);
    setCopied(false);
    if (!node?.file || !node.line || !node.repo) return;
    const rel = node.file.startsWith(`${node.repo}/`) ? node.file.slice(node.repo.length + 1) : node.file;
    api.file(node.repo, rel)
      .then((f) => {
        const lines = f.source.split('\n');
        const start = Math.max(0, node.line - 3);
        const end = Math.min(lines.length, node.line + 7);
        setSnippet({
          start: start + 1,
          focus: node.line,
          lines: lines.slice(start, end),
        });
      })
      .catch(() => setSnippet({ unavailable: true }));
  }, [node?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Direct connections for the selected node.
  const upstream = node ? detailed.edges.filter((e) => e.to === node.id) : [];
  const downstream = node ? detailed.edges.filter((e) => e.from === node.id) : [];

  function copyRef(text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  function openSource(n) {
    if (!n.file) return;
    if (n.type === 'table' || n.type === 'column') {
      navigate('/sources/database/schema');
      return;
    }
    if (n.repo) {
      const rel = n.file.startsWith(`${n.repo}/`) ? n.file.slice(n.repo.length + 1) : n.file;
      navigate(`/sources/repo/${encodeURIComponent(n.repo)}/code?file=${encodeURIComponent(rel)}`);
    }
  }

  return (
    <aside className="flow-inspector slide-in">
      <div className="flow-insp-head">
        <div style={{ fontWeight: 750, fontSize: 13 }}>
          {isEdge ? 'Relationship' : trace && !node ? 'Trace' : 'Inspector'}
        </div>
        <button className="ghost" onClick={onClose} aria-label="Close inspector">×</button>
      </div>

      <div className="flow-insp-scroll">
        {/* ------------------------------------------------ edge view */}
        {isEdge && edge && (
          <>
            <div className="flow-insp-title mono">
              {shortLabel(graph, edge.from)} <span style={{ color: 'var(--text-muted)' }}>→</span> {shortLabel(graph, edge.to)}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
              <span className="chip accent">{edge.type}</span>
              <span className={`chip ${edge.verified === false ? 'unverified' : 'verified'}`}>
                {edge.verified === false ? 'inferred' : '✓ verified'}
              </span>
            </div>
            <p style={{ fontSize: 12.6, color: 'var(--text-secondary)', margin: '0 0 10px' }}>
              {EDGE_EXPLANATIONS[edge.type] || 'Observed by static analysis.'}
            </p>
            {edge.columns?.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
                Columns touched: {edge.columns.map((c) => <code key={c} style={{ marginRight: 4 }}>{c.split('.')[1]}</code>)}
              </div>
            )}
            {edge.evidence ? (
              <div className="evidence">
                <div className="label">Evidence</div>
                <div className="loc">{edge.evidence.file}{edge.evidence.line ? `:${edge.evidence.line}` : ''}</div>
                {edge.evidence.snippet && <div className="snippet">{edge.evidence.snippet}</div>}
              </div>
            ) : (
              <div className="evidence"><div className="label" style={{ color: 'var(--text-muted)' }}>Evidence unavailable for this edge.</div></div>
            )}
            <div className="flow-insp-actions">
              <button onClick={() => onSelectNode(edge.from)}>← Source node</button>
              <button onClick={() => onSelectNode(edge.to)}>Target node →</button>
            </div>
          </>
        )}

        {/* ------------------------------------------------ node view */}
        {!isEdge && node && (
          <>
            <div className="flow-insp-title mono">{node.label}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
              <span className="chip kind" style={{ borderColor: STAGE_BY_TYPE[node.type]?.color }}>
                {TYPE_LABELS[node.type] || node.type}
              </span>
              <span className="chip kind">{node.repo || 'database'}</span>
              {node.middleware?.length > 0 && <span className="chip partial">🔒 {node.middleware.join(', ')}</span>}
              <span className="chip verified">✓ statically verified</span>
            </div>

            <div style={{ fontSize: 12.4, color: 'var(--text-secondary)', marginBottom: 10 }}>
              {describe(node, upstream, downstream)}
            </div>

            {node.file && (
              <div className="evidence" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="loc" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {node.file}{node.line ? `:${node.line}` : ''}
                  </div>
                </div>
                <button className="ghost" style={{ fontSize: 11, padding: '3px 8px', flexShrink: 0 }}
                  onClick={() => copyRef(`${node.file}${node.line ? `:${node.line}` : ''}`)}>
                  {copied ? '✓' : 'Copy'}
                </button>
              </div>
            )}

            {snippet && !snippet.unavailable && (
              <pre className="flow-snippet"><code>
                {snippet.lines.map((l, i) => {
                  const ln = snippet.start + i;
                  return (
                    <div key={ln} className={ln === snippet.focus ? 'snippet-focus' : ''}>
                      <span className="snippet-ln">{ln}</span>{l || ' '}
                    </div>
                  );
                })}
              </code></pre>
            )}

            <div className="flow-insp-actions">
              <button onClick={() => onTrace(node.id, 'up')}>↖ Trace upstream</button>
              <button onClick={() => onTrace(node.id, 'down')}>↘ Trace downstream</button>
              <button className="primary" onClick={() => onTrace(node.id, 'full')}>⇄ Trace full path</button>
              <button onClick={() => navigate(`/cross/impact?node=${encodeURIComponent(node.id)}`)}>◎ Blast radius</button>
              {node.file && node.repo && <button className="ghost" onClick={() => openSource(node)}>Open source</button>}
              <button className="ghost" onClick={() => onAskAtlas(node)}>✦ Ask Atlas about this node</button>
            </div>

            <ConnectionList title={`Upstream (${upstream.length})`} edges={upstream} pick="from" graph={graph} onSelectNode={onSelectNode} />
            <ConnectionList title={`Downstream (${downstream.length})`} edges={downstream} pick="to" graph={graph} onSelectNode={onSelectNode} />
          </>
        )}

        {/* ------------------------------------------------ trace view */}
        {!isEdge && !node && trace && (
          <>
            <div className="flow-insp-title">Verified trace</div>
            <p style={{ fontSize: 12.4, color: 'var(--text-secondary)' }}>
              {trace.steps.length} steps, each backed by file-and-line evidence. Click any step or edge on the canvas to inspect it.
            </p>
            {trace.steps.map((s, i) => (
              <div key={i} className="list-item" onClick={() => onSelectNode(s.node.id)}>
                <div className="li-title">{i + 1}. {s.node.label}</div>
                <div className="li-sub">
                  {s.via ? `${s.via.type} · ${s.via.evidence.file}:${s.via.evidence.line}` : 'origin'}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

function ConnectionList({ title, edges, pick, graph, onSelectNode }) {
  if (!edges.length) return null;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return (
    <>
      <div className="section-label" style={{ marginTop: 14 }}>{title}</div>
      {edges.map((e, i) => {
        const other = byId.get(e[pick]);
        if (!other) return null;
        return (
          <div key={i} className="list-item" onClick={() => onSelectNode(other.id)}>
            <div className="li-title">{other.label}</div>
            <div className="li-sub">
              {e.type} · {e.evidence ? `${e.evidence.file}:${e.evidence.line}` : 'no evidence'}
            </div>
          </div>
        );
      })}
    </>
  );
}

function shortLabel(graph, id) {
  return graph.nodes.find((n) => n.id === id)?.label || id;
}

/** Deterministic one-line description assembled only from indexed metadata. */
function describe(node, upstream, downstream) {
  const tables = downstream.filter((e) => e.to.startsWith('table:')).map((e) => e.to.slice(6));
  switch (node.type) {
    case 'endpoint':
      return `${node.method} endpoint mounted at ${node.path}${node.middleware?.length ? `, guarded by ${node.middleware.join(', ')}` : ', with no middleware guard'}${tables.length ? `; its handlers reach ${tables.join(', ')}` : ''}.`;
    case 'component':
      return `${node.isPage ? 'Page' : 'Component'} in ${node.repo}${downstream.length ? `, calling ${downstream.length} API function(s)` : ''}.`;
    case 'apiFunction':
      return `API client function issuing ${node.method || 'HTTP'} ${node.path || 'requests'}${upstream.length ? `, used by ${upstream.length} component(s)` : ''}.`;
    case 'serviceFunction':
      return `Tool${upstream.length ? ` invoked by ${upstream.length} caller(s)` : ''}${downstream.length ? `, delegating to ${downstream.length} function(s)` : ''}.`;
    case 'repositoryFunction':
      return `Data-access function${tables.length ? ` touching ${tables.join(', ')}` : ''}.`;
    case 'table':
      return `Database table with ${node.columns ?? '?'} columns${upstream.length ? `, referenced by ${upstream.length} function(s)` : ', never referenced by indexed code'}.`;
    case 'middleware':
      return `Middleware guard applied to ${upstream.length} endpoint(s).`;
    default:
      return TYPE_LABELS[node.type] || node.type;
  }
}
