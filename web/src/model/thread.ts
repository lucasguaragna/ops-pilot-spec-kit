import type { ApprovalReply, ChatReply, ErrorReply, Metrics, TraceEvent, WriteTool } from "./api-schemas.ts";
import { toUiError, type FailedCall, type UiError } from "./errors.ts";

export type CallResult =
  | { kind: "ok"; reply: ChatReply }
  | { kind: "awaiting"; reply: ApprovalReply }
  | FailedCall;

export type Decision = "approve" | "deny";

export type CardStatus =
  | { kind: "pending" }
  | { kind: "sending"; decision: Decision }
  | { kind: "approved" }
  | { kind: "denied" }
  | { kind: "gone"; reason: string }
  | { kind: "error"; error: UiError };

export interface ApprovalCard {
  actionId: string;
  tool: WriteTool;
  args: Record<string, unknown>;
  expiresAt: string;
  status: CardStatus;
  trace: TraceEvent[];
  metrics: Metrics;
}

export type TurnState =
  | { kind: "sending" }
  | { kind: "answered"; reply: ChatReply }
  | { kind: "gave_up"; reply: ChatReply }
  | { kind: "awaiting"; approval: ApprovalCard }
  | { kind: "failed"; error: UiError; trace?: TraceEvent[]; metrics?: Metrics };

export interface Turn {
  id: string;
  /** The engineer's message; null for a turn that continues after a decision. */
  message: string | null;
  state: TurnState;
}

export interface Thread {
  conversationId: string | null;
  turns: Turn[];
}

export type ThreadAction =
  | { type: "send"; turnId: string; message: string }
  | { type: "replyReceived"; turnId: string; result: CallResult }
  | { type: "retry"; turnId: string }
  | { type: "decide"; turnId: string; decision: Decision }
  | { type: "decisionReplied"; turnId: string; nextTurnId: string; decision: Decision; result: CallResult }
  | { type: "newConversation" }
  | { type: "apiUrlChanged" };

export const emptyThread: Thread = { conversationId: null, turns: [] };

/** The card still waiting for the engineer, if any. While it exists, nothing new can be sent (FR-016). */
export function pendingCard(thread: Thread): { turnId: string; card: ApprovalCard } | undefined {
  for (const turn of thread.turns) {
    if (turn.state.kind !== "awaiting") continue;
    const { status } = turn.state.approval;
    if (status.kind === "pending" || status.kind === "sending" || status.kind === "error") {
      return { turnId: turn.id, card: turn.state.approval };
    }
  }
  return undefined;
}

export const isSending = (thread: Thread): boolean => thread.turns.some((turn) => turn.state.kind === "sending");

/** Why the composer is disabled, or undefined when the engineer can send. */
export function sendBlocker(thread: Thread): string | undefined {
  if (isSending(thread)) return "The copilot is working on your last message.";
  if (pendingCard(thread)) return "Approve or deny the pending action first.";
  return undefined;
}

const errorTrace = (error: ErrorReply): { trace?: TraceEvent[]; metrics?: Metrics } =>
  error.error === "run_failed" || error.error === "model_unavailable" ? { trace: error.trace, metrics: error.metrics } : {};

/** Pure: what a call result does to the turn that made it. */
export function stateOf(result: CallResult): TurnState {
  switch (result.kind) {
    case "ok":
      return result.reply.stopReason === "completed"
        ? { kind: "answered", reply: result.reply }
        : { kind: "gave_up", reply: result.reply };
    case "awaiting": {
      const { pendingAction, trace, metrics } = result.reply;
      return { kind: "awaiting", approval: { ...pendingAction, status: { kind: "pending" }, trace, metrics } };
    }
    case "http_error":
      return { kind: "failed", error: toUiError(result), ...errorTrace(result.error) };
    default:
      return { kind: "failed", error: toUiError(result) };
  }
}

/** Pure: the conversation id a result carries, or what to keep. A lost conversation is forgotten. */
function conversationAfter(current: string | null, result: CallResult): string | null {
  if (result.kind === "ok" || result.kind === "awaiting") return result.reply.conversationId;
  if (result.kind === "http_error" && result.error.error === "conversation_not_found") return null;
  return current;
}

const GONE_ERRORS = new Set(["approval_not_found", "approval_decided", "approval_expired"]);

const setTurn = (thread: Thread, turnId: string, update: (turn: Turn) => Turn): Turn[] =>
  thread.turns.map((turn) => (turn.id === turnId ? update(turn) : turn));

const setCard = (turn: Turn, status: CardStatus): Turn =>
  turn.state.kind === "awaiting" ? { ...turn, state: { ...turn.state, approval: { ...turn.state.approval, status } } } : turn;

/** Pure: the thread after one action. Actions that do not apply leave the thread unchanged. */
export function threadReducer(thread: Thread, action: ThreadAction): Thread {
  switch (action.type) {
    case "send": {
      if (sendBlocker(thread) !== undefined || action.message.trim() === "") return thread;
      return { ...thread, turns: [...thread.turns, { id: action.turnId, message: action.message, state: { kind: "sending" } }] };
    }
    case "replyReceived": {
      const turn = thread.turns.find((candidate) => candidate.id === action.turnId);
      if (turn?.state.kind !== "sending") return thread;
      return {
        conversationId: conversationAfter(thread.conversationId, action.result),
        turns: setTurn(thread, action.turnId, (current) => ({ ...current, state: stateOf(action.result) })),
      };
    }
    case "retry": {
      const turn = thread.turns.find((candidate) => candidate.id === action.turnId);
      if (turn?.state.kind !== "failed" || !turn.state.error.retryable || turn.message === null) return thread;
      if (sendBlocker(thread) !== undefined) return thread;
      return { ...thread, turns: setTurn(thread, action.turnId, (current) => ({ ...current, state: { kind: "sending" } })) };
    }
    case "decide": {
      const pending = pendingCard(thread);
      if (pending?.turnId !== action.turnId || pending.card.status.kind === "sending") return thread;
      return { ...thread, turns: setTurn(thread, action.turnId, (turn) => setCard(turn, { kind: "sending", decision: action.decision })) };
    }
    case "decisionReplied":
      return decisionReplied(thread, action);
    case "newConversation":
    case "apiUrlChanged":
      return emptyThread;
  }
}

function decisionReplied(thread: Thread, action: Extract<ThreadAction, { type: "decisionReplied" }>): Thread {
  const pending = pendingCard(thread);
  if (pending?.turnId !== action.turnId || pending.card.status.kind !== "sending") return thread;
  const { result } = action;

  // Nothing reached the API, or its reply was unreadable: the decision may be retried.
  if (result.kind === "network" || result.kind === "invalid_reply") {
    return { ...thread, turns: setTurn(thread, action.turnId, (turn) => setCard(turn, { kind: "error", error: toUiError(result) })) };
  }
  if (result.kind === "http_error" && GONE_ERRORS.has(result.error.error)) {
    const reason = toUiError(result).detail;
    return { ...thread, turns: setTurn(thread, action.turnId, (turn) => setCard(turn, { kind: "gone", reason })) };
  }
  // The decision was recorded; what the copilot did next goes in a turn of its own.
  const decided: CardStatus = action.decision === "approve" ? { kind: "approved" } : { kind: "denied" };
  const next: Turn = { id: action.nextTurnId, message: null, state: stateOf(result) };
  return {
    conversationId: conversationAfter(thread.conversationId, result),
    turns: [...setTurn(thread, action.turnId, (turn) => setCard(turn, decided)), next],
  };
}
