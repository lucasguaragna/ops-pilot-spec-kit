import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NodeTraceEvent } from "../domain/types.ts";
import type { RequestContext } from "./request-context.ts";
import { outcomeOf, routeOf, toRequestRecord } from "./request-record.ts";
import type { ChatErrorReply, ChatReplyWithId } from "./schemas.ts";

const requestId = "6f1c2a9e-8b0d-4c7e-9f3a-2d5b7e1c4a90";
const context: RequestContext = { requestId, startedAt: new Date("2026-11-25T19:20:01.123Z") };
const finishedAt = new Date("2026-11-25T19:20:03.433Z");
const conversationId = "conv-1";

const metrics = {
  llmCalls: 3,
  latencyMs: 2280,
  historyMessages: 0,
  recalledMemories: 0,
  promptTokens: 1840,
  completionTokens: 210,
  modelUsed: "openai/gpt-4o-mini",
  contextBreakdown: { system: 210, tools: 380, history: 0, memories: 0, message: 9, total: 599 },
};
const trace: NodeTraceEvent[] = [
  { node: "router", type: "route", route: "react", reason: "simple", source: "router" },
  { node: "react", type: "action", tool: "list_alerts", args: { status: "firing" } },
  { node: "response", type: "answer", content: "Two alerts." },
];
const runError = { name: "RunError", message: "boom" };

const ok = (stopReason: "completed" | "iteration_limit"): ChatReplyWithId => ({
  requestId, conversationId, answer: "Two alerts.", stopReason, trace, metrics,
});

describe("toRequestRecord", () => {
  for (const stopReason of ["completed", "iteration_limit"] as const) {
    it(`200 ${stopReason}: outcome from stopReason, metrics and trace from the reply`, () => {
      const body = ok(stopReason);
      const { record, trace: out } = toRequestRecord(context, finishedAt, { status: 200, body });
      assert.equal(record.outcome, stopReason);
      assert.equal(record.httpStatus, 200);
      assert.deepEqual(record.metrics, body.metrics);
      assert.equal(record.error, null);
      assert.deepEqual(out, body.trace);
      assert.equal(record.conversationId, conversationId);
    });
  }

  const bare: Array<[number, ChatErrorReply]> = [
    [400, { requestId, error: "invalid_body", message: "bad", issues: [] }],
    [404, { requestId, error: "conversation_not_found", message: "nope", conversationId: "x" }],
    [422, { requestId, error: "unknown_strategy", message: "bad", strategy: "z", knownStrategies: ["react"] }],
    [504, { requestId, error: "timeout", message: "slow", timeoutMs: 100, conversationId }],
  ];
  for (const [status, body] of bare) {
    it(`${status} ${body.error}: no metrics, no error, empty trace`, () => {
      const { record, trace: out } = toRequestRecord(context, finishedAt, { status, body }, { name: "Ignored", message: "ignored" });
      assert.equal(record.outcome, body.error);
      assert.equal(record.httpStatus, status);
      assert.equal(record.metrics, null);
      assert.equal(record.error, null);
      assert.deepEqual(out, []);
    });
  }

  for (const [status, code] of [[502, "run_failed"], [503, "model_unavailable"]] as const) {
    it(`${status} ${code} with partial metrics and trace keeps them and the error`, () => {
      const body: ChatErrorReply = { requestId, error: code, message: "m", runError, conversationId, trace, metrics };
      const { record, trace: out } = toRequestRecord(context, finishedAt, { status, body }, runError);
      assert.equal(record.outcome, code);
      assert.deepEqual(record.error, { name: "RunError", message: "boom" });
      assert.deepEqual(record.metrics, metrics);
      assert.deepEqual(out, trace);
    });

    it(`${status} ${code} without partials gives null metrics and []`, () => {
      const body: ChatErrorReply = { requestId, error: code, message: "m", runError, conversationId };
      const { record, trace: out } = toRequestRecord(context, finishedAt, { status, body }, runError);
      assert.deepEqual(record.error, runError);
      assert.equal(record.metrics, null);
      assert.deepEqual(out, []);
    });
  }

  it("500 internal with a TypeError records its name", () => {
    const failure = new TypeError("x is undefined");
    const body: ChatErrorReply = { requestId, error: "internal", message: "Internal error" };
    const { record } = toRequestRecord(context, finishedAt, { status: 500, body }, { name: failure.name, message: failure.message });
    assert.equal(record.outcome, "internal");
    assert.equal(record.error?.name, "TypeError");
    assert.equal(record.conversationId, null);
  });

  it("route and routeSource come from the first route event, null when none", () => {
    const two: NodeTraceEvent[] = [
      ...trace,
      { node: "router", type: "route", route: "reflect", reason: "later", source: "fallback" },
    ];
    const first = toRequestRecord(context, finishedAt, { status: 200, body: { ...ok("completed"), trace: two } });
    assert.equal(first.record.route, "react");
    assert.equal(first.record.routeSource, "router");
    const none = toRequestRecord(context, finishedAt, { status: 200, body: { ...ok("completed"), trace: [] } });
    assert.equal(none.record.route, null);
    assert.equal(none.record.routeSource, null);
  });

  it("durationMs is finish minus start, and startedAt is ISO", () => {
    const { record } = toRequestRecord(context, finishedAt, { status: 200, body: ok("completed") });
    assert.equal(record.durationMs, 2310);
    assert.equal(record.startedAt, "2026-11-25T19:20:01.123Z");
    const early = toRequestRecord(context, new Date(context.startedAt.getTime() - 5), { status: 200, body: ok("completed") });
    assert.equal(early.record.durationMs, 0);
  });
});

describe("outcomeOf and routeOf", () => {
  it("outcomeOf reads stopReason, status, or error", () => {
    assert.equal(outcomeOf(ok("iteration_limit")), "iteration_limit");
    assert.equal(outcomeOf({ requestId, error: "internal", message: "x" }), "internal");
    assert.equal(outcomeOf({ requestId, error: "approval_expired", message: "x", actionId: "a" }), "approval_expired");
    const { stopReason: _stop, answer: _answer, ...rest } = ok("completed");
    assert.equal(
      outcomeOf({
        ...rest,
        status: "awaiting_approval",
        pendingAction: { actionId: "0b6f0d4e-1f0e-4a43-9c7e-2f1a3c4d5e6f", tool: "resolve_incident", args: {}, expiresAt: "2026-11-28T18:15:00.000Z" },
      }),
      "awaiting_approval",
    );
  });
  it("routeOf of an empty trace is null", () => {
    assert.deepEqual(routeOf([]), { route: null, routeSource: null });
  });
});
