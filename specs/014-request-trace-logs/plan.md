# Implementation Plan: Request Trace and JSON Logs

**Branch**: `014-request-trace-logs` | **Date**: 2026-11-25 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/014-request-trace-logs/spec.md`

## Summary

Every `POST /chat` request gets a server-generated UUID. A middleware assigns it before the body is
parsed, sets the `X-Request-Id` header, and the controller adds the same id as `requestId` to every
body. Before the reply is sent, a pure `toRequestRecord` turns the validated reply into one request
record and its trace events. A `RequestStore` (SQLite, the same `OPSPILOT_DB` file) saves them in a
single transaction. `GET /requests/:id` returns the record with its trace in position order. A new
`src/obs/logger.ts` replaces the chat path's free-text `console` lines with one JSON line per
event, built by a pure `toLogLine` from an explicit allowlist of metadata fields. A failed save
only logs `request_store_failed`; the reply never changes.

## Technical Context

**Language/Version**: TypeScript ESM (`strict: true`) on Node.js 22.13+

**Primary Dependencies**: Express 5, zod 4, `node:sqlite` (`DatabaseSync`), `node:crypto`
(`randomUUID`). No new dependency.

**Storage**: SQLite. There are two new `STRICT` tables, `requests` and `trace_events`, in the
existing `OPSPILOT_DB` file. They are created idempotently and have `CHECK` constraints on the
closed fields.

**Testing**: `node:test` through `tsx`. The HTTP tests start the real app with fake strategies, a
`FakeRequestStore`, and a capturing or silent logger. The SQLite tests use `":memory:"`, plus one
reopen test in a fresh OS temp directory.

**Target Platform**: Node.js HTTP service. The MCP server and the CLIs are untouched.

**Project Type**: Web service (single project, `src/`).

**Performance Goals**: One synchronous transaction per request: one `requests` insert and N
`trace_events` inserts. This is negligible next to the model calls. No extra model call.

**Constraints**:

- Log lines hold metadata only (FR-014).
- The stored trace equals the reply's trace (SC-003).
- The save completes before `res.json` (FR-007), and a failed save never changes the reply
  (FR-008).
- MCP stdout stays protocol-only.

**Scale/Scope**: 1 new endpoint, 2 tables, about 12 new files (6 of them tests), and about 8
modified files.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
| --- | --- | --- |
| I. Layered MVC | Pass | The controllers (`chat-controller.ts`, new `request-controller.ts`) call the services (`chat-service.ts`, new `request-service.ts`). Those call the Model (`RequestStore`). The logger is an injected edge sink, not a layer. |
| II. Validated Boundaries | Pass | Every `/chat` body is parsed with the schemas extended with `requestId`. `:id` is parsed with `z.uuid()`. The `GET` reply is parsed with `RequestReply`. Stored rows are parsed with the domain `RequestRecord` schema. |
| III. Domain Errors at the Edge | Pass | `RequestNotFoundError` is a class in `domain/errors.ts`, mapped to 404 only in `request-controller.ts`. |
| IV. Pure Functions | Pass | `toRequestRecord`, `outcomeOf`, `routeOf`, `toLogLine`, `traceEventFields`, `summaryLogEvent`, and `learningLogEvent` are pure. The SQLite writes and the stdout writes stay in the store and the sink. |
| V. Tested and Green | Pass | Every new unit has a test ([quickstart.md](quickstart.md)). `npm run typecheck` and `npm test` gate done. |
| Persistence rules | Pass | The path comes from `OPSPILOT_DB` through `resolveDbPath`. Every statement is prepared, and `exec` only runs constant text. The schema is idempotent. `CHECK` constraints mirror the enums, and a parity test guards them. The store sits behind an interface. Tests use `":memory:"` or a temp directory. |
| Security | Pass | No `.env` read. Log lines exclude content, error messages, `userId`, and settings. The `GET` reply exposes nothing the chat reply did not already show. |
| Stack | Pass | No new dependency. |

Re-check after Phase 1: still passing.

## Project Structure

### Documentation (this feature)

```text
specs/014-request-trace-logs/
├── plan.md              # This file
├── research.md          # Phase 0: R1–R12 decisions
├── data-model.md        # Phase 1: context, outcome, record, trace event, SQL
├── quickstart.md        # Phase 1: automated and live validation
├── contracts/
│   ├── http-api.md      # X-Request-Id, requestId, GET /requests/:id
│   ├── log-lines.md     # LogEvent union, allowlist, order
│   └── request-store.md # RequestStore interface and guarantees
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── obs/
│   ├── logger.ts                     # NEW: LogEvent, toLogLine, traceEventFields, createLogger, stdoutLogger
│   └── logger.test.ts                # NEW
├── domain/
│   ├── errors.ts                     # RequestNotFoundError
│   └── schemas.ts                    # REQUEST_OUTCOMES, RequestOutcome, RequestRecord, StoredTraceEvent
├── store/
│   ├── request-store.ts              # NEW: RequestStore interface
│   ├── request-store-contract.ts     # NEW: shared contract
│   ├── sqlite-request-store.ts       # NEW: REQUEST_SCHEMA, SqliteRequestStore, openRequestStore
│   └── sqlite-request-store.test.ts  # NEW
├── http/
│   ├── request-context.ts            # NEW: middleware (id, start time, header, request_started)
│   ├── request-record.ts             # NEW: pure toRequestRecord, outcomeOf, routeOf
│   ├── request-record.test.ts        # NEW
│   ├── request-service.ts            # NEW: recordRequest (save + logs, never throws), findRequest
│   ├── request-controller.ts         # NEW: GET /requests/:id
│   ├── request-trace.test.ts         # NEW: end-to-end US1–US3 over HTTP
│   ├── schemas.ts                    # RequestIdField, ChatReplyWithId, ChatErrorReply, RequestReply, LookupErrorReply
│   ├── chat-controller.ts            # adds requestId, records, logs run_failed / request_failed
│   ├── chat-reply.ts                 # summaryLogEvent / learningLogEvent replace the *LogLine text builders
│   ├── chat-service.ts               # runChat(settings, request, context); logs through settings.logger
│   └── server.ts                     # settings: requests, logger, newRequestId, clock; routes; error handler records /chat
├── testing/
│   ├── fake-request-store.ts         # NEW: FakeRequestStore, FailingRequestStore
│   ├── fake-request-store.test.ts    # NEW: runs the contract
│   ├── capture-logger.ts             # NEW: silentLogger, captureLogger
│   └── test-server.ts                # settingsFor adds FakeRequestStore + silentLogger; getRequest helper
└── index.ts                          # openRequestStore(), stdoutLogger
README.md                             # documents X-Request-Id, GET /requests/:id, the log format
```

**Structure Decision**: Single project, current layout. `src/obs/` is a new folder for the logger,
as the input asked. Recording requests follows the conversation store pattern: an interface, a
shared contract, a SQLite implementation, and a fake.

## Phase 0: Research

See [research.md](research.md). No `NEEDS CLARIFICATION` was left. The key decisions:

- The id is assigned in a middleware before `express.json()`, so bad JSON still gets an id (R1).
- `requestId` is added at the controller edge, and `toHttpReply` stays untouched (R2).
- The record is derived from the validated reply body, so the stored trace equals the sent trace by
  construction (R3).
- The save is one `BEGIN IMMEDIATE` transaction in the store. The best-effort `try` is in the
  service (R5).
- The logger allowlist is an exhaustive `switch`, so a new trace type fails the type check until
  someone classifies its fields (R8).
- The trace lines are written at finish, from the stored trace (R9).

## Phase 1: Design

- [data-model.md](data-model.md): entities, the outcome mapping, the SQL schema, and the lifecycle.
- [contracts/http-api.md](contracts/http-api.md): wire changes and the new endpoint.
- [contracts/log-lines.md](contracts/log-lines.md): events, allowed fields, and order.
- [contracts/request-store.md](contracts/request-store.md): the store interface and its guarantees.
- [quickstart.md](quickstart.md): automated and live validation.

Order of work for `/speckit-tasks`. Each step ships with its test.

1. Foundations:
   - the domain `RequestOutcome`, `RequestRecord`, `StoredTraceEvent`, and `RequestNotFoundError`;
   - the logger (`toLogLine`, `traceEventFields`, `createLogger`);
   - the capture and silent loggers.
2. Store: the `RequestStore` interface, the contract, `FakeRequestStore`, `FailingRequestStore`,
   `SqliteRequestStore`, and `openRequestStore`.
3. US1:
   - `AppSettings` gains `requests`, `logger`, `newRequestId`, and `clock`;
   - the `requestContext` middleware;
   - `requestId` in the chat bodies and in the error handler's bodies;
   - `settingsFor` gets the defaults; the HTTP tests for the header and the body.
4. US2:
   - `toRequestRecord`;
   - `recordRequest` and `findRequest`;
   - the controller and the error handler record each request;
   - `GET /requests/:id`;
   - the end-to-end lookup, failure, and restart tests.
5. US3:
   - the `trace_event`, `request_finished`, `run_failed`, and `request_failed` lines;
   - `runChat` takes `context`;
   - the summary and learning events replace the text lines;
   - the captured-log tests (no content, id on every line).
6. Wiring and docs: `index.ts` opens the request store and passes `stdoutLogger`; README.

## Complexity Tracking

No constitution violations.
