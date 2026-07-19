import { getWorkspace } from '../atlas/workspace.js';
import { traceConcept, describePath, findNodes, tokenize, tracePathsUp } from '../graph/trace.js';
import { relatedTables } from '../indexer/schemaIndexer.js';
import { analyzeDataset, describeDataset, histogram, statsFallbackAnswer } from '../analysis/datasetAnalysis.js';
import { validateReadOnly } from '../analysis/safeSql.js';
import { runSelect } from '../store/database.js';
import { computeFlows, findFlow } from '../atlas/flows.js';
import { buildOnboarding } from '../atlas/onboarding.js';
import { composeAnswer, llmAvailable } from './llm.js';
import { runAgent } from './agent.js';
import { runOrchestration } from '../agents/orchestrator.js';

/**
 * Ask Atlas: routes a natural-language question to the right deterministic
 * handler, assembles evidence, and (optionally) has Claude compose the
 * narrative over that evidence. Every response carries:
 *   intent, answer (markdown), confidence, evidence[], and optional
 *   trace / chart / table / diagram / sql / followups.
 */
export async function askAtlas(question, history = [], context = null) {
  const ws = getWorkspace();
  const intent = classifyIntent(question);
  const handler = HANDLERS[intent] || HANDLERS.overview;
  const result = handler(ws, question);
  const digest = workspaceDigest(ws);

  // Preferred path 1: supervisor-routed multi-agent orchestration
  // (specialists → verification → composer). Returns null out of scope.
  let composed = null;
  let agentSteps = null;
  let orchestration = null;
  let verification = null;
  if (llmAvailable()) {
    const multi = await runOrchestration({
      question, history, context, intent, ws, digest, deterministicResult: result,
    });
    if (multi) {
      composed = { answer: multi.answer, composedBy: multi.composedBy };
      agentSteps = multi.steps;
      orchestration = multi.orchestration;
      verification = multi.verification;
    }
  }

  // Preferred path 2: the proven single ReAct agent.
  if (!composed && llmAvailable()) {
    const agentResult = await runAgent(question, history, digest, context);
    if (agentResult) {
      composed = { answer: agentResult.answer, composedBy: agentResult.composedBy };
      agentSteps = agentResult.steps;
    }
  }

  // Fallback: single grounded completion, then the deterministic template.
  const { answer, composedBy } = composed || (await composeAnswer(
    question,
    {
      intent,
      uiContext: context,
      workspaceDigest: digest,
      evidence: result.evidence,
      trace: result.trace || null,
      extras: result.llmContext || null,
    },
    result.answer,
    history
  ));

  return {
    question,
    intent,
    answer,
    composedBy,
    agentSteps,
    orchestration,
    verification,
    llmEnabled: llmAvailable(),
    confidence: result.confidence,
    evidence: result.evidence || [],
    trace: result.trace || null,
    chart: result.chart || null,
    table: result.table || null,
    sql: result.sql || null,
    flow: result.flow || null,
    followups: result.followups || [],
    sources: result.sources || [],
  };
}

/**
 * Compact summary of everything indexed — sent along with every LLM question
 * so a wrong intent guess never leaves the model without workspace context.
 */
function workspaceDigest(ws) {
  return {
    workspace: ws.meta.name,
    repositories: ws.repos.map((r) => ({
      name: r.name,
      kind: r.kind,
      stack: r.stack,
      files: r.files.map((f) => f.path),
    })),
    endpoints: ws.graph.nodes
      .filter((n) => n.type === 'endpoint')
      .map((n) => ({ endpoint: n.label, handler: `${n.file}:${n.line}`, middleware: n.middleware || [] })),
    components: ws.graph.nodes.filter((n) => n.type === 'component').map((n) => n.label),
    tables: ws.schema.tables.map((t) => ({
      name: t.name,
      columns: t.columns.map((c) => c.name),
      foreignKeys: t.foreignKeys.map((f) => `${f.column}→${f.refTable}.${f.refColumn}`),
    })),
    datasets: ws.datasets.map((d) => ({
      name: d.name,
      rows: d.rowCount,
      columns: d.columns.map((c) => `${c.name} (${c.type})`),
    })),
  };
}

// ------------------------------------------------------------ intent routing

