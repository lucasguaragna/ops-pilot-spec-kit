/**
 * The web's copy of the OpsPilot HTTP contract (docs/openapi.yaml). It must not import the API's
 * source: the root test src/http/web-contract.test.ts parses real API replies with these schemas,
 * so the two sides cannot drift apart silently.
 */
import { z } from "zod";

const Count = z.number().int().nonnegative();
const Node = z.string().min(1);
const Route = z.enum(["react", "plan-execute", "reflect"]);

export const WRITE_TOOLS = ["open_incident", "resolve_incident"] as const;
export const WriteTool = z.enum(WRITE_TOOLS);
export type WriteTool = z.infer<typeof WriteTool>;

const known = [
  z.object({ node: Node, type: z.literal("thought"), content: z.string() }),
  z.object({ node: Node, type: z.literal("action"), tool: z.string(), args: z.record(z.string(), z.unknown()) }),
  z.object({ node: Node, type: z.literal("observation"), tool: z.string(), content: z.string() }),
  z.object({ node: Node, type: z.literal("plan"), steps: z.array(z.string()) }),
  z.object({
    node: Node,
    type: z.literal("critique"),
    approved: z.boolean(),
    fix: z.enum(["rerun", "rewrite"]).optional(),
    content: z.string(),
  }),
  z.object({ node: Node, type: z.literal("answer"), content: z.string() }),
  z.object({ node: Node, type: z.literal("summarize"), content: z.string(), absorbed: Count.min(1) }),
  z.object({
    node: Node,
    type: z.literal("route"),
    route: Route,
    reason: z.string(),
    source: z.enum(["router", "override", "fallback"]),
  }),
  z.object({ node: Node, type: z.literal("fallback"), from: z.string().min(1), to: z.string().min(1), error: z.string().min(1) }),
  z.object({
    node: Node,
    type: z.literal("approval_request"),
    actionId: z.string().min(1),
    tool: WriteTool,
    args: z.record(z.string(), z.unknown()),
  }),
  z.object({
    node: Node,
    type: z.literal("approval_decision"),
    actionId: z.string().min(1),
    decision: z.enum(["approved", "denied"]),
    result: z.string().optional(),
  }),
] as const;

export const KnownTraceEvent = z.discriminatedUnion("type", known);
export type KnownTraceEvent = z.infer<typeof KnownTraceEvent>;

export const KNOWN_TRACE_TYPES: readonly string[] = known.map((schema) => schema.shape.type.value);

/** A step kind from a newer API: kept and shown as a generic step (FR-011). */
export const UnknownTraceEvent = z
  .looseObject({ type: z.string().min(1), node: Node })
  .refine((event) => !KNOWN_TRACE_TYPES.includes(event.type), {
    message: "A known step kind must match its own shape",
  });
export type UnknownTraceEvent = z.infer<typeof UnknownTraceEvent>;

export const TraceEvent = z.union([KnownTraceEvent, UnknownTraceEvent]);
export type TraceEvent = z.infer<typeof TraceEvent>;

export const Metrics = z.object({
  llmCalls: Count,
  latencyMs: Count,
  historyMessages: Count,
  recalledMemories: Count,
  promptTokens: Count.nullable(),
  completionTokens: Count.nullable(),
  modelUsed: z.string().min(1).nullable(),
  contextBreakdown: z.object({
    system: Count,
    tools: Count,
    history: Count,
    memories: Count,
    message: Count,
    total: Count,
  }),
});
export type Metrics = z.infer<typeof Metrics>;

export const ChatRequest = z.object({
  message: z.string().trim().min(1),
  conversationId: z.string().min(1).optional(),
});
export type ChatRequest = z.infer<typeof ChatRequest>;

export const ChatReply = z.object({
  requestId: z.string().min(1),
  conversationId: z.string().min(1),
  answer: z.string().nullable(),
  stopReason: z.enum(["completed", "iteration_limit"]),
  trace: z.array(TraceEvent),
  metrics: Metrics,
});
export type ChatReply = z.infer<typeof ChatReply>;

export const PendingAction = z.object({
  actionId: z.string().min(1),
  tool: WriteTool,
  args: z.record(z.string(), z.unknown()),
  expiresAt: z.string().min(1),
});
export type PendingAction = z.infer<typeof PendingAction>;

/** A 202: the copilot wants to run a write tool and waits for the engineer's decision. */
export const ApprovalReply = z.object({
  requestId: z.string().min(1),
  conversationId: z.string().min(1),
  status: z.literal("awaiting_approval"),
  pendingAction: PendingAction,
  trace: z.array(TraceEvent),
  metrics: Metrics,
});
export type ApprovalReply = z.infer<typeof ApprovalReply>;

const Issue = z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() });
const RunError = z.object({ name: z.string(), message: z.string() });
const withId = { requestId: z.string().min(1) };

export const ErrorReply = z.discriminatedUnion("error", [
  z.object({ ...withId, error: z.literal("invalid_body"), message: z.string(), issues: z.array(Issue) }),
  z.object({
    ...withId,
    error: z.literal("unknown_strategy"),
    message: z.string(),
    strategy: z.string(),
    knownStrategies: z.array(z.string()),
  }),
  z.object({
    ...withId,
    error: z.literal("run_failed"),
    message: z.string(),
    runError: RunError,
    conversationId: z.string().min(1),
    trace: z.array(TraceEvent).optional(),
    metrics: Metrics.optional(),
  }),
  z.object({
    ...withId,
    error: z.literal("model_unavailable"),
    message: z.string(),
    runError: RunError,
    conversationId: z.string().min(1),
    trace: z.array(TraceEvent).optional(),
    metrics: Metrics.optional(),
  }),
  z.object({ ...withId, error: z.literal("timeout"), message: z.string(), timeoutMs: z.number(), conversationId: z.string().min(1) }),
  z.object({ ...withId, error: z.literal("conversation_not_found"), message: z.string(), conversationId: z.string() }),
  z.object({
    ...withId,
    error: z.literal("approval_pending"),
    message: z.string(),
    conversationId: z.string().min(1),
    actionId: z.string().min(1),
  }),
  z.object({ ...withId, error: z.literal("approval_not_found"), message: z.string(), actionId: z.string() }),
  z.object({
    ...withId,
    error: z.literal("approval_decided"),
    message: z.string(),
    actionId: z.string(),
    state: z.enum(["approved", "denied", "expired"]),
  }),
  z.object({ ...withId, error: z.literal("approval_expired"), message: z.string(), actionId: z.string() }),
  z.object({ ...withId, error: z.literal("internal"), message: z.string() }),
]);
export type ErrorReply = z.infer<typeof ErrorReply>;

/** Just enough of GET /stats to tell an OpsPilot API from anything else (connection check). */
export const StatsProbe = z.looseObject({
  window: z.looseObject({ since: z.string() }),
});
