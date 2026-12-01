/**
 * Pure model + layout for the Architecture Flow canvas.
 * Derives view models from the raw knowledge graph — no React, no DOM.
 */

export const STAGES = [
  { type: 'component',          label: 'Frontend',       color: '#2f6fdb', icon: '◈' },
  { type: 'apiFunction',        label: 'API Client',     color: '#7a5cf0', icon: 'ƒ' },
  { type: 'endpoint',           label: 'HTTP Endpoints', color: '#c27c00', icon: '⇄' },
  { type: 'middleware',         label: 'Middleware',     color: '#ec835a', icon: '🔒' },
  { type: 'serviceFunction',    label: 'Tools',          color: '#0f9a6a', icon: '⚙' },
  { type: 'repositoryFunction', label: 'Repositories',   color: '#e66767', icon: '⌸' },
  { type: 'table',              label: 'Database',       color: '#2aa198', icon: '⛁' },
];

export const STAGE_BY_TYPE = Object.fromEntries(STAGES.map((s, i) => [s.type, { ...s, index: i }]));

export const TYPE_LABELS = {
  component: 'Page / Component',
  apiFunction: 'API function',
  endpoint: 'HTTP Endpoint',
  middleware: 'Middleware',
  serviceFunction: 'Tool',
  repositoryFunction: 'Repository',
  table: 'Table',
  column: 'Column',
};

export const FLOW_EDGE_TYPES = new Set(['calls', 'requests', 'reads', 'writes', 'guarded_by']);

export const NODE_W = 192;
export const NODE_H = 50;
export const COL_GAP = 96;
export const ROW_GAP = 16;
export const LANE_PAD_TOP = 46;
export const LANE_INNER_GAP = 18;   // gap between wrapped sub-columns inside a lane
export const MAX_ROWS_PER_LANE = 9; // lanes taller than this wrap into sub-columns

/** Human word for a node's source (repo name, or the database). */
export function sourceOf(node) {
  if (node.type === 'table' || node.type === 'column') return 'database';
  return node.repo || 'unknown';
}

/**
 * Detailed mode model. Options:
 *  - scope: 'all' | '<repo name>' | 'database'
 *  - hiddenStages: Set of stage types to hide
 *  - hideIsolated: drop nodes with no visible connections
 * Column nodes are always collapsed into their parent table (their edges are
 * re-targeted and deduplicated), keeping the canvas readable.
 */
