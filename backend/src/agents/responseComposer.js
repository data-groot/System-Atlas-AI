import { completeWith } from '../ask/llm.js';

/**
 * Response Composer — a final structured completion, not an autonomous agent.
 * Combines specialist findings + verification into one answer. It conducts no
 * new searches; unsupported claims are surfaced to it so they get dropped or
 * explicitly flagged, never silently repeated.
 */
export async function composeResponse(state, results, verification, deterministicResult) {
  const system = `You are the response composer of SystemAtlas AI. Merge the specialist findings below into ONE clear Markdown answer to the user's question.
Rules:
- Use ONLY the findings and evidence provided. No new facts.
- The verification report lists unsupported claims — OMIT those claims, or if essential, state explicitly that they could not be verified.
- Cite file:line locations inline where the findings provide them.
- Lead with the direct answer. No preamble, no meta-commentary about agents.
- If specialists disagree, say so plainly.`;

  const user = [
    `QUESTION: ${state.question}`,
    state.context?.label ? `UI CONTEXT: the user is looking at ${state.context.scope} · ${state.context.label}` : '',
    ...results.map((r) => `--- ${r.name.toUpperCase()} AGENT FINDINGS (confidence ${r.confidence ?? 'n/a'}):\n${JSON.stringify({ summary: r.summary, files: r.files, claims: r.claims, nodes: r.nodes, edges: r.edges })}`),
    `--- VERIFICATION REPORT:\n${JSON.stringify(verification)}`,
    deterministicResult?.evidence?.length
      ? `--- ADDITIONAL DETERMINISTIC EVIDENCE:\n${JSON.stringify(deterministicResult.evidence.slice(0, 8))}`
      : '',
  ].filter(Boolean).join('\n\n');

  const result = await completeWith(system, user, state.history);
  if (result) return { text: result.answer, model: result.composedBy };

  // Deterministic merge when every provider fails: verified summaries only.
  const text = results
    .map((r) => `**${r.name} agent**: ${r.summary}`)
    .join('\n\n');
  return text ? { text, model: 'atlas-engine (composer fallback)' } : null;
}
