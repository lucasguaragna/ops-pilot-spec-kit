import { useEffect, useRef } from "react";
import type { Decision, Thread as ThreadModel } from "../model/thread.ts";
import { EmptyState } from "./EmptyState.tsx";
import { Turn } from "./Turn.tsx";

export function Thread({
  thread,
  canSend,
  onAsk,
  onRetry,
  onDecide,
}: {
  thread: ThreadModel;
  canSend: boolean;
  onAsk: (question: string) => void;
  onRetry: (turnId: string) => void;
  onDecide: (turnId: string, actionId: string, decision: Decision) => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const count = thread.turns.length;

  useEffect(() => {
    if (count > 0) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [count]);

  if (count === 0) return <EmptyState onAsk={onAsk} disabled={!canSend} />;

  return (
    // role="log" announces new turns, replies, and approval cards politely (FR-029).
    <div className="thread" role="log" aria-live="polite" aria-label="Conversation">
      {thread.turns.map((turn) => (
        <Turn
          key={turn.id}
          turn={turn}
          onRetry={() => onRetry(turn.id)}
          onDecide={(actionId, decision) => onDecide(turn.id, actionId, decision)}
        />
      ))}
      <div ref={end} />
    </div>
  );
}
