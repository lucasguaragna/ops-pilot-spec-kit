import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChatErrorReply, ChatReply, ChatReplyWithId, ChatRequest, ErrorReply, LookupErrorReply, MetricsSchema, RequestReply, StatsErrorReply, StatsQuery, toIssues } from "./schemas.ts";

const breakdown = { system: 100, tools: 200, history: 250, memories: 0, message: 10, total: 560 };

describe("ChatRequest", () => {
  it("accepts a message alone: no strategy, and reflect defaults to false", () => {
    assert.deepEqual(ChatRequest.parse({ message: "hi" }), { message: "hi", reflect: false });
  });

  it("rejects a non-boolean reflect", () => {
    assert.equal(ChatRequest.safeParse({ message: "hi", reflect: "true" }).success, false);
  });

  it("accepts every valid strategy and reflect combination", () => {
    for (const body of [
      { strategy: "plan-execute" },
      { reflect: true },
      { strategy: "reflect", reflect: true },
      { strategy: "react", reflect: false },
    ]) {
      assert.ok(ChatRequest.safeParse({ message: "hi", ...body }).success, JSON.stringify(body));
    }
  });

  it("rejects reflect: true with another strategy, with one issue on reflect", () => {
    for (const strategy of ["react", "plan-execute"]) {
      const parsed = ChatRequest.safeParse({ message: "hi", strategy, reflect: true });
      assert.ok(!parsed.success);
      assert.deepEqual(toIssues(parsed.error), [
        { path: ["reflect"], message: 'reflect: true only combines with strategy "reflect"' },
      ]);
    }
  });

  it("rejects an empty or blank message", () => {
    assert.equal(ChatRequest.safeParse({ message: "", reflect: false }).success, false);
    assert.equal(ChatRequest.safeParse({ message: "   ", reflect: false }).success, false);
  });

  it("strips extra fields", () => {
    const parsed = ChatRequest.parse({ message: "hi", reflect: true, admin: true });
    assert.deepEqual(Object.keys(parsed).sort(), ["message", "reflect"]);
  });

  it("keeps the strategy name as is, because the registry checks it later", () => {
    assert.equal(ChatRequest.parse({ message: "hi", reflect: false, strategy: "React" }).strategy, "React");
  });
});

describe("toIssues", () => {
  it("maps a ZodError to path and message pairs", () => {
    const parsed = ChatRequest.safeParse({ message: 42 });
    assert.ok(!parsed.success);
    const issues = toIssues(parsed.error);
    assert.deepEqual(issues.map((issue) => issue.path), [["message"]]);
    for (const issue of issues) assert.equal(typeof issue.message, "string");
  });
});

describe("ChatRequest: conversationId", () => {
  const uuid = "3f0c1f6e-8d1e-4c43-9c8e-5f0a3b2d9a10";

  it("accepts a missing conversationId and a UUID", () => {
    assert.equal(ChatRequest.parse({ message: "hi", reflect: false }).conversationId, undefined);
    assert.equal(ChatRequest.parse({ message: "hi", reflect: false, conversationId: uuid }).conversationId, uuid);
  });

  it("rejects an id that is not a UUID, with the issue on conversationId", () => {
    for (const conversationId of ["abc", "", 42]) {
      const parsed = ChatRequest.safeParse({ message: "hi", reflect: false, conversationId });
      assert.ok(!parsed.success);
      assert.deepEqual(toIssues(parsed.error).map((issue) => issue.path), [["conversationId"]]);
    }
  });
});

