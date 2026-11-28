# Web UI Contract: War Room

## Build and serving

- Package: `web/`, with scripts `dev` (Vite on port 5173), `build` (to `web/dist/`), `preview`,
  `test` (`node --import tsx --test "src/**/*.test.ts"`), and `typecheck`.
- `base: "/opspilot/"`: every asset URL in `dist/index.html` starts with `/opspilot/`. The page
  works at `<site>/opspilot/` and at `<site>/opspilot/index.html`.
- `VITE_OPSPILOT_API_URL` (optional, at build time) sets the default API address.

## Screen regions

| Region | Contents | States |
| --- | --- | --- |
| Header | product name (`h1`), "New conversation", gear button (`aria-label="Settings"`) | — |
| Thread (`main`, `role="log"`, `aria-live="polite"`) | turns in order | empty (example questions), populated |
| Turn | engineer bubble, then one of: answer, gave-up notice, approval card, error | sending (skeleton), answered, gave_up, awaiting, failed |
| "See reasoning" (`<details>`-like disclosure, closed by default) | metrics line, then trace steps | collapsed, expanded |
| Approval card | action label, target, details list, Approve (primary) and Deny buttons | pending, sending, approved, denied, gone, error with retry |
| Composer | textarea with a label, Send button | idle, disabled while sending or pending approval (with the reason shown) |
| Settings dialog (`role="dialog"`, `aria-modal`) | API URL field, Check connection, Save, Cancel | idle, checking, reachable, unreachable, invalid input |

## Action labels on the approval card

| Tool | Label | Target | Details |
| --- | --- | --- | --- |
| `open_incident` | "Open incident" | `args.service` | title, severity |
| `resolve_incident` | "Resolve incident" | `args.id` | summary, or "No summary" |

## Trace step presentation

| Kind | Label | Shows |
| --- | --- | --- |
| `route` | Route | route, source, reason |
| `plan` | Plan | numbered steps |
| `thought` | Thought | text |
| `action` | Tool call | tool name, args as formatted JSON |
| `observation` | Tool result | tool name, content (collapsed when long) |
| `critique` | Critique | approved or rejected badge, fix, content |
| `answer` | Answer | text |
| `summarize` | Summary | absorbed count, text |
| `fallback` | Model fallback | from → to, error class |
| `approval_request` | Approval requested | tool, args |
| `approval_decision` | Decision | approved or denied badge, result |
| unknown | Step (`rawType`) | raw JSON |

Each step shows its `node` as secondary text. Badges pair color with text and an icon, per
`.claude/rules/design.md`.

## Keyboard

- `Enter` sends; `Shift+Enter` adds a new line.
- `Esc` closes the settings dialog and returns focus to the gear.
- Focus moves to the new approval card's Approve button when a card appears, and is announced.
