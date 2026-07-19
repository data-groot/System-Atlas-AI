/**
 * Single code-search implementation, shared by the /api/search route, the
 * single-agent tools, and the multi-agent repository tools. Linear scan over
 * the in-memory file sources — no index needed at current scale.
 */
export function searchCode(ws, query, { repo = null, limit = 20 } = {}) {
  const needle = String(query || '').toLowerCase();
  if (!needle) return [];
  const hits = [];
  for (const r of ws.repos) {
    if (repo && r.name.toLowerCase() !== repo.toLowerCase()) continue;
    for (const f of r.files) {
      const lines = f.source.split('\n');
      for (let i = 0; i < lines.length && hits.length < limit; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          hits.push({ repo: r.name, file: f.path, line: i + 1, text: lines[i].trim().slice(0, 180) });
        }
      }
      if (hits.length >= limit) break;
    }
    if (hits.length >= limit) break;
  }
  return hits;
}
