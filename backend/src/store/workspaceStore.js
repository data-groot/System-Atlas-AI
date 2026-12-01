import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';
import { currentUid, isGuestUid, safeUid } from '../auth/context.js';
import { guestDir } from '../auth/guest.js';

// JSON persistence for user-created things: saved reports, uploaded datasets,
// and connected sources (repositories + database override).
//
// Storage is scoped per authenticated user. The 'demo' uid (local dev / boot)
// keeps the legacy shared file so existing local workspaces carry over.
const LEGACY_FILE = path.join(DATA_DIR, 'workspace.json');

/** Root directory for everything a user owns (registry, extracted repos, DBs). */
export function userDir(uid = currentUid()) {
  // Guests never touch the data dir: their files live in temp storage and are
  // deleted with the session (see auth/guest.js).
  if (isGuestUid(uid)) return guestDir(uid);
  return path.join(DATA_DIR, 'users', safeUid(uid));
}

function userFile() {
  return currentUid() === 'demo' ? LEGACY_FILE : path.join(userDir(), 'workspace.json');
}

const DEFAULTS = { reports: [], uploads: [], sources: { repos: [], database: null } };

function load() {
  try {
    const state = JSON.parse(fs.readFileSync(userFile(), 'utf8'));
    return {
      ...DEFAULTS,
      ...state,
      sources: { ...DEFAULTS.sources, ...(state.sources || {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

function save(state) {
  fs.mkdirSync(path.dirname(userFile()), { recursive: true });
  fs.writeFileSync(userFile(), JSON.stringify(state, null, 2));
}

// ---- reports

export function listReports() {
  return load().reports;
}

export function addReport(report) {
  const state = load();
  const entry = { id: `rep_${Date.now()}`, createdAt: new Date().toISOString(), ...report };
  state.reports.unshift(entry);
  save(state);
  return entry;
}

export function deleteReport(id) {
  const state = load();
  state.reports = state.reports.filter((r) => r.id !== id);
  save(state);
}

// ---- uploaded datasets

export function listUploads() {
  return load().uploads;
}

export function addUpload(upload) {
  const state = load();
  const entry = { id: `ds_${Date.now()}`, createdAt: new Date().toISOString(), ...upload };
  state.uploads.unshift(entry);
  save(state);
  return entry;
}

export function removeUpload(id) {
  const state = load();
  state.uploads = state.uploads.filter((u) => u.id !== id);
  save(state);
}

// ---- connected sources

export function getSources() {
  return load().sources;
}

export function addRepoSource({ name, path: repoPath, origin }) {
  const state = load();
  if (state.sources.repos.some((r) => r.name === name)) {
    throw new Error(`A repository named "${name}" is already connected`);
  }
  state.sources.repos.push({ name, path: repoPath, origin, addedAt: new Date().toISOString() });
  save(state);
}

export function removeRepoSource(name) {
  const state = load();
  const entry = state.sources.repos.find((r) => r.name === name);
  state.sources.repos = state.sources.repos.filter((r) => r.name !== name);
  save(state);
  return entry || null;
}

export function setDatabaseSource(source) {
  const state = load();
  state.sources.database = source; // {type:'sqlite', path} | {type:'ddl', name, ddl} | null
  save(state);
}
