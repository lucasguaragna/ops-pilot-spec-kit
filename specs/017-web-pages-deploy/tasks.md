---

description: "Task list for feature 017: war room on GitHub Pages"
---

# Tasks: War Room on GitHub Pages

**Input**: Design documents from `/specs/017-web-pages-deploy/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Included. The constitution requires every new piece of logic to ship with a test
(principle V), so each new pure function gets a `node:test` file written before its code.

**Organization**: Tasks are grouped by user story. US1, US2 and US4 all edit
`.github/workflows/pages.yml`, so they run in that order. US3 (README) touches only docs and can
run alongside them.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: The user story the task belongs to (US1, US2, US3, US4)

## Path Conventions

Two packages: the API at the repository root (untouched here) and the war room in `web/`. The
workflow lives in `.github/workflows/` at the root. Build-time logic goes in `web/config/`, not
`web/src/`, so the browser bundle never includes it (plan.md, Structure Decision).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Let the web package type-check and test the new `web/config/` and `web/scripts/`
folders.

- [X] T001 [P] In `web/tsconfig.json`, change `include` from `["src", "vite.config.ts"]` to `["src", "config", "scripts", "vite.config.ts"]`
- [X] T002 [P] In `web/package.json`, change the `test` script to `node --import tsx --test "src/**/*.test.ts" "config/**/*.test.ts"` (keep the double-quoted globs so Node expands them, not the shell)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Turn the base path into a build-time setting (FR-008) and move the asset check to
TypeScript so both share one function (research R4, R5). The workflow in US1 depends on this:
without it, the published assets would point at `/opspilot/` and 404.

**⚠️ CRITICAL**: No workflow task can start until this phase is done and `npm run build --prefix web` passes locally.

### Tests (write first, see them fail)

- [X] T003 [P] Write `web/config/base-path.test.ts` with `node:test` and `node:assert/strict`. Cover every row of the data-model.md examples table: `resolveBasePath({})` → `{ ok: true, value: "/opspilot/" }`; `parseBasePath("/ops-pilot-spec-kit/")` → ok with the same value; `parseBasePath("/")` → ok `"/"`; `parseBasePath("")` → `ok: false`; `"opspilot/"` → `ok: false` (must start with `/`); `"/opspilot"` → `ok: false` (must end with `/`); `"/a//b/"` → `ok: false` (empty segment); `"/../x/"` → `ok: false` (dot segment); `"/a b/"` → `ok: false` (character not allowed). Also `resolveBasePath({ OPSPILOT_WEB_BASE: "" })` → `ok: false` (empty is set, not unset). For failures assert only `ok === false` and that `reason` is a non-empty string, not the exact text
- [X] T004 [P] Write `web/config/check-assets.test.ts`. Cases: HTML with `src="/opspilot/assets/a.js"` and `href="/opspilot/assets/a.css"` under base `/opspilot/` → `{ ok: true, count: 2 }`; HTML with only `https://…`, `//cdn…`, `data:` and `#x` URLs → `{ ok: false, reason: "no-local-assets" }`; HTML with `src="/assets/a.js"` under base `/ops-pilot-spec-kit/` → `{ ok: false, reason: "outside-base", outside: ["/assets/a.js"] }`; mixed local, external and fragment URLs count only the local ones

### Implementation

