# Data Model: Usage Stats

## Changed: `RecordMetrics` and `Metrics` (stored and replied)

| Field | Type | Notes |
| --- | --- | --- |
| `completionTokens` | non-negative integer or null | New. Output tokens the provider reported over every finished model call; null when none reported. Same rule as `promptTokens`. |

Added to the domain `RecordMetrics`, the HTTP `MetricsSchema`, and the `requests` table
(`completion_tokens INTEGER`, nullable). Records saved before this feature read as `null`.

## New: `StatsWindow`

| Field | Type | Notes |
| --- | --- | --- |
| `since` | string | The text used, after the default (`"24h"`) is applied. |
| `from` | ISO datetime | `to` minus the duration. Inclusive. |
| `to` | ISO datetime | `settings.clock()` when the request was handled. |

## New: `Usage` (one summary)

| Field | Type | Notes |
| --- | --- | --- |
| `requests` | integer | Records in the set. |
| `errors` | integer | Records whose outcome is not `completed` or `iteration_limit`. |
| `promptTokens` | integer | Sum; null counts as 0. |
| `completionTokens` | integer | Sum; null counts as 0. |
| `totalTokens` | integer | `promptTokens + completionTokens`. |
| `costUsd` | number | Sum of per-record costs, rounded to 6 decimals. `:free` records add 0. |
| `unpricedRequests` | integer | Records on a non-free model with no price (or tokens but no model) that used tokens; they add nothing to `costUsd`. |
| `p50Ms` | integer or null | Nearest-rank p50 of `durationMs`; null when `requests` is 0. |
| `p95Ms` | integer or null | Same for p95. |

Rules: `totalTokens = promptTokens + completionTokens`; `errors <= requests`;
`unpricedRequests <= requests`.

## New: `StatsReport` (the reply)

| Field | Type | Notes |
| --- | --- | --- |
| `window` | `StatsWindow` | |
| `overall` | `Usage` | |
| `byRoute` | array of `{ route: "react" \| "plan-execute" \| "reflect" \| "unknown", ...Usage }` | One entry per key present in the window, sorted by `requests` descending then key. |
| `byModel` | array of `{ model: string, ...Usage }` | `"unknown"` when no model. A real model named `unknown` is not possible in practice; if it were, it merges there. |

Invariant: in each breakdown, the sum of `requests`, `errors`, token fields and `costUsd` over
the groups equals `overall` (cost within rounding of 6 decimals).

## New: `ModelPrice`

| Field | Type | Notes |
| --- | --- | --- |
| `promptPerMTok` | number | USD per million prompt tokens. |
| `completionPerMTok` | number | USD per million completion tokens. |

Per-record cost = `prompt * promptPerMTok / 1e6 + completion * completionPerMTok / 1e6`.

## Per-record classification (pure `costOf`)

| Record | Cost | Counts as unpriced |
| --- | --- | --- |
| No metrics, or no tokens at all | 0 | no |
| Model ends in `:free` | 0 | no |
| Model with a price | formula above | no |
| Model without a price, or tokens but no model | 0 | yes |

## Storage

`requests` gains `completion_tokens INTEGER` (added by an idempotent `ALTER TABLE` on open) and
the index `requests_started_at` on `started_at`. `CHECK (completion_tokens IS NULL OR completion_tokens >= 0)` is not added to the existing table (SQLite cannot add a CHECK with `ADD COLUMN` on STRICT reliably); the zod schema enforces it on write and read.
