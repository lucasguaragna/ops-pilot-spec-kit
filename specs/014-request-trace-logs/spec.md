# Feature Specification: Request Trace and JSON Logs

**Feature Branch**: `014-request-trace-logs`

**Created**: 2026-11-25

**Status**: Draft

**Input**: User description: "Persisted trace + JSON logs: `/chat`: `requestId` in the body and in
the `X-Request-Id` header. SQLite: `requests` (metrics) and `trace_events` (node, payloads).
`src/obs/logger.ts`: one JSON line per event, metadata only. `GET /requests/:id`: the record plus
the ordered trace." The original Portuguese text is in `docs/prompts/0169-20261125-192358.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every chat reply has an id the engineer can quote (Priority: P1)

An on-call engineer sends a message to `POST /chat` and gets a reply, or a failure. Today nothing
names that one request: when an answer looks wrong or a run fails, the engineer can only describe
it ("the reply at 19:20 about the payments alert"). With this feature every `/chat` response
carries a request id, in the `X-Request-Id` header and as `requestId` in the body, so the engineer
can quote it to a teammate, find it in the logs, and look it up later.

**Why this priority**: The id is what ties the other three parts together (stored record, log
lines, lookup). It is useful alone, since a client can already show it and quote it.

**Independent Test**: Send one valid and one invalid request to `POST /chat` and check that each
response has an `X-Request-Id` header, that the body's `requestId` equals it, and that the two ids
differ.

**Acceptance Scenarios**:

1. **Given** a valid chat request, **When** the reply is 200, **Then** the `X-Request-Id` header
   holds a new request id and the body's `requestId` equals it.
2. **Given** a chat request that fails (400, 404, 422, 502, 503, or 504), **When** the reply is
   built, **Then** the header and the body's `requestId` hold the same request id.
3. **Given** two chat requests, even in the same conversation, **When** both reply, **Then** their
   request ids differ.
4. **Given** a client sends its own `X-Request-Id` header, **When** the reply is built, **Then** the
   server ignores it and returns an id it generated.

---

### User Story 2 - The run is stored and can be looked up by its id (Priority: P2)

The engineer, or the instructor in class, wants to see later what a past request did: which route
it took, how many model calls it made, how long it ran, which model answered, and the full trace
step by step. Today the trace exists only in the reply, so once the client discards it the run is
gone. With this feature each `/chat` request is stored as a request record with its metrics and
its trace events, and `GET /requests/:id` returns the record and its trace in the order the run
produced it.

**Why this priority**: This is the main value: a run that can be inspected after the fact, for
debugging and for class demos. It depends on User Story 1 for the id.

**Independent Test**: With a scripted fake model, send one chat request, take the `requestId`
from the reply, call `GET /requests/:id`, and check that the record's metrics equal the reply's
metrics and that the stored trace equals the reply's trace, event by event and in order.

**Acceptance Scenarios**:

