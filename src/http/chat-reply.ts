import type { SummarizationStep } from "../agents/history-summarizer.ts";
import type { LearningOutcome } from "../agents/learning-reflector.ts";
import { toRunError } from "../agents/run-outcome.ts";
import type { ContextBreakdown } from "../context/breakdown.ts";
import { expiresAt } from "../domain/approval.ts";
import {
  MODEL_UNAVAILABLE_ERROR_NAME,
  type ApprovalDecidedError,
  type ApprovalExpiredError,
  type ApprovalNotFoundError,
  type ApprovalPendingError,
  type ConversationNotFoundError,
  type UnknownStrategyError,
} from "../domain/errors.ts";
import type { NewMessage, PendingAction } from "../domain/schemas.ts";
import type { LogEvent } from "../obs/logger.ts";
import type { Metrics, NodeTraceEvent, RunError, RunResult } from "../domain/types.ts";
// Type-only, so the import cycle with chat-service.ts disappears at run time.
import type { TimedRun } from "./chat-service.ts";
import type { ApprovalReply, ChatReply, ErrorReply } from "./schemas.ts";

/** What happened to the run itself. */
export type RunOutcome =
  | { kind: "result"; result: RunResult<NodeTraceEvent> }
  | { kind: "thrown"; error: unknown }
  | { kind: "timeout"; timeoutMs: number }
  /** The run paused before a write tool; `action` is stored and waits for a decision. */
  | { kind: "awaiting_approval"; action: PendingAction; trace: NodeTraceEvent[]; metrics: Metrics };

/** The conversation a request ran in, and how many earlier messages the agent was given. */
export interface ConversationInfo {
  id: string;
  historyMessages: number;
}

/**
 * What happened to a request once it reached the service, how many facts the agent was given, and
 * the estimated size of the context it started with.
 */
export type ChatOutcome = RunOutcome & {
  conversation: ConversationInfo;
  recalledMemories: number;
  context: ContextBreakdown;
};

export type { SummarizationStep };

/** The context counts every reply with metrics reports. */
const contextMetrics = (outcome: ChatOutcome) => ({
  historyMessages: outcome.conversation.historyMessages,
  recalledMemories: outcome.recalledMemories,
  contextBreakdown: outcome.context,
});


export interface HttpReply {
  status: number;
  body: ChatReply | ApprovalReply | ErrorReply;
}

const RUN_FAILED_MESSAGE = "The run stopped with an error";
const RUN_ERROR_MESSAGE = "The run failed; details are in the server log";
const MODEL_UNAVAILABLE_MESSAGE = "No model could answer; try again later";

/** The error text can come from the model provider, so only its class name reaches the client. */
function runFailed(
  runError: RunError,
  outcome: ChatOutcome,
  partial?: { trace: NodeTraceEvent[]; metrics: Metrics },
): HttpReply {
  return {
    status: 502,
    body: {
      error: "run_failed",
      message: RUN_FAILED_MESSAGE,
      runError: { name: runError.name, message: RUN_ERROR_MESSAGE },
      conversationId: outcome.conversation.id,
      ...(partial && {
        trace: partial.trace,
        metrics: { ...partial.metrics, ...contextMetrics(outcome) },
      }),
    },
  };
}

/**
 * The 503: every model a call may use failed. Like `runFailed`, the body names only an error class,
 * here the one the primary model ended with, never provider text.
 */
function modelUnavailable(
  runError: RunError,
  outcome: ChatOutcome,
  partial?: { trace: NodeTraceEvent[]; metrics: Metrics },
): HttpReply {
  return {
    status: 503,
    body: {
      error: "model_unavailable",
      message: MODEL_UNAVAILABLE_MESSAGE,
      runError: { name: runError.cause ?? "Error", message: RUN_ERROR_MESSAGE },
      conversationId: outcome.conversation.id,
      ...(partial && {
        trace: partial.trace,
        metrics: { ...partial.metrics, ...contextMetrics(outcome) },
      }),
    },
  };
}

const isModelUnavailable = (runError: RunError) => runError.name === MODEL_UNAVAILABLE_ERROR_NAME;

/** The error behind a 502 or 503, for the server log; undefined when the outcome is not a failure. */
export function failureOf(outcome: RunOutcome): RunError | undefined {
  if (outcome.kind === "thrown") return toRunError(outcome.error);
  if (outcome.kind === "result" && outcome.result.stopReason === "error") return outcome.result.error;
  return undefined;
}

