import express, { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { getWorkspace, reindexWorkspace } from '../atlas/workspace.js';
import { indexRepo } from '../indexer/repoIndexer.js';
import { indexSchemaText } from '../indexer/schemaIndexer.js';
import { resetDb } from '../store/database.js';
import { addRepoSource, removeRepoSource, setDatabaseSource, getSources, userDir } from '../store/workspaceStore.js';
import { DATA_DIR, MAX_ZIP_MB, MAX_DB_MB, IS_DEMO } from '../config.js';

/** Extraction/upload roots for the current user (legacy shared root kept so
 * pre-auth demo sources still clean up correctly on removal). */
const repoRoots = () => [path.join(userDir(), 'repos'), path.join(DATA_DIR, 'repos')];
const dbRoots = () => [path.join(userDir(), 'databases'), path.join(DATA_DIR, 'databases')];

/** The root that actually contains `p`, or null — guards against deleting
 * anything outside the current user's space. */
function containingRoot(roots, p) {
  const rp = path.resolve(p);
  return roots.map((r) => path.resolve(r)).find((r) => rp.startsWith(r + path.sep) || rp === r) || null;
}

const router = Router();
const NAME_RE = /^[\w][\w .-]{0,63}$/;

// Connect a repository from a local folder path. Dev/demo only — a hosted
// public instance must never index paths on the server's own filesystem.
router.post('/sources/repo', (req, res) => {
  if (!IS_DEMO) {
    return res.status(403).json({ error: 'Local folder paths are not available in hosted mode. Upload the repository as a .zip instead.' });
  }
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

/** Shared zip-connect pipeline: extract (guarded) → index → persist → reindex. */
function connectZipBuffer(name, buffer, res) {
  if (!name || !NAME_RE.test(name)) return res.status(400).json({ error: 'Provide a valid repository name.' });
  if (!buffer?.length) return res.status(400).json({ error: 'Missing zip content.' });
  if (nameTaken(name)) return res.status(400).json({ error: `A repository named "${name}" already exists in this workspace.` });

  const targetDir = path.join(userDir(), 'repos', name.replace(/[^\w.-]/g, '_'));
  let macMeta = 0;
  try {
    const zip = new AdmZip(buffer);
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
    for (const entry of zip.getEntries()) {
      const entryName = entry.entryName.replace(/\\/g, '/');
      // Zip-slip protection + skip junk.
      if (entryName.includes('..') || path.isAbsolute(entryName)) continue;
      if (/(^|\/)(node_modules|\.git|dist|build|coverage|__pycache__|venv|\.venv|site-packages|dist-packages|__MACOSX)(\/|$)/.test(entryName)) continue;
      if (entry.isDirectory) continue;
      const base = entryName.split('/').pop();
      if (base.startsWith('._') || base === '.DS_Store') { macMeta++; continue; } // macOS metadata, never source
      if (entry.header.size > 5 * 1024 * 1024) continue; // per-file cap: source files are small; big entries are binaries/media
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
    return res.status(400).json({
      error: macMeta
        ? `This zip only contains macOS metadata files (${macMeta} "._" files), not your code. That happens when a folder is zipped while its files are online-only in iCloud or OneDrive. Upload the folder instead, or make the files available offline and zip again.`
        : 'No source files found in the zip.',
    });
  }

  addRepoSource({ name, path: repoDir, origin: 'zip' });
  reindexWorkspace();
  res.status(201).json({ name, files: indexed.files.length, kind: indexed.kind, stack: indexed.stack });
}

// Preferred upload: raw zip bytes (no base64 inflation) — supports large repos.
router.post(
  '/sources/repo/zip-binary',
  express.raw({
    type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
    limit: `${MAX_ZIP_MB}mb`,
  }),
  (req, res) => {
    connectZipBuffer(String(req.query.name || ''), req.body, res);
  }
);

router.delete('/sources/repo/:name', (req, res) => {
  const entry = removeRepoSource(req.params.name);
  // Clean up extracted zips (never local folders connected by path).
  if (entry?.origin === 'zip') {
    const root = containingRoot(repoRoots(), entry.path);
    if (root) {
      const topLevel = path.resolve(entry.path).slice(root.length + 1).split(path.sep)[0];
      if (topLevel) fs.rmSync(path.join(root, topLevel), { recursive: true, force: true });
    }
  }
  reindexWorkspace();
  res.status(204).end();
});

// Upload a SQLite database file. The file is stored inside the workspace's
// data directory and opened strictly read-only. This (plus DDL paste) is the
// public connect path — the local file-path variant below is kept for
// dev/demo use only. Live Postgres/MySQL/Snowflake connections are a future
// advanced feature: they need authentication, per-user workspaces, secure
// credential storage, and read-only access controls before they're safe to ship.
const SQLITE_MAGIC = 'SQLite format 3' + String.fromCharCode(0);
router.post(
  '/sources/database/upload',
  express.raw({ type: () => true, limit: `${MAX_DB_MB}mb` }),
  (req, res) => {
    const rawName = String(req.query.name || 'uploaded database').slice(0, 64);
    if (!req.body?.length) return res.status(400).json({ error: 'Missing database file content.' });
    if (req.body.subarray(0, 16).toString('latin1') !== SQLITE_MAGIC) {
      return res.status(400).json({
        error: 'That file is not a SQLite database (.db, .sqlite, .sqlite3). If your data lives elsewhere, export it to SQLite — or use "Paste schema DDL" for structure-only analysis.',
      });
    }

    const dir = path.join(userDir(), 'databases');
    fs.mkdirSync(dir, { recursive: true });
    const base = rawName.replace(/\.(db|sqlite3?)$/i, '').replace(/[^\w.-]/g, '_') || 'database';
    const filePath = path.join(dir, `${base}.db`);
    const prev = getSources().database;

    try {
      fs.writeFileSync(filePath, req.body);
    } catch (err) {
      return res.status(500).json({ error: `Could not store the uploaded file: ${err.message}` });
    }

    setDatabaseSource({ type: 'sqlite', path: filePath, uploaded: true, name: rawName });
    resetDb();
    try {
      const ws = reindexWorkspace();
      const dbErr = ws.meta.sourceErrors.find((e) => e.source === 'database');
      if (dbErr) throw new Error(dbErr.error);
      // Success — clean up a previously uploaded file it replaced.
      if (prev?.uploaded && prev.path && prev.path !== filePath) {
        try { fs.rmSync(prev.path, { force: true }); } catch { /* best effort */ }
      }
      return res.status(201).json({ connected: 'sqlite', name: rawName, tables: ws.schema.tables.length });
    } catch (err) {
      // Roll back: restore the previous source (unless we just overwrote its file).
      try { fs.rmSync(filePath, { force: true }); } catch { /* best effort */ }
      setDatabaseSource(prev && prev.path !== filePath ? prev : null);
      resetDb();
      reindexWorkspace();
      return res.status(400).json({ error: `Could not read that SQLite database: ${err.message}` });
    }
  }
);

// Connect a database: a SQLite file (live queries) or DDL text (schema only).
router.post('/sources/database', (req, res) => {
  const { type } = req.body || {};
  if (type === 'sqlite') {
    // Server-local file path — dev/demo only (public users upload the file instead).
    if (!IS_DEMO) {
      return res.status(403).json({ error: 'Local file paths are not available in hosted mode. Upload the SQLite file instead.' });
    }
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
  const current = getSources().database;
  setDatabaseSource(null);
  resetDb();
  reindexWorkspace();
  // Uploaded files live under the user's databases dir and go with the
  // source; never touch files connected by local path.
  if (current?.uploaded && current.path && containingRoot(dbRoots(), current.path)) {
    try { fs.rmSync(current.path, { force: true }); } catch { /* file may still be closing */ }
  }
  res.status(204).end();
});

function nameTaken(name) {
  return getWorkspace().repos.some((r) => r.name.toLowerCase() === name.toLowerCase());
}

export default router;
