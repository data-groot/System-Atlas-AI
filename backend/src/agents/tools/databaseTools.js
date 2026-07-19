import { z } from 'zod';
import { defineTool } from './util.js';
import { relatedTables } from '../../indexer/schemaIndexer.js';
import { validateReadOnly } from '../../analysis/safeSql.js';
import { runSelect } from '../../store/database.js';

/** Tools over the connected database — schema facts and gated live queries. */
export function databaseTools(ws, steps, agent) {
  return [
    defineTool(steps, agent, {
      name: 'inspect_schema',
      description: 'Schema facts: without arguments lists all tables + FK relationships; with a table name, full columns, constraints, joins, and where code reads/writes it.',
      schema: z.object({ table: z.string().optional() }),
    }, ({ table }) => {
      if (!table) {
        return {
          tables: ws.schema.tables.map((t) => ({ name: t.name, columns: t.columns.length })),
          relationships: ws.schema.relationships.map((r) => r.join),
        };
      }
      const t = ws.schema.tables.find((x) => x.name.toLowerCase() === table.toLowerCase());
      if (!t) return { error: `Table "${table}" not found. Available: ${ws.schema.tables.map((x) => x.name).join(', ')}` };
      const usage = [];
      for (const e of ws.graph.edges) {
        if (e.to === `table:${t.name}` && (e.type === 'reads' || e.type === 'writes')) {
          usage.push({ fn: ws.index.byId.get(e.from)?.label, access: e.type, at: `${e.evidence.file}:${e.evidence.line}` });
        }
      }
      return {
        table: t.name,
        columns: t.columns.map((c) => ({ name: c.name, type: c.type, pk: c.primaryKey || undefined, enum: c.enumValues || undefined })),
        relatedTables: relatedTables(ws.schema, t.name),
        usedInCode: usage.slice(0, 12),
      };
    }),

    defineTool(steps, agent, {
      name: 'run_sql',
      description: 'Run a single read-only SELECT against the live database (a safety gate rejects anything else). Use for counts, examples, lookups.',
      schema: z.object({ sql: z.string() }),
    }, ({ sql }) => {
      const check = validateReadOnly(sql);
      if (!check.ok) return { rejected: check.reason };
      const rows = runSelect(check.sql, 30);
      return { sql: check.sql, rowCount: rows.length, rows };
    }),
  ];
}
