---

description: "Task list for the war room web feature"
---

# Tasks: War Room Web

**Input**: Design documents from `specs/016-war-room-web/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution principle V requires every piece of new logic to ship with a
test. Both packages use `node:test` through `tsx`, with tests next to the code (`*.test.ts`). API
tests never touch `OPSPILOT_DB` or `data/`: stores use `":memory:"`, and the migration test uses a
fresh OS temp directory that it removes. Web tests cover only pure modules and services with
injected `fetch` and `Storage`; components are checked through [quickstart.md](quickstart.md).

**Organization**: Tasks are grouped by user story, so each story can be built and tested on its
own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: The user story the task belongs to (US1 to US5)

## Path Conventions

- API: `src/` at the repository root; tests next to their module.
- Web: `web/src/` (`model/`, `services/`, `views/`, `styles/`); tests next to their module.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Create the `web/` package so it builds under `/opspilot/`.

- [ ] T001 Create `web/package.json` (private, `"type": "module"`) with scripts `dev` (`vite --port 5173`), `build` (`tsc --noEmit && vite build`), `preview`, `test` (`node --import tsx --test "src/**/*.test.ts"`) and `typecheck` (`tsc --noEmit`). Install `react`, `react-dom`, `zod` and dev deps `vite`, `@vitejs/plugin-react`, `typescript`, `tsx`, `@types/react`, `@types/react-dom`, all pinned to exact current stable versions (check with `npm view <pkg> version`).
- [ ] T002 [P] Create `web/tsconfig.json` with `strict: true`, `module`/`moduleResolution` `"bundler"`, `jsx: "react-jsx"`, `allowImportingTsExtensions: true`, `noEmit: true`, `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `include: ["src", "vite.config.ts"]`.
- [ ] T003 [P] Create `web/vite.config.ts` with `plugins: [react()]`, `base: "/opspilot/"` and `server.port: 5173`, plus `web/src/vite-env.d.ts` that declares `VITE_OPSPILOT_API_URL?: string` on `ImportMetaEnv`.
- [ ] T004 [P] Create `web/index.html` (`lang="en"`, viewport meta, `<title>OpsPilot War Room</title>`, `<div id="root">`, `<script type="module" src="/src/main.tsx">`) and `web/src/main.tsx`, which renders a placeholder `<App />` from `web/src/views/App.tsx` into `#root` with `StrictMode`.
- [ ] T005 [P] Create `web/src/styles/tokens.css` per `.claude/rules/design.md`:
  - spacing `--space-1: 4px` … `--space-12: 48px`;
  - type scale `12/14/16/20/24/32`;
  - `--radius-sm`, `--radius-md`, `--shadow-1`;
  - semantic colors `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-accent`, `--color-critical`, `--color-warning`, `--color-ok`, redefined under `@media (prefers-color-scheme: dark)` with `:root:not([data-theme="light"])`, and again under `:root[data-theme="dark"]`.

  Also create `web/src/styles/app.css` with a `body` background, `:focus-visible` outline, and a `prefers-reduced-motion` rule, and import both in `main.tsx`.
- [ ] T006 [P] Add `web/node_modules/` and `web/dist/` to the root `.gitignore`.

**Checkpoint**: `npm run build --prefix web` succeeds and `web/dist/index.html` references `/opspilot/assets/…`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: What every story needs: the web's copy of the API contract, settings parsing (the API
client needs an address), and CORS (the browser on `:5173` cannot reach `:3000` without it).

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T007 [P] Create `web/src/model/api-schemas.ts`: zod mirrors of `ChatRequest` (`message`, optional `conversationId`), `ChatReplyWithId`, `MetricsSchema` (with `contextBreakdown`), `ChatErrorReply`, and the trace event union of `src/http/schemas.ts`. The trace schema is `z.union([KnownTraceEvent, UnknownTraceEvent])`, where `UnknownTraceEvent` is `z.object({ type: z.string(), node: z.string() }).passthrough()` refined to reject the known type names (research R7). Export inferred types. Do not import anything from the root `src/`.
- [ ] T008 [P] Create `web/src/model/settings.ts`:
  - `DEFAULT_API_URL` (`import.meta.env.VITE_OPSPILOT_API_URL ?? "http://localhost:3000"`, read through a `defaultApiUrl(env)` parameter so tests stay pure);
  - `parseApiUrl(input)`: an absolute `http:`/`https:` URL, trailing `/` trimmed, returning `{ ok: true, value } | { ok: false, reason }` with a plain-language reason;
  - `parseSettings(raw)` → `{ apiUrl }`, falling back to the default on any failure.

  Tests in `web/src/model/settings.test.ts` cover valid URLs, `ftp:`, a relative path, an empty string, a trailing slash, and an invalid stored JSON.
