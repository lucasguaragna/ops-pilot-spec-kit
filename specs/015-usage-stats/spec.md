# Feature Specification: Usage Stats

**Feature Branch**: `015-usage-stats`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "`GET /stats?since=24h` over requests: total, errors, tokens, cost
(`:free` models = 0), p50/p95 latency, broken down per route and per model."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - One summary of recent traffic (Priority: P1)

An on-call engineer, or the instructor in class, wants to know how the copilot has been doing
lately without reading individual request records. They call `GET /stats` with a time window
(`since=24h`) and get one summary for that window: how many requests came in, how many failed, how
many tokens they used, what they cost, and how long they took (median and 95th percentile).

**Why this priority**: The overall summary is the core value and works alone. Per-route and
per-model breakdowns are refinements of the same numbers.

**Independent Test**: Store a known set of request records (some completed, some failed, with
known durations and token counts), call `GET /stats?since=24h`, and check each total against a
hand-computed value.

**Acceptance Scenarios**:

1. **Given** 10 stored requests in the last 24 hours, 2 of them failed, **When** the engineer calls
   `GET /stats?since=24h`, **Then** the summary reports 10 requests and 2 errors.
2. **Given** stored requests with known token counts, **When** the summary is built, **Then** the
   token total equals the sum over the requests in the window.
3. **Given** stored requests with known durations, **When** the summary is built, **Then** it
   reports the median (p50) and 95th percentile (p95) duration of those requests.
4. **Given** requests older than the window, **When** the summary is built, **Then** they are not
   counted in any number.
5. **Given** no requests in the window, **When** the engineer calls `GET /stats`, **Then** the
   reply is a valid summary with zero counts, zero tokens, zero cost, and no latency percentiles
   (not an error).

---

### User Story 2 - Cost that is honest about free models (Priority: P2)

The engineer wants to know what the window cost. Models whose name ends in `:free` cost nothing;
every other model has a known price per token. The summary reports the total cost, counting
`:free` models as zero, so a run on a free model never inflates the bill.

**Why this priority**: Cost is the main reason to look at usage, but it needs token counts split
into prompt and completion, and a price list, which User Story 1 does not.

**Independent Test**: Store requests that used one `:free` model and one priced model with known
token counts, and check that the cost equals the priced model's tokens times its price and that
the free model adds zero.

**Acceptance Scenarios**:

1. **Given** requests that all used `:free` models, **When** the summary is built, **Then** the
   total cost is exactly 0.
2. **Given** requests on a priced model, **When** the summary is built, **Then** the cost equals
   prompt tokens times the prompt price plus completion tokens times the completion price.
3. **Given** a request on a non-free model that has no known price, **When** the summary is
   built, **Then** that request adds nothing to the cost and the summary tells the reader how many
   requests were left out of the cost, so the total is never silently too low.

---

### User Story 3 - See where the load and the money go (Priority: P3)

The engineer wants the same numbers split by route (`react`, `plan-execute`, `reflect`) and by
model, to see which strategy is slow or failing and which model is expensive. Each group reports
the same fields as the overall summary: requests, errors, tokens, cost, p50 and p95.

**Why this priority**: Breakdowns are for diagnosis; the overall numbers already answer "how are
we doing".

**Independent Test**: Store requests on two routes and two models, and check that each group's
numbers match a hand-computed split and that the groups add up to the overall totals.

**Acceptance Scenarios**:

1. **Given** requests on several routes, **When** the summary is built, **Then** it has one group
   per route that appears in the window, and the groups' request counts add up to the total for
   requests that have a route.
2. **Given** requests on several models, **When** the summary is built, **Then** it has one group
   per model that appears in the window, with the same fields as the overall summary.
3. **Given** a request that failed before a route or model was chosen, **When** the summary is
   built, **Then** it counts in the overall totals and as an error, and appears under an
   explicit "unknown" group rather than disappearing.

---

### User Story 4 - A clear answer when the window is wrong (Priority: P3)

The engineer types a window the service does not understand (`since=banana`, `since=-3h`) or
leaves it out. The service answers with a clear validation error, or uses the default window,
instead of a wrong or empty summary.

**Why this priority**: Protects the reader from a misleading result; small and independent.

**Independent Test**: Call `GET /stats` with a valid window, a missing one, and an invalid one,
and check the three replies.

**Acceptance Scenarios**:

1. **Given** `since=24h`, **When** the engineer calls the endpoint, **Then** the window is the last
   24 hours.
2. **Given** no `since`, **When** the engineer calls the endpoint, **Then** the window is the last
   24 hours.
3. **Given** an unparseable or non-positive window, **When** the engineer calls the endpoint,
   **Then** the reply is a 400 error naming the `since` problem, and no summary is returned.

### Edge Cases

- A window with a single request: p50 and p95 both equal that request's duration.
- Requests that failed before the model ran have no token counts and no model: they count as
  requests and errors, and add zero tokens and zero cost.
