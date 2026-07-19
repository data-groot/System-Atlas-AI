import { z } from 'zod';
import { defineTool } from './util.js';
import { describeDataset, correlations, categoryFrequencies, rowOutliers } from '../../analysis/datasetAnalysis.js';
import { aggregate, detectAnomalies, trend } from '../../analysis/stats.js';

function findDataset(ws, name) {
  if (!name) return ws.datasets[0];
  return ws.datasets.find((d) => d.id === name || d.name.toLowerCase().includes(name.toLowerCase()));
}

/** Tools over connected CSV datasets — exact statistics, never estimates. */
export function datasetTools(ws, steps, agent) {
  return [
    defineTool(steps, agent, {
      name: 'dataset_profile',
      description: 'Full statistical profile of a dataset: exact per-column stats over ALL rows, Pearson correlations, and category frequencies.',
      schema: z.object({ dataset: z.string().optional().describe('Dataset name (fuzzy) — omit for the first dataset') }),
    }, ({ dataset }) => {
      const ds = findDataset(ws, dataset);
      if (!ds) return { error: `Dataset not found. Available: ${ws.datasets.map((d) => d.name).join(', ')}` };
      return {
        dataset: ds.name, rows: ds.rowCount,
        columns: ds.columns.map((c) => ({ name: c.name, type: c.type, nulls: c.nullCount, range: c.range })),
        exactStatsAllRows: describeDataset(ds),
        correlations: correlations(ds).slice(0, 8),
        categories: categoryFrequencies(ds),
      };
    }),

    defineTool(steps, agent, {
      name: 'dataset_aggregate',
      description: 'Group a metric by a dimension (exact computation): sum/mean/count, optional split column. Returns rows, trend, and robust-z anomalies.',
      schema: z.object({
        dataset: z.string().optional(),
        dimension: z.string(),
        metric: z.string(),
        agg: z.enum(['sum', 'mean', 'count']).optional(),
        split: z.string().optional(),
      }),
    }, ({ dataset, dimension, metric, agg = 'sum', split }) => {
      const ds = findDataset(ws, dataset);
      if (!ds) return { error: 'Dataset not found.' };
      const cols = new Set(ds.columns.map((c) => c.name));
      if (!cols.has(dimension)) return { error: `Unknown dimension "${dimension}". Columns: ${[...cols].join(', ')}` };
      if (!cols.has(metric)) return { error: `Unknown metric "${metric}".` };
      const rows = aggregate(ds, { groupBy: dimension, metric, agg, splitBy: split || null });
      return {
        rows: rows.slice(0, 60),
        trend: !split && rows.length >= 3 ? trend(rows, metric) : null,
        anomalies: !split ? detectAnomalies(rows, { labelKey: dimension, valueKey: metric }) : [],
      };
    }),

    defineTool(steps, agent, {
      name: 'dataset_anomalies',
      description: 'Anomaly report: unusual dimension values per numeric metric (robust z-scores) plus row-level outliers.',
      schema: z.object({ dataset: z.string().optional() }),
    }, ({ dataset }) => {
      const ds = findDataset(ws, dataset);
      if (!ds) return { error: 'Dataset not found.' };
      const dim = ds.columns.find((c) => c.type === 'date')
        || ds.columns.find((c) => c.type === 'string' && c.distinctCount <= 24);
      const seriesAnomalies = [];
      if (dim) {
        for (const col of ds.columns.filter((c) => c.type === 'number')) {
          const rows = aggregate(ds, { groupBy: dim.name, metric: col.name, agg: 'sum' });
          const flagged = detectAnomalies(rows, { labelKey: dim.name, valueKey: col.name });
          if (flagged.length) seriesAnomalies.push({ metric: col.name, dimension: dim.name, anomalies: flagged });
        }
      }
      return { dimension: dim?.name || null, seriesAnomalies, rowOutliers: rowOutliers(ds) };
    }),
  ];
}
