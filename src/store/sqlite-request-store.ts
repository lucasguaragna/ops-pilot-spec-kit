import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { StoreOpenError } from "../domain/errors.ts";
import { RequestRecord } from "../domain/schemas.ts";
import {
  NODE_NAMES,
  TRACE_EVENT_TYPES,
  type NodeName,
  type NodeTraceEvent,
  type StoredTraceEvent,
} from "../domain/types.ts";
import type { RequestStore } from "./request-store.ts";
import { resolveDbPath } from "./sqlite-ops-store.ts";

/**
 * The CHECK lists are literal text on purpose: they are the second line of defence, so they must
 * not move with the zod enums. A parity test keeps them in step.
 */
const REQUESTS_TABLE = `
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  conversation_id TEXT,
  route TEXT CHECK (route IN ('react', 'plan-execute', 'reflect')),
  route_source TEXT CHECK (route_source IN ('router', 'override', 'fallback')),
  outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'iteration_limit', 'invalid_body',
    'unknown_strategy', 'conversation_not_found', 'run_failed', 'model_unavailable', 'timeout',
    'internal', 'awaiting_approval', 'approval_pending', 'approval_not_found', 'approval_decided',
    'approval_expired')),
  http_status INTEGER NOT NULL CHECK (http_status BETWEEN 100 AND 599),
  started_at TEXT NOT NULL,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  error_name TEXT,
  error_message TEXT,
  llm_calls INTEGER,
  latency_ms INTEGER,
  history_messages INTEGER,
  recalled_memories INTEGER,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  model_used TEXT,
  context_breakdown TEXT CHECK (context_breakdown IS NULL OR json_valid(context_breakdown)),
  CHECK ((route IS NULL) = (route_source IS NULL)),
  CHECK ((error_name IS NULL) = (error_message IS NULL)),
  CHECK ((llm_calls IS NULL) = (context_breakdown IS NULL))
) STRICT;`;

const REQUESTS_INDEX = `
CREATE INDEX IF NOT EXISTS requests_started_at ON requests(started_at);`;

