import { useEffect, useRef, useState } from 'react';
import { marked } from 'marked';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceDot,
} from 'recharts';

export const SERIES_COLORS = ['#3987e5', '#199e70', '#c98500', '#9085e9', '#e66767'];

/** Markdown renderer (content originates from our own backend/engine). */
export function Markdown({ text }) {
  if (!text) return null;
  return <div className="md" dangerouslySetInnerHTML={{ __html: marked.parse(text) }} />;
}

export function ConfidenceChip({ level }) {
  const label = { verified: '✓ Verified', partial: '◐ Partially verified', unverified: '△ Not verified' }[level] || level;
  return <span className={`chip ${level}`}>{label}</span>;
}

export function EvidenceCard({ e }) {
  return (
    <div className="evidence">
      <div className="label">
        {e.verified === false ? <span className="chip unverified" style={{ marginRight: 6 }}>inferred</span> : null}
        {e.label}
      </div>
      <div className="loc">{e.file}{e.line ? `:${e.line}` : ''}</div>
      {e.snippet && <div className="snippet">{e.snippet}</div>}
    </div>
  );
}

const KIND_LABELS = {
  component: 'Frontend component',
  apiFunction: 'API client function',
  endpoint: 'HTTP endpoint',
  serviceFunction: 'Service',
  repositoryFunction: 'Repository',
  table: 'Database table',
  column: 'Database column',
  middleware: 'Middleware',
};

export function TracePath({ steps }) {
  if (!steps?.length) return null;
  return (
    <div>
      {steps.map((step, i) => (
        <div className="trace-step" key={i}>
          <div className="trace-rail">
            <div className={`trace-dot ${step.node.type === 'table' || step.node.type === 'column' ? 'db' : ''}`} />
            {i < steps.length - 1 && <div className="trace-line" />}
          </div>
          <div className="trace-body">
            <div className="trace-kind">{KIND_LABELS[step.node.type] || step.node.type}</div>
            <div className="trace-label">{step.node.label}</div>
            {step.via && (
              <div className="trace-via">
                via <code>{step.via.type}</code> — <span className="mono" style={{ background: 'none', padding: 0 }}>{step.via.evidence.file}:{step.via.evidence.line}</span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DataTable({ columns, rows, max = 50 }) {
  if (!columns?.length) return null;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, max).map((row, i) => (
            <tr key={i}>{columns.map((c) => <td key={c}>{formatCell(row[c])}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatCell(v) {
  if (typeof v === 'number') return v.toLocaleString('en-US');
  return String(v ?? '');
}

const chartInk = { fill: '#82868f', fontSize: 11.5 };

/** Renders a backend chart spec: line/bar with anomaly annotations. */
export function ChartView({ spec, height = 300 }) {
  if (!spec?.data?.length) return null;
  const seriesKeys = spec.series.filter((s) => spec.data.some((d) => d[s] != null));
  const anomalies = spec.annotations || [];

  const common = (
    <>
      <CartesianGrid stroke="#2c2c2a" vertical={false} />
      <XAxis dataKey={spec.xKey} tick={chartInk} axisLine={{ stroke: '#383835' }} tickLine={false} interval="preserveStartEnd" minTickGap={26} />
      <YAxis tick={chartInk} axisLine={false} tickLine={false} width={58} tickFormatter={(v) => (typeof v === 'number' ? compact(v) : v)} />
      <Tooltip
        contentStyle={{ background: '#1c1f26', border: '1px solid rgba(255,255,255,0.18)', borderRadius: 8, fontSize: 12.5 }}
        labelStyle={{ color: '#ffffff', fontWeight: 600 }}
        itemStyle={{ color: '#c3c2b7' }}
        formatter={(v) => (typeof v === 'number' ? v.toLocaleString('en-US') : v)}
      />
      {seriesKeys.length > 1 && <Legend wrapperStyle={{ fontSize: 12, color: '#c3c2b7' }} />}
    </>
  );

  return (
    <div>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: 'var(--text-secondary)' }}>{spec.title}</div>
      <ResponsiveContainer width="100%" height={height}>
        {spec.type === 'bar' ? (
          <BarChart data={spec.data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap="25%">
            {common}
            {seriesKeys.map((s, i) => (
              <Bar key={s} dataKey={s} fill={SERIES_COLORS[i % SERIES_COLORS.length]} radius={[4, 4, 0, 0]} />
            ))}
          </BarChart>
        ) : (
          <LineChart data={spec.data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            {common}
            {seriesKeys.map((s, i) => (
              <Line
                key={s}
                type="monotone"
                dataKey={s}
                stroke={SERIES_COLORS[i % SERIES_COLORS.length]}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4.5 }}
              />
            ))}
            {anomalies.map((a, i) => {
              const row = spec.data.find((d) => d[spec.xKey] === a.x);
              if (!row) return null;
              const y = seriesKeys.length === 1 ? row[seriesKeys[0]] : Math.max(...seriesKeys.map((s) => row[s] || 0));
              return (
                <ReferenceDot
                  key={i}
                  x={a.x}
                  y={y}
                  r={5}
                  fill="#d03b3b"
                  stroke="#1a1a19"
                  strokeWidth={2}
                  label={{ value: a.label, position: 'top', fill: '#ec835a', fontSize: 11 }}
                />
              );
            })}
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function compact(v) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}k`;
  return String(v);
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="loading">
      <span className="spinner" /> {label}
    </div>
  );
}

export function ErrorBox({ error }) {
  return <div className="error-box">{String(error)}</div>;
}

export function EmptyState({ glyph = '◌', title, children }) {
  return (
    <div className="empty pop-in">
      <div className="glyph">{glyph}</div>
      <div style={{ fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 4 }}>{title}</div>
      <div style={{ fontSize: 12.8 }}>{children}</div>
    </div>
  );
}

/** Animated count-up for stat tiles. */
export function CountUp({ value, duration = 700 }) {
  const [display, setDisplay] = useState(0);
  const startRef = useRef(null);
  useEffect(() => {
    let raf;
    const target = Number(value) || 0;
    const step = (ts) => {
      if (startRef.current == null) startRef.current = ts;
      const t = Math.min(1, (ts - startRef.current) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(target * eased));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    startRef.current = null;
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{display.toLocaleString('en-US')}</>;
}