const INTENT_RULES = [
  ['trace', /where (does|is).*(come from|stored|from)|trace|full path|source of|provenance/i],
  ['flow', /\bflow\b|how does .* (get|gets|fetch|load)|how .* connected|explain how|authentication|auth flow|payment flow|login/i],
  ['dataQuery', /\bsql\b|top \d|list .*(orders|customers|payments)|how many/i],
  ['data', /revenue|trend|anomal|unusual|chart|monthly|growth|average|compare .* (region|month)|dataset|sales/i],
  ['onboarding', /joined|onboard|new (developer|engineer|hire)|first (day|week)|what should i (understand|read|learn)/i],
  ['schema', /\btables?\b|schema|\ber\b|er.diagram|\bjoins?\b|column|foreign key|related to/i],
  ['architecture', /architecture|system diagram|overview of the system|high.level|components|data mov/i],
  ['repo', /repositor|\brepo\b|folder|structure|entry point|reading order|codebase|which files/i],
];

export function classifyIntent(question) {
  for (const [intent, re] of INTENT_RULES) {
    if (re.test(question)) return intent;
  }
  return 'overview';
}

// ----------------------------------------------------------------- handlers

const HANDLERS = {
  trace: handleTrace,
  flow: handleFlow,
  data: handleData,
  dataQuery: handleDataQuery,
  schema: handleSchema,
  architecture: handleArchitecture,
  repo: handleRepo,
  onboarding: handleOnboardingQuestion,
  overview: handleOverview,
};

function handleTrace(ws, question) {
  const result = traceConcept(ws.index, question);
  if (!result.paths.length) {
    // Maybe they asked to trace *up* from a table/column.
    const dataNodes = findNodes(ws.index, question, ['column', 'table'], 3);
    if (dataNodes.length) {
      const start = dataNodes[0].node;
      const upPaths = tracePathsUp(ws.index, start.id, ['component']).slice(0, 4);
      if (upPaths.length) {
        const traces = upPaths.map((p) => describePath(ws.index, p));
        return {
          answer: renderTraceAnswer(traces, `**${start.label}**`, 'up'),
          confidence: 'verified',
          trace: traces,
          evidence: traceEvidence(traces),
          followups: ['Which backend service writes to this column?', 'Generate the system architecture'],
        };
      }
    }
    return {
      answer:
        `I could not find a **verified** path in the knowledge graph matching that question. ` +
        `I only report connections proven by static analysis — nothing here is invented. ` +
        `Try naming a UI element (e.g. "dashboard", "orders page") and a data concept (e.g. "status", "total").`,
      confidence: 'unverified',
      evidence: [],
      followups: ['Where is the displayed order status stored?', 'Trace the order total from the database to the frontend'],
    };
  }

  const traces = result.paths.slice(0, 3).map((p) => describePath(ws.index, p.path));
  const best = traces[0];
  const target = best[best.length - 1].node;
  return {
    answer: renderTraceAnswer(traces, `**${target.label}**`, 'down', result.fullyVerified),
    confidence: result.fullyVerified ? 'verified' : 'partial',
    trace: traces,
    evidence: traceEvidence(traces),
    followups: [
      'Which other components read the same table?',
      `Explain the relationships of the ${target.table || target.label} table`,
      'Show the full payment flow',
    ],
  };
}

function renderTraceAnswer(traces, targetLabel, direction, fullyVerified = true) {
  const best = traces[0];
  const chain = best.map((s) => `\`${s.node.label}\``).join(' → ');
  const lines = [
    direction === 'down'
      ? `The value ultimately comes from ${targetLabel} in the database. Verified path:`
      : `${targetLabel} is displayed by the following verified path up to the UI:`,
    '',
    chain,
    '',
    ...best
      .filter((s) => s.via)
      .map((s) => `- **${s.node.label}** ← via \`${s.via.type}\` — ${s.via.evidence.file}:${s.via.evidence.line}`),
  ];
  if (traces.length > 1) lines.push('', `(${traces.length - 1} additional verified path(s) found — see the trace panel.)`);
  if (!fullyVerified) {
    lines.push('', '> ⚠ The concept you asked about did not exactly match a column name; the closest verified paths are shown. Unmatched hops are **not** invented.');
  }
  return lines.join('\n');
}

function traceEvidence(traces) {
  const evidence = [];
  for (const trace of traces) {
    for (const step of trace) {
      if (step.via) {
        evidence.push({
          label: `${step.via.type}: → ${step.node.label}`,
          file: step.via.evidence.file,
          line: step.via.evidence.line,
          snippet: step.via.evidence.snippet,
          verified: step.via.verified,
        });
      }
    }
  }
  return dedupeEvidence(evidence).slice(0, 12);
}

