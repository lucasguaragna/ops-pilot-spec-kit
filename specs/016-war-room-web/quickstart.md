# Quickstart: War Room Web

These validation runs prove the feature works end to end. The shapes are in
[contracts/http-api.md](contracts/http-api.md) and [contracts/web-ui.md](contracts/web-ui.md).
The entities and states are in [data-model.md](data-model.md).

## Prerequisites

- Node.js 22.13+, with `npm install` run at the root and in `web/`
- A seeded database (`npm run seed`) and an OpenRouter key in `.env` for the live runs

## 1. Automated checks (must stay green)

The first line checks the API, including `web-contract.test.ts`. The second checks the web's pure
modules. The build runs `check-base`, which fails if any asset is outside `/opspilot/`.

```bash
npm run typecheck && npm test
npm run typecheck --prefix web && npm test --prefix web
npm run build --prefix web
```

Expected: the tests cover the gate (approved, denied, and new keys; abort sets the pending action),
`decide` and its transitions, `isExpired`, `canonicalJson`, the CORS decision, the table-rebuild
migration (run twice, no change the second time), the thread reducer, `toUiError`, `toTraceSteps`,
and settings validation.

## 2. Approval flow over HTTP (no browser)

Start the API on :3000 in one terminal:

```bash
npm run dev
```

Then, in another terminal:

```bash
curl -si localhost:3000/chat -H 'Content-Type: application/json' \
  -d '{"message":"resolve INC-001, the rollback fixed it"}'
```

Expected:

- `HTTP/1.1 202` with `status: "awaiting_approval"`, `pendingAction.tool = "resolve_incident"`,
  and a trace whose last event is `approval_request`;
- `list_incidents` (or the DB) still shows INC-001 open.

```bash
curl -si localhost:3000/approvals/<actionId> -H 'Content-Type: application/json' -d '{"decision":"approve"}'
```

Expected: a `200` whose trace starts with `approval_decision` (approved, with a result); INC-001 is
now resolved; a second decision on the same id gives `409 approval_decided`.

Repeat with a new incident and `"deny"`. Expected: a `200` whose answer says the action was not
taken, and the incident stays open.

Read-only check: `{"message":"what is firing right now?"}` gives a `200` with no approval event.

Blocking check: while an action is pending, `POST /chat` with its `conversationId` gives
`409 approval_pending`.

## 3. CORS

```bash
curl -si -X OPTIONS localhost:3000/chat -H 'Origin: http://localhost:5173' \
  -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type'
```

Expected: `204`, `Access-Control-Allow-Origin: http://localhost:5173`, and the allowed methods and
headers. With `-H 'Origin: http://evil.test'` the reply has no `Access-Control-*` header.

## 4. War room in the browser

Start the war room, then open http://localhost:5173/opspilot/:

```bash
npm run dev --prefix web
```

1. Empty state with example questions. Click one, and the answer appears.
2. "See reasoning" shows the route, the tool calls, and the results; the metrics line shows the
   model, calls, and tokens.
3. Ask to resolve an incident. The approval card appears and focus moves to Approve. Approve: the
   card reads "Approved" and the answer follows. Deny on another one: the card reads "Denied".
4. While a card is pending, the composer is disabled and says why.
5. Gear → enter `not a url` and save: an inline error. Enter `http://localhost:3999` and check the
   connection: "Unreachable or blocked…". Set it back to `http://localhost:3000`, reload, and it
   is still set; the thread was reset.
6. Stop the API and send a message. The turn shows an error with Retry, and the earlier turns are
   still readable.

## 5. Published build on another origin

Serve the build on another origin (http://localhost:4173/opspilot/) and start the API with that
origin allowed, each in its own terminal:

```bash
npm run build --prefix web && npm run preview --prefix web
```

```bash
OPSPILOT_CORS_ORIGINS=http://localhost:4173 npm run dev
```

Expected: the chat, the approval, and the connection check all work from `:4173`. Restart the API
without the variable, and the browser blocks the calls (the console shows a CORS error).

## 6. Accessibility and themes (SC-007)

With the page open, run axe-core (browser extension, or injected through the Playwright MCP) on
four screens: the thread with an answer, the opened trace, a pending approval card, and the
settings dialog. Run it once with the OS in light mode and once in dark mode. Expected: zero
serious or critical issues. Also tab through everything with the keyboard only and check that the
focus ring is visible.
