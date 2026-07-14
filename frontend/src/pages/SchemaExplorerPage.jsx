import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, ErrorBox } from '../components/shared.jsx';

/**
 * Schema Explorer: table cards first; select a table for the deep dive.
 * The ER diagram renders only on demand.
 */
export default function SchemaExplorerPage() {
  const [schema, setSchema] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [showEr, setShowEr] = useState(false);

  useEffect(() => {
    api.schema().then(setSchema).catch(setError);
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!schema) return <Loading />;

  const table = schema.tables.find((t) => t.name === selected);

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <h1 className="page-title">Schema Explorer</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            {schema.tables.length} tables · {schema.relationships.length} foreign-key relationships, parsed from the connected database.
          </p>
        </div>
        <button className={showEr ? '' : 'primary'} onClick={() => setShowEr((s) => !s)}>
          {showEr ? 'Hide ER diagram' : '⛁ View ER diagram'}
        </button>
      </div>

      {showEr && (
        <div className="card pop-in" style={{ marginTop: 18 }}>
          <ErDiagram schema={schema} selected={selected} onSelect={(n) => setSelected(n)} />
          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
            Arrows point from the referencing table to the referenced table. Click a table to open its details below.
          </div>
        </div>
      )}

      <div className="section-label" style={{ marginTop: 22 }}>Tables — select one to explore</div>
      <div className="grid cols-3 stagger">
        {schema.tables.map((t) => (
          <div
            key={t.name}
            className="tile clickable"
            style={selected === t.name ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px rgba(57,135,229,0.35)' } : undefined}
            onClick={() => setSelected(selected === t.name ? null : t.name)}
          >
            <h3><span className="tile-icon db">⛁</span> {t.name}</h3>
            <div className="tile-sub">{t.columns.length} columns</div>
            <div className="tile-foot">
              {t.foreignKeys.length > 0 && <span className="chip kind">→ {t.foreignKeys.map((f) => f.refTable).join(', ')}</span>}
              {t.usage.length > 0 && <span className="chip accent">{t.usage.length} code refs</span>}
            </div>
          </div>
        ))}
      </div>

      {table && (
        <div className="card slide-in" style={{ marginTop: 18 }} key={table.name}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <code>{table.name}</code>
            <span style={{ flex: 1 }} />
            <button className="ghost" onClick={() => setSelected(null)}>× Close</button>
          </h3>
          <div className="grid cols-2">
            <div>
              <div className="section-label" style={{ marginTop: 4 }}>Columns</div>
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Name</th><th>Type</th><th>Constraints</th></tr></thead>
                  <tbody>
                    {table.columns.map((c) => (
                      <tr key={c.name}>
                        <td className="mono" style={{ background: 'none' }}>{c.name}</td>
                        <td>{c.type}</td>
                        <td style={{ fontSize: 12 }}>
                          {[
                            c.primaryKey && 'PK',
                            c.notNull && 'NOT NULL',
                            c.unique && 'UNIQUE',
                            c.enumValues && `∈ {${c.enumValues.join(', ')}}`,
                          ].filter(Boolean).join(' · ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <div className="section-label" style={{ marginTop: 4 }}>Relationships & suggested joins</div>
              {table.related.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No foreign-key relationships.</div>}
              {table.related.map((r) => (
                <div key={r.table + r.via} style={{ fontSize: 12.8, marginBottom: 5 }}>
                  {r.direction} <a style={{ cursor: 'pointer' }} onClick={() => setSelected(r.table)}><code>{r.table}</code></a>
                  <span className="mono" style={{ background: 'none', color: 'var(--text-muted)' }}> ON {r.via}</span>
                </div>
              ))}

              <div className="section-label">Used in code</div>
              {table.usage.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No code references found.</div>}
              {table.usage.map((u, i) => (
                <div key={i} style={{ fontSize: 12.8, marginBottom: 5 }}>
                  <code>{u.fn}</code> <span className={`chip ${u.type === 'writes' ? 'partial' : 'kind'}`} style={{ fontSize: 10 }}>{u.type}</span>
                  <span style={{ color: 'var(--text-muted)' }}> — {u.file}:{u.line}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function ErDiagram({ schema, selected, onSelect }) {
  const tables = schema.tables;
  const cols = 3;
  const boxW = 220;
  const rowGapBase = 46;
  const colGap = 70;
  const headerH = 30;
  const rowH = 19;

  const positions = {};
  const rowHeights = [];
  tables.forEach((t, i) => {
    const row = Math.floor(i / cols);
    const h = headerH + t.columns.length * rowH + 10;
    rowHeights[row] = Math.max(rowHeights[row] || 0, h);
  });
  const rowY = [];
  let acc = 10;
  for (let r = 0; r < rowHeights.length; r++) {
    rowY[r] = acc;
    acc += rowHeights[r] + rowGapBase;
  }
  tables.forEach((t, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    positions[t.name] = {
      x: 20 + col * (boxW + colGap),
      y: rowY[row],
      h: headerH + t.columns.length * rowH + 10,
    };
  });

  const width = 20 + cols * (boxW + colGap);
  const height = acc + 10;
  const anchor = (name) => {
    const p = positions[name];
    return p ? { cx: p.x + boxW / 2, cy: p.y + p.h / 2, ...p } : null;
  };

  return (
    <div style={{ overflowX: 'auto', marginBottom: 10 }}>
      <svg width={width} height={height} style={{ minWidth: 700 }}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#82868f" />
          </marker>
        </defs>

        {schema.relationships.map((rel, i) => {
          const from = anchor(rel.fromTable);
          const to = anchor(rel.toTable);
          if (!from || !to) return null;
          const x1 = from.cx < to.cx ? from.x + boxW : from.cx > to.cx ? from.x : from.cx;
          const y1 = from.cx === to.cx ? (from.cy < to.cy ? from.y + from.h : from.y) : from.cy;
          const x2 = to.cx < from.cx ? to.x + boxW : to.cx > from.cx ? to.x : to.cx;
          const y2 = from.cx === to.cx ? (to.cy < from.cy ? to.y + to.h : to.y) : to.cy;
          const mx = (x1 + x2) / 2;
          return (
            <g key={i}>
              <path
                d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="#82868f"
                strokeWidth="1.4"
                markerEnd="url(#arrow)"
                opacity={selected && rel.fromTable !== selected && rel.toTable !== selected ? 0.22 : 0.9}
              />
              <text x={mx} y={(y1 + y2) / 2 - 6} fill="#82868f" fontSize="10" textAnchor="middle" fontFamily="var(--mono)">
                {rel.fromColumn}
              </text>
            </g>
          );
        })}

        {tables.map((t) => {
          const p = positions[t.name];
          const isSel = t.name === selected;
          return (
            <g key={t.name} className="map-node" onClick={() => onSelect(isSel ? null : t.name)}>
              <rect x={p.x} y={p.y} width={boxW} height={p.h} rx="10" fill="#1c1f26"
                stroke={isSel ? '#3987e5' : 'rgba(255,255,255,0.14)'} strokeWidth={isSel ? 2 : 1} />
              <rect x={p.x} y={p.y} width={boxW} height={headerH} rx="10" fill={isSel ? 'rgba(57,135,229,0.18)' : '#242832'} />
              <rect x={p.x} y={p.y + headerH - 10} width={boxW} height={10} fill={isSel ? 'rgba(57,135,229,0.18)' : '#242832'} />
              <text x={p.x + 12} y={p.y + 20} fill="#f4f5f7" fontSize="13" fontWeight="700" fontFamily="var(--mono)">{t.name}</text>
              {t.columns.map((c, ci) => (
                <text key={c.name} x={p.x + 12} y={p.y + headerH + 15 + ci * rowH} fontSize="11.3" fontFamily="var(--mono)"
                  fill={c.primaryKey ? '#3987e5' : c.name.endsWith('_id') ? '#5fd0a5' : '#c3c6cf'}>
                  {c.primaryKey ? '🔑 ' : c.name.endsWith('_id') ? '⇢ ' : ''}{c.name}
                  <tspan fill="#82868f"> {c.type.toLowerCase()}</tspan>
                </text>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
