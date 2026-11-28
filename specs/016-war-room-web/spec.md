# Feature Specification: War Room Web

**Feature Branch**: `016-war-room-web`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "War room web/ (Vite+react+TS) com as instructions de design: chat ->
/chat, com \"ver raciocínio\" abrindo o trace tipado. 202 vira cartão aprovar/negar; engrenagem com
URL da API; base /opspilot/; CORS"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Talk to the copilot from a browser (Priority: P1)

An on-call engineer opens the war room page and types a question such as "what is firing right
now?". The message goes to the copilot, and the answer appears in a conversation thread. Follow-up
messages continue the same conversation, so the copilot keeps the context of earlier turns.

**Why this priority**: The chat is the core of the war room. Without it, nothing else on the page
has a purpose. It also delivers value alone: engineers no longer need a terminal or an HTTP client
to use the copilot.

**Independent Test**: Start the API, open the page, send a message, and check that the answer from
the copilot appears in the thread. Send a second message that depends on the first ("and the oldest
one?") and check that the answer uses the earlier context.

**Acceptance Scenarios**:

1. **Given** the page is open and the API is reachable, **When** the engineer sends "what is firing
   right now?", **Then** their message appears in the thread at once, a working indicator shows
   while the copilot runs, and the copilot's answer replaces the indicator when it arrives.
2. **Given** a conversation with one completed turn, **When** the engineer sends a follow-up,
   **Then** the follow-up continues the same conversation on the API side.
3. **Given** a conversation in progress, **When** the engineer starts a new conversation, **Then**
   the thread is cleared and the next message starts a fresh conversation.
4. **Given** the copilot stopped at its iteration limit without an answer, **When** the reply
   arrives, **Then** the thread shows that the copilot gave up, not an empty bubble.
5. **Given** an empty thread, **When** the page loads, **Then** it shows an empty state that
   explains what the copilot can do and offers two or three example questions that can be sent
   with one click.

---

### User Story 2 - See how the copilot reasoned (Priority: P1)

Under each copilot answer there is a "see reasoning" control. Opening it shows the run's trace
step by step: which route was taken and why, the plan, each thought, each tool call with its
arguments, each tool result, critiques, history summaries, and model fallbacks. Each kind of step
has its own clear look, so the engineer can tell a tool call from a thought at a glance. The panel
also shows the run's key numbers: model used, number of model calls, duration, and tokens.

**Why this priority**: On-call engineers must trust what the copilot did before acting on it,
especially when it opened or resolved an incident. The trace is what makes the answer auditable.

**Independent Test**: Send a message that makes the copilot call at least one tool, open "see
reasoning", and check that every trace step returned by the API is shown in order, with the right
look for its kind, and that tool arguments and results are readable.

**Acceptance Scenarios**:

1. **Given** an answer whose trace has a route step, a thought, a tool call, its result, and the
   answer, **When** the engineer opens "see reasoning", **Then** all five steps are listed in the
   order the API returned them, each labelled with its kind and the graph node that produced it.
2. **Given** a tool call step, **When** it is shown, **Then** the tool name and its arguments are
   readable, and long tool results are collapsed with a way to expand them.
3. **Given** a critique step that rejected a draft, **When** it is shown, **Then** it is visibly
   marked as rejected and shows the requested fix.
4. **Given** a model fallback step, **When** it is shown, **Then** it names the model that failed,
   the model that took over, and the error class.
5. **Given** a failed run that still returned a partial trace, **When** the engineer opens "see
   reasoning" on the error message, **Then** the partial trace is shown.
6. **Given** the panel is closed, **When** the page renders the answer, **Then** no trace content
   takes space in the thread.

---

### User Story 3 - Approve or deny a risky action (Priority: P2)

When the copilot wants to take an action that changes the ops state (open an incident or resolve
one), the API answers with "accepted, waiting for approval" (HTTP 202) instead of doing it. The war
room turns that reply into an approval card in the thread: it says what the copilot wants to do,
on which service or incident, and with which details, and offers "Approve" and "Deny". Approving
lets the copilot carry out the action and finish its answer; denying tells the copilot the action
was refused, and it answers without doing it.

**Why this priority**: It keeps a human in the loop for changes to production records, which is
the main safety promise of the war room. It depends on the chat (Story 1) being in place.

**Independent Test**: Ask the copilot to resolve an open incident, check that an approval card
appears instead of an answer, approve it, and check that the incident is resolved and the copilot
confirms it. Repeat with "Deny" and check that the incident stays open.

**Acceptance Scenarios**:

1. **Given** the copilot decides to resolve INC-001, **When** the API replies with 202, **Then**
   the thread shows an approval card naming the action ("resolve incident"), the target
   (INC-001), and its details (the summary), with "Approve" and "Deny" buttons.
2. **Given** an approval card, **When** the engineer approves, **Then** the buttons are disabled
   while the decision is sent, the card records "Approved", and the copilot's final answer appears
   below it.
3. **Given** an approval card, **When** the engineer denies, **Then** the card records "Denied"
   and the copilot's answer below it says the action was not taken.
4. **Given** a decided card, **When** the engineer looks at it later, **Then** the decision stays
   visible and the buttons cannot be pressed again.
5. **Given** an approval is pending, **When** the engineer tries to send a new message, **Then**
   the page asks them to decide on the pending action first.
6. **Given** the decision cannot be sent (API down), **When** the engineer presses a button,
   **Then** the card shows the error, keeps both buttons available, and lets them retry.
7. **Given** the copilot calls a read-only tool (list alerts, list incidents, get runbook, check
   provider status), **When** the run reaches it, **Then** it runs at once with no approval card.
8. **Given** a pending action was approved, **When** the engineer opens "see reasoning" on the
   final answer, **Then** the trace shows the approval step with its decision, followed by the
   tool call and its result.

**Scope (clarified 2026-11-28)**: The API has no approval flow today. This feature builds both
sides: the API pauses before the write tools and replies 202, and accepts the decision that
resumes the run; the war room renders the card and sends the decision.

---

### User Story 4 - Point the war room at an API (Priority: P2)

A gear button opens a settings panel where the engineer sets the API address, for example
`http://localhost:3000` in development or a shared address in class. The address is remembered in
that browser, so it survives a page reload. The panel can check the address and says whether the
API answers.

**Why this priority**: The page is served apart from the API, so without a way to set the address
it only works with one hard-coded API. It is small and supports all other stories.

**Independent Test**: Open settings, enter an address where the API runs, save, reload the page,
and check the address is still set and a message reaches that API.

**Acceptance Scenarios**:

1. **Given** no saved address, **When** the page loads, **Then** it uses a default address and the
   settings panel shows it.
2. **Given** the settings panel, **When** the engineer enters an address that is not a valid
   http(s) URL, **Then** saving is refused with an inline message under the field.
3. **Given** a valid address, **When** the engineer saves, **Then** the next message goes to that
   address, and the address is still set after a reload.
4. **Given** the settings panel, **When** the engineer checks the connection, **Then** the panel
   reports "reachable" or a plain-language reason it is not (unreachable, blocked by the browser,
   not an OpsPilot API).
5. **Given** the address changes, **When** the next message is sent, **Then** it starts a new
   conversation, because conversations do not move between APIs.

---

### User Story 5 - Reach the API from the published page (Priority: P2)

The war room is published under the `/opspilot/` path of a static site and runs in the browser on a
different origin from the API. The API accepts browser requests from the war room's origin, so the
chat, the approval decisions, and the connection check work without a proxy.

**Why this priority**: Without it, the browser blocks every call from the published page, and only
a local setup with a proxy would work.

**Independent Test**: Serve the built page under `/opspilot/` on one origin, run the API on
another, and check that a message, an approval decision, and the connection check all succeed. Then
call the API from an origin that is not allowed and check that the browser blocks it.

**Acceptance Scenarios**:

1. **Given** the page is served at `<site>/opspilot/`, **When** it loads, **Then** every page asset
   loads from under `/opspilot/` and deep links within the page do not break on reload.
2. **Given** the war room's origin is allowed by the API, **When** the page sends a message,
   **Then** the browser lets the request through and the reply is readable, including the request
   id header.
3. **Given** an origin that is not allowed, **When** a page on it calls the API, **Then** the
   browser blocks the reply.
4. **Given** the API's allowed origins are not configured, **When** it starts, **Then** it allows
   only the local development origin of the war room.

### Edge Cases

- The API is unreachable or the browser blocks the call: the thread shows an error message on the
  turn with a retry button, the engineer's message is kept, and the rest of the page still works.
- The API replies with a known error (invalid body, unknown conversation, timeout, model
  unavailable, run failed, internal): each maps to a plain-language message; no raw JSON or stack
  trace is shown. A run failure that carries a partial trace still offers "see reasoning".
- The saved conversation no longer exists on the API (for example after a database reset): the
  page says so and starts a new conversation on the next message.
- A reply that does not match the expected shape is treated as an error, not rendered partially.
- The copilot takes a long time (the API allows up to 3 minutes): the working indicator stays, the
  send button stays disabled, and the engineer can still read earlier turns and traces.
- A trace step of a kind the page does not know (a newer API): it is shown as a generic step with
  its raw kind, not hidden and not crashing the panel.
- Very long answers, tool arguments, or results: text wraps, and long blocks collapse with an
  expand control; the page never scrolls sideways.
- The same message is sent twice by double-clicking: only one request is sent.
- An approval card for an action the API no longer holds (expired or already decided elsewhere):
  the card shows that the action is no longer pending and disables its buttons.

## Requirements *(mandatory)*

### Functional Requirements

#### Chat

- **FR-001**: The war room MUST send each engineer message to the copilot's chat endpoint and show
  the reply in a conversation thread.
- **FR-002**: The war room MUST continue the current conversation on follow-up messages and MUST
  offer a way to start a new one.
- **FR-003**: The war room MUST show the engineer's message at once and a working indicator until
  the reply arrives, and MUST prevent a second send while one is in flight.
- **FR-004**: The war room MUST show a distinct message when the copilot stopped without an answer
  (iteration limit).
- **FR-005**: The war room MUST show an empty state with example questions when the thread is
  empty.
- **FR-006**: The war room MUST validate every reply from the API against the published reply
  shapes before showing it, and MUST treat a reply that does not match as an error.
- **FR-007**: The war room MUST map each known API error to a plain-language message with a retry
  where retrying makes sense, and MUST NOT show raw response bodies or stack traces.

#### Reasoning trace

- **FR-008**: Every copilot answer, and every failed run that returned a trace, MUST offer a "see
  reasoning" control that opens the run's trace; it MUST be closed by default.
- **FR-009**: The trace view MUST show every step in API order, labelled with its kind and node,
  with a distinct presentation for each kind the API defines: route, plan, thought, action (tool
  call), observation (tool result), critique, answer, summarize, and fallback.
- **FR-010**: The trace view MUST show the run's model used, number of model calls, duration, and
  prompt and completion tokens (or "not reported" when the API reports none).
- **FR-011**: The trace view MUST show an unknown step kind as a generic step instead of failing.
- **FR-012**: Long text in the trace (results, arguments) MUST be collapsed with an expand control.

#### Approval

- **FR-013**: When the chat endpoint replies with 202 and a pending action, the war room MUST show
  an approval card with the action, its target, its details, and "Approve" and "Deny" controls.
- **FR-014**: The war room MUST send the engineer's decision for that pending action, show the
  outcome on the card, and then show the copilot's final reply.
- **FR-015**: A decided card MUST keep its decision visible and MUST NOT accept a second decision.
- **FR-016**: The war room MUST NOT send a new chat message while an approval is pending in the
  current conversation.
- **FR-017**: The API MUST hold `open_incident` and `resolve_incident` for approval instead of
  running them, and reply 202 with the conversation id, the request id, the pending action (its
  id, tool, and arguments), and the trace so far. Read-only tools MUST run without approval.
- **FR-017a**: The API MUST accept one decision (approve or deny) per pending action and resume
  the paused run: on approve it runs the held tool with the held arguments; on deny the copilot
  is told the action was refused and answers without running it. The resumed run's reply has the
  same shapes as a chat reply (200, another 202, or an error).
- **FR-017b**: The API MUST refuse a decision for an action that is unknown, already decided, or
  expired, with a domain error translated to a 4xx reply the war room can show.
- **FR-017c**: A conversation with a pending action MUST refuse a new chat message with a 4xx
  reply until the action is decided or expires.
- **FR-017d**: The trace MUST record each approval as its own step kind (pending action, decision),
  and the decision MUST be stored with the request records so `GET /requests/:id` shows it.
- **FR-017e**: The approval rule MUST apply to every way the agent runs these tools over HTTP;
  the MCP server's tools are out of scope and keep their current behavior.

#### Settings

- **FR-018**: A gear control MUST open a settings panel where the engineer can view, change, and
  save the API address.
- **FR-019**: The war room MUST accept only absolute http or https addresses and MUST explain why
  an address is refused.
- **FR-020**: The saved address MUST persist in that browser across reloads; without one, a default
  address MUST be used. If saved settings cannot be read, the page MUST still work with the
  default.
- **FR-021**: The settings panel MUST offer a connection check that reports reachable or a
  plain-language reason it is not.
- **FR-022**: Changing the API address MUST start a new conversation.

#### Publishing and cross-origin access

- **FR-023**: The built war room MUST work when served under the `/opspilot/` path, with every
  asset and in-page link resolved under that path.
- **FR-024**: The API MUST accept cross-origin browser requests to the chat, approval, and
  connection-check endpoints from a configured list of allowed origins, including the preflight
  for JSON bodies, and MUST expose the request id header to the page.
- **FR-025**: The API MUST reject cross-origin requests from origins outside the list, and, when no
  list is configured, MUST allow only the war room's local development origin.

#### Design (per `.claude/rules/design.md`)

- **FR-026**: Every data view (thread, trace, approval card, connection check) MUST handle
  loading, empty, error, and populated states explicitly.
- **FR-027**: The war room MUST follow the system light or dark preference, and every element
  MUST meet WCAG 2.2 AA contrast in both themes.
- **FR-028**: Every control MUST work with the keyboard alone, with a visible focus indicator;
  the settings panel MUST close with Esc and return focus to the gear.
- **FR-029**: New copilot replies and approval cards MUST be announced to screen readers.
- **FR-030**: Spacing, type sizes, colors, and radii MUST come from the shared design tokens, and
  the layout MUST work from phone width up without sideways scrolling.

### Key Entities

- **Conversation**: the thread with one API; holds its id from the API and the ordered turns.
  Cleared on "new conversation" or when the API address changes.
- **Turn**: one engineer message plus what came back: an answer, a give-up, an error, or an
  approval card. Holds the run's trace and metrics when the API returned them, and the request id.
- **Trace step**: one event of a run; a kind (route, plan, thought, action, observation, critique,
  answer, summarize, fallback), the node that produced it, and the fields of that kind.
- **Pending action**: what the copilot wants to do and is waiting on: the tool (open or resolve
  incident), its target and details, an id to decide on, and its state (pending, approved,
  denied, no longer pending).
- **Settings**: the API address, kept per browser.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An engineer who has never seen the page can send a first question and read the
  answer in under 30 seconds, plus the copilot's own run time.
- **SC-002**: From any answer, the engineer can see which tools the copilot called and with which
  arguments in at most two interactions.
- **SC-003**: 100% of the trace step kinds the API defines have a distinct presentation, and an
  unknown kind never breaks the page.
- **SC-004**: No change to incidents happens without an explicit approval in the war room: in a
  test run of 10 open and resolve requests, 10 approval cards appear and only the approved ones
  change the ops state.
- **SC-005**: Pointing the page at a different API takes under 20 seconds and survives a reload.
- **SC-006**: The published page under `/opspilot/` reaches an API on another origin with no proxy
  and no browser errors for allowed origins.
- **SC-007**: An automated accessibility check reports zero serious or critical issues on the
  thread, trace panel, approval card, and settings panel, in both light and dark themes.
- **SC-008**: Every API failure shown in the edge cases produces a readable message with a next
  step; none leaves a blank area or a stuck indicator.

## Assumptions

- Stack for the page (given by the user): a Vite, React, and TypeScript app in `web/`, separate
  from the API package, following `.claude/rules/design.md`.
- The page is a single screen (the war room); there is no client-side routing beyond it, so the
  `/opspilot/` base only has to cover assets and the page itself.
- The default API address is `http://localhost:3000` in development; the published page also
  starts with a default the engineer can change.
- The settings live in the browser only (per browser, not per user); losing them only means the
  default is used again.
- Conversations are not kept across reloads in this version; the page starts a fresh thread on
  load. History stays on the API.
- There is no login: the war room is for a trusted on-call team or a class, like the API today.
  `userId` (memories) and `strategy` are not exposed in the first version; the router decides.
- The connection check uses an existing read-only endpoint (`GET /stats`) to confirm the API
  answers and is an OpsPilot API; no new health endpoint is needed.
- Allowed origins for cross-origin access come from API configuration (an environment variable
  with a list); the default allows only the local Vite development origin.
- The chat API's reply shapes (`ChatReply`, `ErrorReply`, trace events) are the contract the page
  validates against; the web gets them from the API's published contract, not by importing API
  source.
- Pending actions are kept by the API in its store, so a decision works even after an API
  restart. A pending action expires after 15 minutes without a decision; an expired one counts as
  denied for the copilot and can no longer be decided.
- One conversation has at most one pending action at a time; the copilot pauses on the first
  write tool it calls.
- Out of scope: streaming partial answers, editing or deleting turns, browsing past conversations
  or `GET /requests/:id`, the `/stats` dashboard, and authentication.
