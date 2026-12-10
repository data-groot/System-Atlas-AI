import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';
import './drift.css';

const SEV_LABEL = { serious: 'Will break', warning: 'Silent bug', info: 'Cleanup' };
const KIND_ICON = { 'missing-column': '⊘', 'missing-table': '⊘', 'null-hazard': '∅', 'unhandled-value': '?', 'unknown-value': '≠', 'dead-column': '☠' };

/** Drift Radar: where the code's assumptions disagree with the schema and the real data. */
export default function DriftPage() {
  const [r, setR] = useState(null);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState(null);
  const [hover, setHover] = useState(null);
  const atlas = useAtlas();

  useEffect(() => { api.drift().then(setR).catch(setError); }, []);
  useEffect(() => {
    atlas.setContext({
      scope: 'workspace', label: 'code vs data drift', detail: 'Drift Radar',
      suggestions: ['Which drift finding should I fix first, and why?', 'Write a migration plan for the schema drift Drift Radar found.'],
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (r ? r.findings.filter((f) => !kind || f.kind === kind) : []), [r, kind]);

  return (
    <div className="drift">
      <h1 className="page-title">Drift radar</h1>
      <p className="page-sub">Where your code and your real data disagree: columns the code expects that don't exist, values the data holds that no code handles, NULLs the code doesn't expect. Every finding shows the code line and the rows that prove it.</p>

      {error && <ErrorBox error={error} />}
      {!r && !error && <Loading label="Sweeping code against data…" />}
      {r && (
        <>
          <section className="drift-hero">
            <Radar r={r} hover={hover} setHover={setHover} kind={kind} />
            <div className="drift-summary">
              <div className={`drift-source ${r.liveData ? 'live' : ''}`}>
                <i />{r.liveData ? 'Checked against live database rows' : 'Schema only: connect a SQLite file to check real rows'}
              </div>
              <div className="drift-counts">
                {['serious', 'warning', 'info'].map((s) => (
                  <div key={s} className={`drift-count ${s}`}><b>{r.counts[s]}</b><span>{SEV_LABEL[s]}</span></div>
                ))}
              </div>
              <p className="drift-scanned">{r.scanned.columns} columns in {r.scanned.tables} tables vs {r.scanned.codeFiles} code files</p>
              <div className="drift-kinds">
                <button className={!kind ? 'on' : ''} onClick={() => setKind(null)}>All <b>{r.findings.length}</b></button>
                {r.kinds.filter((k) => k.count).map((k) => (
                  <button key={k.kind} className={kind === k.kind ? 'on' : ''} onClick={() => setKind(kind === k.kind ? null : k.kind)}>
                    {KIND_ICON[k.kind]} {k.label} <b>{k.count}</b>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {r.findings.length === 0 && (
            <div className="drift-clear">
              <span>✓</span>
              <div><h3>No drift found</h3><p>{r.scanned.tables ? 'Every column the code uses exists, every value in the data is handled, and nothing NULL is dereferenced.' : 'Connect a database and a repository: Drift Radar compares the two.'}</p></div>
            </div>
          )}

          <div className="drift-list">
            {shown.map((f, i) => (
              <Finding key={`${f.kind}:${f.target}:${i}`} f={f} hot={hover === r.findings.indexOf(f)}
                onHover={(on) => setHover(on ? r.findings.indexOf(f) : null)}
                onAsk={() => atlas.openWith(null, `Drift Radar found: ${f.title}. ${f.detail} Evidence: ${f.evidence.map((e) => `${e.file}:${e.line}`).join(', ')}. Explain the risk and give me the exact code or schema change to fix it.`)} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Finding({ f, hot, onHover, onAsk }) {
  const navigate = useNavigate();
  return (
    <article className={`drift-card ${f.severity}${hot ? ' hot' : ''}`} onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <div className="drift-card-top">
        <span className={`drift-sev ${f.severity}`}>{KIND_ICON[f.kind]} {SEV_LABEL[f.severity]}</span>
        <code className="drift-target">{f.target}</code>
      </div>
      <h3>{f.title}</h3>
      <p>{f.detail}</p>
      <DataSide f={f} />
      {f.evidence.length > 0 && (
        <div className="drift-evidence">
          {f.evidence.slice(0, 6).map((e) => (
            <div key={`${e.file}:${e.line}`} className="drift-ev">
              <span className="drift-ev-file">{e.file}{e.line ? `:${e.line}` : ''}</span>
              <code>{e.snippet}</code>
            </div>
          ))}
          {f.evidence.length > 6 && <div className="drift-more">+{f.evidence.length - 6} more places</div>}
        </div>
      )}
      <div className="drift-actions">
        {f.nodeId && <button onClick={() => navigate(`/cross/impact?node=${encodeURIComponent(f.nodeId)}`)}>◎ Blast radius</button>}
        <button className="ghost" onClick={onAsk}>✦ Ask Atlas for the fix</button>
      </div>
    </article>
  );
}

/** The data side of a finding: value distribution, or the NULL share. */
function DataSide({ f }) {
  const d = f.data;
  if (!d) return null;
  if (d.nulls != null) {
    const p = (d.nulls / d.rows) * 100;
    return (
      <div className="drift-data">
        <div className="drift-bar"><span className="gap" style={{ width: `${p}%` }}>NULL {d.nulls}</span><span style={{ flex: 1 }}>has value {d.rows - d.nulls}</span></div>
      </div>
    );
  }
  if (d.ghost) {
    return (
      <div className="drift-data drift-values">
        <span className="drift-val ghost">{d.ghost}</span>
        {d.suggestion && <><span className="drift-arrow">→</span><span className="drift-val fix">{d.suggestion}</span></>}
        <span className="drift-of">real values: {d.values.map((v) => v.value).join(' · ')}</span>
      </div>
    );
  }
  const total = d.values.reduce((s, v) => s + (v.count || 0), 0);
  if (!total) {
    return (
      <div className="drift-data drift-values">
        {d.values.map((v) => <span key={v.value} className={`drift-val${v.handled ? '' : ' gap'}`}>{v.value}</span>)}
      </div>
    );
  }
  return (
    <div className="drift-data">
      <div className="drift-bar">
        {d.values.map((v) => (
          <span key={v.value} className={v.handled ? '' : 'gap'} style={{ flex: `${v.count} 1 0` }} title={`${v.value}: ${v.count} rows${v.handled ? '' : ' (unhandled)'}`}>
            {v.value} <b>{v.count}</b>
          </span>
        ))}
      </div>
      <div className="drift-legend"><i className="gap" /> no code handles it <i /> handled</div>
    </div>
  );
}

/** Six sectors, one per check; blips sit closer to the centre the more serious they are. */
function Radar({ r, hover, setHover, kind }) {
  const S = 300, C = S / 2;
  const kinds = r.kinds.map((k) => k.kind);
  const RAD = { serious: 52, warning: 88, info: 122 };
  const blips = r.findings.map((f, i) => {
    const sector = kinds.indexOf(f.kind);
    const same = r.findings.filter((g) => g.kind === f.kind && g.severity === f.severity);
    const j = same.indexOf(f);
    const a = ((sector + (j + 1) / (same.length + 1)) / kinds.length) * Math.PI * 2 - Math.PI / 2;
    return { f, i, x: C + Math.cos(a) * RAD[f.severity], y: C + Math.sin(a) * RAD[f.severity] };
  });
  return (
    <svg className="drift-radar" viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`${r.findings.length} drift findings`}>
      <defs>
        <radialGradient id="sweep-fade"><stop offset="0" stopColor="var(--mint)" stopOpacity="0.9" /><stop offset="1" stopColor="var(--mint)" stopOpacity="0.15" /></radialGradient>
      </defs>
      {[RAD.serious, RAD.warning, RAD.info, 140].map((rad) => <circle key={rad} className="ring" cx={C} cy={C} r={rad} />)}
      {kinds.map((k, s) => {
        const a = (s / kinds.length) * Math.PI * 2 - Math.PI / 2;
        const m = ((s + 0.5) / kinds.length) * Math.PI * 2 - Math.PI / 2;
        return (
          <g key={k} className={kind && kind !== k ? 'dim' : ''}>
            <line className="axis" x1={C} y1={C} x2={C + Math.cos(a) * 140} y2={C + Math.sin(a) * 140} />
            <text className="sector" x={C + Math.cos(m) * 132} y={C + Math.sin(m) * 132 + 4} textAnchor="middle">{KIND_ICON[k]}</text>
          </g>
        );
      })}
      <g className="sweep"><path d={`M${C},${C} L${C},${C - 140} A140,140 0 0,1 ${C + 140 * Math.sin(Math.PI / 4)},${C - 140 * Math.cos(Math.PI / 4)} Z`} fill="url(#sweep-fade)" /></g>
      {blips.map(({ f, i, x, y }) => (
        <g key={i} className={`blip ${f.severity}${hover === i ? ' hot' : ''}${kind && kind !== f.kind ? ' dim' : ''}`} style={{ '--k': i }}
          onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
          <circle cx={x} cy={y} r={hover === i ? 10 : 7} />
          <title>{f.title}</title>
        </g>
      ))}
      <circle className="core" cx={C} cy={C} r="7" />
    </svg>
  );
}
