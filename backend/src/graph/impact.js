/**
 * Blast radius: "if I change X, what depends on it?"
 *
 * Every dependency edge in the graph points from the dependent to the thing it
 * uses (component→apiFunction, endpoint→serviceFunction, repositoryFunction→
 * column, table→table for foreign keys…). So the impact set is a breadth-first
 * walk over INCOMING dependency edges. Only verified graph edges are followed.
 */

const DEP_EDGES = new Set(['calls', 'requests', 'reads', 'writes', 'renders', 'guarded_by', 'references']);
const USER_FACING = new Set(['component', 'endpoint']);
// Schema files are indexed by absolute path; never show a machine's directory layout.
const displayPath = (f) => (f && /^([A-Za-z]:[\\/]|\/)/.test(f) ? f.split(/[\\/]/).slice(-2).join('/') : f);
export const IMPACT_TYPES = ['table', 'column', 'endpoint', 'repositoryFunction', 'serviceFunction', 'apiFunction', 'component', 'middleware'];

export function blastRadius(index, targetId, { maxDepth = 6, maxNodes = 300 } = {}) {
  const target = index.byId.get(targetId);
  if (!target) return null;

  // Changing a table also affects everything that reads/writes its columns.
  const seeds = [targetId];
  if (target.type === 'table') {
    for (const e of index.out.get(targetId) || []) if (e.type === 'has_column') seeds.push(e.to);
  }

  const seen = new Map(seeds.map((id) => [id, { dist: 0, via: null, parent: null }]));
  const queue = [...seeds];
  let truncated = false;
  while (queue.length) {
    const id = queue.shift();
    const { dist } = seen.get(id);
    if (dist >= maxDepth) continue;
    for (const e of index.incoming.get(id) || []) {
      if (!DEP_EDGES.has(e.type) || seen.has(e.from)) continue;
      if (seen.size >= maxNodes) { truncated = true; break; }
      seen.set(e.from, { dist: dist + 1, via: e, parent: id });
      queue.push(e.from);
    }
  }

  const seedSet = new Set(seeds);
  const impacted = [];
  for (const [id, info] of seen) {
    if (seedSet.has(id)) continue;
    const n = index.byId.get(id);
    if (!n) continue;
    impacted.push({
      id, type: n.type, label: n.label, repo: n.repo || null, file: displayPath(n.file) || null, line: n.line || null,
      dist: info.dist,
      risk: riskOf(n, info),
      via: { type: info.via.type, evidence: info.via.evidence || null },
      chain: chainOf(seen, index, id, seedSet),
    });
  }
  impacted.sort((a, b) => a.dist - b.dist || rank(a.risk) - rank(b.risk) || a.label.localeCompare(b.label));

  const byType = {};
  for (const n of impacted) byType[n.type] = (byType[n.type] || 0) + 1;
  const score = impacted.reduce((s, n) => s + (n.dist === 1 ? 5 : n.dist === 2 ? 3 : 1) * (USER_FACING.has(n.type) ? 1.5 : 1), 0);

  const files = new Map();
  for (const n of impacted) {
    if (!n.file) continue;
    const f = files.get(n.file) || { file: n.file, repo: n.repo, minDist: n.dist, items: [] };
    f.minDist = Math.min(f.minDist, n.dist);
    f.items.push({ label: n.label, type: n.type, line: n.line, risk: n.risk });
    files.set(n.file, f);
  }

  return {
    target: { id: target.id, type: target.type, label: target.label, repo: target.repo || null, file: displayPath(target.file) || null, line: target.line || null },
    seeds: seeds.length,
    impacted,
    files: [...files.values()].sort((a, b) => a.minDist - b.minDist || b.items.length - a.items.length),
    summary: {
      total: impacted.length,
      byType,
      repos: [...new Set(impacted.map((n) => n.repo).filter(Boolean))],
      maxDist: impacted.reduce((m, n) => Math.max(m, n.dist), 0),
      score: Math.round(score),
      level: impacted.length === 0 ? 'none' : score >= 60 ? 'high' : score >= 15 ? 'medium' : 'low',
    },
    dependsOn: (index.out.get(targetId) || [])
      .filter((e) => DEP_EDGES.has(e.type))
      .map((e) => ({ id: e.to, label: index.byId.get(e.to)?.label || e.to, type: index.byId.get(e.to)?.type, via: e.type })),
    truncated,
  };
}

/** Nodes with the most dependents: good starting points for "what if I change…". */
export function impactSuggestions(index, limit = 10) {
  const counts = [];
  for (const n of index.graph.nodes) {
    if (!['table', 'column', 'endpoint', 'repositoryFunction', 'serviceFunction'].includes(n.type)) continue;
    const deps = (index.incoming.get(n.id) || []).filter((e) => DEP_EDGES.has(e.type)).length;
    if (deps > 0) counts.push({ id: n.id, label: n.label, type: n.type, dependents: deps });
  }
  return counts.sort((a, b) => b.dependents - a.dependents).slice(0, limit);
}

function riskOf(n, { dist, via }) {
  if (dist === 1 || (via?.type === 'writes' && dist <= 2) || (USER_FACING.has(n.type) && dist <= 2)) return 'high';
  return dist <= 3 ? 'medium' : 'low';
}
const rank = (r) => ({ high: 0, medium: 1, low: 2 })[r];

/** Labels from this node back to the target, e.g. ["Dashboard", "fetchRevenue()", "GET /revenue", …]. */
function chainOf(seen, index, id, seedSet) {
  const out = [];
  let cur = id;
  while (cur && out.length < 8) {
    out.push(index.byId.get(cur)?.label || cur);
    if (seedSet.has(cur)) break;
    cur = seen.get(cur)?.parent;
  }
  return out;
}
