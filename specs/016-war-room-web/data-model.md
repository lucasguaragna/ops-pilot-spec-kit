# Data Model: War Room Web

## API side

### PendingAction (new table `pending_actions`)

A write tool call held for an engineer's decision.

| Field | Column | Type | Rules |
| --- | --- | --- | --- |
| `actionId` | `id` | TEXT PK | uuid |
| `conversationId` | `conversation_id` | TEXT NOT NULL | the conversation of the run; it may not have stored messages yet |
| `requestId` | `request_id` | TEXT NOT NULL | the request that produced the 202 |
| `previousActionId` | `previous_action_id` | TEXT NULL | the earlier action of the same chain, when this one came from a replay |
| `message` | `message` | TEXT NOT NULL | the engineer's original chat message, replayed on decision |
| `strategy` | `strategy` | TEXT NULL | the route override of the original request, if any |
| `userId` | `user_id` | TEXT NULL | the original `userId`, if any |
| `tool` | `tool` | TEXT NOT NULL | `CHECK (tool IN ('open_incident', 'resolve_incident'))` |
| `args` | `args` | TEXT NOT NULL | `CHECK (json_valid(args))`; validated with the tool's zod schema on read |
| `state` | `state` | TEXT NOT NULL | `CHECK (state IN ('pending', 'approved', 'denied', 'expired'))` |
| `result` | `result` | TEXT NULL | the tool's text result, set only when approved |
| `createdAt` | `created_at` | TEXT NOT NULL | ISO 8601 |
| `decidedAt` | `decided_at` | TEXT NULL | ISO 8601 |

Table-level checks: `(state = 'approved') = (result IS NOT NULL)`, and
`(state = 'pending') = (decided_at IS NULL)`.

Index: `pending_actions(conversation_id, state)`, which serves the "one live pending action per
conversation" check.

**State transitions** (pure function `decide(action, decision, now)`):

```text
pending --approve (not expired)--> approved   (tool runs once; result stored)
pending --deny    (not expired)--> denied
pending --any decision, expired--> expired    (410; nothing runs)
approved | denied | expired --any decision--> unchanged (409 approval_decided, or 410 for expired)
```

`isExpired(action, now)` is `now - createdAt >= 15 min` while the state is `pending`.

**Chain**: `previousActionId` links the actions of one original message. `chainDecisions(actions)`
walks the chain and returns the gate seed `{ approved: Map<key, result>, denied: Set<key> }`.

### Gate key

`actionKey(tool, args)` = `tool + ":" + canonicalJson(args)`. `canonicalJson` sorts object keys
recursively, so `{a, b}` and `{b, a}` give the same key. It is pure and tested.

### ApprovalHolder (per run, in memory)

`{ pending: { tool, args } | undefined }` plus the run-scoped `AbortController`. The gate sets
`pending` once, appends the `approval_request` trace event, and aborts. A second write call in the
same run cannot happen, because the run is already aborted.

### Trace events (additions to `TraceEvent`, `TRACE_EVENT_TYPES`, and `trace_events` CHECK)

```ts
| { type: "approval_request"; actionId: string; tool: "open_incident" | "resolve_incident"; args: Record<string, unknown> }
| { type: "approval_decision"; actionId: string; decision: "approved" | "denied"; result?: string }
```

### Request outcomes (additions to `requests.outcome` CHECK and the domain enum)

| Outcome | HTTP | Counted as error in `/stats` |
| --- | --- | --- |
| `awaiting_approval` | 202 | no |
| `approval_pending` | 409 | yes |
| `approval_not_found` | 404 | yes |
| `approval_decided` | 409 | yes |
| `approval_expired` | 410 | yes |

### Domain errors (`src/domain/errors.ts`)

- `ApprovalPendingError(conversationId, actionId)`
- `ApprovalNotFoundError(actionId)`
- `ApprovalDecidedError(actionId, state)`
- `ApprovalExpiredError(actionId)`

They are translated to HTTP only in the controllers (principle III).

### Configuration

`OPSPILOT_CORS_ORIGINS`: a comma-separated list of origins. Each item is trimmed and must be an
`http(s)://host[:port]` with no path. The default is `http://localhost:5173`. An invalid list stops
the start with a message that names the setting, never the value (as `PORT` does today).

## Web side (`web/src/model/`)

### Settings

```ts
{ apiUrl: string }   // absolute http(s) URL, no trailing slash
```

Stored under `localStorage["opspilot.settings.v1"]`. Read and write are wrapped in try/catch; an
unreadable or invalid value falls back to the default.

### Conversation and Turn (thread state, pure reducer)

```ts
type Thread = { conversationId: string | null; turns: Turn[]; pendingActionId: string | null };

type Turn = {
  id: string;                    // client id
  message: string;
  state:
    | { kind: "sending" }
    | { kind: "answered"; reply: ChatReply }            // 200, stopReason "completed"
    | { kind: "gave_up"; reply: ChatReply }             // 200, stopReason "iteration_limit"
    | { kind: "awaiting"; approval: ApprovalCard }      // 202
    | { kind: "failed"; error: UiError; trace?: TraceStep[]; retryable: boolean };
};

type ApprovalCard = {
  actionId: string;
  tool: "open_incident" | "resolve_incident";
  args: Record<string, unknown>;
  status: "pending" | "sending" | "approved" | "denied" | "gone" | { kind: "error"; error: UiError };
  trace: TraceStep[];
};
```

Reducer actions: `send`, `replyReceived(status, body)`, `requestFailed(error)`, `decide(actionId,
decision)`, `decisionReplied(status, body)`, `newConversation`, `apiUrlChanged`. Rules:

- `send` is ignored while a turn is `sending` or `pendingActionId` is set (FR-003, FR-016);
- `apiUrlChanged` and `newConversation` reset the thread (FR-022, FR-002);
- a `conversation_not_found` error clears `conversationId` (edge case).

### UiError (error mapping, pure)

`toUiError(status, body)` maps each `ErrorReply.error` and each network failure to
`{ title, detail, retryable }`. It never shows raw bodies. For example, `timeout` becomes "The
copilot took longer than 3 minutes" and is retryable; `invalid_body` is not retryable.

### TraceStep view model (pure)

`toTraceSteps(trace)` maps each event to `{ kind, node, label, summary, body?, collapsed }`. Long
`content` and `args` JSON (over 400 characters) start collapsed (FR-012). Unknown kinds become
`{ kind: "unknown", rawType }` (FR-011). `metricsSummary(metrics)` gives model, calls, duration,
and tokens, with "not reported" for `null` (FR-010).
