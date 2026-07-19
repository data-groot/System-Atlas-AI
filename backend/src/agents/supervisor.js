import { completeWith } from '../ask/llm.js';
import { extractJson } from './llmRunner.js';
import { SPECIALISTS } from './registry.js';

/**
 * Supervisor: decides which specialists run for a question.
 * Hybrid routing — deterministic table first (fast, predictable), a small
 * LLM planning call only when the intent is ambiguous. Returns an array of
 * specialist names, or null when the question is outside the multi-agent
 * v1 scope (the caller then falls back to the existing single agent).
 */

// v1 scope: repository, architecture, dataset specialists.
// Unrouted intents (trace, flow, schema, dataQuery, onboarding) intentionally
// return null → handled by the proven single-agent path until the Flow and
// Database agents ship.
const INTENT_PLANS = {
  repo: ['repository'],
  architecture: ['repository', 'architecture'],
  data: ['dataset'],
};

export async function planFor({ question, intent, context }) {
  // 1. Deterministic routing by intent.
  if (INTENT_PLANS[intent]) return INTENT_PLANS[intent];

  // 2. Deterministic routing by UI context for ambiguous questions.
  if (intent === 'overview' && context?.scope) {
    if (context.scope.startsWith('dataset:')) return ['dataset'];
    if (context.scope.startsWith('repo:')) return ['repository'];
    if (context.scope === 'cross-system') return ['repository', 'architecture'];
  }

  // 3. LLM supervisor only for genuinely ambiguous questions.
  if (intent === 'overview') {
    const result = await completeWith(
      `You are the routing supervisor of a code-intelligence platform. Available specialist agents: ${Object.keys(SPECIALISTS).join(', ')}. Reply with ONLY a JSON object: {"agents": ["..."]} choosing 1-2 agents for the question, or {"agents": []} if none fits (general chit-chat, database schema detail, or step-by-step tracing).`,
      `Question: ${question}\nUI context: ${context ? `${context.scope} ${context.label}` : 'none'}`
    );
    if (result) {
      const parsed = extractJson(result.answer);
      const agents = (parsed?.agents || []).filter((a) => SPECIALISTS[a]).slice(0, 2);
      if (agents.length) return agents;
    }
  }

  return null;
}
