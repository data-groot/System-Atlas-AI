import { blastRadius } from '../graph/impact.js';

/**
 * Drift Radar: does the code agree with the real data?
 *
 * Compares what the code ASSUMES (SQL it runs, values it branches on, fields it
 * dereferences) with what the schema and the live database actually CONTAIN.
 * Every finding carries file:line evidence on the code side and row counts on
 * the data side. Pure static analysis plus read-only aggregate queries.
 *
 *   missing-column   SQL in code names a column the schema doesn't have
 *   missing-table    SQL in code names a table the schema doesn't have
 *   unhandled-value  the data holds a value no code path mentions
 *   unknown-value    code checks for a value the data and schema never contain (typo?)
 *   null-hazard      code calls a method on a column that is NULL in real rows
 *   dead-column      a column no code reads, writes or even names
 *
 * Code is matched to columns by name (row.status ↔ orders.status), so a value
 * counts as handled if ANY same-named column's code handles it: conservative,
 * it misses drift rather than inventing it.
 */

const SEVERITY = { 'missing-column': 'serious', 'missing-table': 'serious', 'null-hazard': 'serious', 'unknown-value': 'warning', 'unhandled-value': 'warning', 'dead-column': 'info' };
export const DRIFT_KINDS = [
  ['missing-column', 'Missing columns'],
  ['missing-table', 'Missing tables'],
  ['null-hazard', 'Null hazards'],
  ['unhandled-value', 'Unhandled values'],
  ['unknown-value', 'Values that never occur'],
  ['dead-column', 'Dead columns'],
];
const MAX_ENUM = 12; // more distinct values than this = not an enum-like column
const SKIP_FILE = /(^|\/)(tests?|__tests__|fixtures|migrations?)\/|\.(test|spec)\.\w+$/i;
const Q = `['"\`]([\\w-]+)['"\`]`; // a quoted enum-ish literal