describe("reply schemas: conversation fields", () => {
  const id = "3f0c1f6e-8d1e-4c43-9c8e-5f0a3b2d9a10";
  const metrics = { llmCalls: 1, latencyMs: 2, historyMessages: 0, recalledMemories: 0, promptTokens: null, completionTokens: null, modelUsed: null, contextBreakdown: breakdown };

  it("requires conversationId and historyMessages on a 200", () => {
    const reply = { answer: "ok", stopReason: "completed", trace: [], metrics, conversationId: id };
    assert.ok(ChatReply.safeParse(reply).success);
    assert.equal(ChatReply.safeParse({ ...reply, conversationId: undefined }).success, false);
    assert.equal(ChatReply.safeParse({ ...reply, metrics: { llmCalls: 1, latencyMs: 2 } }).success, false);
  });

  it("requires conversationId on run_failed and timeout", () => {
    const failed = { error: "run_failed", message: "m", runError: { name: "Error", message: "m" } };
    assert.equal(ErrorReply.safeParse(failed).success, false);
    assert.ok(ErrorReply.safeParse({ ...failed, conversationId: id }).success);
    const timeout = { error: "timeout", message: "m", timeoutMs: 5 };
    assert.equal(ErrorReply.safeParse(timeout).success, false);
    assert.ok(ErrorReply.safeParse({ ...timeout, conversationId: id }).success);
  });

  it("accepts the 404 conversation_not_found shape", () => {
    assert.ok(
      ErrorReply.safeParse({ error: "conversation_not_found", message: `Conversation not found: ${id}`, conversationId: id })
        .success,
    );
  });
});

describe("ChatRequest: userId", () => {
  const body = { message: "hi", reflect: false };

  it("is optional and trimmed", () => {
    assert.equal(ChatRequest.parse(body).userId, undefined);
    assert.equal(ChatRequest.parse({ ...body, userId: " oncall-a " }).userId, "oncall-a");
  });

  it("rejects an empty, a blank, a 129-character, and a non-string user id", () => {
    for (const userId of ["", "   ", "x".repeat(129), 42]) {
      const parsed = ChatRequest.safeParse({ ...body, userId });
      assert.equal(parsed.success, false, `accepted ${JSON.stringify(userId)}`);
      assert.deepEqual(toIssues(parsed.error!).map((issue) => issue.path), [["userId"]]);
    }
  });
});

describe("reply schemas: recalledMemories", () => {
  it("is required on a 200 and must be a non-negative integer", () => {
    const reply = {
      conversationId: "3f0c1f6e-8d1e-4c43-9c8e-5f0a3b2d9a10",
      answer: "ok",
      stopReason: "completed",
      trace: [],
      metrics: { llmCalls: 1, latencyMs: 2, historyMessages: 0, recalledMemories: 3, promptTokens: null, completionTokens: null, modelUsed: null, contextBreakdown: breakdown },
    };
    assert.ok(ChatReply.safeParse(reply).success);
    for (const recalledMemories of [undefined, -1, 1.5]) {
      assert.equal(ChatReply.safeParse({ ...reply, metrics: { ...reply.metrics, recalledMemories } }).success, false);
    }
  });
});

describe("reply schemas: promptTokens", () => {
  const reply = {
    conversationId: "c1",
    answer: "ok",
    stopReason: "completed",
    trace: [],
    metrics: { llmCalls: 1, latencyMs: 2, historyMessages: 0, recalledMemories: 0, promptTokens: 450, completionTokens: null, modelUsed: null, contextBreakdown: breakdown },
  };

  it("accepts a non-negative integer and null", () => {
    assert.ok(ChatReply.safeParse(reply).success);
    assert.ok(ChatReply.safeParse({ ...reply, metrics: { ...reply.metrics, promptTokens: 0 } }).success);
    assert.ok(ChatReply.safeParse({ ...reply, metrics: { ...reply.metrics, promptTokens: null } }).success);
  });

  it("rejects a negative, fractional, or text value, and a missing field", () => {
    for (const promptTokens of [-1, 1.5, "450", undefined]) {
      assert.equal(ChatReply.safeParse({ ...reply, metrics: { ...reply.metrics, promptTokens } }).success, false);
    }
  });
});

