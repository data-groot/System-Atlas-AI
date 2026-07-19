/**
 * Deterministic findings over the indexed workspace — detected facts, not AI
 * recommendations. Every finding is derived from the knowledge graph, the
 * schema, or dataset profiles, and carries a scope so each source workspace
 * can show only its own findings:
 *   scope: 'repo:<name>' | 'database' | 'dataset:<id>' | 'cross'
 */
export function computeFindings(ws) {
  const findings = [];
  const add = (scope, severity, category, title, detail, evidence = []) =>
    findings.push({ scope, severity, category, title, detail, evidence });

  const { graph, index, repos, schema, datasets } = ws;
  const incoming = (id) => index.incoming.get(id) || [];
  const outgoing = (id) => index.out.get(id) || [];

  // ---- endpoints no indexed frontend ever calls
  for (const n of graph.nodes.filter((x) => x.type === 'endpoint')) {
    if (!incoming(n.id).some((e) => e.type === 'requests')) {
      add(`repo:${n.repo}`, 'info', 'unconsumed-endpoint',
        `No indexed consumer calls ${n.label}`,
        'No API-client function in any connected frontend matched this endpoint. It may be consumed externally, or its caller is not indexed.',
        [{ file: n.file, line: n.line }]);
    }
  }

  // ---- frontend API calls with no matching backend endpoint (drift)
  for (const n of graph.nodes.filter((x) => x.type === 'apiFunction')) {
    if (!outgoing(n.id).some((e) => e.type === 'requests')) {
      add(`repo:${n.repo}`, 'serious', 'unresolved-call',
        `${n.label} → ${n.method} ${n.path} has no matching endpoint`,
        'This frontend call was not matched to any endpoint in the connected backends — it would fail at runtime unless the API lives outside this workspace.',
        [{ file: n.file, line: n.line }]);
    }
  }

  // ---- endpoints missing auth middleware where siblings have it
  for (const repo of repos.filter((r) => r.kind === 'backend')) {
    const eps = repo.endpoints || [];
    const guarded = eps.filter((e) => e.middleware.length > 0);
    if (guarded.length === 0) continue;
    for (const ep of eps.filter((e) => e.middleware.length === 0)) {
      add(`repo:${repo.name}`, 'warning', 'missing-guard',
        `${ep.method} ${ep.rawPath} has no middleware guard`,
        `${guarded.length} other endpoint(s) in ${repo.name} are guarded (${guarded[0].middleware.join(', ')}); this one is mounted without any. Verify it is intentionally public.`,
        [{ file: `${repo.name}/${ep.file}`, line: ep.line }]);
    }
  }

  // ---- components never rendered (excluding pages/entry components)
  for (const n of graph.nodes.filter((x) => x.type === 'component' && !x.isPage)) {
    if (!incoming(n.id).some((e) => e.type === 'renders')) {
      add(`repo:${n.repo}`, 'info', 'unused-component',
        `<${n.label} /> is never rendered by an indexed component`,
        'No JSX usage of this component was found. It may be dead code, or rendered dynamically in a way static analysis cannot see.',
        [{ file: n.file, line: n.line }]);
    }
  }

  // ---- tables no code references
  for (const t of schema.tables) {
    if (!incoming(`table:${t.name}`).some((e) => e.type === 'reads' || e.type === 'writes')) {
      add('database', 'info', 'unreferenced-table',
        `Table "${t.name}" is never read or written by indexed code`,
        'No repository function in any connected backend touches this table.',
        [{ file: schema.file, line: t.line }]);
    }
  }

  // ---- foreign keys pointing at missing tables
  const tableNames = new Set(schema.tables.map((t) => t.name));
  for (const rel of schema.relationships) {
    if (!tableNames.has(rel.toTable)) {
      add('database', 'serious', 'broken-reference',
        `${rel.fromTable}.${rel.fromColumn} references missing table "${rel.toTable}"`,
        'The foreign key targets a table that does not exist in the connected schema.',
        [{ file: schema.file, line: null }]);
    }
  }

  // ---- duplicate SQL statements across locations
  const sqlLocations = new Map();
  for (const repo of repos) {
    for (const file of repo.files) {
      for (const stmt of file.sql || []) {
        const key = stmt.statement.replace(/\s+/g, ' ').replace(/\?/g, '?').toLowerCase();
        if (!sqlLocations.has(key)) sqlLocations.set(key, []);
        sqlLocations.get(key).push({ file: `${repo.name}/${file.path}`, line: stmt.line, repo: repo.name });
      }
    }
  }
  for (const [stmt, locs] of sqlLocations) {
    const uniqueLocs = [...new Map(locs.map((l) => [`${l.file}:${l.line}`, l])).values()];
    if (uniqueLocs.length > 1) {
      add(`repo:${uniqueLocs[0].repo}`, 'info', 'duplicate-sql',
        `The same SQL statement appears in ${uniqueLocs.length} places`,
        `"${stmt.slice(0, 100)}…" — consider extracting a shared query.`,
        uniqueLocs.map((l) => ({ file: l.file, line: l.line })));
    }
  }

  // ---- high-connectivity modules (top 3 by degree, informational)
  const degree = new Map();
  for (const e of graph.edges) {
    degree.set(e.from, (degree.get(e.from) || 0) + 1);
    degree.set(e.to, (degree.get(e.to) || 0) + 1);
  }
  const hubs = graph.nodes
    .filter((n) => ['serviceFunction', 'repositoryFunction', 'apiFunction', 'component'].includes(n.type))
    .map((n) => ({ n, d: degree.get(n.id) || 0 }))
    .sort((a, b) => b.d - a.d)
    .slice(0, 3);
  for (const { n, d } of hubs.filter((h) => h.d >= 3)) {
    add(`repo:${n.repo}`, 'info', 'high-connectivity',
      `${n.label} is one of the most connected modules (${d} links)`,
      'Changes here have a wide blast radius — review its consumers before modifying.',
      [{ file: n.file, line: n.line }]);
  }

  // ---- dataset quality
  for (const ds of datasets) {
    for (const col of ds.columns) {
      if (col.nullCount / ds.rowCount > 0.2) {
        add(`dataset:${ds.id}`, 'warning', 'missing-values',
          `Column "${col.name}" is ${Math.round((col.nullCount / ds.rowCount) * 100)}% empty`,
          `${col.nullCount} of ${ds.rowCount} rows have no value for this column.`);
      }
      if (col.distinctCount === 1 && ds.rowCount > 1) {
        add(`dataset:${ds.id}`, 'info', 'constant-column',
          `Column "${col.name}" has a single constant value`,
          'A constant column carries no analytical signal.');
      }
    }
    const seen = new Set();
    let dupes = 0;
    for (const rec of ds.records) {
      const key = JSON.stringify(rec);
      if (seen.has(key)) dupes++;
      else seen.add(key);
    }
    if (dupes > 0) {
      add(`dataset:${ds.id}`, 'warning', 'duplicate-rows',
        `${dupes} exact duplicate row(s) detected`,
        'Duplicate rows can skew aggregations — verify whether they are intentional.');
    }
  }

  const order = { serious: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return findings;
}
