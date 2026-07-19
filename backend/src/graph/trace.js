/**
 * Cross-layer tracing over the knowledge graph.
 *
 * Layer order (down = toward the database):
 *   component → apiFunction → endpoint → serviceFunction → repositoryFunction → table → column
 *
 * Traces only follow edges that exist in the graph (i.e. statically verified
 * facts). When a requested trace can't reach the target layer, that is
 * reported honestly instead of being bridged with a guess.
 */

const DOWN_EDGE_TYPES = new Set(['calls', 'requests', 'reads', 'writes', 'has_column']);
const LAYER_ORDER = ['component', 'apiFunction', 'endpoint', 'serviceFunction', 'repositoryFunction', 'table', 'column'];

export function makeGraphIndex(graph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Map();
  const incoming = new Map();
  for (const e of graph.edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to).push(e);
  }
  return { graph, byId, out, incoming };
}

/** All downward paths from a node to nodes of the target types. */
export function tracePathsDown(index, startId, targetTypes = ['column'], maxDepth = 10) {
  const paths = [];
  const walk = (nodeId, path, edgePath, depth) => {
    const node = index.byId.get(nodeId);
    if (!node) return;
    if (targetTypes.includes(node.type) && path.length > 0) {
      paths.push({ nodes: [...path, nodeId], edges: [...edgePath] });
      return;
    }
    if (depth >= maxDepth) return;
    for (const edge of index.out.get(nodeId) || []) {
      if (!DOWN_EDGE_TYPES.has(edge.type)) continue;
      if (path.includes(edge.to)) continue;
      walk(edge.to, [...path, nodeId], [...edgePath, edge], depth + 1);
    }
  };
  walk(startId, [], [], 0);
  return dedupePaths(paths);
}

/** All upward paths (who ultimately displays/uses this node). */
export function tracePathsUp(index, startId, targetTypes = ['component'], maxDepth = 10) {
  const paths = [];
  const walk = (nodeId, path, edgePath, depth) => {
    const node = index.byId.get(nodeId);
    if (!node) return;
    if (targetTypes.includes(node.type) && path.length > 0) {
      paths.push({ nodes: [nodeId, ...path], edges: [...edgePath] });
      return;
    }
    if (depth >= maxDepth) return;
    for (const edge of index.incoming.get(nodeId) || []) {
      if (!DOWN_EDGE_TYPES.has(edge.type)) continue;
      if (path.includes(edge.from)) continue;
      walk(edge.from, [nodeId, ...path], [edge, ...edgePath], depth + 1);
    }
  };
  walk(startId, [], [], 0);
  return dedupePaths(paths);
}

/**
 * Resolve free-text terms ("order status", "dashboard", "total") to graph
 * nodes, scored by label similarity. Used to pick trace start/end points.
 */
export function findNodes(index, query, types = null, limit = 8) {
  const terms = tokenize(query);
  const scored = [];
  for (const node of index.graph.nodes) {
    if (types && !types.includes(node.type)) continue;
    const labelTokens = tokenize(`${node.label} ${node.file || ''}`);
    let score = 0;
    for (const term of terms) {
      if (labelTokens.includes(term)) score += 2;
      else if (term.length > 2 && labelTokens.some((t) => t.length > 2 && (t.includes(term) || term.includes(t)))) score += 1;
    }
    if (score > 0) scored.push({ node, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/**
 * Answer "where does X displayed on Y come from?" style questions.
 * Finds candidate UI nodes for Y, candidate column nodes for X, and returns
 * verified paths connecting them (or the closest verified partial path).
 */
export function traceConcept(index, query) {
  const uiCandidates = findNodes(index, query, ['component', 'apiFunction'], 5);
  const dataCandidates = findNodes(index, query, ['column', 'table'], 8);
  const dataScore = new Map(dataCandidates.map((c) => [c.node.id, c.score]));
  const bestDataScore = dataCandidates[0]?.score || 0;

  const results = [];
  for (const { node: start, score: uiScore } of uiCandidates.filter((c) => c.node.type === 'component')) {
    const paths = tracePathsDown(index, start.id, ['column']);
    for (const path of paths) {
      const endNode = index.byId.get(path.nodes[path.nodes.length - 1]);
      const endScore = dataScore.get(endNode.id) || 0;
      results.push({
        path,
        start: start.id,
        end: endNode.id,
        score: endScore * 10 + uiScore,
        conceptMatch: endScore > 0 && endScore >= bestDataScore,
      });
    }
  }

  // Prefer paths whose endpoint best matches the asked-about concept.
  results.sort((a, b) => b.score - a.score);
  const matched = results.filter((r) => r.conceptMatch);
  return {
    paths: (matched.length ? matched : results).slice(0, 6),
    uiCandidates: uiCandidates.map((c) => c.node.id),
    dataCandidates: dataCandidates.map((c) => c.node.id),
    fullyVerified: matched.length > 0,
  };
}

/** Materialize a path into steps with node info + connecting evidence. */
export function describePath(index, path) {
  return path.nodes.map((id, i) => {
    const node = index.byId.get(id);
    const edge = i > 0 ? path.edges[i - 1] : null;
    return {
      node: { id: node.id, type: node.type, label: node.label, file: node.file || null, line: node.line || null },
      via: edge
        ? { type: edge.type, verified: edge.verified, evidence: edge.evidence }
        : null,
    };
  });
}

/** Full request flow for one endpoint: upstream consumers + downstream data access. */
export function endpointFlow(index, endpointNode) {
  // Consumers end at UI components when they exist; Python clients (Streamlit,
  // scripts) have no component layer, so fall back to the API function itself.
  const upToComponents = tracePathsUp(index, endpointNode.id, ['component']);
  const up = upToComponents.length
    ? upToComponents
    : tracePathsUp(index, endpointNode.id, ['apiFunction']);
  const down = tracePathsDown(index, endpointNode.id, ['table']);
  return {
    endpoint: endpointNode,
    consumers: up.map((p) => describePath(index, p)),
    dataAccess: down.map((p) => describePath(index, p)),
    middleware: (index.out.get(endpointNode.id) || [])
      .filter((e) => e.type === 'guarded_by')
      .map((e) => ({ id: e.to, evidence: e.evidence })),
  };
}

function dedupePaths(paths) {
  const seen = new Set();
  const unique = [];
  for (const p of paths) {
    const key = p.nodes.join('→');
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  // Longest (most complete) paths first.
  unique.sort((a, b) => b.nodes.length - a.nodes.length);
  return unique;
}

export function tokenize(text) {
  return String(text)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1)
    .map(singular);
}

function singular(t) {
  return t.endsWith('s') && t.length > 3 ? t.slice(0, -1) : t;
}

export { LAYER_ORDER };
