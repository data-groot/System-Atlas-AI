import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGraphIndex } from './trace.js';
import { blastRadius } from './impact.js';

// Page → fetchOrders() → GET /orders → listOrders() → orders.total
const graph = {
  nodes: [
    { id: 'c:Page', type: 'component', label: 'Page' },
    { id: 'c:App', type: 'component', label: 'App' },
    { id: 'a:fetch', type: 'apiFunction', label: 'fetchOrders()' },
    { id: 'e:get', type: 'endpoint', label: 'GET /orders' },
    { id: 'r:list', type: 'repositoryFunction', label: 'listOrders()', file: 'repo.js', line: 4 },
    { id: 't:orders', type: 'table', label: 'orders' },
    { id: 'col:total', type: 'column', label: 'orders.total' },
    { id: 't:items', type: 'table', label: 'order_items', file: 'C:\\Users\\me\\proj\\db\\schema.sql' },
    { id: 'col:other', type: 'column', label: 'orders.note' },
  ],
  edges: [
    { from: 'c:App', to: 'c:Page', type: 'renders' },
    { from: 'c:Page', to: 'a:fetch', type: 'calls' },
    { from: 'a:fetch', to: 'e:get', type: 'requests' },
    { from: 'e:get', to: 'r:list', type: 'calls' },
    { from: 'r:list', to: 'col:total', type: 'reads' },
    { from: 't:orders', to: 'col:total', type: 'has_column' },
    { from: 't:orders', to: 'col:other', type: 'has_column' },
    { from: 't:items', to: 't:orders', type: 'references' },
  ],
};
const index = makeGraphIndex(graph);

test('column change walks up every dependent layer, nearest first', () => {
  const r = blastRadius(index, 'col:total');
  assert.deepEqual(r.impacted.map((n) => [n.label, n.dist]),
    [['listOrders()', 1], ['GET /orders', 2], ['fetchOrders()', 3], ['Page', 4], ['App', 5]]);
  assert.equal(r.impacted[0].risk, 'high');
  assert.deepEqual(r.impacted.at(-1).chain, ['App', 'Page', 'fetchOrders()', 'GET /orders', 'listOrders()', 'orders.total']);
  assert.equal(r.files[0].file, 'repo.js');
});

test('table change includes column readers and FK-referencing tables, not containment', () => {
  const r = blastRadius(index, 't:orders');
  const labels = r.impacted.map((n) => n.label);
  assert.ok(labels.includes('listOrders()'));
  assert.ok(labels.includes('order_items'));
  assert.ok(!labels.includes('orders.note'), 'own columns are seeds, not impacted');
  assert.equal(r.impacted.find((n) => n.label === 'order_items').file, 'db/schema.sql', 'absolute paths are shortened');
});

test('leaf with no dependents reports none; maxDepth caps the walk', () => {
  assert.equal(blastRadius(index, 'c:App').summary.level, 'none');
  assert.equal(blastRadius(index, 'col:total', { maxDepth: 2 }).summary.maxDist, 2);
  assert.equal(blastRadius(index, 'nope'), null);
});
