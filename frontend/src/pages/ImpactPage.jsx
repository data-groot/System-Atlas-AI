import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';
import { STAGE_BY_TYPE, TYPE_LABELS } from '../components/flow/flowModel.js';
import './impact.css';

const PICKABLE = new Set(['table', 'column', 'endpoint', 'repositoryFunction', 'serviceFunction', 'apiFunction', 'component', 'middleware']);
const colorOf = (type) => (type === 'column' ? '#2aa198' : STAGE_BY_TYPE[type]?.color || '#6b6b6b');
const typeLabel = (type) => TYPE_LABELS[type] || type;
const HOP_TITLE = (d) => (d === 1 ? 'Breaks directly' : `${d} hops away`);

/** Blast Radius: pick any node and see everything that depends on it. */
export default function ImpactPage() {
  const [params, setParams] = useSearchParams();
  const nodeId = params.get('node');
  const [nodes, setNodes] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const atlas = useAtlas();

  useEffect(() => {
    api.graph().then((g) => setNodes(g.nodes.filter((n) => PICKABLE.has(n.type)))).catch(setError);
    api.impactSuggestions().then(setSuggestions).catch(() => {});
  }, []);

  useEffect(() => {
    if (!nodeId) { setResult(null); return; }
    setLoading(true); setError(null);
    api.impact(nodeId).then(setResult).catch(setError).finally(() => setLoading(false));
  }, [nodeId]);

  useEffect(() => {
    atlas.setContext({
      scope: 'workspace',
      label: result ? `changing ${result.target.label}` : 'change impact',
      detail: 'Blast Radius',
      suggestions: result ? [`What is the safest way to change ${result.target.label}?`, `Which tests should cover a change to ${result.target.label}?`] : null,
    });
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id) => setParams(id ? { node: id } : {});

  return (
    <div className="impact">
      <div className="impact-head">
        <div>
          <h1 className="page-title">Blast radius</h1>
          <p className="page-sub">Pick anything (a table, column, endpoint or function) and see everything that breaks if you change it. Every ring is one verified hop further from the change.</p>
        </div>
      </div>

      <TargetPicker nodes={nodes} onPick={pick} current={result?.target} />

      {!nodeId && suggestions.length > 0 && (
        <div className="impact-suggest">
          <div className="section-label">Most depended-on</div>
          <div className="impact-chips">
            {suggestions.map((s) => (
              <button key={s.id} className="impact-chip" onClick={() => pick(s.id)}>
                <i style={{ background: colorOf(s.type) }} />{s.label}<b>{s.dependents}</b>
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <ErrorBox error={error} />}
      {loading && <Loading label="Measuring the blast…" />}
      {result && !loading && <ImpactResult r={result} onPick={pick} onAsk={() => atlas.openWith(null,
        `I want to change ${result.target.label} (${typeLabel(result.target.type)}). ${result.summary.total} things depend on it across ${result.summary.repos.join(', ') || 'the workspace'}. Give me a step-by-step plan to make this change safely, in the order the files should be updated.`)} />}
    </div>
  );
}

function TargetPicker({ nodes, onPick, current }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!nodes || !needle) return [];
    return nodes.filter((n) => n.label.toLowerCase().includes(needle) || (n.repo || '').toLowerCase().includes(needle)).slice(0, 12);
  }, [q, nodes]);

  return (
    <div className="impact-picker">
      <span className="impact-picker-icon" aria-hidden>◎</span>
      <input
        value={q}
        placeholder={current ? `Current target: ${current.label}. Search another…` : 'What are you changing? e.g. orders.total_amount, POST /api/orders, findUserByEmail'}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { onPick(hits[0].id); setQ(''); setOpen(false); } }}
        aria-label="Search for the thing you are changing"
      />
      {open && hits.length > 0 && (
        <div className="impact-hits">
          {hits.map((n) => (
            <button key={n.id} onMouseDown={() => { onPick(n.id); setQ(''); setOpen(false); }}>
              <i style={{ background: colorOf(n.type) }} />
              <span className="impact-hit-label">{n.label}</span>
              <span className="impact-hit-meta">{typeLabel(n.type)}{n.repo ? ` · ${n.repo}` : ''}</span>
            </button>
          ))}
        </div>
      )}
      {!nodes && <span className="spinner inline" />}
    </div>
  );
}

