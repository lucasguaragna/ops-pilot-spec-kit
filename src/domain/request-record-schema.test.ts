import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { MetricsSchema } from "../http/schemas.ts";
import { RequestNotFoundError } from "./errors.ts";
import { RecordMetrics, RequestRecord, RequestRecordObject } from "./schemas.ts";

// Compile-time: RecordMetrics and the HTTP metrics type must be mutually assignable.
type HttpMetrics = z.infer<typeof MetricsSchema>;
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const metricsTypesMatch: Mutual<z.infer<typeof RecordMetrics>, HttpMetrics> = true;

const metrics = {
  llmCalls: 2,
  latencyMs: 1200,
  historyMessages: 4,
  recalledMemories: 1,
  promptTokens: 900,
  completionTokens: 120,
  modelUsed: "openai/gpt-4o-mini",
  contextBreakdown: { system: 10, tools: 20, history: 30, memories: 5, message: 5, total: 70 },
};

const valid = {
  requestId: "7b0c3f0e-5b1c-4c1e-9d55-0d3a2a8e6f11",
  conversationId: "c1",
  route: "react",
  routeSource: "router",
  outcome: "completed",
  httpStatus: 200,
  startedAt: "2026-11-25T12:00:00.000Z",
  durationMs: 1234,
  error: null,
  metrics,
};

describe("RequestRecord", () => {
  it("keeps RecordMetrics in step with the HTTP metrics type", () => {
    assert.equal(metricsTypesMatch, true);
  });

  it("parses a full record", () => {
    const parsed = RequestRecord.safeParse(valid);
    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
  });

  it("parses a record with null metrics, error, route and routeSource", () => {
    const record = {
      ...valid,
      route: null,
      routeSource: null,
      metrics: null,
      error: null,
      outcome: "invalid_body",
      httpStatus: 400,
    };
    assert.ok(RequestRecord.safeParse(record).success);
  });

  it("parses a record that carries an error", () => {
    const record = { ...valid, outcome: "run_failed", httpStatus: 500, error: { name: "Error", message: "boom" } };
    assert.ok(RequestRecord.safeParse(record).success);
  });

  it("rejects httpStatus 99, durationMs -1 and an unknown outcome", () => {
    assert.ok(!RequestRecord.safeParse({ ...valid, httpStatus: 99 }).success);
    assert.ok(!RequestRecord.safeParse({ ...valid, httpStatus: 600 }).success);
    assert.ok(!RequestRecord.safeParse({ ...valid, durationMs: -1 }).success);
    assert.ok(!RequestRecord.safeParse({ ...valid, outcome: "exploded" }).success);
  });

  it("rejects a route with a null routeSource, and the reverse", () => {
    assert.ok(!RequestRecord.safeParse({ ...valid, routeSource: null }).success);
    assert.ok(!RequestRecord.safeParse({ ...valid, route: null }).success);
  });

  it("lets a schema extend the plain object", () => {
    const extended = RequestRecordObject.extend({ extra: RecordMetrics.shape.llmCalls });
    assert.ok(extended.safeParse({ ...valid, extra: 1 }).success);
  });
});

describe("RequestNotFoundError", () => {
  it("keeps its name and requestId", () => {
    const error = new RequestNotFoundError("abc");
    assert.equal(error.name, "RequestNotFoundError");
    assert.equal(error.requestId, "abc");
    assert.ok(error instanceof Error);
  });
});
