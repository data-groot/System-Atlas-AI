import { Router } from 'express';
import { getWorkspace, reindexWorkspace } from '../atlas/workspace.js';
import {
  analyzeDataset, describeDataset, histogram, statsFallbackAnswer,
  correlations, categoryFrequencies, rowOutliers,
} from '../analysis/datasetAnalysis.js';
import { aggregate, detectAnomalies, trend, chartSpec } from '../analysis/stats.js';
import { composeAnswer } from '../ask/llm.js';
import { runOrchestration } from '../agents/orchestrator.js';
import { indexDatasetText } from '../indexer/datasetIndexer.js';
import { addUpload, removeUpload } from '../store/workspaceStore.js';

const router = Router();

router.get('/datasets', (req, res) => {
  const ws = getWorkspace();
  res.json(ws.datasets.map((d) => ({ id: d.id, name: d.name, rowCount: d.rowCount, columns: d.columns, preview: d.records.slice(0, 8) })));
});

router.post('/datasets/upload', (req, res) => {
  const { name, csv } = req.body || {};
  if (!name || !csv) return res.status(400).json({ error: 'name and csv are required' });
  try {
    indexDatasetText(csv, 'validate', name); // validate before persisting
  } catch (err) {
    return res.status(400).json({ error: `Could not parse CSV: ${err.message}` });
  }
  const entry = addUpload({ name, csv });
  reindexWorkspace();
  res.status(201).json({ id: entry.id, name });
});

// Full statistical profile: exact stats, correlations, category frequencies.
router.get('/datasets/:id/stats', (req, res) => {
  const ws = getWorkspace();
  const dataset = ws.datasets.find((d) => d.id === req.params.id);
  if (!dataset) return res.status(404).json({ error: 'Dataset not found' });
  res.json({
    describe: describeDataset(dataset),
    correlations: correlations(dataset),
    categories: categoryFrequencies(dataset),
  });
});

// Deterministic explore: explicit dimension/metric/aggregation → rows + chart.
router.post('/datasets/:id/explore', (req, res) => {
  const ws = getWorkspace();
  const dataset = ws.datasets.find((d) => d.id === req.params.id);
  if (!dataset) return res.status(404).json({ error: 'Dataset not found' });
  const { dimension, metric, agg = 'sum', split = null, chartType = 'bar' } = req.body || {};
  const colNames = new Set(dataset.columns.map((c) => c.name));
  if (!colNames.has(dimension)) return res.status(400).json({ error: `Unknown dimension column "${dimension}"` });
  if (!colNames.has(metric)) return res.status(400).json({ error: `Unknown metric column "${metric}"` });
  if (split && !colNames.has(split)) return res.status(400).json({ error: `Unknown split column "${split}"` });

  const rows = aggregate(dataset, { groupBy: dimension, metric, agg, splitBy: split || null });
  const series = split
    ? [...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => k !== dimension)))]
    : [metric];
  const seriesTrend = !split && rows.length >= 3 ? trend(rows, metric) : null;
  const anomalies = !split
    ? detectAnomalies(rows, { labelKey: dimension, valueKey: metric })
    : [];
  res.json({
    rows,
    trend: seriesTrend,
    anomalies,
    chart: chartSpec({
      type: chartType === 'line' ? 'line' : 'bar',
      title: `${agg}(${metric}) by ${dimension}${split ? ` split by ${split}` : ''}`,
      data: rows,
      xKey: dimension,
      series,
      annotations: anomalies.map((a) => ({ x: a.label, label: `${a.direction} outlier` })),
    }),
  });
});

// Anomaly report.
router.get('/datasets/:id/anomalies', (req, res) => {
  const ws = getWorkspace();
  const dataset = ws.datasets.find((d) => d.id === req.params.id);
  if (!dataset) return res.status(404).json({ error: 'Dataset not found' });

  const dim = dataset.columns.find((c) => c.type === 'date')
    || dataset.columns.find((c) => c.type === 'string' && c.distinctCount <= 24);
  const seriesAnomalies = [];
  if (dim) {
    for (const col of dataset.columns.filter((c) => c.type === 'number')) {
      const rows = aggregate(dataset, { groupBy: dim.name, metric: col.name, agg: 'sum' });
      const flagged = detectAnomalies(rows, { labelKey: dim.name, valueKey: col.name });
      if (flagged.length) seriesAnomalies.push({ metric: col.name, dimension: dim.name, anomalies: flagged });
    }
  }
  res.json({
    dimension: dim?.name || null,
    seriesAnomalies,
    rowOutliers: rowOutliers(dataset),
  });
});

