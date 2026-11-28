import type { RequestRecord } from "../domain/schemas.ts";
import type { NodeTraceEvent, StoredTraceEvent } from "../domain/types.ts";
import type { RequestStore } from "../store/request-store.ts";

type Stored = RequestRecord & { trace: StoredTraceEvent[] };

/** In-memory `RequestStore`. Copies on save and on find, so a test cannot change stored data by mistake. */
export class FakeRequestStore implements RequestStore {
  private readonly rows = new Map<string, Stored>();

  save(record: RequestRecord, trace: readonly NodeTraceEvent[]): void {
    if (this.rows.has(record.requestId)) {
      throw new Error(`Duplicate request id ${record.requestId}`);
    }
    const stored = structuredClone({
      ...record,
      trace: trace.map((event, position) => ({ position, ...event })),
    }) as Stored;
    this.rows.set(record.requestId, stored);
  }

  listSince(startIso: string): RequestRecord[] {
    return [...this.rows.values()]
      .filter((row) => row.startedAt >= startIso)
      .sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : a.requestId < b.requestId ? -1 : 1))
      .map(({ trace: _trace, ...record }) => structuredClone(record));
  }

  find(requestId: string): Stored | undefined {
    const row = this.rows.get(requestId);
    return row === undefined ? undefined : structuredClone(row);
  }
}

/** The error `FailingRequestStore` throws, so a test can tell it from a real failure. */
export class RequestStoreTestError extends Error {
  constructor() {
    super("The request store failed on purpose");
    this.name = "RequestStoreTestError";
  }
}

/** A store whose `save` always fails. Used to check that a failed save never changes a reply. */
export class FailingRequestStore implements RequestStore {
  save(_record: RequestRecord, _trace: readonly NodeTraceEvent[]): void {
    throw new RequestStoreTestError();
  }

  listSince(_startIso: string): RequestRecord[] {
    return [];
  }

  find(_requestId: string): undefined {
    return undefined;
  }
}
