import { Router } from 'express';
import { getWorkspace } from '../atlas/workspace.js';

const router = Router();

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

export default router;
