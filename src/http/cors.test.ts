import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { corsDecision, DEFAULT_CORS_ORIGINS, parseCorsOrigins } from "./cors.ts";

const allowed = ["http://localhost:5173", "https://war-room.example.com"];

describe("corsDecision", () => {
  it("allows a listed origin and exposes the request id", () => {
    const decision = corsDecision({ origin: "http://localhost:5173", method: "POST" }, allowed);
    assert.equal(decision.preflight, false);
    assert.deepEqual(decision.headers, {
      "Access-Control-Allow-Origin": "http://localhost:5173",
      Vary: "Origin",
      "Access-Control-Expose-Headers": "X-Request-Id",
    });
  });

  it("answers an allowed preflight with methods, headers, and max age", () => {
    const decision = corsDecision({ origin: "https://war-room.example.com", method: "options" }, allowed);
    assert.equal(decision.preflight, true);
    assert.equal(decision.headers["Access-Control-Allow-Methods"], "GET, POST, OPTIONS");
    assert.equal(decision.headers["Access-Control-Allow-Headers"], "Content-Type");
    assert.equal(decision.headers["Access-Control-Max-Age"], "600");
  });

  it("gives no headers to an unlisted or missing origin, even on a preflight", () => {
    for (const origin of ["http://evil.test", "http://localhost:5174", undefined]) {
      assert.deepEqual(corsDecision({ origin, method: "OPTIONS" }, allowed), { headers: {}, preflight: false });
    }
  });
});

describe("parseCorsOrigins", () => {
  it("defaults to the Vite dev origin when absent or blank", () => {
    assert.deepEqual(parseCorsOrigins(undefined), { success: true, data: DEFAULT_CORS_ORIGINS });
    assert.deepEqual(parseCorsOrigins(" , "), { success: true, data: DEFAULT_CORS_ORIGINS });
  });

  it("splits and trims a list", () => {
    const parsed = parseCorsOrigins(" http://localhost:4173 ,https://a.example.com");
    assert.ok(parsed.success);
    assert.deepEqual(parsed.data, ["http://localhost:4173", "https://a.example.com"]);
  });

  it("refuses an origin with a path, another scheme, or a non-URL", () => {
    for (const raw of ["http://localhost:4173/opspilot", "ftp://a.example.com", "localhost:5173", "http://a.test/"]) {
      assert.equal(parseCorsOrigins(raw).success, false, raw);
    }
  });
});
