import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load backend/.env into process.env (simple KEY=value lines; no dependency).
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && m[2] !== '' && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

export const ROOT = path.resolve(__dirname, '..', '..');
export const DEMO_DIR = path.join(ROOT, 'demo');
export const DATA_DIR = path.join(ROOT, 'backend', 'data');

// SYSTEMATLAS_MODE=demo (default) preloads the sample Shop Platform sources.
// SYSTEMATLAS_MODE=production starts with a completely empty workspace and
// disables server-local filesystem paths as connect methods.
export const MODE = process.env.SYSTEMATLAS_MODE === 'production' ? 'production' : 'demo';
export const IS_DEMO = MODE === 'demo';

// Authentication mode. Production defaults to Firebase ID-token verification;
// demo mode defaults to no auth (single local workspace). 'insecure-header'
// exists only for local isolation testing (see auth/middleware.js).
export const AUTH_MODE = process.env.SYSTEMATLAS_AUTH || (IS_DEMO ? 'none' : 'firebase');
export const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'systematlas-ai';

// The workspace indexed at startup. `name` is the workspace label shown in
// the overview heading (not any single source). In demo mode it ships
// preloaded with the demo Shop Platform sources; in production mode it starts
// empty and aggregates only what the user connects.
const DEMO_SOURCES = {
  repos: [
    { name: 'shopfront', path: path.join(DEMO_DIR, 'repos', 'shopfront') },
    { name: 'shop-api', path: path.join(DEMO_DIR, 'repos', 'shop-api') },
  ],
  schemaFile: path.join(DEMO_DIR, 'db', 'schema.sql'),
  seedFile: path.join(DEMO_DIR, 'db', 'seed.sql'),
  datasets: [
    { id: 'monthly_sales', name: 'Monthly sales by region', file: path.join(DEMO_DIR, 'data', 'monthly_sales.csv') },
  ],
};
const NO_SOURCES = { repos: [], schemaFile: null, seedFile: null, datasets: [] };

/** Built-in sources for a workspace: demo mode and guest sessions start with the demo system preloaded. */
export const seedSources = (guest = false) => (IS_DEMO || guest ? DEMO_SOURCES : NO_SOURCES);

export const WORKSPACE = {
  id: 'my-workspace',
  name: 'My Workspace',
  description: 'A unified workspace aggregating every connected repository, database, and dataset into one cross-layer knowledge graph.',
  ...seedSources(),
};

export const PORT = Number(process.env.PORT) || 4000;

// Maximum accepted repository ZIP upload, in megabytes (binary upload route).
export const MAX_ZIP_MB = Number(process.env.MAX_ZIP_MB) || 250;

// Maximum accepted SQLite database upload, in megabytes.
export const MAX_DB_MB = Number(process.env.MAX_DB_MB) || 100;
