import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidSinceError } from "../domain/errors.ts";
import type { RequestRecord } from "../domain/schemas.ts";
import { FakeRequestStore } from "../testing/fake-request-store.ts";
import { sampleRecord } from "../store/request-store-contract.ts";
import { resolveSettings } from "./server.ts";
import { settingsFor } from "../testing/test-server.ts";
import { getStatsReport } from "./stats-service.ts";

const NOW = new Date("2026-11-28T12:00:00.000Z");
const at = (n: number, startedAt: string): RequestRecord =>
  sampleRecord({ requestId: `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`, startedAt });

function settingsWith(records: RequestRecord[]) {
  const requests = new FakeRequestStore();
  for (const record of records) requests.save(record, []);
  return resolveSettings(settingsFor({}, { requests, clock: () => NOW }));
}

describe("getStatsReport", () => {
  it("uses the last 24 hours when since is absent", () => {
    const report = getStatsReport(settingsWith([at(1, "2026-11-28T06:00:00.000Z"), at(2, "2026-11-26T06:00:00.000Z")]), undefined);
    assert.equal(report.window.since, "24h");
    assert.equal(report.window.from, "2026-11-27T12:00:00.000Z");
    assert.equal(report.window.to, "2026-11-28T12:00:00.000Z");
    assert.equal(report.overall.requests, 1);
  });

  it("includes a record exactly at the start and leaves out one millisecond earlier", () => {
    const report = getStatsReport(
      settingsWith([at(1, "2026-11-27T12:00:00.000Z"), at(2, "2026-11-27T11:59:59.999Z")]),
      "24h",
    );
    assert.equal(report.overall.requests, 1);
  });

  it("throws InvalidSinceError for a bad window", () => {
    assert.throws(() => getStatsReport(settingsWith([]), "banana"), InvalidSinceError);
  });
});
