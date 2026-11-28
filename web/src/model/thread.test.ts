import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approvalReply, chatReply } from "../testing/fixtures.ts";
import type { ErrorReply } from "./api-schemas.ts";
import { emptyThread, pendingCard, sendBlocker, threadReducer, type CallResult, type Thread, type ThreadAction } from "./thread.ts";

const run = (actions: ThreadAction[], start: Thread = emptyThread): Thread => actions.reduce(threadReducer, start);
const send = (turnId: string, message = "what is firing?"): ThreadAction => ({ type: "send", turnId, message });
const reply = (turnId: string, result: CallResult): ThreadAction => ({ type: "replyReceived", turnId, result });
const ok = (overrides = {}): CallResult => ({ kind: "ok", reply: chatReply(overrides) });
const httpError = (error: ErrorReply, status = 500): CallResult => ({ kind: "http_error", status, error });

describe("threadReducer: chat", () => {
  it("adds a sending turn, then the answer, and keeps the conversation id", () => {
    const thread = run([send("t1"), reply("t1", ok())]);
    assert.equal(thread.conversationId, "conv-1");
    assert.equal(thread.turns[0]?.state.kind, "answered");
  });

  it("ignores a second send while one is in flight (double click)", () => {
    const thread = run([send("t1"), send("t2")]);
    assert.equal(thread.turns.length, 1);
    assert.equal(sendBlocker(thread), "The copilot is working on your last message.");
  });

  it("ignores a blank message", () => {
    assert.equal(run([send("t1", "   ")]).turns.length, 0);
  });

  it("shows an iteration limit as gave_up", () => {
    const thread = run([send("t1"), reply("t1", ok({ stopReason: "iteration_limit", answer: null }))]);
    assert.equal(thread.turns[0]?.state.kind, "gave_up");
  });

  it("keeps the partial trace of a failed run and allows retry", () => {
    const trace = chatReply().trace;
    const failed = run([
      send("t1"),
      reply("t1", httpError({ requestId: "r", error: "run_failed", message: "m", conversationId: "conv-1", runError: { name: "E", message: "x" }, trace })),
    ]);
    const state = failed.turns[0]?.state;
    assert.equal(state?.kind, "failed");
    if (state?.kind === "failed") assert.deepEqual(state.trace, trace);
    assert.equal(threadReducer(failed, { type: "retry", turnId: "t1" }).turns[0]?.state.kind, "sending");
  });

  it("does not retry a turn whose error is not retryable", () => {
    const failed = run([send("t1"), reply("t1", httpError({ requestId: "r", error: "invalid_body", message: "m", issues: [] }, 400))]);
    assert.equal(threadReducer(failed, { type: "retry", turnId: "t1" }), failed);
  });

  it("forgets a conversation the API no longer has", () => {
    const thread = run([
      send("t1"),
      reply("t1", ok()),
      send("t2"),
      reply("t2", httpError({ requestId: "r", error: "conversation_not_found", message: "m", conversationId: "conv-1" }, 404)),
    ]);
    assert.equal(thread.conversationId, null);
  });

  it("resets on a new conversation and on an API address change", () => {
    const thread = run([send("t1"), reply("t1", ok())]);
    assert.deepEqual(threadReducer(thread, { type: "newConversation" }), emptyThread);
    assert.deepEqual(threadReducer(thread, { type: "apiUrlChanged" }), emptyThread);
  });

  it("drops a late reply for a turn that is no longer sending", () => {
    const thread = run([send("t1"), { type: "newConversation" }, reply("t1", ok())]);
    assert.deepEqual(thread, emptyThread);
  });
});

describe("threadReducer: approval", () => {
  const awaiting = (): Thread => run([send("t1", "resolve INC-001"), reply("t1", { kind: "awaiting", reply: approvalReply() })]);
  const decide = (decision: "approve" | "deny"): ThreadAction => ({ type: "decide", turnId: "t1", decision });
  const replied = (decision: "approve" | "deny", result: CallResult): ThreadAction => ({
    type: "decisionReplied",
    turnId: "t1",
    nextTurnId: "t2",
    decision,
    result,
  });

  it("turns a 202 into a pending card that blocks sending", () => {
    const thread = awaiting();
    assert.equal(pendingCard(thread)?.card.actionId, "act-1");
    assert.equal(sendBlocker(thread), "Approve or deny the pending action first.");
    assert.equal(threadReducer(thread, send("t9")), thread);
  });

  it("approve: card approved, the answer follows in a new turn, sending is free again", () => {
    const thread = run([decide("approve"), replied("approve", ok())], awaiting());
    const card = thread.turns[0]?.state;
    assert.equal(card?.kind === "awaiting" && card.approval.status.kind, "approved");
    assert.equal(thread.turns[1]?.message, null);
    assert.equal(thread.turns[1]?.state.kind, "answered");
    assert.equal(sendBlocker(thread), undefined);
  });

  it("deny: card denied", () => {
    const thread = run([decide("deny"), replied("deny", ok())], awaiting());
    const card = thread.turns[0]?.state;
    assert.equal(card?.kind === "awaiting" && card.approval.status.kind, "denied");
  });

  it("ignores a second decision while one is being sent", () => {
    const sending = run([decide("approve")], awaiting());
    assert.equal(threadReducer(sending, decide("deny")), sending);
  });

  it("a chained 202 decides the card and adds the next pending card", () => {
    const next = approvalReply({ pendingAction: { actionId: "act-2", tool: "open_incident", args: { service: "api" }, expiresAt: "x" } });
    const thread = run([decide("approve"), replied("approve", { kind: "awaiting", reply: next })], awaiting());
    assert.equal(pendingCard(thread)?.card.actionId, "act-2");
    assert.equal(pendingCard(thread)?.turnId, "t2");
  });

  it("network failure: card error, both decisions possible again", () => {
    const failed = run([decide("approve"), replied("approve", { kind: "network" })], awaiting());
    const card = failed.turns[0]?.state;
    assert.equal(card?.kind === "awaiting" && card.approval.status.kind, "error");
    assert.equal(threadReducer(failed, decide("deny")).turns[0]?.state.kind, "awaiting");
    assert.notEqual(threadReducer(failed, decide("deny")), failed);
  });

  it("an expired or already decided action marks the card gone and frees sending", () => {
    for (const error of [
      { requestId: "r", error: "approval_expired", message: "m", actionId: "act-1" },
      { requestId: "r", error: "approval_decided", message: "m", actionId: "act-1", state: "approved" },
    ] as ErrorReply[]) {
      const thread = run([decide("approve"), replied("approve", httpError(error, 409))], awaiting());
      const card = thread.turns[0]?.state;
      assert.equal(card?.kind === "awaiting" && card.approval.status.kind, "gone");
      assert.equal(sendBlocker(thread), undefined);
    }
  });

  it("a failed replay keeps the decision and shows the failure in its own turn", () => {
    const thread = run(
      [decide("approve"), replied("approve", httpError({ requestId: "r", error: "timeout", message: "m", timeoutMs: 1, conversationId: "conv-1" }, 504))],
      awaiting(),
    );
    const card = thread.turns[0]?.state;
    assert.equal(card?.kind === "awaiting" && card.approval.status.kind, "approved");
    assert.equal(thread.turns[1]?.state.kind, "failed");
  });
});
