import { useState, type FormEvent, type KeyboardEvent } from "react";

export function Composer({ onSend, blocker }: { onSend: (message: string) => boolean; blocker: string | undefined }) {
  const [draft, setDraft] = useState("");
  const disabled = blocker !== undefined;

  const submit = () => {
    if (disabled || draft.trim() === "") return;
    if (onSend(draft.trim())) setDraft("");
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form className="composer" onSubmit={onSubmit}>
      <label htmlFor="composer-input" className="composer__label">
        Message the copilot
      </label>
      <div className="composer__row">
        <textarea
          id="composer-input"
          className="composer__input"
          rows={2}
          value={draft}
          placeholder="What is firing right now?"
          aria-describedby={disabled ? "composer-blocker" : "composer-hint"}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="button button--primary" disabled={disabled || draft.trim() === ""}>
          Send
        </button>
      </div>
      {disabled ? (
        <p id="composer-blocker" className="composer__hint composer__hint--blocked">
          {blocker}
        </p>
      ) : (
        <p id="composer-hint" className="composer__hint">
          Enter sends, Shift+Enter adds a new line.
        </p>
      )}
    </form>
  );
}
