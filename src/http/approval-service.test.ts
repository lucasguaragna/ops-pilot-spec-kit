import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decisionNote } from "./approval-service.ts";

describe("decisionNote", () => {
  it("lists every decision of the chain, oldest first, and tells the model not to repeat them", () => {
    const note = decisionNote([
      { tool: "resolve_incident", args: { id: "INC-001" }, state: "approved", result: '{"status":"resolved"}' },
      { tool: "resolve_incident", args: { id: "INC-002" }, state: "denied", result: null },
      { tool: "open_incident", args: { service: "api" }, state: "pending", result: null },
    ]);
    assert.deepEqual(note.split("\n"), [
      "[Engineer decisions]",
      '- Approved and already run: resolve_incident {"id":"INC-001"}. Result: {"status":"resolved"}',
      '- Denied, not run: resolve_incident {"id":"INC-002"}',
      "Do not call these tools again for the same incidents or services. Finish the rest of the request, or answer now if nothing is left.",
    ]);
  });
});
