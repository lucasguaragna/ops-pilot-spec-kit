---

description: "Task list for the request trace and JSON logs feature"
---

# Tasks: Request Trace and JSON Logs

**Input**: Design documents from `specs/014-request-trace-logs/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution principle V requires every piece of new logic to ship with a test.
Tests use `node:test` through `tsx` and live next to the code (`*.test.ts`). They never touch
`OPSPILOT_DB` or `data/`: stores use `":memory:"`, and the one reopen test uses a fresh OS temp
directory that it removes.

**Organization**: Tasks are grouped by user story, so each story can be built and tested on its
own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: The user story the task belongs to (US1, US2, US3)

## Path Conventions

Single project: `src/` at the repository root. Tests sit next to their module.

---

## Phase 1: Setup

**Purpose**: A green baseline on the feature branch.

- [X] T001 On branch `014-request-trace-logs`, run `npm run typecheck` and `npm test` and record that both are green before any change

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Domain types, the new error, the logger, and the settings every story uses.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T002 In `src/domain/schemas.ts`, add the request record schemas (data-model.md). It imports `ROUTES` and `ROUTE_SOURCES` from `src/domain/types.ts` (T003), never from `src/graph/`:
  - `REQUEST_OUTCOMES = ["completed", "iteration_limit", "invalid_body", "unknown_strategy", "conversation_not_found", "run_failed", "model_unavailable", "timeout", "internal"] as const`, `RequestOutcome = z.enum(REQUEST_OUTCOMES)` and its type;
  - `RecordMetrics`, a zod object with `llmCalls`, `latencyMs`, `historyMessages`, `recalledMemories`, `promptTokens` (non-negative integers), `modelUsed` (`string | null`), and `contextBreakdown` (`system`, `tools`, `history`, `memories`, `message`, `total`, non-negative integers), the same shape as the HTTP `MetricsSchema`;
  - `RequestRecord = z.object({...})` with these rules, quoted from data-model.md:
    - `requestId`: "UUID string", `z.uuid()`;
    - `conversationId`: "string | null", no foreign key;
    - `route`: "`Route` | null", `z.enum(ROUTES).nullable()`;
    - `routeSource`: "`RouteSource` | null", `z.enum(ROUTE_SOURCES).nullable()`, "null exactly when `route` is null" (add a `.refine`);
    - `outcome`: `RequestOutcome`;
    - `httpStatus`: "integer from 100 to 599";
    - `startedAt`: "ISO-8601 string" (`z.iso.datetime()`);
    - `durationMs`: "integer, 0 or more";
    - `error`: "`{ name, message }` | null";
    - `metrics`: "`Metrics` | null" (`RecordMetrics.nullable()`);
  - export the inferred `RequestRecord` type.
- [X] T003 [P] In `src/domain/types.ts`, add `export type StoredTraceEvent = NodeTraceEvent & { position: number }`, documented as "a trace event as stored: `position` is its index in the reply's trace". Also export `TRACE_EVENT_TYPES`, the readonly tuple of the 9 trace event types (`thought`, `action`, `observation`, `plan`, `critique`, `answer`, `summarize`, `route`, `fallback`), with a compile-time check that it covers `TraceEvent["type"]` exactly. Then give the domain the runtime lists that the record schema, the `CHECK` parity test, and the store need, so neither `src/domain/` nor `src/store/` imports from `src/graph/` (Principle I):
  - move `ROUTES` and `NODE_NAMES` from `src/graph/routing.ts` into `src/domain/types.ts`, unchanged (same values, same `as const satisfies readonly Route[]` and `readonly NodeName[]` checks);
  - in `src/graph/routing.ts`, re-export them with `export { ROUTES, NODE_NAMES } from "../domain/types.ts";`, so `routing.test.ts`, `src/http/schemas.ts`, and every other importer keep working untouched;
  - add `ROUTE_SOURCES = ["router", "override", "fallback"] as const satisfies readonly RouteSource[]`, with a compile-time check that it covers `RouteSource` exactly, like `TRACE_EVENT_TYPES`.
- [X] T004 [P] In `src/domain/errors.ts`, add `RequestNotFoundError extends Error` in the style of `ConversationNotFoundError`. It is not a `DomainError`, since the model never sees it:
  - `constructor(readonly requestId: string)`;
  - the message `` `Request not found: ${requestId}` ``;
  - `this.name = "RequestNotFoundError"`.
- [X] T005 [P] Add tests for T002 to T004 in `src/domain/request-record-schema.test.ts`:
  - a full record parses, and a record with `metrics: null`, `error: null`, and `route: null` parses;
  - `httpStatus: 99`, `durationMs: -1`, and an unknown `outcome` are rejected;
  - `route` set with `routeSource: null` is rejected, and so is the reverse;
  - a type-level check that `z.infer<typeof RecordMetrics>` equals the HTTP `Metrics` type from `src/http/schemas.ts`;
  - `RequestNotFoundError` keeps its `name` and `requestId`.
- [X] T006 [P] Write `src/obs/logger.test.ts` first. It covers [contracts/log-lines.md](contracts/log-lines.md):
  - `toLogLine(event, at)` returns one line with no `\n` that parses as one JSON object with `at` (the ISO string of `at`), `level`, `event`, and `requestId`;
  - for each event in the contract's table, the parsed line has exactly the common fields plus the allowed fields, and nothing else (`Object.keys` deep-equal);
  - `traceEventFields` covers all 9 types (iterate `TRACE_EVENT_TYPES`): `action` and `observation` give `{ tool }`, `plan` gives `{ steps: <count> }`, `critique` gives `{ approved }` plus `fix` when present, `summarize` gives `{ absorbed }`, `route` gives `{ route, source }`, `fallback` gives `{ from, to, error }`, and `thought` and `answer` give `{}`;
  - with events whose `content`, `args`, route `reason`, and plan step text hold the marker `"hunter2"`, no line contains `hunter2`;
  - `request_finished` has level `error` when `httpStatus >= 500`, and `info` otherwise;
  - `createLogger(sink, clock)` passes exactly one line to the sink per `log` call, stamped with the clock.
- [X] T007 Create `src/obs/logger.ts` to make T006 pass (research R8):
  - `LogEvent`, a discriminated union on `event` with one member per row of the contract table (`request_started`, `trace_event`, `request_finished`, `run_failed`, `request_failed`, `request_store_failed`, `summary_stored`, `summary_failed`, `learning_saved`, `learning_duplicate`, `learning_skipped`, `learning_failed`), each typed with only its allowed fields;
  - `traceEventFields(event: NodeTraceEvent): Record<string, string | number | boolean>`, an exhaustive `switch` on `event.type` that ends in an `assertNever`-style `never` check, so a new trace type fails `npm run typecheck`;
  - `toLogLine(event, at)`, pure: it computes `level` and builds the output field by field from the contract table, never by spreading the input event. Optional fields that are `undefined` are left out;
  - `interface Logger { log(event: LogEvent): void }`, `createLogger(sink, clock = () => new Date())`, and `stdoutLogger = createLogger((line) => process.stdout.write(line + "\n"))`.
- [X] T008 [P] Create `src/testing/capture-logger.ts` with `silentLogger: Logger`, which drops every line, and `captureLogger()`, which returns `{ logger, lines: string[], events(): Record<string, unknown>[] }`. `events()` parses each captured line. It uses a fixed clock so lines are deterministic.
- [X] T009 In `src/http/server.ts`, extend `AppSettings`:
  - `logger: Logger`, required, with the doc comment "Required, so production can never run without logs and tests stay silent";
  - `newRequestId?: () => string` (default `randomUUID` from `node:crypto`) and `clock?: () => Date` (default `() => new Date()`), both test seams resolved in `resolveSettings`.

  Then update the callers so the type check passes:
  - `settingsFor` in `src/testing/test-server.ts` defaults `logger: silentLogger`;
  - `serviceSettings` in `src/http/chat-service.test.ts` passes `logger: silentLogger`;
  - `src/index.ts` passes `logger: stdoutLogger`;
  - follow `npm run typecheck` for any other `AppSettings` literal.
- [X] T010 Run `npm run typecheck` and `npm test`; both must be green before story work starts.

**Checkpoint**: The domain types, the logger, and the settings exist. Behaviour is unchanged.

---

## Phase 3: User Story 1 - Every chat reply has an id the engineer can quote (Priority: P1) 🎯 MVP

**Goal**: Every `POST /chat` response, of any status, carries one server-generated UUID in the
`X-Request-Id` header and as `requestId` in the body.

**Independent Test**: Send one valid and one invalid request to `POST /chat`. Each response has an
`X-Request-Id` header, the body's `requestId` equals it, and the two ids differ.

### Tests for User Story 1

> Write these tests first and make sure they fail before the implementation.

- [X] T011 [P] [US1] Create `src/http/request-trace.test.ts`, the end-to-end suite for this feature. Add a `postChatRaw(baseUrl, body, headers?)` helper to `src/testing/test-server.ts` that returns `{ status, headers, json }`; a raw string body sends invalid JSON. Cover these cases with `startServer(settingsFor(...))`:
  - a 200 has a UUID `X-Request-Id` header, and `json.requestId` equals it;
  - a 400 `invalid_body` (missing `message`), a 422 `unknown_strategy`, and a 404 `conversation_not_found` each carry the header, with `requestId` equal to it;
  - two requests in the same conversation get different ids;
  - a client `X-Request-Id: client-id` is ignored: the reply id is a UUID other than `client-id`;
  - a body that is not JSON (`"{"`) gets the error handler's 400 with the header and a body `requestId`;
  - a strategy that throws a plain `Error` gets the 500 `internal` with the header and a body `requestId`;
  - a 502 `run_failed` (a strategy that returns a `RunError`), a 503 `model_unavailable` (a provider error, set up like the 503 case in `src/http/model-fallback.test.ts`), and a 504 `timeout` (a slow strategy with `timeoutMs: 50`, like `src/http/server.test.ts`) each carry the header, with `requestId` equal to it (US1 scenario 2);
  - with `newRequestId: () => FIXED_ID`, the header and the body both hold `FIXED_ID`.
- [X] T012 [P] [US1] In `src/http/schemas.test.ts`, test the new schemas from T013: `ChatReplyWithId` rejects a 200 body without `requestId` or with a non-UUID `requestId`; `ChatErrorReply` accepts every existing error body plus `requestId` and rejects one without it.

### Implementation for User Story 1

- [X] T013 [US1] In `src/http/schemas.ts`, add the schemas from [contracts/http-api.md](contracts/http-api.md): `RequestIdField = z.object({ requestId: z.uuid() })`, `ChatReplyWithId = ChatReply.extend(RequestIdField.shape)`, and `ChatErrorReply = ErrorReply.and(RequestIdField)`. Leave `ChatReply` and `ErrorReply` unchanged.
- [X] T014 [US1] Create `src/http/request-context.ts` (research R1):
  - `interface RequestContext { requestId: string; startedAt: Date }`;
  - `requestContext(settings: ResolvedSettings): RequestHandler`, which draws `settings.newRequestId()` and `settings.clock()`, calls `res.setHeader("X-Request-Id", requestId)`, stores the context in `res.locals.requestContext`, and calls `next()`. It never reads the request's `X-Request-Id` (FR-003);
  - `requestContextOf(res: Response): RequestContext | undefined`, a typed reader of `res.locals`.
- [X] T015 [US1] In `src/http/server.ts`, mount `app.use("/chat", requestContext(resolved))` before `app.use(express.json())`, so invalid JSON also gets an id. Turn `internalError` into `internalError(settings)`. When `requestContextOf(res)` is set, it adds `requestId` to its 400 and 500 bodies and validates them with `ChatErrorReply`. Without a context (a non-chat route), its bodies stay unchanged.
- [X] T016 [US1] In `src/http/chat-controller.ts`, add `requestId` from `requestContextOf(res)` to every body `postChat` sends (200, 400, 404, 422, 502, 503, 504) after `toHttpReply` or the other reply builders run. Validate a 200 with `ChatReplyWithId` and anything else with `ChatErrorReply`. Do not change `toHttpReply` or any other builder in `chat-reply.ts` (research R2).
- [X] T017 [US1] Fix the existing HTTP tests that compare whole bodies and now see the extra `requestId` field (`src/http/server.test.ts`, `src/http/model-fallback.test.ts`, `src/long-conversation.test.ts`, and any others `npm test` flags). Either drop `requestId` before `deepEqual`, or set `newRequestId` to a fixed id and expect it. Do not loosen any other assertion.
- [X] T018 [US1] Run `npm run typecheck` and `npm test`; T011 and T012 are green.

**Checkpoint**: Every `/chat` reply can be quoted by its id. This is the MVP.

---

## Phase 4: User Story 2 - The run is stored and can be looked up by its id (Priority: P2)

**Goal**: Each `/chat` request is stored, with its metrics and trace, in one transaction before
the reply is sent. `GET /requests/:id` returns the stored record and its trace in order. A failed
save never changes the reply.

**Independent Test**: With a fake strategy, send one chat request, take `requestId` from the reply,
call `GET /requests/:id`, and check that the metrics equal the reply's and that the trace without
`position` deep-equals `reply.trace`.

### Tests for User Story 2

> Write these tests first and make sure they fail before the implementation.

- [X] T019 [P] [US2] Create `src/store/request-store-contract.ts`, the shared contract `requestStoreContract(name, makeStore)` in the style of `conversation-store-contract.ts`. It covers guarantees 1 to 6 of [contracts/request-store.md](contracts/request-store.md):
  - a round trip, with each event equal to the input plus its `position`, in order;
  - an empty trace comes back as `[]`;
  - an unknown id gives `undefined`;
  - a duplicate id throws, and the first record and trace stay unchanged;
  - a 100 KB `content` comes back whole;
  - `metrics`, `error`, and `route` that are `null` come back as `null`.
- [X] T020 [P] [US2] Create `src/testing/fake-request-store.test.ts`, which runs `requestStoreContract` against `FakeRequestStore` and checks that `FailingRequestStore.save` throws its named error.
- [X] T021 [P] [US2] Create `src/store/sqlite-request-store.test.ts`:
  - it runs `requestStoreContract` against `new SqliteRequestStore(":memory:")`;
  - rollback: a trace whose second event has `node: "nope"` (cast through `unknown`) makes `save` throw, and `find` then returns `undefined`;
  - reopen: a file database in `fs.mkdtempSync(path.join(os.tmpdir(), "opspilot-"))` is saved to, closed, reopened through `openRequestStore({ OPSPILOT_DB: file })`, and still returns the record. The directory is removed in `after`;
  - `REQUEST_SCHEMA` can run twice on one database (idempotent);
  - parity: the `CHECK` lists parsed from `REQUEST_SCHEMA` equal `REQUEST_OUTCOMES`, `ROUTES`, `ROUTE_SOURCES`, `NODE_NAMES`, and `TRACE_EVENT_TYPES` (all imported from `src/domain/`), in the style of the `role` parity test in `sqlite-conversation-store.test.ts`.
- [X] T022 [P] [US2] Create `src/http/request-record.test.ts` for `toRequestRecord` (research R3, R4), with one case per row of the status table in [contracts/http-api.md](contracts/http-api.md):
  - 200 `completed` and 200 `iteration_limit`: `outcome` equals `stopReason`, `metrics` equals `body.metrics`, `error` is null, and the trace is the reply trace;
  - 400 `invalid_body`, 404 `conversation_not_found`, 422 `unknown_strategy`, and 504 `timeout`: `metrics` is null, `error` is null, and the trace is `[]`;
  - 502 `run_failed` and 503 `model_unavailable` with a `RunError`: `error` is `{ name, message }`, with partial metrics and trace when the body has them, and `null` and `[]` when it does not;
  - 500 `internal` with a thrown `TypeError`: `error.name` is `"TypeError"`;
  - `route` and `routeSource` come from the first `route` event, and are both null when there is none;
  - `durationMs` is the finish time minus `startedAt`, and `conversationId` is null when the body has none.
- [X] T023 [US2] Extend `src/http/request-trace.test.ts` with the lookup and failure cases from [quickstart.md](quickstart.md). Add a `getRequest(baseUrl, id)` helper to `src/testing/test-server.ts`.
  - After a 200, `GET /requests/:id` is 200. Its metrics equal the reply's, `outcome` is `"completed"`, and the trace with `position` removed deep-equals `reply.trace` (SC-003).
  - A 502 with a partial trace keeps that trace and `error.name`; a 504 has `trace: []`. A 422 and a 404 have `metrics: null`.
  - The bad-JSON 400 and the thrown 500 are stored, with outcomes `invalid_body` and `internal`.
  - An unknown UUID gives 404 `request_not_found` with its `requestId`, and `abc` gives 400 `invalid_params`.
  - With `requests: new FailingRequestStore()`, the 200, 400, and 502 replies have the same status, and the same body apart from `requestId`, as with a working store (SC-006). A lookup of that id gives 404.

### Implementation for User Story 2

- [X] T024 [P] [US2] Create `src/store/request-store.ts` with the `RequestStore` interface from [contracts/request-store.md](contracts/request-store.md), including its doc comments: `save(record: RequestRecord, trace: readonly NodeTraceEvent[]): void` and `find(requestId: string): (RequestRecord & { trace: StoredTraceEvent[] }) | undefined`.
- [X] T025 [P] [US2] Create `src/testing/fake-request-store.ts`:
  - `FakeRequestStore` keeps records in a `Map`, copies with `structuredClone` on save and on find, and throws on a duplicate id;
  - `FailingRequestStore` throws `new RequestStoreTestError()` (a named error class, `name = "RequestStoreTestError"`) from `save` and returns `undefined` from `find`.
- [X] T026 [US2] Create `src/store/sqlite-request-store.ts` (research R5, R6, R7):
  - export `REQUEST_SCHEMA` with the exact SQL of [data-model.md](data-model.md): two `STRICT` tables, `requests` and `trace_events`. It keeps `CHECK ((route IS NULL) = (route_source IS NULL))`, `CHECK ((error_name IS NULL) = (error_message IS NULL))`, `CHECK ((llm_calls IS NULL) = (context_breakdown IS NULL))`, `json_valid` on `context_breakdown` and `payload`, and `PRIMARY KEY (request_id, position)`;
  - `class SqliteRequestStore implements RequestStore` takes a path or a `DatabaseSync`, runs `PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;` and `REQUEST_SCHEMA`, and prepares every statement once;
  - `save` runs `BEGIN IMMEDIATE`, one `requests` insert, then one `trace_events` insert per event with `position` set to the index and `payload` set to `JSON.stringify` of the event without `node` and `type`, then `COMMIT`. On any throw it runs `ROLLBACK` and rethrows;
  - `find` reads the row and the events `ORDER BY position`, rebuilds each event as `{ position, node, type, ...JSON.parse(payload) }`, checks `node` and `type` against `NODE_NAMES` and `TRACE_EVENT_TYPES` from `src/domain/types.ts` (never from `src/graph/`), and parses the record with the domain `RequestRecord` schema;
  - `exec` only ever sees constant text; every value is bound;
  - `openRequestStore(env: NodeJS.ProcessEnv = process.env): SqliteRequestStore` resolves the path with `resolveDbPath(env)`, creates the directory, and wraps any failure in `StoreOpenError`, like `openConversationStore`. It also adds a `close()` method that the reopen test uses.
- [X] T027 [US2] Create `src/http/request-record.ts` with the pure functions `toRequestRecord(context: RequestContext, finishedAt: Date, reply: { status: number; body: ChatReplyWithId | ChatErrorReply }, failure?: { name: string; message: string }): { record: RequestRecord; trace: NodeTraceEvent[] }`, `outcomeOf(body)`, and `routeOf(trace)`. Set `error` only for `run_failed`, `model_unavailable`, and `internal` (research R4).
- [X] T028 [US2] In `src/http/server.ts`, add `requests: RequestStore` to `AppSettings`, required, with the doc comment "Required, so production can never fall back to a test double". `settingsFor` in `src/testing/test-server.ts` and `serviceSettings` in `src/http/chat-service.test.ts` default it to `new FakeRequestStore()`. `src/index.ts` passes `openRequestStore()`, and an open failure prints the existing startup error and exits, the same way as the conversation store.
- [X] T029 [US2] Create `src/http/request-service.ts`:
  - `recordRequest(settings, context, reply, failure?)` calls `toRequestRecord` with `settings.clock()` and then `settings.requests.save(record, trace)` inside a `try`. On a throw it logs `{ event: "request_store_failed", requestId, errorName: error.name }` and returns normally. It never throws (FR-008);
  - `findRequest(settings, requestId)` returns `settings.requests.find(requestId)` or throws `RequestNotFoundError`.
- [X] T030 [US2] Record every `/chat` request before the reply is sent (FR-007):
  - in `src/http/chat-controller.ts`, after the body is validated, call `recordRequest(settings, context, { status, body }, failure)` and then `res.status(status).json(body)`. `failure` is `failureOf(outcome)` for 502 and 503 and is otherwise absent;
  - in `internalError(settings)` in `src/http/server.ts`, when a request context is set, call `recordRequest` with the thrown error as the failure (500) or with none (bad-JSON 400), then send.
- [X] T031 [US2] In `src/http/schemas.ts`, add `RequestReply = RequestRecord.extend({ trace: z.array(z.object({ position: z.number().int().nonnegative() }).and(TraceEventSchema)) })` and `LookupErrorReply`, a discriminated union of `invalid_params` (with `issues`), `request_not_found` (with `requestId`), and `internal`. Add cases for both to `src/http/schemas.test.ts`.
- [X] T032 [US2] Create `src/http/request-controller.ts` with `getRequest(settings): RequestHandler` (research R11):
  - it parses `req.params` with `z.object({ id: z.uuid() })`. A failure gives 400 `{ error: "invalid_params", message: "The request id is invalid", issues: toIssues(...) }`;
  - it calls `findRequest` and sends the 200 parsed with `RequestReply`;
  - it translates `RequestNotFoundError` to 404 `{ error: "request_not_found", message: error.message, requestId }`. This is the only place that error is translated;
  - every error body is parsed with `LookupErrorReply`, and anything else goes to `next(error)`.

  Then mount `app.get("/requests/:id", getRequest(resolved))` in `src/http/server.ts`.
- [X] T033 [US2] Run `npm run typecheck` and `npm test`; T019 to T023 are green.

**Checkpoint**: A run can be inspected after the fact, including after a restart.

---

## Phase 5: User Story 3 - One JSON log line per event, without content (Priority: P3)

**Goal**: The chat path writes one JSON line per event through `settings.logger`: start, each trace
event, finish, and each failure. Every line carries the request id and holds metadata only. Every
free-text `console` line on the chat path is gone.

**Independent Test**: With `captureLogger()` and a fake strategy that calls one tool, send one chat
request. Every captured line parses as JSON and has the request id. The lines are
`request_started`, one `trace_event` per event, and `request_finished`, and none of them contains
the message, the answer, the tool args, or the tool result.

### Tests for User Story 3

> Write these tests first and make sure they fail before the implementation.

- [X] T034 [P] [US3] Extend `src/http/request-trace.test.ts` with `captureLogger()`:
  - a 200 whose trace has a route, an action, an observation, and an answer gives `request_started`, then `trace_event` with positions 0 to N-1 in order, then `request_finished`. Every line has the reply's `requestId`;
  - `request_finished` has `conversationId`, `outcome`, `httpStatus`, `durationMs`, `llmCalls`, `promptTokens`, `modelUsed`, and `traceEvents` equal to the trace length;
  - no captured line contains the message, the answer, the args, the tool result, or the route reason (each a unique marker string);
  - a 502 gives one `run_failed` line, before the trace lines, with `errorName` and `cause` and without the `RunError` message;
  - a thrown 500 gives one `request_failed` line with the class name, and a `request_finished` at level `error`;
  - with `FailingRequestStore`, one `request_store_failed` line comes before the trace lines;
  - a `GET /requests/:id` writes no log line.
- [X] T035 [P] [US3] In `src/http/chat-reply.test.ts`, replace the `learningLogLine` and `summaryLogLine` suites with `learningLogEvent` and `summaryLogEvent` suites. They keep every existing case, mapped to the events of [contracts/log-lines.md](contracts/log-lines.md). They assert that no event has a `message` field, an error text, or a `userId`, and that `no_learning` gives `undefined`.
- [X] T036 [P] [US3] In `src/http/chat-service.test.ts`, replace each `t.mock.method(console, ...)` used to read or silence summary and learning lines with `captureLogger()` passed through `serviceSettings`, and assert on its events, including `requestId`. Pass `const CONTEXT = { requestId: "00000000-0000-4000-8000-000000000000" }` as the third argument of every `runChat` call. Do the same for the console mocks in `src/http/model-fallback.test.ts`, `src/long-conversation.test.ts`, and `src/http/server.test.ts`.
- [X] T037 [P] [US3] Add a source test to `src/obs/logger.test.ts`. It reads every non-test `.ts` file under `src/http/` and asserts that none calls `console.` (FR-015). It also asserts that no file under `src/mcp/` imports `obs/logger` (research R12).

### Implementation for User Story 3

- [X] T038 [US3] In `src/http/request-context.ts`, log `{ event: "request_started", requestId, method: req.method, path: req.path }` through `settings.logger` once the context is set.
- [X] T039 [US3] In `src/http/request-service.ts`, after the save attempt, `recordRequest` logs one `trace_event` per stored event (`requestId`, `position`, `node`, `type`, plus `traceEventFields(event)`), then `request_finished` with the fields from the contract (research R9). The order is the one in the contract: `request_store_failed`, then the trace lines, then `request_finished`.
- [X] T040 [US3] In `src/http/chat-controller.ts`:
  - replace `console.error("Run failed: ...")` with `settings.logger.log({ event: "run_failed", requestId, errorName: failure.name, cause: failure.cause, httpStatus })`;
  - remove the `console.error("Memory recall failed: ...")` line before `EmbeddingError` is rethrown;
  - in `internalError(settings)` in `src/http/server.ts`, log `{ event: "request_failed", requestId, errorName }` for the 500 path when a context is set. This covers `EmbeddingError`.
- [X] T041 [US3] In `src/http/chat-reply.ts`, replace `LogLine`, `learningLogLine`, and `summaryLogLine` with the pure `learningLogEvent(requestId, timed, timeoutMs): LogEvent | undefined` and `summaryLogEvent(requestId, conversationId, step, timeoutMs): LogEvent | undefined`. They carry only the fields in the contract: no error message, no `userId`. `summary_failed` has level `info` for reason `empty` or `conflict`. Delete the `LogLine` type (research R10).
- [X] T042 [US3] In `src/http/chat-service.ts`, change the signature to `runChat(settings, request, context: { requestId: string })`. Pass `context.requestId` to `logLearning` and the summary step, and write their events with `settings.logger.log(...)` instead of `console[stream](line)`. Update the call in `src/http/chat-controller.ts` to pass `{ requestId }`.
- [X] T043 [US3] Run `npm run typecheck` and `npm test`; T034 to T037 are green, and the test output shows no log lines.

**Checkpoint**: All three stories work on their own and together.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T044 [P] Update `README.md`: the `X-Request-Id` header and the body `requestId`, the `GET /requests/:id` endpoint with its 200, 400, and 404 shapes, the two new tables, and the JSON log format, with one example line and the rule that logs never hold content.
- [X] T045 [P] Update `docs/openapi.yaml`: the `X-Request-Id` response header and the `requestId` property on every `/chat` response, plus the new `GET /requests/{id}` path with the `RequestReply` and `LookupErrorReply` schemas.
- [X] T046 Run the final gate: `npm run typecheck` and `npm test` are green, and `git status` shows no file under `data/` and no `.env`.
- [ ] T047 Optional, with the user's key: follow the live steps in [quickstart.md](quickstart.md), including the restart lookup (SC-002) and a `jq` check that every log line for the id parses.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: has no dependencies.
- **Foundational (Phase 2)**: depends on Setup and blocks every story.
- **US1 (Phase 3)**: depends on Foundational. This is the MVP.
- **US2 (Phase 4)**: depends on US1, because the record needs the request context (T014) and the body `requestId` (T016). The store tasks T019 to T021 and T024 to T026 depend only on Foundational and can start early.
- **US3 (Phase 5)**: depends on US2, because the trace and finish lines are written by `recordRequest` (T029).
- **Polish (Phase 6)**: depends on every story.

### Within Each Story

- Tests come first and must fail before the implementation.
- US1: T013, then T014, then T015 and T016, then T017.
- US2: T024 and T025 first, then T026. T027 comes before T029. T028 comes before T029 and T030. T031 comes before T032.
- US3: T041 comes before T042. T038, T039, and T040 can be done in any order after US2.

### Parallel Opportunities

- Phase 2: T003, T004, T006, and T008 can run in parallel. T002 needs T003 (it imports `ROUTES` and `ROUTE_SOURCES`). T005 needs T002 to T004. T007 needs T003 and T006. T009 needs T007 and T008.
- US1: T011 and T012 can run in parallel.
- US2: T019, T020, T021, and T022 can run in parallel, and so can T024 and T025.
- US3: T034, T035, T036, and T037 can run in parallel.
- Polish: T044 and T045 can run in parallel.
- `src/http/server.ts`, `src/http/chat-controller.ts`, and `src/http/request-trace.test.ts` are touched by every story, so merge edits to them in task order.

---

## Parallel Example: User Story 2

```bash
# Tests first, in parallel:
Task: "T019 shared contract in src/store/request-store-contract.ts"
Task: "T021 SQLite store tests in src/store/sqlite-request-store.test.ts"
Task: "T022 toRequestRecord tests in src/http/request-record.test.ts"

# Then the model layer, in parallel:
Task: "T024 RequestStore interface in src/store/request-store.ts"
Task: "T025 fakes in src/testing/fake-request-store.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Finish Phase 1 and Phase 2.
2. Finish Phase 3 (US1).
3. **Stop and validate**: T011 is green. Every reply can be quoted by its id. Nothing is stored or logged as JSON yet.

### Incremental Delivery

1. Setup and Foundational, then US1: every reply has an id (MVP).
2. Add US2: runs are stored and can be looked up.
3. Add US3: JSON log lines replace the free-text console lines.
4. Polish: README, OpenAPI, the final gate, and the live checks.

---

## Notes

- The stored trace comes from the validated reply body, never from `ChatOutcome`, so it cannot drift from what was sent (research R3).
- Log lines are built field by field from the allowlist. Never spread an event, error, or request into a log line.
- The full error message goes only to `requests.error_message`, never to a log line or a new reply field.
- `GET /requests/:id` gets no request id, no record, and no log lines.
- The MCP server, `arena`, `bench`, `seed`, and the startup lines stay as they are.
- Commit after each phase. Never commit `.env` or anything under `data/`.
