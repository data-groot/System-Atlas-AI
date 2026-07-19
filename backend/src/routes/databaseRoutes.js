import { Router } from 'express';
import { getWorkspace } from '../atlas/workspace.js';
import { relatedTables } from '../indexer/schemaIndexer.js';
import { validateReadOnly } from '../analysis/safeSql.js';
import { runSelect } from '../store/database.js';

const router = Router();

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

// Safe SQL against the connected database (read-only gate).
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

export default router;
