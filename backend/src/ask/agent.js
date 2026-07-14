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

const SYSTEM_PROMPT = (digest) => `You are Ask Atlas, the agent inside SystemAtlas AI — an engineering intelligence platform that statically indexes repositories, database schemas, and datasets into a verified cross-layer knowledge graph.

You have five analysis tools. PLAN which ones answer the question, call them (multiple tools and repeat calls are fine), then compose the answer.

Grounding rules — non-negotiable:
- Every claim about the workspace must come from tool output or the digest below. Never invent files, functions, endpoints, tables, columns, or numbers.
- Cite evidence inline: file:line locations, table.column names, exact figures from tool results.
- If tools can't verify part of the answer, say exactly which part is unverified.
- General questions unrelated to the workspace (concepts, casual chat): answer directly like a normal assistant, without tools, noting it's general knowledge.
- Answer in concise Markdown. Lead with the direct answer. No preamble, no narration of your tool usage.

WORKSPACE DIGEST (already verified, safe to cite):
${JSON.stringify(digest)}`;

export async function runAgent(question, history, digest) {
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
        prompt: SYSTEM_PROMPT(digest),
      });
      const result = await agent.invoke({ messages }, { recursionLimit: 14 });
      const last = result.messages[result.messages.length - 1];
      const text = contentToText(last?.content).trim();
      if (!text) throw new Error('empty agent response');
      return { answer: text, composedBy: `${c.model} · LangGraph agent`, steps };
    } catch (err) {
      console.warn(`Agent failed on ${c.model}: ${String(err.message).slice(0, 160)}`);
      // Try the next (provider, model) candidate; the caller falls back to the
      // single-completion path, then to templates, once all are exhausted.
    }
  }
  return null;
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
