import type { WriteTool } from "./api-schemas.ts";

export interface ApprovalCardView {
  /** What the copilot wants to do. */
  label: string;
  /** On which service or incident. */
  target: string;
  details: [name: string, value: string][];
}

const text = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() !== "" ? value : value === undefined || value === null ? fallback : JSON.stringify(value);

/** Pure: how a pending action reads on its card (contracts/web-ui.md). */
export function approvalCardView(tool: WriteTool, args: Record<string, unknown>): ApprovalCardView {
  switch (tool) {
    case "open_incident":
      return {
        label: "Open incident",
        target: text(args.service, "unknown service"),
        details: [
          ["Title", text(args.title, "No title")],
          ["Severity", text(args.severity, "Not set")],
        ],
      };
    case "resolve_incident":
      return {
        label: "Resolve incident",
        target: text(args.id, "unknown incident"),
        details: [["Summary", text(args.summary, "No summary")]],
      };
  }
}
