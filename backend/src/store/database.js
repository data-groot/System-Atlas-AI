import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { seedSources } from '../config.js';
import { getSources } from './workspaceStore.js';
import { currentUid, isGuestUid } from '../auth/context.js';
import { onGuestPurge } from '../auth/guest.js';

/**
 * Active database resolution:
 *  - demo mode default: the demo shop database, rebuilt in memory from schema.sql + seed.sql
 *  - user-connected SQLite file: opened read-only, live queries run against it
 *  - user-connected DDL: schema-only — no live database, queries are unavailable
 *  - production mode with nothing connected: no database at all (`none`)
 */
// One handle per user (their connected SQLite file, or the demo in-memory DB).
const handles = new Map(); // uid → { db, key }
onGuestPurge((uid) => closeDb(uid));

function currentConfig() {
  const src = getSources().database;
  if (src?.type === 'sqlite') return { type: 'sqlite', path: src.path, key: `sqlite:${src.path}` };
  if (src?.type === 'ddl') return { type: 'ddl', key: 'ddl' };
  if (!seedSources(isGuestUid()).schemaFile) return { type: 'none', key: 'none' };
  return { type: 'demo', key: 'demo' };
}

export function getDb() {
  const uid = currentUid();
  const cfg = currentConfig();
  if (cfg.type === 'ddl' || cfg.type === 'none') return null;
  const existing = handles.get(uid);
  if (existing && existing.key === cfg.key) return existing.db;
  closeDb(uid);

  let db;
  if (cfg.type === 'sqlite') {
    try {
      db = new DatabaseSync(cfg.path, { readOnly: true });
    } catch {
      db = new DatabaseSync(cfg.path); // older Node without readOnly option; the SQL gate still enforces SELECT-only
    }
  } else {
    db = new DatabaseSync(':memory:');
    const seed = seedSources(isGuestUid(uid));
    db.exec(fs.readFileSync(seed.schemaFile, 'utf8'));
    db.exec(fs.readFileSync(seed.seedFile, 'utf8'));
  }
  handles.set(uid, { db, key: cfg.key });
  return db;
}

function closeDb(uid) {
  const h = handles.get(uid);
  if (h) {
    try { h.db.close(); } catch { /* already closed */ }
    handles.delete(uid);
  }
}

export function resetDb() {
  closeDb(currentUid());
}

/** Run a validated read-only SELECT and return rows (max `limit`). */
export function runSelect(sql, limit = 200) {
  const d = getDb();
  if (!d) {
    const cfg = currentConfig();
    throw new Error(
      cfg.type === 'none'
        ? 'No database is connected. Upload a SQLite file or paste schema DDL from the workspace page first.'
        : 'The connected database source is schema-only (DDL) — live queries are unavailable. Connect a SQLite file to run queries.'
    );
  }
  const rows = d.prepare(sql).all();
  return rows.slice(0, limit);
}

/** DDL of the active database, for schema indexing. */
export function activeDdl() {
  const cfg = currentConfig();
  if (cfg.type === 'ddl') return { ddl: getSources().database.ddl, label: getSources().database.name || 'connected DDL' };
  if (cfg.type === 'sqlite') {
    const rows = getDb()
      .prepare(`SELECT sql FROM sqlite_master WHERE type IN ('table','index') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'`)
      .all();
    return { ddl: rows.map((r) => `${r.sql};`).join('\n'), label: `SQLite: ${cfg.path}` };
  }
  return null; // demo — index the schema.sql file directly
}

/** Description of the active database for the workspace summary. */
export function databaseInfo() {
  const cfg = currentConfig();
  if (cfg.type === 'sqlite') return { active: 'sqlite', label: cfg.path, custom: true, liveQueries: true };
  if (cfg.type === 'ddl') return { active: 'ddl', label: getSources().database.name || 'uploaded DDL', custom: true, liveQueries: false };
  if (cfg.type === 'none') return { active: 'none', label: 'No database connected', custom: false, liveQueries: false };
  return { active: 'demo', label: 'Shop database (demo, SQLite in-memory)', custom: false, liveQueries: true };
}
