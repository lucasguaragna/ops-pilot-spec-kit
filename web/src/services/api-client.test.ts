import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approvalReply, chatReply, fakeFetch } from "../testing/fixtures.ts";
import { createApiClient } from "./api-client.ts";

const baseUrl = "http://api.test";

describe("postChat", () => {
  it("returns a validated 200 reply and posts JSON to /chat", async () => {
    const { fetch, calls } = fakeFetch(200, chatReply());
    const result = await createApiClient({ baseUrl, fetch }).postChat({ message: "hi", conversationId: "conv-1" });
    assert.equal(result.kind, "ok");
    assert.equal(calls[0]?.url, "http://api.test/chat");
    assert.equal(calls[0]?.init?.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { message: "hi", conversationId: "conv-1" });
  });

  it("returns a 202 as awaiting with its pending action", async () => {
    const { fetch } = fakeFetch(202, approvalReply());
    const result = await createApiClient({ baseUrl, fetch }).postChat({ message: "resolve it" });
    assert.equal(result.kind, "awaiting");
    if (result.kind === "awaiting") assert.equal(result.reply.pendingAction.actionId, "act-1");
  });

  it("returns a known error body as http_error", async () => {
    const body = { requestId: "r", error: "timeout", message: "late", timeoutMs: 180000, conversationId: "c" };
    const result = await createApiClient({ baseUrl, ...fakeFetch(504, body) }).postChat({ message: "hi" });
    assert.deepEqual(result, { kind: "http_error", status: 504, error: body });
  });

  it("turns a rejected fetch into network", async () => {
    const fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    assert.deepEqual(await createApiClient({ baseUrl, fetch }).postChat({ message: "hi" }), { kind: "network" });
  });

  it("refuses a reply that does not match the contract", async () => {
    for (const [status, body] of [
      [200, { answer: "no ids" }],
      [202, { status: "awaiting_approval" }],
      [500, "<html>proxy error</html>"],
    ] as const) {
      const result = await createApiClient({ baseUrl, ...fakeFetch(status, body) }).postChat({ message: "hi" });
      assert.deepEqual(result, { kind: "invalid_reply", status }, String(status));
    }
  });
});

describe("postDecision", () => {
  it("posts the decision to /approvals/:id", async () => {
    const { fetch, calls } = fakeFetch(200, chatReply());
    const result = await createApiClient({ baseUrl, fetch }).postDecision("act-1", "deny");
    assert.equal(result.kind, "ok");
    assert.equal(calls[0]?.url, "http://api.test/approvals/act-1");
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { decision: "deny" });
  });
});

describe("checkConnection", () => {
  it("is reachable when /stats answers with a stats body", async () => {
    const { fetch, calls } = fakeFetch(200, { window: { since: "1m", from: "a", to: "b" }, totals: {} });
    assert.deepEqual(await createApiClient({ baseUrl, fetch }).checkConnection(), { kind: "reachable" });
    assert.equal(calls[0]?.url, "http://api.test/stats?since=1m");
  });

  it("tells apart another server, an HTTP error, and no answer", async () => {
    assert.deepEqual(await createApiClient({ baseUrl, ...fakeFetch(200, { hello: "world" }) }).checkConnection(), {
      kind: "not_opspilot",
    });
    assert.deepEqual(await createApiClient({ baseUrl, ...fakeFetch(404, "nope") }).checkConnection(), {
      kind: "http_status",
      status: 404,
    });
    const fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    assert.deepEqual(await createApiClient({ baseUrl, fetch }).checkConnection(), { kind: "unreachable" });
  });
});