- [ ] T009 [P] Create `web/src/services/settings-storage.ts` with `loadSettings(storage)` and `saveSettings(storage, settings)` under key `"opspilot.settings.v1"`, every access wrapped in try/catch (a throwing `Storage` gives the default and never throws). Tests in `web/src/services/settings-storage.test.ts` use a fake `Storage` and a throwing one.
- [ ] T010 [P] Create `src/http/cors.ts`:
  - pure `corsDecision({ origin, method }, allowedOrigins)` → `{ headers: Record<string, string>, preflight: boolean }`, per research R4. An allowed origin gets `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, and `Access-Control-Expose-Headers: X-Request-Id`. An allowed `OPTIONS` also gets `Allow-Methods: GET, POST, OPTIONS`, `Allow-Headers: Content-Type`, `Max-Age: 600`, and `preflight: true`. A missing or disallowed origin gets no headers.
  - pure `parseCorsOrigins(raw)` with zod: comma-separated, trimmed, each an `http(s)://host[:port]` with no path; `undefined` or empty gives `["http://localhost:5173"]`.
  - `corsMiddleware(allowed)`, which sets the headers and ends preflights with `204`.

  Tests in `src/http/cors.test.ts`.
- [ ] T011 Wire CORS:
  - add `corsOrigins?: readonly string[]` to `AppSettings` in `src/http/server.ts` (default `["http://localhost:5173"]` in `resolveSettings`);
  - `app.use(corsMiddleware(resolved.corsOrigins))` before every route, including the `/chat` request context;
  - in `src/index.ts`, parse `OPSPILOT_CORS_ORIGINS` with `parseCorsOrigins`. On failure print `Invalid setting: OPSPILOT_CORS_ORIGINS must be a comma-separated list of http(s) origins` (never the value) and exit 1.

  Extend `src/http/server.test.ts`: a preflight from an allowed origin gives 204 with the headers; a disallowed origin gives no `Access-Control-*` headers; a `POST /chat` from an allowed origin exposes `X-Request-Id`.
- [ ] T012 Create `web/src/services/api-client.ts` with `createApiClient({ baseUrl, fetch })`, whose `postChat(body)` returns a discriminated `{ kind: "ok", status, body } | { kind: "http_error", status, body } | { kind: "network" } | { kind: "invalid_reply", status }`. Each body is parsed with the schemas of T007, and a non-matching body gives `invalid_reply` (FR-006). Tests in `web/src/services/api-client.test.ts` use a fake `fetch`: 200, 4xx/5xx with a valid error body, a rejected fetch, and a 200 with a bad body.

**Checkpoint**: `npm test` and `npm test --prefix web` are green; a browser on `:5173` can call `:3000`.

---

## Phase 3: User Story 1 - Talk to the copilot from a browser (Priority: P1) 🎯 MVP

**Goal**: Send messages to `POST /chat` and show replies in a thread that continues the conversation.

**Independent Test**: Run quickstart §4, steps 1 and 6: an empty state with examples; a message gets an answer; a follow-up continues the same conversation; with the API down, the turn shows an error with Retry.

