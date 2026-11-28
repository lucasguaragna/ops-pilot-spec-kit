import { z } from "zod";
import { RequestRecordObject, routeSourceMatchesRoute, routeSourceMatchesRouteIssue, StatsReport, UserId } from "../domain/schemas.ts";
import { DEFAULT_SINCE, SINCE_PATTERN_SOURCE } from "../stats/since.ts";
import { NODE_NAMES, ROUTES } from "../graph/routing.ts";
import { WRITE_TOOLS } from "../domain/types.ts";

export const ChatRequest = z.object({
  message: z.string().trim().min(1),
  // Any string passes here; the routes decide whether the name exists (422, not 400). Absent: the router decides.
  strategy: z.string().optional(),
  /** Alias of `strategy: "reflect"`; with any other strategy the body is a 400. */
  reflect: z.boolean().optional().default(false),
  /** Continues an existing conversation; without it a new one starts. A malformed id is a 400. */
  conversationId: z.uuid().optional(),
  /** Whose memories to recall and save; without it the run has no memory. */
  userId: UserId.optional(),
}).superRefine((request, context) => {
  if (request.reflect && request.strategy !== undefined && request.strategy !== "reflect") {
    context.addIssue({ code: "custom", path: ["reflect"], message: 'reflect: true only combines with strategy "reflect"' });
  }
});
export type ChatRequest = z.infer<typeof ChatRequest>;

const Count = z.number().int().nonnegative();

const Node = z.enum(NODE_NAMES);

export const TraceEventSchema = z.discriminatedUnion("type", [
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
    route: z.enum(ROUTES),
    reason: z.string(),
    source: z.enum(["router", "override", "fallback"]),
  }),
  z.object({
    node: Node,
    type: z.literal("fallback"),
    from: z.string().min(1),
    to: z.string().min(1),
    /** A class name, never provider text. */
    error: z.string().min(1),
  }),
  z.object({
    node: Node,
    type: z.literal("approval_request"),
    actionId: z.string().min(1),
    tool: z.enum(WRITE_TOOLS),
    args: z.record(z.string(), z.unknown()),
  }),
  z.object({
    node: Node,
    type: z.literal("approval_decision"),
    actionId: z.string().min(1),
    decision: z.enum(["approved", "denied"]),
    result: z.string().optional(),
  }),
]);

/** Estimated tokens of the starting context per source; the total is their sum. */
export const ContextBreakdownSchema = z
  .object({ system: Count, tools: Count, history: Count, memories: Count, message: Count, total: Count })
  .refine((b) => b.total === b.system + b.tools + b.history + b.memories + b.message, {
    message: "total must equal the sum of the sources",
    path: ["total"],
  });

export const MetricsSchema = z.object({
  llmCalls: Count,
  latencyMs: Count,
  /** How many earlier messages the agent was given. HTTP-only: the domain Metrics type does not have it. */
  historyMessages: Count,
  /** How many remembered facts the agent was given (0 to 3). HTTP-only, like historyMessages. */
  recalledMemories: Count,
  /** Real input tokens the provider reported over every model call of the run; null when none did. */
  promptTokens: Count.nullable(),
  /** Real output tokens the provider reported over every model call of the run; null when none did. */
  completionTokens: Count.nullable(),
  /** The model that answered the last finished call; null when no call did. */
  modelUsed: z.string().min(1).nullable(),
  /** Estimates (characters / 4) of the starting context by source. HTTP-only, like historyMessages. */
  contextBreakdown: ContextBreakdownSchema,
});

export const ChatReply = z.object({
  conversationId: z.string().min(1),
  answer: z.string().nullable(),
  stopReason: z.enum(["completed", "iteration_limit"]),
  trace: z.array(TraceEventSchema),
  metrics: MetricsSchema,
});
export type ChatReply = z.infer<typeof ChatReply>;

const Issue = z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() });
export type Issue = z.infer<typeof Issue>;

export const ErrorReply = z.discriminatedUnion("error", [
  z.object({ error: z.literal("invalid_body"), message: z.string(), issues: z.array(Issue) }),
  z.object({
    error: z.literal("unknown_strategy"),
    message: z.string(),
    strategy: z.string(),
    knownStrategies: z.array(z.string()),
  }),
  z.object({
    error: z.literal("run_failed"),
    message: z.string(),
    runError: z.object({ name: z.string(), message: z.string() }),
    conversationId: z.string().min(1),
    trace: z.array(TraceEventSchema).optional(),
    metrics: MetricsSchema.optional(),
  }),
  z.object({
    error: z.literal("model_unavailable"),
    message: z.string(),
    runError: z.object({ name: z.string(), message: z.string() }),
    conversationId: z.string().min(1),
    trace: z.array(TraceEventSchema).optional(),
    metrics: MetricsSchema.optional(),
  }),
  z.object({
    error: z.literal("timeout"),
    message: z.string(),
    timeoutMs: z.number(),
    conversationId: z.string().min(1),
  }),
  z.object({ error: z.literal("conversation_not_found"), message: z.string(), conversationId: z.string() }),
  z.object({
    error: z.literal("approval_pending"),
    message: z.string(),
    conversationId: z.string().min(1),
    actionId: z.string().min(1),
  }),
  z.object({ error: z.literal("approval_not_found"), message: z.string(), actionId: z.string() }),
  z.object({
    error: z.literal("approval_decided"),
    message: z.string(),
    actionId: z.string(),
    state: z.enum(["approved", "denied", "expired"]),
  }),
  z.object({ error: z.literal("approval_expired"), message: z.string(), actionId: z.string() }),
  z.object({ error: z.literal("internal"), message: z.string() }),
]);
export type ErrorReply = z.infer<typeof ErrorReply>;

