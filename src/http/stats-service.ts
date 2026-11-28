import type { StatsReport } from "../domain/schemas.ts";
import { computeStats } from "../stats/compute-stats.ts";
import { DEFAULT_SINCE, parseSince } from "../stats/since.ts";
import type { ResolvedSettings } from "./server.ts";

/**
 * The usage report for the window `since` names (24h when absent). Read-only: it lists the stored
 * requests of the window and summarizes them. Throws `InvalidSinceError` for a bad `since`.
 */
export function getStatsReport(settings: ResolvedSettings, since: string | undefined): StatsReport {
  const { from, to, since: used } = parseSince(since ?? DEFAULT_SINCE, settings.clock());
  const window = { since: used, from: from.toISOString(), to: to.toISOString() };
  const records = settings.requests.listSince(window.from);
  return computeStats(records, window, settings.prices);
}
