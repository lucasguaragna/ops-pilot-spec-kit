import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { TRACE_EVENT_TYPES, type NodeTraceEvent } from "../domain/types.ts";
import { createLogger, toLogLine, traceEventFields, type LogEvent } from "./logger.ts";

const AT = new Date("2026-02-03T04:05:06.789Z");
const RID = "11111111-1111-4111-8111-111111111111";
const COMMON = ["at", "level", "event", "requestId"];

const traceFor = (type: (typeof TRACE_EVENT_TYPES)[number]): NodeTraceEvent => {
  switch (type) {
    case "thought":
      return { type, content: "hunter2", node: "react" };
    case "action":
      return { type, tool: "list_alerts", args: { q: "hunter2" }, node: "react" };
    case "observation":
      return { type, tool: "list_alerts", content: "hunter2", node: "react" };
    case "plan":
      return { type, steps: ["hunter2", "b", "c"], node: "plan-execute" };
    case "critique":
      return { type, approved: false, fix: "rewrite", content: "hunter2", node: "reflect" };
    case "answer":
      return { type, content: "hunter2", node: "response" };
    case "summarize":
      return { type, content: "hunter2", absorbed: 4, node: "context" };
    case "route":
      return { type, route: "react", reason: "hunter2", source: "router", node: "router" };
    case "fallback":
      return { type, from: "a", to: "b", error: "RateLimitError", node: "react" };
    case "approval_request":
      return { type, actionId: "a1", tool: "resolve_incident", args: { id: "hunter2" }, node: "react" };
    case "approval_decision":
      return { type, actionId: "a1", decision: "approved", result: "hunter2", node: "context" };
  }
};

/** Each contract event with every allowed field set, and the keys its line must have. */
const CASES: { event: LogEvent; keys: string[] }[] = [
  {
    event: { event: "request_started", requestId: RID, method: "POST", path: "/chat" },
    keys: ["method", "path"],
  },
  {
    event: { event: "trace_event", requestId: RID, position: 2, trace: traceFor("action") },
    keys: ["position", "node", "type", "tool"],
  },
  {
    event: {
      event: "request_finished",
      requestId: RID,
      conversationId: "c1",
      outcome: "completed",
      httpStatus: 200,
      durationMs: 12,
      route: "react",
      routeSource: "router",
      llmCalls: 3,
      promptTokens: 100,
      modelUsed: "m",
      traceEvents: 5,
    },
    keys: [
      "conversationId",
      "outcome",
      "httpStatus",
      "durationMs",
      "route",
      "routeSource",
      "llmCalls",
      "promptTokens",
      "modelUsed",
      "traceEvents",
    ],
  },
  {
    event: { event: "run_failed", requestId: RID, errorName: "E", cause: "C", httpStatus: 502 },
    keys: ["errorName", "cause", "httpStatus"],
  },
  { event: { event: "request_failed", requestId: RID, errorName: "E" }, keys: ["errorName"] },
  {
    event: { event: "request_store_failed", requestId: RID, errorName: "E" },
    keys: ["errorName"],
  },
  {
    event: {
      event: "summary_stored",
      requestId: RID,
      conversationId: "c1",
      absorbed: 3,
      droppedSecrets: 1,
    },
    keys: ["conversationId", "absorbed", "droppedSecrets"],
  },
  {
    event: {
      event: "summary_failed",
      requestId: RID,
      conversationId: "c1",
      reason: "thrown",
      errorName: "E",
      timeoutMs: 5,
    },
    keys: ["conversationId", "reason", "errorName"],
  },
  { event: { event: "learning_saved", requestId: RID, memoryId: "m1" }, keys: ["memoryId"] },
  { event: { event: "learning_duplicate", requestId: RID, memoryId: "m1" }, keys: ["memoryId"] },
  {
    event: { event: "learning_skipped", requestId: RID, reason: "too_short" },
    keys: ["reason"],
  },
  {
    event: {
      event: "learning_failed",
      requestId: RID,
      reason: "timeout",
      errorName: "E",
      timeoutMs: 9,
    },
    keys: ["reason", "timeoutMs"],
  },
];