function handleFlow(ws, question) {
  const flows = computeFlows(ws);
  const terms = tokenize(question);
  const flow = findFlow(flows, terms, question);
  if (!flow) return handleArchitecture(ws, question);

  // Prefer the consumer chain whose component matches what the user asked about
  // ("the orders page" → OrdersPage).
  const compactQ = question.toLowerCase().replace(/[^a-z0-9]/g, '');
  const consumerChain =
    flow.consumers.find((chain) =>
      chain.some((s) => {
        if (s.node.type !== 'component') return false;
        const name = s.node.label.toLowerCase().replace(/[^a-z0-9]/g, '');
        return name.length > 5 && compactQ.includes(name);
      })
    ) ||
    flow.consumers[0] ||
    [];
  const dataChain = flow.dataAccess[0] || [];
  const fullChain = [...consumerChain, ...dataChain.slice(1)];
  const chainStr = fullChain.map((s) => `\`${s.node.label}\``).join(' → ');

  const middlewareNote = flow.endpoint.middleware.length
    ? `\n\nThe endpoint is guarded by \`${flow.endpoint.middleware.join(', ')}\` middleware (JWT verification) before the handler runs.`
    : '';

  const answer = [
    `**${flow.title}** — defined in ${flow.endpoint.file}:${flow.endpoint.line}.`,
    '',
    chainStr || '(no verified consumers found for this endpoint)',
    middlewareNote,
    '',
    flow.dataAccess.length
      ? `Data access: ${flow.dataAccess
          .map((chain) => chain[chain.length - 1].node.label)
          .filter((v, i, a) => a.indexOf(v) === i)
          .map((t) => `\`${t}\``)
          .join(', ')} table(s).`
      : '',
  ].join('\n');

  return {
    answer,
    confidence: 'verified',
    flow,
    trace: fullChain.length ? [fullChain] : null,
    evidence: traceEvidence([...flow.consumers, ...flow.dataAccess]).slice(0, 10),
    followups: ['Which tables are related to this one?', 'Show the system architecture', 'Explain the authentication flow'],
  };
}

function handleData(ws, question) {
  const dataset = pickDataset(ws, question);
  if (!dataset) return { answer: 'No dataset is connected yet. Upload a CSV in the Data Explorer.', confidence: 'unverified', evidence: [] };

  const analysis = analyzeDataset(dataset, question);
  if (analysis.error) {
    // No groupable dimension (or no metric) — answer from exact descriptive
    // statistics instead of failing.
    const stats = describeDataset(dataset);
    return {
      answer: statsFallbackAnswer(dataset),
      confidence: 'verified',
      chart: histogram(dataset, question),
      table: { columns: ['column', 'count', 'mean', 'median', 'std', 'min', 'max'], rows: stats },
      evidence: [
        {
          label: `Descriptive statistics over all ${dataset.rowCount} rows of ${dataset.name}`,
          file: dataset.sourceFile || 'uploaded CSV',
          line: null,
          snippet: 'mean/median/std/min/max computed programmatically per numeric column',
          verified: true,
        },
      ],
      llmContext: { exactStatsAllRows: stats, sampleRows: dataset.records.slice(0, 15) },
      followups: ['Show the distribution of the first column', 'Which columns look correlated?', 'Are there outliers in this dataset?'],
    };
  }

  const lines = [
    `Analysis of **${dataset.name}** (${dataset.rowCount} rows): total \`${analysis.metric}\` grouped by \`${analysis.groupBy}\`` +
      (analysis.splitBy ? `, split by \`${analysis.splitBy}\`` : '') + '.',
  ];
  if (analysis.trend) {
    lines.push(
      '',
      `**Trend:** ${analysis.trend.direction} at roughly ${Math.abs(analysis.trend.pctPerStep)}% per period (least-squares fit over ${analysis.rows.length} periods).`
    );
  }
  if (analysis.anomalies.length) {
    lines.push(
      '',
      `**Unusual periods** (robust z-score ≥ 2.5):`,
      ...analysis.anomalies.map((a) => `- \`${a.label}\`: ${fmt(a.value)} — ${a.direction} outlier (score ${a.score})`)
    );
  } else {
    lines.push('', 'No statistically unusual periods detected (robust z-score threshold 2.5).');
  }
  if (analysis.splitAnomalies.length) {
    lines.push(
      '',
      `**Segment-level anomalies:**`,
      ...analysis.splitAnomalies.map((a) => `- \`${a.segment}\` in \`${a.label}\`: ${fmt(a.value)} (${a.direction}, score ${a.score})`)
    );
  }

  return {
    answer: lines.join('\n'),
    confidence: 'verified',
    chart: analysis.chart,
    table: { columns: Object.keys(analysis.rows[0] || {}), rows: analysis.rows.slice(0, 50) },
    evidence: [
      {
        label: `Computed from dataset ${dataset.id}`,
        file: dataset.sourceFile || 'uploaded CSV',
        line: null,
        snippet: `${dataset.rowCount} rows × ${dataset.columns.length} columns; aggregation and anomaly detection run programmatically`,
        verified: true,
      },
    ],
    llmContext: { trend: analysis.trend, anomalies: analysis.anomalies, splitAnomalies: analysis.splitAnomalies, sampleRows: analysis.rows.slice(0, 12) },
    followups: ['Compare revenue across regions', 'What drove the strongest month?', 'Show average order value by region'],
  };
}