- [ ] T013 [P] [US1] Create `web/src/model/errors.ts` with `toUiError(result)`. It maps every `ChatErrorReply.error` (`invalid_body`, `unknown_strategy`, `run_failed`, `model_unavailable`, `timeout`, `conversation_not_found`, `internal`) and the `network` and `invalid_reply` kinds to `{ title, detail, retryable }` in plain language, never including raw bodies (FR-007). `timeout`, `model_unavailable`, `run_failed`, `internal`, and `network` are retryable; `invalid_body` and `unknown_strategy` are not. Tests in `web/src/model/errors.test.ts` cover every case.
- [ ] T014 [P] [US1] Create `web/src/model/thread.ts`, the pure reducer `threadReducer(state, action)` over `Thread = { conversationId: string | null; turns: Turn[]; pendingActionId: string | null }`, with `Turn.state` kinds `sending | answered | gave_up | failed` (the `awaiting` kind comes in US3). Actions: `send { id, message }`, `replyReceived { turnId, result }`, `retry { turnId }`, `newConversation`, `apiUrlChanged`.
  - `send` is ignored while any turn is `sending` or `pendingActionId` is set (FR-003, FR-016);
  - a 200 with `stopReason: "completed"` → `answered`; with `"iteration_limit"` → `gave_up` (FR-004);
  - errors → `failed` with `toUiError`, keeping `trace` when the error body has one;
  - a `conversation_not_found` error sets `conversationId` to `null`;
  - `newConversation` and `apiUrlChanged` reset the thread (FR-002, FR-022);
  - the first 200 stores `conversationId`.

  Tests in `web/src/model/thread.test.ts`.
- [ ] T015 [US1] Create `web/src/views/use-war-room.ts`, a hook that holds `useReducer(threadReducer)`, the loaded settings, and an API client built from `settings.apiUrl` with `window.fetch`. It exposes `send(message)`, `retry(turnId)`, and `newConversation()`. A double-click sends once, because the reducer ignores `send` while one is in flight.
- [ ] T016 [P] [US1] Create `web/src/views/EmptyState.tsx`: says what the copilot can do and shows 3 example buttons ("What is firing right now?", "Which alert is the oldest?", "List open incidents") that call `send`.
- [ ] T017 [P] [US1] Create `web/src/views/Composer.tsx`: a labelled `<textarea>` (Enter sends, Shift+Enter adds a new line) and a Send button. It is disabled while sending, or while `pendingActionId` is set, and then shows the reason as text (FR-016).
- [ ] T018 [P] [US1] Create `web/src/views/Turn.tsx`, which renders the engineer bubble plus one of:
  - a skeleton for `sending`, shown only after 300 ms;
  - the answer for `answered`;
  - a "The copilot stopped before answering" notice for `gave_up`;
  - for `failed`, an error block with title and detail, plus a Retry button when `retryable`.

  Long text wraps, and nothing scrolls sideways.
- [ ] T019 [US1] Create `web/src/views/Thread.tsx` (`<main>` with `role="log"` and `aria-live="polite"`, showing `EmptyState` when there are no turns) and fill in `web/src/views/App.tsx`: a header with the `h1` "OpsPilot War Room" and a "New conversation" button, `Thread`, and `Composer`, all wired to `use-war-room`. Style with tokens only (FR-030), and keep the layout usable at 360 px wide.
- [ ] T020 [US1] Create `src/http/web-contract.test.ts`. Using the existing fakes from `src/http/server.test.ts` and `src/testing/`, it drives `createApp` to produce a 200 reply and each `/chat` error reply, then asserts that every body parses with the schemas from `web/src/model/api-schemas.ts`. This is the only root test that imports from `web/`.

**Checkpoint**: The MVP works end to end in the browser against a local API.

---

## Phase 4: User Story 2 - See how the copilot reasoned (Priority: P1)

**Goal**: A "see reasoning" disclosure under each answer, and under each failed turn that has a trace, rendering every typed trace event and the run metrics.

**Independent Test**: Run quickstart §4, step 2. Send a message that calls a tool, open "see reasoning", and check that every step appears in order with its kind, node, and readable args and results.

