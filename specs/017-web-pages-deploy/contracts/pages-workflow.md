# Contract: Pages workflow

File: `.github/workflows/pages.yml`. This is the observable behaviour; the YAML must satisfy all of
it.

## Triggers

| Event | Filter | Jobs that run |
| --- | --- | --- |
| `push` | branch `main`; paths `web/**`, `.github/workflows/pages.yml` | `build`, `deploy` |
| `pull_request` | paths `web/**`, `.github/workflows/pages.yml` | `build` (no upload) |
| `workflow_dispatch` | none | `build`, `deploy` (deploy only when run on `main`) |

Any other push (for example only `src/**` or `docs/**`) starts no run.

## Permissions

| Scope | Permissions |
| --- | --- |
| workflow | `{}` |
| `build` | `contents: read` |
| `deploy` | `pages: write`, `id-token: write` |

No other permission anywhere. No `secrets.*` reference anywhere.

## Job `build`

`runs-on: ubuntu-latest`, `defaults.run.working-directory: web`.

| # | Step | Contract |
| --- | --- | --- |
| 1 | Checkout | `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1` |
| 2 | Setup Node | `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `node-version: 22`, `cache: npm`, `cache-dependency-path: web/package-lock.json` |
| 3 | Install | `npm ci` |
| 4 | Test | `npm test` |
| 5 | Build | `npm run build` with env `OPSPILOT_WEB_BASE: /${{ github.event.repository.name }}/` and `VITE_OPSPILOT_API_URL: ${{ vars.OPSPILOT_API_URL }}`. The script runs type-check, `vite build` and the asset check |
| 6 | Upload | `actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9 # v5.0.0`, `path: web/dist`; `if: github.event_name != 'pull_request'` |

Any failing step fails the job, and `deploy` does not run.

## Job `deploy`

| Key | Value |
| --- | --- |
| `needs` | `build` |
| `if` | `github.event_name != 'pull_request' && github.ref == 'refs/heads/main'` |
| `runs-on` | `ubuntu-latest` |
| `environment` | `name: github-pages`, `url: ${{ steps.deployment.outputs.page_url }}` |
| `concurrency` | `group: pages`, `cancel-in-progress: false` |
| step | `id: deployment`, `actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346 # v5.0.1` |

## Preconditions (manual, once)

- Repository Settings → Pages → Source: **GitHub Actions**.
- Optional: Settings → Secrets and variables → Actions → Variables → `OPSPILOT_API_URL`.
