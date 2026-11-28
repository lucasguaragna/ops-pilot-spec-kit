# Research: Usage Stats

## R1. Where do completion tokens come from?

- **Decision**: `LlmCallCounter.handleLLMEnd` also sums `usage_metadata.output_tokens` through a
  new pure `completionTokensOf(output)`, next to `promptTokensOf`. Null until some call reports,
  like `promptTokens`.
- **Rationale**: Same callback, same "not reported is not 0" rule, so the two token fields behave
  alike. The counter is already attached to every run, summaries included.
- **Alternatives**: Estimate from the answer length (rejected: spec FR-011 says stored, not
  estimated). Read provider usage in the HTTP layer (rejected: the counter is the one place that
  sees every call).

## R2. How does an existing database get the new column?

- **Decision**: On open, read `PRAGMA table_info(requests)`; if `completion_tokens` is absent,
  run a constant `ALTER TABLE requests ADD COLUMN completion_tokens INTEGER`. Then
  `CREATE INDEX IF NOT EXISTS requests_started_at ON requests(started_at)`.
- **Rationale**: `CREATE TABLE IF NOT EXISTS` never changes an existing table, so a file created
  by feature 014 would break on insert. The check keeps opening idempotent (constitution). `STRICT`
  tables allow `ADD COLUMN`. Old rows read as null, which the stats count as 0 tokens.
- **Alternatives**: Drop and recreate (rejected: loses stored traces). A `user_version` pragma
  (rejected: one column does not justify a migration framework).

## R3. Which model does a request's cost use?

- **Decision**: The whole request is priced at `metrics.modelUsed`, the model of the last
  finished call.
- **Rationale**: It is the only model name stored per request. With a fallback mid-run the cost
  can be off by the price difference; the spec calls cost an estimate. Per-call accounting would
  need a new table and is out of scope.
- **Alternatives**: Store tokens per model per request (rejected: bigger schema for a rare case).

## R4. Prices

- **Decision**: `src/stats/prices.ts` exports `MODEL_PRICES: Record<string, { promptPerMTok: number; completionPerMTok: number }>` in USD per million tokens, and `priceOf(model, prices)` returning the price, `"free"` for a `:free` suffix, or `undefined`. All stats functions take the table as an argument.
- **Rationale**: Pure and testable with a fake table. Real entries are copied from OpenRouter's
  published prices for the models the project uses at implementation time (verify then; do not
  guess from memory). `:free` is checked by suffix before the table lookup.
- **Alternatives**: Fetch prices at runtime (rejected: network side effect, flaky tests). Env
  variable (rejected: spec says the list is versioned in the repo).

## R5. Percentile method

- **Decision**: Nearest rank on `durationMs`: sort ascending, take index `ceil(p/100 * n) - 1`.
  Empty input gives null.
- **Rationale**: Always returns an observed value; one request gives p50 = p95 = that value; no
  interpolation to explain.
- **Alternatives**: Linear interpolation (rejected: invents values no request had).

## R6. Reading the window

- **Decision**: New `RequestStore.listSince(startIso)` returns `RequestRecord[]` (no trace) with
  `started_at >= ?`, ordered by `started_at`. Grouping and percentiles run in JS in
  `computeStats`.
- **Rationale**: `started_at` is a fixed-width UTC ISO string, so string comparison is time
  order. Percentiles need all durations anyway; 10,000 rows is small. Keeps SQL trivial and
  logic pure and testable without a database.
- **Alternatives**: SQL aggregates (rejected: SQLite has no percentile; cost needs the price
  table, which is not SQL).

## R7. Window syntax and boundary

- **Decision**: `since` matches `^[1-9][0-9]*[mhd]$`; default `24h`. Start = now minus the
  duration; a record at exactly the start instant is included. Upper bound: none (now).
  Window start is computed from `settings.clock()`.
- **Rationale**: Mirrors the spec; the injectable clock makes the boundary testable.
- **Alternatives**: Allow seconds or weeks (rejected: not asked). Cap at some max (rejected: a
  large window just returns what exists).

## R8. Does `/stats` count as a chat request?

- **Decision**: No. `requestContext` is mounted only on `/chat`; `/stats` is registered like
  `/requests/:id`, with no context, no record, no log line.
- **Rationale**: Same as the lookup endpoint; otherwise reading stats would change the stats.

## R9. Errors

- **Decision**: A bad `since` throws `InvalidSinceError`; the controller answers 400
  `invalid_query` with `issues`. Anything else goes to the existing error handler (500).
- **Rationale**: Matches the 014 pattern (`invalid_params` for the lookup). A separate error name
  because the bad value is in the query string, not a path param.