- A request whose run was cut short (iteration limit) still has token counts and counts as a
  request; it counts as an error only if its outcome is a failure outcome (see Assumptions).
- A very large window (`since=30d`) returns only what is stored; it never errors because stored
  history is shorter.
- A request exactly on the window boundary: counted once, by one stated rule (inclusive start).
- Stats are read-only: calling the endpoint never changes stored data and is not itself counted
  as a chat request.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST expose `GET /stats` that returns a usage summary for requests whose
  start time falls inside the window given by the `since` query parameter.
- **FR-002**: `since` MUST accept a positive whole number followed by a unit: `m` (minutes), `h`
  (hours), or `d` (days), for example `15m`, `24h`, `7d`. When omitted it MUST default to `24h`.
  Any other value MUST be rejected with a 400 error that names `since`.
- **FR-003**: The summary MUST report, for the window: the total number of requests, the number
  of errors, the total tokens, the total cost, and the p50 and p95 of request duration.
- **FR-004**: A request counts as an error when its outcome is a failure outcome. Outcomes
  `completed` and `iteration_limit` are not errors; every other outcome is.
- **FR-005**: Tokens MUST be reported as prompt tokens, completion tokens, and their total. A
  request with no recorded token counts adds zero.
- **FR-006**: Cost MUST be computed per request from its token counts and the price of the model
  it used. A model whose name ends in `:free` MUST cost 0.
- **FR-007**: A request on a non-free model with no known price MUST add nothing to the cost, and
  the summary MUST report how many requests were excluded from the cost for that reason.
- **FR-008**: Latency percentiles MUST be computed from request duration. With no requests in
  the window they MUST be absent (null), not 0.
- **FR-009**: The summary MUST include a breakdown by route and a breakdown by model. Each group
  MUST carry the same fields as the overall summary (FR-003, FR-005, FR-006, FR-008).
- **FR-010**: Requests with no route, or no model, MUST appear in an explicit "unknown" group so
  that, in each breakdown, the groups' request counts add up to the overall total.
- **FR-011**: The system MUST record, for every request, the data the summary needs and does not
  have today: completion tokens (prompt tokens are already recorded) and the model used, so that
  tokens and cost are computed from stored data and not estimated at read time.
- **FR-012**: The endpoint MUST be read-only and MUST NOT change stored requests or their traces.
- **FR-013**: The reply MUST echo the window it used (start and end instants) so the reader knows
  exactly what period the numbers cover.
- **FR-014**: The endpoint MUST validate its input and its output against a declared schema, and
  MUST follow the same error format as the other endpoints.

### Key Entities *(include if feature involves data)*

- **Stats window**: the period being summarized: a start instant, an end instant (now), and the
  `since` text the reader gave.
- **Usage summary**: the numbers for one set of requests: request count, error count, prompt
  tokens, completion tokens, total tokens, total cost, requests excluded from cost, p50 and p95
  duration.
- **Group**: a usage summary plus the key it is grouped by (a route name or a model name, or
  "unknown").
- **Model price**: the price per prompt token and per completion token for one model; absent for
  `:free` models (cost 0) and for models without a known price.
- **Request record**: the stored run (existing); extended with completion tokens.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a stored set of requests with known values, every number in the summary (counts,
  tokens, cost, p50, p95) matches the hand-computed value exactly.
- **SC-002**: In each breakdown, the groups' request counts, token totals and costs add up to the
  overall summary (100% of tested data sets).
- **SC-003**: A window with only `:free` model requests reports a cost of exactly 0.
- **SC-004**: An engineer gets the answer to "how did the last day go?" from one call, with no
  need to open individual request records.
- **SC-005**: An empty window and an invalid window each give a defined, documented reply in
  100% of tested cases; no case returns a server error.
- **SC-006**: The summary for a day of typical class traffic (up to 10,000 stored requests) is
  returned in under 1 second.

## Assumptions

- Stats are computed from the stored request records introduced by feature 014 (request trace
  and logs); requests that were never stored cannot be counted.
- Today a record keeps prompt tokens and the model used, but not completion tokens; adding
  completion tokens to what is stored (FR-011) is part of this feature. Records stored before it
  have no completion tokens and count them as zero.
- Prices live in one small, versioned list in the repository, keyed by model name, in USD per
  million tokens; updating a price is a code change, not a runtime setting.
- Cost is reported in USD and is an estimate from the price list, not a billing statement.
- Percentiles use the nearest-rank method on the request's total duration, so results are always
  actual observed values.
- "Error" follows the existing request outcomes: `completed` and `iteration_limit` are
  successes; all others are errors.
- The endpoint needs no authentication beyond what the other endpoints have today.
- Out of scope: custom date ranges (`from`/`to`), grouping by conversation or user, charts, and
  exporting to other tools.
