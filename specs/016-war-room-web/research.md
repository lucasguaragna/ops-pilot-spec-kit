# Research: War Room Web

All unknowns from the Technical Context are resolved here. Each entry gives the decision, why it
was chosen, and what else was considered.

## R1. How the run pauses for approval

**Decision**: A tool-level approval gate with replay. `open_incident` and `resolve_incident` are
wrapped by `gateWriteTools(tools, gate)`. The gate holds the decisions already made for this chain
of approvals (`approved: key -> result`, `denied: key set`, where `key` is the tool name plus the
canonical JSON of its arguments). When the agent calls a write tool:

- key approved: return the stored result; the tool does not run again;
- key denied: return `Error: the engineer denied this action. Do not retry it.`;
- otherwise: record the call as the pending action on a run-scoped holder and abort the run
  through a run-scoped `AbortController` linked to the request signal.

After the run, the chat service checks the holder first. A pending action turns the outcome into
`awaiting_approval` (HTTP 202) whatever the strategy reported, with the partial trace kept.

On a decision (`POST /approvals/:id`), the service:

1. on approve, runs the held tool once with the held arguments through
   `definitions.ts` (`openIncidentDefinition.run` / `resolveIncidentDefinition.run`) and stores
   the result on the action;
2. re-runs the same chat message for the same conversation, with the gate seeded with every
   decision of the chain, and with a short note in the input that says what was approved and done
   (with its result) or denied.

The replayed run reaches the same write call and gets the stored result, or decides it no longer
needs it. A different write call (other arguments, or a second action in a plan) becomes a new
pending action that is linked to the previous one, so a plan with two writes produces two cards.

**Rationale**:

- It works the same for the three routes. ReAct uses `createAgent`; plan-execute calls tools from
  its own executor loop (`model.bindTools` and `toolsByName`); reflect wraps ReAct and can rerun
  it. A gate on the tool objects covers all three with no change to any strategy.
- It survives an API restart (a spec assumption): all state lives in a `pending_actions` row, so
  no in-memory graph has to wait for the decision.
- It stays inside the stack. `node:sqlite` only, no new dependency.
- The held tool runs exactly once with exactly the arguments the engineer saw (FR-017a), because
  the service runs it, not the replayed model.
- The abort reuses a path that already exists: every strategy already returns its partial trace
  when the signal aborts.

**Alternatives considered**:

- `humanInTheLoopMiddleware` from `langchain` (`interruptOn`, resume with
  `new Command({ resume: { decisions } })`). The docs say it needs a checkpointer and a
  `thread_id`, and they recommend a persistent checkpointer in production. Rejected for three
  reasons. It only covers `createAgent`, so ReAct only, not the plan-execute executor. It needs a
  persistent checkpointer: the official SQLite saver is built on `better-sqlite3`, which breaks the
  `node:sqlite`-only rule, and writing a custom `BaseCheckpointSaver` is a feature on its own. The
  agent is also nested inside the production graph's strategy node as a plain function call, so
  the interrupt would have to cross both graphs.
- LangGraph `interrupt()` in the outer graph with `MemorySaver`. Rejected: lost on restart, and
  the strategies would still need to pause mid-run.
- Ask for approval before the run, from the router. Rejected: the router cannot know the
  arguments before the agent picks them.

**Costs accepted**: a replay spends extra model calls, because the read tools run again. Read
tools are idempotent, so the extra calls are safe. The metrics of the decision request count
them, so they show up in `/stats`.

## R2. How the abort is told apart from a real failure

**Decision**: The holder is checked before the run outcome. If `holder.pending` is set, the
outcome is `awaiting_approval`, even if the strategy reported `error`, `iteration_limit`, or the
abort error. The gate only aborts its own run-scoped controller, never the request timeout's.

**Rationale**: `createAgent`'s tool node may turn a thrown tool error into a `ToolMessage` and keep
going. The abort stops the run whatever the tool node does with errors, and the holder is the one
source of truth.

**Update (implementation)**: the abort alone did not stop `createAgent`. LangGraph kept running the
agent's steps in the background, and the model calls received an internal signal that was never
aborted, so the model was called again after the pause. The gate now also throws LangGraph's
`GraphInterrupt`. The agent's tool node rethrows that error instead of feeding it back to the
model, which ends the loop, and plan-execute rethrows it because its signal is aborted. Tests in
`src/agents/approval-gate.test.ts` pin this: one model call for ReAct and no tool run for
plan-execute.

**Alternatives considered**: throw a plain custom error from the tool. Rejected because the tool node
turns it into an observation and keeps looping.

## R3. Trace and request records for approvals

**Decision**: Two new trace event types:

- `approval_request` `{ actionId, tool, args }`, appended by the gate, so it is tagged with the
  strategy node;
- `approval_decision` `{ actionId, decision: "approved" | "denied", result? }`, the first event of
  the decision request, tagged with node `context`.

Two new request outcomes: `awaiting_approval` (202) and the decision error outcomes
(`approval_pending`, `approval_not_found`, `approval_decided`, `approval_expired`).
`awaiting_approval` is not counted as an error in `/stats`; the other four are client errors and
are counted like `invalid_body` today.

**Rationale**: FR-017d requires the approval to be visible in the trace and in
`GET /requests/:id`. Reusing the existing `trace_events` table keeps one place for traces.