function handleDataQuery(ws, question) {
  // Deterministic NL→SQL templates over the live demo DB (validated read-only).
  const q = question.toLowerCase();
  let sql = null;
  if (/top .*customer|best customer/.test(q)) {
    sql = `SELECT c.full_name, COUNT(o.id) AS orders, ROUND(SUM(o.total_amount), 2) AS total_spent
FROM customers c JOIN orders o ON o.customer_id = c.id
WHERE o.status != 'cancelled'
GROUP BY c.id ORDER BY total_spent DESC LIMIT 10`;
  } else if (/how many orders/.test(q)) {
    sql = `SELECT status, COUNT(*) AS count FROM orders GROUP BY status ORDER BY count DESC`;
  } else if (/revenue.*month|monthly revenue/.test(q)) {
    sql = `SELECT strftime('%Y-%m', created_at) AS month, ROUND(SUM(total_amount), 2) AS revenue
FROM orders WHERE status IN ('paid','shipped','delivered')
GROUP BY month ORDER BY month`;
  } else if (/payment/.test(q)) {
    sql = `SELECT method, status, COUNT(*) AS count, ROUND(SUM(amount), 2) AS total
FROM payments GROUP BY method, status ORDER BY total DESC`;
  } else if (/list .*orders|recent orders/.test(q)) {
    sql = `SELECT o.id, c.full_name AS customer, o.status, o.total_amount, o.created_at
FROM orders o JOIN customers c ON c.id = o.customer_id
ORDER BY o.created_at DESC LIMIT 15`;
  }

  if (!sql) return handleData(ws, question);

  const check = validateReadOnly(sql);
  if (!check.ok) return { answer: `Query rejected by the safety gate: ${check.reason}`, confidence: 'unverified', evidence: [] };
  const rows = runSelect(check.sql);

  return {
    answer:
      `Ran a validated read-only query against the connected **shop database** (${rows.length} rows returned). ` +
      `The query passed the safety gate (single SELECT, no mutations, row limit enforced).`,
    confidence: 'verified',
    sql: check.sql,
    table: { columns: Object.keys(rows[0] || {}), rows },
    evidence: [
      { label: 'Live query result', file: 'shop database (SQLite)', line: null, snippet: check.sql, verified: true },
    ],
    llmContext: { rows: rows.slice(0, 20) },
    followups: ['Show monthly revenue and detect unusual months', 'Which tables are related to customers?'],
  };
}

