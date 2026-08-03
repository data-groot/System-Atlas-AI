import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import { Loading, ErrorBox, EmptyState } from '../shared.jsx';
import { useAtlas } from '../../context/AtlasContext.jsx';
import FlowInspector from './FlowInspector.jsx';
import {
  STAGES, STAGE_BY_TYPE, TYPE_LABELS, NODE_W, NODE_H,
  buildDetailedModel, buildOverviewModel, relatedSet, edgePath, sourceOf,
  autoCollapseKeys, groupKey,
} from './flowModel.js';
import { buildNarration } from './narrate.js';
import { useNarration } from './useNarration.js';

const MIN_K = 0.25;
const MAX_K = 2.5;

/**
 * Architecture Flow — the interactive system diagram.
 * Modes: overview (source blocks) → detailed (function-level) → trace (one verified path).
 * Hand-rolled SVG pan/zoom: the graph is small (<150 nodes), so a graph
 * library would add weight without adding capability.
 */
export default function ArchitectureFlow({ initialScope = null }) {
  const [graph, setGraph] = useState(null);
  const [sources, setSources] = useState(null);
  const [error, setError] = useState(null);

  const [mode, setMode] = useState(initialScope ? 'detailed' : 'overview');
  const [scope, setScope] = useState(initialScope || 'all');
  const [hiddenStages, setHiddenStages] = useState(() => new Set());
  const [hideIsolated, setHideIsolated] = useState(false);
  const [search, setSearch] = useState('');
  const [showLayers, setShowLayers] = useState(false);
  const [animOn, setAnimOn] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const [selection, setSelection] = useState(null); // {kind:'node'|'edge', id|edge}
  const [hoverId, setHoverId] = useState(null);
  const [trace, setTrace] = useState(null); // {title, steps:[{node, via}]}
  const [traceBusy, setTraceBusy] = useState(false);
  const [tracePick, setTracePick] = useState(false); // "click a node to trace" state
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());

  const [tf, setTf] = useState({ x: 24, y: 16, k: 1 });
  const containerRef = useRef(null);
  const dragRef = useRef(null);
  const atlas = useAtlas();
  const narration = useNarration();

  const narrate = useCallback(() => {
    if (narration.speaking) { narration.stop(); return; }
    narration.speak(buildNarration(graph, sources, scope));
  }, [narration, graph, sources, scope]);
  // Stop narrating if the user changes what they're looking at.
  useEffect(() => { narration.stop(); }, [scope, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    Promise.all([api.graph(), api.sources()])
      .then(([g, s]) => { setGraph(g); setSources(s.sources); })
      .catch(setError);
  }, []);

  // ------------------------------------------------------------- models
  const detailed = useMemo(
    () => (graph ? buildDetailedModel(graph, { scope, hiddenStages, hideIsolated, collapsedGroups }) : null),
    [graph, scope, hiddenStages, hideIsolated, collapsedGroups]
  );
  const overview = useMemo(() => (graph ? buildOverviewModel(graph) : null), [graph]);

  // Busy multi-source canvases start with oversized groups collapsed.
  useEffect(() => {
    if (graph) setCollapsedGroups(autoCollapseKeys(graph, { scope, hiddenStages }));
  }, [graph, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleGroup = (key) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
    setSelection(null);
  };

  const related = useMemo(() => {
    if (!detailed || selection?.kind !== 'node') return null;
    return relatedSet(detailed.edges, selection.id);
  }, [detailed, selection]);

  const searchMatches = useMemo(() => {
    if (!detailed || search.trim().length < 2) return [];
    const q = search.toLowerCase();
    return detailed.nodes.filter((n) => n.label.toLowerCase().includes(q)).slice(0, 8);
  }, [detailed, search]);

  // ------------------------------------------------------- pan & zoom
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0016);
      setTf((t) => {
        const k = clamp(t.k * factor, MIN_K, MAX_K);
        return { k, x: px - ((px - t.x) * k) / t.k, y: py - ((py - t.y) * k) / t.k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Pan starts anywhere on the canvas (including on nodes — with a dense
  // graph the background is often unreachable). A real click is distinguished
  // from a drag by a 4px movement threshold; after a drag, node/edge click
  // handlers are suppressed via suppressClickRef.
  const suppressClickRef = useRef(false);
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    suppressClickRef.current = false;
    dragRef.current = {
      sx: e.clientX, sy: e.clientY, ox: tf.x, oy: tf.y, moved: false,
      onBg: e.target?.dataset?.bg === '1',
      pointerId: e.pointerId,
      el: e.currentTarget,
    };
    // IMPORTANT: do NOT capture the pointer here. Capturing retargets the
    // eventual `click` to the container, which silently kills node/edge
    // clicks (and with them the inspector). Capture begins only once the
    // movement threshold proves this is a drag, not a click.
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 4) {
      d.moved = true;
      try { d.el.setPointerCapture(d.pointerId); } catch { /* pointer already gone */ }
    }
    if (d.moved) setTf((t) => ({ ...t, x: d.ox + dx, y: d.oy + dy }));
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    suppressClickRef.current = d.moved;
    // A click (not a drag) that began on the background clears the selection.
    if (!d.moved && d.onBg) {
      setSelection(null);
      if (mode === 'trace') exitTrace();
    }
  };
  const onPointerCancel = () => { dragRef.current = null; };
  /** Wrap node/edge/block click handlers so they ignore drag-end clicks. */
  const clickGuard = (fn) => (...args) => {
    if (suppressClickRef.current) return;
    fn(...args);
  };

  const contentSize = mode === 'overview'
    ? { w: overview?.width || 800, h: overview?.height || 400 }
    : { w: detailed?.width || 800, h: detailed?.height || 400 };

  const fit = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const cw = el.clientWidth;
    const ch = el.clientHeight;
    const k = clamp(Math.min((cw - 40) / contentSize.w, (ch - 40) / contentSize.h, 1.15), MIN_K, MAX_K);
    setTf({ k, x: (cw - k * contentSize.w) / 2, y: Math.max(10, (ch - k * contentSize.h) / 2) });
  }, [contentSize.w, contentSize.h]);

  useEffect(() => { fit(); }, [mode, scope, fit]);

  const zoomBy = (factor) => {
    const el = containerRef.current;
    if (!el) return;
    const px = el.clientWidth / 2;
    const py = el.clientHeight / 2;
    setTf((t) => {
      const k = clamp(t.k * factor, MIN_K, MAX_K);
      return { k, x: px - ((px - t.x) * k) / t.k, y: py - ((py - t.y) * k) / t.k };
    });
  };

  const centerOn = (node) => {
    const el = containerRef.current;
    if (!el) return;
    setTf((t) => ({
      ...t,
      x: el.clientWidth / 2 - t.k * (node.x + NODE_W / 2),
      y: el.clientHeight / 2 - t.k * (node.y + NODE_H / 2),
    }));
  };

  // ------------------------------------------------------------- trace
  async function runTrace(nodeId, direction) {
    setTraceBusy(true);
    try {
      let steps = [];
      if (direction === 'full') {
        const [up, down] = await Promise.all([
          api.trace({ nodeId, direction: 'up' }),
          api.trace({ nodeId, direction: 'down' }),
        ]);
        const upPath = up.traces?.[0] || [];
        const downPath = down.traces?.[0] || [];
        steps = [...upPath, ...downPath.slice(1)];
        if (!steps.length) steps = downPath.length ? downPath : upPath;
      } else {
        const res = await api.trace({ nodeId, direction });
        steps = res.traces?.[0] || [];
      }
      // Collapse column steps into their parent table (the canvas does the
      // same), and drop consecutive duplicates that collapse produces.
      const collapsed = [];
      for (const s of steps) {
        let step = s;
        if (s.node.type === 'column') {
          const tableName = s.node.label.split('.')[0];
          step = {
            node: { id: `table:${tableName}`, type: 'table', label: tableName },
            via: s.via,
          };
        }
        if (collapsed.length && collapsed[collapsed.length - 1].node.id === step.node.id) continue;
        collapsed.push(step);
      }
      if (!collapsed.length) {
        setTrace({ title: 'No verified path', steps: [], empty: true });
      } else {
        setTrace({
          title: collapsed.map((s) => s.node.label).join(' → '),
          steps: collapsed,
        });
        setMode('trace');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setTraceBusy(false);
    }
  }

  function exitTrace() {
    setTrace(null);
    setMode('detailed');
  }

  // Trace-mode model: path nodes in their detailed positions.
  const traceModel = useMemo(() => {
    if (!trace || !detailed || trace.empty) return null;
    const ids = trace.steps.map((s) => s.node.id);
    const posById = new Map(detailed.nodes.map((n) => [n.id, n]));
    const nodes = trace.steps
      .map((s, i) => {
        const laid = posById.get(s.node.id);
        const full = detailed.byId.get(s.node.id) || s.node;
        return laid ? { ...laid, order: i } : { ...full, ...s.node, x: 16 + i * (NODE_W + 96), y: 60, order: i, source: sourceOf(full) };
      });
    const edges = trace.steps.slice(1).map((s, i) => ({
      from: ids[i], to: ids[i + 1],
      type: s.via?.type || 'calls',
      evidence: s.via?.evidence || null,
      verified: s.via?.verified !== false,
      order: i,
    }));
    return { nodes, edges };
  }, [trace, detailed]);

  // ------------------------------------------------------------ render
  if (error) return <ErrorBox error={error} />;
  if (!graph || !detailed || !overview) return <Loading label="Building the architecture flow…" />;

  const flowEdgeCount = detailed.edges.length;
  const selectedNode = selection?.kind === 'node' ? detailed.byId.get(selection.id) : null;
  const selectedLaid = selection?.kind === 'node' ? detailed.nodes.find((n) => n.id === selection.id) : null;
  const inspectorOpen = Boolean(selection) || (mode === 'trace' && trace && !trace.empty);

  return (
    <div className={`flow-root ${animOn ? '' : 'flow-no-anim'}`}>
      {/* ------------------------------------------------------ toolbar */}
      <div className="flow-toolbar">
        <label className="flow-scope">
          <span className="flow-scope-label">Viewing:</span>
          <select value={scope} onChange={(e) => { setScope(e.target.value); setSelection(null); if (mode === 'trace') exitTrace(); }}>
            <option value="all">All sources</option>
            {(sources || []).filter((s) => s.kind === 'repo').map((s) => (
              <option key={s.id} value={s.id}>⌥ {s.name}</option>
            ))}
            <option value="database">⛁ Database</option>
          </select>
        </label>

        <div className="flow-modes" role="tablist">
          {['overview', 'detailed', 'trace'].map((m) => (
            <button key={m} role="tab" aria-selected={mode === m}
              className={`flow-mode ${mode === m || (m === 'trace' && tracePick) ? 'active' : ''}`}
              title={m === 'trace' ? 'Trace a full verified path through the system' : undefined}
              onClick={() => {
                if (m === 'trace') {
                  // Trace is a flow, not just a view: with no trace yet, enter
                  // pick mode — the next node click traces its full path.
                  if (trace && !trace.empty) setMode('trace');
                  else { setMode('detailed'); setTracePick(true); setSelection(null); }
                } else {
                  setMode(m);
                  setTracePick(false);
                  if (trace) setTrace(null);
                }
              }}>
              {m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>

        <div className="flow-search">
          <input
            placeholder="Search nodes…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search nodes"
          />
          {searchMatches.length > 0 && (
            <div className="flow-search-pop">
              {searchMatches.map((n) => (
                <div key={n.id} className="list-item" onClick={() => {
                  setMode('detailed');
                  setSelection({ kind: 'node', id: n.id });
                  setSearch('');
                  centerOn(n);
                }}>
                  <div className="li-title">{n.label}</div>
                  <div className="li-sub">{TYPE_LABELS[n.type]} · {n.source}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flow-tools">
          <div style={{ position: 'relative' }}>
            <button className="ghost" onClick={() => setShowLayers((s) => !s)} aria-expanded={showLayers}>Layers ▾</button>
            {showLayers && (
              <div className="flow-pop">
                {STAGES.map((s) => (
                  <label key={s.type} className="flow-pop-row">
                    <input type="checkbox" checked={!hiddenStages.has(s.type)}
                      onChange={() => setHiddenStages((prev) => {
                        const next = new Set(prev);
                        next.has(s.type) ? next.delete(s.type) : next.add(s.type);
                        return next;
                      })} />
                    <span className="flow-dot" style={{ background: s.color }} /> {s.label}
                  </label>
                ))}
                <label className="flow-pop-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 4 }}>
                  <input type="checkbox" checked={hideIsolated} onChange={() => setHideIsolated((v) => !v)} />
                  Hide isolated nodes
                </label>
              </div>
            )}
          </div>
          <button className="ghost" onClick={() => zoomBy(1.25)} title="Zoom in" aria-label="Zoom in">+</button>
          <button className="ghost" onClick={() => zoomBy(0.8)} title="Zoom out" aria-label="Zoom out">−</button>
          <button className="ghost" onClick={fit} title="Fit to screen" aria-label="Fit to screen">⤢ Fit</button>
          <button className="ghost" title="Reset view and filters" onClick={() => {
            setScope(initialScope || 'all'); setHiddenStages(new Set()); setHideIsolated(false);
            setSelection(null); setTrace(null); setMode(initialScope ? 'detailed' : 'overview');
          }}>Reset</button>
          <button className={animOn ? '' : 'ghost'} onClick={() => setAnimOn((v) => !v)}
            title="Toggle flow animation" aria-pressed={animOn}>
            {animOn ? '≋ Motion on' : '– Motion off'}
          </button>
          {narration.supported && (
            <button className={narration.speaking ? 'narrate-active' : 'ghost'} onClick={narrate}
              title="Narrate this architecture aloud" aria-pressed={narration.speaking}>
              {narration.speaking ? '⏹ Stop' : '🔊 Narrate'}
            </button>
          )}
        </div>
      </div>

      {tracePick && (
        <div className="flow-trace-bar pop-in">
          <span className="chip accent">⇄ Trace mode</span>
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Click any node to trace its full verified path — from the UI down to the database.
          </span>
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={() => setTracePick(false)}>× Cancel</button>
        </div>
      )}
      {trace && !trace.empty && mode === 'trace' && (
        <div className="flow-trace-bar pop-in">
          <span className="chip verified">✓ verified trace</span>
          <span className="mono flow-trace-title">{trace.title}</span>
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={exitTrace}>× Exit trace</button>
        </div>
      )}
      {trace?.empty && (
        <div className="notice-box" style={{ marginTop: 8 }}>
          No verified path found in that direction. <a style={{ cursor: 'pointer' }} onClick={() => setTrace(null)}>Dismiss</a>
        </div>
      )}
      {traceBusy && <div className="loading" style={{ padding: '6px 0' }}><span className="spinner" /> Walking the verified graph…</div>}

      {/* ------------------------------------------------------- canvas */}
      <div className={`flow-body ${inspectorOpen ? 'with-inspector' : ''}`}>
        <div
          className="flow-canvas"
          ref={containerRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          {mode === 'detailed' && detailed.nodes.length === 0 && (
            <div className="flow-empty">
              <EmptyState glyph="⬡" title="No nodes match the current filters">
                <a style={{ cursor: 'pointer' }} onClick={() => { setHiddenStages(new Set()); setHideIsolated(false); setScope('all'); }}>
                  Clear filters
                </a>
              </EmptyState>
            </div>
          )}
          {mode === 'detailed' && detailed.nodes.length > 0 && flowEdgeCount === 0 && (
            <div className="flow-empty">
              <EmptyState glyph="⬡" title="No architecture relationships discovered">
                Nodes were indexed, but no verified connections exist between the visible layers.
              </EmptyState>
            </div>
          )}

          <svg width="100%" height="100%" style={{ display: 'block' }}>
            <defs>
              {STAGES.map((s) => (
                <marker key={s.type} id={`arrow-${s.type}`} viewBox="0 0 10 10" refX="8.4" refY="5"
                  markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                  <path d="M 0 1 L 9 5 L 0 9 z" fill={s.color} />
                </marker>
              ))}
              <marker id="arrow-neutral" viewBox="0 0 10 10" refX="8.4" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M 0 1 L 9 5 L 0 9 z" fill="#82868f" />
              </marker>
              {/* Hard guarantee that node text can never spill outside the card. */}
              <clipPath id="node-clip">
                <rect width={NODE_W - 4} height={NODE_H} rx="11" />
              </clipPath>
            </defs>
            <rect data-bg="1" x="0" y="0" width="100%" height="100%" fill="transparent" />
            <g transform={`translate(${tf.x},${tf.y}) scale(${tf.k})`}>
              {mode === 'overview' && (
                <OverviewLayer model={overview} onOpenBlock={clickGuard((b) => {
                  if (b.kind === 'dataset') return;
                  setScope(b.kind === 'database' ? 'database' : b.label);
                  setMode('detailed');
                })} />
              )}
              {mode === 'detailed' && (
                <DetailLayer
                  model={detailed}
                  hoverId={hoverId}
                  setHoverId={setHoverId}
                  selection={selection}
                  setSelection={clickGuard(setSelection)}
                  related={related}
                  tracePick={tracePick}
                  onNodeClick={clickGuard((n, isSel) => {
                    if (n.isGroupStub) { toggleGroup(groupKey(n)); return; }
                    if (tracePick) { setTracePick(false); runTrace(n.id, 'full'); return; }
                    setSelection(isSel ? null : { kind: 'node', id: n.id });
                  })}
                  onToggleGroup={clickGuard(toggleGroup)}
                />
              )}
              {mode === 'trace' && traceModel && (
                <TraceLayer model={traceModel} setSelection={clickGuard(setSelection)} />
              )}
            </g>
          </svg>

          {mode === 'detailed' && detailed.nodes.length > 25 && (
            <Minimap model={detailed} tf={tf} containerRef={containerRef} setTf={setTf} />
          )}
        </div>

        {inspectorOpen && (
          <FlowInspector
            selection={selection}
            node={selectedNode}
            laidNode={selectedLaid}
            graph={graph}
            detailed={detailed}
            trace={mode === 'trace' ? trace : null}
            onSelectNode={(id) => {
              setSelection({ kind: 'node', id });
              const laid = detailed.nodes.find((n) => n.id === id);
              if (laid) centerOn(laid);
            }}
            onTrace={runTrace}
            onClose={() => { setSelection(null); if (mode === 'trace') exitTrace(); }}
            onAskAtlas={(node) => atlas.openWith({
              scope: node.repo ? `repo:${node.repo}` : 'database',
              label: node.label,
              detail: `${TYPE_LABELS[node.type] || node.type} · ${node.file || 'schema'}${node.line ? `:${node.line}` : ''} · architecture ${mode} view`,
              suggestions: [
                `What does ${node.label} do?`,
                `What calls ${node.label}?`,
                `What breaks if I change ${node.label}?`,
              ],
            })}
          />
        )}
      </div>

      <div className="flow-legend">
        {detailed.stages.map((s) => (
          <span key={s.type} className="flow-legend-item">
            <span className="flow-dot" style={{ background: s.color }} /> {s.label}
          </span>
        ))}
        <span style={{ flex: 1 }} />
        <span style={{ color: 'var(--text-muted)' }}>drag to pan · scroll to zoom · click background to clear</span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- overview layer */

function OverviewLayer({ model, onOpenBlock }) {
  const KIND_COLORS = { frontend: '#3987e5', backend: '#e8b45c', database: '#2aa198', dataset: '#c257a0' };
  return (
    <>
      {model.edges.map((e, i) => {
        const a = model.blockById.get(e.from);
        const b = model.blockById.get(e.to);
        const x1 = a.x + a.w; const y1 = a.y + a.h / 2;
        const x2 = b.x; const y2 = b.y + b.h / 2;
        const mx = (x1 + x2) / 2;
        return (
          <g key={i} className="flow-edge edge-active">
            <path d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
              className="flow-edge-line" stroke="#82868f" markerEnd="url(#arrow-neutral)" />
            <rect x={mx - 46} y={(y1 + y2) / 2 - 21} width="92" height="16" rx="8" fill="#15171c" stroke="rgba(255,255,255,0.1)" />
            <text x={mx} y={(y1 + y2) / 2 - 9.5} textAnchor="middle" fontSize="9.5" fill="#c3c6cf">{e.label}</text>
          </g>
        );
      })}
      {model.blocks.map((b) => (
        <g key={b.id} className="map-node" onClick={() => onOpenBlock(b)}>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="14" fill="#171a20"
            stroke={KIND_COLORS[b.kind] || '#666'} strokeOpacity="0.6" strokeWidth="1.4" />
          <rect x={b.x} y={b.y} width="4" height={b.h} rx="2" fill={KIND_COLORS[b.kind] || '#666'} opacity="0.8" />
          <title>{b.label} — {b.sub}</title>
          <text x={b.x + 18} y={b.y + 28} fill="#f4f5f7" fontSize="14.5" fontWeight="700">{truncate(b.label, 23)}</text>
          <text x={b.x + 18} y={b.y + 47} fill="#82868f" fontSize="11">{truncate(b.sub, 33)}</text>
          <text x={b.x + 18} y={b.y + 74} fill="#c3c6cf" fontSize="10.5">
            {truncate(Object.entries(b.facts).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${k}`).join(' · '), 38)}
          </text>
          {b.kind !== 'dataset' && (
            <text x={b.x + 18} y={b.y + 94} fill="#3987e5" fontSize="10.5" fontWeight="600">Open detailed view →</text>
          )}
        </g>
      ))}
    </>
  );
}

/* ------------------------------------------------------------ detail layer */

function DetailLayer({ model, hoverId, setHoverId, selection, setSelection, related, tracePick, onNodeClick, onToggleGroup }) {
  const selId = selection?.kind === 'node' ? selection.id : null;
  const selEdge = selection?.kind === 'edge' ? selection.edge : null;

  return (
    <>
      {/* lane backgrounds + headers */}
      {model.stages.map((s) => (
        <g key={s.type}>
          <rect x={s.x - 12} y={8} width={(s.width || NODE_W) + 24} height={model.height - 8} rx="12" fill="rgba(255,255,255,0.016)" />
          <text x={s.x} y={26} fill={s.color} fontSize="10.5" fontWeight="700" letterSpacing="1.2">
            {s.label.toUpperCase()}
          </text>
          <text x={s.x + (s.width || NODE_W)} y={26} textAnchor="end" fill="#82868f" fontSize="10">{s.count}</text>
        </g>
      ))}

      {/* source-group bands: each system is a labeled block inside its lane */}
      {model.showGroups && (model.groups || []).map((g) => (
        <g key={g.key} className="flow-group" onClick={(e) => { e.stopPropagation(); if (g.collapsible) onToggleGroup(g.key); }}>
          <rect x={g.x} y={g.y} width={g.w} height={g.h} rx="10"
            fill={g.collapsed ? 'rgba(255,255,255,0.015)' : 'rgba(255,255,255,0.03)'}
            stroke={g.color} strokeOpacity="0.16" strokeDasharray={g.collapsed ? '4 4' : 'none'} />
          <text x={g.x + 8} y={g.y + 14} fontSize="9.5" fontWeight="700" fill={g.color} opacity="0.85">
            {g.collapsible ? (g.collapsed ? '▸ ' : '▾ ') : ''}{truncate(g.source, 24).toUpperCase()}
          </text>
          <text x={g.x + g.w - 8} y={g.y + 14} textAnchor="end" fontSize="9" fill="#82868f">{g.count}</text>
        </g>
      ))}

      {/* edges */}
      {model.edges.map((e, i) => {
        const a = model.nodes.find((n) => n.id === e.from);
        const b = model.nodes.find((n) => n.id === e.to);
        if (!a || !b) return null;
        const p = edgePath(a, b);
        const stage = STAGE_BY_TYPE[b.type];
        const isHover = hoverId && (e.from === hoverId || e.to === hoverId);
        const isSelEdge = selEdge && selEdge.from === e.from && selEdge.to === e.to && selEdge.type === e.type;
        const inSelection = related && related.has(e.from) && related.has(e.to);
        const dimmed = (related && !inSelection) || (selEdge && !isSelEdge);
        const active = isHover || isSelEdge || (related && inSelection);
        return (
          <g key={i}
            className={`flow-edge ${active ? 'edge-active' : ''} ${dimmed ? 'edge-dim' : ''} ${e.type === 'writes' ? 'edge-writes' : ''}`}>
            {active && <path d={p.d} className="flow-edge-glow" stroke={stage?.color || '#82868f'} />}
            <path d={p.d} className="flow-edge-line"
              stroke={e.type === 'writes' ? '#ec835a' : stage?.color || '#82868f'}
              markerEnd={`url(#arrow-${stage ? stage.type : 'neutral'})`} />
            <path d={p.d} className="flow-edge-hit"
              onClick={(ev) => { ev.stopPropagation(); setSelection({ kind: 'edge', edge: e }); }} />
          </g>
        );
      })}

      {/* nodes */}
      {model.nodes.map((n) => {
        const stage = STAGE_BY_TYPE[n.type];
        const isSel = n.id === selId;
        const dimmed = related && !related.has(n.id);
        if (n.isGroupStub) {
          return (
            <g key={n.id}
              className={`flow-node flow-stub ${dimmed ? 'node-dim' : ''}`}
              transform={`translate(${n.x},${n.y})`}
              onClick={() => onNodeClick(n, false)}
              onPointerEnter={() => setHoverId(n.id)}
              onPointerLeave={() => setHoverId(null)}>
              <title>{n.count} {stage.label.toLowerCase()} from {n.source} — click to expand</title>
              <rect className="flow-node-box" width={NODE_W} height={NODE_H} rx="11"
                stroke={stage.color} strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="5 4" />
              <g clipPath="url(#node-clip)">
                <text x="14" y="21" fontSize="12" fontWeight="700" fill={stage.color}>
                  {stage.icon}  {n.count} {stage.label.toLowerCase()}
                </text>
                <text x="14" y="37" fontSize="9.8" fill="#82868f">{truncate(`${n.source} · click to expand`, 28)}</text>
              </g>
            </g>
          );
        }
        return (
          <g key={n.id}
            className={`flow-node ${isSel ? 'node-selected' : ''} ${dimmed ? 'node-dim' : ''} ${tracePick ? 'node-pick' : ''}`}
            transform={`translate(${n.x},${n.y})`}
            onClick={() => onNodeClick(n, isSel)}
            onPointerEnter={() => setHoverId(n.id)}
            onPointerLeave={() => setHoverId(null)}>
            <title>{n.label} — {shortType(n)} · {n.source}{tracePick ? ' (click to trace)' : ''}</title>
            <rect className="flow-node-box" width={NODE_W} height={NODE_H} rx="11"
              stroke={isSel ? '#ffffff' : stage.color} strokeOpacity={isSel ? 0.9 : 0.5} strokeWidth={isSel ? 1.8 : 1.1} />
            <g clipPath="url(#node-clip)">
              <rect x="0" y="0" width="4" height={NODE_H} rx="2" fill={stage.color} opacity="0.85" />
              <text x="16" y="20" fontSize="11" fill={stage.color}>{stage.icon}</text>
              <text x="34" y="21" fontSize="12" fontWeight="600" fill="#f4f5f7"
                fontFamily={n.type === 'component' ? 'var(--sans)' : 'var(--mono)'}>
                {truncate(n.label, 20)}
              </text>
              <text x="34" y="37" fontSize="9.8" fill="#82868f">
                {truncate(`${shortType(n)} · ${n.source}`, 27)}
              </text>
            </g>
          </g>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------- trace layer */

function TraceLayer({ model, setSelection }) {
  return (
    <>
      {model.edges.map((e, i) => {
        const a = model.nodes.find((n) => n.id === e.from);
        const b = model.nodes.find((n) => n.id === e.to);
        if (!a || !b) return null;
        const p = edgePath(a, b);
        const stage = STAGE_BY_TYPE[b.type];
        return (
          <g key={i} className="flow-edge edge-trace" style={{ animationDelay: `${i * 0.35}s` }}>
            <path d={p.d} className="flow-edge-glow" stroke={stage?.color || '#82868f'} />
            <path d={p.d} className="flow-edge-line" stroke={stage?.color || '#82868f'}
              markerEnd={`url(#arrow-${stage ? stage.type : 'neutral'})`} />
            <rect x={p.mx - 34} y={p.my - 24} width="68" height="16" rx="8" fill="#15171c" stroke="rgba(255,255,255,0.12)" />
            <text x={p.mx} y={p.my - 12.5} textAnchor="middle" fontSize="9.5" fill="#c3c6cf" fontFamily="var(--mono)">
              {e.type}
            </text>
            <path d={p.d} className="flow-edge-hit"
              onClick={(ev) => { ev.stopPropagation(); setSelection({ kind: 'edge', edge: e }); }} />
          </g>
        );
      })}
      {model.nodes.map((n) => {
        const stage = STAGE_BY_TYPE[n.type] || { color: '#82868f', icon: '·' };
        return (
          <g key={n.id} className="flow-node trace-node" style={{ animationDelay: `${n.order * 0.35}s` }}
            transform={`translate(${n.x},${n.y})`}
            onClick={() => setSelection({ kind: 'node', id: n.id })}>
            <title>{n.label} — {shortType(n)} · {n.source || ''}</title>
            <rect className="flow-node-box" width={NODE_W} height={NODE_H} rx="11"
              stroke={stage.color} strokeOpacity="0.85" strokeWidth="1.5" />
            <g clipPath="url(#node-clip)">
              <rect x="0" y="0" width="4" height={NODE_H} rx="2" fill={stage.color} opacity="0.9" />
              <text x="14" y="21" fontSize="12" fontWeight="600" fill="#f4f5f7" fontFamily="var(--mono)">
                {truncate(n.label, 18)}
              </text>
              <text x="14" y="37" fontSize="9.8" fill="#82868f">{truncate(`${shortType(n)} · ${n.source || ''}`, 27)}</text>
            </g>
            <circle cx={NODE_W - 15} cy="15" r="9" fill={stage.color} opacity="0.9" />
            <text x={NODE_W - 15} y="18.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#0c0d10">{n.order + 1}</text>
          </g>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ minimap */

const MINI_W = 168;

function Minimap({ model, tf, containerRef, setTf }) {
  const scale = Math.min(MINI_W / model.width, 110 / model.height);
  const mw = model.width * scale;
  const mh = model.height * scale;
  const el = containerRef.current;
  // Current viewport in content coordinates.
  const vx = el ? (-tf.x / tf.k) * scale : 0;
  const vy = el ? (-tf.y / tf.k) * scale : 0;
  const vw = el ? (el.clientWidth / tf.k) * scale : 0;
  const vh = el ? (el.clientHeight / tf.k) * scale : 0;

  const jump = (e) => {
    e.stopPropagation();
    if (!el) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = (e.clientX - rect.left) / scale; // content coords of the click
    const cy = (e.clientY - rect.top) / scale;
    setTf((t) => ({
      ...t,
      x: el.clientWidth / 2 - t.k * cx,
      y: el.clientHeight / 2 - t.k * cy,
    }));
  };

  return (
    <div className="flow-minimap" onPointerDown={(e) => e.stopPropagation()} title="Click to navigate">
      <svg width={mw} height={mh} onClick={jump} style={{ display: 'block', cursor: 'crosshair' }}>
        {model.nodes.map((n) => (
          <rect key={n.id}
            x={n.x * scale} y={n.y * scale}
            width={Math.max(2, NODE_W * scale)} height={Math.max(1.5, NODE_H * scale)}
            rx="1" fill={STAGE_BY_TYPE[n.type]?.color || '#666'} opacity="0.7" />
        ))}
        <rect
          x={clamp(vx, 0, Math.max(0, mw - 4))} y={clamp(vy, 0, Math.max(0, mh - 4))}
          width={Math.min(vw, mw)} height={Math.min(vh, mh)}
          fill="rgba(255,255,255,0.06)" stroke="#f4f5f7" strokeOpacity="0.7" strokeWidth="1" rx="2" />
      </svg>
    </div>
  );
}

/* ---------------------------------------------------------------- helpers */

function shortType(n) {
  if (n.type === 'component') return n.isPage ? 'Page' : 'Component';
  return TYPE_LABELS[n.type] || n.type;
}

function truncate(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
