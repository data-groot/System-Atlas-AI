import { runReact, extractJson } from './llmRunner.js';
import { repositoryTools } from './tools/repositoryTools.js';
import { graphTools } from './tools/graphTools.js';
import { databaseTools } from './tools/databaseTools.js';
import { datasetTools } from './tools/datasetTools.js';

/**
 * Specialist agent registry. Each specialist is a LangGraph ReAct loop with
 * domain tools and a structured-output contract. Specialists interpret the
 * deterministic index — they never replace it.
 */

const OUTPUT_CONTRACT = `
When you are done, end your reply with EXACTLY ONE JSON code block:
\`\`\`json
{
  "summary": "2-6 sentence answer to your task, citing file:line inline",
  "files": [{"path": "repo/relative/path.js", "line": 12, "reason": "why this file matters"}],
  "claims": [{"text": "one verifiable statement", "evidence": {"file": "repo/path.js", "line": 12, "symbol": "fnName", "table": "orders"}}],
  "confidence": 0.0
}
\`\`\`
Rules for the JSON: only include files and claims that are directly supported by tool output you actually received. Evidence fields are optional individually, but every claim needs at least one of file/symbol/table. Confidence is your honest 0-1 estimate.`;

export const SPECIALISTS = {
  repository: {
    label: 'Repository Agent',
    prompt: (state) => `You are the Repository Agent inside SystemAtlas AI. You analyze source-code structure and implementation using verified static-analysis tools. Task: answer the user's question about the codebase — where things are implemented, what calls what, which files matter.
${contextBlock(state)}
Plan 2-4 tool calls maximum, then answer. Never invent files, functions, or line numbers — everything must come from tool output.
${OUTPUT_CONTRACT}`,
    tools: (ws, steps) => [
      ...repositoryTools(ws, steps, 'repository'),
      ...graphTools(ws, steps, 'repository').filter((t) => t.name === 'graph_neighbors'),
    ],
  },

  architecture: {
    label: 'Architecture Agent',
    prompt: (state) => `You are the Architecture Agent inside SystemAtlas AI. You convert verified graph facts into a clear picture of how requests, control, and data move through the system. Task: explain the relevant architecture or flow for the user's question.
${contextBlock(state)}
Use trace_value and endpoint_flow to get verified paths; use list_endpoints for the system surface. Plan 2-4 tool calls maximum.
In your JSON you may ALSO include "nodes":[{"id","label","type","file"}] and "edges":[{"from","to","label"}] describing the flow you found — only from tool-verified relationships.
${OUTPUT_CONTRACT}`,
    tools: (ws, steps) => [
      ...graphTools(ws, steps, 'architecture'),
      ...repositoryTools(ws, steps, 'architecture').filter((t) => ['list_endpoints', 'search_code'].includes(t.name)),
      ...databaseTools(ws, steps, 'architecture').filter((t) => t.name === 'inspect_schema'),
    ],
  },

  dataset: {
    label: 'Dataset Agent',
    prompt: (state) => `You are the Dataset Agent inside SystemAtlas AI. You analyze connected CSV datasets using exact, deterministic statistics — every number you cite comes from tool output computed over ALL rows, never estimated. Task: answer the user's data question.
${contextBlock(state)}
Plan 1-3 tool calls maximum (profile first if you don't know the columns).
${OUTPUT_CONTRACT}`,
    tools: (ws, steps) => datasetTools(ws, steps, 'dataset'),
  },
};

function contextBlock(state) {
  const parts = [];
  if (state.context?.label) {
    parts.push(`CURRENT UI CONTEXT: the user is looking at ${[state.context.scope, state.context.label, state.context.detail].filter(Boolean).join(' · ')}. Resolve "this"/"it" against this context.`);
  }
  if (state.digest) parts.push(`WORKSPACE DIGEST (verified, safe to cite): ${JSON.stringify(state.digest)}`);
  return parts.join('\n');
}

/** Run one specialist; returns a structured result (never throws). */
export async function runSpecialist(name, state, ws) {
  const spec = SPECIALISTS[name];
  if (!spec) return { name, ok: false, error: `Unknown specialist "${name}"` };

  const started = Date.now();
  const messages = [];
  for (const turn of state.history) {
    messages.push({ role: 'user', content: turn.question });
    messages.push({ role: 'assistant', content: turn.answer });
  }
  messages.push({ role: 'user', content: state.question });

  const run = await runReact({
    system: spec.prompt(state),
    messages,
    tools: spec.tools(ws, state.agentSteps),
    recursionLimit: 10,
    timeoutMs: 75_000,
  });

  // Specialists run in parallel and share the step log, so attribute tool
  // calls by the agent name each tool recorded — not by array position.
  const toolsCalled = state.agentSteps.filter((s) => s.agent === name).map((s) => s.tool);
  if (!run) {
    return { name, ok: false, durationMs: Date.now() - started, toolsCalled, error: 'specialist run failed' };
  }

  const parsed = extractJson(run.text) || {};
  return {
    name,
    ok: true,
    model: run.model,
    durationMs: Date.now() - started,
    toolsCalled,
    summary: typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary
      : run.text.replace(/```json[\s\S]*?```/gi, '').trim().slice(0, 1200),
    files: Array.isArray(parsed.files) ? parsed.files.slice(0, 12) : [],
    claims: Array.isArray(parsed.claims) ? parsed.claims.slice(0, 15) : [],
    nodes: Array.isArray(parsed.nodes) ? parsed.nodes.slice(0, 24) : undefined,
    edges: Array.isArray(parsed.edges) ? parsed.edges.slice(0, 32) : undefined,
    confidence: typeof parsed.confidence === 'number' ? parsed.confidence : null,
  };
}
