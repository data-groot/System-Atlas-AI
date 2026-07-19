/**
 * Entity-relationship diagram over the parsed schema, styled to match the
 * Architecture Flow: animated directional edges, per-table accent colors,
 * and click-to-isolate dimming. Edges start at the exact FK column row and
 * point at the referenced table.
 */
const PALETTE = ['#4ea1ff', '#2fb289', '#d9a13c', '#b18cff', '#54c2e8', '#e07bb0'];

export default function ErDiagram({ schema, selected, onSelect }) {
  const tables = schema.tables;
  const cols = 3;
  const boxW = 220;
  const rowGapBase = 46;
  const colGap = 96;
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

  // Stable accent per table (used for its card and for edges pointing at it).
  const color = {};
  tables.forEach((t, i) => { color[t.name] = PALETTE[i % PALETTE.length]; });

  // Tables connected to the selection (for isolation dimming).
  const related = new Set();
  if (selected) {
    related.add(selected);
    for (const r of schema.relationships) {
      if (r.fromTable === selected) related.add(r.toTable);
      if (r.toTable === selected) related.add(r.fromTable);
    }
  }

  const byName = new Map(tables.map((t) => [t.name, t]));

  /** Edge from the FK column's row on the source card to the referenced card. */
  const edgeGeometry = (rel) => {
    const from = positions[rel.fromTable];
    const to = positions[rel.toTable];
    if (!from || !to) return null;
    const ft = byName.get(rel.fromTable);
    const ri = Math.max(0, (ft?.columns || []).findIndex((c) => c.name === rel.fromColumn));
    const y1 = from.y + headerH + ri * rowH + 9;
    const ty = to.y + headerH / 2 + 2;

    let x1, x2, y2 = ty;
    if (to.x > from.x + boxW / 2) { x1 = from.x + boxW; x2 = to.x; }
    else if (to.x < from.x - boxW / 2) { x1 = from.x; x2 = to.x + boxW; }
    else {
      // Same column — leave and enter on the right so the curve is visible.
      x1 = from.x + boxW;
      x2 = to.x + boxW;
      y2 = from.y < to.y ? to.y + 6 : to.y + to.h - 6;
      const bulge = 46;
      const mx = x1 + bulge;
      return { d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 + 4} ${y2}`, lx: mx + 4, ly: (y1 + y2) / 2 };
    }
    const mx = (x1 + x2) / 2;
    return { d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`, lx: mx, ly: (y1 + y2) / 2 - 7 };
  };

  return (
    <div style={{ overflowX: 'auto', marginBottom: 10 }}>
      <svg width={width} height={height} style={{ minWidth: 700 }}>
        <defs>
          {PALETTE.map((c, i) => (
            <marker key={i} id={`er-arr-${i}`} viewBox="0 0 10 10" refX="9" refY="5"
              markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={c} />
            </marker>
          ))}
        </defs>

        {schema.relationships.map((rel, i) => {
          const geo = edgeGeometry(rel);
          if (!geo) return null;
          const c = color[rel.toTable] || '#82868f';
          const dim = selected && rel.fromTable !== selected && rel.toTable !== selected;
          return (
            <g key={i} className={`flow-edge edge-active${dim ? ' edge-dim' : ''}`}>
              <path className="flow-edge-glow" d={geo.d} stroke={c} />
              <path className="flow-edge-line" d={geo.d} stroke={c}
                markerEnd={`url(#er-arr-${PALETTE.indexOf(c) === -1 ? 0 : PALETTE.indexOf(c)})`} />
              {!dim && (
                <text x={geo.lx} y={geo.ly} fill={c} fontSize="10" textAnchor="middle"
                  fontFamily="var(--mono)" opacity="0.85">
                  {rel.fromColumn}
                </text>
              )}
            </g>
          );
        })}

        {tables.map((t) => {
          const p = positions[t.name];
          const c = color[t.name];
          const isSel = t.name === selected;
          const dimmed = selected && !related.has(t.name);
          return (
            <g key={t.name} className="map-node er-table" opacity={dimmed ? 0.22 : 1}
              onClick={() => onSelect(isSel ? null : t.name)}>
              <rect className="er-box" x={p.x} y={p.y} width={boxW} height={p.h} rx="11" fill="#161a22"
                stroke={isSel ? c : 'rgba(255,255,255,0.13)'} strokeWidth={isSel ? 1.8 : 1} />
              <rect x={p.x} y={p.y} width={boxW} height={headerH} rx="11" fill={`${c}1f`} />
              <rect x={p.x} y={p.y + headerH - 10} width={boxW} height={10} fill={`${c}1f`} />
              <rect x={p.x} y={p.y + 6} width="4" height={p.h - 12} rx="2" fill={c} opacity="0.9" />
              <text x={p.x + 14} y={p.y + 20} fill="#f4f5f7" fontSize="13" fontWeight="700"
                fontFamily="var(--mono)">{t.name}</text>
              {t.columns.map((col, ci) => (
                <text key={col.name} x={p.x + 14} y={p.y + headerH + 15 + ci * rowH} fontSize="11.3"
                  fontFamily="var(--mono)"
                  fill={col.primaryKey ? c : col.name.endsWith('_id') ? '#5fd0a5' : '#c3c6cf'}>
                  {col.primaryKey ? '🔑 ' : col.name.endsWith('_id') ? '⇢ ' : ''}{col.name}
                  <tspan fill="#82868f"> {col.type.toLowerCase()}</tspan>
                </text>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
