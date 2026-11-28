import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APPROVAL_TTL_MS } from "../domain/approval.ts";
import type { PendingAction } from "../domain/schemas.ts";
import type { PendingActionStore } from "./pending-action-store.ts";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CREATED = "2026-11-28T18:00:00.000Z";
const soon = new Date(Date.parse(CREATED) + 60_000);

export const sampleAction = (overrides: Partial<PendingAction> = {}): PendingAction => ({
  actionId: A,
  conversationId: "conv-1",
  requestId: "11111111-1111-4111-8111-111111111111",
  previousActionId: null,
  message: "resolve INC-001",
  strategy: null,
  userId: null,
  tool: "resolve_incident",
  args: { id: "INC-001", summary: "Rolled back" },
  state: "pending",
  result: null,
  createdAt: CREATED,
  decidedAt: null,
  ...overrides,
});

/** The behaviour every `PendingActionStore` must have; run against each implementation. */
export function runPendingActionStoreContract(label: string, makeStore: () => PendingActionStore): void {
  describe(`PendingActionStore contract (${label})`, () => {
    it("returns what was created, and undefined for an unknown id", () => {
      const store = makeStore();
      store.create(sampleAction());
      assert.deepEqual(store.get(A), sampleAction());
      assert.equal(store.get(B), undefined);
    });

    it("refuses a duplicate id and an invalid action", () => {
      const store = makeStore();
      store.create(sampleAction());
      assert.throws(() => store.create(sampleAction()));
      assert.throws(() => store.create(sampleAction({ actionId: B, tool: "list_alerts" as never })));
      assert.throws(() => store.create(sampleAction({ actionId: C, state: "approved", result: null, decidedAt: CREATED })));
      assert.equal(store.get(B), undefined);
      assert.equal(store.get(C), undefined);
    });

    it("finds the live pending action of a conversation, and none once expired or decided", () => {
      const store = makeStore();
      store.create(sampleAction());
      assert.equal(store.livePendingFor("conv-1", soon)?.actionId, A);
      assert.equal(store.livePendingFor("conv-2", soon), undefined);
      assert.equal(store.livePendingFor("conv-1", new Date(Date.parse(CREATED) + APPROVAL_TTL_MS)), undefined);
      store.markDecided(A, "denied", null, soon.toISOString());
      assert.equal(store.livePendingFor("conv-1", soon), undefined);
    });

    it("decides a pending action once, and keeps the result of an approval", () => {
      const store = makeStore();
      store.create(sampleAction());
      assert.equal(store.markDecided(A, "approved", '{"id":"INC-001"}', soon.toISOString()), true);
      assert.equal(store.markDecided(A, "denied", null, soon.toISOString()), false);
      assert.deepEqual(store.get(A), sampleAction({ state: "approved", result: '{"id":"INC-001"}', decidedAt: soon.toISOString() }));
      assert.equal(store.markDecided(B, "denied", null, soon.toISOString()), false);
    });

    it("refuses an approval without a result", () => {
      const store = makeStore();
      store.create(sampleAction());
      assert.throws(() => store.markDecided(A, "approved", null, soon.toISOString()));
      assert.equal(store.get(A)?.state, "pending");
    });

    it("returns the chain oldest first", () => {
      const store = makeStore();
      store.create(sampleAction({ state: "approved", result: "r", decidedAt: CREATED }));
      store.create(sampleAction({ actionId: B, previousActionId: A, tool: "open_incident", args: { service: "api" } }));
      store.create(sampleAction({ actionId: C, conversationId: "other" }));
      assert.deepEqual(store.chainOf(B).map((action) => action.actionId), [A, B]);
      assert.deepEqual(store.chainOf(A).map((action) => action.actionId), [A]);
      assert.deepEqual(store.chainOf("dddddddd-dddd-4ddd-8ddd-dddddddddddd"), []);
    });
  });
}
