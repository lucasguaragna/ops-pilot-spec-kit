# Quickstart: validate the Pages publish

## Prerequisites

- Node.js 22.13+, `npm ci` done in `web/`.
- Push access to the repository; `gh` signed in (optional, for the CLI checks).
- Once: Settings → Pages → Source: **GitHub Actions**.

## 1. Local checks (before pushing)

```sh
npm test --prefix web
npm run typecheck --prefix web
npm run build --prefix web                                   # check-base: N assets under /opspilot/
OPSPILOT_WEB_BASE=/ops-pilot-spec-kit/ npm run build --prefix web   # ... under /ops-pilot-spec-kit/
OPSPILOT_WEB_BASE=nope npm run build --prefix web            # fails, nothing published
npm test && npm run typecheck                                # root stays green
```

Expected: the first four commands pass, the invalid base fails with a reason, the root stays green.

Preview the Pages build locally:

```sh
export OPSPILOT_WEB_BASE=/ops-pilot-spec-kit/
npm run build --prefix web && npm run preview --prefix web   # http://localhost:4173/ops-pilot-spec-kit/
```

Open the printed URL; the war room loads with no 404 in the network panel.

## 2. First publish (US1, SC-001, SC-002)

1. Merge the feature into `main`.
2. Actions → "Deploy war room to Pages" shows a run; both jobs succeed in under 10 minutes.
3. The `deploy` job's environment shows `https://lucasguaragna.github.io/ops-pilot-spec-kit/`.
4. Open it: the war room renders, and the network panel shows no failed request.

CLI: `gh run list --workflow pages.yml --limit 1` and `gh api repos/{owner}/{repo}/pages --jq .html_url`.

## 3. Path filter (US1 scenario 4)

Push a commit that changes only `README.md` to `main`. No new run of the workflow appears.

## 4. A broken commit is not published (US2, SC-003)

On a scratch branch, make one test in `web/src/model/settings.test.ts` fail and open a pull
request: the `build` job fails, `deploy` does not appear. (To test it on `main`, push the broken
commit, check the run fails at "Test" with `deploy` skipped and the live site unchanged, then
revert.)

## 5. Pull requests never publish (US2 scenario 3)

Open a pull request that changes `web/`. The `build` job runs without the upload step; no
`deploy` job, no new deployment under Environments → github-pages.

## 6. Manual run (US4)

Actions → "Deploy war room to Pages" → Run workflow on `main`. Both jobs run and publish.

## 7. Talk to a local API from the published page (US3, SC-004)

```sh
OPSPILOT_CORS_ORIGINS=http://localhost:5173,https://lucasguaragna.github.io npm run dev
```

Open the published page, gear → `http://localhost:3000`, send "what is firing right now?". If the
browser asks to allow local network access, allow it; the answer appears in the thread.

## 8. Permissions (SC-005)

```sh
grep -n -A3 "permissions" .github/workflows/pages.yml
grep -n "secrets\." .github/workflows/pages.yml   # no match
```

Expected: workflow `{}`, build `contents: read`, deploy `pages: write` and `id-token: write`.