- [ ] T021 [P] [US2] Create `web/src/model/trace-view.ts`:
  - pure `toTraceSteps(trace)` → `TraceStep[]` (`{ kind, node, label, summary, body?, collapsed }`), with labels per [contracts/web-ui.md](contracts/web-ui.md) for `route`, `plan`, `thought`, `action`, `observation`, `critique` (approved or rejected plus `fix`), `answer`, `summarize`, and `fallback` (from → to, error class);
  - `body` text over 400 characters starts collapsed (FR-012); action `args` are pretty JSON;
  - unknown kinds → `{ kind: "unknown", label: "Step (<rawType>)", body: <raw JSON> }` (FR-011);
  - pure `metricsSummary(metrics)` gives model used, model calls, duration, and prompt and completion tokens, with `"not reported"` for `null` (FR-010).

  Tests in `web/src/model/trace-view.test.ts` cover every kind, the collapse threshold, an unknown kind, and null tokens.
- [ ] T022 [US2] Create `web/src/views/TraceView.tsx`, a disclosure ("See reasoning", closed by default, `aria-expanded`, FR-008) holding the metrics line and an ordered list of steps. Each step shows a kind badge (text + icon + color, never color alone), the node as secondary text, and a collapsible body with a "Show more" button. Use monospace for JSON, IDs, and timestamps.
- [ ] T023 [US2] Render `TraceView` in `web/src/views/Turn.tsx` for `answered`, `gave_up`, and for `failed` turns with a trace (acceptance scenario 5). When closed, it takes no space beyond the toggle.

**Checkpoint**: US1 and US2 both work; the trace of every reply is inspectable.

---

## Phase 5: User Story 3 - Approve or deny a risky action (Priority: P2)

**Goal**: The API holds `open_incident` and `resolve_incident` for approval (202) and resumes on a decision; the war room shows an approve/deny card.

**Independent Test**: Run quickstart §2 (curl) and §4, steps 3 and 4. Resolving an incident gives a card; Approve resolves it and the answer follows; Deny leaves it open; read-only questions get no card.

### API domain and storage

- [ ] T024 [P] [US3] In `src/domain/types.ts`, add trace events `{ type: "approval_request"; actionId: string; tool: "open_incident" | "resolve_incident"; args: Record<string, unknown> }` and `{ type: "approval_decision"; actionId: string; decision: "approved" | "denied"; result?: string }`, append both to `TRACE_EVENT_TYPES`, and add `WRITE_TOOLS = ["open_incident", "resolve_incident"] as const`. Add both to `TraceEventSchema` in `src/http/schemas.ts`.
- [ ] T025 [P] [US3] In `src/domain/schemas.ts`, add `awaiting_approval`, `approval_pending`, `approval_not_found`, `approval_decided`, and `approval_expired` to `REQUEST_OUTCOMES`. Add a `PendingAction` zod schema with fields `actionId` (uuid), `conversationId`, `requestId`, `previousActionId` (nullable), `message`, `strategy` (nullable), `userId` (nullable), `tool` (enum `WRITE_TOOLS`), `args` (record), `state` (`"pending" | "approved" | "denied" | "expired"`), `result` (nullable; present iff `state === "approved"`), `createdAt`, and `decidedAt` (nullable; null iff `state === "pending"`). Update `src/domain/schemas.test.ts`.
- [ ] T026 [P] [US3] In `src/domain/errors.ts`, add `ApprovalPendingError(conversationId, actionId)`, `ApprovalNotFoundError(actionId)`, `ApprovalDecidedError(actionId, state)`, and `ApprovalExpiredError(actionId)`, following the existing error class style.
- [ ] T027 [US3] Create `src/domain/approval.ts` with pure functions, and tests in `src/domain/approval.test.ts` covering every transition and the 15-minute boundary (14:59 vs 15:00):
  - `APPROVAL_TTL_MS = 15 * 60_000`;
  - `isExpired(action, now)`: `now - createdAt >= 15 min` and `state === "pending"`;
  - `decide(action, decision, now)` → `{ kind: "approve" | "deny", action }` or throws `ApprovalExpiredError` (marking the action `expired`) or `ApprovalDecidedError`, per the transition table in [data-model.md](data-model.md);
  - `chainDecisions(actions)`, which walks `previousActionId` and returns `{ approved: Map<key, result>, denied: Set<key> }`.
