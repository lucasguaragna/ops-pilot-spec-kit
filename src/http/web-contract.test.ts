/*
 * The war room (web/) keeps its own copy of the HTTP contract. This test drives the real app and
 * parses every reply with the web's schemas, so a change on either side that breaks the page fails
 * here first. It is the only root test that imports from web/.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import {
  ApprovalReply as WebApprovalReply,
  ChatReply as WebChatReply,
  ErrorReply as WebErrorReply,
} from "../../web/src/model/api-schemas.ts";
import { strategyFactories } from "../agents/index.ts";
import { createTools } from "../agents/tools.ts";
import { APPROVAL_TTL_MS } from "../domain/approval.ts";
import type { ReasoningStrategy } from "../domain/types.ts";
import { createStore } from "../store/in-memory-store.ts";
import { ScriptedChatModel, textTurn, toolCallTurn } from "../testing/scripted-chat-model.ts";
import { closeServers, completed, fakeStrategy, postChat, settingsFor, startServer } from "../testing/test-server.ts";

after(closeServers);

const assertWebParses = (schema: { safeParse(value: unknown): { success: boolean; error?: unknown } }, body: unknown) => {
  const parsed = schema.safeParse(body);
  assert.ok(parsed.success, `web schema refused ${JSON.stringify(body)}: ${String(parsed.error)}`);
};

describe("web contract: POST /chat", () => {
  it("a 200 reply parses with the web schema", async () => {
    const baseUrl = await startServer(settingsFor({ react: fakeStrategy("react", completed("Two alerts are firing.")) }));
    const { status, json } = await postChat(baseUrl, { message: "What is firing?" });
    assert.equal(status, 200);
    assertWebParses(WebChatReply, json);
  });

  it("an iteration-limit reply parses with the web schema", async () => {
    const limited = fakeStrategy("react", {
      stopReason: "iteration_limit",
      answer: null,
      trace: [{ type: "thought", content: "still thinking" }],
      metrics: { llmCalls: 10, latencyMs: 5, promptTokens: 10, completionTokens: 2, modelUsed: "m" },
    });
    const baseUrl = await startServer(settingsFor({ react: limited }));
    const { status, json } = await postChat(baseUrl, { message: "loop" });
    assert.equal(status, 200);
    assertWebParses(WebChatReply, json);
  });

  it("every error reply parses with the web schema", async () => {
    const failing = fakeStrategy("react", {
      stopReason: "error",
      answer: null,
      error: { name: "Error", message: "Provider returned 503" },
      trace: [{ type: "thought", content: "trying" }],
      metrics: { llmCalls: 1, latencyMs: 5, promptTokens: null, completionTokens: null, modelUsed: null },
    });
    const hanging: ReasoningStrategy = { name: "react", run: () => new Promise(() => {}) };

    const cases: { baseUrl: string; body: unknown; error: string }[] = [
      { baseUrl: await startServer(settingsFor({ react: failing })), body: { message: "" }, error: "invalid_body" },
      { baseUrl: await startServer(settingsFor({ react: failing })), body: { message: "x", strategy: "nope" }, error: "unknown_strategy" },
      { baseUrl: await startServer(settingsFor({ react: failing })), body: { message: "x" }, error: "run_failed" },
      {
        baseUrl: await startServer(settingsFor({ react: hanging }, { timeoutMs: 20 })),
        body: { message: "x" },
        error: "timeout",
      },
      {
        baseUrl: await startServer(settingsFor({ react: failing })),
        body: { message: "x", conversationId: "0b6f0d4e-1f0e-4a43-9c7e-2f1a3c4d5e6f" },
        error: "conversation_not_found",
      },
    ];
    for (const { baseUrl, body, error } of cases) {
      const { json } = await postChat(baseUrl, body);
      assert.equal(json.error, error);
      assertWebParses(WebErrorReply, json);
    }
  });
});

describe("web contract: approval", () => {
  const OPEN = { service: "payments-worker", title: "Queue backlog", severity: "critical" };

  async function pausedRoom() {
    let now = new Date("2026-11-28T18:00:00.000Z");
    const model = new ScriptedChatModel([toolCallTurn("open_incident", OPEN), toolCallTurn("open_incident", OPEN), textTurn("Opened.")]);
    const ops = createStore();
    const baseUrl = await startServer(
      settingsFor({}, { registry: strategyFactories, createDependencies: () => ({ model, tools: [...createTools(ops)] }), clock: () => now }),
    );
    const paused = await postChat(baseUrl, { message: "open it" });
    const decide = async (actionId: string, decision: string) => {
      const response = await fetch(`${baseUrl}/approvals/${actionId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      return { status: response.status, json: await response.json() };
    };
    return { baseUrl, paused, decide, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
  }

  it("the 202, the approve 200, and the decision errors parse with the web schemas", async () => {
    const room = await pausedRoom();
    assert.equal(room.paused.status, 202);
    assertWebParses(WebApprovalReply, room.paused.json);

    const blocked = await postChat(room.baseUrl, { message: "x", conversationId: room.paused.json.conversationId });
    assert.equal(blocked.json.error, "approval_pending");
    assertWebParses(WebErrorReply, blocked.json);

    const approved = await room.decide(room.paused.json.pendingAction.actionId, "approve");
    assert.equal(approved.status, 200);
    assertWebParses(WebChatReply, approved.json);

    const decided = await room.decide(room.paused.json.pendingAction.actionId, "deny");
    assert.equal(decided.json.error, "approval_decided");
    assertWebParses(WebErrorReply, decided.json);

    const unknown = await room.decide("0b6f0d4e-1f0e-4a43-9c7e-2f1a3c4d5e6f", "approve");
    assert.equal(unknown.json.error, "approval_not_found");
    assertWebParses(WebErrorReply, unknown.json);
  });

  it("the expired error parses with the web schema", async () => {
    const room = await pausedRoom();
    room.advance(APPROVAL_TTL_MS);
    const expired = await room.decide(room.paused.json.pendingAction.actionId, "approve");
    assert.equal(expired.status, 410);
    assertWebParses(WebErrorReply, expired.json);
  });
});