- [X] T005 Create `web/config/base-path.ts` matching contracts/build-config.md: `export const DEFAULT_BASE_PATH = "/opspilot/"`, `export type ParsedBasePath = { ok: true; value: string } | { ok: false; reason: string }`, `parseBasePath(input: string): ParsedBasePath` validated with a zod schema, and `resolveBasePath(env: { OPSPILOT_WEB_BASE?: string }): ParsedBasePath`, where `undefined` gives `DEFAULT_BASE_PATH` and anything else goes through `parseBasePath`. Rules, verbatim from data-model.md: "Starts and ends with `/`; characters `A-Z a-z 0-9 - . _ ~ /`; no `//`; no `.` or `..` segment. `/` alone is valid", and "Anything else, including the empty string" is invalid. Pure: no `process`, no I/O, no throw. Learn by Doing candidate: the `parseBasePath` rules, as a single TODO(human). T003 must pass
- [X] T006 [P] Create `web/config/check-assets.ts` matching contracts/build-config.md: `export type AssetCheck` (three variants) and `checkAssets(html: string, base: string): AssetCheck`. Keep the matching from `web/scripts/check-base.mjs`: regex `/\s(?:src|href)="([^"]+)"/g`; a URL is local unless it has a `scheme:`, starts with `//`, or starts with `#`. Pure. T004 must pass
- [X] T007 Create `web/scripts/check-base.ts` as the edge (depends on T005, T006). Resolve the base with `resolveBasePath(process.env)`; read `dist/index.html` relative to the web package (use `import.meta.dirname`, available in Node 22); call `checkAssets`; print per contracts/build-config.md "Script output": `check-base: <n> assets under <base>` (exit 0), `check-base: dist/index.html references no local assets` (exit 1), `check-base: assets outside <base>: <url>, <url>` (exit 1), `check-base: <reason>` (exit 1). Errors go to stderr through `console.error`, success to stdout through `console.log`
- [X] T008 Delete `web/scripts/check-base.mjs`, then in `web/package.json` set `build` to `tsc --noEmit && vite build && tsx scripts/check-base.ts` and `check:base` to `tsx scripts/check-base.ts`
- [X] T009 In `web/vite.config.ts`, import `resolveBasePath` from `./config/base-path.ts`, resolve it from `process.env`, `throw new Error(\`OPSPILOT_WEB_BASE: ${reason}\`)` when `ok` is false, and pass `value` as `base`. Update the comment: the base comes from `OPSPILOT_WEB_BASE` at build time, default `/opspilot/`. Keep `server: { port: 5173 }`
- [X] T010 Verify the foundation locally (quickstart.md §1). `npm test --prefix web` and `npm run typecheck --prefix web` must pass. `npm run build --prefix web` must print `check-base: N assets under /opspilot/`. `OPSPILOT_WEB_BASE=/ops-pilot-spec-kit/ npm run build --prefix web` must print `... under /ops-pilot-spec-kit/`. `OPSPILOT_WEB_BASE=nope npm run build --prefix web` must exit non-zero with the reason. `npm run dev --prefix web` must still serve `http://localhost:5173/opspilot/` (FR-012)

**Checkpoint**: The base path is configurable, validated and checked. User stories can start.

---

## Phase 3: User Story 1 - The war room is live after every merge (Priority: P1) 🎯 MVP

**Goal**: A push to `main` that touches `web/` or the workflow builds the war room and publishes
it to `https://lucasguaragna.github.io/ops-pilot-spec-kit/`.

**Independent Test**: Merge a visible change to `web/` into `main`. The "Deploy war room to
Pages" run succeeds, its environment shows the public URL, and the page loads with no failed
asset request (quickstart.md §2).

### Tests for User Story 1

- [X] T011 [P] [US1] In `web/src/model/settings.test.ts`, inside `describe("defaultApiUrl")`, add `assert.equal(defaultApiUrl({ VITE_OPSPILOT_API_URL: "" }), FALLBACK_API_URL)`. An unset repository variable makes `${{ vars.OPSPILOT_API_URL }}` an empty string, not undefined (research R7, FR-009). If it fails, fix `defaultApiUrl` in `web/src/model/settings.ts`

### Implementation for User Story 1

- [X] T012 [US1] Create `.github/workflows/pages.yml` per contracts/pages-workflow.md. Include: `name: Deploy war room to Pages`; `on.push` with `branches: [main]` and `paths: ["web/**", ".github/workflows/pages.yml"]`; and workflow-level `permissions: {}`. Job `build`: `runs-on: ubuntu-latest`, `permissions: { contents: read }`, `defaults.run.working-directory: web`. Its steps, in order:
  1. `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`
  2. `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0` with `node-version: 22`, `cache: npm`, `cache-dependency-path: web/package-lock.json`
  3. `npm ci`
  4. `npm test`
  5. `npm run build`, with env `OPSPILOT_WEB_BASE: /${{ github.event.repository.name }}/` and `VITE_OPSPILOT_API_URL: ${{ vars.OPSPILOT_API_URL }}`
  6. `actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9 # v5.0.0` with `path: web/dist`. Step `with` paths are relative to the workspace, not to `working-directory`

  Job `deploy`: `needs: build`, `if: github.ref == 'refs/heads/main'`, `runs-on: ubuntu-latest`, `permissions: { pages: write, id-token: write }`, `environment: { name: github-pages, url: ${{ steps.deployment.outputs.page_url }} }`, `concurrency: { group: pages, cancel-in-progress: false }`. It has one step: `id: deployment`, `actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346 # v5.0.1`. Name each step as the contract's Step column (Checkout, Setup Node, Install, Test, Build, Upload, Deploy). Do not add `configure-pages` and do not reference `secrets.*`
- [X] T013 [US1] Check the workflow locally against the contract. Run `actionlint .github/workflows/pages.yml` if it is installed; otherwise check it table by table against contracts/pages-workflow.md. Then run quickstart.md §8: `grep -n -A3 "permissions" .github/workflows/pages.yml` must show `{}`, `contents: read`, `pages: write`, `id-token: write`, and `grep -n "secrets\." .github/workflows/pages.yml` must return no match (FR-005, SC-005)

