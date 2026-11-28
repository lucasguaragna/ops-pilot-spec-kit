import { useId, useState } from "react";
import type { Metrics, TraceEvent } from "../model/api-schemas.ts";
import { metricsSummary, toTraceSteps, type TraceStep } from "../model/trace-view.ts";
import { Badge } from "./Badge.tsx";

function StepBody({ step }: { step: TraceStep }) {
  const [open, setOpen] = useState(!step.collapsed);
  const bodyId = useId();
  if (!step.body) return null;
  const { format, content } = step.body;
  return (
    <div className="step__body">
      {open || !step.collapsed ? (
        <div id={bodyId}>
          {format === "list" && Array.isArray(content) ? (
            <ol className="step__list">
              {content.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ol>
          ) : format === "json" ? (
            <pre className="code">{content}</pre>
          ) : (
            <p className="step__text">{content}</p>
          )}
        </div>
      ) : null}
      {step.collapsed ? (
        <button type="button" className="button button--text" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}

/** "See reasoning": the run's typed trace and key numbers, closed by default (FR-008). */
export function TraceView({ trace, metrics }: { trace: readonly TraceEvent[]; metrics?: Metrics }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const steps = toTraceSteps(trace);
  if (steps.length === 0 && !metrics) return null;
  return (
    <div className="trace">
      <button type="button" className="button button--text trace__toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {open ? "Hide reasoning" : "See reasoning"}
        <span className="trace__count"> ({steps.length} {steps.length === 1 ? "step" : "steps"})</span>
      </button>
      {open ? (
        <div id={panelId} className="trace__panel">
          {metrics ? (
            <dl className="metrics">
              {metricsSummary(metrics).map((item) => (
                <div key={item.label} className="metrics__item">
                  <dt>{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {steps.length === 0 ? (
            <p className="muted">The API returned no steps for this run.</p>
          ) : (
            <ol className="steps">
              {steps.map((step, index) => (
                <li key={index} className="step">
                  <div className="step__head">
                    <Badge tone={step.tone}>{step.label}</Badge>
                    {step.summary ? <span className="step__summary">{step.summary}</span> : null}
                    <span className="step__node">{step.node}</span>
                  </div>
                  <StepBody step={step} />
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </div>
  );
}
