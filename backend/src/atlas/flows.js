import { endpointFlow } from '../graph/trace.js';

/** Compute the end-to-end request flow for every indexed endpoint. */
export function computeFlows(ws) {
  return ws.graph.nodes
    .filter((n) => n.type === 'endpoint')
    .map((endpoint) => {
      const flow = endpointFlow(ws.index, endpoint);
      return {
        id: endpoint.id,
        title: `${endpoint.label}`,
        endpoint: {
          method: endpoint.method,
          path: endpoint.path,
          file: endpoint.file,
          line: endpoint.line,
          middleware: endpoint.middleware || [],
        },
        consumers: flow.consumers,
        dataAccess: flow.dataAccess,
        middleware: flow.middleware,
      };
    });
}

/** Find a flow whose endpoint or consumers match the given search terms. */
export function findFlow(flows, terms, rawQuestion = '') {
  // Match on term prefixes too, so "authentication" finds the /api/auth flow.
  const variants = terms
    .filter((t) => t.length > 2)
    .map((t) => (t.length > 5 ? t.slice(0, 4) : t));
  // "the orders page" compacts to "theorderspage" and matches component OrdersPage.
  const compactQuestion = rawQuestion.toLowerCase().replace(/[^a-z0-9]/g, '');
  const scored = flows.map((flow) => {
    const label = flow.title.toLowerCase();
    const haystack = JSON.stringify(flow).toLowerCase();
    let score = 0;
    for (const t of variants) {
      if (label.includes(t)) score += 5;
      if (haystack.includes(t)) score += Math.min(countOccurrences(haystack, t), 5);
    }
    if (compactQuestion) {
      for (const chain of flow.consumers) {
        for (const step of chain) {
          const name = step.node.label.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (name.length > 5 && compactQuestion.includes(name)) score += 25;
        }
      }
    }
    return { flow, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.score > 0 ? scored[0].flow : null;
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++;
    idx += needle.length;
  }
  return count;
}
