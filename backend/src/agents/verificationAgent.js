/**
 * Verification Agent — deliberately NOT an LLM. Every check is a mechanical
 * lookup against the indexed workspace, which is exactly what citation
 * verification needs: a file either exists in the index or it doesn't.
 *
 * Checks per specialist result:
 *  - every cited file exists in the index (repo-prefixed or bare path)
 *  - cited line numbers fall inside the file
 *  - claimed symbols exist (graph node labels or exported functions)
 *  - claimed tables exist in the connected schema
 */
export function verifyFindings(ws, results) {
  const lookup = buildLookup(ws);
  let verified = 0;
  const unsupported = [];

  for (const r of results) {
    for (const f of r.files || []) {
      const file = lookup.resolveFile(f.path);
      if (!file) {
        unsupported.push({ agent: r.name, claim: `File cited: ${f.path}`, reason: 'File not found in the workspace index.' });
      } else if (f.line && (f.line < 1 || f.line > file.loc)) {
        unsupported.push({ agent: r.name, claim: `${f.path}:${f.line}`, reason: `Line ${f.line} is outside the file (1-${file.loc}).` });
      } else {
        verified++;
      }
    }

    for (const c of r.claims || []) {
      const ev = c.evidence || {};
      const checks = [];
      if (ev.file) checks.push(lookup.resolveFile(ev.file) ? true : `file "${ev.file}" not in index`);
      if (ev.symbol) checks.push(lookup.hasSymbol(ev.symbol) ? true : `symbol "${ev.symbol}" not found`);
      if (ev.table) checks.push(lookup.hasTable(ev.table) ? true : `table "${ev.table}" not in schema`);
      if (!checks.length) {
        unsupported.push({ agent: r.name, claim: c.text, reason: 'Claim carries no checkable evidence (file/symbol/table).' });
        continue;
      }
      const failures = checks.filter((x) => x !== true);
      if (failures.length) {
        unsupported.push({ agent: r.name, claim: c.text, reason: failures.join('; ') });
      } else {
        verified++;
      }
    }
  }

  return {
    status: unsupported.length ? 'needs_revision' : 'verified',
    verifiedClaims: verified,
    unsupportedClaims: unsupported.slice(0, 10),
  };
}

function buildLookup(ws) {
  const files = new Map(); // path variants → {loc}
  for (const r of ws.repos) {
    for (const f of r.files) {
      files.set(`${r.name}/${f.path}`.toLowerCase(), f);
      files.set(f.path.toLowerCase(), f);
    }
  }
  const symbols = new Set();
  for (const n of ws.graph.nodes) {
    symbols.add(n.label.toLowerCase().replace(/\(\)$/, ''));
  }
  for (const r of ws.repos) {
    for (const f of r.files) {
      for (const fn of f.exportedFunctions) symbols.add(fn.name.toLowerCase());
    }
  }
  const tables = new Set(ws.schema.tables.map((t) => t.name.toLowerCase()));

  return {
    resolveFile: (p) => files.get(String(p || '').replace(/\\/g, '/').toLowerCase()) || null,
    hasSymbol: (s) => symbols.has(String(s || '').toLowerCase().replace(/\(\)$/, '')),
    hasTable: (t) => tables.has(String(t || '').toLowerCase()),
  };
}