function ImpactResult({ r, onPick, onAsk }) {
  const [hover, setHover] = useState(null);
  const [done, setDone] = useState(() => new Set());
  const [copied, setCopied] = useState(false);
  const { summary } = r;

  const byDist = useMemo(() => {
    const m = new Map();
    for (const n of r.impacted) { if (!m.has(n.dist)) m.set(n.dist, []); m.get(n.dist).push(n); }
    return [...m.entries()];
  }, [r]);

  const markdown = () => [
    `## Blast radius: ${r.target.label} (${typeLabel(r.target.type)})`,
    `${summary.total} dependents · risk ${summary.level} · repos: ${summary.repos.join(', ') || 'none'}`,
    '',
    ...r.files.map((f) => `- [ ] \`${f.file}\` (${f.minDist === 1 ? 'direct' : `${f.minDist} hops`}): ${f.items.map((i) => `${i.label}${i.line ? ` L${i.line}` : ''}`).join(', ')}`),
  ].join('\n');

  const copy = async () => {
    await navigator.clipboard.writeText(markdown());
    setCopied(true); setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="impact-result" key={r.target.id}>
      <div className="impact-top">
      <section className="impact-card impact-viz">
        <div className="impact-target">
          <span className="impact-type" style={{ background: colorOf(r.target.type) }}>{typeLabel(r.target.type)}</span>
          <h2>{r.target.label}</h2>
          {r.target.repo && <span className="impact-repo">{r.target.repo}</span>}
        </div>
        <Rings r={r} hover={hover} setHover={setHover} />
        <div className="impact-meter">
          <span className={`impact-level ${summary.level}`}>{summary.level === 'none' ? 'No dependents' : `${summary.level} risk`}</span>
          <div className="impact-counts">
            <div><b>{summary.total}</b><span>dependents</span></div>
            <div><b>{r.files.length}</b><span>files</span></div>
            <div><b>{summary.repos.length}</b><span>repos</span></div>
            <div><b>{summary.maxDist}</b><span>max hops</span></div>
          </div>
          <div className="impact-legend">
            {Object.entries(summary.byType).map(([t, c]) => (
              <span key={t}><i style={{ background: colorOf(t) }} />{typeLabel(t)} <b>{c}</b></span>
            ))}
          </div>
          {r.truncated && <p className="impact-note">Very large impact: the walk stopped at 300 nodes.</p>}
        </div>
      </section>

      <section className="impact-card impact-list">
        <h3>What breaks</h3>
        {summary.total === 0 && <p className="impact-empty">Nothing in the workspace depends on this. It's safe to change in isolation (as far as static analysis can see).</p>}
        {byDist.map(([d, items]) => (
          <div key={d} className="impact-ring-group" style={{ '--d': d }}>
            <div className="impact-ring-title"><span>{d}</span>{HOP_TITLE(d)} <em>{items.length}</em></div>
            {items.map((n) => (
              <div key={n.id} className={`impact-item${hover === n.id ? ' hot' : ''}`}
                onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}>
                <i className="impact-dot" style={{ background: colorOf(n.type) }} />
                <div className="impact-item-main">
                  <div className="impact-item-top">
                    <button className="impact-item-label" onClick={() => onPick(n.id)} title="Measure this node's blast radius">{n.label}</button>
                    <span className={`impact-risk ${n.risk}`}>{n.risk}</span>
                  </div>
                  <div className="impact-item-meta">
                    {typeLabel(n.type)}{n.repo ? ` · ${n.repo}` : ''} · <code>{n.via.type}</code>
                    {n.file && <> · <span className="impact-file">{n.file}{n.line ? `:${n.line}` : ''}</span></>}
                  </div>
                  {n.dist > 1 && <div className="impact-chain">{[...n.chain].reverse().join('  ←  ')}</div>}
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>

      </div>

      <section className="impact-card impact-files">
        <div className="impact-files-head">
          <h3>Files to touch</h3>
          <span>{done.size}/{r.files.length} checked</span>
        </div>
        {r.files.map((f) => (
          <label key={f.file} className={`impact-file-row${done.has(f.file) ? ' done' : ''}`}>
            <input type="checkbox" checked={done.has(f.file)} onChange={() => setDone((s) => { const n = new Set(s); n.has(f.file) ? n.delete(f.file) : n.add(f.file); return n; })} />
            <span className="impact-file-path">{f.file}</span>
            <span className="impact-file-what">{f.items.map((i) => i.label).join(', ')}</span>
            <span className={`impact-risk ${f.minDist === 1 ? 'high' : f.minDist <= 3 ? 'medium' : 'low'}`}>{f.minDist === 1 ? 'direct' : `${f.minDist} hops`}</span>
          </label>
        ))}
        <div className="impact-actions">
          <button className="primary" onClick={copy} disabled={!r.files.length}>{copied ? '✓ Copied' : 'Copy as PR checklist'}</button>
          <button className="ghost" onClick={onAsk}>✦ Ask Atlas for a change plan</button>
        </div>
        {r.dependsOn.length > 0 && (
          <div className="impact-depends">
            <span>It depends on:</span>
            {r.dependsOn.slice(0, 8).map((d) => (
              <button key={d.id} className="impact-chip small" onClick={() => onPick(d.id)}><i style={{ background: colorOf(d.type) }} />{d.label}</button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** Concentric rings: target in the middle, ring k = nodes k hops away (4+ merged). */
function Rings({ r, hover, setHover }) {
  const SIZE = 360, C = SIZE / 2;
  const rings = Math.min(4, Math.max(1, r.summary.maxDist));
  // Ring 1 at r=56, outermost ring just inside the edge; 4+ hops share the last ring.
  const radius = (d) => (rings === 1 ? 100 : 56 + ((Math.min(d, 4) - 1) * (C - 22 - 56)) / (rings - 1));
  const placed = useMemo(() => {
    const groups = new Map();
    for (const n of r.impacted) { const d = Math.min(n.dist, 4); if (!groups.has(d)) groups.set(d, []); groups.get(d).push(n); }
    const out = [];
    for (const [d, items] of groups) {
      const rad = radius(d);
      items.forEach((n, i) => {
        const a = (i / items.length) * Math.PI * 2 - Math.PI / 2 + d * 0.5;
        out.push({ n, x: C + Math.cos(a) * rad, y: C + Math.sin(a) * rad, d });
      });
    }
    return out;
  }, [r]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <svg className="impact-rings" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`${r.summary.total} dependents in ${rings} rings`}>
      {Array.from({ length: rings }, (_, k) => (
        <circle key={k} className="ring" cx={C} cy={C} r={radius(k + 1)} style={{ '--k': k }} />
      ))}
      <circle className="shock" cx={C} cy={C} r={radius(rings)} />
      {placed.map(({ n, x, y, d }) => (
        <line key={`l${n.id}`} className={`spoke${hover === n.id ? ' hot' : ''}`} x1={C} y1={C} x2={x} y2={y} style={{ '--k': d }} />
      ))}
      {placed.map(({ n, x, y, d }) => (
        <g key={n.id} className={`blip${hover === n.id ? ' hot' : ''}`} style={{ '--k': d }}
          onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)}>
          <circle cx={x} cy={y} r={hover === n.id ? 9 : 6.5} fill={colorOf(n.type)} />
          <title>{`${n.label} · ${typeLabel(n.type)} · ${n.dist} hop${n.dist > 1 ? 's' : ''}`}</title>
        </g>
      ))}
      <circle className="core" cx={C} cy={C} r="22" fill={colorOf(r.target.type)} />
      <text x={C} y={C + 5} textAnchor="middle" className="core-x">✦</text>
      {hover && (() => {
        const p = placed.find((q) => q.n.id === hover);
        if (!p) return null;
        const w = Math.min(220, p.n.label.length * 7 + 20);
        const tx = Math.max(4, Math.min(SIZE - w - 4, p.x - w / 2));
        return (
          <g className="ring-tip" pointerEvents="none">
            <rect x={tx} y={p.y - 36} width={w} height="22" rx="11" />
            <text x={tx + w / 2} y={p.y - 21} textAnchor="middle">{p.n.label}</text>
          </g>
        );
      })()}
    </svg>
  );
}
