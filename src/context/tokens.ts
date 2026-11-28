import type { AIMessage } from "@langchain/core/messages";
import type { ChatGeneration, LLMResult } from "@langchain/core/outputs";

/**
 * A rough token count: the text length divided by 4, rounded up (0 for an empty text). It is a
 * teaching baseline, not a tokenizer: `length` counts UTF-16 code units, so accented letters count
 * 1 and an emoji counts 2, and real tokenizers differ by language and content.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const isTokenCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * The sum of one usage field over the output's chat generations whose message carries a
 * non-negative integer. undefined when none does, so a provider that reports nothing is told
 * apart from one that reported 0.
 */
function usageTokensOf(output: LLMResult, field: "input_tokens" | "output_tokens"): number | undefined {
  let total: number | undefined;
  for (const generation of output.generations.flat()) {
    // Only chat generations carry a message, and only an AI message carries usage metadata.
    const message = (generation as Partial<ChatGeneration>).message as Partial<AIMessage> | undefined;
    const reported = message?.usage_metadata?.[field];
    if (isTokenCount(reported)) total = (total ?? 0) + reported;
  }
  return total;
}

/** The input tokens a finished model call reported (`usage_metadata.input_tokens`), or undefined. */
export function promptTokensOf(output: LLMResult): number | undefined {
  return usageTokensOf(output, "input_tokens");
}

/** The output tokens a finished model call reported (`usage_metadata.output_tokens`), or undefined. */
export function completionTokensOf(output: LLMResult): number | undefined {
  return usageTokensOf(output, "output_tokens");
}

/** Adds a call's reported tokens to a run's total. The total is null until some call reports. */
export function addPromptTokens(total: number | null, more: number | null | undefined): number | null {
  if (more === null || more === undefined) return total;
  return (total ?? 0) + more;
}

/** Adds a call's reported completion tokens to a run's total. The total is null until some call reports. */
export const addCompletionTokens = addPromptTokens;
