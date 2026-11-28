import express, { type ErrorRequestHandler } from "express";
import type { StrategyDependencies } from "../agents/react.ts";
import type { StrategyRegistry } from "../agents/index.ts";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { createRouter, type Router } from "../graph/router.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { RequestStore } from "../store/request-store.ts";
import type { PendingActionStore } from "../store/pending-action-store.ts";
import type { Logger } from "../obs/logger.ts";
import { randomUUID } from "node:crypto";
import { BackgroundTasks } from "./background-tasks.ts";
import { postChat } from "./chat-controller.ts";
import { postApproval } from "./approval-controller.ts";
import { corsMiddleware, DEFAULT_CORS_ORIGINS } from "./cors.ts";
import { MODEL_PRICES, type Prices } from "../stats/prices.ts";
import { getRequest } from "./request-controller.ts";
import { getStats } from "./stats-controller.ts";
import { requestContext, requestContextOf } from "./request-context.ts";
import { recordRequest } from "./request-service.ts";
import { ChatErrorReply } from "./schemas.ts";

export const DEFAULT_TIMEOUT_MS = 180_000;
export const DEFAULT_MAX_ITERATIONS = 10;
/** The learning step gives up after this long (spec assumption: 30 s). */
export const LEARNING_TIMEOUT_MS = 30_000;
/** One history summarization gives up after this long. It also counts toward the request timeout, so a slow summary leaves the agent less time. */
export const SUMMARY_TIMEOUT_MS = 30_000;

export interface AppSettings {
  registry: StrategyRegistry;
  /** Builds the model and tools for one request. */
  createDependencies: () => StrategyDependencies;
  /** Required, so production can never fall back to a test double. */
  conversations: ConversationStore;
  /** Required, so production can never fall back to a test double. */
  memories: MemoryStore;
  /** Required, so production can never fall back to a test double. */
  requests: RequestStore;
  /** Write tool calls waiting for a decision. Required, like the other stores. */
  pendingActions: PendingActionStore;
  /** Required, so production can never run without logs and tests stay silent. */
  logger: Logger;
  /** Draws the id of each /chat request. A test seam; production uses randomUUID. */
  newRequestId?: () => string;
  /** The current time. A test seam; production uses the system clock. */
  clock?: () => Date;
  /** Builds the router from the request's model. A test seam: tests plug in a fake router. */
  createRouter?: (model: BaseChatModel) => Router;
  timeoutMs?: number;
  maxIterations?: number;
  /** Holds the learning steps still running after their reply; tests await `settled()`. */
  background?: BackgroundTasks;
  /** How long one learning step may run. A test seam; production uses the default. */
  learningTimeoutMs?: number;
  /** How long one history summarization may run. A test seam; production uses the default. */
  summaryTimeoutMs?: number;
  /** Price per model for the cost in GET /stats. A test seam; production uses `MODEL_PRICES`. */
  prices?: Prices;
  /** Browser origins allowed to read replies (OPSPILOT_CORS_ORIGINS); default: the war room's dev origin. */
  corsOrigins?: readonly string[];
  /** Actions whose decision is running its tool right now, so a double submit cannot run it twice. */
  approvalsInFlight?: Set<string>;
}

/** The settings with every default filled in. */
export type ResolvedSettings = Required<AppSettings>;

export function resolveSettings(settings: AppSettings): ResolvedSettings {
  return {
    createRouter: (model) => createRouter({ model }),
    newRequestId: randomUUID,
    clock: () => new Date(),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxIterations: DEFAULT_MAX_ITERATIONS,
    background: new BackgroundTasks(),
    learningTimeoutMs: LEARNING_TIMEOUT_MS,
    summaryTimeoutMs: SUMMARY_TIMEOUT_MS,
    prices: MODEL_PRICES,
    corsOrigins: DEFAULT_CORS_ORIGINS,
    approvalsInFlight: new Set(),
    ...settings,
  };
}

// Last resort: no stack and no error text reach the client (FR-011).
function internalError(settings: ResolvedSettings): ErrorRequestHandler {
  return (error, _req, res, _next) => {
    const context = requestContextOf(res);
    // Without a context (a route outside /chat) the bodies carry no id.
    const send = (status: number, body: object, failure?: { name: string; message: string }) => {
      if (!context) {
        res.status(status).json(body);
        return;
      }
      const parsed = ChatErrorReply.parse({ ...body, requestId: context.requestId });
      recordRequest(settings, context, { status, body: parsed }, failure);
      res.status(status).json(parsed);
    };
    // express.json() marks a body that is not JSON with this type; that is the client's mistake.
    if (error?.type === "entity.parse.failed") {
      send(400, {
        error: "invalid_body",
        message: "The request body is invalid",
        issues: [{ path: [], message: "The body is not valid JSON" }],
      });
      return;
    }
    const failure =
      error instanceof Error
        ? { name: error.name, message: error.message }
        : { name: "UnknownThrow", message: String(error) };
    if (context) {
      settings.logger.log({ event: "request_failed", requestId: context.requestId, errorName: failure.name });
    }
    send(500, { error: "internal", message: "Internal server error" }, failure);
  };
}

export function createApp(settings: AppSettings): express.Express {
  const resolved = resolveSettings(settings);
  const app = express();
  // First, so preflights end here and every reply, errors included, carries the headers.
  app.use(corsMiddleware(resolved.corsOrigins));
  app.use("/chat", requestContext(resolved));
  app.use("/approvals", requestContext(resolved));
  app.use(express.json());
  app.post("/chat", postChat(resolved));
  app.post("/approvals/:id", postApproval(resolved));
  app.get("/requests/:id", getRequest(resolved));
  app.get("/stats", getStats(resolved));
  app.use(internalError(resolved));
  return app;
}
