import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { GraphInterrupt } from "@langchain/langgraph";
import { actionKey, type GateSeed } from "../domain/approval.ts";
import { WRITE_TOOLS, type WriteTool } from "../domain/types.ts";

/** What the model reads when a write call was denied earlier in the chain. */
export const DENIED_TEXT = "Error: the engineer denied this action. Do not retry it.";

/** The write call that paused this run, and the controller that stops it. One per run. */
export interface ApprovalHolder {
  pending: { tool: WriteTool; args: Record<string, unknown> } | undefined;
  readonly controller: AbortController;
}

/** A holder whose controller also aborts when `signal` does (the request timeout). */
export function createApprovalHolder(signal?: AbortSignal): ApprovalHolder {
  const controller = new AbortController();
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  return { pending: undefined, controller };
}

const isWriteTool = (name: string): name is WriteTool => (WRITE_TOOLS as readonly string[]).includes(name);

/**
 * Wraps the write tools so they never run without a decision (research R1). An approved call
 * answers with the result the service stored; a denied one refuses; any other call records itself
 * as the pending action, aborts the run, and throws a `GraphInterrupt` that ends the agent's loop.
 * Read tools pass through untouched.
 */
export function gateWriteTools(
  tools: readonly StructuredToolInterface[],
  { holder, seed }: { holder: ApprovalHolder; seed: GateSeed },
): StructuredToolInterface[] {
  return tools.map((inner) => {
    if (!isWriteTool(inner.name)) return inner;
    const name = inner.name;
    return tool(
      async (input: Record<string, unknown>) => {
        const key = actionKey(name, input);
        const approved = seed.approved.get(key);
        if (approved !== undefined) return approved;
        if (seed.denied.has(key)) return DENIED_TEXT;
        holder.pending ??= { tool: name, args: input };
        holder.controller.abort(new Error("Paused for approval"));
        // The agent's tool node rethrows an interrupt instead of feeding it back to the model, so
        // the loop stops here; an abort alone does not stop LangGraph's background steps.
        throw new GraphInterrupt();
      },
      { name, description: inner.description, schema: inner.schema },
    ) as unknown as StructuredToolInterface;
  });
}
