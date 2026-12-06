import { z } from "zod";
import { ROUTES, ROUTE_SOURCES, WRITE_TOOLS } from "./types.ts";

export const Severity = z.enum(["low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof Severity>;

export const AlertStatus = z.enum(["firing", "resolved"]);
export type AlertStatus = z.infer<typeof AlertStatus>;

export const IncidentStatus = z.enum(["open", "resolved"]);
export type IncidentStatus = z.infer<typeof IncidentStatus>;

/** 1 critical, 2 important, 3 auxiliary. */
export const ServiceTier = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type ServiceTier = z.infer<typeof ServiceTier>;

export const Service = z.object({
  name: z.string().min(1),
  tier: ServiceTier,
});
export type Service = z.infer<typeof Service>;

export const Alert = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  service: z.string().min(1),
  severity: Severity,
  status: AlertStatus,
  /** When the alert started firing, as an ISO 8601 UTC timestamp. */
  firedAt: z.iso.datetime(),
});
export type Alert = z.infer<typeof Alert>;

export const Incident = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  service: z.string().min(1),
  severity: Severity,
  status: IncidentStatus,
  /** When the incident was resolved. `null` while it is open. */
  resolvedAt: z.iso.datetime().nullable(),
  /** What fixed it. `null` while it is open, and when the resolver gave none. */
  summary: z.string().min(1).nullable(),
});
export type Incident = z.infer<typeof Incident>;

export const Runbook = z.object({
  service: z.string().min(1),
  title: z.string().min(1),
  steps: z.array(z.string().min(1)).min(1),
});
export type Runbook = z.infer<typeof Runbook>;

export const AlertFilter = z.enum(["firing", "resolved", "all"]);
export type AlertFilter = z.infer<typeof AlertFilter>;

export const IncidentFilter = z.enum(["open", "resolved", "all"]);
export type IncidentFilter = z.infer<typeof IncidentFilter>;

export const ListAlertsInput = z.object({
  status: AlertFilter.default("firing").describe(
    "Which alerts to list: firing (still active), resolved (already cleared) or all. Defaults to firing.",
  ),
});

export const OpenIncidentInput = z.object({
  title: z.string().trim().min(1).describe("A short summary of the problem, for example 'Checkout p99 latency above 2s'."),
  service: z
    .string()
    .trim()
    .min(1)
    .describe("The exact service name, as list_alerts shows it, for example checkout-api."),
  severity: Severity.describe(
    "How bad it is: low | medium | high | critical. Map sev1 to critical, sev2 to high, sev3 to medium, sev4 to low.",
  ),
});
export type OpenIncidentInput = z.infer<typeof OpenIncidentInput>;

export const ResolveIncidentInput = z.object({
  id: z.string().trim().min(1).describe("The incident id in the form INC-NNN, for example INC-001. Get it from list_incidents."),
  summary: z.string().trim().min(1).optional().describe("What fixed it, in one short sentence. Optional."),
});
export type ResolveIncidentInput = z.infer<typeof ResolveIncidentInput>;

export const ListIncidentsInput = z.object({
  status: IncidentFilter.default("open").describe(
    "Which incidents to list: open (still being worked), resolved (already closed) or all. Defaults to open.",
  ),
});

export const Provider = z.enum(["github", "cloudflare"]);
export type Provider = z.infer<typeof Provider>;

export const CheckProviderStatusInput = z.object({
  provider: Provider.default("github").describe(
    "Which external provider to check: github (GitHub, including Actions, git pushes and webhooks) " +
      "or cloudflare (CDN, DNS and edge). Defaults to github.",
  ),
});
export type CheckProviderStatusInput = z.infer<typeof CheckProviderStatusInput>;

export const GetRunbookInput = z.object({
  service: z
    .string()
    .trim()
    .min(1)
    .describe("The exact service name, as list_alerts shows it, for example checkout-api."),
});

/** Who wrote a message: the engineer (`user`) or the copilot (`assistant`). A closed set. */
export const MessageRole = z.enum(["user", "assistant"]);
export type MessageRole = z.infer<typeof MessageRole>;

export const Conversation = z.object({
  id: z.string().min(1),
  /** ISO 8601 */
  createdAt: z.string().min(1),
});
export type Conversation = z.infer<typeof Conversation>;

/** What a caller appends. An answer may legitimately be an empty string, so there is no minimum length. */
export const NewMessage = z.object({
  role: MessageRole,
  content: z.string(),
});
export type NewMessage = z.infer<typeof NewMessage>;

export const StoredMessage = NewMessage.extend({
  /** Sets the order of the messages inside a conversation. */
  id: z.number().int(),
  conversationId: z.string().min(1),
  createdAt: z.string().min(1),
});
export type StoredMessage = z.infer<typeof StoredMessage>;