function handleSchema(ws, question) {
  const terms = tokenize(question);
  const table = ws.schema.tables.find((t) => terms.includes(t.name.toLowerCase()) || terms.includes(singular(t.name)));

  if (table) {
    const related = relatedTables(ws.schema, table.name);
    const usage = ws.graph.edges
      .filter((e) => e.to === `table:${table.name}` && (e.type === 'reads' || e.type === 'writes'))
      .map((e) => ({ fn: e.from, type: e.type, evidence: e.evidence }));

    const answer = [
      `**\`${table.name}\`** has ${table.columns.length} columns: ${table.columns.map((c) => `\`${c.name}\``).join(', ')}.`,
      '',
      related.length
        ? `**Relationships (from foreign keys):**\n${related.map((r) => `- ${r.direction} \`${r.table}\` — join on \`${r.via}\``).join('\n')}`
        : 'No foreign-key relationships found.',
      '',
      usage.length
        ? `**Used in code by:**\n${usage.map((u) => `- \`${u.fn.split('#')[1] || u.fn}\` (${u.type}) — ${u.evidence.file}:${u.evidence.line}`).join('\n')}`
        : '',
    ].join('\n');

    return {
      answer,
      confidence: 'verified',
      evidence: [
        { label: `Schema definition of ${table.name}`, file: ws.schema.file, line: table.line, snippet: `CREATE TABLE ${table.name} (…)`, verified: true },
        ...usage.slice(0, 6).map((u) => ({ label: `${u.type} by ${u.fn.split('#')[1] || u.fn}`, file: u.evidence.file, line: u.evidence.line, snippet: u.evidence.snippet, verified: true })),
      ],
      followups: [`Where does the ${singular(table.name)} data show up in the frontend?`, 'Generate an ER diagram'],
    };
  }

  const rels = ws.schema.relationships;
  const answer = [
    `The schema has **${ws.schema.tables.length} tables**: ${ws.schema.tables.map((t) => `\`${t.name}\` (${t.columns.length} cols)`).join(', ')}.`,
    '',
    '**Foreign-key relationships:**',
    ...rels.map((r) => `- \`${r.fromTable}.${r.fromColumn}\` → \`${r.toTable}.${r.toColumn}\``),
    '',
    'The ER diagram in the Schema Explorer visualizes these relationships.',
  ].join('\n');
  return {
    answer,
    confidence: 'verified',
    evidence: [{ label: 'Parsed DDL', file: ws.schema.file, line: 1, snippet: `${ws.schema.tables.length} CREATE TABLE statements`, verified: true }],
    followups: ['Which tables are related to customers?', 'Which backend code writes to the orders table?'],
  };
}

function handleArchitecture(ws, question) {
  const fe = ws.repos.filter((r) => r.kind === 'frontend');
  const be = ws.repos.filter((r) => r.kind === 'backend');
  const endpoints = ws.graph.nodes.filter((n) => n.type === 'endpoint');
  const apiEdges = ws.graph.edges.filter((e) => e.type === 'requests');
  const dbEdges = ws.graph.edges.filter((e) => (e.type === 'reads' || e.type === 'writes') && e.to.startsWith('table:'));

  const answer = [
    `**System architecture of ${ws.meta.name}** (derived from static analysis, not guessed):`,
    '',
    `- **Frontend:** ${fe.map((r) => `\`${r.name}\` — ${r.stack.join(', ')}, ${r.files.filter((f) => f.isComponent).length} components`).join('; ')}`,
    `- **Backend:** ${be.map((r) => `\`${r.name}\` — ${r.stack.join(', ')}, ${endpoints.length} HTTP endpoints`).join('; ')}`,
    `- **Database:** SQLite with ${ws.schema.tables.length} tables (${ws.schema.tables.map((t) => t.name).join(', ')})`,
    `- **Analytics:** ${ws.datasets.map((d) => `\`${d.name}\` (${d.rowCount} rows)`).join(', ')}`,
    '',
    `**Data flow:** ${apiEdges.length} verified frontend→backend API call links and ${dbEdges.length} verified backend→database access links. ` +
      `Auth uses JWT: \`POST /api/auth/login\` issues tokens; protected routes pass through \`requireAuth\` middleware.`,
    '',
    'Open the **Architecture Map** for the interactive diagram.',
  ].join('\n');

  return {
    answer,
    confidence: 'verified',
    evidence: [
      ...apiEdges.slice(0, 4).map((e) => ({ label: 'frontend → backend', file: e.evidence.file, line: e.evidence.line, snippet: e.evidence.snippet, verified: true })),
      ...dbEdges.slice(0, 4).map((e) => ({ label: 'backend → database', file: e.evidence.file, line: e.evidence.line, snippet: e.evidence.snippet, verified: true })),
    ],
    followups: ['Explain the payment flow', 'Which repository should be changed to add a new field?', 'Explain how data moves through the application'],
  };
}

