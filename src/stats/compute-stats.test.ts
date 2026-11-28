import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REQUEST_OUTCOMES, StatsReport, type RequestRecord, type StatsWindow } from "../domain/schemas.ts";
import { costOf, computeStats, summarize } from "./compute-stats.ts";
import type { Prices } from "./prices.ts";

const FROM = "2026-11-27T12:00:00.000Z";
const WINDOW: StatsWindow = { since: "24h", from: FROM, to: "2026-11-28T12:00:00.000Z" };
const PRICES: Prices = {
  "vendor/paid": { promptPerMTok: 2, completionPerMTok: 8 },
  "vendor/other": { promptPerMTok: 1, completionPerMTok: 1 },
};

let counter = 0;
function record(overrides: {
  route?: RequestRecord["route"];
  outcome?: RequestRecord["outcome"];
  durationMs?: number;
  startedAt?: string;
  model?: string | null;
  prompt?: number | null;
  completion?: number | null;
  noMetrics?: boolean;
}): RequestRecord {
  counter += 1;
  const route = overrides.route === undefined ? "react" : overrides.route;
  return {
    requestId: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    conversationId: null,
    route,
    routeSource: route === null ? null : "router",
    outcome: overrides.outcome ?? "completed",
    httpStatus: 200,
    startedAt: overrides.startedAt ?? "2026-11-28T00:00:00.000Z",
    durationMs: overrides.durationMs ?? 100,
    error: null,
    metrics: overrides.noMetrics
      ? null
      : {
          llmCalls: 1,
          latencyMs: 1,
          historyMessages: 0,
          recalledMemories: 0,
          promptTokens: overrides.prompt === undefined ? 1000 : overrides.prompt,
          completionTokens: overrides.completion === undefined ? 500 : overrides.completion,
          modelUsed: overrides.model === undefined ? "vendor/paid" : overrides.model,
          contextBreakdown: { system: 0, tools: 0, history: 0, memories: 0, message: 1, total: 1 },
        },
  };
}

describe("costOf", () => {
  it("is 0 and never unpriced for a :free model", () => {
    assert.deepEqual(costOf(record({ model: "vendor/x:free" }), PRICES), { costUsd: 0, unpriced: false });
  });

  it("is tokens times price per million for a priced model", () => {
    // 1000 * 2 / 1e6 + 500 * 8 / 1e6 = 0.002 + 0.004
    const { costUsd, unpriced } = costOf(record({}), PRICES);
    assert.ok(Math.abs(costUsd - 0.006) < 1e-12);
    assert.equal(unpriced, false);
  });

  it("flags a paid model with no price, and tokens with no model", () => {
    assert.deepEqual(costOf(record({ model: "vendor/unknown" }), PRICES), { costUsd: 0, unpriced: true });
    assert.deepEqual(costOf(record({ model: null }), PRICES), { costUsd: 0, unpriced: true });
  });

  it("does not flag a request that used no tokens, or has no metrics", () => {
    assert.deepEqual(costOf(record({ model: "vendor/unknown", prompt: null, completion: null }), PRICES), { costUsd: 0, unpriced: false });
    assert.deepEqual(costOf(record({ noMetrics: true }), PRICES), { costUsd: 0, unpriced: false });
  });

  it("prices old records, with no completion tokens, on their prompt tokens only", () => {
    const { costUsd } = costOf(record({ completion: null }), PRICES);
    assert.ok(Math.abs(costUsd - 0.002) < 1e-12);
  });
});