/** Pure: picks the status and body for a finished request. Bodies never carry a stack. */
export function toHttpReply(outcome: ChatOutcome): HttpReply {
  const { conversation } = outcome;
  switch (outcome.kind) {
    case "result": {
      const { result } = outcome;
      if (result.stopReason === "error") {
        const { trace, metrics } = result;
        return isModelUnavailable(result.error)
          ? modelUnavailable(result.error, outcome, { trace, metrics })
          : runFailed(result.error, outcome, { trace, metrics });
      }
      return {
        status: 200,
        body: {
          conversationId: conversation.id,
          answer: result.answer,
          stopReason: result.stopReason,
          trace: result.trace,
          metrics: { ...result.metrics, ...contextMetrics(outcome) },
        },
      };
    }
    case "thrown": {
      const runError = toRunError(outcome.error);
      return isModelUnavailable(runError) ? modelUnavailable(runError, outcome) : runFailed(runError, outcome);
    }
    case "timeout":
      return {
        status: 504,
        body: {
          error: "timeout",
          message: `The run did not finish within ${outcome.timeoutMs} ms`,
          timeoutMs: outcome.timeoutMs,
          conversationId: conversation.id,
        },
      };
    case "awaiting_approval": {
      const { action } = outcome;
      return {
        status: 202,
        body: {
          conversationId: conversation.id,
          status: "awaiting_approval",
          pendingAction: {
            actionId: action.actionId,
            tool: action.tool,
            args: action.args,
            expiresAt: expiresAt(action).toISOString(),
          },
          trace: outcome.trace,
          metrics: { ...outcome.metrics, ...contextMetrics(outcome) },
        },
      };
    }
  }
}

export function approvalPendingReply(error: ApprovalPendingError): HttpReply {
  return {
    status: 409,
    body: {
      error: "approval_pending",
      message: "Approve or deny the pending action of this conversation first",
      conversationId: error.conversationId,
      actionId: error.actionId,
    },
  };
}

export function approvalNotFoundReply(error: ApprovalNotFoundError): HttpReply {
  return { status: 404, body: { error: "approval_not_found", message: error.message, actionId: error.actionId } };
}

export function approvalDecidedReply(error: ApprovalDecidedError): HttpReply {
  return {
    status: 409,
    body: { error: "approval_decided", message: error.message, actionId: error.actionId, state: error.state },
  };
}

export function approvalExpiredReply(error: ApprovalExpiredError): HttpReply {
  return { status: 410, body: { error: "approval_expired", message: error.message, actionId: error.actionId } };
}

export function unknownStrategyReply(error: UnknownStrategyError): HttpReply {
  return {
    status: 422,
    body: {
      error: "unknown_strategy",
      message: error.message,
      strategy: error.strategy,
      knownStrategies: [...error.knownStrategies],
    },
  };
}

export function conversationNotFoundReply(error: ConversationNotFoundError): HttpReply {
  return {
    status: 404,
    body: { error: "conversation_not_found", message: error.message, conversationId: error.conversationId },
  };
}

/**
 * Pure: the two messages to save after a run, the engineer's first. Only a run that completed with
 * an answer is saved, so the history never holds a question without its answer.
 */
export function messagesToSave(message: string, outcome: RunOutcome): NewMessage[] {
  if (outcome.kind !== "result" || outcome.result.stopReason !== "completed") return [];
  return [
    { role: "user", content: message },
    { role: "assistant", content: outcome.result.answer },
  ];
}

/**
 * Pure: whether the learning step runs. Only a completed run of a known user is learned from, so a
 * retried request (after a limit, an error, or a timeout) is never learned twice.
 */
export function shouldLearn(userId: string | undefined, outcome: RunOutcome): boolean {
  return userId !== undefined && outcome.kind === "result" && outcome.result.stopReason === "completed";
}

/** The class name of a thrown value, or undefined when it is not an Error. Never its message. */
const errorNameOf = (error: unknown): string | undefined => (error instanceof Error ? error.name : undefined);

/**
 * Pure: the log event for one learning step, or undefined when there is nothing to say. Carries
 * only contract fields: never fact text, error text, or the user id.
 */
export function learningLogEvent(requestId: string, timed: TimedRun<LearningOutcome>, timeoutMs: number): LogEvent | undefined {
  switch (timed.kind) {
    case "timeout":
      return { event: "learning_failed", requestId, reason: "timeout", timeoutMs };
    case "thrown": {
      const errorName = errorNameOf(timed.error);
      return { event: "learning_failed", requestId, reason: "thrown", ...(errorName !== undefined && { errorName }) };
    }
    case "done": {
      const outcome = timed.value;
      switch (outcome.kind) {
        case "saved":
          return { event: "learning_saved", requestId, memoryId: String(outcome.memory.id) };
        case "duplicate":
          return { event: "learning_duplicate", requestId, memoryId: String(outcome.memory.id) };
        case "skipped":
          return outcome.reason === "no_learning"
            ? undefined
            : { event: "learning_skipped", requestId, reason: outcome.reason };
      }
    }
  }
}

/**
 * Pure: the log event for one summarization step, or undefined when there is nothing to say.
 * Carries only contract fields: never item text or error text.
 */
export function summaryLogEvent(
  requestId: string,
  conversationId: string,
  step: SummarizationStep,
  timeoutMs: number,
): LogEvent | undefined {
  switch (step.kind) {
    case "not_due":
      return undefined;
    case "stored":
      return { event: "summary_stored", requestId, conversationId, absorbed: step.absorbed, droppedSecrets: step.droppedSecrets };
    case "failed":
      switch (step.reason) {
        case "timeout":
          return { event: "summary_failed", requestId, conversationId, reason: "timeout", timeoutMs };
        case "thrown": {
          const errorName = errorNameOf(step.error);
          return {
            event: "summary_failed",
            requestId,
            conversationId,
            reason: "thrown",
            ...(errorName !== undefined && { errorName }),
          };
        }
        case "empty":
        case "conflict":
          return { event: "summary_failed", requestId, conversationId, reason: step.reason };
      }
  }
}
