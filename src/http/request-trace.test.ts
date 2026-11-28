import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { strategyFactories } from "../agents/index.ts";
import { createResilientModel } from "../agents/resilient-model.ts";
import type { ReasoningStrategy } from "../domain/types.ts";
import { createRouter } from "../graph/router.ts";
import { captureLogger } from "../testing/capture-logger.ts";
import { FakeConversationStore } from "../testing/fake-conversation-store.ts";
import { providerError } from "../testing/provider-errors.ts";
import { ScriptedChatModel } from "../testing/scripted-chat-model.ts";
import { FailingRequestStore, FakeRequestStore } from "../testing/fake-request-store.ts";
import { closeServers, completed, fakeRouter, fakeStrategy, getRequest, postChatRaw, settingsFor, startServer } from "../testing/test-server.ts";
import { BackgroundTasks } from "./background-tasks.ts";

after(closeServers);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validBody = { message: "Which alerts are firing?" };
const FIXED_ID = "11111111-2222-4333-8444-555555555555";
const listAlerts = tool(async () => "[]", { name: "list_alerts", description: "Lists alerts", schema: z.object({}) });

/** Asserts the header holds a UUID and the body repeats it; returns the id. */
function assertTraced(response: { headers: Headers; json: any }): string {
  const header = response.headers.get("x-request-id");
  assert.ok(header, "X-Request-Id header is missing");
  assert.match(header, UUID);
  assert.equal(response.json.requestId, header);
  return header;
}

const reactOnly = () => settingsFor({ react: fakeStrategy("react", completed("An answer")) });

describe("POST /chat: request id on every reply (US1)", () => {
  it("200 carries a UUID header equal to the body requestId", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await postChatRaw(baseUrl, validBody);
    assert.equal(response.status, 200);
    assertTraced(response);
  });

  it("400 invalid_body carries the id", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await postChatRaw(baseUrl, {});
    assert.equal(response.status, 400);
    assert.equal(response.json.error, "invalid_body");
    assertTraced(response);
  });

  it("422 unknown_strategy carries the id", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await postChatRaw(baseUrl, { ...validBody, strategy: "nope" });
    assert.equal(response.status, 422);
    assert.equal(response.json.error, "unknown_strategy");
    assertTraced(response);
  });

  it("404 conversation_not_found carries the id", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await postChatRaw(baseUrl, { ...validBody, conversationId: "3f0c1f6e-8d1e-4c43-9c8e-5f0a3b2d9a10" });
    assert.equal(response.status, 404);
    assert.equal(response.json.error, "conversation_not_found");
    assertTraced(response);
  });

  it("gives two requests in the same conversation different ids", async () => {
    const baseUrl = await startServer(reactOnly());
    const first = await postChatRaw(baseUrl, validBody);
    const second = await postChatRaw(baseUrl, { ...validBody, conversationId: first.json.conversationId });
    assert.equal(second.status, 200);
    assert.notEqual(assertTraced(first), assertTraced(second));
  });

  it("ignores a client-supplied X-Request-Id", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await postChatRaw(baseUrl, validBody, { "X-Request-Id": "client-id" });
    const id = assertTraced(response);
    assert.notEqual(id, "client-id");
  });

  it("a body that is not JSON gets the error handler's 400 with the id", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await postChatRaw(baseUrl, "{");
    assert.equal(response.status, 400);
    assertTraced(response);
  });

  it("an unexpected error gets the 500 internal with the id", async () => {
    class ExplodingStore extends FakeConversationStore {
      override create(): never {
        throw new TypeError("boom");
      }
    }
    const baseUrl = await startServer(settingsFor({ react: fakeStrategy("react", completed("a")) }, { conversations: new ExplodingStore() }));
    const response = await postChatRaw(baseUrl, validBody);
    assert.equal(response.status, 500);
    assert.equal(response.json.error, "internal");
    assertTraced(response);
  });

  it("502 run_failed carries the id", async () => {
    const failing = fakeStrategy("react", {
      stopReason: "error",
      answer: null,
      error: { name: "Error", message: "Provider returned 503" },
      trace: [{ type: "thought", content: "trying" }],
      metrics: { llmCalls: 1, latencyMs: 5, promptTokens: null, completionTokens: null, modelUsed: null },
    });
    const baseUrl = await startServer(settingsFor({ react: failing }));
    const response = await postChatRaw(baseUrl, validBody);
    assert.equal(response.status, 502);
    assert.equal(response.json.error, "run_failed");
    assertTraced(response);
  });

  it("503 model_unavailable carries the id", async () => {
    const model = createResilientModel({
      primary: { model: new ScriptedChatModel([providerError(429, "RateLimitError")]), name: "primary/model" },
      fallback: { model: new ScriptedChatModel([providerError(429, "RateLimitError")]), name: "backup/model" },
      attempts: 1,
    });
    const background = new BackgroundTasks();
    const baseUrl = await startServer(
      settingsFor({}, {
        registry: strategyFactories,
        createRouter: (m) => createRouter({ model: m }),
        createDependencies: () => ({ model, tools: [listAlerts] }),
        background,
      }),
    );
    const response = await postChatRaw(baseUrl, validBody);
    await background.settled();
    assert.equal(response.status, 503);
    assert.equal(response.json.error, "model_unavailable");
    assertTraced(response);
  });

  it("504 timeout carries the id", async () => {
    const slow: ReasoningStrategy = { name: "react", run: () => new Promise(() => {}) };
    const baseUrl = await startServer(settingsFor({ react: slow }, { timeoutMs: 50 }));
    const response = await postChatRaw(baseUrl, validBody);
    assert.equal(response.status, 504);
    assert.equal(response.json.error, "timeout");
    assertTraced(response);
  });

  it("uses newRequestId for both the header and the body", async () => {
    const baseUrl = await startServer(
      settingsFor({ react: fakeStrategy("react", completed("a")) }, { newRequestId: () => FIXED_ID }),
    );
    const response = await postChatRaw(baseUrl, validBody);
    assert.equal(response.headers.get("x-request-id"), FIXED_ID);
    assert.equal(response.json.requestId, FIXED_ID);
  });
});

