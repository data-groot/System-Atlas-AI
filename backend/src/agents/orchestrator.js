import { createState } from './state.js';
import { planFor } from './supervisor.js';
import { runSpecialist } from './registry.js';
import { verifyFindings } from './verificationAgent.js';
import { composeResponse } from './responseComposer.js';

/**
 * Multi-agent orchestration pipeline:
 *
 *   supervisor plan → specialists (parallel) → deterministic verification
 *   → response composer
 *
 * Behind the MULTI_AGENT flag (on by default, MULTI_AGENT=0 disables).
 * Returns null whenever the question is out of scope or anything fails —
 * the caller's existing chain (single agent → composeAnswer → template)
 * remains the safety net, so this can never make answers worse.
 */
export function multiAgentEnabled() {
  return process.env.MULTI_AGENT !== '0';
}

export async function runOrchestration({ question, history, context, intent, ws, digest, deterministicResult, forcedPlan = null }) {
  if (!multiAgentEnabled()) return null;

  const state = createState({ question, history, context, intent, digest });

  try {
    // 1. Plan (supervisor) — or a forced plan from a domain route.
    state.plan = forcedPlan || (await planFor({ question, intent, context }));
    if (!state.plan || !state.plan.length) return null;

    // 2. Specialists — independent in v1, so run them in parallel.
    const results = await Promise.all(state.plan.map((name) => runSpecialist(name, state, ws)));
    state.orchestration = results.map((r) => ({
      agent: r.name,
      status: r.ok ? 'completed' : 'failed',
      durationMs: r.durationMs || 0,
      toolsCalled: r.toolsCalled || [],
      claims: (r.claims || []).length,
      confidence: r.confidence ?? null,
    }));
    const okResults = results.filter((r) => r.ok);
    if (!okResults.length) return null;
    state.completedAgents = okResults.map((r) => r.name);
    for (const r of okResults) state.findings[r.name] = r;

    // 3. Verification — mechanical checks against the index, no LLM.
    state.verification = verifyFindings(ws, okResults);

    // 4. Compose.
    const composed = await composeResponse(state, okResults, state.verification, deterministicResult);
    if (!composed?.text) return null;

    return {
      answer: composed.text,
      composedBy: `multi-agent [${state.completedAgents.join(' + ')}] · ${composed.model}`,
      steps: state.agentSteps,
      orchestration: [
        ...state.orchestration,
        { agent: 'verification', status: 'completed', durationMs: 0, toolsCalled: [], claims: state.verification.verifiedClaims, unsupported: state.verification.unsupportedClaims.length },
      ],
      verification: state.verification,
    };
  } catch (err) {
    console.warn(`Multi-agent orchestration failed: ${String(err.message).slice(0, 160)}`);
    return null;
  }
}
