# Data Model: Request Trace and JSON Logs

## Request context (in memory, one per `POST /chat`)

The middleware stores the request context in `res.locals`.

| Field | Type | Notes |
| --- | --- | --- |
| `requestId` | UUID string | `settings.newRequestId()`, default `randomUUID` |
| `startedAt` | `Date` | `settings.clock()` when the middleware runs |

## Request outcome

`RequestOutcome` is a closed enum of 9 values, each derived from the validated reply body:

| Outcome | HTTP status | Derived from |
| --- | --- | --- |
| `completed` | 200 | `body.stopReason` |
| `iteration_limit` | 200 | `body.stopReason` |
| `invalid_body` | 400 | `body.error` |
| `conversation_not_found` | 404 | `body.error` |
| `unknown_strategy` | 422 | `body.error` |
| `internal` | 500 | `body.error` |
| `run_failed` | 502 | `body.error` |
| `model_unavailable` | 503 | `body.error` |
| `timeout` | 504 | `body.error` |

## RequestRecord (domain, `domain/schemas.ts`)

| Field | Type | Rule |
| --- | --- | --- |
| `requestId` | UUID string | primary key |
| `conversationId` | string \| null | `body.conversationId` when present; no foreign key (a 404 names an unknown id) |
| `route` | `Route` \| null | from the first `route` trace event |
| `routeSource` | `RouteSource` \| null | null exactly when `route` is null |
| `outcome` | `RequestOutcome` | see the table above |
| `httpStatus` | integer from 100 to 599 | the status that was sent |
| `startedAt` | ISO-8601 string | from the context |
| `durationMs` | integer, 0 or more | finish clock minus `startedAt` |
| `error` | `{ name, message }` \| null | set only for `run_failed`, `model_unavailable`, and `internal` (research R4) |
| `metrics` | HTTP `Metrics` \| null | `body.metrics`; null on 400, 404, 422, 500, and 504, and on a 502 or 503 without partial metrics |

`Metrics` is the existing HTTP shape:

- `llmCalls`, `latencyMs`, `historyMessages`, `recalledMemories`, `promptTokens`, and `modelUsed`;
- `contextBreakdown`, with `system`, `tools`, `history`, `memories`, `message`, and `total`.

## StoredTraceEvent

A `StoredTraceEvent` is an existing `NodeTraceEvent` plus `position`.

| Field | Type | Rule |
| --- | --- | --- |
| `position` | integer, 0 or more | index in the reply's trace; unique per request |
| `node` | `NodeName` | `context`, `router`, `react`, `plan-execute`, `reflect`, or `response` |
| `type` | trace event type | `thought`, `action`, `observation`, `plan`, `critique`, `answer`, `summarize`, `route`, or `fallback` |
| other fields | from the event | stored whole, never truncated |

Invariant (SC-003): dropping `position` from each stored event gives a list equal to the reply's
`trace`, element by element.

## SQLite schema (`REQUEST_SCHEMA`, idempotent, same `OPSPILOT_DB` file)

```sql
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  conversation_id TEXT,
  route TEXT CHECK (route IN ('react', 'plan-execute', 'reflect')),
  route_source TEXT CHECK (route_source IN ('router', 'override', 'fallback')),
  outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'iteration_limit', 'invalid_body',
    'unknown_strategy', 'conversation_not_found', 'run_failed', 'model_unavailable', 'timeout',
    'internal')),
  http_status INTEGER NOT NULL CHECK (http_status BETWEEN 100 AND 599),
  started_at TEXT NOT NULL,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  error_name TEXT,
  error_message TEXT,
  llm_calls INTEGER,
  latency_ms INTEGER,
  history_messages INTEGER,
  recalled_memories INTEGER,
  prompt_tokens INTEGER,
  model_used TEXT,
  context_breakdown TEXT CHECK (context_breakdown IS NULL OR json_valid(context_breakdown)),
  CHECK ((route IS NULL) = (route_source IS NULL)),
  CHECK ((error_name IS NULL) = (error_message IS NULL)),
  CHECK ((llm_calls IS NULL) = (context_breakdown IS NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS trace_events (
  request_id TEXT NOT NULL REFERENCES requests(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  node TEXT NOT NULL CHECK (node IN ('context', 'router', 'react', 'plan-execute', 'reflect', 'response')),
  type TEXT NOT NULL CHECK (type IN ('thought', 'action', 'observation', 'plan', 'critique',
    'answer', 'summarize', 'route', 'fallback')),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (request_id, position)
) STRICT;
```

- `payload` is the event without `node` and `type`, as JSON. On read, the row is put back
  together as `{ position, node, type, ...JSON.parse(payload) }`.
- The primary key on `trace_events` already serves `ORDER BY position` for one request, so the
  table needs no extra index.
- A parity test checks each `CHECK` list against `NODE_NAMES`, `ROUTES`, the trace event types,
  and `REQUEST_OUTCOMES`.

## Lifecycle

```text
middleware: id + startedAt + header + request_started
   -> controller/handler: reply built and validated (+ requestId)
   -> recordRequest: toRequestRecord (pure)
        -> store.save(record, trace)          [one transaction]
             ok   -> nothing to log
             fail -> log request_store_failed (errorName)
        -> log trace_event × N, then request_finished
   -> res.json(body)
```

A record is never updated or deleted; there is no retention.

## LogEvent (`obs/logger.ts`)

The `LogEvent` union and the allowed fields per event are in
[contracts/log-lines.md](contracts/log-lines.md).