const failedRun = () =>
  fakeStrategy("react", {
    stopReason: "error",
    answer: null,
    error: { name: "Error", message: "Provider returned 503" },
    trace: [{ type: "thought", content: "trying" }],
    metrics: { llmCalls: 1, latencyMs: 5, promptTokens: null, completionTokens: null, modelUsed: null },
  });

class ExplodingConversations extends FakeConversationStore {
  override create(): never {
    throw new TypeError("boom");
  }
}

/** Posts, then looks the request up by the id the reply carried. */
async function postAndLookup(baseUrl: string, body: unknown | string) {
  const reply = await postChatRaw(baseUrl, body);
  const stored = await getRequest(baseUrl, assertTraced(reply));
  return { reply, stored };
}

describe("GET /requests/:id: lookup after a reply (US2)", () => {
  it("200 is stored with the reply's metrics, outcome and trace (SC-003)", async () => {
    const baseUrl = await startServer(reactOnly());
    const { reply, stored } = await postAndLookup(baseUrl, validBody);
    assert.equal(reply.status, 200);
    assert.equal(stored.status, 200);
    assert.equal(stored.json.requestId, reply.json.requestId);
    assert.equal(stored.json.outcome, "completed");
    assert.deepEqual(stored.json.metrics, reply.json.metrics);
    const trace = stored.json.trace as { position: number }[];
    assert.ok(trace.length > 0);
    assert.deepEqual(trace.map((e) => e.position), trace.map((_, i) => i));
    assert.deepEqual(trace.map(({ position: _p, ...event }) => event), reply.json.trace);
  });

  it("502 keeps its partial trace and the error name", async () => {
    const baseUrl = await startServer(settingsFor({ react: failedRun() }));
    const { reply, stored } = await postAndLookup(baseUrl, validBody);
    assert.equal(reply.status, 502);
    assert.equal(stored.status, 200);
    assert.equal(stored.json.outcome, "run_failed");
    assert.equal(stored.json.error.name, "Error");
    assert.ok(stored.json.trace.length >= 1);
    assert.deepEqual(stored.json.trace.map(({ position: _p, ...e }: any) => e), reply.json.trace);
  });

  it("504 has an empty trace", async () => {
    const slow: ReasoningStrategy = { name: "react", run: () => new Promise(() => {}) };
    const baseUrl = await startServer(settingsFor({ react: slow }, { timeoutMs: 50 }));
    const { stored } = await postAndLookup(baseUrl, validBody);
    assert.equal(stored.status, 200);
    assert.equal(stored.json.outcome, "timeout");
    assert.deepEqual(stored.json.trace, []);
  });

  it("422 and 404 have metrics null", async () => {
    const baseUrl = await startServer(reactOnly());
    const unknown = await postAndLookup(baseUrl, { ...validBody, strategy: "nope" });
    assert.equal(unknown.stored.json.outcome, "unknown_strategy");
    assert.equal(unknown.stored.json.metrics, null);
    const missing = await postAndLookup(baseUrl, { ...validBody, conversationId: "3f0c1f6e-8d1e-4c43-9c8e-5f0a3b2d9a10" });
    assert.equal(missing.stored.json.outcome, "conversation_not_found");
    assert.equal(missing.stored.json.metrics, null);
  });

  it("stores the bad-JSON 400 as invalid_body", async () => {
    const baseUrl = await startServer(reactOnly());
    const { stored } = await postAndLookup(baseUrl, "{");
    assert.equal(stored.status, 200);
    assert.equal(stored.json.outcome, "invalid_body");
    assert.equal(stored.json.httpStatus, 400);
  });

  it("stores the thrown 500 as internal with the error name", async () => {
    const baseUrl = await startServer(
      settingsFor({ react: fakeStrategy("react", completed("a")) }, { conversations: new ExplodingConversations() }),
    );
    const { stored } = await postAndLookup(baseUrl, validBody);
    assert.equal(stored.status, 200);
    assert.equal(stored.json.outcome, "internal");
    assert.equal(stored.json.error.name, "TypeError");
  });

  it("never returns the stored error message, which the chat reply hid too (FR-011)", async () => {
    const secret = "MARK-INTERNAL-9c2e";
    class LeakyConversations extends FakeConversationStore {
      override create(): never {
        throw new TypeError(`connect failed at /srv/opspilot ${secret}`);
      }
    }
    const leakyRun = fakeStrategy("react", {
      stopReason: "error",
      answer: null,
      error: { name: "Error", message: `provider said ${secret}` },
      trace: [],
      metrics: { llmCalls: 1, latencyMs: 5, promptTokens: null, completionTokens: null, modelUsed: null },
    });
    for (const extra of [{ conversations: new LeakyConversations() }, {}]) {
      const requests = new FakeRequestStore();
      const baseUrl = await startServer(settingsFor({ react: leakyRun }, { ...extra, requests }));
      const { reply, stored } = await postAndLookup(baseUrl, validBody);
      assert.ok([500, 502].includes(reply.status));
      assert.ok(!JSON.stringify(reply.json).includes(secret), "the chat reply leaked the message");
      assert.equal(stored.status, 200);
      assert.deepEqual(Object.keys(stored.json.error), ["name"]);
      assert.ok(!JSON.stringify(stored.json).includes(secret), "the lookup leaked the message");
      // The database still keeps the full text for whoever reads it directly (research R4).
      assert.match(requests.find(reply.json.requestId)?.error?.message ?? "", new RegExp(secret));
    }
  });

  it("an unknown UUID gives 404 request_not_found with the id", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await getRequest(baseUrl, FIXED_ID);
    assert.equal(response.status, 404);
    assert.equal(response.json.error, "request_not_found");
    assert.equal(response.json.requestId, FIXED_ID);
  });

  it("a malformed id gives 400 invalid_params", async () => {
    const baseUrl = await startServer(reactOnly());
    const response = await getRequest(baseUrl, "abc");
    assert.equal(response.status, 400);
    assert.equal(response.json.error, "invalid_params");
  });
});

