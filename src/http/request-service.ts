import { RequestNotFoundError } from "../domain/errors.ts";
import type { RequestRecord } from "../domain/schemas.ts";
import type { NodeTraceEvent, StoredTraceEvent } from "../domain/types.ts";
import type { LogEvent } from "../obs/logger.ts";
import type { RequestContext } from "./request-context.ts";
import { toRequestRecord } from "./request-record.ts";
import type { ResolvedSettings } from "./server.ts";

type RecordedReply = Parameters<typeof toRequestRecord>[2];

/**
 * Pure: the log events that follow a stored record: one `trace_event` per trace event (positions
 * 0..N-1), then `request_finished`. Metrics-derived fields are present only when the record has metrics.
 */
export function finishLogEvents(record: RequestRecord, trace: readonly NodeTraceEvent[]): LogEvent[] {
  const { requestId, metrics } = record;
  const events: LogEvent[] = trace.map((event, position) => ({ event: "trace_event", requestId, position, trace: event }));
  events.push({
    event: "request_finished",
    requestId,
    ...(record.conversationId !== null && { conversationId: record.conversationId }),
    outcome: record.outcome,
    httpStatus: record.httpStatus,
    durationMs: record.durationMs,
    route: record.route,
    routeSource: record.routeSource,
    ...(metrics !== null && { llmCalls: metrics.llmCalls, promptTokens: metrics.promptTokens, modelUsed: metrics.modelUsed }),
    traceEvents: trace.length,
  });
  return events;
}

/**
 * Stores the record of one /chat request. It never throws (FR-008): a failure to build or save
 * the record is logged and the reply goes out unchanged.
 */
export function recordRequest(
  settings: ResolvedSettings,
  context: RequestContext,
  reply: RecordedReply,
  failure?: { name: string; message: string },
): void {
  const requestId = context.requestId;
  const storeFailed = (error: unknown) =>
    settings.logger.log({
      event: "request_store_failed",
      requestId,
      errorName: error instanceof Error ? error.name : "UnknownThrow",
    });
  let built: ReturnType<typeof toRequestRecord>;
  try {
    built = toRequestRecord(context, settings.clock(), reply, failure);
  } catch (error) {
    // No record means no outcome, status, or trace to report, so no request_finished either.
    storeFailed(error);
    return;
  }
  try {
    settings.requests.save(built.record, built.trace);
  } catch (error) {
    storeFailed(error);
  }
  try {
    for (const event of finishLogEvents(built.record, built.trace)) settings.logger.log(event);
  } catch {
    // A logger failure never reaches the reply (FR-008).
  }
}

/** The stored record and its trace, or `RequestNotFoundError` for an unknown id. */
export function findRequest(
  settings: ResolvedSettings,
  requestId: string,
): RequestRecord & { trace: StoredTraceEvent[] } {
  const found = settings.requests.find(requestId);
  if (found === undefined) throw new RequestNotFoundError(requestId);
  return found;
}
