import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';
import { makeTools } from './tools.js';
import { availableProviders, GEMINI_MODEL_CHAIN } from './llm.js';

/**
 * Ask Atlas agent — a LangGraph ReAct loop in which the LLM plans and calls
 * the five typed analysis tools (trace_value, inspect_schema, dataset_stats,
 * run_sql, search_code), then composes an evidence-grounded answer.
 *
 * All facts come from tool output; the model is instructed never to invent
 * files, endpoints, tables, or numbers. Falls back across Gemini models on
 * quota/availability errors; returns null so the caller can use the
 * deterministic engine when no model is usable.
 */

const SYSTEM_PROMPT = (digest, context) => `You are Ask Atlas, the agent inside SystemAtlas AI — an engineering intelligence platform that statically indexes repositories, database schemas, and datasets into a verified cross-layer knowledge graph.
${context && (context.scope || context.label) ? `
CURRENT UI CONTEXT — the user is looking at: ${[context.scope, context.label, context.detail].filter(Boolean).join(' · ')}.
When the question says "this" / "it" / "here", resolve it against this context first.
` : ''}

You have five analysis tools. PLAN which ones answer the question, call them, then compose the answer.
Budget: call at most 4 tools total. After that — or as soon as you have enough evidence — STOP calling tools and write your final answer from what you gathered. Never call the same tool with the same input twice.

Grounding rules — non-negotiable:
- Every claim about the workspace must come from tool output or the digest below. Never invent files, functions, endpoints, tables, columns, or numbers.
- Cite evidence inline: file:line locations, table.column names, exact figures from tool results.
- If tools can't verify part of the answer, say exactly which part is unverified.
- General questions unrelated to the workspace (concepts, casual chat): answer directly like a normal assistant, without tools, noting it's general knowledge.
- Answer in concise Markdown. Lead with the direct answer. No preamble, no narration of your tool usage.

WORKSPACE DIGEST (already verified, safe to cite):
${JSON.stringify(digest)}`;

export async function runAgent(question, history, digest, context = null) {
  // All usable (provider, model) pairs in priority order — an out-of-credits
  // Anthropic account degrades to the Gemini chain, not to templates.
  const candidates = availableProviders().flatMap((provider) =>
    provider === 'anthropic'
      ? [{ provider, model: process.env.SYSTEMATLAS_MODEL || 'claude-opus-4-8' }]
      : GEMINI_MODEL_CHAIN().map((m) => ({ provider, model: m }))
  );
  if (!candidates.length) return null;

  const messages = [];
  for (const turn of history) {
    messages.push({ role: 'user', content: turn.question });
    messages.push({ role: 'assistant', content: turn.answer });
  }
  messages.push({ role: 'user', content: question });

  for (const c of candidates) {
    const steps = [];
    try {
      const agent = createReactAgent({
        llm: makeModel(c),
        tools: makeTools(steps),
        prompt: SYSTEM_PROMPT(digest, context),
      });
      // Hard cap per candidate so one wedged model can't stall the request.
      const result = await withTimeout(
        agent.invoke({ messages }, { recursionLimit: 12 }),
        90_000,
        `${c.model} timed out`
      );
      const last = result.messages[result.messages.length - 1];
      const text = contentToText(last?.content).trim();
      if (!text) throw new Error('empty agent response');
      return { answer: text, composedBy: `${c.model} · LangGraph agent`, steps };
    } catch (err) {
      const msg = String(err.message);
      console.warn(`Agent failed on ${c.model}: ${msg.slice(0, 160)}`);
      // Recursion-limit and timeout failures are behavioral, not availability:
      // retrying the same loop on another model just multiplies the delay.
      // Fall back to the single grounded completion instead.
      if (/Recursion limit|timed out/i.test(msg)) return null;
      // Availability errors (quota, overload, unknown model) → next candidate.
    }
  }
  return null;
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), ms); }),
  ]);
}

function makeModel({ provider, model }) {
  if (provider === 'anthropic') {
    return new ChatAnthropic({ model, maxTokens: 8000 });
  }
  return new ChatGoogleGenerativeAI({
    model,
    apiKey: process.env.GEMINI_API_KEY,
    maxOutputTokens: 8192,
  });
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => c.text || '').join('');
  return '';
}
