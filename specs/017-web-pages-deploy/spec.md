# Feature Specification: War Room on GitHub Pages

**Feature Branch**: `017-web-pages-deploy`

**Created**: 2026-12-06

**Status**: Draft

**Input**: User description: "Deploy do web/ no Pages via Actions: upload-pages-artifact +
deploy-pages, permissions, README (atualizar)"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The war room is live after every merge (Priority: P1)

A maintainer merges a change to the war room into `main`. With no manual step, the repository
checks the war room, builds it and publishes it to the repository's GitHub Pages site. An on-call
engineer opens the public address and the war room loads with every style and script, ready to
point at an OpsPilot API.

**Why this priority**: This is the feature. Today the war room only runs on a developer's machine
with `npm run dev --prefix web`; publishing it gives the team one shared address with nothing to
install.

**Independent Test**: Merge a visible change to `web/` into `main`, wait for the publish run to
finish, open the public address, and check that the change is there and that the browser loaded
every asset without an error.

**Acceptance Scenarios**:

1. **Given** Pages is set up for the repository, **When** a commit that changes `web/` lands on
   `main`, **Then** a publish run starts on its own and, when it succeeds, the public address
   serves the war room built from that commit.
2. **Given** a publish run succeeded, **When** the maintainer opens the run, **Then** it shows the
   public address of the site.
3. **Given** the published war room is open, **When** the page loads, **Then** no request for a
   script, stylesheet or image fails.
4. **Given** a commit on `main` changes only API code or docs outside `web/`, **When** it lands,
   **Then** no publish run starts.

---

### User Story 2 - A broken war room never replaces the live one (Priority: P1)

Before anything is published, the run runs the war room's tests, type-check and production build,
including the check that every asset sits under the expected base path. If any of them fails, the
run stops and the site that is already live stays as it was.

**Why this priority**: A broken page at 3 a.m. is worse than an old page. The project's rule is
that tests and type-check stay green; the publish run must enforce it, not trust it.

**Independent Test**: Push a commit to `main` that makes one war room test fail. Check that the
run fails before the publish step and that the public address still serves the previous version.

**Acceptance Scenarios**:

1. **Given** a commit that breaks a war room test, **When** the run executes, **Then** it fails at
   the check step and no publish step runs.
2. **Given** a commit whose build puts an asset outside the base path, **When** the run executes,
   **Then** the build step fails and nothing is published.
3. **Given** a pull request that changes `web/`, **When** it is opened or updated, **Then** the
   same checks and build run on it, and nothing is published.

---

### User Story 3 - The README tells a newcomer how to use and run it (Priority: P2)

A new contributor reads the README and learns: that the war room exists and what it does; its
public address; the one-time repository setting that publishing needs; what starts a publish run
and how to start one by hand; how to choose the API address the published war room uses by
default; and what to change on the API so the published page can talk to it.

**Why this priority**: Publishing works without the README, but a newcomer cannot set it up on a
fork or connect the public page to an API without it. The README also lags behind the code today:
it does not mention the war room or features 013 to 016.

**Independent Test**: A person who has not seen the project follows only the README, enables
publishing on a fork, and gets the published war room to answer a message from an API running on
their machine.

**Acceptance Scenarios**:

1. **Given** the README, **When** a reader looks for the war room, **Then** they find what it is,
   its commands, its public address and how publishing works.
2. **Given** the README, **When** a reader wants the published page to reach their API, **Then**
   it tells them which origin to add to `OPSPILOT_CORS_ORIGINS` and how to set the address in the
   war room settings.
3. **Given** the README features table, **When** a reader scans it, **Then** it lists every
   feature from `001` to `017`.

---

### User Story 4 - Publish again by hand (Priority: P3)

A maintainer changes a repository setting, or wants to republish the current `main` after a Pages
outage. They start the publish run by hand from the repository's Actions page, with no commit.

**Why this priority**: Rare, but without it the only way to republish is an empty commit.

**Independent Test**: Start the run by hand on `main` and check that it checks, builds and
publishes like an automatic run.

**Acceptance Scenarios**:

1. **Given** the publish workflow exists on `main`, **When** a maintainer starts it by hand,
   **Then** it runs the same checks, build and publish as an automatic run.

### Edge Cases

- Pages is not enabled, or its source is not set to GitHub Actions: the publish step fails with
  the platform's message, the check and build steps still report their own result, and the README
  names the setting to change.
- Two commits land on `main` a few seconds apart: only one publish runs at a time, the newest
  commit ends up live, and a publish already in progress is never cut off halfway.
- The commit changes only the publish workflow file: a publish run starts, so a workflow change is
  tried right away.
- The repository variable for the default API address is missing or is not a valid http(s)
  address: the published war room falls back to `http://localhost:3000`, as the local build does.
