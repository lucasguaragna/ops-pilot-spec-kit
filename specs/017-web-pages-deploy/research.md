# Research: War Room on GitHub Pages

All findings were checked on 2026-12-06 against the GitHub Pages docs ("Using custom workflows
with GitHub Pages"), the Vite static-deploy and config docs (Context7), and the GitHub releases
API for each action.

## R1. Publish flow and action versions

**Decision**: One workflow, `.github/workflows/pages.yml`, with two jobs:

- `build`: checkout, setup Node, `npm ci`, `npm test`, `npm run build` (all with `--prefix web` /
  `working-directory: web`), then `actions/upload-pages-artifact` with `path: web/dist`. The
  upload step is skipped on pull requests.
- `deploy`: `needs: build`, environment `github-pages` with `url:
  ${{ steps.deployment.outputs.page_url }}`, one step `actions/deploy-pages`. Runs only for
  `push` and `workflow_dispatch` on `refs/heads/main`.

Actions are pinned to full commit SHAs with the version in a comment:

| Action | Version | SHA | Released |
| --- | --- | --- | --- |
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` | 2026-07-20 |
| `actions/setup-node` | v7.1.0 | `949feb2413d6458794dcd2491c4babbbce0c15c1` | 2026-10-08 |
| `actions/upload-pages-artifact` | v5.0.0 | `fc324d3547104276b827a68afc52ff2a11cc49c9` | 2026-04-10 |
| `actions/deploy-pages` | v5.0.1 | `368f82528645a54fb793d4d04e342629a3f51346` | 2026-09-01 |

**Rationale**: Two jobs are what FR-004 and FR-005 ask for: the build job never holds a write
permission, and only the deploy job touches Pages. `needs: build` is required by `deploy-pages`;
without it the deploy job waits for an artifact that never comes. A SHA pin cannot be moved by a
re-tagged release. `setup-node` v7.2.0 (2026-12-02) is newer than two weeks, so v7.1.0 is used.

**Alternatives considered**:

- Single job, as in the Vite example: simpler, but the whole job would hold `pages: write` and
  `id-token: write` while running third-party `npm ci` scripts. Rejected by FR-005.
- `actions/configure-pages`: its `base_path` output would handle custom domains, but it calls the
  Pages API and needs `pages: read` in the build job, and it cannot enable Pages with the default
  token anyway. Not needed for a project site; rejected to keep the build job read-only.
- Tag pins (`@v5`): readable, but a moved tag changes what runs. Rejected.

## R2. Permissions

**Decision**: Workflow-level `permissions: {}` (nothing). `build` gets `contents: read`. `deploy`
gets `pages: write` and `id-token: write`.

**Rationale**: `deploy-pages` needs at least `pages: write` and `id-token: write` (the docs'
minimum); the OIDC token proves to Pages that the deployment comes from this workflow run. The
deploy job does not check out code, so it needs no `contents: read`. Starting from `{}` means a
job added later gets nothing by default. This meets SC-005.

**Alternatives considered**: Workflow-level `contents: read, pages: write, id-token: write`, as
in both doc examples. Rejected: it hands write permissions to the build job.

## R3. Triggers, path filters and concurrency

**Decision**:

- `push` on `main` with `paths: [web/**, .github/workflows/pages.yml]`.
- `pull_request` with the same paths (checks and build only).
- `workflow_dispatch`.
- `concurrency: { group: pages, cancel-in-progress: false }` on the **deploy job** only.

**Rationale**: The path filter gives FR-001 (no run for API-only commits) and the workflow path
gives the "workflow-only change" edge case. GitHub keeps at most one running and one pending job
per concurrency group, and a newer pending job replaces the older pending one, which is FR-006.
`cancel-in-progress: false` keeps a running deployment from being cut off. Putting the group on
the deploy job keeps pull-request checks from queuing behind a deployment.

**Alternatives considered**: `cancel-in-progress: true` (the Vite example). Rejected: the spec
forbids cutting off a deployment in progress.

## R4. Base path as a build-time setting

**Decision**: A new environment variable, `OPSPILOT_WEB_BASE`, read from `process.env` by both
`web/vite.config.ts` and the asset check. Unset gives `/opspilot/`. The workflow sets
`OPSPILOT_WEB_BASE: /${{ github.event.repository.name }}/` on the build step.

A pure function `parseBasePath` validates the value with a zod schema: it must start and end with
`/`, contain only URL path characters, and have no empty (`//`) or dot (`.`, `..`) segments.
`/` alone is valid (a custom domain or a `<user>.github.io` site). An invalid value throws in
`vite.config.ts`, so the build fails before it writes anything.

**Rationale**: Vite evaluates its config with only `process.env` available; `.env` files load
later (Vite docs, "Using Environment Variables in Config"). That matches CI, where the variable is
set on the step, and needs no `loadEnv`. The name has no `VITE_` prefix on purpose: the value
configures the build and must not be exposed to app code. The repository name comes from the
event payload, so forks work without editing the workflow (SC-004).

**Alternatives considered**:

- Vite's `--base` CLI flag: the asset check would not see it, so the two could drift. Rejected.
- `VITE_BASE`: would leak into `import.meta.env` for no reason. Rejected.
- Deriving the base from the built `index.html` in the check: the check would then verify the
  build against itself and catch nothing. Rejected.

## R5. Asset check reads the same setting

**Decision**: `web/scripts/check-base.mjs` becomes `web/scripts/check-base.ts`, run with `tsx`
(already a dev dependency). Its matching logic moves into a pure, tested function `checkAssets(html,
base)` in `web/config/`. The script only reads the env and the file, prints, and sets the exit code.

**Rationale**: The project baseline is Node 22.13, which cannot run `.ts` files without a flag, so
an `.mjs` script could not import the TypeScript `parseBasePath`. Running it through `tsx` lets
the config and the check share one function, and moving the logic out makes it testable (the
current check has no test).

**Alternatives considered**: A shared `.mjs` module with JSDoc types. Rejected: not type-checked
under `strict`, and not covered by the `*.test.ts` runner.

## R6. Node version and install

**Decision**: `actions/setup-node` with `node-version: 22`, `cache: npm`,
`cache-dependency-path: web/package-lock.json`; install with `npm ci` in `web/`.

**Rationale**: `22` resolves to the newest 22.x, which is at least 22.13 (FR-010). `npm ci`
installs exactly the lockfile (FR-003). Only `web/` is installed: the war room build and tests do
not import the root package.

## R7. Default API address

**Decision**: The build step sets `VITE_OPSPILOT_API_URL: ${{ vars.OPSPILOT_API_URL }}`. When the
repository variable is unset, the expression is an empty string, which `defaultApiUrl` already
rejects, so the war room falls back to `http://localhost:3000` (FR-009).

**Rationale**: Repository variables are plain, non-secret settings, which fits a URL the browser
will show anyway. No code change is needed; the existing `defaultApiUrl` tests already cover the
invalid and missing cases. One test is added for the empty string to pin this behaviour.

## R8. Calling a local API from the published page

**Finding**: The published page is served from `https://<user>.github.io`, so the API must list
that origin (scheme and host, no path) in `OPSPILOT_CORS_ORIGINS`. Browsers treat
`http://localhost` as a secure context, so an https page may call it, but recent Chrome versions
ask the user for permission to access the local network, and some browsers block it. The README
documents both points and suggests serving the API over https as the alternative. No code change.
