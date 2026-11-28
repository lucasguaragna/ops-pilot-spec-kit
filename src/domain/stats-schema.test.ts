import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ModelUsage, RouteUsage, StatsReport, StatsWindow, Usage } from "./schemas.ts";

const usage = {
  requests: 3, errors: 1, promptTokens: 10, completionTokens: 5, totalTokens: 15,
  costUsd: 0.5, unpricedRequests: 0, p50Ms: 20, p95Ms: 40,
};
const window = { since: "24h", from: "2026-11-27T12:00:00.000Z", to: "2026-11-28T12:00:00.000Z" };

describe("Usage", () => {
  it("accepts a consistent summary and an empty one with null percentiles", () => {
    assert.ok(Usage.safeParse(usage).success);
    assert.ok(Usage.safeParse({ ...usage, requests: 0, errors: 0, unpricedRequests: 0, p50Ms: null, p95Ms: null }).success);
  });

  it("rejects numbers that disagree", () => {
    for (const bad of [
      { ...usage, totalTokens: 99 },
      { ...usage, errors: 4 },
      { ...usage, unpricedRequests: 4 },
      { ...usage, p50Ms: null },
      { ...usage, requests: 0, errors: 0, unpricedRequests: 0 },
    ]) {
      assert.equal(Usage.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });

  it("rejects negative, fractional, or non-finite values", () => {
    for (const bad of [{ requests: -1 }, { promptTokens: 1.5 }, { costUsd: -0.1 }, { costUsd: Number.POSITIVE_INFINITY }]) {
      assert.equal(Usage.safeParse({ ...usage, ...bad }).success, false);
    }
  });
});

describe("groups and report", () => {
  it("accepts a known route or unknown, and any model name", () => {
    for (const route of ["react", "plan-execute", "reflect", "unknown"]) assert.ok(RouteUsage.safeParse({ ...usage, route }).success);
    assert.equal(RouteUsage.safeParse({ ...usage, route: "other" }).success, false);
    assert.ok(ModelUsage.safeParse({ ...usage, model: "vendor/x:free" }).success);
    assert.equal(ModelUsage.safeParse({ ...usage, model: "" }).success, false);
  });

  it("checks the window instants and the whole report", () => {
    assert.ok(StatsWindow.safeParse(window).success);
    assert.equal(StatsWindow.safeParse({ ...window, from: "yesterday" }).success, false);
    const report = { window, overall: usage, byRoute: [{ ...usage, route: "react" }], byModel: [{ ...usage, model: "m" }] };
    assert.ok(StatsReport.safeParse(report).success);
    assert.equal(StatsReport.safeParse({ ...report, byModel: [{ ...usage, totalTokens: 1, model: "m" }] }).success, false);
  });
});
