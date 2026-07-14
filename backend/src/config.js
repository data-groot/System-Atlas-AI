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

// The demo workspace indexed at startup.
export const WORKSPACE = {
  id: 'shop-platform',
  name: 'Shop Platform',
  description: 'Demo e-commerce system: React storefront, Express API, SQLite orders database, sales analytics dataset.',
  repos: [
    { name: 'shopfront', path: path.join(DEMO_DIR, 'repos', 'shopfront') },
    { name: 'shop-api', path: path.join(DEMO_DIR, 'repos', 'shop-api') },
  ],
  schemaFile: path.join(DEMO_DIR, 'db', 'schema.sql'),
  seedFile: path.join(DEMO_DIR, 'db', 'seed.sql'),
  datasets: [
    {
      id: 'monthly_sales',
      name: 'Monthly sales by region',
      file: path.join(DEMO_DIR, 'data', 'monthly_sales.csv'),
    },
  ],
};

export const PORT = Number(process.env.PORT) || 4000;