describe("a failing request store never changes a reply (SC-006)", () => {
  /** Status and body without the request id, the conversation id and the measured latency. */
  function comparable(response: { status: number; json: any }) {
    const json = structuredClone(response.json);
    delete json.requestId;
    delete json.conversationId;
    if (json.metrics) delete json.metrics.latencyMs;
    return { status: response.status, json };
  }

  const cases: { name: string; body: unknown | string; strategy: () => ReasoningStrategy; status: number }[] = [
    { name: "200", body: validBody, strategy: () => fakeStrategy("react", completed("An answer")), status: 200 },
    { name: "400", body: "{", strategy: () => fakeStrategy("react", completed("An answer")), status: 400 },
    { name: "502", body: validBody, strategy: failedRun, status: 502 },
  ];

  for (const c of cases) {
    it(`${c.name} matches the reply from a working store and the lookup is 404`, async () => {
      const working = await postChatRaw(await startServer(settingsFor({ react: c.strategy() })), c.body);
      const baseUrl = await startServer(settingsFor({ react: c.strategy() }, { requests: new FailingRequestStore() }));
      const failing = await postChatRaw(baseUrl, c.body);
      assert.equal(failing.status, c.status);
      assert.deepEqual(comparable(failing), comparable(working));
      const lookup = await getRequest(baseUrl, assertTraced(failing));
      assert.equal(lookup.status, 404);
    });
  }
});

