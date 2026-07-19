import Anthropic from '@anthropic-ai/sdk';

/**
 * Provider-agnostic LLM layer for Ask Atlas.
 *
 * The knowledge graph, trace paths, SQL, and statistics are always computed
 * programmatically. When an LLM is available it composes the conversational
 * answer over that verified evidence. Provider selection:
 *   - ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN set → Claude
 *   - otherwise GEMINI_API_KEY set → Gemini (REST, no SDK)
 *   - otherwise → deterministic template answers
 */

const ANTHROPIC_MODEL = () => process.env.SYSTEMATLAS_MODEL || 'claude-opus-4-8';
export const GEMINI_MODEL_CHAIN = () =>
  [
    process.env.GEMINI_MODEL,
    'gemini-flash-latest',      // alias for the latest stable Flash
    'gemini-3-flash-preview',
    'gemini-flash-lite-latest',
    'gemini-2.5-flash',         // legacy fallbacks for older keys
    'gemini-2.0-flash',
  ].filter(Boolean);

const GEMINI_MODELS = GEMINI_MODEL_CHAIN;

let anthropicClient = null;

export function availableProviders() {
  const providers = [];
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) providers.push('anthropic');
  if (process.env.GEMINI_API_KEY) providers.push('gemini');
  return providers;
}

export function activeProvider() {
  return availableProviders()[0] || null;
}

export function llmAvailable() {
  return activeProvider() !== null;
}

const SYSTEM_PROMPT = `You are Ask Atlas, the assistant inside SystemAtlas AI — an engineering intelligence platform that indexes repositories, database schemas, datasets, and a cross-layer knowledge graph.

Each user message comes with structured EVIDENCE gathered by static analysis and safe query execution (file/line citations, trace paths, query results, statistics), plus a WORKSPACE DIGEST summarizing everything that is indexed.

How to behave:
- You are a helpful conversational assistant. Answer follow-up questions naturally, using the conversation history.
- For questions about the workspace (code, architecture, database, data): base every claim on the provided evidence and digest. Cite files, line numbers, table.column names, and figures inline. Never invent files, functions, endpoints, tables, columns, or relationships that are not in the evidence.
- If the evidence attached to a workspace question looks unrelated to what was asked, say what you *can* verify from the digest and clearly flag the rest as unverified — do not force the evidence to fit.
- For general questions unrelated to the workspace (concepts, how-tos, casual chat): answer them helpfully like a normal assistant, and skip the evidence entirely. Briefly note when an answer is general knowledge rather than derived from the workspace.
- Answer in concise Markdown. Lead with the direct answer. No preamble.`;

/**
 * Compose the answer with the active provider, grounded in the evidence
 * bundle and prior conversation turns. Falls back to `fallbackAnswer`.
 */
export async function composeAnswer(question, evidenceBundle, fallbackAnswer, history = []) {
  const providers = availableProviders();
  if (!providers.length) return { answer: fallbackAnswer, composedBy: 'atlas-engine' };

  const userText = [
    `QUESTION:\n${question}`,
    `EVIDENCE (JSON, gathered by static analysis and safe queries):\n${JSON.stringify(evidenceBundle, null, 2)}`,
    `DRAFT ANSWER FROM THE DETERMINISTIC ENGINE (improve on it for workspace questions; ignore it if the question is general/casual):\n${fallbackAnswer}`,
  ].join('\n\n');

  // Try each configured provider in priority order (Claude, then Gemini),
  // so e.g. an out-of-credits Anthropic account degrades to Gemini, not to templates.
  for (const provider of providers) {
    try {
      const result = provider === 'anthropic'
        ? await askClaude(userText, history)
        : await askGemini(userText, history);
      if (!result.answer?.trim()) throw new Error('empty completion');
      return result;
    } catch (err) {
      console.warn(`LLM provider "${provider}" failed (${err.message})`);
    }
  }
  console.warn('All LLM providers failed; using deterministic answer');
  return { answer: fallbackAnswer, composedBy: 'atlas-engine' };
}

// ------------------------------------------------------------------ Claude

async function askClaude(userText, history, system = SYSTEM_PROMPT) {
  if (!anthropicClient) anthropicClient = new Anthropic();
  const messages = [];
  for (const turn of history) {
    messages.push({ role: 'user', content: turn.question });
    messages.push({ role: 'assistant', content: turn.answer });
  }
  messages.push({ role: 'user', content: userText });

  const response = await anthropicClient.messages.create({
    model: ANTHROPIC_MODEL(),
    max_tokens: 16000,
    system,
    messages,
  });
  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
  return { answer: text, composedBy: ANTHROPIC_MODEL() };
}

// ------------------------------------------------------------------ Gemini

async function askGemini(userText, history, system = SYSTEM_PROMPT) {
  const contents = [];
  for (const turn of history) {
    contents.push({ role: 'user', parts: [{ text: turn.question }] });
    contents.push({ role: 'model', parts: [{ text: turn.answer }] });
  }
  contents.push({ role: 'user', parts: [{ text: userText }] });

  let lastError = null;
  for (const model of GEMINI_MODELS()) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': process.env.GEMINI_API_KEY,
          },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: system }] },
            contents,
            generationConfig: { maxOutputTokens: 8192 },
          }),
        }
      );
      if (!res.ok) {
        const detail = await res.text();
        lastError = new Error(`${model}: HTTP ${res.status} ${detail.slice(0, 200)}`);
        // 404 = model unavailable to this key; 429 = per-model quota;
        // 503 = temporary overload — try the next model in the list.
        if (res.status === 404 || res.status === 429 || res.status === 503) continue;
        throw lastError;
      }
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (!text) {
        lastError = new Error(`${model}: empty response (${data.candidates?.[0]?.finishReason || 'no candidates'})`);
        continue;
      }
      return { answer: text, composedBy: model };
    } catch (err) {
      lastError = err;
      if (!/HTTP (404|429|503)/.test(String(err.message))) break;
    }
  }
  throw lastError || new Error('No Gemini model responded');
}

/**
 * Raw completion with a caller-supplied system prompt, walking the same
 * provider priority order. Used by the multi-agent supervisor and composer.
 * Returns {answer, composedBy} or null when every provider fails.
 */
export async function completeWith(system, userText, history = []) {
  for (const provider of availableProviders()) {
    try {
      const result = provider === 'anthropic'
        ? await askClaude(userText, history, system)
        : await askGemini(userText, history, system);
      if (result.answer?.trim()) return result;
    } catch (err) {
      console.warn(`completeWith: provider "${provider}" failed (${String(err.message).slice(0, 120)})`);
    }
  }
  return null;
}
