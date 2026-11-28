import { KNOWN_TRACE_TYPES, type KnownTraceEvent, type Metrics, type TraceEvent } from "./api-schemas.ts";

/** Text longer than this starts collapsed (FR-012). */
export const COLLAPSE_AT = 400;

export type Tone = "neutral" | "accent" | "ok" | "warning" | "critical";

export interface TraceStep {
  kind: string;
  node: string;
  label: string;
  /** One line shown next to the label. */
  summary: string;
  /** The longer part: free text, a list, or JSON. */
  body?: { format: "text" | "json" | "list"; content: string | string[] };
  collapsed: boolean;
  tone: Tone;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

const longBody = (format: "text" | "json", content: string) => ({
  body: { format, content },
  collapsed: content.length > COLLAPSE_AT,
});

function knownStep(event: KnownTraceEvent): Omit<TraceStep, "kind" | "node"> {
  switch (event.type) {
    case "route":
      return { label: "Route", summary: `${event.route} (${event.source})`, ...longBody("text", event.reason), collapsed: false, tone: "accent" };
    case "plan":
      return { label: "Plan", summary: `${event.steps.length} steps`, body: { format: "list", content: event.steps }, collapsed: false, tone: "accent" };
    case "thought":
      return { label: "Thought", summary: "", ...longBody("text", event.content), tone: "neutral" };
    case "action":
      return { label: "Tool call", summary: event.tool, ...longBody("json", json(event.args)), tone: "accent" };
    case "observation":
      return { label: "Tool result", summary: event.tool, ...longBody("text", event.content), tone: "neutral" };
    case "critique":
      return {
        label: "Critique",
        summary: event.approved ? "Approved" : `Rejected${event.fix ? `, fix: ${event.fix}` : ""}`,
        ...longBody("text", event.content),
        tone: event.approved ? "ok" : "warning",
      };
    case "answer":
      return { label: "Answer", summary: "", ...longBody("text", event.content), tone: "ok" };
    case "summarize":
      return { label: "Summary", summary: `${event.absorbed} messages absorbed`, ...longBody("text", event.content), tone: "neutral" };
    case "fallback":
      return { label: "Model fallback", summary: `${event.from} → ${event.to}`, ...longBody("text", event.error), collapsed: false, tone: "warning" };
    case "approval_request":
      return { label: "Approval requested", summary: event.tool, ...longBody("json", json(event.args)), tone: "warning" };
    case "approval_decision":
      return {
        label: "Decision",
        summary: event.decision === "approved" ? "Approved" : "Denied",
        ...(event.result === undefined ? { collapsed: false } : longBody("text", event.result)),
        tone: event.decision === "approved" ? "ok" : "critical",
      };
  }
}

const isKnown = (event: TraceEvent): event is KnownTraceEvent => KNOWN_TRACE_TYPES.includes(event.type);

/** Pure: the run's events as steps to render, in API order. Unknown kinds become generic steps (FR-011). */
export function toTraceSteps(trace: readonly TraceEvent[]): TraceStep[] {
  return trace.map((event) => {
    if (isKnown(event)) return { kind: event.type, node: event.node, ...knownStep(event) };
    const { type, node, ...rest } = event;
    return { kind: "unknown", node, label: `Step (${type})`, summary: "", ...longBody("json", json(rest)), tone: "neutral" };
  });
}

export interface MetricItem {
  label: string;
  value: string;
}

const tokens = (value: number | null) => (value === null ? "not reported" : value.toLocaleString("en-US"));

const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Pure: the run's key numbers for the reasoning panel (FR-010). */
export function metricsSummary(metrics: Metrics): MetricItem[] {
  return [
    { label: "Model", value: metrics.modelUsed ?? "not reported" },
    { label: "Model calls", value: String(metrics.llmCalls) },
    { label: "Duration", value: duration(metrics.latencyMs) },
    { label: "Prompt tokens", value: tokens(metrics.promptTokens) },
    { label: "Completion tokens", value: tokens(metrics.completionTokens) },
  ];
}