export function buildDetailedModel(graph, { scope = 'all', hiddenStages = new Set(), hideIsolated = false, collapsedGroups = new Set(), onlyIds = null } = {}) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // 1. Collapse column:* targets into table:* and dedupe edges.
  const edgeKey = (e) => `${e.from}→${e.to}→${e.type}`;
  const collapsed = new Map();
  for (const e of graph.edges) {
    if (!FLOW_EDGE_TYPES.has(e.type)) continue;
    let to = e.to;
    let columns = [];
    if (to.startsWith('column:')) {
      const col = to.slice(7);
      to = `table:${col.split('.')[0]}`;
      columns = [col];
    }
    const remapped = { ...e, to };
    const key = edgeKey(remapped);
    if (collapsed.has(key)) {
      collapsed.get(key).columns.push(...columns);
    } else {
      collapsed.set(key, { ...remapped, columns });
    }
  }
  let edges = [...collapsed.values()];

  // 2. Candidate nodes: everything with a stage.
  let nodes = graph.nodes.filter((n) => STAGE_BY_TYPE[n.type]);

  // 3. Scope.
  if (scope !== 'all') {
    const keep = new Set();
    if (scope === 'database') {
      for (const n of nodes) if (n.type === 'table') keep.add(n.id);
      for (const e of edges) if (keep.has(e.to)) keep.add(e.from); // direct readers/writers
    } else {
      for (const n of nodes) if (n.repo === scope) keep.add(n.id);
      for (const e of edges) if (keep.has(e.from)) keep.add(e.to); // one hop across the boundary
    }
    nodes = nodes.filter((n) => keep.has(n.id));
  }

  // 4. Stage visibility filter.
  if (hiddenStages.size) nodes = nodes.filter((n) => !hiddenStages.has(n.type));

  const visible = new Set(nodes.map((n) => n.id));
  edges = edges.filter((e) => visible.has(e.from) && visible.has(e.to));

  // 5. Optionally drop isolated nodes.
  if (hideIsolated) {
    const connected = new Set();
    for (const e of edges) { connected.add(e.from); connected.add(e.to); }
    nodes = nodes.filter((n) => connected.has(n.id));
  }

  // 6. Collapse whole (lane, source) groups into a single stub node.
  //    Edges touching members are re-targeted to the stub and bundled.
  if (collapsedGroups.size) {
    const stubOf = new Map(); // memberId → stubId
    const stubs = [];
    const byGroup = new Map();
    for (const n of nodes) {
      const key = groupKey(n);
      if (!collapsedGroups.has(key)) continue;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(n);
    }
    for (const [key, members] of byGroup) {
      if (members.length < 2) continue; // pointless to collapse a single node
      const proto = members[0];
      const stub = {
        id: `group:${key}`,
        type: proto.type,
        label: `${members.length} ${STAGE_BY_TYPE[proto.type].label.toLowerCase()}`,
        repo: proto.repo,
        isGroupStub: true,
        count: members.length,
        memberIds: members.map((m) => m.id),
      };
      stubs.push(stub);
      for (const m of members) stubOf.set(m.id, stub.id);
    }
    nodes = [...nodes.filter((n) => !stubOf.has(n.id)), ...stubs];
    const bundled = new Map();
    for (const e of edges) {
      const from = stubOf.get(e.from) || e.from;
      const to = stubOf.get(e.to) || e.to;
      if (from === to) continue; // internal group edge — hidden while collapsed
      const key = `${from}→${to}→${e.type}`;
      if (bundled.has(key)) bundled.get(key).bundled++;
      else bundled.set(key, { ...e, from, to, bundled: 1 });
    }
    edges = [...bundled.values()];
  }

  // 7. Focus mode: keep only a node's neighborhood (ids are post-collapse),
  //    re-laid out compactly so it fills the canvas at a readable size.
  if (onlyIds) {
    nodes = nodes.filter((n) => onlyIds.has(n.id));
    edges = edges.filter((e) => onlyIds.has(e.from) && onlyIds.has(e.to));
  }

  return layout(nodes, edges, byId, collapsedGroups);
}

/** Stable identity of a (lane, source) group. */
export function groupKey(n) {
  return `${n.type}|${sourceOf(n)}`;
}

/**
 * Which groups should start collapsed: on busy canvases (> 40 nodes), any
 * (lane, source) group with more than 8 nodes, so one big repo can't turn
 * the whole map into a wall of tiny cards. Users expand groups on demand.
 */
export function autoCollapseKeys(graph, { scope = 'all', hiddenStages = new Set() } = {}) {
  const model = buildDetailedModel(graph, { scope, hiddenStages });
  if (model.nodes.length <= 40) return new Set();
  const counts = new Map();
  for (const n of model.nodes) {
    counts.set(groupKey(n), (counts.get(groupKey(n)) || 0) + 1);
  }
  return new Set([...counts.entries()].filter(([, c]) => c > 8).map(([k]) => k));
}

const GROUP_GAP = 26;   // horizontal gap between source groups inside a lane
const GROUP_HEAD = 22;  // vertical space for the group's source label

/**
 * Left-to-right layered layout. Inside each lane, nodes are grouped by source
 * (repo / database); each group lays out as its own block of sub-columns, so
 * lanes read as "systems side by side" instead of one interleaved column —
 * and one busy source can never turn the whole lane into a tiny sliver.
 */
