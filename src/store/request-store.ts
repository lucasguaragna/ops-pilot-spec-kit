import type { RequestRecord } from "../domain/schemas.ts";
import type { NodeTraceEvent, StoredTraceEvent } from "../domain/types.ts";

/** Persistent request records and their traces. Services depend on this interface, never on SQL. */
export interface RequestStore {
  /**
   * Stores the record and its trace together: all rows or none. Positions are the indexes of
   * `trace`. Throws on a duplicate request id or any database failure; nothing is stored then.
   */
  save(record: RequestRecord, trace: readonly NodeTraceEvent[]): void;

  /**
   * The records whose `startedAt` is at or after `startIso`, oldest first, without traces. The
   * start is an ISO UTC instant as `toISOString` writes it, so text order is time order.
   */
  listSince(startIso: string): RequestRecord[];

  /** The record and its trace ordered by position, or undefined for an unknown id. */
  find(requestId: string): (RequestRecord & { trace: StoredTraceEvent[] }) | undefined;
}
