import type { PendingAction } from "../domain/schemas.ts";

export type DecidedState = "approved" | "denied" | "expired";

/** Write tool calls held for a decision. Services depend on this interface, never on SQL. */
export interface PendingActionStore {
  /** Stores a new action. Throws on a duplicate id or an invalid action; nothing is stored then. */
  create(action: PendingAction): void;

  /** The action, or undefined for an unknown id. */
  get(actionId: string): PendingAction | undefined;

  /** The conversation's newest action that is still pending and not expired at `now`, if any. */
  livePendingFor(conversationId: string, now: Date): PendingAction | undefined;

  /**
   * Moves a pending action to its decided state. Returns false, and changes nothing, when the
   * action is unknown or no longer pending, so a decision can never be applied twice.
   */
  markDecided(actionId: string, state: DecidedState, result: string | null, decidedAt: string): boolean;

  /** The action and the earlier ones of its chain (via `previousActionId`), oldest first. */
  chainOf(actionId: string): PendingAction[];
}

/** Pure: walks `previousActionId` from `actionId`; stops at an unknown id or a loop. */
export function walkChain(actionId: string, lookup: (id: string) => PendingAction | undefined): PendingAction[] {
  const chain: PendingAction[] = [];
  const seen = new Set<string>();
  let id: string | null = actionId;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const action = lookup(id);
    if (action === undefined) break;
    chain.unshift(action);
    id = action.previousActionId;
  }
  return chain;
}