const TRACE_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS trace_events (
  request_id TEXT NOT NULL REFERENCES requests(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  node TEXT NOT NULL CHECK (node IN ('context', 'router', 'react', 'plan-execute', 'reflect', 'response')),
  type TEXT NOT NULL CHECK (type IN ('thought', 'action', 'observation', 'plan', 'critique',
    'answer', 'summarize', 'route', 'fallback', 'approval_request', 'approval_decision')),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (request_id, position)
) STRICT;`;

export const REQUEST_SCHEMA = `${REQUESTS_TABLE}

${REQUESTS_INDEX}

${TRACE_EVENTS_TABLE}
`;

/** The newest value of each CHECK list: a table whose SQL lacks it was made by an older version. */
const NEWEST_REQUEST_OUTCOME = "'approval_expired'";
const NEWEST_TRACE_TYPE = "'approval_decision'";

const REQUEST_COLUMNS =
  "id, conversation_id, route, route_source, outcome, http_status, started_at, duration_ms, error_name, " +
  "error_message, llm_calls, latency_ms, history_messages, recalled_memories, prompt_tokens, completion_tokens, " +
  "model_used, context_breakdown";
const TRACE_COLUMNS = "request_id, position, node, type, payload";

type Row = Record<string, unknown>;

/** Pure: a `requests` row as the domain record, parsed so a row edited by hand fails loudly. */
export const recordFromRow = (row: Row): RequestRecord =>
  RequestRecord.parse({
    requestId: row.id,
    conversationId: row.conversation_id,
    route: row.route,
    routeSource: row.route_source,
    outcome: row.outcome,
    httpStatus: row.http_status,
    startedAt: row.started_at,
    durationMs: row.duration_ms,
    error: row.error_name === null ? null : { name: row.error_name, message: row.error_message },
    metrics:
      row.llm_calls === null
        ? null
        : {
            llmCalls: row.llm_calls,
            latencyMs: row.latency_ms,
            historyMessages: row.history_messages,
            recalledMemories: row.recalled_memories,
            promptTokens: row.prompt_tokens,
            completionTokens: row.completion_tokens ?? null,
            modelUsed: row.model_used,
            contextBreakdown: JSON.parse(String(row.context_breakdown)),
          },
  });

/** Pure: a `trace_events` row as a stored event. `node` and `type` are checked against the domain lists. */
export const traceEventFromRow = (row: Row): StoredTraceEvent => {
  const node = String(row.node);
  const type = String(row.type);
  if (!(NODE_NAMES as readonly string[]).includes(node)) throw new TypeError(`Unknown trace node "${node}"`);
  if (!(TRACE_EVENT_TYPES as readonly string[]).includes(type)) throw new TypeError(`Unknown trace type "${type}"`);
  const payload: unknown = JSON.parse(String(row.payload));
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new TypeError("A trace payload must be a JSON object");
  }
  return { position: Number(row.position), node: node as NodeName, type, ...payload } as StoredTraceEvent;
};

/** SQLite behind `RequestStore`. Every value goes through a prepared statement; `exec` only sees constant text. */
export class SqliteRequestStore implements RequestStore {
  private readonly db: DatabaseSync;

  private readonly insertRequest: StatementSync;
  private readonly insertEvent: StatementSync;
  private readonly selectRequest: StatementSync;
  private readonly selectEvents: StatementSync;
  private readonly selectSince: StatementSync;

  constructor(pathOrDb: string | DatabaseSync) {
    this.db = typeof pathOrDb === "string" ? new DatabaseSync(pathOrDb) : pathOrDb;
    try {
      this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
      this.db.exec(REQUEST_SCHEMA);
      this.addMissingColumns();
      this.rebuildStaleChecks();

      this.insertRequest = this.db.prepare(
        "INSERT INTO requests (id, conversation_id, route, route_source, outcome, http_status, started_at, " +
          "duration_ms, error_name, error_message, llm_calls, latency_ms, history_messages, recalled_memories, " +
          "prompt_tokens, completion_tokens, model_used, context_breakdown) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      this.insertEvent = this.db.prepare(
        "INSERT INTO trace_events (request_id, position, node, type, payload) VALUES (?, ?, ?, ?, ?)",
      );
      this.selectRequest = this.db.prepare(
        "SELECT id, conversation_id, route, route_source, outcome, http_status, started_at, duration_ms, " +
          "error_name, error_message, llm_calls, latency_ms, history_messages, recalled_memories, " +
          "prompt_tokens, completion_tokens, model_used, context_breakdown FROM requests WHERE id = ?",
      );
      this.selectEvents = this.db.prepare(
        "SELECT position, node, type, payload FROM trace_events WHERE request_id = ? ORDER BY position",
      );
      this.selectSince = this.db.prepare(
        "SELECT id, conversation_id, route, route_source, outcome, http_status, started_at, duration_ms, " +
          "error_name, error_message, llm_calls, latency_ms, history_messages, recalled_memories, " +
          "prompt_tokens, completion_tokens, model_used, context_breakdown FROM requests " +
          "WHERE started_at >= ? ORDER BY started_at, id",
      );
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  /**
   * A database created before a column existed keeps its old table, because `CREATE TABLE IF NOT
   * EXISTS` never alters one. Adds the columns it lacks, so opening stays safe on any file.
   */
  private addMissingColumns(): void {
    const columns = this.db.prepare("PRAGMA table_info(requests)").all().map((row) => String(row.name));
    if (!columns.includes("completion_tokens")) {
      this.db.exec("ALTER TABLE requests ADD COLUMN completion_tokens INTEGER");
    }
  }

  /**
   * SQLite cannot alter a CHECK, so a table made before a list gained values is rebuilt: a new
   * table with the current SQL, the rows copied, the old one dropped, the new one renamed. One
   * transaction, so a failure leaves the file as it was. A current file is left alone.
   */
  private rebuildStaleChecks(): void {
    const sqlOf = (table: string) =>
      String(this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)?.sql ?? "");
    const staleRequests = !sqlOf("requests").includes(NEWEST_REQUEST_OUTCOME);
    const staleEvents = !sqlOf("trace_events").includes(NEWEST_TRACE_TYPE);
    if (!staleRequests && !staleEvents) return;

    // Foreign keys stay off while trace_events points at a table being replaced (SQLite's documented procedure).
    this.db.exec("PRAGMA foreign_keys = OFF");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (staleRequests) {
        this.db.exec(REQUESTS_TABLE.replace("IF NOT EXISTS requests (", "requests_rebuilt ("));
        this.db.exec(`INSERT INTO requests_rebuilt (${REQUEST_COLUMNS}) SELECT ${REQUEST_COLUMNS} FROM requests`);
        this.db.exec("DROP TABLE requests");
        this.db.exec("ALTER TABLE requests_rebuilt RENAME TO requests");
        this.db.exec(REQUESTS_INDEX);
      }
      if (staleEvents) {
        this.db.exec(TRACE_EVENTS_TABLE.replace("IF NOT EXISTS trace_events (", "trace_events_rebuilt ("));
        this.db.exec(`INSERT INTO trace_events_rebuilt (${TRACE_COLUMNS}) SELECT ${TRACE_COLUMNS} FROM trace_events`);
        this.db.exec("DROP TABLE trace_events");
        this.db.exec("ALTER TABLE trace_events_rebuilt RENAME TO trace_events");
      }
      if (this.db.prepare("PRAGMA foreign_key_check").all().length > 0) throw new Error("Foreign key check failed after rebuild");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON");
    }
  }

  close(): void {
    this.db.close();
  }

  save(record: RequestRecord, trace: readonly NodeTraceEvent[]): void {
    const m = record.metrics;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.insertRequest.run(
        record.requestId,
        record.conversationId,
        record.route,
        record.routeSource,
        record.outcome,
        record.httpStatus,
        record.startedAt,
        record.durationMs,
        record.error?.name ?? null,
        record.error?.message ?? null,
        m?.llmCalls ?? null,
        m?.latencyMs ?? null,
        m?.historyMessages ?? null,
        m?.recalledMemories ?? null,
        m?.promptTokens ?? null,
        m?.completionTokens ?? null,
        m?.modelUsed ?? null,
        m === null ? null : JSON.stringify(m.contextBreakdown),
      );
      trace.forEach((event, position) => {
        const { node, type, ...payload } = event;
        this.insertEvent.run(record.requestId, position, node, type, JSON.stringify(payload));
      });
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  listSince(startIso: string): RequestRecord[] {
    return this.selectSince.all(startIso).map(recordFromRow);
  }

  find(requestId: string): (RequestRecord & { trace: StoredTraceEvent[] }) | undefined {
    const row = this.selectRequest.get(requestId);
    if (row === undefined) return undefined;
    const trace = this.selectEvents.all(requestId).map(traceEventFromRow);
    return { ...recordFromRow(row), trace };
  }
}

/** Opens the request store on the same file as the other stores, creating the directory if needed. */
export function openRequestStore(env: NodeJS.ProcessEnv = process.env): SqliteRequestStore {
  const path = resolveDbPath(env);
  try {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    return new SqliteRequestStore(path);
  } catch (error) {
    throw new StoreOpenError(path, error instanceof Error ? error.message : String(error));
  }
}
