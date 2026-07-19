import { z } from 'zod';
import { defineTool } from './util.js';
import { traceConcept, describePath, findNodes, tracePathsDown, tracePathsUp } from '../../graph/trace.js';
import { computeFlows } from '../../atlas/flows.js';

/** Tools over the knowledge graph — used by Architecture and Repository agents. */
export function graphTools(ws, steps, agent) {
  return [
    defineTool(steps, agent, {
      name: 'trace_value',
      description: 'Trace a value/concept across layers (component → API → service → repository → table). Returns verified paths with file:line for every hop.',
      schema: z.object({
        query: z.string(),
        direction: z.enum(['down', 'up', 'both']).optional(),
      }),
    }, ({ query, direction }) => {
      if (direction === 'up' || direction === 'down') {
        const hit = findNodes(ws.index, query, null, 1)[0];
        if (!hit) return { error: 'No graph node matches that description.' };
        const paths = direction === 'down'
          ? tracePathsDown(ws.index, hit.node.id, ['column', 'table'])
          : tracePathsUp(ws.index, hit.node.id, ['component']);
        return { startNode: hit.node.label, paths: paths.slice(0, 4).map((p) => compact(describePath(ws.index, p))) };
      }
      const result = traceConcept(ws.index, query);
      return {
        fullyVerified: result.fullyVerified,
        paths: result.paths.slice(0, 4).map((r) => compact(describePath(ws.index, r.path))),
      };
    }),

    defineTool(steps, agent, {
      name: 'endpoint_flow',
      description: 'The complete request flow of one endpoint: which components consume it, its middleware, and which tables it reaches.',
      schema: z.object({ endpoint: z.string().describe('e.g. "GET /api/orders"') }),
    }, ({ endpoint }) => {
      const flows = computeFlows(ws);
      const q = endpoint.toLowerCase();
      const flow = flows.find((f) => f.title.toLowerCase() === q) || flows.find((f) => f.title.toLowerCase().includes(q));
      if (!flow) return { error: `No endpoint matching "${endpoint}". Available: ${flows.map((f) => f.title).join(', ')}` };
      return {
        endpoint: flow.title,
        handler: `${flow.endpoint.file}:${flow.endpoint.line}`,
        middleware: flow.endpoint.middleware,
        consumers: flow.consumers.slice(0, 3).map(compact),
        dataAccess: flow.dataAccess.slice(0, 4).map(compact),
      };
    }),

    defineTool(steps, agent, {
      name: 'graph_neighbors',
      description: 'Direct incoming and outgoing relationships of one node — the local structure around it.',
      schema: z.object({ name: z.string() }),
    }, ({ name }) => {
      const hit = findNodes(ws.index, name, null, 1)[0];
      if (!hit) return { error: `No graph node matching "${name}".` };
      const label = (id) => ws.index.byId.get(id)?.label || id;
      return {
        node: hit.node.label,
        type: hit.node.type,
        file: hit.node.file || null,
        incoming: (ws.index.incoming.get(hit.node.id) || []).map((e) => ({ from: label(e.from), type: e.type })),
        outgoing: (ws.index.out.get(hit.node.id) || []).map((e) => ({ to: label(e.to), type: e.type })),
      };
    }),
  ];
}

function compact(steps) {
  return steps.map((s) => ({
    [s.node.type]: s.node.label,
    at: s.via ? `${s.via.evidence.file}:${s.via.evidence.line}` : undefined,
    rel: s.via?.type,
  }));
}
