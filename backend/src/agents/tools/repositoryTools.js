import { z } from 'zod';
import { defineTool } from './util.js';
import { searchCode } from '../../services/codeSearch.js';
import { findNodes } from '../../graph/trace.js';

/** Tools for the Repository Agent — source structure and implementation. */
export function repositoryTools(ws, steps, agent) {
  return [
    defineTool(steps, agent, {
      name: 'search_code',
      description: 'Search every indexed source file for a string (function name, route, config key, text). Returns repo/file:line hits.',
      schema: z.object({
        query: z.string().describe('Case-insensitive substring to find'),
        repo: z.string().optional().describe('Limit to one repository'),
      }),
    }, ({ query, repo }) => {
      const matches = searchCode(ws, query, { repo, limit: 12 });
      return matches.length ? { matches } : { error: `No code matches for "${query}".` };
    }),

    defineTool(steps, agent, {
      name: 'read_file',
      description: 'Read an indexed source file (or a line range of it). Use after search_code to see implementation details.',
      schema: z.object({
        repo: z.string(),
        path: z.string().describe('File path relative to the repository root'),
        startLine: z.number().optional(),
        endLine: z.number().optional(),
      }),
    }, ({ repo, path, startLine, endLine }) => {
      const r = ws.repos.find((x) => x.name.toLowerCase() === repo.toLowerCase());
      const f = r?.files.find((x) => x.path === path);
      if (!f) return { error: `File not found in index: ${repo}/${path}` };
      const lines = f.source.split('\n');
      const s = Math.max(1, startLine || 1);
      const e = Math.min(lines.length, endLine || Math.min(lines.length, s + 119));
      return { repo: r.name, path: f.path, startLine: s, endLine: e, source: lines.slice(s - 1, e).join('\n') };
    }),

    defineTool(steps, agent, {
      name: 'find_symbol',
      description: 'Locate a function, component, endpoint, or table by name across the knowledge graph and exported functions. Returns definitions with file:line.',
      schema: z.object({ name: z.string() }),
    }, ({ name }) => {
      const graphHits = findNodes(ws.index, name, null, 6).map(({ node, score }) => ({
        kind: node.type, label: node.label, file: node.file || null, line: node.line || null, score,
      }));
      const fnHits = [];
      for (const r of ws.repos) {
        for (const f of r.files) {
          for (const fn of f.exportedFunctions) {
            if (fn.name.toLowerCase().includes(name.toLowerCase())) {
              fnHits.push({ kind: 'export', label: fn.name, file: `${r.name}/${f.path}`, line: fn.line });
            }
          }
        }
      }
      const results = [...graphHits, ...fnHits].slice(0, 10);
      return results.length ? { results } : { error: `No symbol matching "${name}".` };
    }),

    defineTool(steps, agent, {
      name: 'find_references',
      description: 'Every verified graph relationship touching a named node: who calls it, what it calls, reads, writes, renders.',
      schema: z.object({ name: z.string().describe('Node name, e.g. a function, endpoint, or table') }),
    }, ({ name }) => {
      const hit = findNodes(ws.index, name, null, 1)[0];
      if (!hit) return { error: `No graph node matching "${name}".` };
      const id = hit.node.id;
      const label = (nid) => ws.index.byId.get(nid)?.label || nid;
      const incoming = (ws.index.incoming.get(id) || []).map((e) => ({
        from: label(e.from), type: e.type, at: `${e.evidence.file}:${e.evidence.line}`,
      }));
      const outgoing = (ws.index.out.get(id) || []).map((e) => ({
        to: label(e.to), type: e.type, at: `${e.evidence.file}:${e.evidence.line}`,
      }));
      return { node: hit.node.label, nodeType: hit.node.type, incoming, outgoing };
    }),

    defineTool(steps, agent, {
      name: 'list_endpoints',
      description: 'All HTTP endpoints exposed by the indexed backends, with handler locations and middleware.',
      schema: z.object({ repo: z.string().optional() }),
    }, ({ repo }) => ({
      endpoints: ws.graph.nodes
        .filter((n) => n.type === 'endpoint' && (!repo || n.repo === repo))
        .map((n) => ({ endpoint: n.label, handler: `${n.file}:${n.line}`, middleware: n.middleware || [] })),
    })),
  ];
}
