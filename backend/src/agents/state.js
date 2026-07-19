import { randomUUID } from 'node:crypto';

/**
 * Shared orchestration state for one multi-agent request. Lives only for the
 * duration of the request — no persistence, no cross-request memory.
 */
export function createState({ question, history = [], context = null, intent = null, digest = null }) {
  return {
    requestId: randomUUID(),
    startedAt: Date.now(),
    question,
    history,
    context, // {scope, label, detail} from the UI, or null
    intent,
    digest,

    plan: [],
    completedAgents: [],

    findings: {},     // agentName → parsed specialist result
    evidence: [],     // merged evidence entries
    warnings: [],
    verification: null,

    agentSteps: [],   // [{agent, tool, input}] — every tool invocation
    orchestration: [],// [{agent, status, durationMs, toolsCalled, claims}]
    errors: [],
  };
}

/** Compact a tool input for step recording (keeps payloads readable). */
export function summarizeInput(input) {
  if (input == null) return '';
  if (typeof input === 'string') return input.slice(0, 140);
  try {
    return JSON.stringify(input).slice(0, 140);
  } catch {
    return String(input).slice(0, 140);
  }
}
