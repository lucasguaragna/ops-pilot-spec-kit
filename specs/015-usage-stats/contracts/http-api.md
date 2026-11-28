# Contract: HTTP API

## `GET /stats` (new)

Read-only. It has no request context: it creates no request id, stores no record, writes no log
line, and is not counted in its own numbers.

### Query

| Param | Type | Default | Rule |
| --- | --- | --- | --- |
| `since` | string | `24h` | `^[1-9][0-9]*[mhd]$`: minutes, hours, or days. |

### 200

```json
{
  "window": { "since": "24h", "from": "2026-11-27T12:00:00.000Z", "to": "2026-11-28T12:00:00.000Z" },
  "overall": {
    "requests": 10, "errors": 2,
    "promptTokens": 5200, "completionTokens": 900, "totalTokens": 6100,
    "costUsd": 0.0042, "unpricedRequests": 0,
    "p50Ms": 1800, "p95Ms": 9400
  },
  "byRoute": [
    { "route": "react", "requests": 7, "errors": 1, "promptTokens": 3000, "completionTokens": 500,
      "totalTokens": 3500, "costUsd": 0.002, "unpricedRequests": 0, "p50Ms": 1500, "p95Ms": 4000 }
  ],
  "byModel": [
    { "model": "vendor/model:free", "requests": 6, "errors": 0, "promptTokens": 2000, "completionTokens": 300,
      "totalTokens": 2300, "costUsd": 0, "unpricedRequests": 0, "p50Ms": 1200, "p95Ms": 3000 }
  ]
}
```

An empty window gives zero counts, `costUsd: 0`, `p50Ms: null`, `p95Ms: null`, and empty
`byRoute` and `byModel`.

### 400: invalid `since`

```json
{
  "error": "invalid_query",
  "message": "since must be a whole number followed by m, h, or d, for example 24h",
  "issues": [{ "path": ["since"], "message": "…" }]
}
```

Applies to `banana`, `0h`, `-3h`, `1.5h`, `24`, an empty value, and a repeated `since`.

### 500

`{ "error": "internal", "message": "Internal server error" }` from the existing error handler,
for example when the store fails.

### Schemas (`http/schemas.ts`)

| Schema | Applies to |
| --- | --- |
| `StatsQuery = z.object({ since: z.string().regex(...).default("24h") })` | the query |
| `StatsReply` | the 200 body, parsed before it is sent |
| `StatsErrorReply` | `invalid_query` and `internal` |

## `POST /chat` and `GET /requests/:id`: what changes

`metrics` gains `completionTokens` (integer or null). Nothing else changes.

## Store interface

```ts
listSince(startIso: string): RequestRecord[]   // started_at >= startIso, oldest first, no trace
```