/** The text of a conversation summary: telegraphic bullet lines. Never blank. */
export const SummaryText = z.string().trim().min(1);
export type SummaryText = z.infer<typeof SummaryText>;

/** The stored summary of a conversation. `coveredMessages` counts the oldest messages it stands for. */
export const ConversationSummary = z.object({
  conversationId: z.string().min(1),
  summary: SummaryText,
  coveredMessages: z.number().int().positive(),
  /** ISO 8601 */
  updatedAt: z.string(),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

/** Whoever the client says it is: there is no authentication. The memories table CHECK mirrors the limits. */
export const UserId = z.string().trim().min(1).max(128);
export type UserId = z.infer<typeof UserId>;

/** One lasting fact, one sentence or a short paragraph. The memories table CHECK mirrors the limits. */
export const MemoryFact = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe("The fact in one short sentence, for example 'The payments team owns the checkout service'.");
export type MemoryFact = z.infer<typeof MemoryFact>;

export const MemoryId = z
  .number()
  .int()
  .positive()
  .describe("The N in [memory N] from the remembered facts at the top of the request.");
export type MemoryId = z.infer<typeof MemoryId>;

/** A stored fact. The embedding never leaves the store. */
export const Memory = z.object({
  id: MemoryId,
  userId: UserId,
  fact: MemoryFact,
  /** ISO 8601 */
  createdAt: z.string().min(1),
});
export type Memory = z.infer<typeof Memory>;

/** A memory returned by recall, with its similarity to the query. Built per request, never stored. */
export const RecalledMemory = Memory.extend({ score: z.number().min(-1.0001).max(1.0001) });
export type RecalledMemory = z.infer<typeof RecalledMemory>;

/** No user id on purpose: the tool acts on the user of the request (FR-017). */
export const RememberFactInput = z.object({ fact: MemoryFact });
export type RememberFactInput = z.infer<typeof RememberFactInput>;

/** No user id on purpose: the tool acts on the user of the request (FR-017). */
export const ForgetFactInput = z.object({ id: MemoryId });
export type ForgetFactInput = z.infer<typeof ForgetFactInput>;

/** No user id on purpose: the tool acts on the user of the request. Same limits as a fact. */
export const ForgetPreferenceInput = z.object({
  description: MemoryFact.describe("A short description of the fact to forget, for example 'prefers bullet lists'."),
});
export type ForgetPreferenceInput = z.infer<typeof ForgetPreferenceInput>;

/** `created: false` means an existing near-duplicate was returned and nothing new was stored. */
export const RememberResult = z.object({ memory: Memory, created: z.boolean() });
export type RememberResult = z.infer<typeof RememberResult>;

/** How a request ended. Mirrors the HTTP error codes, plus "completed" and "iteration_limit" for 200 replies. */
export const REQUEST_OUTCOMES = [
  "completed",
  "iteration_limit",
  "invalid_body",
  "unknown_strategy",
  "conversation_not_found",
  "run_failed",
  "model_unavailable",
  "timeout",
  "internal",
  "awaiting_approval",
  "approval_pending",
  "approval_not_found",
  "approval_decided",
  "approval_expired",
] as const;
export const RequestOutcome = z.enum(REQUEST_OUTCOMES);
export type RequestOutcome = z.infer<typeof RequestOutcome>;

const RecordCount = z.number().int().nonnegative();

/** Same shape as the HTTP `MetricsSchema`, kept here so the domain never imports from `src/http/`. */
export const RecordMetrics = z.object({
  llmCalls: RecordCount,
  latencyMs: RecordCount,
  historyMessages: RecordCount,
  recalledMemories: RecordCount,
  promptTokens: RecordCount.nullable(),
  /** Output tokens the provider reported over every finished call; null when none did, and for records stored before this field existed. */
  completionTokens: RecordCount.nullable(),
  modelUsed: z.string().min(1).nullable(),
  contextBreakdown: z
    .object({
      system: RecordCount,
      tools: RecordCount,
      history: RecordCount,
      memories: RecordCount,
      message: RecordCount,
      total: RecordCount,
    })
    .refine((b) => b.total === b.system + b.tools + b.history + b.memories + b.message, {
      message: "total must equal the sum of the sources",
      path: ["total"],
    }),
});
export type RecordMetrics = z.infer<typeof RecordMetrics>;

/**
 * The plain object, without the cross-field rule. In zod 4 a `.refine`d object cannot be
 * `.extend`-ed, so a schema that adds fields (the HTTP `RequestReply` with its trace) extends this
 * one and re-applies `routeSourceMatchesRoute`.
 */
export const RequestRecordObject = z.object({
  requestId: z.uuid(),
  conversationId: z.string().nullable(),
  route: z.enum(ROUTES).nullable(),
  routeSource: z.enum(ROUTE_SOURCES).nullable(),
  outcome: RequestOutcome,
  httpStatus: z.number().int().min(100).max(599),
  startedAt: z.iso.datetime(),
  durationMs: z.number().int().nonnegative(),
  error: z.object({ name: z.string(), message: z.string() }).nullable(),
  metrics: RecordMetrics.nullable(),
});

/** `routeSource` is null exactly when `route` is null. */
export const routeSourceMatchesRoute = (r: { route: unknown; routeSource: unknown }): boolean =>
  (r.route === null) === (r.routeSource === null);
export const routeSourceMatchesRouteIssue = {
  message: "routeSource must be null exactly when route is null",
  path: ["routeSource"],
};

export const RequestRecord = RequestRecordObject.refine(routeSourceMatchesRoute, routeSourceMatchesRouteIssue);
export type RequestRecord = z.infer<typeof RequestRecord>;

/** The period a stats report covers. `from` is inclusive. */
export const StatsWindow = z.object({
  since: z.string().min(1),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
});
export type StatsWindow = z.infer<typeof StatsWindow>;

/** The numbers of one set of requests. The plain object, so a group can `.extend` it. */
export const UsageObject = z.object({
  requests: RecordCount,
  errors: RecordCount,
  promptTokens: RecordCount,
  completionTokens: RecordCount,
  totalTokens: RecordCount,
  /** USD, an estimate from the price table. `:free` models add 0. */
  costUsd: z.number().nonnegative().finite(),
  /** Requests that used tokens on a paid model with no known price; they add nothing to `costUsd`. */
  unpricedRequests: RecordCount,
  /** Nearest-rank percentiles of request duration; null when there are no requests. */
  p50Ms: RecordCount.nullable(),
  p95Ms: RecordCount.nullable(),
});

export const usageRules = (u: z.infer<typeof UsageObject>): boolean =>
  u.totalTokens === u.promptTokens + u.completionTokens &&
  u.errors <= u.requests &&
  u.unpricedRequests <= u.requests &&
  (u.requests === 0) === (u.p50Ms === null) &&
  (u.requests === 0) === (u.p95Ms === null);
const usageRulesIssue = { message: "usage numbers disagree with each other" };

export const Usage = UsageObject.refine(usageRules, usageRulesIssue);
export type Usage = z.infer<typeof Usage>;

/** Where a request has no route or no model, it is grouped under this key. */
export const UNKNOWN_GROUP = "unknown";

export const RouteUsage = UsageObject.extend({ route: z.enum([...ROUTES, UNKNOWN_GROUP]) }).refine(usageRules, usageRulesIssue);
export type RouteUsage = z.infer<typeof RouteUsage>;

export const ModelUsage = UsageObject.extend({ model: z.string().min(1) }).refine(usageRules, usageRulesIssue);
export type ModelUsage = z.infer<typeof ModelUsage>;

export const StatsReport = z.object({
  window: StatsWindow,
  overall: Usage,
  byRoute: z.array(RouteUsage),
  byModel: z.array(ModelUsage),
});
export type StatsReport = z.infer<typeof StatsReport>;

export const PENDING_ACTION_STATES = ["pending", "approved", "denied", "expired"] as const;
export const PendingActionState = z.enum(PENDING_ACTION_STATES);
export type PendingActionState = z.infer<typeof PendingActionState>;

/**
 * A write tool call held for the engineer's decision. `result` exists only once approved, and
 * `decidedAt` only once the action left `pending`; the table mirrors both rules with CHECKs.
 */
export const PendingAction = z
  .object({
    actionId: z.uuid(),
    conversationId: z.string().min(1),
    requestId: z.string().min(1),
    previousActionId: z.uuid().nullable(),
    message: z.string().min(1),
    strategy: z.string().min(1).nullable(),
    userId: z.string().min(1).nullable(),
    tool: z.enum(WRITE_TOOLS),
    args: z.record(z.string(), z.unknown()),
    state: PendingActionState,
    result: z.string().nullable(),
    createdAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
  })
  .refine((action) => (action.state === "approved") === (action.result !== null), {
    message: "result is set exactly when the action is approved",
    path: ["result"],
  })
  .refine((action) => (action.state === "pending") === (action.decidedAt === null), {
    message: "decidedAt is set exactly when the action is no longer pending",
    path: ["decidedAt"],
  });
export type PendingAction = z.infer<typeof PendingAction>;
