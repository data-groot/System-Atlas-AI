import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Loading, ErrorBox, DataTable, ChartView } from '../components/shared.jsx';
import FindingsList from '../components/FindingsList.jsx';
import { useAtlas } from '../context/AtlasContext.jsx';

const TABS = ['overview', 'columns', 'statistics', 'explore', 'anomalies', 'findings'];
const TAB_LABELS = {
  overview: 'Overview', columns: 'Columns', statistics: 'Statistics',
  explore: 'Explore', anomalies: 'Anomalies', findings: 'Findings',
};

/** Dedicated analytics workspace for one CSV dataset. */
export default function DatasetWorkspace() {
  const { id, tab = 'overview' } = useParams();
  const dsId = decodeURIComponent(id);
  const [dataset, setDataset] = useState(null);
  const [stats, setStats] = useState(null);
  const [anomalies, setAnomalies] = useState(null);
  const [findings, setFindings] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const atlas = useAtlas();

  useEffect(() => {
    Promise.all([api.datasets(), api.datasetStats(dsId), api.datasetAnomalies(dsId), api.findings(`dataset:${dsId}`)])
      .then(([all, st, an, fi]) => {
        const found = all.find((d) => d.id === dsId);
        if (!found) throw new Error('Dataset not found.');
        setDataset(found);
        setStats(st);
        setAnomalies(an);
        setFindings(fi);
      })
      .catch(setError);
  }, [dsId]);

  useEffect(() => {
    if (!dataset) return;
    atlas.setContext({
      scope: `dataset:${dataset.id}`,
      label: dataset.name,
      detail: `${dataset.rowCount} rows · ${TAB_LABELS[tab]} tab`,
      suggestions: [
        `Summarize the ${dataset.name} dataset`,
        'Are there outliers in this dataset?',
        'Which columns look correlated?',
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset, tab]);

  if (error) return <><Link className="back-link" to="/">← Overview</Link><ErrorBox error={error} /></>;
  if (!dataset || !stats || !anomalies || !findings) return <Loading label="Profiling dataset…" />;

  const dateCol = dataset.columns.find((c) => c.type === 'date');
  const timeRange = dateCol?.range || null;
  const missing = dataset.columns.reduce((n, c) => n + c.nullCount, 0);

  return (
    <>
      <Link className="back-link" to="/">← Overview</Link>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="page-title">{dataset.name}</h1>
        <span className="chip kind">CSV</span>
        <span className="chip verified">✓ profiled</span>
        <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
          {dataset.rowCount.toLocaleString()} rows × {dataset.columns.length} columns
        </span>
      </div>

      <div className="tabs" style={{ marginTop: 14 }}>
        {TABS.map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`}
            onClick={() => navigate(`/sources/dataset/${encodeURIComponent(dsId)}/${t}`)}>
            {TAB_LABELS[t]}{t === 'findings' && findings.length > 0 ? ` (${findings.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="fade-in">
          <div className="catalog-facts" style={{ marginBottom: 14 }}>
            <Fact label="rows" value={dataset.rowCount.toLocaleString()} />
            <Fact label="columns" value={dataset.columns.length} />
            <Fact label="numeric" value={dataset.columns.filter((c) => c.type === 'number').length} />
            <Fact label="categorical" value={dataset.columns.filter((c) => c.type === 'string').length} />
            <Fact label="date" value={dataset.columns.filter((c) => c.type === 'date').length} />
            <Fact label="missing values" value={missing} />
          </div>
          {timeRange && (
            <div className="card">
              <h3>Time range</h3>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                <code>{dateCol.name}</code> spans <strong>{timeRange[0]}</strong> → <strong>{timeRange[1]}</strong>
              </div>
            </div>
          )}
          <div className="card">
            <h3>Preview</h3>
            <DataTable columns={dataset.columns.map((c) => c.name)} rows={dataset.preview} max={8} />
          </div>
        </div>
      )}

      {tab === 'columns' && (
        <div className="fade-in card">
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Column</th><th>Type</th><th>Nulls</th><th>Unique</th><th>Range</th><th>Examples</th></tr></thead>
              <tbody>
                {dataset.columns.map((c) => (
                  <tr key={c.name}>
                    <td className="mono" style={{ background: 'none' }}>{c.name}</td>
                    <td>{c.type}</td>
                    <td>{c.nullCount}</td>
                    <td>{c.distinctCount}</td>
                    <td style={{ fontSize: 12 }}>
                      {c.stats ? `${c.stats.min.toLocaleString()} … ${c.stats.max.toLocaleString()}` : '—'}
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {c.values ? c.values.slice(0, 5).join(', ') : c.stats ? `μ ${c.stats.mean.toLocaleString()}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'statistics' && (
        <div className="fade-in">
          <div className="card">
            <h3>Descriptive statistics — exact, over all {dataset.rowCount.toLocaleString()} rows</h3>
            <DataTable
              columns={['column', 'count', 'mean', 'median', 'std', 'min', 'max', 'p25', 'p75']}
              rows={stats.describe}
              max={40}
            />
          </div>
          <div className="grid cols-2">
            <div className="card">
              <h3>Correlations (Pearson)</h3>
              {stats.correlations.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Fewer than two numeric columns.</div>}
              {stats.correlations.map((c, i) => (
                <div key={i} style={{ fontSize: 13, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <code>{c.a}</code> ↔ <code>{c.b}</code>
                  <span className={`chip ${Math.abs(c.r) > 0.7 ? 'accent' : 'kind'}`}>r = {c.r}</span>
                </div>
              ))}
            </div>
            <div className="card">
              <h3>Category frequencies</h3>
              {stats.categories.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No categorical columns.</div>}
              {stats.categories.map((cat) => (
                <div key={cat.column} style={{ marginBottom: 10 }}>
                  <div style={{ fontWeight: 650, fontSize: 12.7, marginBottom: 4 }}><code>{cat.column}</code></div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {cat.values.map((v) => <span key={v.value} className="chip kind">{v.value} · {v.count}</span>)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'explore' && <ExploreTab dataset={dataset} atlas={atlas} />}

      {tab === 'anomalies' && (
        <div className="fade-in">
          {anomalies.seriesAnomalies.length === 0 && anomalies.rowOutliers.length === 0 && (
            <div className="card" style={{ color: 'var(--text-muted)' }}>No anomalies detected with robust z-scores.</div>
          )}
          {anomalies.seriesAnomalies.map((s) => (
            <div className="card" key={s.metric}>
              <h3>Unusual {anomalies.dimension} values for <code>{s.metric}</code></h3>
              {s.anomalies.map((a) => (
                <div key={a.label} style={{ fontSize: 13, marginBottom: 4 }}>
                  <span className={`chip ${a.direction === 'high' ? 'partial' : 'unverified'}`}>{a.direction}</span>{' '}
                  <strong>{a.label}</strong> — {a.value.toLocaleString()} (robust z = {a.score})
                </div>
              ))}
              <button className="ghost" style={{ marginTop: 8, fontSize: 12 }}
                onClick={() => atlas.openWith(null, `Investigate the anomalies in ${s.metric} by ${anomalies.dimension} in the ${dataset.name} dataset.`)}>
                ✦ Investigate anomalies
              </button>
            </div>
          ))}
          {anomalies.rowOutliers.length > 0 && (
            <div className="card">
              <h3>Row-level outliers</h3>
              {anomalies.rowOutliers.map((o) => (
                <div key={o.column} style={{ fontSize: 13, marginBottom: 4 }}>
                  <code>{o.column}</code> — {o.count} outlier row(s), e.g. {o.examples.map((e) => e.value.toLocaleString()).join(', ')}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'findings' && <div className="fade-in"><FindingsList findings={findings} /></div>}
    </>
  );
}

// ------------------------------------------------------------------- explore

function ExploreTab({ dataset, atlas }) {
  const dims = dataset.columns.filter((c) => c.type === 'date' || c.type === 'string');
  const metrics = dataset.columns.filter((c) => c.type === 'number');
  const [dimension, setDimension] = useState(dims[0]?.name || '');
  const [metric, setMetric] = useState(metrics[0]?.name || '');
  const [agg, setAgg] = useState('sum');
  const [split, setSplit] = useState('');
  const [chartType, setChartType] = useState('line');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const canRun = dimension && metric;

  async function run() {
    if (!canRun) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api.exploreDataset(dataset.id, { dimension, metric, agg, split: split || null, chartType }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { if (canRun) run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!dims.length || !metrics.length) {
    return (
      <div className="fade-in card" style={{ color: 'var(--text-muted)' }}>
        Explore needs at least one dimension (date or category column) and one numeric metric.
        This dataset has {metrics.length} numeric and {dims.length} dimension column(s) — use the Statistics and Anomalies tabs instead.
      </div>
    );
  }

  return (
    <div className="fade-in">
      <div className="card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Select label="Dimension" value={dimension} onChange={setDimension} options={dims.map((c) => c.name)} />
        <Select label="Metric" value={metric} onChange={setMetric} options={metrics.map((c) => c.name)} />
        <Select label="Aggregation" value={agg} onChange={setAgg} options={['sum', 'mean', 'count']} />
        <Select label="Split by" value={split} onChange={setSplit} options={['', ...dims.filter((c) => c.name !== dimension).map((c) => c.name)]} />
        <Select label="Chart" value={chartType} onChange={setChartType} options={['line', 'bar']} />
        <button className="primary" onClick={run} disabled={busy || !canRun}>{busy ? 'Computing…' : 'Compute'}</button>
      </div>

      {error && <ErrorBox error={error} />}

      {result && (
        <div className="card pop-in">
          <ChartView spec={result.chart} height={320} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
            {result.trend && <span className="chip kind">trend: {result.trend.direction} ({result.trend.pctPerStep}%/step)</span>}
            {result.anomalies.map((a) => <span key={a.label} className="chip partial">⚠ {a.label} ({a.direction})</span>)}
            <span style={{ flex: 1 }} />
            <button className="ghost" style={{ fontSize: 12 }}
              onClick={() => atlas.openWith(null, `Explain the pattern in ${agg}(${metric}) by ${dimension}${split ? ` split by ${split}` : ''} in the ${dataset.name} dataset.`)}>
              ✦ Explain this pattern
            </button>
          </div>
          <details style={{ marginTop: 10 }}>
            <summary style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>Underlying rows ({result.rows.length})</summary>
            <div style={{ marginTop: 8 }}>
              <DataTable columns={Object.keys(result.rows[0] || {})} rows={result.rows} max={40} />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 4 }}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o === '' ? '(none)' : o}</option>)}
      </select>
    </label>
  );
}

function Fact({ label, value }) {
  return (
    <div className="fact">
      <div className="fact-value">{value}</div>
      <div className="fact-label">{label}</div>
    </div>
  );
}
