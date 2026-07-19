import { Router } from 'express';
import { getWorkspace } from '../atlas/workspace.js';
import { llmAvailable, activeProvider } from '../ask/llm.js';
import { databaseInfo } from '../store/database.js';
import { computeFindings } from '../analysis/findings.js';
import { findNodes } from '../graph/trace.js';
import { searchCode } from '../services/codeSearch.js';
import { MODE } from '../config.js';

const router = Router();

// ---- workspace summary
router.get('/workspace', (req, res) => {
  const ws = getWorkspace();
  const dbInfo = databaseInfo();
  res.json({
    meta: ws.meta,
    mode: MODE,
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

// ---- source catalog: one entry per connected source, with health + counts
router.get('/sources', (req, res) => {
  const ws = getWorkspace();
  const dbInfo = databaseInfo();
  const errorFor = (key) => ws.meta.sourceErrors.find((e) => e.source === key)?.error || null;
  const catalog = [];

  for (const r of ws.repos) {
    const components = r.files.filter((f) => f.isComponent).length;
    const functions = r.files.reduce((n, f) => n + f.exportedFunctions.length, 0);
    catalog.push({
      kind: 'repo', id: r.name, name: r.name,
      type: r.kind, stack: r.stack, origin: r.origin || 'demo',
      files: r.files.length, components, functions,
      endpoints: (r.endpoints || []).length,
      apiCalls: (r.apiClientFunctions || []).length,
      health: errorFor(`repo:${r.name}`) ? 'error' : 'healthy',
      healthDetail: errorFor(`repo:${r.name}`),
      lastIndexed: ws.meta.indexedAt,
    });
  }

  // No card at all when nothing is connected (production mode, empty workspace).
  if (dbInfo.active !== 'none') {
    catalog.push({
      kind: 'database', id: 'database', name: dbInfo.label,
      type: dbInfo.active === 'ddl' ? 'DDL (schema-only)' : 'SQLite',
      origin: dbInfo.custom ? 'user' : 'demo',
      tables: ws.schema.tables.length,
      relationships: ws.schema.relationships.length,
      readOnly: true,
      liveQueries: dbInfo.liveQueries,
      health: errorFor('database') ? 'error' : 'healthy',
      healthDetail: errorFor('database'),
      lastIndexed: ws.meta.indexedAt,
    });
  }

  for (const d of ws.datasets) {
    const missing = d.columns.reduce((n, c) => n + c.nullCount, 0);
    catalog.push({
      kind: 'dataset', id: d.id, name: d.name,
      type: 'CSV', origin: d.origin || 'demo',
      rows: d.rowCount, columns: d.columns.length,
      columnTypes: {
        number: d.columns.filter((c) => c.type === 'number').length,
        date: d.columns.filter((c) => c.type === 'date').length,
        string: d.columns.filter((c) => c.type === 'string').length,
      },
      missingValues: missing,
      health: 'profiled',
      lastIndexed: ws.meta.indexedAt,
    });
  }

  res.json({ workspace: ws.meta.name, indexedAt: ws.meta.indexedAt, mode: MODE, sources: catalog });
});

// ---- deterministic findings (optionally filtered by scope)
router.get('/findings', (req, res) => {
  const ws = getWorkspace();
  let findings = computeFindings(ws);
  if (req.query.scope) findings = findings.filter((f) => f.scope === req.query.scope);
  res.json(findings);
});

// ---- global search: graph nodes + code lines (single implementation)
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ nodes: [], code: [] });
  const ws = getWorkspace();
  const nodes = findNodes(ws.index, q, null, 12).map(({ node, score }) => ({
    id: node.id, type: node.type, label: node.label, file: node.file || null, line: node.line || null, score,
  }));
  res.json({ nodes, code: searchCode(ws, q, { limit: 20 }) });
});

export default router;