- [ ] T028 [P] [US3] Create `src/store/pending-action-store.ts`, the `PendingActionStore` interface with `create`, `get(actionId)`, `livePendingFor(conversationId, now)`, `markDecided(actionId, state, result, decidedAt)`, `chainOf(actionId)`, and `close`. Also add an in-memory implementation for tests next to `src/store/in-memory-store.ts`.
- [ ] T029 [US3] Create `src/store/sqlite-pending-action-store.ts` with `openPendingActionStore(env)`, using `OPSPILOT_DB` like the other stores. Its constant `PENDING_ACTION_SCHEMA` creates `pending_actions`:
  - columns per [data-model.md](data-model.md), with `CHECK (tool IN ('open_incident', 'resolve_incident'))`, `CHECK (state IN ('pending', 'approved', 'denied', 'expired'))`, `CHECK (json_valid(args))`, `CHECK ((state = 'approved') = (result IS NOT NULL))`, and `CHECK ((state = 'pending') = (decided_at IS NULL))`;
  - index `pending_actions(conversation_id, state)`, `STRICT`;
  - prepared statements only; rows parsed with `PendingAction`.

  Add a shared contract test, `src/store/pending-action-store-contract.ts`, run against both implementations on `":memory:"`.
- [ ] T030 [US3] In `src/store/sqlite-request-store.ts`, add the new outcomes to the `requests.outcome` CHECK list and `'approval_request', 'approval_decision'` to the `trace_events.type` CHECK list. Add `rebuildStaleChecks()`, run on open: read the table SQL from `sqlite_master`; if it lacks the new values, rebuild the table in one `BEGIN IMMEDIATE` transaction (create the new table, copy the rows, drop the old one, rename, recreate the index). Do `trace_events` before `requests`, because of the FK. Tests:
  - the existing CHECK-parity test now covers the new lists;
  - a test creates an old-schema file in a fresh OS temp dir, opens it twice, checks the rows are kept and the second open changes nothing, then removes the dir.
- [ ] T031 [US3] In `src/http/request-record.ts`, map a 202 to outcome `awaiting_approval` and the new error bodies to their outcomes. In `src/stats/compute-stats.ts`, add `awaiting_approval` to `SUCCESS_OUTCOMES`. Update `src/http/request-record.test.ts` and `src/stats/compute-stats.test.ts`.

### API gate, chat, and decision endpoint

- [ ] T032 [US3] Create `src/agents/approval-gate.ts`, with tests in `src/agents/approval-gate.test.ts`:
  - pure `canonicalJson(value)` (object keys sorted recursively) and `actionKey(tool, args)` = `tool + ":" + canonicalJson(args)`;
  - `createApprovalHolder(signal)`, which returns `{ pending, controller }`, where `controller` aborts when the request `signal` does;
  - `gateWriteTools(tools, { holder, seed })`, which wraps only the tools named in `WRITE_TOOLS`:
    - approved key: return the stored result without calling the inner tool;
    - denied key: return `"Error: the engineer denied this action. Do not retry it."`;
    - otherwise: set `holder.pending = { tool, args }` (first call only), call `controller.abort()`, and return `"Error: waiting for the engineer's approval."`.

  The tests cover each branch, show that the inner tool never runs without approval, and that read tools pass through untouched.
