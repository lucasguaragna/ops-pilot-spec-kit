import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { PENDING_ACTION_STATES } from "../domain/schemas.ts";
import { WRITE_TOOLS } from "../domain/types.ts";
import { runPendingActionStoreContract, sampleAction } from "./pending-action-store-contract.ts";
import { openPendingActionStore, PENDING_ACTION_SCHEMA, SqlitePendingActionStore } from "./sqlite-pending-action-store.ts";

runPendingActionStoreContract("sqlite", () => new SqlitePendingActionStore(":memory:"));

const listAfter = (column: string): string[] => {
  const listed = new RegExp(`\\b${column} IN \\(([^)]*)\\)`).exec(PENDING_ACTION_SCHEMA)?.[1] ?? "";
  return [...listed.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
};

describe("SqlitePendingActionStore", () => {
  it("keeps the CHECK lists in step with the domain lists", () => {
    assert.deepEqual(listAfter("tool"), [...WRITE_TOOLS]);
    assert.deepEqual(listAfter("state"), [...PENDING_ACTION_STATES]);
  });

  describe("on a file", () => {
    const dir = mkdtempSync(join(tmpdir(), "opspilot-pending-"));
    after(() => rmSync(dir, { recursive: true, force: true }));

    it("keeps an action across a reopen, and opening twice is safe", () => {
      const env = { OPSPILOT_DB: join(dir, "nested", "ops.db") };
      const first = openPendingActionStore(env);
      first.create(sampleAction());
      first.close();
      const second = openPendingActionStore(env);
      try {
        assert.deepEqual(second.get(sampleAction().actionId), sampleAction());
      } finally {
        second.close();
      }
    });
  });
});
