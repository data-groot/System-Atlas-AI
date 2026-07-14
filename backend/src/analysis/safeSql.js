/**
 * SQL safety gate. Every query generated for the connected database goes
 * through validateReadOnly() before execution — a single SELECT statement,
 * no mutations, no schema changes, no pragmas, and an enforced row limit.
 */

const FORBIDDEN = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX)\b/i;

export function validateReadOnly(sql) {
  const cleaned = stripComments(String(sql)).trim().replace(/;+\s*$/, '');
  if (!cleaned) return { ok: false, reason: 'Empty query' };
  if (cleaned.includes(';')) return { ok: false, reason: 'Multiple statements are not allowed' };
  if (!/^\s*(SELECT|WITH)\b/i.test(cleaned)) return { ok: false, reason: 'Only SELECT queries are allowed' };
  if (FORBIDDEN.test(cleaned)) {
    const kw = cleaned.match(FORBIDDEN)[1].toUpperCase();
    return { ok: false, reason: `Forbidden keyword: ${kw}` };
  }
  const withLimit = /\bLIMIT\s+\d+/i.test(cleaned) ? cleaned : `${cleaned} LIMIT 200`;
  return { ok: true, sql: withLimit };
}

function stripComments(sql) {
  return sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
}
