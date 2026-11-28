import { createLogger, type Logger } from "../obs/logger.ts";

/** Drops every line, so tests stay silent. */
export const silentLogger: Logger = createLogger(() => {});

const FIXED_AT = new Date("2026-01-01T00:00:00.000Z");

/** Collects every line with a fixed clock, so lines are deterministic. */
export function captureLogger(): {
  logger: Logger;
  lines: string[];
  events(): Record<string, unknown>[];
} {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line), () => FIXED_AT);
  return {
    logger,
    lines,
    events: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}
