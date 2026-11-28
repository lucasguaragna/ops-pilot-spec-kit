# Research: Request Trace and JSON Logs

No `NEEDS CLARIFICATION` was left in the Technical Context. Each entry below records a design choice
the spec left open.

## R1. Where the request id is assigned

**Decision**: A small middleware, `requestContext(settings)`, is mounted on `/chat` before
`express.json()`. It draws the id from `settings.newRequestId()` (default `randomUUID`), reads the
start time from `settings.clock()`, sets the `X-Request-Id` header at once, stores
`{ requestId, startedAt }` in `res.locals`, and writes the `request_started` log line.

**Rationale**: A body that is not JSON fails inside `express.json()` and never reaches the
controller; it goes straight to the error handler. The id has to exist before that point (FR-001).
Setting the header first means every later response carries it, including the last-resort 500
(FR-002). Nothing reads the client's `X-Request-Id`, so FR-003 needs no code, only a test.

**Alternatives considered**: Assigning the id in the controller misses the invalid-JSON 400.
Trusting a client id is out of scope (spec Assumptions).

## R2. Adding `requestId` to the body without touching `toHttpReply`

**Decision**: `toHttpReply` and the other reply builders stay unaware of request ids. The
controller adds `requestId` after the reply is built, and validates the result against
`ChatReply.extend({ requestId })` or `ErrorReply.and(RequestIdField)`. These schemas live in
`http/schemas.ts`. The error handler does the same for its 400 and 500 bodies.

**Rationale**: `toHttpReply` is pure and well tested, and the id is transport metadata, not part
of the run's outcome. Adding the id at the edge keeps every existing `chat-reply` test valid.

**Alternatives considered**: Threading the id through `ChatOutcome` would change about ten pure
functions for a value none of them uses.

## R3. Deriving the request record from the validated reply

**Decision**: A pure function, `toRequestRecord(context, reply, failure)` in
`http/request-record.ts`, builds the record from:

- the request context: the id, the start time, and the finish time;
- the reply status and the body, already parsed by its schema;
- the run's `RunError` when there is one (`failureOf`), or the thrown error in the error handler.

It derives the stored fields as follows:

- `outcome` is `body.stopReason` on a 200, and `body.error` otherwise. Together these are exactly
  the 9 outcomes in FR-004.
- `conversationId` comes from `body.conversationId` when the body has one.
- `route` and `routeSource` come from the first `route` event in the trace.
- `metrics` is `body.metrics`, or `null`.
- `trace` is `body.trace`, or `[]`.

**Rationale**: The stored trace and metrics come from the same object that is sent, so the record
cannot drift from the reply (FR-005, SC-003). It also needs no new plumbing through the graph.

**Alternatives considered**: Building the record from `ChatOutcome` would need a second mapping
that copies the logic of `toHttpReply`, and the two could disagree.

## R4. Which failures store an error

**Decision**: `errorName` and `errorMessage` are set only when an error object exists:

- the run's `RunError`, for `run_failed` and `model_unavailable`;
- the thrown error, for `internal`.

They are `null` for `timeout`, `invalid_body`, `unknown_strategy`, and `conversation_not_found`,
whose reply body already says what went wrong. The stored message is the full text. Only the
database holds it, never the logs.

**Rationale**: FR-004 asks for the error "when the run failed". The database replaces the old
free-text `console.error("Run failed: …: message")` line as the place to read the provider
message (FR-014, FR-015).

## R5. Atomic save and the storage-failure rule

**Decision**: `SqliteRequestStore.save(record, trace)` runs `BEGIN IMMEDIATE`, one insert into
`requests`, one insert into `trace_events` per event, then `COMMIT`. Any throw triggers
`ROLLBACK` and is rethrown. The service function `recordRequest` calls `save` inside a `try`.
On failure it logs `request_store_failed` with the error class name and returns normally, so the
controller sends the same reply (FR-006, FR-007, FR-008).

**Rationale**: `DatabaseSync` is synchronous, so the save completes before `res.json`. A lookup
made right after the reply always finds the record. The `try` sits in the service, because the
service is the layer that knows recording is best-effort; the store just reports the error.

**Alternatives considered**:

- Saving after `res.json` breaks FR-007.
- Background tracking, as the learning step does, would let a lookup race the write.

## R6. Table shape

**Decision**: Two `STRICT` tables in the existing database file, created idempotently.

- `requests` has one row per request:
  - scalar metrics as nullable columns;
  - the context breakdown as JSON text with a `CHECK (json_valid(...))`;
  - `CHECK` constraints on `outcome`, `route`, and `route_source`.
