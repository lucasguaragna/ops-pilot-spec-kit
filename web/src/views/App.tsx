import { useRef, useState } from "react";
import { sendBlocker } from "../model/thread.ts";
import { Composer } from "./Composer.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { Thread } from "./Thread.tsx";
import { useWarRoom } from "./use-war-room.ts";

export function App() {
  const room = useWarRoom();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gear = useRef<HTMLButtonElement>(null);
  const blocker = sendBlocker(room.thread);

  const closeSettings = () => {
    setSettingsOpen(false);
    gear.current?.focus();
  };

  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">OpsPilot War Room</h1>
        <span className="header__api mono" title="API address">
          {room.settings.apiUrl}
        </span>
        <div className="header__actions">
          <button type="button" className="button button--outline" onClick={room.newConversation} disabled={room.thread.turns.length === 0}>
            New conversation
          </button>
          <button ref={gear} type="button" className="button button--icon" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
          </button>
        </div>
      </header>

      <main className="main">
        <Thread
          thread={room.thread}
          canSend={blocker === undefined}
          onAsk={room.send}
          onRetry={room.retry}
          onDecide={(turnId, actionId, decision) => void room.decide(turnId, actionId, decision)}
        />
      </main>

      <footer className="footer">
        <Composer onSend={room.send} blocker={blocker} />
      </footer>

      <SettingsDialog
        open={settingsOpen}
        apiUrl={room.settings.apiUrl}
        onSave={room.updateApiUrl}
        onClose={closeSettings}
        onCheck={room.checkConnection}
      />
    </div>
  );
}
