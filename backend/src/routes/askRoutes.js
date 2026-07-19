import { Router } from 'express';
import { getWorkspace } from '../atlas/workspace.js';
import { askAtlas } from '../ask/engine.js';

const router = Router();

router.post('/ask', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question is required' });
  const history = Array.isArray(req.body?.history)
    ? req.body.history
        .filter((t) => t && typeof t.question === 'string' && typeof t.answer === 'string')
        .slice(-6)
    : [];
  // Optional UI context: what the user is currently looking at, so questions
  // like "why is THIS endpoint connected to customers?" resolve correctly.
  const context = req.body?.context && typeof req.body.context === 'object'
    ? {
        scope: String(req.body.context.scope || ''),
        label: String(req.body.context.label || ''),
        detail: String(req.body.context.detail || ''),
      }
    : null;
  // An empty workspace has nothing to ground answers in — say so instead of
  // letting the agents reason over nothing.
  const ws = getWorkspace();
  if (ws.repos.length === 0 && ws.schema.tables.length === 0 && ws.datasets.length === 0) {
    return res.json({
      answer:
        'Your workspace is empty, so there is nothing for me to analyze yet.\n\n' +
        'Connect a source from the workspace page first:\n' +
        '- **Repository** — upload a .zip of your codebase\n' +
        '- **Database** — upload a SQLite file, or paste CREATE TABLE statements\n' +
        '- **Dataset** — upload a CSV\n\n' +
        'Once something is indexed, ask me about architecture, endpoints, data flows, or your data.',
      composedBy: 'system',
      grounded: false,
    });
  }
  try {
    res.json(await askAtlas(question, history, context));
  } catch (err) {
    console.error('askAtlas failed:', err);
    res.status(500).json({ error: 'Ask Atlas failed', detail: err.message });
  }
});

export default router;
