---

description: "Task list for the usage stats feature"
---

# Tasks: Usage Stats

**Input**: Design documents from `specs/015-usage-stats/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution principle V requires every piece of new logic to ship with a test.
Tests use `node:test` through `tsx` and sit next to the code (`*.test.ts`). They never touch
`OPSPILOT_DB` or `data/`: stores use `":memory:"`, and the one old-schema test uses a fresh OS temp
directory that it removes. Pure functions take `now` and the price table as arguments, so tests
use fake prices, never real ones.

**Organization**: Tasks are grouped by user story, so each story can be built and tested on its
own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on unfinished tasks)
- **[Story]**: The user story the task belongs to (US1 to US4)

## Path Conventions

Single project: `src/` at the repository root. Tests sit next to their module.

---

## Phase 1: Setup

**Purpose**: A green baseline.

- [X] T001 (ran on `main` before creating the branch; 964 tests green) On branch `015-usage-stats`, run `npm run typecheck` and `npm test` and record that both are green before any change

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The stored data and the plumbing every story reads. No story can start before this.

**CRITICAL**: Completion tokens must be counted, stored, and readable by window first.

- [X] T002 [P] Add `completionTokensOf(output: LLMResult): number | undefined` to `src/context/tokens.ts`: the sum of `usage_metadata.output_tokens` over the chat generations whose value is a non-negative integer; `undefined` when none reports (same rule as `promptTokensOf`). Add `addCompletionTokens` only if `addPromptTokens` cannot be reused as is. Test in `src/context/tokens.test.ts`: sums two generations, ignores a non-integer or negative value, returns `undefined` when nothing is reported, and 0 is kept as 0
- [X] T003 Add `completionTokens: number | null = null` to `LlmCallCounter` in `src/agents/llm-counter.ts`, filled in `handleLLMEnd` from `completionTokensOf`; null until some finished call reports. Test in `src/agents/llm-counter.test.ts`: two finished calls sum, a call that reports nothing leaves null, a failed call adds nothing
- [X] T004 [P] Add `completionTokens: RecordCount.nullable()` to `RecordMetrics` in `src/domain/schemas.ts` and `completionTokens: Count.nullable()` to `MetricsSchema` in `src/http/schemas.ts` ("non-negative integer or null"; "output tokens the provider reported over every finished model call; null when none reported"). Update the schema tests in `src/domain/request-record-schema.test.ts` and `src/http/schemas.test.ts`, and every existing fixture that builds a metrics object (`src/store/request-store-contract.ts` `sampleRecord`, `src/http/*.test.ts`, `src/testing/test-server.ts`), so `npm run typecheck` is green again
- [X] T005 Pass `completionTokens: counter.completionTokens` where `src/http/chat-service.ts` builds metrics from the counter (the run's counter and the summarization step's `spent`), so the chat reply and the stored record both carry it. Test in `src/http/chat-service.test.ts`: a scripted model that reports `output_tokens` gives that sum in `metrics.completionTokens`; one that reports none gives `null`
- [X] T006 In `src/store/sqlite-request-store.ts`: add the `completion_tokens` column to the `requests` DDL as `completion_tokens INTEGER` (nullable); on open, if `PRAGMA table_info(requests)` lacks it, run the constant `ALTER TABLE requests ADD COLUMN completion_tokens INTEGER`; then `CREATE INDEX IF NOT EXISTS requests_started_at ON requests(started_at)`. Insert and select the column, and map it in `recordFromRow` and `save` (null when metrics are null). No `CHECK` is added on the new column: the zod schema enforces `>= 0` on write and read. Every statement stays a prepared statement or constant `exec` text
- [X] T007 Add `listSince(startIso: string): RequestRecord[]` to the `RequestStore` interface in `src/store/request-store.ts` ("started_at >= startIso, oldest first, no trace"), implement it in `src/store/sqlite-request-store.ts` with a prepared statement `... WHERE started_at >= ? ORDER BY started_at` mapped through `recordFromRow`, and implement it in `src/testing/fake-request-store.ts`
- [X] T008 Extend `runRequestStoreContract` in `src/store/request-store-contract.ts`: `completionTokens` survives a save and find round trip, `listSince` returns only records at or after the start (a record exactly at the start is included, one millisecond before is not), returns them oldest first, returns no `trace` key, and returns `[]` for a later start. It runs from `src/store/sqlite-request-store.test.ts` and `src/testing/fake-request-store.test.ts`
- [X] T009 In `src/store/sqlite-request-store.test.ts` add the old-schema test: in a fresh directory under the OS temp dir, create a database with the feature 014 `requests` DDL (no `completion_tokens`) and one row, open it with `SqliteRequestStore`, assert the old row reads `completionTokens: null`, a new record saves with a value, and opening a second time does not fail; remove the directory when the test ends
- [X] T010 [P] Add `parseSince(since: string, now: Date): { since: string; from: Date; to: Date }` in `src/stats/since.ts`: pure; `since` must match `^[1-9][0-9]*[mhd]$` (minutes, hours, days); otherwise throw `InvalidSinceError`; `from = now - duration`, `to = now`. Add `InvalidSinceError` (a class, not a `DomainError`) to `src/domain/errors.ts`. Test in `src/stats/since.test.ts`: `15m`, `24h`, `7d` give the right `from`; `0h`, `-3h`, `1.5h`, `banana`, `24`, `h`, and an empty string throw
- [X] T011 [P] Add `percentile(sortedAscending: readonly number[], p: number): number | null` in `src/stats/percentile.ts`: nearest rank, index `ceil(p / 100 * n) - 1`; null for an empty list. Test in `src/stats/percentile.test.ts`: one value gives that value for p50 and p95; 1 to 10 gives p50 5 and p95 10; 1 to 20 gives p95 19; an empty list gives null
- [X] T012 [P] Add to `src/domain/schemas.ts` the zod schemas `StatsWindow` (`since`, `from`, `to` ISO datetimes), `Usage` (`requests`, `errors`, `promptTokens`, `completionTokens`, `totalTokens`, `costUsd`, `unpricedRequests` as non-negative; `p50Ms`, `p95Ms` as non-negative integer or null) with the rules "totalTokens = promptTokens + completionTokens", "errors <= requests", "unpricedRequests <= requests", and `StatsReport` (`window`, `overall`, `byRoute`: `{ route: react | plan-execute | reflect | unknown } & Usage`, `byModel`: `{ model: string } & Usage`). In zod 4 a `.refine`d object cannot be `.extend`-ed, so keep the plain objects and apply the rules on `Usage` only where it is used whole. Test in `src/domain/stats-schema.test.ts`
- [X] T013 [P] Add `StatsQuery` (`since`: string matching `^[1-9][0-9]*[mhd]$`, default `"24h"`), `StatsReply` (the `StatsReport` schema), and `StatsErrorReply` (`discriminatedUnion("error", [invalid_query with message and issues, internal with message])`) to `src/http/schemas.ts`. Test in `src/http/schemas.test.ts`

**Checkpoint**: `npm run typecheck` and `npm test` are green; completion tokens flow from the model to the store; the store can list a window.

---

## Phase 3: User Story 1 - One summary of recent traffic (Priority: P1) MVP

**Goal**: `GET /stats?since=24h` returns the window, and the overall requests, errors, tokens,
cost (0 for now), p50, and p95.

**Independent Test**: Store a known set of records, call `GET /stats?since=24h`, check each total
against a hand-computed value.

- [X] T014 [US1] In `src/stats/compute-stats.ts` add pure `computeStats(records: readonly RequestRecord[], window: StatsWindow): StatsReport` with only `overall` filled (`byRoute: []`, `byModel: []` for now): `requests` = count; `errors` = records whose outcome is not `completed` or `iteration_limit`; `promptTokens` and `completionTokens` = sums where null (and no metrics) count as 0; `totalTokens` = their sum; `costUsd: 0`; `unpricedRequests: 0`; `p50Ms` and `p95Ms` = `percentile` of the sorted `durationMs` values, null when there are no records. Test in `src/stats/compute-stats.test.ts` with hand-computed values: errors per each of the 9 outcomes (only 7 count), null tokens as 0, a single request gives p50 = p95, an empty set gives zeros and null percentiles, and a record exactly at `window.from` is counted while one millisecond before is not (the filter itself is in the store; the test passes both records and checks the caller contract by building the list with `listSince` from the fake store)
- [X] T015 [US1] Add `getStatsReport(settings: ResolvedSettings, since: string | undefined): StatsReport` in `src/http/stats-service.ts`: `parseSince(since ?? "24h", settings.clock())`, `settings.requests.listSince(from.toISOString())`, then `computeStats`. It never writes. Test in `src/http/stats-service.test.ts` with the fake store and a fixed clock: default window is 24h, records older than the window are not counted
- [X] T016 [US1] Add `getStats(settings): RequestHandler` in `src/http/stats-controller.ts`: parse `req.query` with `StatsQuery`, call the service, send `StatsReply.parse(report)` with status 200, and pass any other error to `next`. Register `app.get("/stats", getStats(resolved))` in `createApp` in `src/http/server.ts` without `requestContext`, next to `/requests/:id`
- [X] T017 [US1] Create `src/http/stats.test.ts` using `src/testing/test-server.ts`: with seeded records, `GET /stats?since=24h` and `GET /stats` give the same body with `window.since: "24h"`; counts, errors, tokens, p50 and p95 equal the hand values; an empty store gives the empty-window body with status 200; calling `/stats` twice stores nothing new and gives equal numbers (FR-012); a `/chat` request on a scripted model then shows up in `overall.requests` and `overall.promptTokens`

**Checkpoint**: US1 works alone: the overall summary is correct (cost still 0).

---

## Phase 4: User Story 2 - Cost that is honest about free models (Priority: P2)

**Goal**: `costUsd` is real; `:free` models cost 0; paid models without a price are counted, not guessed.

**Independent Test**: Records on a `:free` model and on a priced model give the formula's cost, and the free model adds zero.

- [X] T018 [P] [US2] (done: `MODEL_PRICES` ships empty because the repository names no model; see the comment in `src/stats/prices.ts`) Create `src/stats/prices.ts` exporting `type ModelPrice = { promptPerMTok: number; completionPerMTok: number }` ("USD per million tokens"), `MODEL_PRICES: Readonly<Record<string, ModelPrice>>`, and pure `priceOf(model: string, prices: Readonly<Record<string, ModelPrice>>): ModelPrice | "free" | undefined`: a name ending in `:free` gives `"free"` before any lookup; otherwise the table entry or `undefined`. Fill `MODEL_PRICES` only with the models the project uses (`OPENROUTER_MODEL` and `OPENROUTER_MODEL_FALLBACK` defaults found in the repo docs) with prices copied from OpenRouter's published pricing page checked at implementation time (use Context7 or the OpenRouter docs; do not write prices from memory); if a price cannot be verified, leave that model out so it is reported as unpriced. Test in `src/stats/prices.test.ts` with a fake table: `x/y:free` gives `"free"` even if the table also lists it, a listed model gives its price, an unknown model gives `undefined`
- [X] T019 [US2] Add pure `costOf(record: RequestRecord, prices): { costUsd: number; unpriced: boolean }` to `src/stats/compute-stats.ts` per the data-model table: no metrics or no tokens gives `{ 0, false }`; `:free` gives `{ 0, false }`; priced gives `prompt * promptPerMTok / 1e6 + completion * completionPerMTok / 1e6`; no price, or tokens but a null model, gives `{ 0, true }`. Give `computeStats` a third argument `prices` and fill `costUsd` (the sum rounded to 6 decimals) and `unpricedRequests` ("Records on a non-free model with no price (or tokens but no model) that used tokens"). Update `getStats` in `src/http/stats-service.ts` to pass `MODEL_PRICES` (a `prices` field on `ResolvedSettings` defaulting to `MODEL_PRICES` is the test seam). Tests in `src/stats/compute-stats.test.ts`: all-free window costs exactly 0; priced model matches a hand-computed number; an unpriced paid model adds 0 and `unpricedRequests` is 1; a request with no tokens on an unpriced model is not flagged
- [X] T020 [US2] In `src/http/stats.test.ts` add: a `:free` request and a priced request (fake price table injected through the settings seam) give `overall.costUsd` equal to the priced request's cost only; an unpriced paid model shows `unpricedRequests: 1` and the cost excludes it

**Checkpoint**: US1 and US2 work; cost never silently hides an unpriced model.

---

## Phase 5: User Story 3 - See where the load and the money go (Priority: P3)

**Goal**: `byRoute` and `byModel` carry the same fields as `overall`, add up to it, and hold an `unknown` group.

**Independent Test**: Records on two routes and two models split as hand-computed and sum to the overall.

- [X] T021 [US3] In `src/stats/compute-stats.ts` factor the per-set summary into a pure `summarize(records, prices): Usage` used for `overall` and for each group, then fill `byRoute` (key `record.route ?? "unknown"`) and `byModel` (key `record.metrics?.modelUsed ?? "unknown"`), each sorted by `requests` descending and then by key, one entry per key present. Tests in `src/stats/compute-stats.test.ts`: two routes and two models split as hand-computed; a request with outcome `invalid_body` (no route, no metrics) appears in overall, counts as an error, and lands in `unknown` in both breakdowns; for each breakdown the sum of `requests`, `errors`, `promptTokens`, `completionTokens` over the groups equals `overall`, and `costUsd` equals it within 0.000001; an empty window gives empty arrays
- [X] T022 [US3] In `src/http/stats.test.ts` add: a seeded window with three routes and two models returns one group per key present, group counts sum to `overall.requests`, and the reply passes `StatsReply`

**Checkpoint**: US1 to US3 work; the summary matches the contract in `contracts/http-api.md`.

---

## Phase 6: User Story 4 - A clear answer when the window is wrong (Priority: P3)

**Goal**: A bad `since` gives a documented 400, never a summary or a 500.

**Independent Test**: A valid, a missing, and an invalid `since` give three correct replies.

- [X] T023 [US4] In `src/http/stats-controller.ts` translate `InvalidSinceError` and a failed `StatsQuery.safeParse` into status 400 with `StatsErrorReply.parse({ error: "invalid_query", message: "since must be a whole number followed by m, h, or d, for example 24h", issues })` using the existing `toIssues` helper; any other error still goes to `next` (the existing handler answers the 500). Add `StatsErrorReply` handling for the `internal` shape only if the existing handler does not already match it
- [X] T024 [US4] In `src/http/stats.test.ts` add: `since=banana`, `0h`, `-3h`, `1.5h`, `24`, an empty value, and a repeated `since` (`?since=1h&since=2h`) each give 400 `invalid_query` with an `issues` entry whose path is `["since"]` and no summary; `since=7d` and `since=15m` give 200; a store that throws gives 500 `internal`

**Checkpoint**: All four stories work.

---

## Phase 7: Polish and Cross-Cutting Concerns

- [X] T025 [P] Performance test in `src/stats/compute-stats.test.ts`: `computeStats` over 10,000 generated records with a mix of routes and models finishes in under 1 second (SC-006)
- [X] T026 [P] If `README.md` lists the HTTP endpoints, add `GET /stats` there, consistent with `specs/015-usage-stats/contracts/http-api.md`; skip if it has no endpoint list
- [X] T027 (typecheck and tests run and green; the live `quickstart.md` run was skipped: it needs `OPENROUTER_API_KEY` from `.env`, which agents must not read) Run `npm run typecheck` and `npm test` and confirm both are green; run the live validation in `quickstart.md` if `OPENROUTER_API_KEY` is set
- [X] T028 Tick the finished boxes in this file and confirm each acceptance scenario of `spec.md` is covered by a test named in the `quickstart.md` table

---

## Dependencies and Execution Order

- Phase 1 first. Phase 2 blocks every story.
- Inside Phase 2: T002 then T003 (counter uses the helper); T004 before T005, T006 (types); T006 before T007, T008, T009; T007 before T008. T002, T004, T010, T011, T012, T013 touch different files and can run in parallel.
- US1 (T014 to T017) needs T007, T010, T011, T012, T013. T014 then T015 then T016 then T017.
- US2 needs US1's `computeStats`. T018 is parallel with anything; T019 needs T014 and T018.
- US3 needs T019 (`summarize` wraps cost). US4 needs T016 only and can run any time after US1.
- Polish last.

```text
T001 -> Phase 2 -> US1 -> US2 -> US3
                     \-> US4
```

## Parallel Example

```text
After T001: T002 | T004 | T010 | T011 | T012 | T013   (different files)
After T006: T007 -> T008 | T009
During US2: T018 runs while T014 to T017 finish
```

## Implementation Strategy

- **MVP**: Phase 1, Phase 2, and US1. It already answers "how did the last day go?" with
  counts, errors, tokens, and latency. Stop and validate there.
- **Then**: US2 for cost, US3 for breakdowns, US4 for input errors. Each ends green on
  `npm run typecheck` and `npm test`.
- Commit after each green checkpoint, using English messages.
