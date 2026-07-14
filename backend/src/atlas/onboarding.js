import { findNodes, tracePathsDown, describePath, tokenize } from '../graph/trace.js';
import { relatedTables } from '../indexer/schemaIndexer.js';

/**
 * Builds a personalized onboarding guide from the indexed workspace.
 * Everything cited comes from the index — files, endpoints, tables — scoped
 * to the concepts implied by the newcomer's team / focus area.
 */
export function buildOnboarding(ws, { role = 'engineer', team = '', experience = 'mid', task = '' }) {
  const focusTerms = tokenize(`${team} ${task}`);
  const focusNodes = focusTerms.length ? findNodes(ws.index, `${team} ${task}`, null, 20) : [];

  const focusFiles = dedupe(
    focusNodes
      .map((s) => s.node)
      .filter((n) => n.file)
      .map((n) => ({ file: n.file, line: n.line || null, why: `${n.type}: ${n.label}` }))
  );

  const focusTables = focusNodes
    .map((s) => s.node)
    .filter((n) => n.type === 'table')
    .map((n) => n.label);
  const focusEndpoints = ws.graph.nodes
    .filter((n) => n.type === 'endpoint')
    .filter((n) => !focusTerms.length || focusTerms.some((t) => n.label.toLowerCase().includes(t)))
    .map((n) => ({ label: n.label, file: n.file, line: n.line, middleware: n.middleware || [] }));

  // Related tables via FKs for each focus table.
  const tableContext = focusTables.map((t) => ({
    table: t,
    related: relatedTables(ws.schema, t),
  }));

  // Reading order: entry points first, then routes → services → repositories for backend,
  // and app/pages/api-client for frontend, prioritizing focus-matched files.
  const readingOrder = buildReadingOrder(ws, focusTerms);

  // Trace example for the focus area (e.g. payments team → POST /api/payments chain).
  const exampleTraces = [];
  for (const ep of ws.graph.nodes.filter((n) => n.type === 'endpoint')) {
    if (focusTerms.length && !focusTerms.some((t) => ep.label.toLowerCase().includes(t))) continue;
    const paths = tracePathsDown(ws.index, ep.id, ['table']).slice(0, 2);
    for (const p of paths) exampleTraces.push(describePath(ws.index, p));
    if (exampleTraces.length >= 3) break;
  }

  const glossary = buildGlossary(ws, focusTerms);

  return {
    profile: { role, team, experience, task },
    overview: buildOverview(ws, team, focusTerms),
    repositories: ws.repos.map((r) => ({
      name: r.name,
      kind: r.kind,
      stack: r.stack,
      description: r.description,
      fileCount: r.files.length,
    })),
    keyFiles: focusFiles.length ? focusFiles.slice(0, 10) : readingOrder.slice(0, 8),
    keyEndpoints: focusEndpoints.slice(0, 8),
    keyTables: tableContext.length
      ? tableContext
      : ws.schema.tables.slice(0, 4).map((t) => ({ table: t.name, related: relatedTables(ws.schema, t.name) })),
    readingOrder,
    exampleTraces: exampleTraces.slice(0, 3),
    glossary,
    questionsForTeammates: buildQuestions(team, task),
    firstWeekPlan: buildWeekPlan(ws, team, experience),
  };
}