1. **Given** a 200 chat reply, **When** the engineer calls `GET /requests/:id` with its
   `requestId`, **Then** the reply is 200 with the request record (id, conversation id, outcome,
   HTTP status, start time, duration, and the run's metrics) and the trace events in run order,
   each with its position, node, type, and full content.
2. **Given** a chat reply, **When** the engineer looks it up, **Then** the stored trace has the
   same events, in the same order and with the same content, as the reply's trace.
3. **Given** a chat request that failed after the run started (502, 503, or 504), **When** the
   engineer looks it up, **Then** the record holds the failure outcome, the error class name, and
   the trace and metrics collected up to the failure, when the run returned them.
4. **Given** a chat request that failed before a run started (400, 404, or 422), **When** the
   engineer looks it up, **Then** the record holds the outcome and status, no metrics, and an empty
   trace.
5. **Given** an id that no request has, **When** the engineer calls `GET /requests/:id`, **Then**
   the reply is 404 with `error: "request_not_found"`.
6. **Given** an id that is not a well-formed request id, **When** the engineer calls
   `GET /requests/:id`, **Then** the reply is 400 with `error: "invalid_params"`.
7. **Given** the app restarts, **When** the engineer looks up a request made before the restart,
   **Then** the record and its trace are still there.

---

### User Story 3 - One JSON log line per event, without content (Priority: P3)

The person running OpsPilot reads its logs to see what is happening in production: which requests
came in, which steps they went through, which tools ran, which model answered, how long it took,
and what failed. Today the logs are a few free-text lines, some of which carry provider error
text. With this feature the app writes one JSON line per event, each with the request id, and
only metadata: names, counts, durations, statuses, and class names, never the user's message, the
model's text, tool arguments, tool results, or provider error messages.

**Why this priority**: Logs help operators and are what a log tool reads, but the stored trace
(User Story 2) already answers the "what did this run do" question. Keeping content out of logs is
a privacy rule: logs are often shipped to other systems and kept longer than the database.

**Independent Test**: With a scripted fake model and a capturing log sink, send one chat request
that calls a tool, and check that every captured line parses as JSON, that each holds the
request id, that there is one line per trace event plus the request start and finish lines, and
that no line holds the message, the answer, the tool arguments, or the tool result.

**Acceptance Scenarios**:

1. **Given** a chat request, **When** it runs, **Then** the log has one line when the request
   starts, one line per trace event of the run, and one line when the request finishes, each a
   single JSON object with a timestamp, a level, an event name, and the request id.
2. **Given** a trace event, **When** its log line is written, **Then** the line holds the event's
   position, node, and type, plus only its metadata fields (the tool name for actions and
   observations, the route and its source for route events, the two model names and the error
   class name for fallback events, the step count for plans, the approval flag for critiques, the
   absorbed count for summaries), and never a text, argument, or result field.
3. **Given** a request finishes, **When** its finish line is written, **Then** the line holds the
   conversation id, outcome, HTTP status, duration, model calls, prompt tokens, model used, and the
   number of trace events.
4. **Given** a run fails, **When** its log line is written, **Then** the line holds the error class
   name and never the error message or the API key.
5. **Given** the tests run, **When** a request is served, **Then** no log line reaches the test
   output unless the test asks to capture it.

---

### Edge Cases

- Storing the request record or its trace fails (for example the database is locked): the chat
  reply is still sent with its request id, and an error log line names the failure by class name.
  A lookup of that id then returns 404. Observability never turns a good reply into a failure.
- The run hits the request timeout: the record has outcome `timeout`, status 504, and whatever trace
  the run returned before it was cut off, which may be empty.
- The body is not JSON at all: the reply is the existing 400, and it still carries a request id
  and a stored record with outcome `invalid_body`.
- An unexpected error becomes the last-resort 500 reply: the response still carries the
  `X-Request-Id` header and the body's `requestId`, and the record has outcome `internal` when it
  can be stored.
- A trace event holds a large payload (a long tool result or answer): it is stored whole, since the
  stored trace must equal the reply's trace. Logs are unaffected because they never hold content.
- A run produces no trace events (for example a failure in the first step): the record is stored
  with an empty trace, and the lookup returns an empty list, not an error.
- The learning reflector runs in the background after the reply: its work is not part of the
  request record or its trace. Its failures may log a JSON line with the request id, without
  content.
- The MCP server process writes its protocol on standard output: this feature does not add log
  lines to that process's standard output.
- Many requests share one conversation: each has its own record; nothing about the conversation
  itself changes.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST give every `POST /chat` request a new, unique request id generated by
  the server, before the body is validated.
- **FR-002**: Every `POST /chat` response, success or failure of any status, MUST carry the request
  id in the `X-Request-Id` header and as `requestId` in the JSON body; both MUST hold the same
  value.
- **FR-003**: The system MUST ignore any `X-Request-Id` header the client sends.
- **FR-004**: The system MUST store one request record for every `POST /chat` request, holding the
  request id, the conversation id when one is known, the route and the route source when the run
  chose one, the outcome (`completed`, `iteration_limit`, `invalid_body`, `unknown_strategy`,
  `conversation_not_found`, `run_failed`, `model_unavailable`, `timeout`, or `internal`), the HTTP
  status, the start time, the duration, the error class name and message when the run failed, and
  the run's metrics when the run returned them (model calls, latency, history messages, recalled
  memories, prompt tokens, model used, and the context breakdown).
- **FR-005**: The system MUST store the run's trace as trace events linked to the request record,
  one per event of the reply's trace, each with its position in the trace, its node, its type, and
  its full content (payload). The stored trace MUST equal the reply's trace: same events, same
  order, same content.
- **FR-006**: The request record and its trace events MUST be stored together: either all of them
  are stored or none is.
- **FR-007**: The record and its trace MUST be stored before the chat reply is sent, so a lookup
  made right after the reply finds it.
- **FR-008**: A failure to store the record or its trace MUST NOT change the chat reply, which is
  still sent with its request id; the failure MUST be logged by error class name.
