import type { ErrorReply } from "./api-schemas.ts";

/** What the engineer reads when a call fails. Never a raw body or a stack trace (FR-007). */
export interface UiError {
  title: string;
  detail: string;
  retryable: boolean;
}

export type FailedCall =
  | { kind: "http_error"; status: number; error: ErrorReply }
  | { kind: "network" }
  | { kind: "invalid_reply"; status: number };

const minutes = (ms: number) => Math.round(ms / 60_000);

/** Pure: a failed call as a plain-language message with a next step. */
export function toUiError(failure: FailedCall): UiError {
  switch (failure.kind) {
    case "network":
      return {
        title: "Could not reach the API",
        detail: "The API is down, the address in settings is wrong, or the browser blocked the call (check OPSPILOT_CORS_ORIGINS).",
        retryable: true,
      };
    case "invalid_reply":
      return {
        title: "Unexpected reply",
        detail: `The API answered HTTP ${failure.status} with a body this page does not understand. Check that the address points to an OpsPilot API of the same version.`,
        retryable: true,
      };
    case "http_error":
      return fromErrorReply(failure.error);
  }
}

function fromErrorReply(error: ErrorReply): UiError {
  switch (error.error) {
    case "invalid_body":
      return { title: "The message was refused", detail: "The API could not accept this message. Edit it and send again.", retryable: false };
    case "unknown_strategy":
      return {
        title: "Unknown strategy",
        detail: `The API does not know this strategy. Known ones: ${error.knownStrategies.join(", ")}.`,
        retryable: false,
      };
    case "run_failed":
      return { title: "The copilot failed", detail: "The run stopped on an error before it could answer. Try again.", retryable: true };
    case "model_unavailable":
      return {
        title: "The model is unavailable",
        detail: "The language model provider did not answer, even after the fallback. Try again in a moment.",
        retryable: true,
      };
    case "timeout":
      return {
        title: "The copilot took too long",
        detail: `The run did not finish within ${minutes(error.timeoutMs)} minutes. Try a narrower question.`,
        retryable: true,
      };
    case "conversation_not_found":
      return {
        title: "Conversation not found",
        detail: "The API no longer has this conversation. Your next message starts a new one.",
        retryable: false,
      };
    case "approval_pending":
      return { title: "An action is waiting for you", detail: "Approve or deny the pending action before sending a new message.", retryable: false };
    case "approval_not_found":
      return { title: "Action not found", detail: "The API has no record of this action.", retryable: false };
    case "approval_decided":
      return { title: "Already decided", detail: `This action was already ${error.state}.`, retryable: false };
    case "approval_expired":
      return { title: "Action expired", detail: "Nobody decided within 15 minutes, so the action was dropped. Ask again if it is still needed.", retryable: false };
    case "internal":
      return { title: "The API hit an internal error", detail: "Something went wrong on the server. Try again.", retryable: true };
  }
}
