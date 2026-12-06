# HTTP Contract Changes: War Room Web

Existing shapes (`ChatReplyWithId`, `ChatErrorReply`, `TraceEventSchema`, `MetricsSchema`) stay as
they are, apart from the additions below. `docs/openapi.yaml` is updated to match.

## Trace events (added to `TraceEventSchema`)

```json
{ "node": "react", "type": "approval_request", "actionId": "7b0c…", "tool": "resolve_incident",
  "args": { "id": "INC-001", "summary": "Rolled back deploy 4812" } }

{ "node": "context", "type": "approval_decision", "actionId": "7b0c…", "decision": "approved",
  "result": "{\"id\":\"INC-001\",\"status\":\"resolved\",…}" }
```

`result` is present only when the decision is `approved`.

## `POST /chat`, new reply: 202 awaiting approval

```json
{
  "requestId": "uuid",
  "conversationId": "uuid",
  "status": "awaiting_approval",
  "pendingAction": {
    "actionId": "uuid",
    "tool": "open_incident",
    "args": { "service": "payments-worker", "title": "Queue backlog", "severity": "critical" },
    "expiresAt": "2026-11-28T18:15:00.000Z"
  },
  "trace": [ "…events up to and including approval_request…" ],
  "metrics": { "…same MetricsSchema…" }
}
```

Schema name: `ApprovalReply` (`ChatAwaitingReply` plus `RequestIdField`). The `X-Request-Id`
header equals `requestId`, as on every `/chat` reply.

## `POST /chat`, new error: 409 approval pending

The conversation already has a live pending action.

```json
{ "requestId": "uuid", "error": "approval_pending", "message": "Decide the pending action first",
  "conversationId": "uuid", "actionId": "uuid" }
```

## `POST /approvals/:id`, new endpoint

Request body (zod `DecisionRequest`):

```json
{ "decision": "approve" }
```

`decision` is `"approve"` or `"deny"`. `:id` must be a uuid.

The endpoint runs under the same request context as `/chat`: it gets its own `requestId`, the
`X-Request-Id` header, a request record, the timeout, and the logs.

| Status | Body | When |
| --- | --- | --- |
| 200 | `ChatReplyWithId` | the replayed run answered; trace starts with `approval_decision` |
| 202 | `ApprovalReply` | the replayed run hit another write call (next action of the chain) |
| 400 | `invalid_body` | bad `:id` or body |
| 404 | `{ error: "approval_not_found", message, actionId }` | unknown action |
| 409 | `{ error: "approval_decided", message, actionId, state }` | already approved or denied |
| 410 | `{ error: "approval_expired", message, actionId }` | older than 15 minutes |
| 4xx/5xx | the existing `/chat` errors (`run_failed`, `model_unavailable`, `timeout`, `internal`) | the replay failed; on approve the tool already ran and its result is kept |

Every error body carries `requestId`, as `/chat` errors do.

## `GET /requests/:id`

No shape change. The record shows outcome `awaiting_approval` with status 202, and its trace
includes the approval events. The decision request has its own record.

## CORS (all routes)

| Request | Response headers |
| --- | --- |
| Any, `Origin` in `OPSPILOT_CORS_ORIGINS` | `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`, `Access-Control-Expose-Headers: X-Request-Id` |
| `OPTIONS`, allowed origin | `204`, plus `Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`, `Access-Control-Max-Age: 600` |
| `Origin` not allowed, or no `Origin` | no CORS headers; the request is otherwise handled as usual |

The default `OPSPILOT_CORS_ORIGINS` is `http://localhost:5173`.
