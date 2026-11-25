import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runRequestStoreContract, sampleRecord } from "../store/request-store-contract.ts";
import { FailingRequestStore, FakeRequestStore, RequestStoreTestError } from "./fake-request-store.ts";

runRequestStoreContract("fake", () => new FakeRequestStore());

describe("FailingRequestStore", () => {
  it("throws its named error from save", () => {
    assert.throws(
      () => new FailingRequestStore().save(sampleRecord(), []),
      (error: unknown) => error instanceof RequestStoreTestError && error.name === "RequestStoreTestError",
    );
  });

  it("finds nothing", () => {
    assert.equal(new FailingRequestStore().find(sampleRecord().requestId), undefined);
  });
});

describe("FakeRequestStore copies", () => {
  it("is not changed by editing the input or a found value", () => {
    const store = new FakeRequestStore();
    const record = sampleRecord();
    store.save(record, [{ node: "response", type: "answer", content: "a" }]);
    record.durationMs = 999;
    const found = store.find(record.requestId);
    assert.equal(found?.durationMs, 42);
    found?.trace.pop();
    assert.equal(store.find(record.requestId)?.trace.length, 1);
  });
});
