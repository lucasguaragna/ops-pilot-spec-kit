import { z } from "zod";

export interface Settings {
  /** Absolute http(s) URL with no trailing slash. */
  apiUrl: string;
}

export const FALLBACK_API_URL = "http://localhost:3000";

export type ParsedUrl = { ok: true; value: string } | { ok: false; reason: string };

/** Pure: the address typed by the engineer, normalized, or a plain-language reason it is refused. */
export function parseApiUrl(input: string): ParsedUrl {
  const text = input.trim();
  if (text === "") return { ok: false, reason: "Enter the API address, for example http://localhost:3000" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "This is not a full address. Start with http:// or https://" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "Only http:// and https:// addresses are supported" };
  }
  if (url.search !== "" || url.hash !== "") {
    return { ok: false, reason: "Remove the ? or # part of the address" };
  }
  return { ok: true, value: `${url.origin}${url.pathname}`.replace(/\/+$/, "") };
}

/** Pure: the default address, from the build-time variable when it is a valid URL. */
export function defaultApiUrl(env: { VITE_OPSPILOT_API_URL?: string }): string {
  const parsed = env.VITE_OPSPILOT_API_URL === undefined ? undefined : parseApiUrl(env.VITE_OPSPILOT_API_URL);
  return parsed?.ok ? parsed.value : FALLBACK_API_URL;
}

const StoredSettings = z.object({ apiUrl: z.string() });

/** Pure: stored text as settings; anything unreadable or invalid gives the default. */
export function parseSettings(raw: string | null, fallbackUrl: string): Settings {
  if (raw === null) return { apiUrl: fallbackUrl };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { apiUrl: fallbackUrl };
  }
  const stored = StoredSettings.safeParse(json);
  if (!stored.success) return { apiUrl: fallbackUrl };
  const url = parseApiUrl(stored.data.apiUrl);
  return { apiUrl: url.ok ? url.value : fallbackUrl };
}
