import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseApiUrl } from "../model/settings.ts";
import type { ConnectionResult } from "../services/api-client.ts";
import { Badge } from "./Badge.tsx";

type Check = { kind: "idle" } | { kind: "checking" } | { kind: "done"; result: ConnectionResult };

/** Pure: a connection check as plain language (research R8). */
export function connectionMessage(result: ConnectionResult): { ok: boolean; text: string } {
  switch (result.kind) {
    case "reachable":
      return { ok: true, text: "Reachable: an OpsPilot API answered." };
    case "not_opspilot":
      return { ok: false, text: "Something answered, but it is not an OpsPilot API." };
    case "http_status":
      return { ok: false, text: `The address answered HTTP ${result.status}.` };
    case "unreachable":
      return { ok: false, text: "Unreachable or blocked by the browser. Is the API running, and is this page's origin in OPSPILOT_CORS_ORIGINS?" };
  }
}

export function SettingsDialog({
  open,
  apiUrl,
  onSave,
  onClose,
  onCheck,
}: {
  open: boolean;
  apiUrl: string;
  onSave: (apiUrl: string) => void;
  onClose: () => void;
  onCheck: (apiUrl: string) => Promise<ConnectionResult>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(apiUrl);
  const [error, setError] = useState<string | undefined>();
  const [check, setCheck] = useState<Check>({ kind: "idle" });

  // A native modal dialog traps focus and closes on Esc; the gear gets focus back on close.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setDraft(apiUrl);
      setError(undefined);
      setCheck({ kind: "idle" });
      element.showModal();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open, apiUrl]);

  const validated = (): string | undefined => {
    const parsed = parseApiUrl(draft);
    if (!parsed.ok) {
      setError(parsed.reason);
      return undefined;
    }
    setError(undefined);
    return parsed.value;
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const value = validated();
    if (value === undefined) return;
    if (value !== apiUrl) onSave(value);
    onClose();
  };

  const runCheck = async () => {
    const value = validated();
    if (value === undefined) return;
    setCheck({ kind: "checking" });
    setCheck({ kind: "done", result: await onCheck(value) });
  };

  const message = check.kind === "done" ? connectionMessage(check.result) : undefined;

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby="settings-title" onClose={onClose}>
      <form method="dialog" className="dialog__form" onSubmit={onSubmit} noValidate>
        <h2 id="settings-title" className="dialog__title">
          Settings
        </h2>
        <label htmlFor="api-url" className="field__label">
          API address
        </label>
        <input
          id="api-url"
          className="field__input mono"
          type="url"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          value={draft}
          aria-invalid={error !== undefined}
          aria-describedby={error ? "api-url-error" : "api-url-hint"}
          onChange={(event) => {
            setDraft(event.target.value);
            setCheck({ kind: "idle" });
          }}
        />
        {error ? (
          <p id="api-url-error" className="field__error" role="alert">
            {error}
          </p>
        ) : (
          <p id="api-url-hint" className="field__hint">
            Where the OpsPilot API runs, for example http://localhost:3000. Changing it starts a new conversation.
          </p>
        )}

        <div className="dialog__check" aria-live="polite">
          <button type="button" className="button button--outline" onClick={runCheck} disabled={check.kind === "checking"}>
            {check.kind === "checking" ? "Checking…" : "Check connection"}
          </button>
          {message ? <Badge tone={message.ok ? "ok" : "critical"}>{message.text}</Badge> : null}
        </div>

        <div className="dialog__actions">
          <button type="button" className="button button--text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button button--primary">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
