import type { RequestHandler } from "express";
import { z } from "zod";

/** The war room's Vite dev origin: the only one allowed when OPSPILOT_CORS_ORIGINS is not set. */
export const DEFAULT_CORS_ORIGINS: readonly string[] = ["http://localhost:5173"];

export interface CorsDecision {
  headers: Record<string, string>;
  /** True for an allowed preflight, which ends with 204 and never reaches a route. */
  preflight: boolean;
}

/**
 * Pure: the CORS headers for one request. An origin outside the list gets no headers, so the
 * browser blocks the reply; the server still handles it, because CORS is a browser rule, not auth.
 */
export function corsDecision(
  request: { origin: string | undefined; method: string },
  allowedOrigins: readonly string[],
): CorsDecision {
  const { origin, method } = request;
  if (origin === undefined || !allowedOrigins.includes(origin)) return { headers: {}, preflight: false };
  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    "Access-Control-Expose-Headers": "X-Request-Id",
  };
  if (method.toUpperCase() !== "OPTIONS") return { headers, preflight: false };
  return {
    headers: {
      ...headers,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
    },
    preflight: true,
  };
}

const Origin = z
  .string()
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "http:" || url.protocol === "https:") && url.origin === value;
    } catch {
      return false;
    }
  }, "Each origin must be http(s)://host[:port] with no path");

const Origins = z.array(Origin).min(1);

/** Pure: OPSPILOT_CORS_ORIGINS as a list; absent or blank gives the dev default. */
export function parseCorsOrigins(raw: string | undefined): z.ZodSafeParseResult<readonly string[]> {
  const items = (raw ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  if (items.length === 0) return { success: true, data: DEFAULT_CORS_ORIGINS };
  return Origins.safeParse(items);
}

/** Sets the CORS headers of each request and ends allowed preflights with 204. */
export function corsMiddleware(allowedOrigins: readonly string[]): RequestHandler {
  return (req, res, next) => {
    const decision = corsDecision({ origin: req.get("Origin"), method: req.method }, allowedOrigins);
    for (const [name, value] of Object.entries(decision.headers)) res.setHeader(name, value);
    if (decision.preflight) {
      res.status(204).end();
      return;
    }
    next();
  };
}
