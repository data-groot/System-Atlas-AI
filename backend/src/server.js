import express from 'express';
import cors from 'cors';
import apiRouter from './routes/api.js';
import { getWorkspace } from './atlas/workspace.js';
import { getDb } from './store/database.js';
import { activeProvider } from './ask/llm.js';
import { PORT } from './config.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '60mb' }));

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', apiRouter);

// Build the demo database and index the workspace up front so the first
// request is fast and indexing errors surface at boot.
getDb();
getWorkspace();

app.listen(PORT, () => {
  console.log(`SystemAtlas backend listening on http://localhost:${PORT}`);
  const provider = activeProvider();
  console.log(`Ask Atlas LLM mode: ${provider ? `${provider} (grounded in indexed evidence)` : 'deterministic engine (set ANTHROPIC_API_KEY or GEMINI_API_KEY to enable chat)'}`);
});
