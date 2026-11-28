import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { metrics } from "../testing/fixtures.ts";
import { TraceEvent } from "./api-schemas.ts";
import { COLLAPSE_AT, metricsSummary, toTraceSteps } from "./trace-view.ts";

const every: TraceEvent[] = [
  { node: "router", type: "route", route: "plan-execute", reason: "Several steps", source: "router" },
  { node: "plan-execute", type: "plan", steps: ["List alerts", "Open incident"] },
  { node: "react", type: "thought", content: "I should list alerts" },
  { node: "react", type: "action", tool: "list_alerts", args: { status: "firing" } },
  { node: "react", type: "observation", tool: "list_alerts", content: "[]" },
  { node: "reflect", type: "critique", approved: false, fix: "rerun", content: "Missing the incident id" },
  { node: "react", type: "answer", content: "Done" },
  { node: "context", type: "summarize", content: "Earlier: INC-001 opened", absorbed: 4 },
  { node: "router", type: "fallback", from: "model-a", to: "model-b", error: "RateLimitError" },
  { node: "react", type: "approval_request", actionId: "a", tool: "open_incident", args: { service: "api" } },
  { node: "context", type: "approval_decision", actionId: "a", decision: "denied" },
];

describe("toTraceSteps", () => {
  it("gives every known kind its own label, in order, with its node", () => {
    const steps = toTraceSteps(every);
    assert.deepEqual(
      steps.map((step) => step.label),
      ["Route", "Plan", "Thought", "Tool call", "Tool result", "Critique", "Answer", "Summary", "Model fallback", "Approval requested", "Decision"],
    );
    assert.equal(new Set(steps.map((step) => step.kind)).size, every.length);
    assert.deepEqual(steps.map((step) => step.node), every.map((event) => event.node));
  });

  it("shows details that matter at a glance", () => {
    const [route, plan, , action, , critique, , summary, fallback, , decision] = toTraceSteps(every);
    assert.equal(route?.summary, "plan-execute (router)");
    assert.deepEqual(plan?.body, { format: "list", content: ["List alerts", "Open incident"] });
    assert.equal(action?.summary, "list_alerts");
    assert.deepEqual(action?.body, { format: "json", content: '{\n  "status": "firing"\n}' });
    assert.equal(critique?.summary, "Rejected, fix: rerun");
    assert.equal(critique?.tone, "warning");
    assert.equal(summary?.summary, "4 messages absorbed");
    assert.equal(fallback?.summary, "model-a → model-b");
    assert.equal(decision?.summary, "Denied");
  });

  it("collapses long text and keeps short text open", () => {
    const long = "x".repeat(COLLAPSE_AT + 1);
    const [collapsed, open] = toTraceSteps([
      { node: "react", type: "observation", tool: "get_runbook", content: long },
      { node: "react", type: "observation", tool: "get_runbook", content: "short" },
    ]);
    assert.equal(collapsed?.collapsed, true);
    assert.equal(open?.collapsed, false);
  });

  it("shows a kind from a newer API as a generic step with its raw fields", () => {
    const parsed = TraceEvent.parse({ node: "react", type: "telepathy", strength: 9 });
    const [step] = toTraceSteps([parsed]);
    assert.equal(step?.kind, "unknown");
    assert.equal(step?.label, "Step (telepathy)");
    assert.deepEqual(step?.body, { format: "json", content: '{\n  "strength": 9\n}' });
  });

  it("still rejects a known kind with a broken shape", () => {
    assert.equal(TraceEvent.safeParse({ node: "react", type: "action", tool: 3 }).success, false);
  });
});

describe("metricsSummary", () => {
  it("lists model, calls, duration, and tokens", () => {
    assert.deepEqual(metricsSummary(metrics), [
      { label: "Model", value: "openrouter/free" },
      { label: "Model calls", value: "2" },
      { label: "Duration", value: "1.2 s" },
      { label: "Prompt tokens", value: "900" },
      { label: "Completion tokens", value: "40" },
    ]);
  });

  it("says not reported when the provider gave nothing", () => {
    const items = metricsSummary({ ...metrics, modelUsed: null, promptTokens: null, completionTokens: null, latencyMs: 80 });
    assert.deepEqual(items.map((item) => item.value), ["not reported", "2", "80 ms", "not reported", "not reported"]);
  });
});
