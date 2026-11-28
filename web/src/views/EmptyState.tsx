export const EXAMPLE_QUESTIONS = ["What is firing right now?", "Which alert is the oldest?", "List open incidents"];

export function EmptyState({ onAsk, disabled }: { onAsk: (question: string) => void; disabled: boolean }) {
  return (
    <section className="empty" aria-labelledby="empty-title">
      <h2 id="empty-title" className="empty__title">
        Ask the on-call copilot
      </h2>
      <p className="empty__text">
        It reads live alerts, incidents, and runbooks, and checks provider status. It can open and resolve incidents, but
        only after you approve each change.
      </p>
      <ul className="empty__examples">
        {EXAMPLE_QUESTIONS.map((question) => (
          <li key={question}>
            <button type="button" className="button button--outline" disabled={disabled} onClick={() => onAsk(question)}>
              {question}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