/** The id of one /chat request: it is also the X-Request-Id header of the reply. */
export const RequestIdField = z.object({ requestId: z.uuid() });

/** A 200 body of POST /chat: the reply plus the request id. */
export const ChatReplyWithId = ChatReply.extend(RequestIdField.shape);
export type ChatReplyWithId = z.infer<typeof ChatReplyWithId>;

/** The 202 of POST /chat and POST /approvals/:id: the run paused before a write tool. */
export const ApprovalReply = z.object({
  conversationId: z.string().min(1),
  status: z.literal("awaiting_approval"),
  pendingAction: z.object({
    actionId: z.uuid(),
    tool: z.enum(WRITE_TOOLS),
    args: z.record(z.string(), z.unknown()),
    expiresAt: z.iso.datetime(),
  }),
  trace: z.array(TraceEventSchema),
  metrics: MetricsSchema,
});
export type ApprovalReply = z.infer<typeof ApprovalReply>;

export const ApprovalReplyWithId = ApprovalReply.extend(RequestIdField.shape);
export type ApprovalReplyWithId = z.infer<typeof ApprovalReplyWithId>;

/** The body of POST /approvals/:id. */
export const DecisionRequest = z.object({ decision: z.enum(["approve", "deny"]) });
export type DecisionRequest = z.infer<typeof DecisionRequest>;

/** The path of POST /approvals/:id. A malformed id is a 400. */
export const DecisionParams = z.object({ id: z.uuid() });

/** A non-200 body of POST /chat: any error reply plus the request id. */
export const ChatErrorReply = ErrorReply.and(RequestIdField);
export type ChatErrorReply = z.infer<typeof ChatErrorReply>;

/** Flattens a ZodError into the issue shape of the 400 reply. Symbol keys become strings. */
export function toIssues(error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((key) => (typeof key === "symbol" ? String(key) : key)),
    message: issue.message,
  }));
}

/** The body of GET /requests/:id: the record plus its trace; each item is a trace event with its position. */
export const RequestReply = RequestRecordObject.extend({
  /**
   * Only the error class name. The stored message stays in the database: the chat reply hid it
   * (FR-011), so the lookup must not reveal it either. Strict, so a message can never slip through.
   */
  error: z.strictObject({ name: z.string() }).nullable(),
  trace: z.array(z.object({ position: z.number().int().nonnegative() }).and(TraceEventSchema)),
}).refine(routeSourceMatchesRoute, routeSourceMatchesRouteIssue);
export type RequestReply = z.infer<typeof RequestReply>;

/** The error bodies of GET /requests/:id. They carry no request id: a lookup has no context. */
export const LookupErrorReply = z.discriminatedUnion("error", [
  z.object({ error: z.literal("invalid_params"), message: z.string(), issues: z.array(Issue) }),
  z.object({ error: z.literal("request_not_found"), message: z.string(), requestId: z.string() }),
  z.object({ error: z.literal("internal"), message: z.string() }),
]);
export type LookupErrorReply = z.infer<typeof LookupErrorReply>;

/** The query of GET /stats. A repeated or empty `since` fails the pattern; an absent one means 24h. */
export const StatsQuery = z.object({
  since: z.string().regex(new RegExp(SINCE_PATTERN_SOURCE), "since must be a whole number followed by m, h, or d, for example 24h").default(DEFAULT_SINCE),
});
export type StatsQuery = z.infer<typeof StatsQuery>;

/** The body of a 200 from GET /stats. */
export const StatsReply = StatsReport;
export type StatsReply = z.infer<typeof StatsReply>;

/** The error bodies of GET /stats. Like the lookup, they carry no request id. */
export const StatsErrorReply = z.discriminatedUnion("error", [
  z.object({ error: z.literal("invalid_query"), message: z.string(), issues: z.array(Issue) }),
  z.object({ error: z.literal("internal"), message: z.string() }),
]);
export type StatsErrorReply = z.infer<typeof StatsErrorReply>;
