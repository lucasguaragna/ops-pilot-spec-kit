# Implementation Plan: War Room on GitHub Pages

**Branch**: `017-web-pages-deploy` | **Date**: 2026-12-06 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/017-web-pages-deploy/spec.md`

## Summary

A new workflow, `.github/workflows/pages.yml`, publishes `web/` to the repository's GitHub Pages
site. A read-only `build` job installs from the lockfile, runs the war room's tests and its
production build, and uploads `web/dist` with `actions/upload-pages-artifact`. A `deploy` job,
the only one with `pages: write` and `id-token: write`, publishes it with `actions/deploy-pages`.
It runs on `main` pushes that touch `web/` or the workflow, and on manual starts. Pull requests
run the build job only (research R1–R3).

To make the assets load at `https://<user>.github.io/<repo>/`, the base path becomes a build-time
setting, `OPSPILOT_WEB_BASE` (default `/opspilot/`). One pure, zod-validated function feeds both
`vite.config.ts` and the asset check, which moves to TypeScript so it can share that function
(R4, R5). The README gains a war room section, the publish setup, and features 013–017.

## Technical Context

**Language/Version**: TypeScript ESM, `strict: true`, in `web/`; GitHub Actions YAML. The build
runs on Node.js 22 (newest 22.x, at least 22.13).

**Primary Dependencies**:

- Already in `web/`: `vite`, `zod`, `tsx`. No new npm dependency.
- Actions, pinned by SHA: `actions/checkout` v7.0.1, `actions/setup-node` v7.1.0,
  `actions/upload-pages-artifact` v5.0.0, `actions/deploy-pages` v5.0.1 (R1).

**Storage**: N/A.

**Testing**: `node:test` via `tsx` (`npm test --prefix web`). The new test files live in
`web/config/`, so the web test glob and `tsconfig.json` `include` are widened to cover it. The
workflow itself is checked with the quickstart runs: a real publish, a failing commit, and a pull
request.

**Target Platform**: GitHub-hosted `ubuntu-latest` runners; GitHub Pages project site at
`https://lucasguaragna.github.io/ops-pilot-spec-kit/`.

**Project Type**: Web application (the API at the root plus the `web/` frontend). This feature
touches only `web/`'s build, CI and docs.

**Performance Goals**: A publish run finishes in under 10 minutes from push (SC-001); the npm
cache keeps `npm ci` short.

**Constraints**:

- no secrets in the workflow or the build;
- the build job holds `contents: read` only;
- one deployment at a time, never cancelled midway;
- local `dev` and `build` behave as today when `OPSPILOT_WEB_BASE` is unset (FR-012).

**Scale/Scope**: One workflow, two jobs, two small pure modules with tests, one script rewrite,
README and `CLAUDE.md` updates.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How this plan complies |
| --- | --- | --- |
| I. Layered MVC | Pass (N/A in spirit) | Build tooling, no request path. Logic stays in pure modules under `web/config/`; `vite.config.ts` and `scripts/check-base.ts` are thin edges that read env and files |
| II. Validated Boundaries | Pass | `OPSPILOT_WEB_BASE` is external input to the build; `parseBasePath` validates it with a zod schema. `VITE_OPSPILOT_API_URL` keeps its existing validation |
| III. Domain Errors at the Edge | Pass | Pure functions return `{ ok: false, reason }`; only `vite.config.ts` (throws) and `check-base.ts` (prints, exit 1) turn that into a failure |
| IV. Pure Functions | Pass | `parseBasePath`, `resolveBasePath(env)` and `checkAssets(html, base)` take inputs and return values; file reads, `process.env` and `process.exit` stay in the edges |
| V. Tested and Green | Pass | Each new function ships with tests; the workflow runs `npm test` and `npm run build` (which runs `typecheck` and the asset check) before any publish. Root `npm test` and `typecheck` are untouched and must stay green |
| Secrets | Pass | No secret is read; the API address comes from a public repository variable. `.env` is not read |
| Stack | Pass | No new dependency; Actions is CI, not a runtime stack change |

**Post-design re-check (after Phase 1)**: still passes. The contracts add one env variable and
one workflow and change no runtime behaviour of the API or the war room.

## Project Structure

### Documentation (this feature)

```text
specs/017-web-pages-deploy/
├── plan.md              # This file
├── research.md          # Phase 0: R1–R8
├── data-model.md        # Phase 1: publish run, base path, settings
├── quickstart.md        # Phase 1: validation runs
├── contracts/
│   ├── pages-workflow.md   # triggers, jobs, permissions, concurrency
│   └── build-config.md     # OPSPILOT_WEB_BASE, VITE_OPSPILOT_API_URL, check output
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
.github/
└── workflows/
    └── pages.yml               # NEW: build (read-only) + deploy (pages, id-token)

web/
├── config/                     # NEW: pure build-config logic, tested
│   ├── base-path.ts            # parseBasePath, resolveBasePath, DEFAULT_BASE_PATH
│   ├── base-path.test.ts
│   ├── check-assets.ts         # checkAssets(html, base)
│   └── check-assets.test.ts
├── scripts/
│   ├── check-base.mjs          # REMOVED
│   └── check-base.ts           # NEW: edge; reads env + dist/index.html, prints, exit code
├── src/model/settings.test.ts  # + empty-string case for defaultApiUrl
├── vite.config.ts              # base: resolveBasePath(process.env)
├── package.json                # test glob + check-base via tsx
└── tsconfig.json               # include config/ and scripts/

README.md                       # war room section, publish setup, features 013–017
CLAUDE.md                       # base path note, OPSPILOT_WEB_BASE
```

**Structure Decision**: Keep the existing two-package layout. Build-config logic gets its own
`web/config/` folder instead of `web/src/`, because it runs in Node at build time and must not be
bundled into the browser app. The workflow lives at the repository root, where GitHub reads it.

## Complexity Tracking

No violations to justify.