function buildOverview(ws, team, focusTerms) {
  const fe = ws.repos.filter((r) => r.kind === 'frontend');
  const be = ws.repos.filter((r) => r.kind === 'backend');
  const parts = [
    `The ${ws.meta.name} workspace has ${ws.repos.length} repositories: ` +
      `${fe.map((r) => `**${r.name}** (${r.stack.join(', ')})`).join(', ')} on the frontend and ` +
      `${be.map((r) => `**${r.name}** (${r.stack.join(', ')})`).join(', ')} on the backend, ` +
      `backed by a SQL database with ${ws.schema.tables.length} tables ` +
      `(${ws.schema.tables.map((t) => t.name).join(', ')}).`,
  ];
  const endpoints = ws.graph.nodes.filter((n) => n.type === 'endpoint');
  parts.push(
    `The backend exposes ${endpoints.length} HTTP endpoints; the frontend calls them through a central API client. ` +
      `Requests flow: component → API client → endpoint → service → repository → database.`
  );
  if (focusTerms.length) {
    const matched = endpoints.filter((n) => focusTerms.some((t) => n.label.toLowerCase().includes(t)));
    if (matched.length) {
      parts.push(`For the ${team || 'your'} area, the most relevant endpoints are: ${matched.map((m) => `\`${m.label}\``).join(', ')}.`);
    }
  }
  return parts.join('\n\n');
}

function buildReadingOrder(ws, focusTerms) {
  const order = [];
  const push = (file, why) => {
    if (file && !order.some((o) => o.file === file.path || o.file === file)) {
      order.push(typeof file === 'string' ? { file, why } : { file: `${file.repo}/${file.path}`, why });
    }
  };

  for (const repo of ws.repos) {
    for (const entry of repo.entryPoints) {
      push(`${repo.name}/${entry.path}`, `Entry point — ${entry.reason}`);
    }
  }
  const fe = ws.repos.find((r) => r.kind === 'frontend');
  if (fe) {
    const client = fe.files.find((f) => f.path.includes('api/'));
    if (client) push(`${fe.name}/${client.path}`, 'Central API client — every backend call goes through here');
  }
  const be = ws.repos.find((r) => r.kind === 'backend');
  if (be) {
    const buckets = [
      [/routes\//, 'HTTP layer — route declarations'],
      [/services\//, 'Business logic layer'],
      [/repositories\//, 'Data access layer — SQL lives here'],
      [/middleware\//, 'Cross-cutting middleware (auth)'],
    ];
    for (const [re, why] of buckets) {
      const files = be.files.filter((f) => re.test(f.path));
      const prioritized = focusTerms.length
        ? [...files].sort((a, b) => matchScore(b.path, focusTerms) - matchScore(a.path, focusTerms))
        : files;
      for (const f of prioritized.slice(0, 2)) push(`${be.name}/${f.path}`, why);
    }
  }
  return order;
}

function buildGlossary(ws, focusTerms) {
  const glossary = [];
  for (const table of ws.schema.tables) {
    const statusCol = table.columns.find((c) => c.enumValues);
    glossary.push({
      term: table.name,
      definition:
        `Database table (${table.columns.length} columns` +
        (table.foreignKeys.length ? `, references ${table.foreignKeys.map((f) => f.refTable).join(', ')}` : '') +
        `)${statusCol ? `. \`${statusCol.name}\` values: ${statusCol.enumValues.join(', ')}` : ''}`,
    });
  }
  for (const repo of ws.repos) {
    for (const env of repo.envVars.slice(0, 4)) {
      glossary.push({
        term: env.name,
        definition: `Environment variable used in ${repo.name} (${env.usages.map((u) => u.file).join(', ')})`,
      });
    }
  }
  return glossary;
}

function buildQuestions(team, task) {
  return [
    `What is the current priority for the ${team || 'team'} — and which parts of the code change most often?`,
    task ? `For "${task}": has anyone attempted something similar, and where did it get tricky?` : 'Which recent incident or bug taught the team the most?',
    'Which parts of the system are known tech debt that I should not take as best practice?',
    'How do deploys and migrations work here — what would I break first if I did it wrong?',
    'Who owns the database schema, and what is the process for adding a column?',
  ];
}

function buildWeekPlan(ws, team, experience) {
  const be = ws.repos.find((r) => r.kind === 'backend');
  const fe = ws.repos.find((r) => r.kind === 'frontend');
  return [
    { day: 'Day 1', focus: `Run both apps locally. Read the entry points (${ws.repos.map((r) => r.entryPoints[0] ? `${r.name}/${r.entryPoints[0].path}` : r.name).join(', ')}) and click through the UI.` },
    { day: 'Day 2', focus: `Follow one full request: ${fe ? 'a page component' : 'a client'} → API client → ${be ? be.name : 'backend'} route → service → repository → SQL. Use the Architecture Map and Request Flows in SystemAtlas.` },
    { day: 'Day 3', focus: `Study the database schema (${ws.schema.tables.map((t) => t.name).join(', ')}) — draw the FK relationships from memory, then check against the ER diagram.` },
    { day: 'Day 4', focus: `${experience === 'junior' ? 'Pair with a teammate on a small bug' : 'Pick a small bug or cleanup task'} in the ${team || 'core'} area and take it end to end.` },
    { day: 'Day 5', focus: 'Write down what confused you this week — those notes are the best onboarding-doc contribution you can make.' },
  ];
}

function matchScore(path, terms) {
  const p = path.toLowerCase();
  return terms.reduce((acc, t) => acc + (p.includes(t) ? 1 : 0), 0);
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((i) => {
    const key = i.file;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