- [ ] T033 [US3] In `src/http/chat-service.ts`, extend `runChat`:
  - accept `{ seed, previousActionId, decisionEvent? }` options;
  - before running, if the request has a `conversationId` with `livePendingFor(...)`, throw `ApprovalPendingError` (FR-017c);
  - build the holder, wrap `tools` with `gateWriteTools`, and pass `holder.controller.signal` to the graph instead of the timeout signal (the holder's controller is linked to it);
  - after the run, if `holder.pending` is set, create the `PendingAction` (new uuid, `createdAt = settings.clock()`, `message`, `strategy`, `userId`, `previousActionId`) and return a new `ChatOutcome` kind `awaiting_approval` whose trace is the run's partial trace plus `{ node: <route>, type: "approval_request", actionId, tool, args }`;
  - save no messages and skip learning for that outcome;
  - prepend `decisionEvent` to the trace when given.

  Add `pendingActions: PendingActionStore` to `AppSettings` in `src/http/server.ts` (required, like the other stores) and open it in `src/index.ts`. Check that a gate abort in each strategy gives a result rather than a rejected graph; if a strategy rethrows on abort, the service must still use the holder (research R2).
- [ ] T034 [US3] In `src/http/chat-reply.ts` and `src/http/schemas.ts`, add `ApprovalReply` (`{ requestId, conversationId, status: "awaiting_approval", pendingAction: { actionId, tool, args, expiresAt }, trace, metrics }`) and the error bodies `approval_pending` (409, with `conversationId` and `actionId`), `approval_not_found` (404), `approval_decided` (409, with `state`), and `approval_expired` (410), all with `requestId`, per [contracts/http-api.md](contracts/http-api.md). Map the `awaiting_approval` outcome to 202 in `toHttpReply`, and translate `ApprovalPendingError` in `src/http/chat-controller.ts`. Tests in `src/http/chat-reply.test.ts` and `src/http/schemas.test.ts`.
- [ ] T035 [US3] Create `src/http/approval-service.ts` with `decideAction(settings, actionId, decision, { requestId })`. Tests in `src/http/approval-service.test.ts` use a scripted fake model and assert that the held tool runs exactly once.
  1. Load the action (or throw `ApprovalNotFoundError`), then call `decide(action, decision, settings.clock())` and persist the new state (`expired` when it throws `ApprovalExpiredError`).
  2. On approve, run the held tool once through `openIncidentDefinition.run` / `resolveIncidentDefinition.run` from `src/tools/definitions.ts`, inside `runToolText`, with the ops store from `settings.createDependencies()`. Then `markDecided(..., "approved", resultText, now)`. On deny, `markDecided(..., "denied", null, now)`.
  3. Build `seed = chainDecisions(chainOf(actionId))`, plus a note appended to the message ("The engineer approved and ran <tool> <args>: <result>" or "The engineer denied <tool> <args>; do not do it").
  4. Call `runChat` with the original `message`, `conversationId`, `strategy`, and `userId`, plus `seed`, `previousActionId = actionId`, and `decisionEvent = { node: "context", type: "approval_decision", actionId, decision, result? }`.
- [ ] T036 [US3] Create `src/http/approval-controller.ts` with `postApproval(settings)`. It validates `:id` (uuid) and the body `DecisionRequest = z.object({ decision: z.enum(["approve", "deny"]) })` (400 `invalid_body`), calls `decideAction`, translates the `Approval*Error` classes to 404, 409, and 410, parses each reply with its schema, and records the request through `recordRequest`. In `src/http/server.ts`, register `app.use("/approvals", requestContext(resolved))` and `app.post("/approvals/:id", postApproval(resolved))`. Add `src/http/approvals.test.ts` with tests for 200 approve, 200 deny, 202 chained (second write in a plan), 400, 404, 409 decided, 410 expired (clock advanced 15 min), and 409 `approval_pending` on `POST /chat`.
- [ ] T037 [US3] Extend `src/http/web-contract.test.ts` with a 202 from `/chat`, a 200 from `/approvals/:id`, and each approval error, all parsed with the web schemas. Add `ApprovalReply`, the decision errors, and the two approval trace events to `web/src/model/api-schemas.ts`.

### Web approval card

- [ ] T038 [P] [US3] Create `web/src/model/approval-view.ts` with pure `approvalCardView(tool, args)` → `{ label, target, details: [name, value][] }`. For `open_incident`: "Open incident", target `args.service`, details title and severity. For `resolve_incident`: "Resolve incident", target `args.id`, detail summary or "No summary". Tests in `web/src/model/approval-view.test.ts`. Add the two approval kinds to `toTraceSteps` in `web/src/model/trace-view.ts` ("Approval requested", and "Decision" with an approved or denied badge) and extend its test.
- [ ] T039 [US3] Extend `web/src/model/thread.ts`:
  - turn kind `awaiting { approval: ApprovalCard }`;
  - a 202 sets `pendingActionId`;
  - `decide { actionId, decision }` sets the card to `sending`;
  - `decisionReplied` handles each outcome:
    - 200: card `approved`/`denied`, a new answer turn after it, `pendingActionId` cleared;
    - 202: card decided plus a new `awaiting` turn, and `pendingActionId` set to the new id;
    - 409 `approval_decided` or 410: card `gone`, `pendingActionId` cleared;
    - network/5xx: card `{ kind: "error" }` with both buttons usable again.

  Extend `web/src/model/thread.test.ts`.
- [ ] T040 [US3] Add `postDecision(actionId, decision)` to `web/src/services/api-client.ts` (same result union as `postChat`, plus the 202 kind) and handle 202 in `postChat`. Extend `web/src/services/api-client.test.ts`. Expose `decide(actionId, decision)` from `web/src/views/use-war-room.ts`.
- [ ] T041 [US3] Create `web/src/views/ApprovalCard.tsx`. It shows the label, target, and details list, with "Approve" (primary) and "Deny" (secondary) buttons, which are disabled while `sending`. Decided states show "Approved", "Denied", or "No longer pending" with text and an icon, and no buttons. The error state shows a message and the buttons again. When it appears, it moves focus to Approve and is announced through the thread's live region (FR-029). Render it from `web/src/views/Turn.tsx` for `awaiting` turns, with `TraceView` for its partial trace.

**Checkpoint**: Quickstart §2 passes over curl, and the card flow works in the browser.

---

## Phase 6: User Story 4 - Point the war room at an API (Priority: P2)

**Goal**: A gear opens a settings dialog to set, check, and persist the API address.

**Independent Test**: Run quickstart §4, step 5. An invalid URL is refused inline; an unreachable address is reported; a saved address survives reload and resets the thread.

- [ ] T042 [US4] Add `checkConnection()` to `web/src/services/api-client.ts`. It calls `GET /stats?since=1m` and returns `reachable` (a 200 that parses as a minimal `StatsReply` schema added to `api-schemas.ts`), `not_opspilot` (a 200 that does not parse), `http_status { status }`, or `unreachable` (fetch rejected, which covers CORS blocks), per research R8. Extend `web/src/services/api-client.test.ts`.
- [ ] T043 [US4] Create `web/src/views/SettingsDialog.tsx` (`role="dialog"`, `aria-modal="true"`, labelled title). It holds:
  - an API URL field with a visible label, showing the error from `parseApiUrl` via `aria-describedby`;
  - "Check connection", with checking, reachable, and unreachable states in plain language (R8 messages);
  - "Save" and "Cancel".

  Esc and Cancel close the dialog and return focus to the gear (FR-028). Save calls `saveSettings`, updates the hook's settings, and dispatches `apiUrlChanged` (FR-022).
- [ ] T044 [US4] Add the gear button (`aria-label="Settings"`, an icon with `aria-hidden`) to the header in `web/src/views/App.tsx`. Load settings with `loadSettings(window.localStorage)` in `web/src/views/use-war-room.ts`, falling back to the default when storage throws (FR-020).

**Checkpoint**: The page can be pointed at any API without a rebuild.

---

## Phase 7: User Story 5 - Reach the API from the published page (Priority: P2)

**Goal**: The build works under `/opspilot/` on another origin, with the API allowing that origin.

**Independent Test**: Run quickstart §5: the preview on `:4173/opspilot/`, with `OPSPILOT_CORS_ORIGINS=http://localhost:4173`, can chat, approve, and check the connection; without the variable, the browser blocks the calls.

- [ ] T045 [US5] Add `web/scripts/check-base.mjs`, run by a `check:base` script in `web/package.json`. It reads `web/dist/index.html` and fails if any `src=`/`href=` asset is not under `/opspilot/`. Chain it after `vite build` in the `build` script.
- [ ] T046 [US5] Extend `src/http/server.test.ts`: with `corsOrigins: ["http://localhost:4173"]`, a preflight from `http://localhost:4173` to `/approvals/<uuid>` gets 204, and one from `http://localhost:5173` gets no CORS headers. Also test `parseCorsOrigins` in `src/http/cors.test.ts` with a list of two, a list with a path (rejected), and whitespace around items.

**Checkpoint**: Quickstart §5 passes.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T047 [P] Update `docs/openapi.yaml`: the 202 `ApprovalReply` on `POST /chat`, the 409 `approval_pending`, the new path `/approvals/{id}` with every status from [contracts/http-api.md](contracts/http-api.md), the two new trace events in the trace schema, and a note on CORS and `OPSPILOT_CORS_ORIGINS`.
- [ ] T048 [P] Update `CLAUDE.md` Commands with `npm run dev --prefix web`, `npm test --prefix web`, `npm run typecheck --prefix web`, and `npm run build --prefix web`. Add a Stack line on `web/` (Vite, React, TypeScript, `base: /opspilot/`), plus a note that `OPSPILOT_CORS_ORIGINS` (default `http://localhost:5173`) lists the browser origins allowed to call the API.
- [ ] T049 Run quickstart §6: axe-core in light and dark mode on the thread, the open trace, a pending card, and the settings dialog; then a keyboard-only pass. Fix every serious or critical issue in `web/src/views/` and `web/src/styles/` (SC-007).
- [ ] T050 Run every check in quickstart §1 to §5 and confirm they pass: `npm run typecheck && npm test`, `npm run typecheck --prefix web && npm test --prefix web`, and `npm run build --prefix web`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup; blocks every story.
- **US1 (Phase 3)**: after Foundational. This is the MVP.
- **US2 (Phase 4)**: after US1, because the trace renders inside `Turn.tsx`.
- **US3 (Phase 5)**: its API tasks, T024 to T036, depend only on Foundational and can run in parallel with US1 and US2. Its web tasks, T037 to T041, need US1, and US2 for the trace on cards.
- **US4 (Phase 6)**: after US1, because it needs the header and the hook.
- **US5 (Phase 7)**: after Foundational (CORS) and Setup (build); best checked after US3, so the approval preflight exists.
- **Polish (Phase 8)**: after all stories.

### Within US3

T024, T025, and T026 → T027 → T028 → T029; T030 → T031; then T032 → T033 → T034 → T035 → T036 → T037, and T038 → T039 → T040 → T041.

### Parallel Opportunities

- Setup: T002 to T006 together, after T001.
- Foundational: T007, T008, T009, and T010 together; then T011 and T012.
- US1: T013 and T014 together; then T016, T017, and T018 together after T015.
- US3: T024, T025, and T026 together; T028 alongside T027; T038 alongside the API tasks.
- Polish: T047 and T048 together.

### Parallel Example: User Story 1

```text
T013 web/src/model/errors.ts   ||   T014 web/src/model/thread.ts
then T015 use-war-room.ts
then T016 EmptyState.tsx || T017 Composer.tsx || T018 Turn.tsx
then T019 Thread.tsx + App.tsx, T020 web-contract.test.ts
```

### Parallel Example: User Story 3

```text
T024 domain/types.ts || T025 domain/schemas.ts || T026 domain/errors.ts || T038 web approval-view.ts
then T027 domain/approval.ts || T028 pending-action-store.ts
```

## Implementation Strategy

### MVP First

1. Phases 1 and 2.
2. Phase 3 (US1), then stop and validate with quickstart §4, steps 1 and 6.

### Incremental Delivery

1. US1 → chat in the browser (MVP).
2. US2 → reasoning trace.
3. US3 → approval, API first (validated with curl, quickstart §2), then the card.
4. US4 → the settings gear.
5. US5 → the published build on another origin.
6. Polish → docs, accessibility pass, all checks green.

### Human Contribution (Learning mode)

During `/speckit-implement`, the transition logic of `decide()` in `src/domain/approval.ts` (T027)
is left as a `TODO(human)` for the user, with its tests written first. It is the business rule of
the approval flow, and there is more than one valid way to order the expired and decided checks.

## Notes

- [P] tasks touch different files and depend on no unfinished task.
- Constraints from [data-model.md](data-model.md) are quoted verbatim in T025 and T029.
- Commit after each task or logical group; keep `npm run typecheck`, `npm test`, and both web checks green.