- The published page is served over https and the API runs on `http://localhost`: the browser may
  ask the engineer to allow access to the local network, or refuse it. The README says so and
  names the alternative (serve the API over https).
- The API does not list the Pages origin in `OPSPILOT_CORS_ORIGINS`: the war room shows its
  existing "cannot reach the API" error, and the README explains the fix.
- A pull request comes from a fork: its checks run with read-only access and it can never publish.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A publish run MUST start on its own for every commit on `main` that changes
  `web/` or the publish workflow itself, and MUST NOT start for other commits.
- **FR-002**: A maintainer MUST be able to start the publish run by hand.
- **FR-003**: Before publishing, the run MUST install the war room's dependencies exactly as the
  lockfile pins them, then run the war room's tests, its type-check and its production build
  (which includes the base-path check). Any failure MUST stop the run before publishing.
- **FR-004**: Publishing MUST use the platform's two official steps, in two separate jobs:
  package the build output as a Pages artifact, then deploy that artifact. The deploy job MUST
  record the public address on the run.
- **FR-005**: The run MUST hold only the permissions it needs, granted per job: the check and
  build job reads the repository contents and nothing else; the deploy job may write to Pages and
  request an identity token for the deployment, and nothing else.
- **FR-006**: At most one publish MUST run at a time for the repository. A newer queued run
  replaces an older queued one, and a publish in progress MUST NOT be cancelled.
- **FR-007**: Pull requests that change `web/` or the workflow MUST run the same checks and build,
  and MUST NOT publish.
- **FR-008**: The published war room's asset paths MUST match the address it is served from.
  The base path MUST become a build-time setting with `/opspilot/` as its default. The publish
  run MUST build with `/<repository-name>/` (today `/ops-pilot-spec-kit/`), so the site works on
  this repository and on any fork without a rename. The base-path check MUST read the same
  setting, so it guards the local build and the published build alike. An invalid value (empty,
  or not starting and ending with `/`) MUST fail the build instead of producing a broken site.
- **FR-009**: The published war room's default API address MUST come from an optional repository
  variable read at build time. When the variable is unset or invalid, the existing fallback
  (`http://localhost:3000`) MUST apply. The run MUST NOT use any secret.
- **FR-010**: The build MUST run on a Node.js version the project supports (22.13 or newer).
- **FR-011**: The README MUST be updated to: describe the war room and its commands; give the
  public address; explain the one-time Pages setting, what starts a publish run and how to start
  one by hand; document the repository variable for the default API address; document
  `OPSPILOT_CORS_ORIGINS` and the Pages origin to add to it; note the browser's local-network
  behaviour; and list features `013` to `017` in the features table.
- **FR-012**: Local commands MUST keep working unchanged: `npm run dev --prefix web` still serves
  the war room on `http://localhost:5173/opspilot/`, and `npm run build --prefix web` still
  passes on a developer's machine.

### Key Entities

- **Publish run**: one execution of the workflow for a commit or a manual start. It has a trigger,
  a check-and-build job, and, on `main` only, a deploy job. It ends live, failed before
  publishing, or failed while publishing.
- **Pages artifact**: the packaged build output of one run. Deploying it replaces the whole live
  site.
- **Default API address variable**: an optional, public repository setting read at build time.
  It is not a secret; the engineer can still change the address in the war room's settings.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Within 10 minutes of a war room change landing on `main`, the public address serves
  the new version.
- **SC-002**: Opening the public address loads the war room with zero failed asset requests.
- **SC-003**: No commit that fails a war room test, the type-check or the build ever reaches the
  public address.
- **SC-004**: A newcomer following only the README enables publishing on a fork and gets the
  published war room to answer a message from their own API in under 15 minutes.
- **SC-005**: The workflow grants no permission beyond reading contents, writing to Pages and
  requesting an identity token, and grants the last two to the deploy job only.

## Assumptions

- The GitHub Pages hosting, the "Actions" publishing source, and the official artifact upload and
  deploy steps are user-mandated constraints of this feature, not open choices.
- The repository is public, so Pages is available on the free plan.
- A maintainer sets the repository's Pages source to "GitHub Actions" once, by hand. The run does
  not try to enable Pages itself, because the default run token cannot.
- The war room is a single page with no client-side routes, so no 404 fallback page is needed.
- Only the war room is published. The API is not deployed by this feature; engineers point the
  published page at an API they run themselves.
- The API's CORS list (feature 016) already accepts extra origins through
  `OPSPILOT_CORS_ORIGINS`; this feature documents the value and does not change the API.
- The base path stays `/opspilot/` wherever the setting is absent, so feature 016's contract
  for local use is unchanged; a repository rename or a custom domain is not needed.
- The existing build-time variable `VITE_OPSPILOT_API_URL` is how the default API address is set;
  the repository variable feeds it.
