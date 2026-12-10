import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { makeGraphIndex } from '../graph/trace.js';
import { computeDrift } from './drift.js';

// orders(status, note, legacy) · Page → listOrders() reads orders.* · Page renders Badge.
const schema = {
  file: '/abs/path/db/schema.sql',
  tables: [{
    name: 'orders', line: 1, foreignKeys: [],
    columns: [
      { name: 'id', type: 'INTEGER', primaryKey: true, notNull: true },
      { name: 'status', type: 'TEXT', notNull: true, enumValues: ['paid', 'cancelled', 'refunded'] },
      { name: 'note', type: 'TEXT', notNull: false },
      { name: 'legacy', type: 'TEXT', notNull: false },
    ],
  }],
};
const files = {
  'web/Page.jsx': `export default function Page({ order }) {\n  return <tr className={order.status === 'canceled' ? 'x' : ''}>{order.note.trim()}</tr>;\n}`,
  'web/Badge.jsx': `const COLORS = { paid: 'blue', cancelled: 'red' };\nexport default function Badge({ status }) { return COLORS[status]; }`,
  'api/repo.js': 'export function listOrders() { return db.prepare(`SELECT o.id, o.status, o.note, o.discount FROM orders o`).all(); }',
  'other/unrelated.js': `if (job.status === 'running') start(); x.note.trim();`,
};
const graph = {
  nodes: [
    { id: 'table:orders', type: 'table', label: 'orders' },
    ...['id', 'status', 'note', 'legacy'].map((c) => ({ id: `column:orders.${c}`, type: 'column', label: `orders.${c}` })),
    { id: 'r:list', type: 'repositoryFunction', label: 'listOrders()', file: 'app/api/repo.js' },
    { id: 'c:Page', type: 'component', label: 'Page', file: 'app/web/Page.jsx' },
    { id: 'c:Badge', type: 'component', label: 'Badge', file: 'app/web/Badge.jsx' },
  ],
  edges: [
    ...['id', 'status', 'note', 'legacy'].map((c) => ({ from: 'table:orders', to: `column:orders.${c}`, type: 'has_column' })),
    ...['id', 'status', 'note'].map((c) => ({ from: 'r:list', to: `column:orders.${c}`, type: 'reads' })),
    { from: 'c:Page', to: 'r:list', type: 'calls' },
    { from: 'c:Page', to: 'c:Badge', type: 'renders' },
  ],
};
const ws = {
  schema,
  index: makeGraphIndex(graph),
  repos: [{
    name: 'app',
    files: Object.entries(files).map(([path, source]) => ({ path, source, lang: 'js' })),
    sqlStatements: [{ file: 'api/repo.js', line: 1, operation: 'SELECT', statement: 'SELECT o.id, o.status, o.note, o.discount FROM orders o', tables: ['orders'], columns: ['orders.id', 'orders.status', 'orders.note', 'orders.discount'] }],
  }],
};

function liveDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT NOT NULL, note TEXT, legacy TEXT);
    INSERT INTO orders (status, note) VALUES ('paid', 'a'), ('paid', NULL), ('cancelled', 'b'), ('refunded', 'c');`);
  return db;
}
const byKind = (r) => Object.fromEntries(r.findings.map((f) => [f.kind, f]));

test('drift against live data: missing column, null hazard, unhandled + typo values, dead column', () => {
  const r = computeDrift(ws, liveDb());
  const k = byKind(r);
  assert.equal(r.liveData, true);
  assert.equal(k['missing-column'].target, 'orders.discount');
  assert.equal(k['null-hazard'].target, 'orders.note');
  assert.equal(k['null-hazard'].data.nulls, 1);
  assert.deepEqual(k['null-hazard'].evidence.map((e) => e.file), ['app/web/Page.jsx']); // other/unrelated.js is out of scope
  assert.match(k['unhandled-value'].title, /"refunded"/);
  assert.equal(k['unknown-value'].data.suggestion, 'cancelled');
  assert.equal(k['dead-column'].target, 'orders.legacy');
  assert.equal(k['dead-column'].evidence[0].file, 'db/schema.sql'); // no absolute paths leak
  assert.equal(r.findings.length, 5);
  assert.ok(!r.findings.some((f) => /running/.test(f.title)));
});

test('schema-only (no live DB): CHECK values the code never handles, nullable derefs as info', () => {
  const r = computeDrift(ws, null);
  const k = byKind(r);
  assert.equal(r.liveData, false);
  assert.match(k['unhandled-value'].title, /schema allows orders\.status = "refunded"/);
  assert.equal(k['null-hazard'].severity, 'info');
  assert.equal(k['unknown-value'].data.suggestion, 'cancelled');
});
