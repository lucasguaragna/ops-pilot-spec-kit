import { useEffect, useRef } from "react";
import { approvalCardView } from "../model/approval-view.ts";
import type { ApprovalCard as Card, Decision } from "../model/thread.ts";
import { Badge } from "./Badge.tsx";
import { TraceView } from "./TraceView.tsx";

const formatTime = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

export function ApprovalCard({ card, onDecide }: { card: Card; onDecide: (decision: Decision) => void }) {
  const view = approvalCardView(card.tool, card.args);
  const approveRef = useRef<HTMLButtonElement>(null);
  const { status } = card;
  const open = status.kind === "pending" || status.kind === "sending" || status.kind === "error";

  // A new card takes focus, so a keyboard user lands on the decision (FR-028).
  useEffect(() => {
    if (status.kind === "pending") approveRef.current?.focus();
    // Only when the card first appears, not on every status change.
  }, []);

  return (
    <section className={`card card--approval${open ? " card--open" : ""}`} aria-labelledby={`card-${card.actionId}`}>
      <div className="card__head">
        <Badge tone="warning">Needs approval</Badge>
        <h2 id={`card-${card.actionId}`} className="card__title">
          {view.label}: <span className="mono">{view.target}</span>
        </h2>
      </div>
      <dl className="card__details">
        {view.details.map(([name, value]) => (
          <div key={name} className="card__detail">
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {open ? (
        <>
          {status.kind === "error" ? (
            <p className="card__error" role="alert">
              <strong>{status.error.title}.</strong> {status.error.detail} Your decision was not recorded; try again.
            </p>
          ) : null}
          <div className="card__actions">
            <button
              ref={approveRef}
              type="button"
              className="button button--primary"
              disabled={status.kind === "sending"}
              onClick={() => onDecide("approve")}
            >
              {status.kind === "sending" && status.decision === "approve" ? "Approving…" : "Approve"}
            </button>
            <button type="button" className="button button--outline" disabled={status.kind === "sending"} onClick={() => onDecide("deny")}>
              {status.kind === "sending" && status.decision === "deny" ? "Denying…" : "Deny"}
            </button>
          </div>
          <p className="card__hint">Waits until {formatTime(card.expiresAt)}; after that the action is dropped.</p>
        </>
      ) : (
        <p className="card__outcome">
          {status.kind === "approved" ? <Badge tone="ok">Approved</Badge> : null}
          {status.kind === "denied" ? <Badge tone="critical">Denied</Badge> : null}
          {status.kind === "gone" ? (
            <>
              <Badge tone="neutral">No longer pending</Badge> <span className="muted">{status.reason}</span>
            </>
          ) : null}
        </p>
      )}
      <TraceView trace={card.trace} metrics={card.metrics} />
    </section>
  );
}