router.delete('/datasets/:id', (req, res) => {
  if (!req.params.id.startsWith('ds_')) return res.status(400).json({ error: 'Only uploaded datasets can be removed.' });
  removeUpload(req.params.id);
  reindexWorkspace();
  res.status(204).end();
});

// Chat-style dataset analysis. Preferred path: the Dataset Agent (multi-agent
// pipeline with verification). Fallbacks: single grounded completion, then the
// deterministic stats answer. Chart/table are always computed deterministically.
router.post('/datasets/:id/analyze', async (req, res) => {
  const ws = getWorkspace();
  const dataset = ws.datasets.find((d) => d.id === req.params.id);
  if (!dataset) return res.status(404).json({ error: 'Dataset not found' });
  const question = String(req.body?.question || 'summarize this dataset').trim();
  const history = Array.isArray(req.body?.history)
    ? req.body.history.filter((t) => t && typeof t.question === 'string' && typeof t.answer === 'string').slice(-6)
    : [];

  const det = analyzeDataset(dataset, question);
  const aggregated = det && !det.error;
  const stats = describeDataset(dataset);

  const chart = aggregated ? det.chart : histogram(dataset, question);
  const table = aggregated
    ? { columns: Object.keys(det.rows[0] || {}), rows: det.rows.slice(0, 50) }
    : { columns: ['column', 'count', 'mean', 'median', 'std', 'min', 'max'], rows: stats };

  const fallback = aggregated
    ? [
        `Computed total \`${det.metric}\` by \`${det.groupBy}\`${det.splitBy ? `, split by \`${det.splitBy}\`` : ''} over ${dataset.rowCount} rows.`,
        det.trend ? `Trend: ${det.trend.direction} (${det.trend.pctPerStep}% per period).` : '',
        det.anomalies.length
          ? `Unusual periods: ${det.anomalies.map((a) => `${a.label} (${a.direction})`).join(', ')}.`
          : 'No unusual periods detected.',
      ].filter(Boolean).join('\n\n')
    : statsFallbackAnswer(dataset);

  // Preferred: Dataset Agent through the multi-agent pipeline.
  const multi = await runOrchestration({
    question,
    history,
    context: { scope: `dataset:${dataset.id}`, label: dataset.name, detail: 'Data Explorer chat' },
    intent: 'data',
    ws,
    digest: null,
    deterministicResult: null,
    forcedPlan: ['dataset'],
  });

  if (multi) {
    return res.json({
      answer: multi.answer,
      composedBy: multi.composedBy,
      agentSteps: multi.steps,
      orchestration: multi.orchestration,
      verification: multi.verification,
      chart, table,
      trend: aggregated ? det.trend : null,
      anomalies: aggregated ? det.anomalies : [],
    });
  }

  // Fallback: single grounded completion (previous behavior).
  const { answer, composedBy } = await composeAnswer(
    question,
    {
      dataset: { id: dataset.id, name: dataset.name, rows: dataset.rowCount, columns: dataset.columns },
      exactStatsAllRows: stats,
      aggregation: aggregated
        ? { metric: det.metric, groupBy: det.groupBy, splitBy: det.splitBy, rows: det.rows.slice(0, 60), trend: det.trend, anomalies: det.anomalies, splitAnomalies: det.splitAnomalies }
        : null,
      sampleRows: dataset.records.slice(0, 25),
    },
    fallback,
    history
  );

  res.json({
    answer,
    composedBy,
    chart,
    table,
    trend: aggregated ? det.trend : null,
    anomalies: aggregated ? det.anomalies : [],
  });
});

export default router;
