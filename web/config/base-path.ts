export const DEFAULT_BASE_PATH = "/opspilot/";

export type ParsedBasePath = { ok: true; value: string } | { ok: false; reason: string };

/** Pure: validate a base path. */
export function parseBasePath(input: string): ParsedBasePath {
  if (input.length === 0) return { ok: false, reason: "base path must not be empty" };
  if (!input.startsWith("/")) return { ok: false, reason: "base path must start with /" };
  if (!input.endsWith("/")) return { ok: false, reason: "base path must end with /" };
  if (input === "/") return { ok: true, value: input };

  for (const segment of input.slice(1, -1).split("/")) {
    if (segment.length === 0) return { ok: false, reason: "base path contains an empty segment" };
    if (segment === "." || segment === "..") return { ok: false, reason: "base path contains a dot segment" };
    if (!/^[A-Za-z0-9._~-]+$/.test(segment)) {
      return { ok: false, reason: "base path contains a character not allowed" };
    }
  }

  return { ok: true, value: input };
}

/** Pure: the base path for an environment; unset gives DEFAULT_BASE_PATH. */
export function resolveBasePath(env: { OPSPILOT_WEB_BASE?: string }): ParsedBasePath {
  if (env.OPSPILOT_WEB_BASE === undefined) return { ok: true, value: DEFAULT_BASE_PATH };
  return parseBasePath(env.OPSPILOT_WEB_BASE);
}
