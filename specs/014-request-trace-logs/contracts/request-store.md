# Contract: RequestStore

`src/store/request-store.ts`, in the Model layer. Services depend on this interface, never on SQL.

```ts
interface RequestStore {
  /**
   * Stores the record and its trace together: all rows or none. Positions are the indexes of
   * `trace`. Throws on a duplicate request id or any database failure; nothing is stored then.
   */
  save(record: RequestRecord, trace: readonly NodeTraceEvent[]): void;

  /** The record and its trace ordered by position, or undefined for an unknown id. */
  find(requestId: string): (RequestRecord & { trace: StoredTraceEvent[] }) | undefined;
}
```

## Guarantees (shared contract test, `request-store-contract.ts`)

These tests run against both `SqliteRequestStore(":memory:")` and `FakeRequestStore`:

1. A saved record comes back equal from `find`, with its trace in order and each event equal to the
   input plus its `position`.
2. An empty trace comes back as `[]`.
3. `find` on an unknown id returns `undefined`.
4. Saving the same request id twice throws, and the first record and trace stay unchanged.
5. Large payloads (100 KB of content) come back whole.
6. `metrics: null`, `error: null`, and `route: null` come back as `null`.

These tests run only against SQLite:

- A trace that fails part way (for example an event with an invalid node, rejected by `CHECK`)
  leaves no `requests` row behind (rollback).
- A file database reopened in a fresh temporary directory still returns the record. This covers
  restart (US2 scenario 7).
- The `CHECK` lists match `REQUEST_OUTCOMES`, `ROUTES`, `NODE_NAMES`, and the trace types (parity).

## Opening

```ts
function openRequestStore(env: NodeJS.ProcessEnv = process.env): SqliteRequestStore;
```

`openRequestStore` follows `openConversationStore`:

- It resolves the path with `resolveDbPath(env)` and creates the directory if needed.
- It runs `PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;` and then `REQUEST_SCHEMA`.
- It prepares every statement once.
- Any failure becomes a `StoreOpenError`.

`exec` only ever sees constant text, meaning the schema and `BEGIN IMMEDIATE`, `COMMIT`, and
`ROLLBACK`. Every value is bound through a prepared statement.

## Test doubles (`src/testing/`)

- `FakeRequestStore` keeps records in a `Map`. It copies on save and on find, so a test can't
  change the stored data by mistake.
- `FailingRequestStore` throws a named error from `save`. It is used for SC-006.
