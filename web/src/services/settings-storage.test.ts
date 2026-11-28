import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadSettings, saveSettings, SETTINGS_KEY, type KeyValueStorage } from "./settings-storage.ts";

const memoryStorage = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
};

const throwingStorage: KeyValueStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

const fallback = "http://default.test";

describe("settings storage", () => {
  it("round-trips the settings under the versioned key", () => {
    const storage = memoryStorage();
    assert.equal(saveSettings(storage, { apiUrl: "http://saved.test" }), true);
    assert.ok(storage.data.has(SETTINGS_KEY));
    assert.deepEqual(loadSettings(storage, fallback), { apiUrl: "http://saved.test" });
  });

  it("gives the default when nothing is stored", () => {
    assert.deepEqual(loadSettings(memoryStorage(), fallback), { apiUrl: fallback });
    assert.deepEqual(loadSettings(undefined, fallback), { apiUrl: fallback });
  });

  it("never throws when the storage does", () => {
    assert.deepEqual(loadSettings(throwingStorage, fallback), { apiUrl: fallback });
    assert.equal(saveSettings(throwingStorage, { apiUrl: "http://x.test" }), false);
    assert.equal(saveSettings(undefined, { apiUrl: "http://x.test" }), false);
  });
});
