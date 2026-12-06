import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { strategyFactories } from "../agents/index.ts";
import { createTools } from "../agents/tools.ts";
import { APPROVAL_TTL_MS } from "../domain/approval.ts";
import { createStore } from "../store/in-memory-store.ts";
import type { OpsStore } from "../store/ops-store.ts";
import { FakePendingActionStore } from "../testing/fake-pending-action-store.ts";
import { FakeRequestStore } from "../testing/fake-request-store.ts";
import { ScriptedChatModel, textTurn, toolCallTurn, type ScriptedTurn } from "../testing/scripted-chat-model.ts";
import { closeServers, getRequest, postChat, settingsFor, startServer } from "../testing/test-server.ts";

after(closeServers);

const OPEN_API = { service: "payments-worker", title: "Queue backlog", severity: "critical" };
const OPEN_CHECKOUT = { service: "checkout-api", title: "p99 latency", severity: "high" };
const UNKNOWN_ID = "0b6f0d4e-1f0e-4a43-9c7e-2f1a3c4d5e6f";

/** The real app with the real ReAct strategy and tools over an in-memory ops store, driven by a scripted model. */
async function warRoom(turns: ScriptedTurn[]) {
  const ops: OpsStore = createStore();
  const model = new ScriptedChatModel(turns);
  const pendingActions = new FakePendingActionStore();
  const requests = new FakeRequestStore();
  let now = new Date("2026-11-28T18:00:00.000Z");
  const baseUrl = await startServer(
    settingsFor(
      {},
      {
        registry: strategyFactories,
        createDependencies: () => ({ model, tools: [...createTools(ops)] }),
        pendingActions,
        requests,
        clock: () => now,
      },
    ),
  );
  return {
    baseUrl,
    ops,
    model,
    pendingActions,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    decide: async (actionId: string, body: unknown) => {
      const response = await fetch(`${baseUrl}/approvals/${actionId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: await response.json(), headers: response.headers };
    },
  };
}

const openIncidents = (ops: OpsStore) => ops.listIncidents("open");

describe("POST /chat: approval", () => {
  it("pauses before a write tool with a 202 and runs nothing", async () => {
    const room = await warRoom([toolCallTurn("open_incident", OPEN_API)]);
    const { status, json } = await postChat(room.baseUrl, { message: "open an incident for the backlog" });

    assert.equal(status, 202);
    assert.equal(json.status, "awaiting_approval");
    assert.equal(json.pendingAction.tool, "open_incident");
    assert.deepEqual(json.pendingAction.args, OPEN_API);
    assert.equal(json.pendingAction.expiresAt, "2026-11-28T18:15:00.000Z");
    const last = json.trace.at(-1);
    assert.deepEqual(last, { node: "react", type: "approval_request", actionId: json.pendingAction.actionId, tool: "open_incident", args: OPEN_API });
    assert.equal(openIncidents(room.ops).length, 0);
    assert.equal(room.pendingActions.get(json.pendingAction.actionId)?.state, "pending");
  });

  it("records the 202 with outcome awaiting_approval and the approval event", async () => {
    const room = await warRoom([toolCallTurn("open_incident", OPEN_API)]);
    const { json } = await postChat(room.baseUrl, { message: "open it" });
    const stored = await getRequest(room.baseUrl, json.requestId);
    assert.equal(stored.json.outcome, "awaiting_approval");
    assert.equal(stored.json.httpStatus, 202);
    assert.equal(stored.json.trace.at(-1).type, "approval_request");
  });

  it("runs read tools without approval", async () => {
    const room = await warRoom([toolCallTurn("list_alerts", { status: "firing" }), textTurn("Two alerts are firing.")]);
    const { status, json } = await postChat(room.baseUrl, { message: "what is firing?" });
    assert.equal(status, 200);
    assert.ok(json.trace.every((event: { type: string }) => !event.type.startsWith("approval")));
  });

  it("refuses a new message in a conversation with a pending action (409)", async () => {
    const room = await warRoom([toolCallTurn("open_incident", OPEN_API)]);
    const first = await postChat(room.baseUrl, { message: "open it" });
    const second = await postChat(room.baseUrl, { message: "and another thing", conversationId: first.json.conversationId });
    assert.equal(second.status, 409);
    assert.equal(second.json.error, "approval_pending");
    assert.equal(second.json.actionId, first.json.pendingAction.actionId);
  });

  it("accepts a new message once the pending action expired", async () => {
    const room = await warRoom([toolCallTurn("open_incident", OPEN_API), textTurn("Hello again.")]);
    const first = await postChat(room.baseUrl, { message: "open it" });
    room.advance(APPROVAL_TTL_MS);
    const second = await postChat(room.baseUrl, { message: "hi", conversationId: first.json.conversationId });
    assert.equal(second.status, 200);
  });
});

describe("POST /approvals/:id", () => {
  it("approve: runs the held tool once, replays, and answers with the decision first in the trace", async () => {
    const room = await warRoom([
      toolCallTurn("open_incident", OPEN_API),
      // The replay calls the same tool again; the gate answers with the stored result.
      toolCallTurn("open_incident", OPEN_API),
      textTurn("Opened INC-001 for payments-worker."),
    ]);
    const paused = await postChat(room.baseUrl, { message: "open an incident for the backlog" });
    const { status, json, headers } = await room.decide(paused.json.pendingAction.actionId, { decision: "approve" });

    assert.equal(status, 200);
    assert.equal(headers.get("x-request-id"), json.requestId);
    assert.equal(json.answer, "Opened INC-001 for payments-worker.");
    assert.equal(json.conversationId, paused.json.conversationId);
    assert.equal(json.trace[0].type, "approval_decision");
    assert.equal(json.trace[0].decision, "approved");
    assert.match(json.trace[0].result, /INC-001/);
    assert.equal(openIncidents(room.ops).length, 1);
    assert.equal(room.pendingActions.get(paused.json.pendingAction.actionId)?.state, "approved");
  });

  it("approve then a second decision: 409 approval_decided, and nothing runs again", async () => {
    const room = await warRoom([toolCallTurn("open_incident", OPEN_API), textTurn("Done.")]);
    const paused = await postChat(room.baseUrl, { message: "open it" });
    await room.decide(paused.json.pendingAction.actionId, { decision: "approve" });
    const again = await room.decide(paused.json.pendingAction.actionId, { decision: "deny" });
    assert.equal(again.status, 409);
    assert.equal(again.json.error, "approval_decided");
    assert.equal(again.json.state, "approved");
    assert.equal(openIncidents(room.ops).length, 1);
  });

  it("deny: the tool never runs and the copilot answers without it", async () => {
    const room = await warRoom([
      toolCallTurn("open_incident", OPEN_API),
      toolCallTurn("open_incident", OPEN_API),
      textTurn("I did not open the incident."),
    ]);
    const paused = await postChat(room.baseUrl, { message: "open it" });
    const { status, json } = await room.decide(paused.json.pendingAction.actionId, { decision: "deny" });
    assert.equal(status, 200);
    assert.deepEqual(json.trace[0], { node: "context", type: "approval_decision", actionId: paused.json.pendingAction.actionId, decision: "denied" });
    assert.ok(json.trace.some((event: { type: string; content?: string }) => event.type === "observation" && event.content?.includes("denied")));
    assert.equal(openIncidents(room.ops).length, 0);
  });

  it("a second write in the replay pauses again, linked to the first (202)", async () => {
    const room = await warRoom([
      toolCallTurn("open_incident", OPEN_API),
      toolCallTurn("open_incident", OPEN_API),
      toolCallTurn("open_incident", OPEN_CHECKOUT),
      toolCallTurn("open_incident", OPEN_API),
      toolCallTurn("open_incident", OPEN_CHECKOUT),
      textTurn("Opened two incidents."),
    ]);
    const first = await postChat(room.baseUrl, { message: "open incidents for both" });
    const chained = await room.decide(first.json.pendingAction.actionId, { decision: "approve" });
    assert.equal(chained.status, 202);
    assert.deepEqual(chained.json.pendingAction.args, OPEN_CHECKOUT);
    assert.equal(room.pendingActions.get(chained.json.pendingAction.actionId)?.previousActionId, first.json.pendingAction.actionId);
    assert.equal(openIncidents(room.ops).length, 1);

    const done = await room.decide(chained.json.pendingAction.actionId, { decision: "approve" });
    assert.equal(done.status, 200);
    assert.equal(done.json.answer, "Opened two incidents.");
    assert.equal(openIncidents(room.ops).length, 2);
  });

  it("410 once the action expired, and the tool never runs", async () => {
    const room = await warRoom([toolCallTurn("open_incident", OPEN_API)]);
    const paused = await postChat(room.baseUrl, { message: "open it" });
    room.advance(APPROVAL_TTL_MS);
    const { status, json } = await room.decide(paused.json.pendingAction.actionId, { decision: "approve" });
    assert.equal(status, 410);
    assert.equal(json.error, "approval_expired");
    assert.equal(room.pendingActions.get(paused.json.pendingAction.actionId)?.state, "expired");
    assert.equal(openIncidents(room.ops).length, 0);
  });

  it("404 for an unknown action, 400 for a bad id or body", async () => {
    const room = await warRoom([]);
    const unknown = await room.decide(UNKNOWN_ID, { decision: "approve" });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error, "approval_not_found");
    const badId = await room.decide("not-a-uuid", { decision: "approve" });
    assert.equal(badId.status, 400);
    assert.equal(badId.json.error, "invalid_body");
    const badBody = await room.decide(UNKNOWN_ID, { decision: "maybe" });
    assert.equal(badBody.status, 400);
    assert.equal(typeof badBody.json.requestId, "string");
  });
});

describe("POST /approvals/:id: a replay that rewords its calls (bug: endless cards)", () => {
  it("answers an approved incident with the stored result even when the summary is reworded", async () => {
    const room = await warRoom([
      toolCallTurn("resolve_incident", { id: "INC-001", summary: "Resolved by on-call engineer" }),
      // The replay calls the same incident again, in other words.
      toolCallTurn("resolve_incident", { id: "INC-001", summary: "Root cause fixed; queue cleared." }),
      textTurn("INC-001 is resolved."),
    ]);
    room.ops.openIncident({ service: "payments-worker", title: "Queue backlog", severity: "critical" });
    const paused = await postChat(room.baseUrl, { message: "resolve them" });
    const { status, json } = await room.decide(paused.json.pendingAction.actionId, { decision: "approve" });
    assert.equal(status, 200);
    assert.equal(json.answer, "INC-001 is resolved.");
  });

  it("refuses a denied incident again when it is retried in other words, and lists every decision for the model", async () => {
    const room = await warRoom([
      toolCallTurn("resolve_incident", { id: "INC-001", summary: "first" }),
      // Replay 1: INC-001 again (approved, reworded), then INC-002: a new card.
      toolCallTurn("resolve_incident", { id: "INC-001", summary: "second" }),
      toolCallTurn("resolve_incident", { id: "INC-002", summary: "Resolved by on-call engineer" }),
      // Replay 2 after the deny: both incidents again, reworded.
      toolCallTurn("resolve_incident", { id: "INC-001", summary: "third" }),
      toolCallTurn("resolve_incident", { id: "INC-002", summary: "Test incident closed." }),
      textTurn("INC-001 is resolved; INC-002 stays open as you asked."),
    ]);
    room.ops.openIncident({ service: "payments-worker", title: "Queue backlog", severity: "critical" });
    room.ops.openIncident({ service: "notification-service", title: "Test", severity: "low" });
    const first = await postChat(room.baseUrl, { message: "resolve them" });
    const second = await room.decide(first.json.pendingAction.actionId, { decision: "approve" });
    assert.equal(second.status, 202);
    assert.equal(second.json.pendingAction.args.id, "INC-002");

    const done = await room.decide(second.json.pendingAction.actionId, { decision: "deny" });
    assert.equal(done.status, 200);
    assert.equal(done.json.answer, "INC-001 is resolved; INC-002 stays open as you asked.");
    assert.deepEqual(openIncidents(room.ops).map((incident) => incident.id), ["INC-002"]);
  });
});