describe("toLogLine", () => {
  it("returns one line that parses as one JSON object with the common fields", () => {
    for (const { event } of CASES) {
      const line = toLogLine(event, AT);
      assert.equal(line.includes("\n"), false);
      const parsed = JSON.parse(line) as Record<string, unknown>;
      assert.equal(parsed.at, AT.toISOString());
      assert.ok(parsed.level === "info" || parsed.level === "error");
      assert.equal(parsed.event, event.event);
      assert.equal(parsed.requestId, RID);
    }
  });

  it("puts at, level, event, requestId first", () => {
    const line = toLogLine(CASES[0]!.event, AT);
    assert.deepEqual(Object.keys(JSON.parse(line)).slice(0, 4), COMMON);
  });

  for (const { event, keys } of CASES) {
    it(`${event.event} has exactly the common and allowed fields`, () => {
      const parsed = JSON.parse(toLogLine(event, AT)) as Record<string, unknown>;
      assert.deepEqual(Object.keys(parsed), [...COMMON, ...keys]);
    });
  }

  it("leaves out optional fields that are undefined", () => {
    const parsed = JSON.parse(
      toLogLine({ event: "run_failed", requestId: RID, errorName: "E" }, AT),
    ) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed), [...COMMON, "errorName"]);
  });

  it("keeps null values on request_finished", () => {
    const parsed = JSON.parse(
      toLogLine(
        { event: "request_finished", requestId: RID, httpStatus: 200, route: null, modelUsed: null },
        AT,
      ),
    ) as Record<string, unknown>;
    assert.equal(parsed.route, null);
    assert.equal(parsed.modelUsed, null);
  });

  it("only logs errorName for thrown and timeoutMs for timeout on summary_failed", () => {
    const base = { event: "summary_failed", requestId: RID, conversationId: "c" } as const;
    const timeout = JSON.parse(
      toLogLine({ ...base, reason: "timeout", errorName: "E", timeoutMs: 7 }, AT),
    ) as Record<string, unknown>;
    assert.deepEqual(Object.keys(timeout), [...COMMON, "conversationId", "reason", "timeoutMs"]);
    const empty = JSON.parse(toLogLine({ ...base, reason: "empty" }, AT)) as Record<string, unknown>;
    assert.deepEqual(Object.keys(empty), [...COMMON, "conversationId", "reason"]);
  });

  it("never logs the marker from content, args, route reason, or plan steps", () => {
    for (const type of TRACE_EVENT_TYPES) {
      const line = toLogLine(
        { event: "trace_event", requestId: RID, position: 0, trace: traceFor(type) },
        AT,
      );
      assert.equal(line.includes("hunter2"), false, type);
    }
  });

  it("sets request_finished level from the HTTP status", () => {
    const level = (httpStatus: number) =>
      (JSON.parse(toLogLine({ event: "request_finished", requestId: RID, httpStatus }, AT)) as {
        level: string;
      }).level;
    assert.equal(level(200), "info");
    assert.equal(level(499), "info");
    assert.equal(level(500), "error");
    assert.equal(level(502), "error");
  });

  it("sets summary_failed level from the reason", () => {
    const level = (reason: "empty" | "conflict" | "timeout" | "thrown") =>
      (JSON.parse(
        toLogLine({ event: "summary_failed", requestId: RID, conversationId: "c", reason }, AT),
      ) as { level: string }).level;
    assert.equal(level("empty"), "info");
    assert.equal(level("conflict"), "info");
    assert.equal(level("timeout"), "error");
    assert.equal(level("thrown"), "error");
  });

  it("uses the contract level for the other events", () => {
    const level = (event: LogEvent) =>
      (JSON.parse(toLogLine(event, AT)) as { level: string }).level;
    for (const name of ["run_failed", "request_failed", "request_store_failed"] as const) {
      assert.equal(level({ event: name, requestId: RID, errorName: "E" }), "error");
    }
    assert.equal(level({ event: "learning_failed", requestId: RID, reason: "thrown" }), "error");
    assert.equal(level({ event: "learning_saved", requestId: RID, memoryId: "m" }), "info");
    assert.equal(level({ event: "request_started", requestId: RID, method: "POST", path: "/" }), "info");
  });
});

describe("traceEventFields", () => {
  it("covers every trace type with only metadata", () => {
    const expected: Record<(typeof TRACE_EVENT_TYPES)[number], Record<string, unknown>> = {
      thought: {},
      action: { tool: "list_alerts" },
      observation: { tool: "list_alerts" },
      plan: { steps: 3 },
      critique: { approved: false, fix: "rewrite" },
      answer: {},
      summarize: { absorbed: 4 },
      route: { route: "react", source: "router" },
      fallback: { from: "a", to: "b", error: "RateLimitError" },
      approval_request: { actionId: "a1", tool: "resolve_incident" },
      approval_decision: { actionId: "a1", decision: "approved" },
    };
    for (const type of TRACE_EVENT_TYPES) {
      assert.deepEqual(traceEventFields(traceFor(type)), expected[type], type);
    }
  });

  it("leaves out critique fix when absent", () => {
    assert.deepEqual(
      traceEventFields({ type: "critique", approved: true, content: "ok", node: "reflect" }),
      { approved: true },
    );
  });
});

describe("createLogger", () => {
  it("passes exactly one stamped line to the sink per log call", () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line), () => AT);
    const event: LogEvent = { event: "learning_saved", requestId: RID, memoryId: "m1" };
    logger.log(event);
    assert.deepEqual(lines, [toLogLine(event, AT)]);
    logger.log(event);
    assert.equal(lines.length, 2);
  });
});

describe("source rules", () => {
  const tsFilesUnder = (dir: URL): string[] =>
    readdirSync(fileURLToPath(dir), { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".ts"));

  const readSource = (dir: URL, name: string): string =>
    readFileSync(new URL(name, dir), "utf8");

  it("keeps console out of non-test http source", () => {
    const dir = new URL("../http/", import.meta.url);
    const offenders = tsFilesUnder(dir)
      .filter((name) => !name.endsWith(".test.ts"))
      .filter((name) => /\bconsole\s*[.[]/.test(readSource(dir, name)));
    assert.deepEqual(offenders, []);
  });

  it("keeps obs/logger out of the MCP server", () => {
    // MCP stdout must stay protocol-only, so the MCP code must not log through obs/logger.
    const dir = new URL("../mcp/", import.meta.url);
    const pattern = /from\s+["'][^"']*obs\/logger/;
    const offenders = tsFilesUnder(dir).filter((name) => pattern.test(readSource(dir, name)));
    assert.deepEqual(offenders, []);
  });
});
