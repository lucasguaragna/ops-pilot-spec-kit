# Contract: JSON Log Lines

## Format

The logger writes one JSON object per line on the HTTP app's stdout. A line holds only these
fields, so none of them can contain a newline:

- strings that are names, ids, or timestamps;
- numbers, booleans, and `null`.

Every line has these common fields:

| Field | Type | Notes |
| --- | --- | --- |
| `at` | ISO-8601 string | from the logger's clock |
| `level` | `"info"` \| `"error"` | |
| `event` | string | one of the event names below |
| `requestId` | UUID | present on every event that belongs to a `/chat` request (all below) |

## Events and their allowed fields

Only the fields listed here can appear. `toLogLine` builds each line field by field from this
table, so it never spreads an input object into the output.

| `event` | Level | Allowed fields besides the common ones |
| --- | --- | --- |
| `request_started` | info | `method`, `path` |
| `trace_event` | info | `position`, `node`, `type`, plus the trace metadata below |
| `request_finished` | info, or error when the status is 500 or higher | `conversationId`, `outcome`, `httpStatus`, `durationMs`, `route`, `routeSource`, `llmCalls`, `promptTokens`, `modelUsed`, `traceEvents` |
| `run_failed` | error | `errorName`, `cause` (class name), `httpStatus` |
| `request_failed` | error | `errorName` (500 path: an unexpected throw, including `EmbeddingError`) |
| `request_store_failed` | error | `errorName` |
| `summary_stored` | info | `conversationId`, `absorbed`, `droppedSecrets` |
| `summary_failed` | error, or info when the reason is `empty` or `conflict` | `conversationId`, `reason`, `errorName` (reason `thrown` only), `timeoutMs` (reason `timeout` only) |
| `learning_saved` | info | `memoryId` |
| `learning_duplicate` | info | `memoryId` |
| `learning_skipped` | info | `reason` (never `no_learning`, which writes no line) |
| `learning_failed` | error | `reason` (`timeout` or `thrown`), `errorName` (when thrown), `timeoutMs` (when timed out) |

### Trace metadata (`traceEventFields`, an exhaustive switch)

| Trace `type` | Extra fields |
| --- | --- |
| `thought` | none |
| `action` | `tool` |
| `observation` | `tool` |
| `plan` | `steps` (count, not text) |
| `critique` | `approved`, `fix` (when present) |
| `answer` | none |
| `summarize` | `absorbed` |
| `route` | `route`, `source` |
| `fallback` | `from`, `to`, `error` (a class name) |

## Never logged (FR-014)

These values are never logged, even when an event carries them:

- `message`, `content`, `answer`, `args`, `reason` on a route event, and the text of plan steps;
- the error message (`error.message`, `RunError.message`);
- `userId`;
- any setting value, such as the API key, the model settings, or `OPSPILOT_DB`.

## Order for one request

```text
request_started
[summary_* lines, when the context node summarized]
[run_failed | request_failed]
[request_store_failed]
trace_event (position 0) … trace_event (position N-1)
request_finished
[learning_* lines, later, from the background task]
```

## Logger API (`src/obs/logger.ts`)

```ts
type LogEvent = /* discriminated union on `event`, one member per row above */;
function toLogLine(event: LogEvent, at: Date): string;     // pure
function traceEventFields(event: NodeTraceEvent): Record<string, string | number | boolean>; // pure
interface Logger { log(event: LogEvent): void }
function createLogger(sink: (line: string) => void, clock?: () => Date): Logger;
const stdoutLogger: Logger;                                // sink: process.stdout.write(line + "\n")
```

Test helpers live in `src/testing/capture-logger.ts`:

- `silentLogger` drops every line.
- `captureLogger()` returns `{ logger, lines: string[], events(): object[] }`.
