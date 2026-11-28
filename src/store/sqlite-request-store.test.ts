import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { REQUEST_OUTCOMES } from "../domain/schemas.ts";
import { NODE_NAMES, ROUTES, ROUTE_SOURCES, TRACE_EVENT_TYPES, type NodeTraceEvent } from "../domain/types.ts";
import { runRequestStoreContract, sampleRecord, sampleTrace } from "./request-store-contract.ts";
import { REQUEST_SCHEMA, SqliteRequestStore, openRequestStore } from "./sqlite-request-store.ts";

runRequestStoreContract("sqlite", () => new SqliteRequestStore(":memory:"));

const listAfter = (column: string): string[] => {
  const listed = new RegExp(`\\b${column} IN \\(([^)]*)\\)`).exec(REQUEST_SCHEMA)?.[1] ?? "";
  return [...listed.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
};

describe("SqliteRequestStore", () => {
  it("rolls back the request row when an event is rejected", () => {
    const store = new SqliteRequestStore(":memory:");
    const bad = [
      { node: "react", type: "thought", content: "ok" },
      { node: "nope", type: "thought", content: "bad" },
    ] as unknown as NodeTraceEvent[];
    assert.throws(() => store.save(sampleRecord(), bad), /CHECK constraint failed/);
    assert.equal(store.find(sampleRecord().requestId), undefined);
    store.save(sampleRecord(), sampleTrace());
    assert.ok(store.find(sampleRecord().requestId));
  });

  it("can run the schema twice on one database", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(REQUEST_SCHEMA);
    db.exec(REQUEST_SCHEMA);
    const store = new SqliteRequestStore(db);
    store.save(sampleRecord(), []);
    assert.ok(store.find(sampleRecord().requestId));
  });

  it("keeps the CHECK lists in step with the domain lists", () => {
    assert.deepEqual(listAfter("outcome"), [...REQUEST_OUTCOMES]);
    assert.deepEqual(listAfter("route"), [...ROUTES]);
    assert.deepEqual(listAfter("route_source"), [...ROUTE_SOURCES]);
    assert.deepEqual(listAfter("node"), [...NODE_NAMES]);
    assert.deepEqual(listAfter("type"), [...TRACE_EVENT_TYPES]);
  });

  describe("on a file", () => {
    const dir = mkdtempSync(join(tmpdir(), "opspilot-"));
    after(() => rmSync(dir, { recursive: true, force: true }));

    it("returns the record after a reopen", () => {
      const file = join(dir, "requests.db");
      const first = openRequestStore({ OPSPILOT_DB: file });
      first.save(sampleRecord(), sampleTrace());
      first.close();
      const second = openRequestStore({ OPSPILOT_DB: file });
      try {
        const found = second.find(sampleRecord().requestId);
        assert.deepEqual(found, { ...sampleRecord(), trace: sampleTrace().map((e, position) => ({ position, ...e })) });
      } finally {
        second.close();
      }
    });
  });
});

describe("SqliteRequestStore: a database made before completion tokens", () => {
  const dirs: string[] = [];
  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it("gains the column on open, reads old rows as null, and opens again without failing", () => {
    const dir = mkdtempSync(join(tmpdir(), "opspilot-old-schema-"));
    dirs.push(dir);
    const file = join(dir, "old.db");
    const oldSchema = REQUEST_SCHEMA.replace("  completion_tokens INTEGER,\n", "");
    assert.notEqual(oldSchema, REQUEST_SCHEMA);
    const old = new DatabaseSync(file);
    old.exec(oldSchema);
    old
      .prepare(
        "INSERT INTO requests (id, conversation_id, route, route_source, outcome, http_status, started_at, duration_ms, " +
          "llm_calls, latency_ms, history_messages, recalled_memories, prompt_tokens, model_used, context_breakdown) " +
          "VALUES (?, 'c', 'react', 'router', 'completed', 200, '2026-11-20T10:00:00.000Z', 5, 1, 4, 0, 0, 77, 'm', ?)",
      )
      .run("33333333-3333-4333-8333-333333333333", JSON.stringify({ system: 0, tools: 0, history: 0, memories: 0, message: 1, total: 1 }));
    old.close();

    const store = new SqliteRequestStore(file);
    assert.equal(store.find("33333333-3333-4333-8333-333333333333")?.metrics?.completionTokens, null);
    store.save(sampleRecord(), []);
    assert.equal(store.find(sampleRecord().requestId)?.metrics?.completionTokens, 33);
    store.close();

    const again = new SqliteRequestStore(file);
    assert.equal(again.listSince("2026-11-20T00:00:00.000Z").length, 2);
    again.close();
  });
});

describe("SqliteRequestStore: a database made before the approval values", () => {
  const dirs: string[] = [];
  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  const OLD_ID = "44444444-4444-4444-8444-444444444444";
  const tableSql = (file: string) => {
    const db = new DatabaseSync(file);
    try {
      return db.prepare("SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') ORDER BY name").all();
    } finally {
      db.close();
    }
  };

  it("rebuilds both tables on open, keeps every row, and leaves a current file alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "opspilot-old-checks-"));
    dirs.push(dir);
    const file = join(dir, "old.db");
    const oldSchema = REQUEST_SCHEMA.replace(
      ", 'awaiting_approval', 'approval_pending', 'approval_not_found', 'approval_decided',\n    'approval_expired'",
      "",
    ).replace(", 'approval_request', 'approval_decision'", "");
    assert.ok(!oldSchema.includes("approval"));
    const old = new DatabaseSync(file);
    old.exec(oldSchema);
    old
      .prepare(
        "INSERT INTO requests (id, conversation_id, route, route_source, outcome, http_status, started_at, duration_ms) " +
          "VALUES (?, 'c', 'react', 'router', 'completed', 200, '2026-11-20T10:00:00.000Z', 5)",
      )
      .run(OLD_ID);
    old
      .prepare("INSERT INTO trace_events (request_id, position, node, type, payload) VALUES (?, 0, 'react', 'answer', ?)")
      .run(OLD_ID, JSON.stringify({ content: "old answer" }));
    old.close();

    const store = new SqliteRequestStore(file);
    assert.deepEqual(store.find(OLD_ID)?.trace, [{ position: 0, node: "react", type: "answer", content: "old answer" }]);
    const awaiting = { ...sampleRecord(), outcome: "awaiting_approval" as const, httpStatus: 202 };
    const approvalTrace: NodeTraceEvent[] = [
      { node: "react", type: "approval_request", actionId: "a1", tool: "resolve_incident", args: { id: "INC-001" } },
    ];
    store.save(awaiting, approvalTrace);
    assert.equal(store.find(awaiting.requestId)?.outcome, "awaiting_approval");
    store.close();

    const afterFirstOpen = tableSql(file);
    const again = new SqliteRequestStore(file);
    assert.equal(again.listSince("2026-11-20T00:00:00.000Z").length, 2);
    again.close();
    assert.deepEqual(tableSql(file), afterFirstOpen);
    assert.ok(afterFirstOpen.some((row) => row.name === "requests_started_at"));
  });
});