**Checkpoint**: After the one-time Pages setting and a merge to `main`, the site is live (quickstart.md §2 and §3, run after merge).

---

## Phase 4: User Story 2 - A broken war room never replaces the live one (Priority: P1)

**Goal**: Pull requests run the same checks and build but never publish. A failing test, type
error or asset outside the base stops the run before `deploy`.

**Independent Test**: Open a PR that breaks one test in `web/src/model/settings.test.ts`. `build`
fails and no `deploy` job appears. On a clean PR, `build` passes, the Upload step is skipped and
no deployment is made (quickstart.md §4, §5).

### Implementation for User Story 2

- [X] T014 [US2] In `.github/workflows/pages.yml`, add a `pull_request` trigger with the same `paths` as `push` (`web/**`, `.github/workflows/pages.yml`). This depends on T012
- [X] T015 [US2] In `.github/workflows/pages.yml`, add `if: github.event_name != 'pull_request'` to the Upload step, and set the `deploy` job's `if` to `github.event_name != 'pull_request' && github.ref == 'refs/heads/main'` (contracts/pages-workflow.md, Job `deploy`). The build job keeps `contents: read`, so a PR from a fork cannot publish. This depends on T014
- [X] T016 [US2] Re-run T013's checks. Also confirm the guards: Test and Build come before Upload in the `build` job, so a failing step skips Upload, and `deploy` has `needs: build`, so it never runs after a failed build (FR-003, SC-003)

**Checkpoint**: US1 and US2 together satisfy FR-001, FR-003, FR-004, FR-005, FR-006 and FR-007.

---

## Phase 5: User Story 3 - The README tells a newcomer how to use and run it (Priority: P2)

**Goal**: A newcomer can read the README, enable publishing on a fork and connect the published
page to their own API (FR-011, SC-004).

**Independent Test**: Following only `README.md`, a reader finds the war room's purpose and
commands, its public URL, the Pages setting, the triggers, the manual run, the `OPSPILOT_API_URL`
variable, the CORS origin to add, and a features table that runs from 001 to 017.

### Implementation for User Story 3

- [X] T017 [P] [US3] In `README.md` `## Commands`, add rows after `npm run typecheck`: `npm run dev --prefix web` (war room on `http://localhost:5173/opspilot/`), `npm test --prefix web`, `npm run typecheck --prefix web`, `npm run build --prefix web` (builds to `web/dist/` and checks every asset is under the base path; `OPSPILOT_WEB_BASE` overrides `/opspilot/`), `npm run preview --prefix web` (serves the build on port 4173)
- [X] T018 [US3] In `README.md`, add a `## War room` section after `## MCP server` (before `## Project layout`). Cover: what it is (the browser UI in `web/` for chatting with the agent and approving write tools, from 016); its public URL `https://lucasguaragna.github.io/ops-pilot-spec-kit/`; and that it talks to an API the engineer runs, whose address is set from the gear icon. Add a `### Publishing` subsection with:
  - the one-time setting: Settings → Pages → Source: **GitHub Actions**. Without it the Deploy step fails.
  - triggers: a push to `main` touching `web/**` or `.github/workflows/pages.yml`. Pull requests run checks and build only.
  - manual run: Actions → "Deploy war room to Pages" → Run workflow.
  - the base path is `/<repository-name>/`, so a fork works without a rename.
  - the optional repository variable `OPSPILOT_API_URL` under Settings → Secrets and variables → Actions → Variables. It is public: it ends up in the JavaScript. If it is missing or invalid, the fallback is `http://localhost:3000`.
  - permissions: the build job only reads; only the deploy job writes to Pages.
- [X] T019 [US3] In the `## War room` section of `README.md`, add a `### Connect the published page to your API` subsection. Show `OPSPILOT_CORS_ORIGINS=http://localhost:5173,https://lucasguaragna.github.io npm run dev`, and explain that the origin is the scheme and host with no path, so `/ops-pilot-spec-kit/` is not included. Point to the gear → `http://localhost:3000`. Note that browsers may ask to allow local network access when an https page calls `http://localhost`, and may refuse it; the alternative is serving the API over https. Also say that a missing origin shows the war room's "cannot reach the API" error (spec Edge Cases)
- [X] T020 [US3] In the `README.md` `## Features` table, add rows for `013-model-fallback`, `014-request-trace-logs`, `015-usage-stats`, `016-war-room-web` and `017-web-pages-deploy`. For each, read `specs/<id>/spec.md` and write a one-sentence "What it adds" in the same style as the existing rows. For 017: "The war room is published to GitHub Pages by `.github/workflows/pages.yml` on every `main` push that touches `web/`; PRs run checks only; the base path comes from `OPSPILOT_WEB_BASE`"
- [X] T021 [US3] In the `README.md` `## Project layout` table, add `web/` (the war room: Vite + React + TypeScript; `config/` holds the build-time base path and asset check) and `.github/workflows/pages.yml` (the Pages publish workflow). If `## Requirements` or `## Setup` say Node 22.13+ only for the API, add that the war room uses the same version

