import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { isExpired } from "../domain/approval.ts";
import { StoreOpenError } from "../domain/errors.ts";
import { PendingAction } from "../domain/schemas.ts";
import { walkChain, type DecidedState, type PendingActionStore } from "./pending-action-store.ts";
import { resolveDbPath } from "./sqlite-ops-store.ts";

/** The CHECK lists are literal text on purpose, like the other stores; a parity test keeps them in step. */
export const PENDING_ACTION_SCHEMA = `
CREATE TABLE IF NOT EXISTS pending_actions (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  conversation_id TEXT NOT NULL CHECK (length(conversation_id) > 0),
  request_id TEXT NOT NULL,
  previous_action_id TEXT,
  message TEXT NOT NULL,
  strategy TEXT,
  user_id TEXT,
  tool TEXT NOT NULL CHECK (tool IN ('open_incident', 'resolve_incident')),
  args TEXT NOT NULL CHECK (json_valid(args)),
  state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'denied', 'expired')),
  result TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  CHECK ((state = 'approved') = (result IS NOT NULL)),
  CHECK ((state = 'pending') = (decided_at IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS pending_actions_conversation_state ON pending_actions(conversation_id, state);
`;

const COLUMNS =
  "id, conversation_id, request_id, previous_action_id, message, strategy, user_id, tool, args, state, result, created_at, decided_at";

type Row = Record<string, unknown>;

/** Pure: a row as the domain action, parsed so a row edited by hand fails loudly. */
export const actionFromRow = (row: Row): PendingAction =>
  PendingAction.parse({
    actionId: row.id,
    conversationId: row.conversation_id,
    requestId: row.request_id,
    previousActionId: row.previous_action_id,
    message: row.message,
    strategy: row.strategy,
    userId: row.user_id,
    tool: row.tool,
    args: JSON.parse(String(row.args)),
    state: row.state,
    result: row.result,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  });

/** SQLite behind `PendingActionStore`. Every value goes through a prepared statement. */
export class SqlitePendingActionStore implements PendingActionStore {
  private readonly db: DatabaseSync;
  private readonly insert: StatementSync;
  private readonly selectOne: StatementSync;
  private readonly selectPending: StatementSync;
  private readonly decide: StatementSync;

  constructor(pathOrDb: string | DatabaseSync) {
    this.db = typeof pathOrDb === "string" ? new DatabaseSync(pathOrDb) : pathOrDb;
    try {
      this.db.exec("PRAGMA busy_timeout = 5000;");
      this.db.exec(PENDING_ACTION_SCHEMA);
      this.insert = this.db.prepare(`INSERT INTO pending_actions (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      this.selectOne = this.db.prepare(`SELECT ${COLUMNS} FROM pending_actions WHERE id = ?`);
      this.selectPending = this.db.prepare(
        `SELECT ${COLUMNS} FROM pending_actions WHERE conversation_id = ? AND state = 'pending' ORDER BY created_at DESC, id`,
      );
      // The state guard makes a decision apply at most once.
      this.decide = this.db.prepare(
        "UPDATE pending_actions SET state = ?, result = ?, decided_at = ? WHERE id = ? AND state = 'pending'",
      );
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  create(action: PendingAction): void {
    const a = PendingAction.parse(action);
    this.insert.run(
      a.actionId,
      a.conversationId,
      a.requestId,
      a.previousActionId,
      a.message,
      a.strategy,
      a.userId,
      a.tool,
      JSON.stringify(a.args),
      a.state,
      a.result,
      a.createdAt,
      a.decidedAt,
    );
  }

  get(actionId: string): PendingAction | undefined {
    const row = this.selectOne.get(actionId);
    return row === undefined ? undefined : actionFromRow(row);
  }

  livePendingFor(conversationId: string, now: Date): PendingAction | undefined {
    return this.selectPending
      .all(conversationId)
      .map(actionFromRow)
      .find((action) => !isExpired(action, now));
  }

  markDecided(actionId: string, state: DecidedState, result: string | null, decidedAt: string): boolean {
    return Number(this.decide.run(state, result, decidedAt, actionId).changes) === 1;
  }

  chainOf(actionId: string): PendingAction[] {
    return walkChain(actionId, (id) => this.get(id));
  }
}

/** Opens the store on the same file as the other stores, creating the directory if needed. */
export function openPendingActionStore(env: NodeJS.ProcessEnv = process.env): SqlitePendingActionStore {
  const path = resolveDbPath(env);
  try {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    return new SqlitePendingActionStore(path);
  } catch (error) {
    throw new StoreOpenError(path, error instanceof Error ? error.message : String(error));
  }
}
