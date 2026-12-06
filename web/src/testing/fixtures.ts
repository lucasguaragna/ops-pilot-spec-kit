/** Test-only reply bodies that match the API contract. */
import type { ApprovalReply, ChatReply, Metrics } from "../model/api-schemas.ts";

export const metrics: Metrics = {
  llmCalls: 2,
  latencyMs: 1200,
  historyMessages: 0,
  recalledMemories: 0,
  promptTokens: 900,
  completionTokens: 40,
  modelUsed: "openrouter/free",
  contextBreakdown: { system: 100, tools: 500, history: 0, memories: 0, message: 10, total: 610 },
};

export const chatReply = (overrides: Partial<ChatReply> = {}): ChatReply => ({
  requestId: "req-1",
  conversationId: "conv-1",
  answer: "Two alerts are firing.",
  stopReason: "completed",
  trace: [
    { node: "router", type: "route", route: "react", reason: "One lookup", source: "router" },
    { node: "react", type: "action", tool: "list_alerts", args: { status: "firing" } },
    { node: "react", type: "observation", tool: "list_alerts", content: "[]" },
    { node: "react", type: "answer", content: "Two alerts are firing." },
  ],
  metrics,
  ...overrides,
});

export const approvalReply = (overrides: Partial<ApprovalReply> = {}): ApprovalReply => ({
  requestId: "req-2",
  conversationId: "conv-1",
  status: "awaiting_approval",
  pendingAction: {
    actionId: "act-1",
    tool: "resolve_incident",
    args: { id: "INC-001", summary: "Rolled back" },
    expiresAt: "2026-11-28T18:15:00.000Z",
  },
  trace: [
    {
      node: "react",
      type: "approval_request",
      actionId: "act-1",
      tool: "resolve_incident",
      args: { id: "INC-001", summary: "Rolled back" },
    },
  ],
  metrics,
  ...overrides,
});

/** A fetch that answers every call with the given status and body, and records the calls. */
export function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { fetch, calls };
}
