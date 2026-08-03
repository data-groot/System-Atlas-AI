/**
 * Builds a spoken-friendly walkthrough of the architecture graph.
 *
 * Fully deterministic and grounded in the real graph (no LLM, no network) —
 * it only describes nodes and edges that exist, so the narration can never
 * invent a connection. Read aloud via the browser's Web Speech API.
 */
export function buildNarration(graph, sources, scope = 'all') {
  if (!graph || !graph.nodes?.length) {
    return 'Your architecture map is empty. Connect a repository or a database to see how your system fits together, then I can walk you through it.';
  }

  const inScope = (n) =>
    scope === 'all' || n.repo === scope || (n.file && String(n.file).startsWith(scope + '/'));
  const nodes = graph.nodes.filter((n) => scope === 'all' ? true : inScope(n));
  const count = (type) => nodes.filter((n) => n.type === type).length;

  const repos = nodes.filter((n) => n.type === 'repo');
  const frontends = repos.filter((r) => r.kind === 'frontend' || r.kind === 'fullstack');
  const backends = repos.filter((r) => r.kind === 'backend' || r.kind === 'service' || r.kind === 'fullstack');
  const endpoints = count('endpoint');
  const components = count('component');
  const tables = nodes.filter((n) => n.type === 'table');
  const datasets = nodes.filter((n) => n.type === 'dataset');

  const parts = [];
  const scopeLabel = scope === 'all' ? 'this workspace' : `the ${scope} system`;

  // Opening: what the system is made of.
  if (repos.length) {
    const roleFor = (r) =>
      frontends.includes(r) && backends.includes(r) ? `${r.label}, a full-stack app`
      : frontends.includes(r) ? `${r.label}, a frontend`
      : backends.includes(r) ? `${r.label}, a backend service`
      : r.label;
    const names = repos.slice(0, 4).map(roleFor);
    parts.push(
      `Here is how ${scopeLabel} fits together. It has ${countWord(repos.length, 'repository', 'repositories')}: ` +
      joinList(names) + (repos.length > 4 ? `, and ${repos.length - 4} more` : '') + '.'
    );
  }

  // Frontend layer.
  if (components) {
    parts.push(`On the frontend there ${beWord(components)} ${countWord(components, 'component')}${endpoints ? ' that call into the backend' : ''}.`);
  }

  // API layer.
  if (endpoints) {
    parts.push(`The backend exposes ${countWord(endpoints, 'HTTP endpoint')}.`);
  }

  // Data layer + a couple of the most-connected tables.
  if (tables.length) {
    const touched = mostTouchedTables(graph, tables, 3);
    let s = `The data layer has ${countWord(tables.length, 'table')}`;
    if (touched.length) s += `. The most heavily used ${beWord(touched.length)} ${joinList(touched)}`;
    parts.push(s + '.');
  }

  // A concrete end-to-end path, if one is verifiable.
  const path = samplePath(graph);
  if (path) parts.push(`As one example flow, ${path}.`);

  if (datasets.length) {
    parts.push(`There ${beWord(datasets.length)} also ${countWord(datasets.length, 'connected dataset')}.`);
  }

  parts.push('Every connection you hear is derived from static analysis of the code, with file and line evidence behind it. Select any node to see the details.');

  return parts.join(' ');
}

// ---- helpers

function mostTouchedTables(graph, tables, limit) {
  const score = new Map();
  for (const e of graph.edges) {
    if (e.type === 'reads' || e.type === 'writes') {
      score.set(e.to, (score.get(e.to) || 0) + 1);
    }
  }
  return tables
    .map((t) => ({ label: t.label, n: score.get(t.id) || 0 }))
    .filter((t) => t.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((t) => t.label);
}

/** One verifiable component→…→table chain, described in words. */
function samplePath(graph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Map();
  for (const e of graph.edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
  }
  const DOWN = new Set(['calls', 'requests', 'reads', 'writes']);
  const starts = graph.nodes.filter((n) => n.type === 'component' || n.type === 'apiFunction');

  for (const start of starts) {
    const chain = [];
    let cur = start;
    const seen = new Set();
    while (cur && !seen.has(cur.id) && chain.length < 7) {
      seen.add(cur.id);
      chain.push(cur);
      if (cur.type === 'table') break;
      const next = (out.get(cur.id) || []).find((e) => DOWN.has(e.type) && byId.get(e.to));
      cur = next ? byId.get(next.to) : null;
    }
    if (chain.length >= 3 && chain[chain.length - 1].type === 'table') {
      return chain.map((n) => n.label).join(', flows to ');
    }
  }
  return null;
}

function joinList(items) {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function countWord(n, singular, plural) {
  return `${n} ${n === 1 ? singular : (plural || singular + 's')}`;
}

function beWord(n) {
  return n === 1 ? 'is' : 'are';
}
