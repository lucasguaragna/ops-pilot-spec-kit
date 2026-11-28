import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { actionKey, APPROVAL_TTL_MS, canonicalJson, chainDecisions, decide, expiresAt, isExpired } from "./approval.ts";
import type { PendingAction } from "./schemas.ts";

const CREATED = "2026-11-28T18:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(CREATED) + ms);
const action = (state: PendingAction["state"]) => ({ state, createdAt: CREATED });

describe("expiry", () => {
  it("expires a pending action exactly 15 minutes after it was created", () => {
    assert.equal(expiresAt(action("pending")).toISOString(), "2026-11-28T18:15:00.000Z");
    assert.equal(isExpired(action("pending"), at(APPROVAL_TTL_MS - 1)), false);
    assert.equal(isExpired(action("pending"), at(APPROVAL_TTL_MS)), true);
  });

  it("never expires an action that already has a decision", () => {
    assert.equal(isExpired(action("approved"), at(APPROVAL_TTL_MS * 10)), false);
    assert.equal(isExpired(action("denied"), at(APPROVAL_TTL_MS * 10)), false);
  });
});

describe("decide", () => {
  const fresh = at(60_000);
  const late = at(APPROVAL_TTL_MS);

  it("approves or denies a pending action in time", () => {
    assert.deepEqual(decide(action("pending"), "approve", fresh), { kind: "approve" });
    assert.deepEqual(decide(action("pending"), "deny", fresh), { kind: "deny" });
  });

  it("accepts a decision one millisecond before the deadline (14:59.999)", () => {
    assert.deepEqual(decide(action("pending"), "approve", at(APPROVAL_TTL_MS - 1)), { kind: "approve" });
  });

  it("refuses a pending action at the deadline (15:00) as expired, whatever the decision", () => {
    assert.deepEqual(decide(action("pending"), "approve", late), { kind: "expired" });
    assert.deepEqual(decide(action("pending"), "deny", late), { kind: "expired" });
  });

  it("refuses an action already marked expired as expired", () => {
    assert.deepEqual(decide(action("expired"), "approve", fresh), { kind: "expired" });
  });

  it("refuses a second decision with the state it already has, even after the deadline", () => {
    assert.deepEqual(decide(action("approved"), "deny", fresh), { kind: "already_decided", state: "approved" });
    assert.deepEqual(decide(action("denied"), "approve", fresh), { kind: "already_decided", state: "denied" });
    assert.deepEqual(decide(action("approved"), "approve", at(APPROVAL_TTL_MS * 2)), { kind: "already_decided", state: "approved" });
  });
});

describe("canonicalJson and actionKey", () => {
  it("gives the same text whatever the key order, at every depth", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } }), '{"a":{"c":null,"d":[2,{"x":2,"y":1}]},"b":1}');
    assert.equal(actionKey("resolve_incident", { summary: "s", id: "INC-1" }), actionKey("resolve_incident", { id: "INC-1", summary: "s" }));
  });

  it("drops undefined fields, like JSON does", () => {
    assert.equal(canonicalJson({ id: "INC-1", summary: undefined }), '{"id":"INC-1"}');
  });

  it("names the target, not the free text: a reworded summary or title is the same action", () => {
    assert.equal(
      actionKey("resolve_incident", { id: "INC-001", summary: "Resolved by on-call engineer" }),
      actionKey("resolve_incident", { id: " inc-001 ", summary: "Root cause fixed" }),
    );
    assert.equal(
      actionKey("open_incident", { service: "payments-worker", title: "Queue backlog", severity: "critical" }),
      actionKey("open_incident", { service: "payments-worker", title: "Backlog above 10k", severity: "high" }),
    );
  });

  it("falls back to every argument when the target is missing", () => {
    assert.notEqual(actionKey("resolve_incident", { summary: "a" }), actionKey("resolve_incident", { summary: "b" }));
  });

  it("tells apart other tools and other arguments", () => {
    assert.notEqual(actionKey("resolve_incident", { id: "INC-1" }), actionKey("resolve_incident", { id: "INC-2" }));
    assert.notEqual(actionKey("resolve_incident", { id: "INC-1" }), actionKey("open_incident", { id: "INC-1" }));
  });
});

describe("chainDecisions", () => {
  it("seeds approved calls with their result and denied or expired calls as refused", () => {
    const seed = chainDecisions([
      { tool: "open_incident", args: { service: "api" }, state: "approved", result: '{"id":"INC-9"}' },
      { tool: "resolve_incident", args: { id: "INC-1" }, state: "denied", result: null },
      { tool: "resolve_incident", args: { id: "INC-2" }, state: "expired", result: null },
      { tool: "resolve_incident", args: { id: "INC-3" }, state: "pending", result: null },
    ]);
    assert.deepEqual([...seed.approved], [[actionKey("open_incident", { service: "api" }), '{"id":"INC-9"}']]);
    assert.deepEqual([...seed.denied].sort(), [actionKey("resolve_incident", { id: "INC-1" }), actionKey("resolve_incident", { id: "INC-2" })].sort());
  });
});
