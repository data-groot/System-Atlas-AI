import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import apiRouter from './routes/index.js';
import { getWorkspace } from './atlas/workspace.js';
import { getDb } from './store/database.js';
import { activeProvider } from './ask/llm.js';
import { PORT, MAX_ZIP_MB, MODE, ROOT } from './config.js';
import { startGuestSweeper } from './auth/guest.js';

const app = express();

// CORS: open in local dev; restrict with ALLOWED_ORIGINS=a.com,b.com when the
// frontend is served from a different origin. When the backend serves the
// built frontend itself (single-service deploy), same-origin needs no CORS.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors(allowedOrigins.length ? { origin: allowedOrigins } : {}));
app.use(express.json({ limit: '60mb' }));

app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', apiRouter);

// Serve the built frontend when it exists (single-service deployment).
// In dev the Vite server on :5173 proxies /api here instead.
const DIST = path.join(ROOT, 'frontend', 'dist');
if (fs.existsSync(path.join(DIST, 'index.html'))) {
  app.use(express.static(DIST));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST, 'index.html'));
  });
}

// Friendly errors instead of bare 413/400 pages.
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: `Upload too large. The maximum supported ZIP size is ${MAX_ZIP_MB} MB. Zip your repository without node_modules, .git, dist, build, and coverage — those are ignored during indexing anyway.`,
    });
  }
  if (err) return res.status(err.status || 500).json({ error: err.message || 'Request failed' });
  next();
});

// Build the database and index the workspace up front so the first request
// is fast and indexing errors surface at boot.
getDb();
getWorkspace();
startGuestSweeper();

app.listen(PORT, () => {
  console.log(`SystemAtlas backend listening on http://localhost:${PORT} (mode: ${MODE})`);
  const provider = activeProvider();
  console.log(`Ask Atlas LLM mode: ${provider ? `${provider} (grounded in indexed evidence)` : 'deterministic engine (set ANTHROPIC_API_KEY or GEMINI_API_KEY to enable chat)'}`);
});
