# Data Model: War Room on GitHub Pages

No database change. The "entities" here are a CI run, its artifact, and the build settings.

## Publish run

One execution of `.github/workflows/pages.yml`.

| Field | Values | Notes |
| --- | --- | --- |
| trigger | `push` (main), `pull_request`, `workflow_dispatch` | Path filter: `web/**`, `.github/workflows/pages.yml` (not for `workflow_dispatch`) |
| commit | SHA | The commit built and, on main, published |
| build job | `success` / `failure` | Install, test, build, check assets, upload (upload skipped on PRs) |
| deploy job | `skipped` / `success` / `failure` | Runs only if build succeeded, trigger is not `pull_request`, and ref is `refs/heads/main` |
| page_url | URL | Output of `deploy-pages`; shown on the run's environment |

### States

```text
queued ──▶ building ──▶ build failed                (live site unchanged)
                    └─▶ built ──▶ (PR) done           (nothing published)
                              └─▶ deploy pending ──▶ deploying ──▶ live
                                        │                     └─▶ deploy failed (live site unchanged)
                                        └─▶ replaced by a newer pending run
```

Rules:

- At most one deploy job runs at a time (`concurrency: pages`). A newer pending deploy replaces
  an older pending one. A running deploy is never cancelled.
- A failed build never reaches `deploy pending`.

## Pages artifact

| Field | Value |
| --- | --- |
| content | `web/dist/` built with `OPSPILOT_WEB_BASE=/<repo>/` |
| format | gzip tar, no symlinks or hard links, under 10 GB (`upload-pages-artifact` builds it) |
| lifetime | Deploying it replaces the whole live site |

## Base path setting

| Field | Value |
| --- | --- |
| source | `process.env.OPSPILOT_WEB_BASE` at build time |
| default | `/opspilot/` when unset |
| valid | Starts and ends with `/`; characters `A-Z a-z 0-9 - . _ ~ /`; no `//`; no `.` or `..` segment. `/` alone is valid |
| invalid | Anything else, including the empty string. The build fails with a reason |
| readers | `web/vite.config.ts` (`base`) and `web/scripts/check-base.ts` (expected prefix) |

Examples:

| Input | Result |
| --- | --- |
| unset | `/opspilot/` |
| `/ops-pilot-spec-kit/` | `/ops-pilot-spec-kit/` |
| `/` | `/` |
| `""` | error: empty |
| `opspilot/` | error: must start with `/` |
| `/opspilot` | error: must end with `/` |
| `/a//b/` | error: empty segment |
| `/../x/` | error: dot segment |
| `/a b/` | error: character not allowed |

## Default API address variable

| Field | Value |
| --- | --- |
| source | Repository variable `OPSPILOT_API_URL` → build env `VITE_OPSPILOT_API_URL` |
| unset | The expression yields `""`; `defaultApiUrl` falls back to `http://localhost:3000` |
| secret | No. It ends up in the published JavaScript |
| override | The engineer can still change the address in the war room's settings dialog |
