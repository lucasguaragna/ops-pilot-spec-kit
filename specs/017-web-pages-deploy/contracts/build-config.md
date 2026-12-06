# Contract: War room build configuration

## Environment variables read by `npm run build --prefix web`

| Variable | Read by | Default | Invalid value |
| --- | --- | --- | --- |
| `OPSPILOT_WEB_BASE` | `vite.config.ts`, `scripts/check-base.ts` | `/opspilot/` | Build fails before writing `dist/` (see validation in [data-model.md](../data-model.md#base-path-setting)) |
| `VITE_OPSPILOT_API_URL` | app code (`defaultApiUrl`) | `http://localhost:3000` | Falls back to the default (unchanged from 016) |

`OPSPILOT_WEB_BASE` is not exposed to app code. Both readers resolve it with the same function,
so they cannot disagree.

## Module `web/config/base-path.ts`

```ts
export const DEFAULT_BASE_PATH = "/opspilot/";
export type ParsedBasePath = { ok: true; value: string } | { ok: false; reason: string };
/** Pure: validate a base path. */
export function parseBasePath(input: string): ParsedBasePath;
/** Pure: the base path for an environment; unset gives DEFAULT_BASE_PATH. */
export function resolveBasePath(env: { OPSPILOT_WEB_BASE?: string }): ParsedBasePath;
```

## Module `web/config/check-assets.ts`

```ts
export type AssetCheck =
  | { ok: true; count: number }
  | { ok: false; reason: "no-local-assets" }
  | { ok: false; reason: "outside-base"; outside: string[] };
/** Pure: local src/href URLs in the HTML must all start with base. */
export function checkAssets(html: string, base: string): AssetCheck;
```

"Local" keeps today's meaning: not `scheme:`, not `//host`, not `#fragment`.

## Script output (`scripts/check-base.ts`)

| Case | stdout / stderr | Exit |
| --- | --- | --- |
| all assets under base | `check-base: <n> assets under <base>` | 0 |
| no local assets | `check-base: dist/index.html references no local assets` | 1 |
| assets outside base | `check-base: assets outside <base>: <url>, <url>` | 1 |
| invalid `OPSPILOT_WEB_BASE` | `check-base: <reason>` | 1 |

## Local commands (unchanged)

- `npm run dev --prefix web` → `http://localhost:5173/opspilot/`
- `npm run build --prefix web` → assets under `/opspilot/`
- `OPSPILOT_WEB_BASE=/ops-pilot-spec-kit/ npm run build --prefix web` → assets under
  `/ops-pilot-spec-kit/`, the same build the workflow makes
