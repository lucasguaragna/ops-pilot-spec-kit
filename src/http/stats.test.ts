import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import type { RequestRecord } from "../domain/schemas.ts";
import type { Prices } from "../stats/prices.ts";
import { FailingRequestStore, FakeRequestStore } from "../testing/fake-request-store.ts";
import { closeServers, fakeRouter, postChat, settingsFor, startServer } from "../testing/test-server.ts";
import { StatsErrorReply, StatsReply } from "./schemas.ts";
import { ScriptedChatModel, textTurn, toolCallTurn, withUsage } from "../testing/scripted-chat-model.ts";
import { createReactStrategy } from "../agents/react.ts";
import { createTools } from "../agents/tools.ts";
import { createStore } from "../store/in-memory-store.ts";

after(closeServers);

const NOW = new Date("2026-11-28T12:00:00.000Z");
const PRICES: Prices = { "vendor/paid": { promptPerMTok: 2, completionPerMTok: 8 } };

let counter = 0;
function record(overrides: {
  route?: RequestRecord["route"];
  outcome?: RequestRecord["outcome"];
  durationMs?: number;
  startedAt?: string;
  model?: string | null;
  prompt?: number;
  completion?: number;
}): RequestRecord {
  counter += 1;
  const route = overrides.route === undefined ? "react" : overrides.route;
  return {
    requestId: `10000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    conversationId: null,
    route,
    routeSource: route === null ? null : "router",
    outcome: overrides.outcome ?? "completed",
    httpStatus: 200,
    startedAt: overrides.startedAt ?? "2026-11-28T06:00:00.000Z",
    durationMs: overrides.durationMs ?? 100,
    error: null,
    metrics: {
      llmCalls: 1,
      latencyMs: 1,
      historyMessages: 0,
      recalledMemories: 0,
      promptTokens: overrides.prompt ?? 1000,
      completionTokens: overrides.completion ?? 500,
      modelUsed: overrides.model === undefined ? "vendor/paid" : overrides.model,
      contextBreakdown: { system: 0, tools: 0, history: 0, memories: 0, message: 1, total: 1 },
    },
  };
}

async function serverWith(records: RequestRecord[], extra = {}) {
  const requests = new FakeRequestStore();
  for (const r of records) requests.save(r, []);
  const baseUrl = await startServer(settingsFor({}, { requests, clock: () => NOW, prices: PRICES, ...extra }));
  return { baseUrl, requests };
}

const getStats = async (baseUrl: string, query = "") => {
  const response = await fetch(`${baseUrl}/stats${query}`);
  return { status: response.status, json: (await response.json()) as any };
};

describe("GET /stats: the overall summary", () => {
  const seeded = () => [
    record({ durationMs: 10 }),
    record({ durationMs: 20, outcome: "run_failed" }),
    record({ durationMs: 30 }),
    record({ durationMs: 40, outcome: "iteration_limit" }),
    record({ startedAt: "2026-11-26T00:00:00.000Z", durationMs: 99_999 }),
  ];

  it("counts the requests, errors, tokens, and percentiles of the last 24h", async () => {
    const { baseUrl } = await serverWith(seeded());
    const { status, json } = await getStats(baseUrl, "?since=24h");
    assert.equal(status, 200);
    assert.ok(StatsReply.safeParse(json).success);
    assert.deepEqual(json.window, { since: "24h", from: "2026-11-27T12:00:00.000Z", to: "2026-11-28T12:00:00.000Z" });
    assert.equal(json.overall.requests, 4);
    assert.equal(json.overall.errors, 1);
    assert.equal(json.overall.promptTokens, 4000);
    assert.equal(json.overall.completionTokens, 2000);
    assert.equal(json.overall.totalTokens, 6000);
    assert.equal(json.overall.p50Ms, 20);
    assert.equal(json.overall.p95Ms, 40);
  });

  it("uses 24h when since is absent, and a wider window for since=7d", async () => {
    const { baseUrl } = await serverWith(seeded());
    const absent = await getStats(baseUrl);
    assert.deepEqual(absent.json, (await getStats(baseUrl, "?since=24h")).json);
    assert.equal((await getStats(baseUrl, "?since=7d")).json.overall.requests, 5);
    assert.equal((await getStats(baseUrl, "?since=15m")).json.overall.requests, 0);
  });

  it("answers an empty store with zeros, null percentiles, and empty breakdowns", async () => {
    const { baseUrl } = await serverWith([]);
    const { status, json } = await getStats(baseUrl);
    assert.equal(status, 200);
    assert.equal(json.overall.requests, 0);
    assert.equal(json.overall.costUsd, 0);
    assert.equal(json.overall.p50Ms, null);
    assert.equal(json.overall.p95Ms, null);
    assert.deepEqual([json.byRoute, json.byModel], [[], []]);
  });

  it("is read-only: a second call gives the same numbers and stores nothing", async () => {
    const { baseUrl, requests } = await serverWith(seeded());
    const first = await getStats(baseUrl);
    const second = await getStats(baseUrl);
    assert.deepEqual(second.json, first.json);
    assert.equal(requests.listSince("2000-01-01T00:00:00.000Z").length, 5);
  });
});

describe("GET /stats: cost", () => {
  it("adds the priced cost, leaves out :free models, and counts an unpriced model", async () => {
    const { baseUrl } = await serverWith([
      record({}),
      record({ model: "vendor/x:free" }),
      record({ model: "vendor/unknown" }),
    ]);
    const { json } = await getStats(baseUrl);
    assert.equal(json.overall.costUsd, 0.006);
    assert.equal(json.overall.unpricedRequests, 1);
    const free = json.byModel.find((g: any) => g.model === "vendor/x:free");
    assert.equal(free.costUsd, 0);
  });

  it("reports a window of only :free requests as exactly 0", async () => {
    const { baseUrl } = await serverWith([record({ model: "a/b:free" }), record({ model: "c/d:free" })]);
    assert.equal((await getStats(baseUrl)).json.overall.costUsd, 0);
  });
});

describe("GET /stats: breakdowns", () => {
  it("returns one group per route and model, adding up to the overall", async () => {
    const { baseUrl } = await serverWith([
      record({ route: "react", model: "vendor/paid" }),
      record({ route: "react", model: "m/f:free" }),
      record({ route: "plan-execute", model: "vendor/paid" }),
      record({ route: "reflect", model: "vendor/paid", outcome: "timeout" }),
      record({ route: null, model: null, outcome: "invalid_body" }),
    ]);
    const { status, json } = await getStats(baseUrl);
    assert.equal(status, 200);
    assert.ok(StatsReply.safeParse(json).success);
    assert.deepEqual(json.byRoute.map((g: any) => g.route), ["react", "plan-execute", "reflect", "unknown"]);
    assert.deepEqual(json.byModel.map((g: any) => g.model), ["vendor/paid", "m/f:free", "unknown"]);
    for (const groups of [json.byRoute, json.byModel]) {
      assert.equal(groups.reduce((sum: number, g: any) => sum + g.requests, 0), json.overall.requests);
    }
  });
});

describe("GET /stats: a bad window", () => {
  it("answers 400 invalid_query naming since, with no summary", async () => {
    const { baseUrl } = await serverWith([record({})]);
    for (const query of ["?since=banana", "?since=0h", "?since=-3h", "?since=1.5h", "?since=24", "?since=", "?since=1h&since=2h"]) {
      const { status, json } = await getStats(baseUrl, query);
      assert.equal(status, 400, query);
      assert.ok(StatsErrorReply.safeParse(json).success, query);
      assert.equal(json.error, "invalid_query");
      assert.deepEqual(json.issues[0].path, ["since"], query);
      assert.equal(json.overall, undefined);
    }
  });

  it("answers 400 for a window too long to be a date", async () => {
    const { baseUrl } = await serverWith([]);
    const { status, json } = await getStats(baseUrl, "?since=99999999999999999999d");
    assert.equal(status, 400);
    assert.equal(json.error, "invalid_query");
  });

  it("accepts 15m and 7d", async () => {
    const { baseUrl } = await serverWith([]);
    assert.equal((await getStats(baseUrl, "?since=15m")).status, 200);
    assert.equal((await getStats(baseUrl, "?since=7d")).status, 200);
  });

  it("answers 500 internal, with no stack, when the store fails", async () => {
    const failing = new FailingRequestStore();
    failing.listSince = () => {
      throw new Error("disk on fire");
    };
    const baseUrl = await startServer(settingsFor({}, { requests: failing, clock: () => NOW }));
    const { status, json } = await getStats(baseUrl);
    assert.equal(status, 500);
    assert.equal(json.error, "internal");
    assert.ok(!JSON.stringify(json).includes("disk on fire"));
  });
});

describe("GET /stats: a real chat request shows up", () => {
  it("counts the request, its tokens, and its model", async () => {
    const requests = new FakeRequestStore();
    // The react guard asks for a tool result before it accepts an answer, so the first turn calls one.
    const model = new ScriptedChatModel([
      withUsage(toolCallTurn("list_alerts", { status: "firing" }), 100, 10),
      withUsage(textTurn("Two alerts are firing."), 20, 20),
    ]);
    const react = createReactStrategy({ model, tools: [...createTools(createStore())] });
    const baseUrl = await startServer(
      settingsFor({ react }, { requests, createRouter: () => fakeRouter(), prices: PRICES }),
    );
    const reply = await postChat(baseUrl, { message: "hi", strategy: "react" });
    assert.equal(reply.status, 200, JSON.stringify(reply.json).slice(0, 600));
    const { json } = await getStats(baseUrl);
    assert.equal(json.overall.requests, 1);
    assert.equal(json.overall.promptTokens, 120);
    assert.equal(json.overall.completionTokens, 30);
    assert.equal(json.byRoute.length, 1);
  });
});