export function computeDrift({ repos, schema, index }, db) {
  const findings = [];
  const add = (kind, target, title, detail, evidence = [], data = null) =>
    findings.push({ kind, severity: SEVERITY[kind], target, nodeId: nodeFor(index, target), title, detail, evidence, data });

  const tables = new Map(schema.tables.map((t) => [t.name, t]));
  const code = repos.flatMap((r) => r.files
    .filter((f) => f.lang !== 'sql' && !SKIP_FILE.test(f.path))
    .map((f) => ({ file: `${r.name}/${f.path}`, source: f.source })));
  const liveData = Boolean(db) && tables.size > 0;
  // Generic names (status, name, role) collide across unrelated code, so each
  // table is only compared with the files that sit in its dependency graph.
  const scope = new Map(); // table → code files that use it
  const codeFor = (t) => {
    if (!scope.has(t)) {
      const files = filesUsing(index, t);
      scope.set(t, code.filter((f) => files.has(f.file)));
    }
    return scope.get(t);
  };

  // ---- missing columns / tables: SQL in code vs the schema
  if (tables.size) {
    const missing = new Map(); // key → { kind, target, evidence[] }
    const note = (kind, target, ev) => {
      const m = missing.get(`${kind}:${target}`) || { kind, target, evidence: [] };
      m.evidence.push(ev);
      missing.set(`${kind}:${target}`, m);
    };
    for (const repo of repos) {
      // Only files that talk to this database: other files' "SQL" is prose or another DB.
      const dbFiles = new Set((repo.sqlStatements || []).filter((s) => s.tables.some((t) => tables.has(t))).map((s) => s.file));
      for (const stmt of repo.sqlStatements || []) {
        if (stmt.operation === 'CREATE' || SKIP_FILE.test(stmt.file) || !dbFiles.has(stmt.file)) continue;
        const ev = { file: `${repo.name}/${stmt.file}`, line: stmt.line, snippet: clip(stmt.statement) };
        const ctes = new Set([...stmt.statement.matchAll(/\b(\w+)\s+AS\s*\(/gi)].map((m) => m[1]));
        for (const t of stmt.tables) {
          if (!tables.has(t) && !ctes.has(t) && !/^(sqlite_\w+|information_schema|pg_\w+|dual)$/i.test(t)) note('missing-table', t, ev);
        }
        for (const qc of stmt.columns) {
          const [t, c] = qc.split('.');
          const table = tables.get(t);
          if (table && c && !/^\d+$|^\*$/.test(c) && !table.columns.some((col) => col.name === c)) note('missing-column', qc, ev);
        }
      }
    }
    for (const { kind, target, evidence } of missing.values()) {
      add(kind, target,
        kind === 'missing-table' ? `Code queries table "${target}", which the schema doesn't have` : `Code uses ${target}, which the schema doesn't have`,
        kind === 'missing-table'
          ? `${evidence.length} SQL statement(s) read or write "${target}", but no such table exists in the connected database. These queries fail at runtime, or a migration hasn't been applied.`
          : `${evidence.length} SQL statement(s) reference this column, but "${target.split('.')[0]}" has no "${target.split('.')[1]}" column. These queries fail at runtime, or a migration hasn't been applied.`,
        evidence);
    }
  }

  // ---- per-column data profile (live DB only): row/null counts, value distribution
  const profile = new Map(); // 'table.col' → { rows, nulls, values: Map|null }
  if (liveData) {
    for (const t of schema.tables) {
      const cols = t.columns;
      if (!cols.length) continue;
      try {
        const sums = cols.map((c, i) => `SUM(CASE WHEN ${ident(c.name)} IS NULL THEN 1 ELSE 0 END) AS n${i}`).join(', ');
        const row = db.prepare(`SELECT COUNT(*) AS rows, ${sums} FROM ${ident(t.name)}`).get();
        cols.forEach((c, i) => profile.set(`${t.name}.${c.name}`, { rows: Number(row.rows), nulls: Number(row[`n${i}`] || 0), values: null }));
      } catch { /* table missing from the live DB: the schema check above covers it */ }
    }
  }
  const valuesOf = (t, c) => {
    const p = profile.get(`${t}.${c}`);
    if (!p || p.values !== null) return p?.values || null;
    try {
      const rows = db.prepare(`SELECT ${ident(c)} AS v, COUNT(*) AS n FROM ${ident(t)} WHERE ${ident(c)} IS NOT NULL GROUP BY ${ident(c)} ORDER BY n DESC LIMIT ${MAX_ENUM + 1}`).all();
      p.values = rows.length <= MAX_ENUM && rows.every((r) => typeof r.v === 'string') ? new Map(rows.map((r) => [r.v, Number(r.n)])) : false;
    } catch { p.values = false; }
    return p.values || null;
  };

  // ---- value drift: what the code branches on vs what the data contains
  const byName = new Map(); // column name → every value any same-named column can hold
  for (const t of schema.tables) for (const c of t.columns) {
    if (!byName.has(c.name)) byName.set(c.name, { cols: [], complete: true, universe: new Set() });
    const g = byName.get(c.name);
    const values = codeFor(t.name).some((f) => f.source.includes(c.name)) ? valuesOf(t.name, c.name) : null;
    g.cols.push({ table: t.name, col: c, values });
    for (const v of c.enumValues || []) g.universe.add(v);
    if (values) for (const v of values.keys()) g.universe.add(v);
    if (!values && !c.enumValues) g.complete = false;
  }
  const ghostsSeen = new Set();
  for (const [name, g] of byName) for (const { table, col, values } of g.cols) {
    const matches = codeFor(table).flatMap((f) => literalsFor(f, name));
    const compared = matches.filter((m) => m.compare);
    const allowed = new Set([...(col.enumValues || []), ...(values ? values.keys() : [])]);
    // Only judge columns the code actually branches on.
    if (!compared.some((m) => allowed.has(m.value))) continue;
    const known = new Set(matches.map((m) => m.value));
    const target = `${table}.${name}`;
    const evidence = dedupe(compared.filter((m) => allowed.has(m.value)).map(strip));
    if (values) {
      const rows = profile.get(target).rows;
      const gaps = [...values].filter(([v]) => !known.has(v));
      if (gaps.length) {
        const n = gaps.reduce((s, [, k]) => s + k, 0);
        add('unhandled-value', target,
          `${target} holds ${gaps.map(([v]) => `"${v}"`).join(', ')}, which no code handles`,
          `${n} of ${rows} rows (${pct(n, rows)}) have ${gaps.length > 1 ? 'values' : 'a value'} that none of the ${evidence.length} place(s) branching on ${name} mention. Those rows fall through to a default branch, or are silently dropped from filtered queries.`,
          evidence, { rows, values: [...values].map(([value, count]) => ({ value, count, handled: known.has(value) })) });
      }
    } else if (col.enumValues && !liveData) {
      const gaps = col.enumValues.filter((v) => !known.has(v));
      if (gaps.length) {
        add('unhandled-value', target,
          `The schema allows ${target} = ${gaps.map((v) => `"${v}"`).join(', ')}, but no code handles it`,
          `The CHECK constraint permits ${gaps.length > 1 ? 'these values' : 'this value'}; none of the ${evidence.length} place(s) branching on ${name} mention ${gaps.length > 1 ? 'them' : 'it'}. Connect a SQLite file to see whether real rows hit this gap.`,
          evidence, { values: col.enumValues.map((value) => ({ value, count: null, handled: known.has(value) })) });
      }
    }

    // Code compares against a value no same-named column can ever hold (typo?).
    if (!g.complete) continue;
    const ghosts = new Map();
    for (const m of compared) if (!g.universe.has(m.value) && !ghostsSeen.has(`${name}=${m.value}`)) {
      if (!ghosts.has(m.value)) ghosts.set(m.value, []);
      ghosts.get(m.value).push(strip(m));
    }
    for (const [value, ev] of ghosts) {
      ghostsSeen.add(`${name}=${value}`);
      const near = closest(value, g.universe);
      add('unknown-value', target,
        `Code checks ${name} === "${value}", but that value never occurs${near ? `. Did you mean "${near}"?` : ''}`,
        `No ${g.cols.map((c) => `${c.table}.${name}`).join(' / ')} row${liveData ? '' : ' allowed by the schema'} holds "${value}" (real values: ${[...g.universe].map((v) => `"${v}"`).join(', ')}). The branch never runs${near ? ', which usually means a typo' : ''}.`,
        dedupe(ev), { values: [...g.universe].map((v) => ({ value: v, count: null, handled: true })), ghost: value, suggestion: near });
    }
  }

  // ---- null hazards: methods called on a column that is NULL in real rows
  for (const t of schema.tables) for (const c of t.columns) {
    if (c.notNull || c.primaryKey) continue;
    const p = profile.get(`${t.name}.${c.name}`);
    if (liveData && !p?.nulls) continue;
    const derefs = dedupe(codeFor(t.name).flatMap((f) => derefsOf(f, c.name)));
    if (!derefs.length) continue;
    const target = `${t.name}.${c.name}`;
    if (p) {
      add('null-hazard', target,
        `${target} is NULL in ${p.nulls} row${p.nulls > 1 ? 's' : ''}, but code calls methods on it unguarded`,
        `${pct(p.nulls, p.rows)} of rows have no ${c.name}. The code below dereferences it without a null check, so those rows throw (TypeError: Cannot read properties of null) instead of rendering.`,
        derefs, { rows: p.rows, nulls: p.nulls });
    } else {
      add('null-hazard', target,
        `${target} is nullable, but code calls methods on it unguarded`,
        'The schema allows NULL here and the code below assumes a value. Connect a SQLite file to see whether real rows are NULL.',
        derefs);
      findings.at(-1).severity = 'info'; // latent: no live rows to prove it
    }
  }

  // ---- dead columns: in a table the code uses, but never read, written or named
  if (code.length) {
    const words = new Set(code.flatMap((f) => f.source.match(/[A-Za-z_]\w*/g) || []));
    const used = (id) => (index.incoming.get(id) || []).some((e) => e.type === 'reads' || e.type === 'writes');
    for (const t of schema.tables) {
      const cols = t.columns.map((c) => `column:${t.name}.${c.name}`);
      if (!used(`table:${t.name}`) && !cols.some(used)) continue; // whole table unused: a plain finding already covers it
      for (const c of t.columns) {
        if (c.primaryKey || words.has(c.name) || used(`column:${t.name}.${c.name}`)) continue;
        const p = profile.get(`${t.name}.${c.name}`);
        add('dead-column', `${t.name}.${c.name}`,
          `${t.name}.${c.name} is never read, written or named by any code`,
          `No SQL statement selects or sets it, and the name "${c.name}" appears nowhere in the indexed code${p ? ` (it holds data in ${p.rows - p.nulls} of ${p.rows} rows)` : ''}. A candidate for removal; check external consumers first.`,
          [{ file: displayPath(schema.file), line: t.line, snippet: `${c.name} ${c.type}` }]);
      }
    }
  }

  const order = { serious: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.target.localeCompare(b.target));
  const counts = { serious: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return {
    liveData,
    counts,
    kinds: DRIFT_KINDS.map(([kind, label]) => ({ kind, label, count: findings.filter((f) => f.kind === kind).length })),
    scanned: { tables: schema.tables.length, columns: schema.tables.reduce((s, t) => s + t.columns.length, 0), codeFiles: code.length },
    findings,
  };
}

/** Enum-ish literals the code associates with a column name. compare=true for real comparisons. */
export function literalsFor({ file, source }, name) {
  if (!source.includes(name)) return [];
  const c = `\\b${name}\\b['"\\]]*`; // row.status, row["status"], status
  const out = [];
  const push = (value, at, compare) => out.push({ value, compare, file, line: lineAt(source, at), snippet: lineText(source, at) });
  const scan = (re, fn) => { for (const m of source.matchAll(re)) fn(m); };

  scan(new RegExp(`${c}\\s*(?:===|!==|==|!=|<>)\\s*${Q}`, 'g'), (m) => push(m[1], m.index, true));
  scan(new RegExp(`${Q}\\s*(?:===|!==|==|!=)\\s*[\\w.\\[\\]'"]*\\b${name}\\b`, 'g'), (m) => push(m[1], m.index, true));
  scan(new RegExp(`${c}\\s+(?:NOT\\s+)?IN\\s*[(\\[{]([^)\\]}]*)[)\\]}]`, 'gi'), (m) => quoted(m[1]).forEach((v) => push(v, m.index, true)));
  scan(new RegExp(`\\[([^\\]]*)\\]\\.includes\\(\\s*[\\w.]*\\b${name}\\s*\\)`, 'g'), (m) => quoted(m[1]).forEach((v) => push(v, m.index, true)));
  scan(new RegExp(`switch\\s*\\(\\s*[\\w.]*\\b${name}\\s*\\)`, 'g'), (m) => {
    const body = source.slice(m.index, m.index + 3000).split(/\bswitch\s*\(/)[1] || '';
    for (const k of body.matchAll(new RegExp(`case\\s+${Q}`, 'g'))) push(k[1], m.index + k.index, true);
  });
  // Lookup maps: COLORS[order.status] → keys of `COLORS = { … }`
  scan(new RegExp(`\\b([A-Za-z_]\\w*)\\[\\s*[\\w.]*\\b${name}\\s*\\]`, 'g'), (m) => {
    const def = source.match(new RegExp(`\\b${m[1]}\\s*=\\s*\\{([^}]*)\\}`));
    if (!def) return;
    for (const k of def[1].matchAll(/(?:^|[,{\s])['"]?([\w-]+)['"]?\s*:/g)) push(k[1], def.index, true);
  });
  // Assignments / object fields / SQL `=` (could be a write): known, but not a comparison.
  scan(new RegExp(`${c}\\s*(?::|=(?!=))\\s*${Q}`, 'g'), (m) => push(m[1], m.index, false));
  return out;
}

/** Unguarded method calls / .length on a column value: row.email.toLowerCase(), row["email"].strip(). */
export function derefsOf({ file, source }, name) {
  if (!source.includes(name)) return [];
  const out = [];
  const guard = new RegExp(`\\b${name}\\b\\s*(?:&&|\\?\\?|\\|\\||\\?(?!\\.))|\\bif\\b[^\\n]*\\b${name}\\b`);
  const re = new RegExp(`(?:(?<!\\?)\\.${name}|\\[['"]${name}['"]\\])\\.(?:[A-Za-z_]\\w*\\s*\\(|length\\b)`, 'g');
  for (const m of source.matchAll(re)) {
    const text = lineText(source, m.index);
    if (!guard.test(text)) out.push({ file, line: lineAt(source, m.index), snippet: text });
  }
  return out;
}

// ---------------------------------------------------------------- helpers
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const quoted = (s) => [...s.matchAll(new RegExp(Q, 'g'))].map((m) => m[1]);
const lineAt = (src, i) => src.slice(0, i).split('\n').length;
const lineText = (src, i) => clip(src.slice(src.lastIndexOf('\n', i - 1) + 1, (src.indexOf('\n', i) + 1 || src.length + 1) - 1).trim());
const clip = (s, n = 140) => (s.length > n ? `${s.slice(0, n)}…` : s);
const pct = (a, b) => `${b ? Math.round((a / b) * 1000) / 10 : 0}%`;
const displayPath = (f) => (f && /^([A-Za-z]:[\\/]|\/)/.test(f) ? f.split(/[\\/]/).slice(-2).join('/') : f);
const strip = ({ file, line, snippet }) => ({ file, line, snippet });
const dedupe = (evs) => [...new Map(evs.map((e) => [`${e.file}:${e.line}`, e])).values()];
const nodeFor = (index, target) => (index.byId.has(`column:${target}`) ? `column:${target}` : index.byId.has(`table:${target}`) ? `table:${target}` : null);

/**
 * Files whose code depends on a table: everything in its blast radius, plus the
 * components those render (a status badge shows the value without fetching it).
 */
function filesUsing(index, table) {
  const r = blastRadius(index, `table:${table}`, { maxDepth: 10, maxNodes: 5000 });
  const ids = new Set(r ? r.impacted.map((n) => n.id) : []);
  const stack = [...ids];
  while (stack.length) {
    for (const e of index.out.get(stack.pop()) || []) {
      if (e.type === 'renders' && !ids.has(e.to)) { ids.add(e.to); stack.push(e.to); }
    }
  }
  return new Set([...ids].map((id) => index.byId.get(id)?.file).filter(Boolean));
}

/** Nearest real value by edit distance (≤ 2, or ≤ 1/3 of the length), for typo hints. */
function closest(value, universe) {
  let best = null, bestD = Infinity;
  for (const v of universe) {
    const d = lev(value.toLowerCase(), v.toLowerCase());
    if (d < bestD) { best = v; bestD = d; }
  }
  return bestD <= Math.max(2, Math.floor(value.length / 3)) ? best : null;
}
function lev(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