**Checkpoint**: The README covers FR-011 end to end.

---

## Phase 6: User Story 4 - Publish again by hand (Priority: P3)

**Goal**: A maintainer can republish the current `main` from the Actions page with no commit
(FR-002).

**Independent Test**: Actions → "Deploy war room to Pages" → Run workflow on `main`. Both jobs
run and publish (quickstart.md §6).

### Implementation for User Story 4

- [X] T022 [US4] In `.github/workflows/pages.yml`, add `workflow_dispatch:` under `on` with no inputs. A manual run on another branch builds but skips `deploy`, because the `ref` guard from T015 still applies. This depends on T015
- [X] T023 [US4] Re-run T013's checks on the final workflow

**Checkpoint**: All four stories are done in code. Live validation waits for the merge.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T024 [P] In `CLAUDE.md`, update the `web/` stack bullet: the base comes from `OPSPILOT_WEB_BASE` at build time, default `/opspilot/`, and the Pages workflow builds with `/<repository-name>/`. Update the `npm run build --prefix web` command line to say it checks assets under the configured base, `/opspilot/` by default
- [ ] T025 Constitution V gate: run `npm test`, `npm run typecheck`, `npm test --prefix web`, `npm run typecheck --prefix web` and `npm run build --prefix web`. All must be green. Paste the summary lines in the implement report
- [X] T026 Grep the diff for secrets: `git diff main --stat` and `grep -rn "secrets\.\|\.env" .github/ web/config web/scripts` must show no secret reference and no `.env` read
- [ ] T027 After merge (maintainer, manual): set Pages source to GitHub Actions, then run quickstart.md §2 (first publish, SC-001, SC-002), §3 (path filter), §6 (manual run) and §7 (local API from the published page, SC-004). Record the result in the PR

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none. T001 and T002 run in parallel.
- **Foundational (Phase 2)**: needs Setup. It blocks US1, because the workflow builds with `OPSPILOT_WEB_BASE`.
- **US1 (Phase 3)**: needs Foundational.
- **US2 (Phase 4)**: needs US1, since it edits the workflow file T012 creates.
- **US3 (Phase 5)**: needs Foundational only, because the README documents `OPSPILOT_WEB_BASE`. It can run alongside US1, US2 and US4.
- **US4 (Phase 6)**: needs US2, since it edits the same workflow file and relies on its `ref` guard.
- **Polish (Phase 7)**: needs all stories. T027 needs the merge to `main`.

### Within Phase 2

T003 and T004 come first and must fail. Then T005 (needs T003) and T006 (needs T004). Then T007 (needs T005 and T006), T008 (needs T007), T009 (needs T005), and T010 last.

### Parallel Opportunities

- T001 ∥ T002
- T003 ∥ T004, then T005 ∥ T006
- T009 can run alongside T007 and T008 once T005 is done (different files)
- T011 ∥ T012 (different files)
- US3 (T017–T021, one file, in order) alongside US1, US2 and US4
- T024 alongside T025 and T026

---

## Parallel Example: Phase 2

```bash
# Tests first, together:
Task: "Write web/config/base-path.test.ts (data-model.md examples table)"
Task: "Write web/config/check-assets.test.ts (three AssetCheck variants)"

# Then both pure modules, together:
Task: "Create web/config/base-path.ts (parseBasePath, resolveBasePath)"
Task: "Create web/config/check-assets.ts (checkAssets)"
```

## Parallel Example: User Story 1 with User Story 3

```bash
Task: "Create .github/workflows/pages.yml per contracts/pages-workflow.md"
Task: "Add the empty-string defaultApiUrl case in web/src/model/settings.test.ts"
Task: "Add the war room section and Publishing subsection to README.md"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. Phase 1 and Phase 2: the base path is configurable and the local build is green.
2. Phase 3: the workflow publishes on `main`.
3. **Stop and validate**: run T013 locally, then quickstart.md §2 after merge.

### Incremental Delivery

1. Setup + Foundational → local build works with any base.
2. US1 → publishes on merge (MVP).
3. US2 → PRs are checked and never publish.
4. US3 → a newcomer can set it up from the README.
5. US4 → manual republish.

Because US1–US4 land in one PR, the live checks (T027) all run after the single merge. Only the
PR checks (quickstart.md §5) can be seen before it.

---

## Notes

- [P] means different files and no dependency on an unfinished task.
- Write the tests in T003, T004 and T011 first and see them fail.
- Never read `.env`, and never add a `secrets.*` reference to the workflow.
- Commit after each phase. Do not commit `web/dist/`.