function layout(nodes, edges, byId, collapsedGroups = new Set()) {
  const present = STAGES.filter((s) => nodes.some((n) => n.type === s.type));
  const colIndex = new Map(present.map((s, i) => [s.type, i]));

  const columns = present.map(() => []);
  for (const n of nodes) columns[colIndex.get(n.type)].push(n);

  // Show group chrome only when the canvas actually spans multiple sources.
  const distinctSources = new Set(nodes.map((n) => sourceOf(n)));
  const showGroups = distinctSources.size > 1;
  const headH = showGroups ? GROUP_HEAD : 0;

  const pos = new Map();
  const groups = [];
  const laneMeta = [];

  for (let c = 0; c < columns.length; c++) {
    // Group the lane's nodes by source, stable alphabetical order.
    const bySource = new Map();
    for (const n of columns[c]) {
      const src = sourceOf(n);
      if (!bySource.has(src)) bySource.set(src, []);
      bySource.get(src).push(n);
    }
    const sourceOrder = [...bySource.keys()].sort((a, b) => a.localeCompare(b));

    let laneWidth = 0;
    let laneRows = 1;
    const blocks = [];
    for (const src of sourceOrder) {
      const members = bySource.get(src).sort((a, b) => {
        if (a.isGroupStub) return 1;
        if (b.isGroupStub) return -1;
        if (a.type === 'component') return (b.isPage === true) - (a.isPage === true) || a.label.localeCompare(b.label);
        return a.label.localeCompare(b.label);
      });
      const subCols = Math.max(1, Math.ceil(members.length / MAX_ROWS_PER_LANE));
      const rows = Math.ceil(members.length / subCols);
      const width = subCols * NODE_W + (subCols - 1) * LANE_INNER_GAP;
      blocks.push({ src, members, subCols, rows, width, xInLane: laneWidth });
      laneWidth += width + GROUP_GAP;
      laneRows = Math.max(laneRows, rows);
    }
    laneWidth = Math.max(NODE_W, laneWidth - GROUP_GAP);
    laneMeta.push({ width: laneWidth, rows: laneRows, blocks });
  }

  // Cumulative lane x-offsets.
  const laneX = [];
  let cursor = 16;
  for (const m of laneMeta) {
    laneX.push(cursor);
    cursor += m.width + COL_GAP;
  }

  for (let c = 0; c < columns.length; c++) {
    for (const block of laneMeta[c].blocks) {
      const blockX = laneX[c] + block.xInLane;
      block.members.forEach((n, i) => {
        const subCol = Math.floor(i / block.rows);
        const row = i % block.rows;
        pos.set(n.id, {
          x: blockX + subCol * (NODE_W + LANE_INNER_GAP),
          y: LANE_PAD_TOP + headH + row * (NODE_H + ROW_GAP),
        });
      });
      if (showGroups) {
        const laneType = present[c].type;
        const key = `${laneType}|${block.src}`;
        groups.push({
          key,
          laneType,
          source: block.src,
          collapsed: collapsedGroups.has(key),
          collapsible: block.members.length > 1 || block.members[0]?.isGroupStub === true,
          count: block.members[0]?.isGroupStub ? block.members[0].count : block.members.length,
          x: blockX - 6,
          y: LANE_PAD_TOP - 4,
          w: block.width + 12,
          h: headH + block.rows * (NODE_H + ROW_GAP) + 2,
          color: present[c].color,
        });
      }
    }
  }

  const laidNodes = nodes.map((n) => ({ ...n, ...pos.get(n.id), source: sourceOf(n) }));
  const maxRows = Math.max(1, ...laneMeta.map((m) => m.rows));

  return {
    nodes: laidNodes,
    edges,
    byId,
    groups,
    showGroups,
    stages: present.map((s, i) => ({ ...s, x: laneX[i], width: laneMeta[i].width, count: columns[i].length })),
    width: cursor - COL_GAP + 16,
    height: LANE_PAD_TOP + headH + maxRows * (NODE_H + ROW_GAP) + 20,
  };
}

/**
 * Overview mode: one block per source (each repo, the database, datasets),
 * with aggregated relationships between them.
 */
