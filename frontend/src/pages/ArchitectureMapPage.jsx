import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Loading, ErrorBox, TracePath } from '../components/shared.jsx';

const LAYERS = [
  { type: 'component', title: 'Frontend components', color: '#3987e5' },
  { type: 'apiFunction', title: 'API client', color: '#9085e9' },
  { type: 'endpoint', title: 'HTTP endpoints', color: '#c98500' },
  { type: 'serviceFunction', title: 'Services', color: '#199e70' },
  { type: 'repositoryFunction', title: 'Repositories', color: '#e66767' },
  { type: 'table', title: 'Database tables', color: '#d55181' },
];
const FLOW_EDGES = new Set(['calls', 'requests', 'reads', 'writes']);

export default function ArchitectureMapPage() {
  const [graph, setGraph] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [traces, setTraces] = useState(null);

  useEffect(() => {
    api.graph().then(setGraph).catch(setError);
  }, []);

  const layout = useMemo(() => (graph ? buildLayout(graph) : null), [graph]);

  const connected = useMemo(() => {
    if (!graph || !selected) return null;
    const keep = new Set([selected]);
    let changed = true;
    // Reachability in both directions along flow edges.
    while (changed) {
      changed = false;
      for (const e of graph.edges) {
        if (!FLOW_EDGES.has(e.type)) continue;
        if (keep.has(e.from) && !keep.has(e.to)) { keep.add(e.to); changed = true; }
        if (keep.has(e.to) && !keep.has(e.from)) { keep.add(e.from); changed = true; }
      }
    }
    return keep;
  }, [graph, selected]);

  async function runTrace(nodeId, direction) {
    setTraces(null);
    const res = await api.trace({ nodeId, direction });
    setTraces(res.traces);
  }

  if (error) return <ErrorBox error={error} />;
  if (!graph || !layout) return <Loading label="Building the map…" />;

  const selectedNode = graph.nodes.find((n) => n.id === selected);

  return (
    <>
      <h1 className="page-title">Architecture Map</h1>
      <p className="page-sub">
        Every box and arrow is derived from static analysis. Click any node to isolate its verified connections across layers.
      </p>

      <div className="card" style={{ padding: 10 }}>
        <div style={{ overflowX: 'auto' }}>
          <svg width={layout.width} height={layout.height} style={{ display: 'block' }}>
            {/* edges */}
            {graph.edges.filter((e) => FLOW_EDGES.has(e.type)).map((e, i) => {
              const a = layout.pos[e.from];
              const b = layout.pos[e.to];
              if (!a || !b) return null;
              const dim = connected && !(connected.has(e.from) && connected.has(e.to));
              const x1 = a.x + layout.boxW;
              const y1 = a.y + layout.boxH / 2;
              const x2 = b.x;
              const y2 = b.y + layout.boxH / 2;
              const mx = (x1 + x2) / 2;
              return (
                <path
                  key={i}
                  d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={e.type === 'writes' ? '#ec835a' : '#82868f'}
                  strokeWidth={dim ? 0.7 : 1.5}
                  opacity={dim ? 0.12 : 0.55}
                />
              );
            })}
            {/* layer headers + nodes */}
            {LAYERS.map((layer, li) => (
              <text key={layer.type} x={layout.colX[li] + 4} y={20} fill="#82868f" fontSize="10.5" fontWeight="700" letterSpacing="1" style={{ textTransform: 'uppercase' }}>
                {layer.title.toUpperCase()}
              </text>
            ))}
            {graph.nodes.map((n) => {
              const p = layout.pos[n.id];
              if (!p) return null;
              const layer = LAYERS.find((l) => l.type === n.type);
              const dim = connected && !connected.has(n.id);
              const isSel = n.id === selected;
              return (
                <g key={n.id} className="map-node" opacity={dim ? 0.22 : 1}
                   onClick={() => { setSelected(isSel ? null : n.id); setTraces(null); }}>
                  <rect x={p.x} y={p.y} width={layout.boxW} height={layout.boxH} rx="7"
                    fill={isSel ? 'rgba(57,135,229,0.2)' : '#1c1f26'}
                    stroke={isSel ? '#3987e5' : layer?.color || '#666'}
                    strokeOpacity={isSel ? 1 : 0.55}
                    strokeWidth={isSel ? 2 : 1.2} />
                  <text x={p.x + 9} y={p.y + layout.boxH / 2 + 4} fill="#ffffff" fontSize="11.4" fontFamily="var(--mono)">
                    {truncate(n.label, 24)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {selectedNode && (
        <div className="card">
          <h3>
            <span className="chip kind">{selectedNode.type}</span>&nbsp; <code>{selectedNode.label}</code>
          </h3>
          {selectedNode.file && (
            <div style={{ fontSize: 12.8, color: 'var(--text-muted)', marginBottom: 10 }} className="mono">
              {selectedNode.file}{selectedNode.line ? `:${selectedNode.line}` : ''}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button onClick={() => runTrace(selectedNode.id, 'down')}>Trace down to the database</button>
            <button onClick={() => runTrace(selectedNode.id, 'up')}>Trace up to the UI</button>
          </div>
          {traces && traces.length === 0 && <div style={{ color: 'var(--text-muted)' }}>No verified path in that direction.</div>}
          {traces && traces.length > 0 && (
            <div className="grid cols-2">
              {traces.slice(0, 4).map((t, i) => (
                <div key={i}><TracePath steps={t} /></div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function buildLayout(graph) {
  const boxW = 178;
  const boxH = 30;
  const vGap = 10;
  const hGap = 74;
  const topPad = 34;

  const colX = LAYERS.map((_, i) => 10 + i * (boxW + hGap));
  const pos = {};
  let maxRows = 0;

  LAYERS.forEach((layer, li) => {
    const nodes = graph.nodes
      .filter((n) => n.type === layer.type)
      .sort((a, b) => {
        // Pages first among components; otherwise stable by label.
        if (layer.type === 'component') return (b.isPage === true) - (a.isPage === true) || a.label.localeCompare(b.label);
        return a.label.localeCompare(b.label);
      });
    nodes.forEach((n, i) => {
      pos[n.id] = { x: colX[li], y: topPad + i * (boxH + vGap) };
    });
    maxRows = Math.max(maxRows, nodes.length);
  });

  return {
    pos,
    colX,
    boxW,
    boxH,
    width: colX[colX.length - 1] + boxW + 20,
    height: topPad + maxRows * (boxH + vGap) + 20,
  };
}

function truncate(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