- `trace_events` has the primary key `(request_id, position)`:
  - `node` and `type` are columns with `CHECK` constraints;
  - the remaining fields of the event are a JSON `payload`.

`requests.conversation_id` has no foreign key: a `conversation_not_found` request names a
conversation that does not exist. See [data-model.md](data-model.md).

**Rationale**:

- The scalar columns make later questions ("which requests used the fallback model") a plain
  `WHERE`.
- One JSON payload per event matches the 9 event shapes without 9 sets of columns.
- The `CHECK` lists are literal text on purpose. A parity test keeps them in step with
  `NODE_NAMES`, `ROUTES`, and the outcome list, like the `role` check in the conversation schema.

**Alternatives considered**:

- One JSON blob for the whole trace makes events impossible to filter by node or type.
- One column per event field is mostly `NULL` and has to change with every new event type.

## R7. Validation of stored rows

**Decision**: The store parses each `requests` row with a domain zod schema, `RequestRecord`, in
`domain/schemas.ts`. It parses each `trace_events` row into `{ position, node, type, ...payload }`,
with `node` and `type` checked against their enums. The full `TraceEventSchema` check happens once,
when the `GET /requests/:id` reply is parsed at the HTTP boundary (FR-010).

**Rationale**: `TraceEventSchema` lives in `http/schemas.ts`. The store is in the Model layer, so
importing it there would point a dependency upwards.

## R8. Logger shape

**Decision**: `src/obs/logger.ts` exports:

- `LogEvent`, a discriminated union of every event the app logs.
- `toLogLine(event, at)`, a pure function. It picks the allowed fields of the event (FR-014) and
  returns `JSON.stringify({ at, level, event, ...fields })`.
- `traceEventFields(event)`, a pure function with an exhaustive `switch` over the trace event types.
  It returns only the metadata fields of an event.
- `Logger`, an interface with `log(event)`, and `createLogger(sink, clock)`.
- `stdoutLogger`, whose sink is `process.stdout.write(line + "\n")`.

Test helpers (`silentLogger`, `captureLogger()`) live in `src/testing/`. `AppSettings.logger` is
required, like `conversations`, so the tests stay silent through `settingsFor` (US3 scenario 5) and
production never runs without logs.

**Rationale**:

- The exhaustive `switch` makes the allowlist a compile-time rule: a new trace event type fails
  `npm run typecheck` until someone decides which of its fields are metadata.
- Keeping `toLogLine` pure makes FR-016 testable without capturing stdout.

**Alternatives considered**:

- A denylist (strip `content`, `args`, `reason`) leaks any field it forgets.
- `console.log(JSON.stringify(...))` can't be swapped or silenced per test.

## R9. When trace event lines are written

**Decision**: The trace lines are written at the end of the request, from the stored trace, in
position order and just before `request_finished`. Each line carries its `position`.

**Rationale**: The node tags and the final order exist only after the graph's `finalizeTrace`.
Streaming the lines from inside the graph would need a logger in every node, for no gain in a
synchronous request. Writing them from the same trace keeps the log and the stored trace consistent
(US3 scenario 1).

## R10. Log lines inside `runChat`

**Decision**: `runChat(settings, request, context)` gains a `context: { requestId }` argument, so
the summarization and learning lines carry the request id. `summaryLogLine` and `learningLogLine`
in `chat-reply.ts` become `summaryLogEvent` and `learningLogEvent`. Both stay pure and now return a
`LogEvent | undefined` with no error message, only `errorName`. The `LogLine { stream, line }`
type is removed.

The learning event carries no `userId`, only the memory id. The request id is enough to correlate
it, and a user id may name a person.

**Rationale**: FR-012 lists background learning failures. FR-014 forbids the error text that both
helpers print today.

## R11. Lookup endpoint

**Decision**: `GET /requests/:id`:

- validates `:id` with `z.uuid()`; a malformed id is a 400 `invalid_params`;
- calls the service `findRequest(settings, id)`, which throws `RequestNotFoundError` when the store
  returns `undefined`;
- translates that error to a 404 `request_not_found` in `request-controller.ts`.

The reply is parsed with `RequestReply` (FR-010, FR-011). The endpoint is not a chat request, so it
gets no request id, no record, and no log lines.

## R12. What stays out

- **The MCP server**: `src/mcp/` never imports the HTTP logger, so its stdout stays protocol-only.
- **`arena`, `bench`, `seed`, and the startup lines in `index.ts`**: they are CLI output, not chat
  path logs, so FR-015 does not cover them. The startup line stays plain text.
- **New dependencies**: there are none. `randomUUID`, `node:sqlite`, and `JSON` cover everything.