export function buildOverviewModel(graph) {
  const repoNodes = graph.nodes.filter((n) => n.type === 'repo');
  const hasTables = graph.nodes.some((n) => n.type === 'table');
  const datasets = graph.nodes.filter((n) => n.type === 'dataset');

  const blocks = [];
  const blockOfNode = new Map();
  for (const n of graph.nodes) {
    if (n.repo) blockOfNode.set(n.id, `block:${n.repo}`);
    else if (n.type === 'table' || n.type === 'column' || n.type === 'database') blockOfNode.set(n.id, 'block:database');
  }

  const counts = (repo) => {
    const mine = graph.nodes.filter((n) => n.repo === repo.label);
    return {
      components: mine.filter((n) => n.type === 'component').length,
      endpoints: mine.filter((n) => n.type === 'endpoint').length,
      functions: mine.filter((n) => n.type === 'serviceFunction' || n.type === 'repositoryFunction').length,
      apiCalls: mine.filter((n) => n.type === 'apiFunction').length,
    };
  };

  const cols = { frontend: 0, backend: 1, database: 2, dataset: 2 };
  const perCol = [0, 0, 0];
  const BW = 240; const BH = 108; const BGX = 120; const BGY = 30;

  for (const r of repoNodes.sort((a, b) => (a.kind === 'frontend' ? -1 : 1))) {
    const col = cols[r.kind === 'frontend' ? 'frontend' : 'backend'];
    blocks.push({
      id: `block:${r.label}`, kind: r.kind || 'backend', label: r.label,
      sub: (r.stack || []).slice(0, 3).join(' · ') || 'repository',
      facts: counts(r),
      x: 30 + col * (BW + BGX), y: 40 + perCol[col]++ * (BH + BGY),
      w: BW, h: BH,
    });
  }
  if (hasTables) {
    blocks.push({
      id: 'block:database', kind: 'database', label: 'Shop database'.replace('Shop database', graphDbLabel(graph)),
      sub: 'SQLite · read-only',
      facts: { tables: graph.nodes.filter((n) => n.type === 'table').length },
      x: 30 + 2 * (BW + BGX), y: 40 + perCol[2]++ * (BH + BGY), w: BW, h: BH,
    });
  }
  for (const d of datasets) {
    blocks.push({
      id: d.id, kind: 'dataset', label: d.label,
      sub: `${(d.rowCount || 0).toLocaleString()} rows · CSV`,
      facts: { columns: (d.columns || []).length },
      x: 30 + 2 * (BW + BGX), y: 40 + perCol[2]++ * (BH + BGY), w: BW, h: BH,
    });
  }

  // Aggregate cross-block relationships.
  const agg = new Map();
  for (const e of graph.edges) {
    if (!FLOW_EDGE_TYPES.has(e.type)) continue;
    const a = blockOfNode.get(e.from);
    const b = blockOfNode.get(e.to);
    if (!a || !b || a === b) continue;
    const key = `${a}→${b}`;
    if (!agg.has(key)) agg.set(key, { from: a, to: b, count: 0, kinds: new Set() });
    const entry = agg.get(key);
    entry.count++;
    entry.kinds.add(e.type === 'requests' ? 'API calls' : e.type === 'writes' ? 'writes' : 'reads');
  }

  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const edges = [...agg.values()]
    .filter((e) => blockById.has(e.from) && blockById.has(e.to))
    .map((e) => ({ ...e, label: `${e.count} ${[...e.kinds].join(' / ')}` }));

  return {
    blocks, edges, blockById,
    width: 30 + 3 * (BW + BGX),
    height: 40 + Math.max(...perCol, 1) * (BH + BGY) + 30,
  };
}

function graphDbLabel(graph) {
  const db = graph.nodes.find((n) => n.type === 'database');
  return db ? db.label.split(' (')[0] : 'Database';
}

/** Transitive upstream + downstream reachability from a node (for emphasis). */
export function relatedSet(edges, startId) {
  const out = new Map(); const inc = new Map();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e.to);
    if (!inc.has(e.to)) inc.set(e.to, []);
    inc.get(e.to).push(e.from);
  }
  const keep = new Set([startId]);
  const walk = (id, map) => {
    for (const next of map.get(id) || []) {
      if (!keep.has(next)) { keep.add(next); walk(next, map); }
    }
  };
  walk(startId, out);
  walk(startId, inc);
  return keep;
}

/** Cubic path between two laid-out nodes (right edge → left edge). */
export function edgePath(a, b) {
  const x1 = a.x + NODE_W;
  const y1 = a.y + NODE_H / 2;
  const x2 = b.x;
  const y2 = b.y + NODE_H / 2;
  const mx = (x1 + x2) / 2;
  return { d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`, x1, y1, x2, y2, mx, my: (y1 + y2) / 2 };
}
