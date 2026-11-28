# Implementation Plan: Usage Stats

**Branch**: `015-usage-stats` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/015-usage-stats/spec.md`

## Summary

`GET /stats?since=24h` summarizes the stored request records (feature 014) of a time window:
requests, errors, tokens, cost, p50 and p95 duration, overall and grouped by route and by model.
The numbers come from one pure function that takes the records, the window, and a price table.
Two gaps in the stored data are closed first: completion tokens are not counted today (the
counter only sums `input_tokens`), and an existing database file has no column for them, so the
schema gains an idempotent migration. Cost uses a versioned price table in the repository; a
model whose name ends in `:free` costs 0, and a paid model without a price is counted and
reported, never guessed.

## Technical Context

**Language/Version**: TypeScript ESM, `strict: true`, Node.js 22.13+

**Primary Dependencies**: Express, `zod`, `node:sqlite` (`DatabaseSync`), LangChain callbacks (already used); no new dependency

**Storage**: SQLite `requests` table: add `completion_tokens` (nullable) and an index on `started_at`

**Testing**: `node:test` via `tsx`; stores on `":memory:"`; a fake request store for HTTP tests

**Target Platform**: the existing Express service

**Project Type**: web-service (single project)

**Performance Goals**: the summary of 10,000 stored requests in under 1 second (SC-006)

**Constraints**: read-only endpoint; every query a prepared statement; no SQL outside the store; no real prices invented in tests

**Scale/Scope**: class and demo traffic; one process, one SQLite file

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
| --- | --- | --- |
| I. Layered MVC | Pass | `stats-controller` (Controller) calls `stats-service`, which calls the `RequestStore` (Model). The controller never touches the store. |
| II. Validated Boundaries | Pass | `since` is parsed with zod; the reply is parsed with `StatsReply` before it is sent. |
| III. Domain Errors at the Edge | Pass | `InvalidSinceError` is a class, translated to a 400 only in the controller. |
| IV. Pure Functions | Pass | `parseSince`, `percentile`, `costOf`, `computeStats` are pure; `now` and the price table are arguments. Only the store read and `Date` (via `settings.clock`) sit at the edge. |
| V. Tested and Green | Pass | Each new function and the endpoint ship with tests (see quickstart). |
| Persistence rules | Pass | Migration is idempotent; the new column and index are in constant SQL; `listSince` binds the window start; `:memory:` in tests. |

Re-check after design: still passes. No complexity violations.

## Project Structure

### Documentation (this feature)

```text
specs/015-usage-stats/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── http-api.md
└── tasks.md             # created by /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── context/
│   └── tokens.ts                  # + completionTokensOf (pure)
├── agents/
│   └── llm-counter.ts             # + completionTokens, summed like promptTokens
├── domain/
│   ├── schemas.ts                 # RecordMetrics + completionTokens; StatsWindow/Usage/StatsReport schemas
│   └── errors.ts                  # + InvalidSinceError
├── stats/
│   ├── prices.ts                  # MODEL_PRICES, priceOf (pure)
│   ├── since.ts                   # parseSince (pure)
│   ├── percentile.ts              # nearest-rank (pure)
│   └── compute-stats.ts           # computeStats(records, window, prices) (pure)
├── store/
│   ├── request-store.ts           # + listSince(startIso)
│   └── sqlite-request-store.ts    # migration, completion_tokens, listSince
├── http/
│   ├── schemas.ts                 # MetricsSchema + completionTokens; StatsReply, StatsErrorReply
│   ├── chat-service.ts            # pass completionTokens into metrics
│   ├── stats-service.ts           # getStats(settings, since)
│   ├── stats-controller.ts        # GET /stats
│   └── server.ts                  # app.get("/stats", ...)
└── testing/
    └── fake-request-store.ts      # + listSince (existing fake)
```

**Structure Decision**: a new `src/stats/` folder holds the pure logic so it has no HTTP or SQL
imports; the existing `http/` and `store/` folders get only the thin edge code.

## Phase 0: Research

See [research.md](research.md).

## Phase 1: Design

See [data-model.md](data-model.md), [contracts/http-api.md](contracts/http-api.md), and
[quickstart.md](quickstart.md).

## Complexity Tracking

No violations.
