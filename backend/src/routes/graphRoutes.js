import { Router } from 'express';
import { getWorkspace } from '../atlas/workspace.js';
import { computeFlows } from '../atlas/flows.js';
import { traceConcept, describePath, tracePathsDown, tracePathsUp } from '../graph/trace.js';
import { blastRadius, impactSuggestions } from '../graph/impact.js';
import { computeDrift } from '../analysis/drift.js';
import { getDb } from '../store/database.js';

const router = Router();

router.get('/graph', (req, res) => {
  res.json(getWorkspace().graph);
});

router.get('/flows', (req, res) => {
  res.json(computeFlows(getWorkspace()));
});

router.post('/trace', (req, res) => {
  const ws = getWorkspace();
  const { query, nodeId, direction } = req.body || {};
  if (nodeId) {
    const node = ws.index.byId.get(nodeId);
    if (!node) return res.status(404).json({ error: 'Unknown node' });
    let paths;
    if (direction === 'up') {
      // Consumers end at UI components when they exist; Python clients
      // (Streamlit, scripts) have no component layer — fall back to the
      // API function callers so the trace isn't reported as empty.
      paths = tracePathsUp(ws.index, nodeId, ['component']);
      if (!paths.length) paths = tracePathsUp(ws.index, nodeId, ['apiFunction']);
    } else {
      paths = tracePathsDown(ws.index, nodeId, ['column', 'table']);
    }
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

// Blast radius: everything that depends on a node (POST: node ids contain '/' and spaces).
router.post('/impact', (req, res) => {
  const nodeId = req.body?.nodeId;
  if (typeof nodeId !== 'string' || !nodeId) return res.status(400).json({ error: 'Provide nodeId' });
  const result = blastRadius(getWorkspace().index, nodeId);
  if (!result) return res.status(404).json({ error: 'Unknown node' });
  res.json(result);
});

router.get('/impact/suggestions', (req, res) => {
  res.json(impactSuggestions(getWorkspace().index));
});

// Drift Radar: code assumptions vs the schema and live data. Cached on the
// workspace, which is rebuilt whenever a source changes.
router.get('/drift', (req, res) => {
  const ws = getWorkspace();
  ws.drift ??= computeDrift(ws, getDb());
  res.json(ws.drift);
});

export default router;
