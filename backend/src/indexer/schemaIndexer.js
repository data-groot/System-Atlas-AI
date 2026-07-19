import fs from 'node:fs';

/**
 * Parses SQL DDL (CREATE TABLE statements) into a structured schema:
 * tables, columns, primary keys, foreign keys, check constraints, and indexes.
 * Pure static analysis — no database connection required.
 */
export function indexSchema(schemaFile) {
  return indexSchemaText(fs.readFileSync(schemaFile, 'utf8'), schemaFile);
}

/** Same as indexSchema, but over DDL text (uploaded DDL or sqlite_master dump). */
export function indexSchemaText(sql, sourceLabel) {
  const tables = [];

  const tableRe = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["'`[]?(\w+)["'`\]]?\s*\(([\s\S]*?)\);/gi;
  let m;
  while ((m = tableRe.exec(sql)) !== null) {
    const [, tableName, body] = m;
    const line = sql.slice(0, m.index).split('\n').length;
    const columns = [];
    const foreignKeys = [];

    for (const rawLine of splitColumnDefs(body)) {
      const def = rawLine.replace(/\s+/g, ' ').trim();
      if (!def) continue;

      // Table-level constraint: [CONSTRAINT name] FOREIGN KEY (a, b) REFERENCES t (x, y)
      // — the most common way generated schemas declare FKs.
      const tfk = def.match(/^(?:CONSTRAINT\s+\S+\s+)?FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+["'`[]?(\w+)["'`\]]?\s*(?:\(([^)]+)\))?/i);
      if (tfk) {
        const fromCols = tfk[1].split(',').map(unquoteIdent);
        const toCols = (tfk[3] || '').split(',').map(unquoteIdent).filter(Boolean);
        fromCols.forEach((col, idx) => {
          foreignKeys.push({ column: col, refTable: tfk[2], refColumn: toCols[idx] || toCols[0] || col });
        });
        continue;
      }
      if (/^(PRIMARY KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(def)) continue;

      // Column def — identifier may be quoted; type may be any dialect name (VARCHAR(255), DATETIME…).
      const colMatch = def.match(/^["'`[]?(\w+)["'`\]]?\s+([A-Za-z]\w*(?:\s*\([^)]*\))?)(.*)$/);
      if (!colMatch) continue;
      const [, name, rawType, rest] = colMatch;
      const column = {
        name,
        type: rawType.replace(/\s*\(.*$/, '').toUpperCase(),
        primaryKey: /PRIMARY KEY/i.test(rest),
        notNull: /NOT NULL/i.test(rest),
        unique: /\bUNIQUE\b/i.test(rest),
        default: (rest.match(/DEFAULT\s+(\([^)]*\)|'[^']*'|\S+)/i) || [])[1] || null,
        enumValues: parseCheckEnum(rest, name),
      };
      const fk = rest.match(/REFERENCES\s+["'`[]?(\w+)["'`\]]?\s*\(\s*["'`[]?(\w+)/i);
      if (fk) {
        foreignKeys.push({ column: name, refTable: fk[1], refColumn: fk[2] });
      }
      columns.push(column);
    }

    // Dedupe (a column can carry both an inline and a table-level declaration).
    const fkSeen = new Set();
    const uniqueFks = foreignKeys.filter((fk) => {
      const key = `${fk.column}→${fk.refTable}.${fk.refColumn}`;
      if (fkSeen.has(key)) return false;
      fkSeen.add(key);
      return true;
    });

    tables.push({ name: tableName, line, columns, foreignKeys: uniqueFks });
  }

  const indexes = [];
  const idxRe = /CREATE INDEX\s+(\w+)\s+ON\s+(\w+)\s*\(([^)]*)\)/gi;
  while ((m = idxRe.exec(sql)) !== null) {
    indexes.push({ name: m[1], table: m[2], columns: m[3].split(',').map((c) => c.trim()) });
  }

  // Relationships (both directions) + suggested joins, derived from FKs.
  const relationships = [];
  for (const table of tables) {
    for (const fk of table.foreignKeys) {
      relationships.push({
        fromTable: table.name,
        fromColumn: fk.column,
        toTable: fk.refTable,
        toColumn: fk.refColumn,
        kind: 'many-to-one',
        join: `${table.name}.${fk.column} = ${fk.refTable}.${fk.refColumn}`,
      });
    }
  }

  return { file: sourceLabel, tables, indexes, relationships };
}

function unquoteIdent(s) {
  return s.trim().replace(/^["'`[]+|["'`\]]+$/g, '');
}

/** Split a CREATE TABLE body into individual definitions, respecting parentheses. */
function splitColumnDefs(body) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/** Extract enum-like values from `CHECK (col IN ('a','b'))` constraints. */
function parseCheckEnum(rest, columnName) {
  const check = rest.match(new RegExp(`CHECK\\s*\\(\\s*${columnName}\\s+IN\\s*\\(([^)]*)\\)`, 'i'));
  if (!check) return null;
  return check[1]
    .split(',')
    .map((v) => v.trim().replace(/^'|'$/g, ''))
    .filter(Boolean);
}

/** Tables reachable from `tableName` via FKs (either direction), for "related tables" questions. */
export function relatedTables(schema, tableName) {
  const related = new Map();
  for (const rel of schema.relationships) {
    if (rel.fromTable === tableName) {
      related.set(rel.toTable, { table: rel.toTable, via: rel.join, direction: 'references' });
    }
    if (rel.toTable === tableName) {
      related.set(rel.fromTable, { table: rel.fromTable, via: rel.join, direction: 'referenced by' });
    }
  }
  return [...related.values()];
}
