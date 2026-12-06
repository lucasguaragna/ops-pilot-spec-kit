import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultApiUrl, FALLBACK_API_URL, parseApiUrl, parseSettings } from "./settings.ts";

describe("parseApiUrl", () => {
  it("accepts http and https addresses and trims the trailing slash", () => {
    assert.deepEqual(parseApiUrl("http://localhost:3000"), { ok: true, value: "http://localhost:3000" });
    assert.deepEqual(parseApiUrl("  https://ops.example.com/api/ "), { ok: true, value: "https://ops.example.com/api" });
    assert.deepEqual(parseApiUrl("http://localhost:3000/"), { ok: true, value: "http://localhost:3000" });
  });

  it("refuses an empty value, a relative path, another scheme, and a query", () => {
    for (const input of ["", "   ", "/api", "localhost:3000x y", "ftp://example.com", "http://x.test/?a=1"]) {
      const parsed = parseApiUrl(input);
      assert.equal(parsed.ok, false, input);
      if (!parsed.ok) assert.ok(parsed.reason.length > 0);
    }
  });
});

describe("defaultApiUrl", () => {
  it("uses the build variable when valid, the fallback otherwise", () => {
    assert.equal(defaultApiUrl({ VITE_OPSPILOT_API_URL: "https://api.test/" }), "https://api.test");
    assert.equal(defaultApiUrl({ VITE_OPSPILOT_API_URL: "nope" }), FALLBACK_API_URL);
    assert.equal(defaultApiUrl({}), FALLBACK_API_URL);
    assert.equal(defaultApiUrl({ VITE_OPSPILOT_API_URL: "" }), FALLBACK_API_URL);
  });
});

describe("parseSettings", () => {
  const fallback = "http://default.test";

  it("reads a stored address", () => {
    assert.deepEqual(parseSettings('{"apiUrl":"http://saved.test:8080/"}', fallback), { apiUrl: "http://saved.test:8080" });
  });

  it("falls back on missing, broken, or invalid values", () => {
    for (const raw of [null, "{", "[]", '{"apiUrl":3}', '{"apiUrl":"ftp://x"}']) {
      assert.deepEqual(parseSettings(raw, fallback), { apiUrl: fallback }, String(raw));
    }
  });
});
