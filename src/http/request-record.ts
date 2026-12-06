import { RequestRecord, type RequestOutcome } from "../domain/schemas.ts";
import type { NodeTraceEvent, Route, RouteSource } from "../domain/types.ts";
import type { RequestContext } from "./request-context.ts";
import type { ApprovalReplyWithId, ChatErrorReply, ChatReplyWithId } from "./schemas.ts";

type ReplyBody = ChatReplyWithId | ApprovalReplyWithId | ChatErrorReply;

/** Outcomes whose record carries the thrown error (research R4). */
const OUTCOMES_WITH_ERROR: readonly RequestOutcome[] = ["run_failed", "model_unavailable", "internal"];

/** A 200 body names its outcome in `stopReason`, a 202 in `status`, and an error body in `error`. */
export function outcomeOf(body: ReplyBody): RequestOutcome {
  if ("error" in body) return body.error;
  if ("status" in body) return body.status;
  return body.stopReason;
}

/** The route and its source from the first `route` event; both null when the trace has none. */
export function routeOf(trace: readonly NodeTraceEvent[]): { route: Route; routeSource: RouteSource } | { route: null; routeSource: null } {
  for (const event of trace) {
    if (event.type === "route") return { route: event.route, routeSource: event.source };
  }
  return { route: null, routeSource: null };
}

/**
 * Builds the record of one /chat request from its validated reply. The trace is the reply's own
 * (SC-003); partial metrics and trace on a 502 or 503 are kept, and absent ones become null and [].
 * Pure: the finish time comes from the caller.
 */
export function toRequestRecord(
  context: RequestContext,
  finishedAt: Date,
  reply: { status: number; body: ReplyBody },
  failure?: { name: string; message: string },
): { record: RequestRecord; trace: NodeTraceEvent[] } {
  const { body } = reply;
  const outcome = outcomeOf(body);
  const trace: NodeTraceEvent[] = "trace" in body && body.trace !== undefined ? [...body.trace] : [];
  const metrics = "metrics" in body && body.metrics !== undefined ? body.metrics : null;
  const conversationId = "conversationId" in body ? body.conversationId : null;
  const error = OUTCOMES_WITH_ERROR.includes(outcome) && failure ? { name: failure.name, message: failure.message } : null;

  const record = RequestRecord.parse({
    requestId: context.requestId,
    conversationId,
    ...routeOf(trace),
    outcome,
    httpStatus: reply.status,
    startedAt: context.startedAt.toISOString(),
    durationMs: Math.max(0, Math.round(finishedAt.getTime() - context.startedAt.getTime())),
    error,
    metrics,
  });
  return { record, trace };
}
