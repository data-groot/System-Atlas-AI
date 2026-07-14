import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { getWorkspace, reindexWorkspace } from '../atlas/workspace.js';
import { askAtlas } from '../ask/engine.js';
import { llmAvailable, activeProvider } from '../ask/llm.js';
import { computeFlows } from '../atlas/flows.js';
import { buildOnboarding } from '../atlas/onboarding.js';
import { relatedTables, indexSchemaText } from '../indexer/schemaIndexer.js';
import { indexRepo } from '../indexer/repoIndexer.js';
import { analyzeDataset, describeDataset, histogram, statsFallbackAnswer } from '../analysis/datasetAnalysis.js';
import { composeAnswer } from '../ask/llm.js';
import { validateReadOnly } from '../analysis/safeSql.js';
import { runSelect, resetDb, databaseInfo } from '../store/database.js';
import { indexDatasetText } from '../indexer/datasetIndexer.js';
import { traceConcept, describePath, tracePathsDown, tracePathsUp, findNodes } from '../graph/trace.js';
import {
  listReports, addReport, deleteReport,
  addUpload, removeUpload,
  addRepoSource, removeRepoSource, setDatabaseSource,
} from '../store/workspaceStore.js';
import { DATA_DIR } from '../config.js';

const router = Router();

// ---- workspace summary
router.get('/workspace', (req, res) => {
  const ws = getWorkspace();
  const dbInfo = databaseInfo();
  res.json({
    meta: ws.meta,
    llmEnabled: llmAvailable(),
    llmProvider: activeProvider(),
    sources: {
      repos: ws.repos.map((r) => ({
        name: r.name, kind: r.kind, stack: r.stack, files: r.files.length,
        description: r.description, origin: r.origin || 'demo',
      })),
      database: {
        tables: ws.schema.tables.length,
        relationships: ws.schema.relationships.length,
        ...dbInfo,
      },
      datasets: ws.datasets.map((d) => ({
        id: d.id, name: d.name, rows: d.rowCount, columns: d.columns.length,
        origin: d.origin || 'demo',
      })),
    },
    graph: { nodes: ws.graph.nodes.length, edges: ws.graph.edges.length },
    endpoints: ws.graph.nodes.filter((n) => n.type === 'endpoint').length,
    components: ws.graph.nodes.filter((n) => n.type === 'component').length,
  });
});

// ============================================================ source management

const NAME_RE = /^[\w][\w .-]{0,63}$/;

// Connect a repository from a local folder path.
router.post('/sources/repo', (req, res) => {
  const { name, path: repoPath } = req.body || {};
  if (!name || !NAME_RE.test(name)) return res.status(400).json({ error: 'Provide a valid repository name (letters, numbers, dashes).' });
  if (!repoPath) return res.status(400).json({ error: 'Provide the local folder path of the repository.' });
  if (nameTaken(name)) return res.status(400).json({ error: `A repository named "${name}" already exists in this workspace.` });
  let stat;
  try {
    stat = fs.statSync(repoPath);
  } catch {
    return res.status(400).json({ error: `Path not found: ${repoPath}` });
  }
  if (!stat.isDirectory()) return res.status(400).json({ error: 'The path must be a folder.' });

  // Validate by indexing before persisting.
  let indexed;
  try {
    indexed = indexRepo(repoPath, name);
  } catch (err) {
    return res.status(400).json({ error: `Could not index the repository: ${err.message}` });
  }
  if (indexed.files.length === 0) {
    return res.status(400).json({ error: 'No source files found in that folder.' });
  }

  addRepoSource({ name, path: repoPath, origin: 'path' });
  reindexWorkspace();
  res.status(201).json({ name, files: indexed.files.length, kind: indexed.kind, stack: indexed.stack });
});