**Migration**: `trace_events.type` and `requests.outcome` have literal `CHECK` lists, and SQLite
cannot alter a `CHECK`. The store reads the table's SQL from `sqlite_master`. If it lacks the new
values, the store rebuilds the table in one transaction: create a new table, copy the rows, drop
the old one, rename. The rebuild is idempotent: once the new values are present, nothing happens.
This follows the existing `addMissingColumns` pattern. The CHECK-parity test covers the new lists.

## R4. CORS

**Decision**: A small middleware built on a pure function, with no `cors` dependency.
`corsDecision(origin, method, allowedOrigins)` returns the headers to set and whether this is a
preflight:

- `Access-Control-Allow-Origin: <origin>` only when the origin is in the list, plus `Vary: Origin`;
- preflight (`OPTIONS`): `204` with `Allow-Methods: GET, POST, OPTIONS`,
  `Allow-Headers: Content-Type`, and `Max-Age: 600`;
- every allowed reply: `Access-Control-Expose-Headers: X-Request-Id`.

The allowed origins come from `OPSPILOT_CORS_ORIGINS`, a comma-separated list parsed with zod
(each an `http(s)` origin with no path). The default is `http://localhost:5173`, the Vite dev
origin. A disallowed origin gets no CORS headers, so the browser blocks the reply. The server
still answers, because CORS is a browser rule, not authentication. No credentials (no cookies) are
used.

**Rationale**: The header logic is about 30 lines and pure, so it is easy to test with
`node:test` (principles IV and V). A dependency would add surface for no gain.

**Alternatives considered**: the `cors` package. It is fine, but adds a dependency and hides the
`Expose-Headers` detail. A Vite dev proxy is not enough, because the published page has no proxy
(User Story 5).

## R5. Web stack and layout

**Decision**: `web/` is its own package (`web/package.json`), with Vite, React, React DOM,
TypeScript `strict`, `@vitejs/plugin-react`, and `zod`. Versions are the current stable majors,
pinned exactly at install time. `vite.config.ts` sets `base: "/opspilot/"`. The dev server runs on
port 5173. The page is a single screen, so there is no router.

Layers inside `web/src/` mirror the API's MVC:

- `model/`: zod schemas of the API contract and pure functions: the thread reducer, the error
  mapping, the trace view model, settings validation, and the key of a pending action;
- `services/`: the API client (`fetch` injected) and settings storage (`Storage` injected; reads
  and writes wrapped in try/catch);
- `views/`: React components with no logic beyond wiring; one hook (`useWarRoom`) connects the
  reducer to the services.

**Rationale**: The user named the stack. Pure logic in `model/` keeps principle IV, and it can be
tested with the project's runner.

## R6. Web testing

**Decision**: The web's pure modules (`model/`, `services/` with fakes) are tested with
`node:test` via `tsx`, the same runner as the API, through `npm test --prefix web`. The root
`npm test` glob stays `src/**`. A root test, `src/http/web-contract.test.ts`, builds real API
replies (200, 202, every error) with the existing fakes and parses them with the web's schemas
from `web/src/model/api-schemas.ts`, so the two sides cannot drift. Components are checked through
the quickstart: a browser run plus an axe-core scan in light and dark themes (SC-007).

**Rationale**: The constitution sets `node:test` via `tsx` as the test runner. Adding Vitest and
jsdom just for components would bring a second runner. Keeping components thin leaves little in
them to unit-test.

**Alternatives considered**: Vitest with Testing Library. Rejected for now: it adds a second runner
and needs a constitution amendment.

## R7. Trace kinds the web does not know

**Decision**: The web's trace schema is a union. The first branch is the discriminated union of
known kinds; the second is a fallback `{ type: string, node: string }` with passthrough, rendered
as a generic step that shows its raw kind and JSON (FR-011). Unknown kinds only reach the
fallback; a known kind with a bad shape still fails validation (FR-006).

## R8. Connection check

**Decision**: `GET /stats?since=1m`, which is read-only and cheap. "Reachable" means a 200 whose
body parses as `StatsReply`. The other results map as follows:

| What happened | Message |
| --- | --- |
| Network error, no CORS headers, or an opaque failure | "Unreachable or blocked by the browser (check `OPSPILOT_CORS_ORIGINS`)" |
| A 200 that does not parse | "Not an OpsPilot API" |
| Any other status | "Answered HTTP N" |

`fetch` cannot tell a CORS block from a network error, so both share one message.

## R9. Pending action lifetime and blocking

**Decision**: The action expires 15 minutes after it is created, through a pure
`isExpired(action, now)` that uses `settings.clock`. Expiry is applied lazily, when the action is
read; there is no timer. While a conversation has a live pending action, a new `POST /chat` for it
returns `409 approval_pending` with the action id. An expired action does not block. If a decision
comes for an expired action, the action is marked `expired` and the reply is `410`.

## R10. Settings storage key and default address

**Decision**: The `localStorage` key is `opspilot.settings.v1`, holding `{ "apiUrl": string }`.
The default address is `import.meta.env.VITE_OPSPILOT_API_URL ?? "http://localhost:3000"`. The
value is validated with zod as an absolute `http:` or `https:` URL. A trailing `/` is trimmed. If
the stored value cannot be read or is invalid, the default is used.
