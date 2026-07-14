import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { getWorkspace } from '../atlas/workspace.js';
import { traceConcept, describePath, findNodes, tracePathsDown, tracePathsUp } from '../graph/trace.js';
import { relatedTables } from '../indexer/schemaIndexer.js';
import { describeDataset, analyzeDataset } from '../analysis/datasetAnalysis.js';
import { validateReadOnly } from '../analysis/safeSql.js';
import { runSelect } from '../store/database.js';

/**
 * The five typed analysis tools the Ask Atlas agent can invoke. Every tool
 * runs deterministic analysis over the indexed workspace and returns JSON —
 * the LLM never fabricates evidence, it only decides which analyses to run.
 *
 * `steps` collects {tool, input} for each invocation so the UI can show
 * exactly which analyses produced the answer.
 */
export function makeTools(steps) {
  const record = (name, input) => steps.push({ tool: name, input });

  const traceValue = tool(
    async ({ query, direction }) => {
      record('trace_value', query);
      const ws = getWorkspace();
      if (direction === 'up' || direction === 'down') {
        const matches = findNodes(ws.index, query, null, 3);
        if (!matches.length) return JSON.stringify({ error: 'No graph node matches that description.' });
        const start = matches[0].node;
        const paths = direction === 'down'
          ? tracePathsDown(ws.index, start.id, ['column', 'table'])
          : tracePathsUp(ws.index, start.id, ['component']);
        return JSON.stringify({
          startNode: start.label,
          paths: paths.slice(0, 4).map((p) => compactPath(describePath(ws.index, p))),
        });
      }
      const result = traceConcept(ws.index, query);
      return JSON.stringify({
        fullyVerified: result.fullyVerified,
        paths: result.paths.slice(0, 4).map((r) => compactPath(describePath(ws.index, r.path))),
      });
    },
    {
      name: 'trace_value',
      description:
        'Trace a value/concept across system layers (frontend component → API → service → repository → database column) using the verified knowledge graph. Use for questions like "where does X come from", "which table stores Y", "what displays Z". Optionally pass direction "down" (to the database) or "up" (to the UI) to trace from a specific named node.',
      schema: z.object({
        query: z.string().describe('The value, field, component, or concept to trace, e.g. "order status dashboard"'),
        direction: z.enum(['down', 'up', 'both']).optional().describe('Trace direction; omit for automatic concept tracing'),
      }),
    }
  );

  const inspectSchema = tool(
    async ({ table }) => {
      record('inspect_schema', table || 'all tables');
      const ws = getWorkspace();
      if (!table) {
        return JSON.stringify({
          tables: ws.schema.tables.map((t) => ({ name: t.name, columns: t.columns.length })),
          relationships: ws.schema.relationships.map((r) => r.join),
        });
      }
      const t = ws.schema.tables.find((x) => x.name.toLowerCase() === table.toLowerCase());
      if (!t) return JSON.stringify({ error: `Table "${table}" not found. Available: ${ws.schema.tables.map((x) => x.name).join(', ')}` });
      const usage = [];
      for (const e of ws.graph.edges) {
        if (e.to === `table:${t.name}` && (e.type === 'reads' || e.type === 'writes')) {
          const fn = ws.index.byId.get(e.from);
          usage.push({ fn: fn?.label, access: e.type, at: `${e.evidence.file}:${e.evidence.line}` });
        }
      }
      return JSON.stringify({
        table: t.name,
        columns: t.columns.map((c) => ({
          name: c.name, type: c.type,
          pk: c.primaryKey || undefined, enum: c.enumValues || undefined,
        })),
        relatedTables: relatedTables(ws.schema, t.name),
        usedInCode: usage.slice(0, 12),
      });
    },
    {
      name: 'inspect_schema',
      description:
        'Inspect the connected database schema. Without arguments: lists all tables and foreign-key relationships. With a table name: full columns, constraints, related tables with join conditions, and where code reads/writes it.',
      schema: z.object({
        table: z.string().optional().describe('Table name to inspect in detail; omit to list all tables'),
      }),
    }
  );

  const datasetStats = tool(
    async ({ dataset, question }) => {
      record('dataset_stats', dataset || 'first dataset');
      const ws = getWorkspace();
      const ds = dataset
        ? ws.datasets.find((d) => d.name.toLowerCase().includes(dataset.toLowerCase()) || d.id === dataset)
        : ws.datasets[0];
      if (!ds) return JSON.stringify({ error: `Dataset not found. Available: ${ws.datasets.map((d) => d.name).join(', ')}` });
      const out = {
        dataset: ds.name,
        rows: ds.rowCount,
        columns: ds.columns.map((c) => ({ name: c.name, type: c.type })),
        exactStatsAllRows: describeDataset(ds),
      };
      if (question) {
        const det = analyzeDataset(ds, question);
        if (det && !det.error) {
          out.aggregation = {
            metric: det.metric, groupBy: det.groupBy, splitBy: det.splitBy,
            rows: det.rows.slice(0, 40), trend: det.trend, anomalies: det.anomalies,
          };
        }
      }
      return JSON.stringify(out);
    },
    {
      name: 'dataset_stats',
      description:
        'Exact statistics for a connected CSV dataset, computed over ALL rows (mean/median/std/min/max/percentiles per column). Pass the analytical question too — if the data has a date or category dimension, you also get grouped aggregation, trend, and anomaly detection.',
      schema: z.object({
        dataset: z.string().optional().describe('Dataset name (fuzzy matched); omit for the first dataset'),
        question: z.string().optional().describe('The analytical question, to attempt grouped aggregation'),
      }),
    }
  );

  const runSql = tool(
    async ({ sql }) => {
      record('run_sql', sql);
      const check = validateReadOnly(sql);
      if (!check.ok) return JSON.stringify({ rejected: check.reason });
      try {
        const rows = runSelect(check.sql, 30);
        return JSON.stringify({ sql: check.sql, rowCount: rows.length, rows });
      } catch (err) {
        return JSON.stringify({ error: err.message });
      }
    },
    {
      name: 'run_sql',
      description:
        'Run a single read-only SELECT against the connected live database (a safety gate rejects anything else). Use for questions about actual stored data: counts, sums, examples, lookups. Check inspect_schema first if unsure of table/column names.',
      schema: z.object({
        sql: z.string().describe('A single SELECT statement'),
      }),
    }
  );

  const searchCode = tool(
    async ({ query, repo }) => {
      record('search_code', query);
      const ws = getWorkspace();
      const needle = query.toLowerCase();
      const hits = [];
      for (const r of ws.repos) {
        if (repo && r.name.toLowerCase() !== repo.toLowerCase()) continue;
        for (const f of r.files) {
          const lines = f.source.split('\n');
          for (let i = 0; i < lines.length && hits.length < 12; i++) {
            if (lines[i].toLowerCase().includes(needle)) {
              hits.push({ at: `${r.name}/${f.path}:${i + 1}`, line: lines[i].trim().slice(0, 160) });
            }
          }
          if (hits.length >= 12) break;
        }
      }
      return JSON.stringify(hits.length ? { matches: hits } : { error: `No code matches for "${query}".` });
    },
    {
      name: 'search_code',
      description:
        'Search the source of every indexed repository for a string (function name, route path, config key, text). Returns repo/file:line locations with the matching line. Use to find where something is defined or referenced.',
      schema: z.object({
        query: z.string().describe('Text to search for (case-insensitive substring)'),
        repo: z.string().optional().describe('Limit to one repository by name'),
      }),
    }
  );

  return [traceValue, inspectSchema, datasetStats, runSql, searchCode];
}

function compactPath(steps) {
  return steps.map((s) => ({
    [s.node.type]: s.node.label,
    at: s.via ? `${s.via.evidence.file}:${s.via.evidence.line}` : undefined,
  }));
}