describe("MetricsSchema: contextBreakdown", () => {
  const metrics = {
    llmCalls: 1,
    latencyMs: 2,
    historyMessages: 0,
    recalledMemories: 0,
    promptTokens: null,
    completionTokens: null,
    modelUsed: null,
    contextBreakdown: breakdown,
  };

  it("accepts a breakdown whose total is the sum of the sources", () => {
    assert.ok(MetricsSchema.safeParse(metrics).success);
  });

  it("rejects a total that is not the sum, pointing at the total", () => {
    const result = MetricsSchema.safeParse({ ...metrics, contextBreakdown: { ...breakdown, total: 561 } });
    assert.equal(result.success, false);
    const issue = result.error?.issues[0];
    assert.deepEqual(issue?.path, ["contextBreakdown", "total"]);
    assert.equal(issue?.message, "total must equal the sum of the sources");
  });

  it("rejects a negative or fractional source and a missing breakdown", () => {
    for (const bad of [-1, 1.5]) {
      const contextBreakdown = { ...breakdown, system: bad, total: breakdown.total - breakdown.system + bad };
      assert.equal(MetricsSchema.safeParse({ ...metrics, contextBreakdown }).success, false);
    }
    assert.equal(MetricsSchema.safeParse({ ...metrics, contextBreakdown: undefined }).success, false);
  });
});

describe("reply schemas: summarize event", () => {
  const metrics = { llmCalls: 1, latencyMs: 2, historyMessages: 8, recalledMemories: 0, promptTokens: null, completionTokens: null, modelUsed: null, contextBreakdown: breakdown };
  const reply = (event: unknown) => ({ conversationId: "c1", answer: "ok", stopReason: "completed", trace: [event], metrics });

  it("accepts a summarize event in a chat reply", () => {
    assert.ok(ChatReply.safeParse(reply({ node: "context", type: "summarize", content: "x", absorbed: 8 })).success);
  });

  it("rejects an absorbed count of 0 or a fraction, and a missing content", () => {
    assert.equal(ChatReply.safeParse(reply({ type: "summarize", content: "x", absorbed: 0 })).success, false);
    assert.equal(ChatReply.safeParse(reply({ type: "summarize", content: "x", absorbed: 1.5 })).success, false);
    assert.equal(ChatReply.safeParse(reply({ type: "summarize", absorbed: 8 })).success, false);
  });

  it("accepts the event in the trace of a run_failed error reply", () => {
    assert.ok(
      ErrorReply.safeParse({
        error: "run_failed",
        message: "The run stopped with an error",
        runError: { name: "Error", message: "m" },
        conversationId: "c1",
        trace: [{ node: "context", type: "summarize", content: "x", absorbed: 8 }],
        metrics,
      }).success,
    );
  });
});

describe("reply schemas: route event", () => {
  const route = { node: "router", type: "route", route: "plan-execute", source: "router", reason: "Several steps" };
  const reply = (event: unknown) => ({
    conversationId: "c1",
    answer: "ok",
    stopReason: "completed",
    trace: [event],
    metrics: { llmCalls: 1, latencyMs: 1, historyMessages: 0, recalledMemories: 0, promptTokens: null, completionTokens: null, modelUsed: null, contextBreakdown: breakdown },
  });

  it("accepts a route event", () => {
    assert.ok(ChatReply.safeParse(reply(route)).success);
  });

  it("rejects an event without a node or with an unknown node", () => {
    const { node: _node, ...bare } = route;
    assert.equal(ChatReply.safeParse(reply(bare)).success, false);
    assert.equal(ChatReply.safeParse(reply({ ...route, node: "planner" })).success, false);
  });

  it("rejects an unknown route or source", () => {
    assert.equal(ChatReply.safeParse(reply({ ...route, route: "nope" })).success, false);
    assert.equal(ChatReply.safeParse(reply({ ...route, source: "guess" })).success, false);
  });
});

