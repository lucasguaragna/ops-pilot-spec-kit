export type TraceEvent =
  | { type: "thought"; content: string }
  | { type: "action"; tool: string; args: Record<string, unknown> }
  | { type: "observation"; tool: string; content: string }
  | { type: "plan"; steps: string[] }
  | { type: "critique"; approved: boolean; fix?: "rerun" | "rewrite"; content: string }
  | { type: "answer"; content: string }
  /** Added by the graph, never by a strategy: the history was summarized for this request. */
  | { type: "summarize"; content: string; absorbed: number }
  /** Added by the graph's router: which strategy runs, why, and who decided. */
  | { type: "route"; route: Route; reason: string; source: RouteSource }
  /**
   * A model call switched from the primary model to the fallback model. `error` is the class name
   * of the error that ended the primary attempts, never provider text.
   */
  | { type: "fallback"; from: string; to: string; error: string }
  /** The run paused before a write tool; the engineer must approve or deny `actionId`. */
  | { type: "approval_request"; actionId: string; tool: WriteTool; args: Record<string, unknown> }
  /** The engineer's decision on `actionId`; `result` is the held tool's output, only when approved. */
  | { type: "approval_decision"; actionId: string; decision: "approved" | "denied"; result?: string };

/** The tools that change the ops state. They never run without the engineer's approval over HTTP. */
export const WRITE_TOOLS = ["open_incident", "resolve_incident"] as const;
export type WriteTool = (typeof WRITE_TOOLS)[number];

/** Every trace event type. The check below fails the build if it drifts from `TraceEvent`. */
export const TRACE_EVENT_TYPES = [
  "thought",
  "action",
  "observation",
  "plan",
  "critique",
  "answer",
  "summarize",
  "route",
  "fallback",
  "approval_request",
  "approval_decision",
] as const satisfies readonly TraceEvent["type"][];

/** The strategies the production graph can run. Each is also the name of its graph node. */
export type Route = "react" | "plan-execute" | "reflect";

/** Who decided the route: the router, the caller (override), or the fallback after a router failure. */
export type RouteSource = "router" | "override" | "fallback";

/** Every route source. The check below fails the build if it drifts from `RouteSource`. */
export const ROUTE_SOURCES = ["router", "override", "fallback"] as const satisfies readonly RouteSource[];

/** The strategies the graph can run, in the order the router's table lists them. */
export const ROUTES = ["react", "plan-execute", "reflect"] as const satisfies readonly Route[];

export interface RouteDecision {
  route: Route;
  reason: string;
  source: RouteSource;
}

/** The steps of the production graph. */
export type NodeName = "context" | "router" | Route | "response";

/** Every node of the production graph, in graph order. */
export const NODE_NAMES = ["context", "router", ...ROUTES, "response"] as const satisfies readonly NodeName[];

/** A trace event that says which graph node produced it. */
export type NodeTraceEvent = TraceEvent & { node: NodeName };

/** A trace event as stored: `position` is its index in the reply's trace. */
export type StoredTraceEvent = NodeTraceEvent & { position: number };

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type AssertTrue<T extends true> = T;

/** Compile-time checks: each list covers its union exactly, with no member missing and none extra. */
export type RuntimeListsExact = [
  AssertTrue<Equals<(typeof TRACE_EVENT_TYPES)[number], TraceEvent["type"]>>,
  AssertTrue<Equals<(typeof ROUTE_SOURCES)[number], RouteSource>>,
];

export interface Metrics {
  llmCalls: number;
  latencyMs: number;
  /**
   * Sum of `usage_metadata.input_tokens` over every model call of the run that finished and
   * reported usage. Null when none did.
   */
  promptTokens: number | null;
  /** Sum of `usage_metadata.output_tokens` over the same calls. Null when none reported. */
  completionTokens: number | null;
  /** The model that answered the last finished call; null when no call did. */
  modelUsed: string | null;
}

/** Plain data, not an Error instance, so results stay printable. Never holds a secret. */
export interface RunError {
  name: string;
  message: string;
  /** Class name of the wrapped error, set when a model call failed on every model. */
  cause?: string;
}

export type StopReason = "completed" | "iteration_limit" | "error";

export type RunResult<E = TraceEvent> = { trace: E[]; metrics: Metrics } & (
  | { stopReason: "completed"; answer: string }
  | { stopReason: "iteration_limit"; answer: null }
  | { stopReason: "error"; answer: null; error: RunError }
);

export interface RunOptions {
  maxIterations: number;
  /** Once aborted, no new model or tool call starts. */
  signal?: AbortSignal;
}

export interface ReasoningStrategy {
  name: string;
  /** The system instructions of the strategy's first model call; measured as 0 when absent. */
  systemPrompt?: string;
  run(input: string, options: RunOptions): Promise<RunResult>;
}
