# Quickstart: Usage Stats

## Automated validation

```bash
npm run typecheck
npm test
```

No test touches `OPSPILOT_DB` or `data/`; stores use `":memory:"`.

| Scenario | Where | Proves |
| --- | --- | --- |
| `completionTokensOf` sums `output_tokens`, returns undefined when none reported | `context/tokens.test.ts` | FR-005, FR-011 |
| The counter sums completion tokens and leaves null when nothing reported | `agents/llm-counter.test.ts` | FR-011 |
| `parseSince`: `15m`, `24h`, `7d` ok; `0h`, `-3h`, `1.5h`, `banana`, empty fail | `stats/since.test.ts` | FR-002 |
| `percentile`: one value, even and odd counts, empty gives null | `stats/percentile.test.ts` | FR-008 |
| `costOf`: `:free` is 0, priced model matches the formula, unpriced is flagged | `stats/compute-stats.test.ts` | FR-006, FR-007 |
| `computeStats`: totals, errors per outcome, tokens, p50/p95 equal hand values | same | US1, SC-001 |
| Groups add up to the overall; "unknown" group holds route-less and model-less records | same | FR-009, FR-010, SC-002 |
| Empty set gives zeros and null percentiles | same | US1 scenario 5, SC-005 |
| Boundary: a record exactly at `from` is counted, one millisecond before is not | same | edge case |
| Store contract: `listSince` filters, orders, and returns no trace; saves `completionTokens` | `store/sqlite-request-store.test.ts`, `testing/fake-request-store.test.ts` | FR-001, FR-011 |
| A database file created with the old schema opens, gains the column, and old rows read null | `store/sqlite-request-store.test.ts` (temp dir, removed after) | R2 |
| `GET /stats` with data, with no `since`, with `since=7d`; bad values give 400 `invalid_query` | `http/stats.test.ts` | US1, US4, FR-014 |
| Calling `/stats` stores nothing and does not change a second call's numbers | same | FR-012 |
| A chat request on a scripted model shows up in `/stats` with its tokens | same | end to end |
| 10,000 stored records summarize in under 1 second | `stats/compute-stats.test.ts` | SC-006 |

## Live validation (optional, needs `OPENROUTER_API_KEY` in `.env`)

```bash
npm run dev
```

In another terminal, after a few chat requests:

```bash
curl -s 'localhost:3000/stats?since=24h' | jq '{window: .window.since, overall, routes: [.byRoute[] | {route, requests}], models: [.byModel[] | {model, requests, costUsd}]}'
curl -s -o /dev/null -w '%{http_code}\n' 'localhost:3000/stats?since=banana'
```

Expected: the first call prints one compact summary whose `overall.requests` equals the sum of
the route counts and the sum of the model counts; a `:free` model shows `costUsd: 0`. The second
call prints `400`.
