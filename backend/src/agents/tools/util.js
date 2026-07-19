import { tool } from '@langchain/core/tools';
import { summarizeInput } from '../state.js';

/**
 * Shared tool factory: wraps a deterministic function as a LangChain tool,
 * recording every invocation into the orchestration state as
 * {agent, tool, input}. Tool errors are returned as JSON, never thrown.
 */
export function defineTool(steps, agent, { name, description, schema }, fn) {
  return tool(
    async (input) => {
      steps.push({ agent, tool: name, input: summarizeInput(input) });
      try {
        const result = await fn(input);
        return typeof result === 'string' ? result : JSON.stringify(result);
      } catch (err) {
        return JSON.stringify({ error: err.message });
      }
    },
    { name, description, schema }
  );
}
