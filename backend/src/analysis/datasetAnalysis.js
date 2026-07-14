import { aggregate, detectAnomalies, trend, chartSpec } from './stats.js';
import { tokenize } from '../graph/trace.js';

/**
 * Deterministic natural-language analysis over an indexed dataset.
 * Picks the metric / dimension / split from the question, aggregates,
 * runs trend + anomaly detection, and builds a chart spec.
 */
export function analyzeDataset(dataset, question) {
  const terms = tokenize(question);
  const numericCols = dataset.columns.filter((c) => c.type === 'number');
  const dateCols = dataset.columns.filter((c) => c.type === 'date');
  const catCols = dataset.columns.filter((c) => c.type === 'string');

  const metric = pickColumn(numericCols, terms) || numericCols[0];
  const timeDim = pickColumn(dateCols, terms) || dateCols[0];
  const catDim = pickColumn(catCols, terms) || catCols[0];

  if (!metric) {
    return { error: 'No numeric column found to analyze.' };
  }

  const wantsSplit = catDim && (terms.includes('region') || terms.includes('compare') || terms.includes('by') || terms.includes(singularName(catDim.name)));
  const groupBy = timeDim ? timeDim.name : catDim?.name;
  if (!groupBy) return { error: 'No dimension (date or category) column found to group by.' };

  const rows = aggregate(dataset.records ? dataset : dataset, {
    groupBy,
    metric: metric.name,
    agg: 'sum',
    splitBy: wantsSplit && groupBy !== catDim.name ? catDim.name : null,
  });

  // Total series (across splits) for trend + anomaly detection.
  const totalRows = aggregate(dataset, { groupBy, metric: metric.name, agg: 'sum' });
  const anomalies = detectAnomalies(totalRows, { labelKey: groupBy, valueKey: metric.name, threshold: 2.5 });
  const trendInfo = trend(totalRows, metric.name);

  // Per-split anomalies too, so "which region had an unusual month" works.
  const splitAnomalies = [];
  if (wantsSplit && catDim && groupBy !== catDim.name) {
    for (const value of catDim.values || []) {
      const subset = {
        ...dataset,
        records: dataset.records.filter((r) => String(r[catDim.name]) === value),
      };
      const series = aggregate(subset, { groupBy, metric: metric.name, agg: 'sum' });
      for (const a of detectAnomalies(series, { labelKey: groupBy, valueKey: metric.name, threshold: 3 })) {
        splitAnomalies.push({ ...a, segment: value });
      }
    }
  }

  const series = wantsSplit && catDim && groupBy !== catDim.name ? catDim.values || [] : [metric.name];

  return {
    dataset: { id: dataset.id, name: dataset.name, rowCount: dataset.rowCount },
    metric: metric.name,
    groupBy,
    splitBy: wantsSplit && groupBy !== catDim?.name ? catDim?.name : null,
    rows,
    trend: trendInfo,
    anomalies,
    splitAnomalies,
    chart: chartSpec({
      type: 'line',
      title: `${title(metric.name)} by ${title(groupBy)}`,
      data: rows,
      xKey: groupBy,
      series,
      annotations: anomalies.map((a) => ({ x: a.label, label: `${a.direction === 'high' ? '▲' : '▼'} unusual` })),
    }),
  };
}

/**
 * Exact descriptive statistics for every numeric column, computed over ALL
 * rows — this is what grounds chatbot answers about datasets that have no
 * groupable dimension.
 */
export function describeDataset(dataset) {
  return dataset.columns
    .filter((c) => c.type === 'number' && c.stats)
    .map((c) => ({ column: c.name, nulls: c.nullCount, ...c.stats }));
}

/**
 * Histogram spec for one numeric column (used for distribution questions
 * and as the default visual when no time/category dimension exists).
 */
export function histogram(dataset, question) {
  const numericCols = dataset.columns.filter((c) => c.type === 'number');
  const col = pickColumn(numericCols, tokenize(question)) || numericCols[0];
  if (!col?.stats) return null;
  const values = dataset.records.map((r) => Number(r[col.name])).filter((v) => !Number.isNaN(v));
  if (!values.length) return null;
  const binCount = 20;
  const { min, max } = col.stats;
  const width = (max - min) / binCount || 1;
  const bins = Array.from({ length: binCount }, (_, i) => ({
    bin: `${roundN(min + i * width)}–${roundN(min + (i + 1) * width)}`,
    rows: 0,
  }));
  for (const v of values) {
    const idx = Math.min(binCount - 1, Math.floor((v - min) / width));
    bins[idx].rows++;
  }
  return chartSpec({
    type: 'bar',
    title: `Distribution of ${col.name}`,
    data: bins,
    xKey: 'bin',
    series: ['rows'],
  });
}

function roundN(x) {
  return Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 100) / 100;
}

/** Deterministic fallback answer: a markdown stats table over all rows. */
export function statsFallbackAnswer(dataset) {
  const stats = describeDataset(dataset);
  if (!stats.length) return `**${dataset.name}** has no numeric columns to summarize.`;
  const header = '| column | count | mean | median | std | min | max |\n|---|---|---|---|---|---|---|';
  const rows = stats.map((s) => `| ${s.column} | ${s.count} | ${s.mean} | ${s.median} | ${s.std} | ${s.min} | ${s.max} |`);
  return [
    `**${dataset.name}** — ${dataset.rowCount} rows. Exact statistics computed over all rows:`,
    '',
    header,
    ...rows,
  ].join('\n');
}

function pickColumn(columns, terms) {
  for (const col of columns) {
    const nameTokens = tokenize(col.name);
    if (nameTokens.some((t) => terms.includes(t))) return col;
  }
  return null;
}

function singularName(name) {
  return tokenize(name)[0] || name;
}

function title(s) {
  return s.replace(/_/g, ' ');
}
