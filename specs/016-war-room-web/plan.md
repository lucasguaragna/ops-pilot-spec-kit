# Implementation Plan: War Room Web

**Branch**: `016-war-room-web` | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/016-war-room-web/spec.md`

## Summary

A single-screen war room in `web/` (Vite, React, TypeScript) talks to the existing `POST /chat`.
It shows each answer with a "see reasoning" panel that renders every typed trace event, and a gear
dialog for the API address. The build is served under `/opspilot/`.

On the API side, three things are added:

- a human approval step for `open_incident` and `resolve_incident`: a tool-level gate pauses the
  run and replies 202 with the pending action, and `POST /approvals/:id` approves or denies it,
  runs the held tool once, and replays the message to finish the answer (research R1);
- the new trace events, request outcomes, and the `pending_actions` table, with an idempotent
  migration for the `CHECK` lists (R3);
- a CORS middleware built on a pure function, configured by `OPSPILOT_CORS_ORIGINS` (R4).

## Technical Context

**Language/Version**: TypeScript ESM, `strict: true`. API on Node.js 22.13+. Web on the current
browsers' ES2022.

**Primary Dependencies**:

- API: Express, `zod`, `node:sqlite`, LangChain/LangGraph (already used). No new dependency.
- Web: `vite`, `react`, `react-dom`, `@vitejs/plugin-react`, `typescript`, `zod`, `tsx` (dev).
  Exact versions are pinned at install.

**Storage**:

- new table `pending_actions`;
- `trace_events.type` and `requests.outcome` CHECK lists extended through a table rebuild;
- web: `localStorage` for settings only.

**Testing**: `node:test` via `tsx` for both packages. The root `src/http/web-contract.test.ts`
parses API replies with the web's schemas. The UI is checked with the quickstart browser runs and
axe-core.

**Target Platform**: the existing Express service; a static site serving `web/dist` under
`/opspilot/`.

**Project Type**: web application (the existing API at the root, plus the new `web/` frontend).

**Performance Goals**: the page is interactive in under 2 s on a local build; the UI adds no
noticeable delay on top of the copilot's run time (SC-001).

**Constraints**:

- one live pending action per conversation, which expires after 15 minutes;
- the held tool runs exactly once;
- no secrets in the web build;
- CORS without credentials;
- every query a prepared statement.

**Scale/Scope**: class and on-call use; one API process; one screen; 12 trace kinds rendered.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
| --- | --- | --- |
| I. Layered MVC | Pass | API: `approval-controller` → `approval-service` → `PendingActionStore` (Model); the CORS middleware sits at the edge. Web: `views/` → `services/` → `model/`. |
| II. Validated Boundaries | Pass | `DecisionRequest`, `:id`, and `OPSPILOT_CORS_ORIGINS` are parsed with zod; the 202 and the decision replies are parsed before they are sent. The web parses every reply with zod (FR-006) and the stored settings too. |
| III. Domain Errors at the Edge | Pass | The four `Approval*Error` classes are translated only in the controllers. The web maps errors in `toUiError`. |
| IV. Pure Functions | Pass | Pure: `actionKey`, `canonicalJson`, `decide`, `isExpired`, `chainDecisions`, `corsDecision`, the thread reducer, `toUiError`, `toTraceSteps`, settings parsing. Effects (tool run, SQLite, `fetch`, `localStorage`) stay in services and stores, with `clock`, `fetch`, and `Storage` injected. |
| V. Tested and Green | Pass | Every pure function and the new endpoint ship with tests. Both packages' `typecheck` and `test` must pass. |
| Persistence rules | Pass | The new table has `CHECK`s on `tool` and `state`. The rebuild migration is idempotent and transactional. All SQL is constant with bound parameters. Tests use `:memory:`. The store stays behind an interface. |
| Stack | Pass, with a note | The API stack is unchanged. The web adds a separate frontend package; it does not replace any part of the stack (see Complexity Tracking). |

Re-check after design: still passes. The design keeps `node:sqlite` only (R1 rejected the
`better-sqlite3` checkpointer) and `node:test` only (R6 rejected Vitest).

## Project Structure

### Documentation (this feature)

```text
specs/016-war-room-web/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-api.md
│   └── web-ui.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── agents/
│   ├── approval-gate.ts          # gateWriteTools, ApprovalHolder, actionKey, canonicalJson (+ test)
│   └── tools.ts                  # unchanged; the gate wraps its output
├── domain/
│   ├── types.ts                  # + approval_request, approval_decision
│   ├── schemas.ts                # + outcomes, PendingAction schema
│   ├── errors.ts                 # + Approval*Error
│   └── approval.ts               # decide, isExpired, chainDecisions (+ test)
├── http/
│   ├── cors.ts                   # corsDecision + middleware (+ test)
│   ├── approval-controller.ts    # POST /approvals/:id
│   ├── approval-service.ts       # decide, run held tool, replay via chat-service (+ test)
│   ├── chat-service.ts           # wires the gate and holder; 202 outcome; blocks on pending
│   ├── chat-reply.ts             # 202 and new error replies
│   ├── schemas.ts                # ApprovalReply, DecisionRequest, new trace events and errors
│   ├── server.ts                 # cors middleware, the new route, pendingActions in settings
│   └── web-contract.test.ts      # API replies parse with web/src/model/api-schemas.ts
├── store/
│   ├── pending-action-store.ts   # interface
│   ├── sqlite-pending-action-store.ts (+ contract test)
│   └── sqlite-request-store.ts   # CHECK-list rebuild migration
├── stats/compute-stats.ts        # awaiting_approval is not an error
└── index.ts                      # OPSPILOT_CORS_ORIGINS, open the pending-action store

web/
├── package.json  tsconfig.json  vite.config.ts  index.html
└── src/
    ├── main.tsx
    ├── styles/tokens.css  styles/app.css    # tokens per .claude/rules/design.md
    ├── model/
    │   ├── api-schemas.ts        # zod mirror of the contract
    │   ├── thread.ts             # reducer (+ test)
    │   ├── errors.ts             # toUiError (+ test)
    │   ├── trace-view.ts         # toTraceSteps, metricsSummary (+ test)
    │   ├── approval-view.ts      # card labels per tool (+ test)
    │   └── settings.ts           # parse and default (+ test)
    ├── services/
    │   ├── api-client.ts         # postChat, postDecision, checkConnection; fetch injected (+ test)
    │   └── settings-storage.ts   # Storage injected, try/catch (+ test)
    └── views/
        ├── App.tsx  Thread.tsx  Turn.tsx  TraceView.tsx  ApprovalCard.tsx
        ├── Composer.tsx  SettingsDialog.tsx  EmptyState.tsx
        └── use-war-room.ts       # reducer + services wiring

docs/openapi.yaml                 # 202, /approvals/{id}, new trace events and errors
CLAUDE.md                         # web commands and OPSPILOT_CORS_ORIGINS
```

**Structure Decision**: The API stays the single root project. The frontend is a sibling package
in `web/`, with its own `package.json`, so the root `npm test` and `typecheck` do not pull in
browser types. The only link between the two is the contract test.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| A second package (`web/`) with a frontend stack | The user asked for a Vite, React, and TypeScript war room, published apart from the API | Serving HTML from Express would tie the page to the API origin, and User Story 5 needs it on another origin under `/opspilot/` |
| A table rebuild migration | The SQLite `CHECK` lists on `trace_events.type` and `requests.outcome` cannot be altered in place | Dropping the CHECKs would break the persistence rule that closed fields are enforced in the database |
