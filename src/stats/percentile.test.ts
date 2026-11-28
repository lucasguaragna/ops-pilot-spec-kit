import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { percentile } from "./percentile.ts";

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("percentile", () => {
  it("gives the one value for every percentile of a single value", () => {
    assert.equal(percentile([42], 50), 42);
    assert.equal(percentile([42], 95), 42);
  });

  it("uses the nearest rank", () => {
    assert.equal(percentile(range(10), 50), 5);
    assert.equal(percentile(range(10), 95), 10);
    assert.equal(percentile(range(20), 95), 19);
    assert.equal(percentile(range(5), 50), 3);
  });

  it("always returns an observed value", () => {
    const values = [10, 20, 400];
    for (const p of [1, 25, 50, 75, 95, 100]) assert.ok(values.includes(percentile(values, p)!));
  });

  it("is null for an empty list", () => {
    assert.equal(percentile([], 50), null);
  });

  it("keeps p0 and p100 inside the list", () => {
    assert.equal(percentile(range(4), 0), 1);
    assert.equal(percentile(range(4), 100), 4);
  });
});
