import { useEffect, useState } from "react";
import type { Decision, Turn as TurnModel } from "../model/thread.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Badge } from "./Badge.tsx";
import { TraceView } from "./TraceView.tsx";

/** Skeletons only for replies slower than 300 ms, so quick answers do not flash. */
function Working() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="bubble bubble--copilot" aria-busy="true">
      <span className="visually-hidden">The copilot is working…</span>
      {visible ? (
        <div className="skeleton" aria-hidden="true">
          <span className="skeleton__line" />
          <span className="skeleton__line skeleton__line--short" />
        </div>
      ) : null}
    </div>
  );
}

export function Turn({
  turn,
  onRetry,
  onDecide,
}: {
  turn: TurnModel;
  onRetry: () => void;
  onDecide: (actionId: string, decision: Decision) => void;
}) {
  const { state } = turn;
  return (
    <article className="turn">
      {turn.message !== null ? (
        <div className="bubble bubble--engineer">
          <span className="visually-hidden">You: </span>
          {turn.message}
        </div>
      ) : null}

      {state.kind === "sending" ? <Working /> : null}

      {state.kind === "answered" ? (
        <div className="bubble bubble--copilot">
          <span className="visually-hidden">Copilot: </span>
          <p className="answer">{state.reply.answer}</p>
          <TraceView trace={state.reply.trace} metrics={state.reply.metrics} />
        </div>
      ) : null}

      {state.kind === "gave_up" ? (
        <div className="bubble bubble--copilot bubble--warning">
          <Badge tone="warning">Stopped</Badge>
          <p className="answer">The copilot reached its step limit before answering. Try a narrower question.</p>
          <TraceView trace={state.reply.trace} metrics={state.reply.metrics} />
        </div>
      ) : null}

      {state.kind === "awaiting" ? (
        <ApprovalCard card={state.approval} onDecide={(decision) => onDecide(state.approval.actionId, decision)} />
      ) : null}

      {state.kind === "failed" ? (
        <div className="bubble bubble--copilot bubble--error" role="alert">
          <Badge tone="critical">{state.error.title}</Badge>
          <p className="answer">{state.error.detail}</p>
          {state.error.retryable && turn.message !== null ? (
            <button type="button" className="button button--outline" onClick={onRetry}>
              Retry
            </button>
          ) : null}
          {state.trace ? <TraceView trace={state.trace} metrics={state.metrics} /> : null}
        </div>
      ) : null}
    </article>
  );
}
