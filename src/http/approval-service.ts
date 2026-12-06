import { canonicalJson, chainDecisions, decide, type Decision } from "../domain/approval.ts";
import { ApprovalDecidedError, ApprovalExpiredError, ApprovalNotFoundError } from "../domain/errors.ts";
import type { PendingAction } from "../domain/schemas.ts";
import type { NodeTraceEvent } from "../domain/types.ts";
import type { ChatOutcome } from "./chat-reply.ts";
import { runChat } from "./chat-service.ts";
import type { ResolvedSettings } from "./server.ts";

/**
 * Pure: what the replayed run reads after the message: every decision of the chain so far, oldest
 * first, so the model neither repeats an approved call nor retries a denied one.
 */
export function decisionNote(chain: readonly Pick<PendingAction, "tool" | "args" | "state" | "result">[]): string {
  const lines = chain.flatMap((action) => {
    const call = `${action.tool} ${canonicalJson(action.args)}`;
    if (action.state === "approved") return [`- Approved and already run: ${call}. Result: ${action.result ?? ""}`];
    if (action.state === "denied") return [`- Denied, not run: ${call}`];
    if (action.state === "expired") return [`- Expired, not run: ${call}`];
    return [];
  });
  return [
    "[Engineer decisions]",
    ...lines,
    "Do not call these tools again for the same incidents or services. Finish the rest of the request, or answer now if nothing is left.",
  ].join("\n");
}

/** Runs the held tool exactly as the engineer saw it, with the ungated tool. */
async function runHeldTool(settings: ResolvedSettings, action: PendingAction): Promise<string> {
  const held = settings.createDependencies().tools.find((candidate) => candidate.name === action.tool);
  if (held === undefined) throw new Error(`The held tool is not available: ${action.tool}`);
  const output: unknown = await held.invoke(action.args);
  return typeof output === "string" ? output : JSON.stringify(output);
}

/**
 * Applies the engineer's decision to one pending action, then replays the original message so the
 * copilot finishes its answer (research R1). On approve the held tool runs once, before the replay,
 * and its result is stored, so a failed replay never runs it again.
 *
 * Throws ApprovalNotFoundError, ApprovalDecidedError, or ApprovalExpiredError before anything runs.
 */
export async function decideAction(
  settings: ResolvedSettings,
  actionId: string,
  decision: Decision,
  context: { requestId: string },
): Promise<ChatOutcome> {
  const { pendingActions, approvalsInFlight } = settings;
  const action = pendingActions.get(actionId);
  if (action === undefined) throw new ApprovalNotFoundError(actionId);
  // A second decision that arrives while the first one is still running its tool.
  if (approvalsInFlight.has(actionId)) throw new ApprovalDecidedError(actionId, decision === "approve" ? "approved" : "denied");

  const now = settings.clock();
  const verdict = decide(action, decision, now);
  if (verdict.kind === "expired") {
    pendingActions.markDecided(actionId, "expired", null, now.toISOString());
    throw new ApprovalExpiredError(actionId);
  }
  if (verdict.kind === "already_decided") throw new ApprovalDecidedError(actionId, verdict.state);

  let result: string | undefined;
  approvalsInFlight.add(actionId);
  try {
    if (verdict.kind === "approve") {
      result = await runHeldTool(settings, action);
      pendingActions.markDecided(actionId, "approved", result, settings.clock().toISOString());
    } else {
      pendingActions.markDecided(actionId, "denied", null, settings.clock().toISOString());
    }
  } finally {
    approvalsInFlight.delete(actionId);
  }

  const decisionEvent: NodeTraceEvent = {
    node: "context",
    type: "approval_decision",
    actionId,
    decision: verdict.kind === "approve" ? "approved" : "denied",
    ...(result !== undefined && { result }),
  };
  const chain = pendingActions.chainOf(actionId);
  return runChat(
    settings,
    {
      message: action.message,
      conversationId: action.conversationId,
      reflect: false,
      ...(action.strategy !== null && { strategy: action.strategy }),
      ...(action.userId !== null && { userId: action.userId }),
    },
    context,
    {
      seed: chainDecisions(chain),
      previousActionId: actionId,
      decisionEvent,
      note: decisionNote(chain),
    },
  );
}