// Connect a repository from an uploaded .zip (base64 in JSON).
router.post('/sources/repo/zip', (req, res) => {
  const { name, zipBase64 } = req.body || {};
  if (!name || !NAME_RE.test(name)) return res.status(400).json({ error: 'Provide a valid repository name.' });
  if (!zipBase64) return res.status(400).json({ error: 'Missing zip content.' });
  if (nameTaken(name)) return res.status(400).json({ error: `A repository named "${name}" already exists in this workspace.` });

  const targetDir = path.join(DATA_DIR, 'repos', name.replace(/[^\w.-]/g, '_'));
  try {
    const zip = new AdmZip(Buffer.from(zipBase64, 'base64'));
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
    for (const entry of zip.getEntries()) {
      const entryName = entry.entryName.replace(/\\/g, '/');
      // Zip-slip protection + skip junk.
      if (entryName.includes('..') || path.isAbsolute(entryName)) continue;
      if (/(^|\/)(node_modules|\.git|dist|build)(\/|$)/.test(entryName)) continue;
      if (entry.isDirectory) continue;
      if (entry.header.size > 2 * 1024 * 1024) continue;
      const dest = path.join(targetDir, entryName);
      if (!path.resolve(dest).startsWith(path.resolve(targetDir))) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entry.getData());
    }
  } catch (err) {
    return res.status(400).json({ error: `Could not extract the zip: ${err.message}` });
  }

  // If the zip wraps everything in a single top-level folder, index inside it.
  let repoDir = targetDir;
  const rootEntries = fs.readdirSync(targetDir, { withFileTypes: true });
  if (rootEntries.length === 1 && rootEntries[0].isDirectory()) {
    repoDir = path.join(targetDir, rootEntries[0].name);
  }

  let indexed;
  try {
    indexed = indexRepo(repoDir, name);
  } catch (err) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    return res.status(400).json({ error: `Could not index the repository: ${err.message}` });
  }
  if (indexed.files.length === 0) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    return res.status(400).json({ error: 'No source files found in the zip.' });
  }

  addRepoSource({ name, path: repoDir, origin: 'zip' });
  reindexWorkspace();
  res.status(201).json({ name, files: indexed.files.length, kind: indexed.kind, stack: indexed.stack });
});

router.delete('/sources/repo/:name', (req, res) => {
  const entry = removeRepoSource(req.params.name);
  // Clean up extracted zips (never user's own folders).
  if (entry?.origin === 'zip') {
    const extractedRoot = path.join(DATA_DIR, 'repos');
    if (path.resolve(entry.path).startsWith(path.resolve(extractedRoot))) {
      const topLevel = path.resolve(entry.path).slice(path.resolve(extractedRoot).length + 1).split(path.sep)[0];
      fs.rmSync(path.join(extractedRoot, topLevel), { recursive: true, force: true });
    }
  }
  reindexWorkspace();
  res.status(204).end();
});

// Connect a database: a SQLite file (live queries) or DDL text (schema only).
router.post('/sources/database', (req, res) => {
  const { type } = req.body || {};
  if (type === 'sqlite') {
    const dbPath = req.body.path;
    if (!dbPath || !fs.existsSync(dbPath)) return res.status(400).json({ error: `SQLite file not found: ${dbPath}` });
    setDatabaseSource({ type: 'sqlite', path: dbPath });
    resetDb();
    try {
      const ws = reindexWorkspace();
      if (ws.meta.sourceErrors.some((e) => e.source === 'database')) {
        throw new Error(ws.meta.sourceErrors.find((e) => e.source === 'database').error);
      }
      return res.status(201).json({ connected: 'sqlite', tables: ws.schema.tables.length });
    } catch (err) {
      setDatabaseSource(null);
      resetDb();
      reindexWorkspace();
      return res.status(400).json({ error: `Could not read that SQLite database: ${err.message}` });
    }
  }
  if (type === 'ddl') {
    const { ddl, name } = req.body;
    if (!ddl) return res.status(400).json({ error: 'Provide the DDL (CREATE TABLE statements).' });
    const parsed = indexSchemaText(ddl, name || 'uploaded DDL');
    if (parsed.tables.length === 0) return res.status(400).json({ error: 'No CREATE TABLE statements could be parsed from that DDL.' });
    setDatabaseSource({ type: 'ddl', ddl, name: name || 'uploaded DDL' });
    resetDb();
    const ws = reindexWorkspace();
    return res.status(201).json({ connected: 'ddl', tables: ws.schema.tables.length });
  }
  res.status(400).json({ error: 'type must be "sqlite" or "ddl"' });
});

router.delete('/sources/database', (req, res) => {
  setDatabaseSource(null);
  resetDb();
  reindexWorkspace();
  res.status(204).end();
});

function nameTaken(name) {
  return getWorkspace().repos.some((r) => r.name.toLowerCase() === name.toLowerCase());
}

// ---- repositories
router.get('/repos', (req, res) => {
  const ws = getWorkspace();
  res.json(
    ws.repos.map((r) => ({
      name: r.name,
      kind: r.kind,
      stack: r.stack,
      version: r.version,
      description: r.description,
      dependencies: r.dependencies,
      entryPoints: r.entryPoints,
      envVars: r.envVars,
      endpoints: r.endpoints,
      apiClientFunctions: r.apiClientFunctions,
      files: r.files.map((f) => ({
        path: f.path,
        loc: f.loc,
        isComponent: f.isComponent,
        exports: f.exportedFunctions.map((e) => e.name),
        imports: f.imports.filter((i) => i.from.startsWith('.')).map((i) => i.from),
        sqlCount: f.sql.length,
      })),
    }))
  );
});