describe("reply schemas: model fallback", () => {
  const metrics = {
    llmCalls: 3,
    latencyMs: 2,
    historyMessages: 0,
    recalledMemories: 0,
    promptTokens: null,
    completionTokens: null,
    modelUsed: "f",
    contextBreakdown: breakdown,
  };
  const event = { node: "react", type: "fallback", from: "p", to: "f", error: "RateLimitError" };
  const reply = { conversationId: "c1", answer: "ok", stopReason: "completed", trace: [event], metrics };

  it("accepts a fallback event in a chat reply", () => {
    assert.ok(ChatReply.safeParse(reply).success);
  });

  it("rejects a fallback event with an empty or missing field", () => {
    for (const field of ["from", "to", "error"] as const) {
      for (const value of ["", undefined]) {
        const broken = { ...event, [field]: value };
        assert.equal(ChatReply.safeParse({ ...reply, trace: [broken] }).success, false, `${field}=${String(value)}`);
      }
    }
  });

  it("requires modelUsed in the metrics, accepts null, and rejects an empty name", () => {
    assert.ok(MetricsSchema.safeParse(metrics).success);
    assert.ok(MetricsSchema.safeParse({ ...metrics, modelUsed: null }).success);
    assert.equal(MetricsSchema.safeParse({ ...metrics, modelUsed: "" }).success, false);
    const { modelUsed: _omitted, ...without } = metrics;
    assert.equal(MetricsSchema.safeParse(without).success, false);
  });

  const unavailable = {
    error: "model_unavailable",
    message: "No model could answer; try again later",
    runError: { name: "RateLimitError", message: "The run failed; details are in the server log" },
    conversationId: "c1",
  };

  it("accepts the model_unavailable reply with or without trace and metrics", () => {
    assert.ok(ErrorReply.safeParse(unavailable).success);
    assert.ok(ErrorReply.safeParse({ ...unavailable, trace: [event], metrics: { ...metrics, modelUsed: null } }).success);
  });

  it("rejects a model_unavailable reply without conversationId", () => {
    const { conversationId: _omitted, ...without } = unavailable;
    assert.equal(ErrorReply.safeParse(without).success, false);
  });
});

describe("reply schemas: requestId", () => {
  const requestId = "0b6f3c2e-5d4a-4f7e-8a1b-2c3d4e5f6a7b";
  const id = "3f0c1f6e-8d1e-4c43-9c8e-5f0a3b2d9a10";
  const metrics = { llmCalls: 1, latencyMs: 2, historyMessages: 0, recalledMemories: 0, promptTokens: null, completionTokens: null, modelUsed: null, contextBreakdown: breakdown };
  const reply = { conversationId: id, answer: "ok", stopReason: "completed", trace: [], metrics };
  const runError = { name: "Error", message: "m" };
  const errors: Record<string, unknown>[] = [
    { error: "invalid_body", message: "m", issues: [{ path: ["message"], message: "Required" }] },
    { error: "unknown_strategy", message: "m", strategy: "nope", knownStrategies: ["react", "plan-execute"] },
    { error: "run_failed", message: "m", runError, conversationId: id },
    { error: "model_unavailable", message: "m", runError, conversationId: id },
    { error: "timeout", message: "m", timeoutMs: 5, conversationId: id },
    { error: "conversation_not_found", message: "m", conversationId: id },
    { error: "internal", message: "m" },
  ];

  it("ChatReplyWithId accepts a valid 200 body plus a UUID requestId", () => {
    assert.ok(ChatReplyWithId.safeParse({ ...reply, requestId }).success);
  });

  it("ChatReplyWithId rejects a 200 body without requestId", () => {
    assert.equal(ChatReplyWithId.safeParse(reply).success, false);
  });

  it("ChatReplyWithId rejects a non-UUID requestId", () => {
    assert.equal(ChatReplyWithId.safeParse({ ...reply, requestId: "abc" }).success, false);
  });

  for (const body of errors) {
    it(`ChatErrorReply accepts the ${String(body.error)} error body plus a UUID requestId`, () => {
      assert.ok(ErrorReply.safeParse(body).success, "fixture must be a valid ErrorReply");
      assert.ok(ChatErrorReply.safeParse({ ...body, requestId }).success);
    });
  }

  it("ChatErrorReply rejects every error body without requestId", () => {
    for (const body of errors) {
      assert.equal(ChatErrorReply.safeParse(body).success, false, `accepted ${String(body.error)} without requestId`);
    }
  });

  it("ChatErrorReply rejects a non-UUID requestId", () => {
    assert.equal(ChatErrorReply.safeParse({ ...errors[6], requestId: "abc" }).success, false);
  });
});