function handleRepo(ws, question) {
  const terms = tokenize(question);
  const repo = ws.repos.find((r) => terms.includes(r.name.toLowerCase()) || terms.some((t) => r.name.toLowerCase().includes(t))) || null;
  const repos = repo ? [repo] : ws.repos;

  const sections = repos.map((r) => {
    const dirs = groupByDir(r.files);
    const components = r.files.filter((f) => f.isComponent).length;
    return [
      `### \`${r.name}\` — ${r.kind} (${r.stack.join(', ')})`,
      r.description ? `_${r.description}_` : '',
      '',
      `**Structure** (${r.files.length} source files):`,
      ...Object.entries(dirs).map(([dir, files]) => `- \`${dir}/\` — ${files.length} file(s): ${files.slice(0, 4).map((f) => f.split('/').pop()).join(', ')}${files.length > 4 ? ', …' : ''}`),
      '',
      `**Entry points:** ${r.entryPoints.map((e) => `\`${e.path}\` (${e.reason})`).join('; ') || 'none detected'}`,
      r.kind === 'frontend' ? `**Components:** ${components}; **API calls:** ${r.apiClientFunctions.map((f) => `\`${f.name}()\` → ${f.method} ${f.path}`).join(', ')}` : '',
      r.kind === 'backend' ? `**Endpoints:** ${r.endpoints.map((e) => `\`${e.method} ${e.rawPath}\``).join(', ')}` : '',
      r.envVars.length ? `**Env vars:** ${r.envVars.map((v) => `\`${v.name}\``).join(', ')}` : '',
    ].filter(Boolean).join('\n');
  });

  return {
    answer: sections.join('\n\n'),
    confidence: 'verified',
    evidence: repos.flatMap((r) =>
      r.entryPoints.slice(0, 2).map((e) => ({ label: `Entry point of ${r.name}`, file: `${r.name}/${e.path}`, line: 1, snippet: e.reason, verified: true }))
    ),
    followups: ['Which files should a new developer understand first?', 'How is the frontend connected to the backend?'],
  };
}

function handleOnboardingQuestion(ws, question) {
  const teamMatch = question.match(/joined (?:the )?([\w-]+)/i);
  const guide = buildOnboarding(ws, { team: teamMatch ? teamMatch[1] : '', task: question });
  const answer = [
    guide.overview,
    '',
    '**Start with these files (in order):**',
    ...guide.readingOrder.slice(0, 6).map((r, i) => `${i + 1}. \`${r.file}\` — ${r.why}`),
    '',
    guide.keyEndpoints.length ? `**Key endpoints for you:** ${guide.keyEndpoints.map((e) => `\`${e.label}\``).join(', ')}` : '',
    guide.keyTables.length ? `**Key tables:** ${guide.keyTables.map((t) => `\`${t.table}\``).join(', ')}` : '',
    '',
    '_Open the **Onboarding** section for the full guide: reading order, glossary, first-week plan, and questions to ask teammates._',
  ].filter(Boolean).join('\n');

  return {
    answer,
    confidence: 'verified',
    evidence: guide.readingOrder.slice(0, 5).map((r) => ({ label: r.why, file: r.file, line: 1, snippet: r.why, verified: true })),
    llmContext: { keyEndpoints: guide.keyEndpoints, keyTables: guide.keyTables.map((t) => t.table) },
    followups: ['Explain the payment flow', 'Generate the system architecture', 'Which tables are related to payments?'],
  };
}

function handleOverview(ws, question) {
  return handleArchitecture(ws, question);
}

// ------------------------------------------------------------------ helpers

function pickDataset(ws, question) {
  const terms = tokenize(question);
  return (
    ws.datasets.find((d) => tokenize(d.name).some((t) => terms.includes(t))) ||
    ws.datasets[0] ||
    null
  );
}

function groupByDir(files) {
  const dirs = {};
  for (const f of files) {
    const dir = f.path.includes('/') ? f.path.split('/').slice(0, -1).join('/') : '.';
    if (!dirs[dir]) dirs[dir] = [];
    dirs[dir].push(f.path);
  }
  return dirs;
}

function dedupeEvidence(evidence) {
  const seen = new Set();
  return evidence.filter((e) => {
    const key = `${e.file}:${e.line}:${e.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function singular(t) {
  return t.endsWith('s') ? t.slice(0, -1) : t;
}

function fmt(n) {
  return typeof n === 'number' ? n.toLocaleString('en-US') : n;
}
