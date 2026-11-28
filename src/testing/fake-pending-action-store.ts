import { isExpired } from "../domain/approval.ts";
import { PendingAction } from "../domain/schemas.ts";
import { walkChain, type DecidedState, type PendingActionStore } from "../store/pending-action-store.ts";

/** In-memory `PendingActionStore` for tests. Validates like the SQLite one, so tests fail the same way. */
export class FakePendingActionStore implements PendingActionStore {
  private readonly actions = new Map<string, PendingAction>();

  create(action: PendingAction): void {
    const parsed = PendingAction.parse(action);
    if (this.actions.has(parsed.actionId)) throw new Error(`Duplicate pending action: ${parsed.actionId}`);
    this.actions.set(parsed.actionId, structuredClone(parsed));
  }

  get(actionId: string): PendingAction | undefined {
    const action = this.actions.get(actionId);
    return action === undefined ? undefined : structuredClone(action);
  }

  livePendingFor(conversationId: string, now: Date): PendingAction | undefined {
    const live = [...this.actions.values()]
      .filter((action) => action.conversationId === conversationId && action.state === "pending" && !isExpired(action, now))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return live[0] === undefined ? undefined : structuredClone(live[0]);
  }

  markDecided(actionId: string, state: DecidedState, result: string | null, decidedAt: string): boolean {
    const action = this.actions.get(actionId);
    if (action?.state !== "pending") return false;
    this.actions.set(actionId, PendingAction.parse({ ...action, state, result, decidedAt }));
    return true;
  }

  chainOf(actionId: string): PendingAction[] {
    return walkChain(actionId, (id) => this.get(id));
  }
}
