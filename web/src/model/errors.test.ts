import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ErrorReply } from "./api-schemas.ts";
import { toUiError } from "./errors.ts";

const id = { requestId: "r" };
const runError = { name: "Boom", message: "provider said secret things" };

const bodies: [ErrorReply, boolean][] = [
  [{ ...id, error: "invalid_body", message: "m", issues: [] }, false],
  [{ ...id, error: "unknown_strategy", message: "m", strategy: "x", knownStrategies: ["react", "reflect"] }, false],
  [{ ...id, error: "run_failed", message: "m", runError, conversationId: "c" }, true],
  [{ ...id, error: "model_unavailable", message: "m", runError, conversationId: "c" }, true],
  [{ ...id, error: "timeout", message: "m", timeoutMs: 180_000, conversationId: "c" }, true],
  [{ ...id, error: "conversation_not_found", message: "m", conversationId: "c" }, false],
  [{ ...id, error: "approval_pending", message: "m", conversationId: "c", actionId: "a" }, false],
  [{ ...id, error: "approval_not_found", message: "m", actionId: "a" }, false],
  [{ ...id, error: "approval_decided", message: "m", actionId: "a", state: "approved" }, false],
  [{ ...id, error: "approval_expired", message: "m", actionId: "a" }, false],
  [{ ...id, error: "internal", message: "m" }, true],
];

describe("toUiError", () => {
  for (const [error, retryable] of bodies) {
    it(`maps ${error.error} with retryable=${retryable}`, () => {
      const ui = toUiError({ kind: "http_error", status: 500, error });
      assert.equal(ui.retryable, retryable);
      assert.ok(ui.title.length > 0 && ui.detail.length > 0);
      // Never echoes provider text or the raw body.
      assert.ok(!ui.detail.includes("secret"));
      assert.ok(!ui.detail.includes("{"));
    });
  }

  it("says the timeout in minutes and lists known strategies", () => {
    assert.match(toUiError({ kind: "http_error", status: 504, error: bodies[4]![0] }).detail, /3 minutes/);
    assert.match(toUiError({ kind: "http_error", status: 422, error: bodies[1]![0] }).detail, /react, reflect/);
  });

  it("maps network and invalid replies as retryable", () => {
    assert.equal(toUiError({ kind: "network" }).retryable, true);
    const invalid = toUiError({ kind: "invalid_reply", status: 502 });
    assert.equal(invalid.retryable, true);
    assert.match(invalid.detail, /HTTP 502/);
  });
});
