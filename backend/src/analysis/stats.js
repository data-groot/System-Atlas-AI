/**
 * Deterministic statistics over indexed datasets: aggregation, trends,
 * and anomaly detection. Chart specs are plain JSON the frontend renders.
 */

export function aggregate(dataset, { groupBy, metric, agg = 'sum', splitBy = null }) {
  const groups = new Map();
  for (const rec of dataset.records) {
    const key = String(rec[groupBy]);
    const split = splitBy ? String(rec[splitBy]) : '_';
    if (!groups.has(key)) groups.set(key, new Map());
    const inner = groups.get(key);
    if (!inner.has(split)) inner.set(split, []);
    inner.get(split).push(Number(rec[metric]) || 0);
  }
  const rows = [...groups.entries()]
    .map(([key, inner]) => {
      const row = { [groupBy]: key };
      for (const [split, values] of inner.entries()) {
        const v =
          agg === 'mean'
            ? values.reduce((a, b) => a + b, 0) / values.length
            : agg === 'count'
              ? values.length
              : values.reduce((a, b) => a + b, 0);
        row[split === '_' ? metric : split] = Math.round(v * 100) / 100;
      }
      return row;
    })
    .sort((a, b) => String(a[groupBy]).localeCompare(String(b[groupBy])));
  return rows;
}

/**
 * Anomaly detection on a numeric series using robust z-scores
 * (median + MAD), which tolerates the anomalies themselves.
 */
export function detectAnomalies(points, { labelKey, valueKey, threshold = 3 }) {
  const values = points.map((p) => Number(p[valueKey]));
  const med = median(values);
  const deviations = values.map((v) => Math.abs(v - med));
  const mad = median(deviations) || 1e-9;

  return points
    .map((p, i) => {
      const score = (0.6745 * (values[i] - med)) / mad;
      return {
        label: p[labelKey],
        value: values[i],
        score: Math.round(score * 100) / 100,
        direction: score > 0 ? 'high' : 'low',
      };
    })
    .filter((p) => Math.abs(p.score) >= threshold)
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score));
}

/** Least-squares slope over an ordered series, as % change per step of the mean. */
export function trend(points, valueKey) {
  const ys = points.map((p) => Number(p[valueKey]));
  const n = ys.length;
  if (n < 3) return null;
  const xs = ys.map((_, i) => i);
  const xMean = (n - 1) / 2;
  const yMean = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - xMean) * (ys[i] - yMean);
    den += (xs[i] - xMean) ** 2;
  }
  const slope = num / den;
  return {
    slope: Math.round(slope * 100) / 100,
    pctPerStep: Math.round((slope / yMean) * 10000) / 100,
    direction: slope > 0 ? 'increasing' : slope < 0 ? 'decreasing' : 'flat',
  };
}

/** Build a chart spec (rendered by the frontend). */
export function chartSpec({ type, title, data, xKey, series, annotations = [] }) {
  return { type, title, data, xKey, series, annotations };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
