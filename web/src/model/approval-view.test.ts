import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approvalCardView } from "./approval-view.ts";

describe("approvalCardView", () => {
  it("names the service, title, and severity of an incident to open", () => {
    assert.deepEqual(approvalCardView("open_incident", { service: "payments-worker", title: "Queue backlog", severity: "critical" }), {
      label: "Open incident",
      target: "payments-worker",
      details: [
        ["Title", "Queue backlog"],
        ["Severity", "critical"],
      ],
    });
  });

  it("names the incident to resolve and its summary, or says there is none", () => {
    assert.deepEqual(approvalCardView("resolve_incident", { id: "INC-001", summary: "Rolled back" }).details, [["Summary", "Rolled back"]]);
    const bare = approvalCardView("resolve_incident", { id: "INC-002" });
    assert.equal(bare.target, "INC-002");
    assert.deepEqual(bare.details, [["Summary", "No summary"]]);
  });

  it("never crashes on odd arguments", () => {
    const odd = approvalCardView("open_incident", { service: 42 });
    assert.equal(odd.target, "42");
    assert.deepEqual(odd.details, [
      ["Title", "No title"],
      ["Severity", "Not set"],
    ]);
  });
});
