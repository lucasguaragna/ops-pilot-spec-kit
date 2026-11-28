import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MODEL_PRICES, priceOf, type Prices } from "./prices.ts";

const FAKE: Prices = {
  "vendor/paid": { promptPerMTok: 2, completionPerMTok: 8 },
  "vendor/both:free": { promptPerMTok: 9, completionPerMTok: 9 },
};

describe("priceOf", () => {
  it("is free for a :free model, even when the table lists it", () => {
    assert.equal(priceOf("vendor/x:free", FAKE), "free");
    assert.equal(priceOf("vendor/both:free", FAKE), "free");
  });

  it("returns the entry of a priced model", () => {
    assert.deepEqual(priceOf("vendor/paid", FAKE), { promptPerMTok: 2, completionPerMTok: 8 });
  });

  it("is undefined for a paid model with no entry, and never reads inherited keys", () => {
    assert.equal(priceOf("vendor/unknown", FAKE), undefined);
    assert.equal(priceOf("constructor", FAKE), undefined);
    assert.equal(priceOf("toString", {}), undefined);
  });
});

describe("MODEL_PRICES", () => {
  it("only holds finite, non-negative prices", () => {
    for (const price of Object.values(MODEL_PRICES)) {
      for (const value of [price.promptPerMTok, price.completionPerMTok]) {
        assert.ok(Number.isFinite(value) && value >= 0);
      }
    }
  });
});