- **FR-009**: Request records and trace events MUST be stored in the same database as the rest of
  OpsPilot's data and MUST survive a restart. Their closed fields (outcome, node, event type, route,
  route source) MUST be limited to the values the domain allows.
- **FR-010**: `GET /requests/:id` MUST return 200 with the request record and its trace events
  ordered by position. The reply MUST be validated against its schema at the HTTP boundary.
- **FR-011**: `GET /requests/:id` MUST return 400 with `error: "invalid_params"` when the id is not a
  well-formed request id, and 404 with `error: "request_not_found"` when no request has that id.
  The missing request MUST be a domain error class translated to the 404 only at the HTTP edge.
- **FR-012**: The system MUST write logs as one JSON object per line, one line per event: the
  request start, each trace event of the run, the request finish, and each failure (run failure,
  storage failure, background learning failure).
- **FR-013**: Every log line MUST hold a timestamp, a level, an event name, and the request id
  when the event belongs to a request.
- **FR-014**: Log lines MUST hold only metadata, chosen from an explicit list of allowed fields:
  ids, names (node, type, tool, route, route source, models, error class), counts, flags,
  durations, timestamps, and statuses. They MUST NOT hold the user's message, any model text
  (thoughts, plans, critiques, answers, summaries, route reasons), tool arguments, tool results,
  provider error messages, or setting values such as the API key.
- **FR-015**: The free-text log lines the chat path writes today MUST be replaced by JSON log lines
  that follow FR-013 and FR-014.
- **FR-016**: The log output MUST be swappable, so tests can capture lines or silence them, and the
  log line builder MUST be a pure function of the event it describes.
- **FR-017**: Storing requests and serving lookups MUST stay behind a store interface in the Model
  layer, so services and controllers never see the database directly.

### Key Entities

- **Request id**: A server-generated unique id naming one `POST /chat` request. Returned in the
  `X-Request-Id` header and the body's `requestId`, and used as the key of the request record and
  in every log line of that request.
- **Request record**: One stored entry per chat request. Holds the request id, the conversation id
  when known, the route and route source when chosen, the outcome, the HTTP status, the start time,
  the duration, the error class name and message on a failed run, and the run's metrics when the
  run returned them.
- **Trace event record**: One stored step of a request's trace. Belongs to one request record and
  holds its position in the trace, its node, its type, and its full content, exactly as the reply
  showed it.
- **Log line**: One JSON object written per event. Holds a timestamp, a level, an event name, the
  request id when the event belongs to a request, and only allowed metadata fields; never content.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of `POST /chat` responses carry a request id, and the header and body values
  match in every one.
- **SC-002**: 100% of request ids from successful stores resolve through `GET /requests/:id`
  immediately after the reply, including after an app restart.
- **SC-003**: For 100% of looked-up requests, the stored trace equals the trace the chat reply
  carried, event by event, in the same order.
- **SC-004**: 100% of log lines parse as a single JSON object, and 0 log lines hold the user's
  message, model text, tool arguments, tool results, provider error messages, or the API key.
- **SC-005**: An engineer given a request id can find every log line and the full trace of that
  request in under one minute, without reading the reply again.
- **SC-006**: A storage failure never changes a chat reply: in tests that make storage fail, 100%
  of replies keep their status and body.

## Assumptions

- The request id is a UUID generated by the server. Accepting a client-supplied id for end-to-end
  correlation is out of scope; it would need rules for format, uniqueness, and spoofing.
- `GET /requests/:id` has the same access as `POST /chat` (no authentication in this course
  project). The stored trace exposes nothing the chat reply did not already show.
- Stored records and trace events are kept with no automatic cleanup; retention and pruning are out
  of scope, like the conversation history today.
- Listing or searching requests (by conversation, time, or outcome) is out of scope; only the
  lookup by id is in scope.
- The user's message and the answer are not copied into the request record: the message lives in
  the conversation store and the answer is in the trace.
- Logs go to the HTTP app's standard output, at the levels `info` and `error`. Log shipping,
  rotation, and a log-level setting are out of scope.
- Metadata on a log line is enough for operations; the stored trace is the place for content.
- The request start line is written after the request id is assigned; on a 400 the start and
  finish lines carry no conversation id.
- Implementation hints from the input (tables `requests` and `trace_events`, the logger module at
  `src/obs/logger.ts`) are to be confirmed in the plan.
