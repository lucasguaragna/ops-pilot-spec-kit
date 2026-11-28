import type { RequestHandler } from "express";
import { InvalidSinceError } from "../domain/errors.ts";
import { getStatsReport } from "./stats-service.ts";
import { StatsErrorReply, StatsQuery, StatsReply, toIssues } from "./schemas.ts";
import type { ResolvedSettings } from "./server.ts";

const INVALID_SINCE_MESSAGE = "since must be a whole number followed by m, h, or d, for example 24h";

/**
 * GET /stats. It has no request context, so it records nothing, logs nothing, and is not counted in
 * its own numbers. A bad `since` is a 400; any other failure goes to the error handler (500).
 */
export function getStats(settings: ResolvedSettings): RequestHandler {
  return (req, res, next) => {
    try {
      const query = StatsQuery.safeParse(req.query);
      if (!query.success) {
        res.status(400).json(
          StatsErrorReply.parse({ error: "invalid_query", message: INVALID_SINCE_MESSAGE, issues: toIssues(query.error) }),
        );
        return;
      }
      try {
        res.status(200).json(StatsReply.parse(getStatsReport(settings, query.data.since)));
      } catch (error) {
        if (!(error instanceof InvalidSinceError)) throw error;
        res.status(400).json(
          StatsErrorReply.parse({
            error: "invalid_query",
            message: error.message,
            issues: [{ path: ["since"], message: error.message }],
          }),
        );
      }
    } catch (error) {
      next(error);
    }
  };
}