router.get('/repos/:name/file', (req, res) => {
  const ws = getWorkspace();
  const repo = ws.repos.find((r) => r.name === req.params.name);
  const file = repo?.files.find((f) => f.path === req.query.path);
  if (!file) return res.status(404).json({ error: 'File not found in index' });
  res.json({ path: file.path, repo: repo.name, source: file.source, loc: file.loc });
});

// ---- schema
router.get('/schema', (req, res) => {
  const ws = getWorkspace();
  const usage = {};
  for (const edge of ws.graph.edges) {
    if ((edge.type === 'reads' || edge.type === 'writes') && edge.to.startsWith('table:')) {
      const table = edge.to.slice('table:'.length);
      if (!usage[table]) usage[table] = [];
      usage[table].push({ fn: edge.from.split('#')[1] || edge.from, type: edge.type, file: edge.evidence.file, line: edge.evidence.line });
    }
  }
  res.json({
    tables: ws.schema.tables.map((t) => ({ ...t, related: relatedTables(ws.schema, t.name), usage: usage[t.name] || [] })),
    relationships: ws.schema.relationships,
    indexes: ws.schema.indexes,
  });
});

// ---- graph / architecture map
router.get('/graph', (req, res) => {
  const ws = getWorkspace();
  res.json(ws.graph);
});

// ---- request flows
router.get('/flows', (req, res) => {
  res.json(computeFlows(getWorkspace()));
});

// ---- tracing
router.post('/trace', (req, res) => {
  const ws = getWorkspace();
  const { query, nodeId, direction } = req.body || {};
  if (nodeId) {
    const node = ws.index.byId.get(nodeId);
    if (!node) return res.status(404).json({ error: 'Unknown node' });
    const paths =
      direction === 'up'
        ? tracePathsUp(ws.index, nodeId, ['component'])
        : tracePathsDown(ws.index, nodeId, ['column', 'table']);
    return res.json({ node, traces: paths.slice(0, 8).map((p) => describePath(ws.index, p)) });
  }
  if (!query) return res.status(400).json({ error: 'Provide query or nodeId' });
  const result = traceConcept(ws.index, query);
  res.json({
    fullyVerified: result.fullyVerified,
    traces: result.paths.slice(0, 6).map((p) => describePath(ws.index, p.path)),
    uiCandidates: result.uiCandidates,
    dataCandidates: result.dataCandidates,
  });
});

// ---- node search (for map interactions)
router.get('/search', (req, res) => {
  const ws = getWorkspace();
  const results = findNodes(ws.index, String(req.query.q || ''), null, 15);
  res.json(results.map((r) => ({ ...r.node, score: r.score })));
});

// ---- datasets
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

router.delete('/datasets/:id', (req, res) => {
  if (!req.params.id.startsWith('ds_')) return res.status(400).json({ error: 'Only uploaded datasets can be removed.' });
  removeUpload(req.params.id);
  reindexWorkspace();
  res.status(204).end();
});

// Chat-style dataset analysis: exact stats are always computed over all rows;
// the aggregation pipeline runs when the data has a groupable dimension; the
// LLM (when configured) composes the answer over whichever evidence exists.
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

// ---- safe SQL against the demo DB
router.post('/query', (req, res) => {
  const check = validateReadOnly(String(req.body?.sql || ''));
  if (!check.ok) return res.status(400).json({ error: check.reason });
  try {
    const rows = runSelect(check.sql);
    res.json({ sql: check.sql, rows, columns: Object.keys(rows[0] || {}) });
  } catch (err) {
    res.status(400).json({ error: `SQL error: ${err.message}` });
  }
});

// ---- ask atlas
router.post('/ask', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question is required' });
  const history = Array.isArray(req.body?.history)
    ? req.body.history
        .filter((t) => t && typeof t.question === 'string' && typeof t.answer === 'string')
        .slice(-6)
    : [];
  try {
    res.json(await askAtlas(question, history));
  } catch (err) {
    console.error('askAtlas failed:', err);
    res.status(500).json({ error: 'Ask Atlas failed', detail: err.message });
  }
});

// ---- onboarding
router.post('/onboarding', (req, res) => {
  res.json(buildOnboarding(getWorkspace(), req.body || {}));
});

// ---- reports
router.get('/reports', (req, res) => res.json(listReports()));
router.post('/reports', (req, res) => {
  const { title, content } = req.body || {};
  if (!title || !content) return res.status(400).json({ error: 'title and content are required' });
  res.status(201).json(addReport({ title, content }));
});
router.delete('/reports/:id', (req, res) => {
  deleteReport(req.params.id);
  res.status(204).end();
});

export default router;