describe("RequestReply and LookupErrorReply", () => {
  const record = {
    requestId: "6f1c2a9e-8b0d-4c7e-9f3a-2d5b7e1c4a90",
    conversationId: "c1",
    route: "react",
    routeSource: "router",
    outcome: "completed",
    httpStatus: 200,
    startedAt: "2026-11-25T19:20:01.123Z",
    durationMs: 10,
    error: null,
    metrics: null,
    trace: [
      { position: 0, node: "router", type: "route", route: "react", reason: "r", source: "router" },
      { position: 1, node: "response", type: "answer", content: "ok" },
    ],
  };

  it("RequestReply accepts a record with positioned trace events", () => {
    assert.ok(RequestReply.safeParse(record).success);
  });

  it("RequestReply accepts an empty trace with a null route", () => {
    assert.ok(RequestReply.safeParse({ ...record, trace: [], route: null, routeSource: null }).success);
  });

  it("RequestReply carries only the error name, never the stored message", () => {
    assert.ok(RequestReply.safeParse({ ...record, error: { name: "TypeError" } }).success);
    assert.equal(RequestReply.safeParse({ ...record, error: { name: "TypeError", message: "boom" } }).success, false);
  });

  it("RequestReply rejects a trace event without a position", () => {
    const { position: _position, ...event } = record.trace[1]!;
    assert.equal(RequestReply.safeParse({ ...record, trace: [event] }).success, false);
  });

  it("RequestReply rejects a trace event that is not a TraceEventSchema event", () => {
    assert.equal(RequestReply.safeParse({ ...record, trace: [{ position: 0, node: "react", type: "bogus" }] }).success, false);
  });

  it("RequestReply rejects a route without a routeSource", () => {
    assert.equal(RequestReply.safeParse({ ...record, routeSource: null }).success, false);
  });

  it("LookupErrorReply accepts the three error bodies", () => {
    assert.ok(LookupErrorReply.safeParse({ error: "invalid_params", message: "m", issues: [{ path: ["id"], message: "x" }] }).success);
    assert.ok(LookupErrorReply.safeParse({ error: "request_not_found", message: "m", requestId: record.requestId }).success);
    assert.ok(LookupErrorReply.safeParse({ error: "internal", message: "m" }).success);
  });

  it("LookupErrorReply rejects a missing field and an unknown error", () => {
    assert.equal(LookupErrorReply.safeParse({ error: "invalid_params", message: "m" }).success, false);
    assert.equal(LookupErrorReply.safeParse({ error: "request_not_found", message: "m" }).success, false);
    assert.equal(LookupErrorReply.safeParse({ error: "timeout", message: "m" }).success, false);
  });
});

describe("reply schemas: completionTokens", () => {
  const breakdown = { system: 0, tools: 0, history: 0, memories: 0, message: 1, total: 1 };
  const metrics = { llmCalls: 1, latencyMs: 2, historyMessages: 0, recalledMemories: 0, promptTokens: 4, completionTokens: 9, modelUsed: null, contextBreakdown: breakdown };

  it("accepts 0, a positive integer, and null", () => {
    for (const completionTokens of [0, 9, null]) {
      assert.ok(MetricsSchema.safeParse({ ...metrics, completionTokens }).success);
    }
  });

  it("rejects a negative, fractional, string, or missing value", () => {
    for (const completionTokens of [-1, 1.5, "9", undefined]) {
      assert.equal(MetricsSchema.safeParse({ ...metrics, completionTokens }).success, false);
    }
  });
});

describe("stats schemas", () => {
  it("defaults since to 24h and accepts m, h, and d", () => {
    assert.equal(StatsQuery.parse({}).since, "24h");
    for (const since of ["15m", "24h", "7d", "1d"]) assert.equal(StatsQuery.parse({ since }).since, since);
  });

  it("rejects a text that is not a positive whole number and one unit, and a repeated value", () => {
    for (const since of ["0h", "-3h", "1.5h", "banana", "24", "", " 24h", "24s", ["1h", "2h"]]) {
      const parsed = StatsQuery.safeParse({ since });
      assert.equal(parsed.success, false, JSON.stringify(since));
      assert.deepEqual(toIssues(parsed.error!)[0]?.path, ["since"]);
    }
  });

  it("types the error bodies", () => {
    assert.ok(StatsErrorReply.safeParse({ error: "invalid_query", message: "m", issues: [{ path: ["since"], message: "x" }] }).success);
    assert.ok(StatsErrorReply.safeParse({ error: "internal", message: "m" }).success);
    assert.equal(StatsErrorReply.safeParse({ error: "invalid_query", message: "m" }).success, false);
  });
});
