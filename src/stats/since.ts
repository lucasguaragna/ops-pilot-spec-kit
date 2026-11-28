import { InvalidSinceError } from "../domain/errors.ts";

export const DEFAULT_SINCE = "24h";

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
const SINCE_PATTERN = /^([1-9][0-9]*)([mhd])$/;

/** The source of the pattern, shared with the HTTP query schema so both reject the same texts. */
export const SINCE_PATTERN_SOURCE = SINCE_PATTERN.source;

export interface ParsedSince {
  since: string;
  /** `to` minus the duration. Inclusive. */
  from: Date;
  to: Date;
}

/**
 * Pure: the window that `since` names, ending at `now`. Throws `InvalidSinceError` for anything but
 * a positive whole number followed by `m` (minutes), `h` (hours), or `d` (days).
 */
export function parseSince(since: string, now: Date): ParsedSince {
  const match = SINCE_PATTERN.exec(since);
  if (match === null) throw new InvalidSinceError(since);
  const duration = Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
  const from = new Date(now.getTime() - duration);
  // A duration so large that the instant is not a valid date is as wrong as any other bad text.
  if (Number.isNaN(from.getTime())) throw new InvalidSinceError(since);
  return { since, from, to: now };
}
