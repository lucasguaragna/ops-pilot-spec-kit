import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RequestRecord } from "../domain/schemas.ts";
import type { NodeTraceEvent } from "../domain/types.ts";
import type { RequestStore } from "./request-store.ts";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const AT = "2026-11-20T12:00:00.000Z";

export const sampleRecord = (overrides: Partial<RequestRecord> = {}): RequestRecord => ({
  requestId: ID_A,
  conversationId: "conv-1",
  route: "react",
  routeSource: "router",
  outcome: "completed",
  httpStatus: 200,
  startedAt: AT,
  durationMs: 42,
  error: null,
  metrics: {
    llmCalls: 2,
    latencyMs: 40,
    historyMessages: 3,
    recalledMemories: 1,
    promptTokens: 120,
    completionTokens: 33,
    modelUsed: "test-model",
    contextBreakdown: { system: 10, tools: 20, history: 30, memories: 5, message: 5, total: 70 },
  },
  ...overrides,
});

export const sampleTrace = (): NodeTraceEvent[] => [
  { node: "router", type: "route", route: "react", reason: "simple lookup", source: "router" },
  { node: "react", type: "thought", content: "check the alerts" },
  { node: "react", type: "action", tool: "list_alerts", args: { severity: "high" } },
  { node: "react", type: "observation", tool: "list_alerts", content: "2 alerts" },
  { node: "reflect", type: "critique", approved: false, fix: "rewrite", content: "too long" },
  { node: "response", type: "answer", content: "Two alerts are firing." },
];

/**
 * Behaviour every RequestStore must share. Not a *.test.ts file, so the runner only loads it
 * through the store test files that import it.
 */
export function runRequestStoreContract(label: string, makeStore: () => RequestStore): void {
  describe(`RequestStore contract: ${label}`, () => {
    it("returns the record with its trace in order, each event plus its position", () => {
      const store = makeStore();
      const record = sampleRecord();
      const trace = sampleTrace();
      store.save(record, trace);
      const found = store.find(record.requestId);
      assert.ok(found);
      const { trace: stored, ...rest } = found;
      assert.deepEqual(rest, record);
      assert.deepEqual(stored, trace.map((event, position) => ({ position, ...event })));
    });

    it("returns an empty trace as []", () => {
      const store = makeStore();
      store.save(sampleRecord(), []);
      assert.deepEqual(store.find(ID_A)?.trace, []);
    });

    it("returns undefined for an unknown id", () => {
      assert.equal(makeStore().find(ID_B), undefined);
    });

    it("throws on a duplicate id and keeps the first record and trace", () => {
      const store = makeStore();
      const trace = sampleTrace();
      store.save(sampleRecord(), trace);
      assert.throws(() =>
        store.save(sampleRecord({ outcome: "iteration_limit", durationMs: 1 }), [
          { node: "response", type: "answer", content: "other" },
        ]),
      );
      const found = store.find(ID_A);
      assert.equal(found?.outcome, "completed");
      assert.equal(found?.durationMs, 42);
      assert.deepEqual(found?.trace, trace.map((event, position) => ({ position, ...event })));
    });

    it("returns 100 KB of content whole", () => {
      const store = makeStore();
      const content = "x".repeat(100 * 1024);
      store.save(sampleRecord(), [{ node: "response", type: "answer", content }]);
      const event = store.find(ID_A)?.trace[0];
      assert.ok(event && event.type === "answer");
      assert.equal(event.content.length, 100 * 1024);
      assert.equal(event.content, content);
    });

    it("returns completion tokens, and null when the record has none", () => {
      const store = makeStore();
      store.save(sampleRecord(), []);
      assert.equal(store.find(ID_A)?.metrics?.completionTokens, 33);
      const none = sampleRecord({ requestId: ID_B, metrics: { ...sampleRecord().metrics!, completionTokens: null } });
      store.save(none, []);
      assert.equal(store.find(ID_B)?.metrics?.completionTokens, null);
    });

    it("lists the records at or after the start, oldest first, without a trace", () => {
      const store = makeStore();
      const at = (startedAt: string, requestId: string) => sampleRecord({ requestId, startedAt });
      const early = "11111111-1111-4111-8111-1111111111a1";
      const edge = "11111111-1111-4111-8111-1111111111a2";
      const late = "11111111-1111-4111-8111-1111111111a3";
      store.save(at("2026-11-20T12:00:00.001Z", late), sampleTrace());
      store.save(at("2026-11-20T11:59:59.999Z", early), sampleTrace());
      store.save(at("2026-11-20T12:00:00.000Z", edge), []);
      const listed = store.listSince("2026-11-20T12:00:00.000Z");
      assert.deepEqual(listed.map((r) => r.requestId), [edge, late]);
      assert.ok(listed.every((r) => !("trace" in r)));
      assert.deepEqual(store.listSince("2026-11-20T12:00:00.002Z"), []);
    });

    it("returns null metrics, error, and route as null", () => {
      const store = makeStore();
      store.save(
        sampleRecord({
          conversationId: null,
          route: null,
          routeSource: null,
          outcome: "timeout",
          httpStatus: 504,
          error: null,
          metrics: null,
        }),
        [],
      );
      const found = store.find(ID_A);
      assert.equal(found?.metrics, null);
      assert.equal(found?.error, null);
      assert.equal(found?.route, null);
      assert.equal(found?.routeSource, null);
      assert.equal(found?.conversationId, null);
    });

    it("returns a stored error", () => {
      const store = makeStore();
      store.save(
        sampleRecord({ outcome: "run_failed", httpStatus: 502, error: { name: "RunError", message: "boom" } }),
        [],
      );
      assert.deepEqual(store.find(ID_A)?.error, { name: "RunError", message: "boom" });
    });
  });
}
