import type { NodeTraceEvent, Route, RouteSource } from "../domain/types.ts";

/**
 * One JSON object per line. Every member lists only the fields the log contract allows
 * (specs/014-request-trace-logs/contracts/log-lines.md); nothing else can reach a line.
 */
export type LogEvent =
  | { event: "request_started"; requestId: string; method: string; path: string }
  | {
      event: "trace_event";
      requestId: string;
      position: number;
      /** The trace event; only its node, type, and metadata (never content) are logged. */
      trace: NodeTraceEvent;
    }
  | {
      event: "request_finished";
      requestId: string;
      conversationId?: string;
      outcome?: string;
      httpStatus?: number;
      durationMs?: number;
      route?: Route | null;
      routeSource?: RouteSource | null;
      llmCalls?: number;
      promptTokens?: number | null;
      modelUsed?: string | null;
      traceEvents?: number;
    }
  | {
      event: "run_failed";
      requestId: string;
      errorName: string;
      cause?: string;
      httpStatus?: number;
    }
  | { event: "request_failed"; requestId: string; errorName: string }
  | { event: "request_store_failed"; requestId: string; errorName: string }
  | {
      event: "summary_stored";
      requestId: string;
      conversationId: string;
      absorbed: number;
      droppedSecrets: number;
    }
  | {
      event: "summary_failed";
      requestId: string;
      conversationId: string;
      reason: "empty" | "conflict" | "timeout" | "thrown";
      errorName?: string;
      timeoutMs?: number;
    }
  | { event: "learning_saved"; requestId: string; memoryId: string }
  | { event: "learning_duplicate"; requestId: string; memoryId: string }
  | { event: "learning_skipped"; requestId: string; reason: string }
  | {
      event: "learning_failed";
      requestId: string;
      reason: "timeout" | "thrown";
      errorName?: string;
      timeoutMs?: number;
    };

type Fields = Record<string, string | number | boolean | null | undefined>;

function assertNever(value: never): never {
  throw new Error(`Unhandled trace event: ${JSON.stringify(value)}`);
}

/** Metadata of a trace event. Never content, args, a route reason, or plan step text. */
export function traceEventFields(
  event: NodeTraceEvent,
): Record<string, string | number | boolean> {
  switch (event.type) {
    case "thought":
    case "answer":
      return {};
    case "action":
    case "observation":
      return { tool: event.tool };
    case "plan":
      return { steps: event.steps.length };
    case "critique":
      return event.fix === undefined
        ? { approved: event.approved }
        : { approved: event.approved, fix: event.fix };
    case "summarize":
      return { absorbed: event.absorbed };
    case "route":
      return { route: event.route, source: event.source };
    case "fallback":
      return { from: event.from, to: event.to, error: event.error };
    case "approval_request":
      return { actionId: event.actionId, tool: event.tool };
    case "approval_decision":
      return { actionId: event.actionId, decision: event.decision };
    default:
      return assertNever(event);
  }
}

function levelOf(event: LogEvent): "info" | "error" {
  switch (event.event) {
    case "request_finished":
      return (event.httpStatus ?? 0) >= 500 ? "error" : "info";
    case "summary_failed":
      return event.reason === "empty" || event.reason === "conflict" ? "info" : "error";
    case "run_failed":
    case "request_failed":
    case "request_store_failed":
    case "learning_failed":
      return "error";
    case "request_started":
    case "trace_event":
    case "summary_stored":
    case "learning_saved":
    case "learning_duplicate":
    case "learning_skipped":
      return "info";
    default:
      return assertNever(event);
  }
}

/** The fields of an event beyond the common ones, picked one by one. */
function eventFields(event: LogEvent): Fields {
  switch (event.event) {
    case "request_started":
      return { method: event.method, path: event.path };
    case "trace_event":
      return {
        position: event.position,
        node: event.trace.node,
        type: event.trace.type,
        ...traceEventFields(event.trace),
      };
    case "request_finished":
      return {
        conversationId: event.conversationId,
        outcome: event.outcome,
        httpStatus: event.httpStatus,
        durationMs: event.durationMs,
        route: event.route,
        routeSource: event.routeSource,
        llmCalls: event.llmCalls,
        promptTokens: event.promptTokens,
        modelUsed: event.modelUsed,
        traceEvents: event.traceEvents,
      };
    case "run_failed":
      return { errorName: event.errorName, cause: event.cause, httpStatus: event.httpStatus };
    case "request_failed":
    case "request_store_failed":
      return { errorName: event.errorName };
    case "summary_stored":
      return {
        conversationId: event.conversationId,
        absorbed: event.absorbed,
        droppedSecrets: event.droppedSecrets,
      };
    case "summary_failed":
      return {
        conversationId: event.conversationId,
        reason: event.reason,
        errorName: event.reason === "thrown" ? event.errorName : undefined,
        timeoutMs: event.reason === "timeout" ? event.timeoutMs : undefined,
      };
    case "learning_saved":
    case "learning_duplicate":
      return { memoryId: event.memoryId };
    case "learning_skipped":
      return { reason: event.reason };
    case "learning_failed":
      return {
        reason: event.reason,
        errorName: event.reason === "thrown" ? event.errorName : undefined,
        timeoutMs: event.reason === "timeout" ? event.timeoutMs : undefined,
      };
    default:
      return assertNever(event);
  }
}

/** One JSON line (no newline) with only the fields the contract allows. */
export function toLogLine(event: LogEvent, at: Date): string {
  const out: Record<string, string | number | boolean | null> = {
    at: at.toISOString(),
    level: levelOf(event),
    event: event.event,
    requestId: event.requestId,
  };
  for (const [key, value] of Object.entries(eventFields(event))) {
    if (value !== undefined) out[key] = value;
  }
  return JSON.stringify(out);
}

export interface Logger {
  log(event: LogEvent): void;
}

export function createLogger(
  sink: (line: string) => void,
  clock: () => Date = () => new Date(),
): Logger {
  return { log: (event) => sink(toLogLine(event, clock())) };
}

export const stdoutLogger: Logger = createLogger((line) => process.stdout.write(line + "\n"));