const MARK = {
  message: "MARK-MESSAGE-7f3a",
  answer: "MARK-ANSWER-91bc",
  args: "MARK-ARGS-22de",
  tool: "MARK-TOOLRESULT-55aa",
  reason: "MARK-REASON-08cd",
  error: "MARK-ERRMSG-6e1f",
};
const BACKGROUND = /^(learning|summary)_/;

/** A strategy whose trace carries a route, an action, an observation and an answer, each with a marker. */
function markedStrategy() {
  return fakeStrategy("react", {
    stopReason: "completed",
    answer: MARK.answer,
    trace: [
      { type: "action", tool: "list_alerts", args: { q: MARK.args } },
      { type: "observation", tool: "list_alerts", content: MARK.tool },
      { type: "answer", content: MARK.answer },
    ],
    metrics: { llmCalls: 2, latencyMs: 15, promptTokens: 42, completionTokens: null, modelUsed: "test/model" },
  });
}

const markedRouter = () => fakeRouter({ route: "react", reason: MARK.reason, source: "router" }, 1);

/** Events of one request without the background learning and summary lines. */
function foreground(events: Record<string, unknown>[]) {
  return events.filter((e) => !BACKGROUND.test(String(e.event)));
}

describe("JSON log lines (US3)", () => {
  async function ok() {
    const capture = captureLogger();
    const background = new BackgroundTasks();
    const baseUrl = await startServer(
      settingsFor({ react: markedStrategy() }, { logger: capture.logger, background, createRouter: markedRouter }),
    );
    const reply = await postChatRaw(baseUrl, { message: MARK.message });
    await background.settled();
    return { capture, reply, baseUrl };
  }

  it("a 200 logs request_started, trace_event 0..N-1 in order, then request_finished", async () => {
    const { capture, reply } = await ok();
    assert.equal(reply.status, 200);
    const events = foreground(capture.events());
    const trace = reply.json.trace as { type: string }[];
    assert.ok(trace.some((e) => e.type === "route"));
    assert.ok(trace.some((e) => e.type === "action"));
    assert.ok(trace.some((e) => e.type === "observation"));
    assert.ok(trace.some((e) => e.type === "answer"));
    assert.equal(events.length, trace.length + 2);
    assert.equal(events[0]?.event, "request_started");
    const traceLines = events.slice(1, -1);
    assert.ok(traceLines.every((e) => e.event === "trace_event"));
    assert.deepEqual(traceLines.map((e) => e.position), trace.map((_, i) => i));
    assert.deepEqual(traceLines.map((e) => e.type), trace.map((e) => e.type));
    assert.equal(events.at(-1)?.event, "request_finished");
  });

  it("every line has the reply's requestId", async () => {
    const { capture, reply } = await ok();
    assert.ok(capture.lines.length > 0);
    for (const line of capture.events()) assert.equal(line.requestId, reply.json.requestId);
  });

  it("request_finished carries the summary fields", async () => {
    const { capture, reply } = await ok();
    const finished = capture.events().find((e) => e.event === "request_finished");
    assert.ok(finished);
    assert.equal(finished.level, "info");
    assert.equal(finished.conversationId, reply.json.conversationId);
    assert.equal(finished.outcome, "completed");
    assert.equal(finished.httpStatus, 200);
    assert.equal(typeof finished.durationMs, "number");
    assert.equal(finished.llmCalls, reply.json.metrics.llmCalls);
    assert.equal(finished.promptTokens, reply.json.metrics.promptTokens);
    assert.equal(finished.modelUsed, reply.json.metrics.modelUsed);
    assert.equal(finished.traceEvents, reply.json.trace.length);
  });

  it("no line contains the message, answer, args, tool result or route reason", async () => {
    const { capture } = await ok();
    const text = capture.lines.join("\n");
    for (const marker of Object.values(MARK)) assert.ok(!text.includes(marker), `leaked ${marker}`);
  });

  it("a 502 logs one run_failed before the trace lines, with errorName and cause, without the message", async () => {
    const capture = captureLogger();
    const failing = fakeStrategy("react", {
      stopReason: "error",
      answer: null,
      error: { name: "RunError", message: MARK.error, cause: "RateLimitError" },
      trace: [{ type: "thought", content: MARK.answer }],
      metrics: { llmCalls: 1, latencyMs: 5, promptTokens: null, completionTokens: null, modelUsed: null },
    });
    const baseUrl = await startServer(settingsFor({ react: failing }, { logger: capture.logger }));
    const reply = await postChatRaw(baseUrl, { message: MARK.message });
    assert.equal(reply.status, 502);
    const events = capture.events();
    const failed = events.filter((e) => e.event === "run_failed");
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.level, "error");
    assert.equal(typeof failed[0]?.errorName, "string");
    assert.equal(failed[0]?.cause, "RateLimitError");
    const failedAt = events.indexOf(failed[0]!);
    const firstTrace = events.findIndex((e) => e.event === "trace_event");
    assert.ok(firstTrace > failedAt, "run_failed comes before the trace lines");
    assert.ok(!capture.lines.join("\n").includes(MARK.error));
    assert.ok(!capture.lines.join("\n").includes(MARK.message));
  });

  it("a thrown 500 logs one request_failed with the class name and an error request_finished", async () => {
    const capture = captureLogger();
    const baseUrl = await startServer(
      settingsFor({ react: fakeStrategy("react", completed("a")) }, { logger: capture.logger, conversations: new ExplodingConversations() }),
    );
    const reply = await postChatRaw(baseUrl, validBody);
    assert.equal(reply.status, 500);
    const events = capture.events();
    const failed = events.filter((e) => e.event === "request_failed");
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.errorName, "TypeError");
    assert.equal(failed[0]?.level, "error");
    const finished = events.filter((e) => e.event === "request_finished");
    assert.equal(finished.length, 1);
    assert.equal(finished[0]?.level, "error");
    assert.equal(finished[0]?.httpStatus, 500);
    assert.ok(events.every((e) => e.requestId === reply.json.requestId));
  });

  it("a failing request store logs one request_store_failed before the trace lines", async () => {
    const capture = captureLogger();
    const baseUrl = await startServer(
      settingsFor({ react: markedStrategy() }, { logger: capture.logger, requests: new FailingRequestStore(), createRouter: markedRouter }),
    );
    const reply = await postChatRaw(baseUrl, { message: MARK.message });
    assert.equal(reply.status, 200);
    const events = capture.events();
    const failed = events.filter((e) => e.event === "request_store_failed");
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.level, "error");
    assert.equal(typeof failed[0]?.errorName, "string");
    const firstTrace = events.findIndex((e) => e.event === "trace_event");
    assert.ok(firstTrace > events.indexOf(failed[0]!));
  });

  it("GET /requests/:id writes no log line", async () => {
    const { capture, reply, baseUrl } = await ok();
    const before = capture.lines.length;
    const found = await getRequest(baseUrl, reply.json.requestId);
    assert.equal(found.status, 200);
    const missing = await getRequest(baseUrl, FIXED_ID);
    assert.equal(missing.status, 404);
    assert.equal(capture.lines.length, before);
  });
});
