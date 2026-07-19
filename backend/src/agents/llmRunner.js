import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';
import { availableProviders, GEMINI_MODEL_CHAIN } from '../ask/llm.js';

/**
 * Shared ReAct runner for specialist agents: provider/model fallback chain,
 * per-candidate timeout, recursion limit. Returns {text, model} or null.
 * (Same guardrail design as ask/agent.js, generalized for arbitrary
 * prompts/tools so every specialist inherits identical behavior.)
 */
export async function runReact({ system, messages, tools, recursionLimit = 10, timeoutMs = 75_000 }) {
  const candidates = availableProviders().flatMap((provider) =>
    provider === 'anthropic'
      ? [{ provider, model: process.env.SYSTEMATLAS_MODEL || 'claude-opus-4-8' }]
      : GEMINI_MODEL_CHAIN().map((m) => ({ provider, model: m }))
  );

  for (const c of candidates) {
    try {
      const agent = createReactAgent({ llm: makeModel(c), tools, prompt: system });
      const result = await withTimeout(
        agent.invoke({ messages }, { recursionLimit }),
        timeoutMs,
        `${c.model} timed out`
      );
      const last = result.messages[result.messages.length - 1];
      const text = contentToText(last?.content).trim();
      if (!text) throw new Error('empty agent response');
      return { text, model: c.model };
    } catch (err) {
      const msg = String(err.message);
      console.warn(`Specialist run failed on ${c.model}: ${msg.slice(0, 140)}`);
      // Behavioral failures → give up (caller falls back); availability → next model.
      if (/Recursion limit|timed out/i.test(msg)) return null;
    }
  }
  return null;
}

function makeModel({ provider, model }) {
  if (provider === 'anthropic') return new ChatAnthropic({ model, maxTokens: 8000 });
  return new ChatGoogleGenerativeAI({ model, apiKey: process.env.GEMINI_API_KEY, maxOutputTokens: 8192 });
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => c.text || '').join('');
  return '';
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), ms); }),
  ]);
}

/**
 * Extract the trailing JSON block a specialist was instructed to emit.
 * Tolerates ```json fences and stray prose; returns null when unparseable.
 */
export function extractJson(text) {
  const fence = text.match(/```json\s*([\s\S]*?)```/i) || text.match(/```\s*([\s\S]*?)```\s*$/);
  const candidates = [];
  if (fence) candidates.push(fence[1]);
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch { /* try next */ }
  }
  return null;
}
