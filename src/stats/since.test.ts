import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidSinceError } from "../domain/errors.ts";
import { parseSince } from "./since.ts";

const NOW = new Date("2026-11-28T12:00:00.000Z");

describe("parseSince", () => {
  it("reads minutes, hours, and days", () => {
    assert.equal(parseSince("15m", NOW).from.toISOString(), "2026-11-28T11:45:00.000Z");
    assert.equal(parseSince("24h", NOW).from.toISOString(), "2026-11-27T12:00:00.000Z");
    assert.equal(parseSince("7d", NOW).from.toISOString(), "2026-11-21T12:00:00.000Z");
  });

  it("ends at now and keeps the text it was given", () => {
    const parsed = parseSince("24h", NOW);
    assert.equal(parsed.to, NOW);
    assert.equal(parsed.since, "24h");
  });

  it("rejects anything but a positive whole number and one unit", () => {
    for (const bad of ["0h", "-3h", "1.5h", "banana", "24", "h", "", " 24h", "24h ", "24H", "24s", "024h", "1h2m"]) {
      assert.throws(() => parseSince(bad, NOW), InvalidSinceError, `"${bad}" should be rejected`);
    }
  });

  it("rejects a window so long that its start is not a date", () => {
    assert.throws(() => parseSince("99999999999999999999d", NOW), InvalidSinceError);
  });
});
