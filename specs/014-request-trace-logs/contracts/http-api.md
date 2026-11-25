# Contract: HTTP API

## `POST /chat`: what changes

The request body is unchanged.

### Header (every status)

```text
X-Request-Id: 6f1c2a9e-8b0d-4c7e-9f3a-2d5b7e1c4a90
```

- The server sets this header before it parses the body, so the header is on the 200 and on the
  400 (bad JSON or bad body), 404, 422, 500, 502, 503, and 504 replies.
- A client's own `X-Request-Id` is ignored.

### Body (every status)

Every body gains one field, `requestId`. It is a UUID and holds the same value as the header.
Nothing else in the existing shapes changes.

```json
{
  "requestId": "6f1c2a9e-8b0d-4c7e-9f3a-2d5b7e1c4a90",
  "conversationId": "…",
  "answer": "Two alerts are firing.",
  "stopReason": "completed",
  "trace": [ … ],
  "metrics": { … }
}
```

```json
{
  "requestId": "6f1c2a9e-8b0d-4c7e-9f3a-2d5b7e1c4a90",
  "error": "invalid_body",
  "message": "The request body is invalid",
  "issues": [ … ]
}
```

These schemas validate the bodies in `http/schemas.ts`:

| Schema | Applies to |
| --- | --- |
| `RequestIdField = z.object({ requestId: z.uuid() })` | shared field |
| `ChatReplyWithId = ChatReply.extend(RequestIdField.shape)` | 200 |
| `ChatErrorReply = ErrorReply.and(RequestIdField)` | every non-200 `/chat` body, including the error handler's 400 and 500 |

## `GET /requests/:id` (new)

### 200

```json
{
  "requestId": "6f1c2a9e-8b0d-4c7e-9f3a-2d5b7e1c4a90",
  "conversationId": "0b7d…",
  "route": "react",
  "routeSource": "router",
  "outcome": "completed",
  "httpStatus": 200,
  "startedAt": "2026-11-25T19:20:01.123Z",
  "durationMs": 2310,
  "error": null,
  "metrics": {
    "llmCalls": 3, "latencyMs": 2280, "historyMessages": 0, "recalledMemories": 0,
    "promptTokens": 1840, "modelUsed": "openai/gpt-4o-mini",
    "contextBreakdown": { "system": 210, "tools": 380, "history": 0, "memories": 0, "message": 9, "total": 599 }
  },
  "trace": [
    { "position": 0, "node": "router", "type": "route", "route": "react", "reason": "…", "source": "router" },
    { "position": 1, "node": "react", "type": "action", "tool": "list_alerts", "args": { "status": "firing" } },
    { "position": 2, "node": "react", "type": "observation", "tool": "list_alerts", "content": "[…]" },
    { "position": 3, "node": "response", "type": "answer", "content": "Two alerts are firing." }
  ]
}
```

- `trace` is ordered by `position`, ascending, and may be `[]`.
- For each item, dropping `position` gives an event that matches `TraceEventSchema` exactly. The
  list without positions equals the `trace` the chat reply carried.
- `error` is `{ "name": string }` or `null`: only the class name. The stored message (research R4)
  is never returned, because the chat reply hid it too (FR-011). `metrics` is an object or `null`.
  [data-model.md](../data-model.md) says when each is set.
- The reply is parsed with `RequestReply` before it is sent. The schema is built from
  `RequestRecordSchema` and `trace: z.array(z.object({ position }).and(TraceEventSchema))`.

### 400: malformed id

```json
{ "error": "invalid_params", "message": "The request id is invalid", "issues": [ { "path": ["id"], "message": "Invalid UUID" } ] }
```

### 404: unknown id

```json
{ "error": "request_not_found", "message": "Request not found: 6f1c…", "requestId": "6f1c…" }
```

This 404 comes from the domain error `RequestNotFoundError`, which is translated only in
`request-controller.ts`.

### 500

The 500 has the existing `internal` body. It carries no request id, because a lookup is not a
chat request.

These two shapes are validated with `LookupErrorReply`, a discriminated union of `invalid_params`,
`request_not_found`, and `internal`.

## Status and outcome table for `POST /chat`

| Status | `error` / `stopReason` | Record `outcome` | Record `error` | Record `metrics` | Record trace |
| --- | --- | --- | --- | --- | --- |
| 200 | `completed` / `iteration_limit` | same | null | set | reply trace |
| 400 | `invalid_body` | `invalid_body` | null | null | `[]` |
| 404 | `conversation_not_found` | same | null | null | `[]` |
| 422 | `unknown_strategy` | same | null | null | `[]` |
| 500 | `internal` | `internal` | thrown class and message | null | `[]` |
| 502 | `run_failed` | same | `RunError` | partial or null | partial or `[]` |
| 503 | `model_unavailable` | same | `RunError` | partial or null | partial or `[]` |
| 504 | `timeout` | same | null | null | `[]` |
