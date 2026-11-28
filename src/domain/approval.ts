import type { PendingAction } from "./schemas.ts";

/** How long a pending action waits for a decision (spec assumption: 15 minutes). */
export const APPROVAL_TTL_MS = 15 * 60_000;

export type Decision = "approve" | "deny";

/** What a decision does to an action. The service persists it and translates refusals at the edge. */
export type DecideOutcome =
  | { kind: "approve" }
  | { kind: "deny" }
  /** The action timed out (now, or earlier): 410, and the tool never runs. */
  | { kind: "expired" }
  /** The action already has a decision: 409, and nothing changes. */
  | { kind: "already_decided"; state: "approved" | "denied" };

/** Pure: when the action stops accepting a decision. */
export const expiresAt = (action: Pick<PendingAction, "createdAt">): Date =>
  new Date(Date.parse(action.createdAt) + APPROVAL_TTL_MS);

/** Pure: true while the action is pending but older than the TTL. Only pending actions expire. */
export const isExpired = (action: Pick<PendingAction, "state" | "createdAt">, now: Date): boolean =>
  action.state === "pending" && now.getTime() >= expiresAt(action).getTime();

/**
 * Pure: the outcome of the engineer's decision on one action at time `now`.
 * See the transition table in specs/016-war-room-web/data-model.md.
 */
export function decide(action: Pick<PendingAction, "state" | "createdAt">, decision: Decision, now: Date): DecideOutcome {
  if (action.state === "expired") return { kind: "expired" };
  if (action.state === "approved" || action.state === "denied") {
    return { kind: "already_decided", state: action.state };
  }
  if (isExpired(action, now)) return { kind: "expired" };
  return { kind: decision };
}

/** Pure: JSON with object keys sorted at every depth, so equal arguments give equal text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The argument that names what each write tool acts on. Free text (title, summary) is left out. */
const TARGET_ARG: Readonly<Record<string, string>> = { resolve_incident: "id", open_incident: "service" };

/**
 * Pure: the identity of a tool call, so a replay can recognize the call the engineer decided on.
 * It is the tool plus its target (the incident id, or the service), not every argument: a replay
 * rewords free text such as `summary` on each run, and a reworded call is still the same action.
 * A tool without a known target, or a call without one, falls back to all its arguments.
 */
export function actionKey(tool: string, args: Record<string, unknown>): string {
  const name = TARGET_ARG[tool];
  const target = name === undefined ? undefined : args[name];
  if (typeof target !== "string" || target.trim() === "") return `${tool}:${canonicalJson(args)}`;
  return `${tool}:${target.trim().toLowerCase()}`;
}

/** The decisions a replay starts from: approved calls answer with their stored result, denied ones refuse. */
export interface GateSeed {
  approved: ReadonlyMap<string, string>;
  denied: ReadonlySet<string>;
}

export const EMPTY_SEED: GateSeed = { approved: new Map(), denied: new Set() };

/** Pure: the seed of a chain of actions (one original message), from its decided actions. */
export function chainDecisions(chain: readonly Pick<PendingAction, "tool" | "args" | "state" | "result">[]): GateSeed {
  const approved = new Map<string, string>();
  const denied = new Set<string>();
  for (const action of chain) {
    const key = actionKey(action.tool, action.args);
    if (action.state === "approved" && action.result !== null) approved.set(key, action.result);
    if (action.state === "denied" || action.state === "expired") denied.add(key);
  }
  return { approved, denied };
}
