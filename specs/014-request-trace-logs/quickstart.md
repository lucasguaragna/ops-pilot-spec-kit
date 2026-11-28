# Quickstart: Request Trace and JSON Logs

## Automated validation

```bash
npm run typecheck
npm test
```

None of these tests touch `OPSPILOT_DB` or `data/`. The stores use `":memory:"`, and the one restart
test uses a fresh OS temp directory that it removes when it finishes.

| Scenario | Where | Proves |
| --- | --- | --- |
| 200 and 400 replies carry `X-Request-Id`, the body's `requestId` equals it, and the two ids differ | `http/request-trace.test.ts` | US1, FR-001, FR-002 |
| A client-sent `X-Request-Id` is ignored | same | FR-003 |
| Bad JSON (the error handler's 400) and a thrown 500 still carry the id and are stored | same | edge cases |
| `GET /requests/:id` after a 200: metrics equal the reply's, and the trace without `position` deep-equals `reply.trace` | same | US2, SC-003 |
| 502 with a partial trace, 504 with `[]`, 422 and 404 with no metrics | same | US2 scenarios 3 and 4 |
| `GET` with an unknown UUID gives 404 `request_not_found`; `GET` with `abc` gives 400 `invalid_params` | same | FR-011 |
| With `FailingRequestStore`, every reply's status and body are unchanged and one `request_store_failed` line is written | same | FR-008, SC-006 |
| Store contract: round trip, order, empty trace, duplicate id, large payload, rollback, reopen after restart, `CHECK` parity | `store/sqlite-request-store.test.ts`, `testing/fake-request-store.test.ts` | FR-005, FR-006, FR-009 |
| `toRequestRecord` maps each of the 9 outcomes | `http/request-record.test.ts` | FR-004 |
| `toLogLine` output parses as one JSON object; `traceEventFields` covers every type and drops `content`, `args`, `reason`, and step text | `obs/logger.test.ts` | FR-013, FR-014, FR-016 |
| A captured request with a tool call gives `request_started`, then one `trace_event` per event, then `request_finished`, every line with the id, and none with the message, the answer, the args, or the result | `http/request-trace.test.ts` | US3, SC-004 |
| Summary and learning events have no error text and no `userId` | `http/chat-reply.test.ts` | FR-014, FR-015 |
| Test output has no log lines (`settingsFor` uses `silentLogger`) | the whole run | US3 scenario 5 |

## Live validation (optional, needs `OPENROUTER_API_KEY` in `.env`)

```bash
npm run dev | tee /tmp/opspilot.log
```

In another terminal:

```bash
curl -si localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Which alerts are firing?"}' | tee /tmp/reply.txt
ID=$(grep -i '^x-request-id:' /tmp/reply.txt | tr -d '\r' | cut -d' ' -f2)
curl -s localhost:3000/requests/$ID | jq '{outcome, httpStatus, route, metrics, n: (.trace | length)}'
grep "\"requestId\":\"$ID\"" /tmp/opspilot.log | jq -c '{event, node, type, tool}'
```

Expected results:

- The header id equals the body's `requestId`.
- The lookup shows `outcome: "completed"` and the same metrics as the reply.
- Every log line for `$ID` parses with `jq`, and no log line contains the question or the answer.

Checks after that:

- Stop the server, start it again, and repeat the lookup with the same id: it still returns 200
  (SC-002).
- Look up an id that does not exist: `curl -s localhost:3000/requests/00000000-0000-4000-8000-000000000000`
  returns `request_not_found`.
- Send a malformed id: `curl -s localhost:3000/requests/abc` returns `invalid_params`.
