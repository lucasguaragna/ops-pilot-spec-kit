import {
  UNKNOWN_GROUP,
  type ModelUsage,
  type RequestRecord,
  type RouteUsage,
  type StatsReport,
  type StatsWindow,
  type Usage,
} from "../domain/schemas.ts";
import { percentile } from "./percentile.ts";
import { priceOf, type Prices } from "./prices.ts";

/** Outcomes that are not errors: the run answered, stopped at the iteration limit, or paused for approval. */
const SUCCESS_OUTCOMES: ReadonlySet<string> = new Set(["completed", "iteration_limit", "awaiting_approval"]);

const MICRO = 1_000_000;
const roundCost = (usd: number): number => Math.round(usd * MICRO) / MICRO;

export interface RecordCost {
  costUsd: number;
  /** True when the request used tokens on a paid model with no known price. */
  unpriced: boolean;
}

/**
 * Pure: what one request cost. No metrics or no tokens cost nothing and are never unpriced. A
 * `:free` model costs 0. A priced model costs tokens times price per million. A paid model with
 * no price, or tokens with no model, adds 0 and is flagged, so the total is never silently low.
 */
export function costOf(record: RequestRecord, prices: Prices): RecordCost {
  const metrics = record.metrics;
  const prompt = metrics?.promptTokens ?? 0;
  const completion = metrics?.completionTokens ?? 0;
  if (metrics === null || prompt + completion === 0) return { costUsd: 0, unpriced: false };
  const price = metrics.modelUsed === null ? undefined : priceOf(metrics.modelUsed, prices);
  if (price === "free") return { costUsd: 0, unpriced: false };
  if (price === undefined) return { costUsd: 0, unpriced: true };
  return {
    costUsd: (prompt * price.promptPerMTok + completion * price.completionPerMTok) / MICRO,
    unpriced: false,
  };
}

/** Pure: the numbers of one set of requests. */
export function summarize(records: readonly RequestRecord[], prices: Prices): Usage {
  let errors = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let cost = 0;
  let unpricedRequests = 0;
  const durations: number[] = [];
  for (const record of records) {
    if (!SUCCESS_OUTCOMES.has(record.outcome)) errors += 1;
    promptTokens += record.metrics?.promptTokens ?? 0;
    completionTokens += record.metrics?.completionTokens ?? 0;
    const priced = costOf(record, prices);
    cost += priced.costUsd;
    if (priced.unpriced) unpricedRequests += 1;
    durations.push(record.durationMs);
  }
  durations.sort((a, b) => a - b);
  return {
    requests: records.length,
    errors,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    costUsd: roundCost(cost),
    unpricedRequests,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
  };
}

/** Pure: splits records by a key, then summarizes each group. Biggest group first, then by key. */
function groupUsage<K extends string>(
  records: readonly RequestRecord[],
  keyOf: (record: RequestRecord) => K,
  prices: Prices,
): { key: K; usage: Usage }[] {
  const groups = new Map<K, RequestRecord[]>();
  for (const record of records) {
    const key = keyOf(record);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [record]);
    else group.push(record);
  }
  return [...groups]
    .map(([key, members]) => ({ key, usage: summarize(members, prices) }))
    .sort((a, b) => b.usage.requests - a.usage.requests || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * Pure: the usage report of a window. Only records that started at or after `window.from` count, so
 * the boundary rule lives here and not in the caller. In each breakdown the groups add up to
 * `overall`: a request with no route or no model is grouped under `unknown`, never dropped.
 */
export function computeStats(records: readonly RequestRecord[], window: StatsWindow, prices: Prices): StatsReport {
  const inWindow = records.filter((record) => record.startedAt >= window.from);
  const byRoute: RouteUsage[] = groupUsage(inWindow, (r) => r.route ?? UNKNOWN_GROUP, prices).map(({ key, usage }) => ({
    route: key,
    ...usage,
  }));
  const byModel: ModelUsage[] = groupUsage(inWindow, (r) => r.metrics?.modelUsed ?? UNKNOWN_GROUP, prices).map(
    ({ key, usage }) => ({ model: key, ...usage }),
  );
  return { window, overall: summarize(inWindow, prices), byRoute, byModel };
}