describe("summarize", () => {
  it("counts requests and errors by outcome: only completed, iteration_limit, and awaiting_approval are not errors", () => {
    const records = REQUEST_OUTCOMES.map((outcome) => record({ outcome }));
    const usage = summarize(records, PRICES);
    assert.equal(usage.requests, REQUEST_OUTCOMES.length);
    assert.equal(usage.errors, REQUEST_OUTCOMES.length - 3);
    assert.equal(summarize([record({ outcome: "awaiting_approval" })], PRICES).errors, 0);
    assert.equal(summarize([record({ outcome: "approval_expired" })], PRICES).errors, 1);
  });

  it("sums tokens with null as 0, and totals them", () => {
    const usage = summarize([record({ prompt: 10, completion: 5 }), record({ prompt: null, completion: null }), record({ noMetrics: true }), record({ prompt: 3, completion: null })], PRICES);
    assert.equal(usage.promptTokens, 13);
    assert.equal(usage.completionTokens, 5);
    assert.equal(usage.totalTokens, 18);
  });

  it("takes p50 and p95 from the durations", () => {
    const records = Array.from({ length: 20 }, (_, i) => record({ durationMs: (i + 1) * 10 }));
    const usage = summarize(records, PRICES);
    assert.equal(usage.p50Ms, 100);
    assert.equal(usage.p95Ms, 190);
  });

  it("gives p50 = p95 for one request", () => {
    const usage = summarize([record({ durationMs: 77 })], PRICES);
    assert.deepEqual([usage.p50Ms, usage.p95Ms], [77, 77]);
  });

  it("costs exactly 0 when every request is on a :free model", () => {
    const usage = summarize([record({ model: "a/b:free" }), record({ model: "c/d:free" })], PRICES);
    assert.equal(usage.costUsd, 0);
    assert.equal(usage.unpricedRequests, 0);
  });

  it("adds the priced cost, leaves out the free one, and counts the unpriced one", () => {
    const usage = summarize([record({}), record({ model: "x/y:free" }), record({ model: "vendor/unknown" })], PRICES);
    assert.equal(usage.costUsd, 0.006);
    assert.equal(usage.unpricedRequests, 1);
  });

  it("is all zeros with null percentiles for no requests", () => {
    assert.deepEqual(summarize([], PRICES), {
      requests: 0, errors: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0,
      costUsd: 0, unpricedRequests: 0, p50Ms: null, p95Ms: null,
    });
  });
});

describe("computeStats", () => {
  it("counts a record exactly at the window start and not one millisecond before", () => {
    const stats = computeStats(
      [record({ startedAt: FROM }), record({ startedAt: "2026-11-27T11:59:59.999Z" })],
      WINDOW,
      PRICES,
    );
    assert.equal(stats.overall.requests, 1);
  });

  it("echoes the window and passes its own schema", () => {
    const stats = computeStats([record({})], WINDOW, PRICES);
    assert.deepEqual(stats.window, WINDOW);
    assert.ok(StatsReport.safeParse(stats).success);
  });

  it("gives empty breakdowns for an empty window", () => {
    const stats = computeStats([], WINDOW, PRICES);
    assert.deepEqual(stats.byRoute, []);
    assert.deepEqual(stats.byModel, []);
    assert.ok(StatsReport.safeParse(stats).success);
  });

  const mixed = () => [
    record({ route: "react", model: "vendor/paid", durationMs: 10 }),
    record({ route: "react", model: "vendor/paid", durationMs: 30, outcome: "run_failed" }),
    record({ route: "react", model: "m/free:free", durationMs: 20 }),
    record({ route: "reflect", model: "vendor/other", durationMs: 50, prompt: 2000, completion: 100 }),
    record({ route: null, model: null, noMetrics: true, outcome: "invalid_body", durationMs: 1 }),
  ];

  it("splits by route as hand-computed, biggest group first", () => {
    const { byRoute } = computeStats(mixed(), WINDOW, PRICES);
    assert.deepEqual(byRoute.map((g) => [g.route, g.requests, g.errors]), [
      ["react", 3, 1],
      ["reflect", 1, 0],
      ["unknown", 1, 1],
    ]);
    const react = byRoute[0]!;
    assert.equal(react.p50Ms, 20);
    assert.equal(react.p95Ms, 30);
  });

  it("splits by model, with route-less and model-less requests under unknown", () => {
    const { byModel } = computeStats(mixed(), WINDOW, PRICES);
    assert.deepEqual(byModel.map((g) => [g.model, g.requests]), [
      ["vendor/paid", 2],
      ["m/free:free", 1],
      ["unknown", 1],
      ["vendor/other", 1],
    ]);
  });

  it("makes the groups of each breakdown add up to the overall", () => {
    const { overall, byRoute, byModel } = computeStats(mixed(), WINDOW, PRICES);
    for (const groups of [byRoute, byModel]) {
      for (const field of ["requests", "errors", "promptTokens", "completionTokens", "totalTokens", "unpricedRequests"] as const) {
        assert.equal(groups.reduce((sum, g) => sum + g[field], 0), overall[field], field);
      }
      assert.ok(Math.abs(groups.reduce((sum, g) => sum + g.costUsd, 0) - overall.costUsd) < 1e-6);
    }
  });

  it("summarizes 10,000 requests in under a second", () => {
    const routes = ["react", "plan-execute", "reflect", null] as const;
    const records = Array.from({ length: 10_000 }, (_, i) =>
      record({ route: routes[i % 4]!, model: `vendor/m${i % 7}`, durationMs: (i * 37) % 5000 }),
    );
    const started = performance.now();
    const stats = computeStats(records, WINDOW, PRICES);
    const elapsed = performance.now() - started;
    assert.equal(stats.overall.requests, 10_000);
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
  });
});
