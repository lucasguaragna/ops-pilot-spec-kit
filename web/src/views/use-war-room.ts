import { useCallback, useMemo, useReducer, useRef, useState } from "react";
import { defaultApiUrl, type Settings } from "../model/settings.ts";
import { emptyThread, threadReducer, type Decision, type Thread, type ThreadAction } from "../model/thread.ts";
import { createApiClient, type ConnectionResult } from "../services/api-client.ts";
import { loadSettings, saveSettings } from "../services/settings-storage.ts";

const browserStorage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

const newId = () => crypto.randomUUID();

export const fallbackApiUrl = defaultApiUrl(import.meta.env);

/** Wires the pure thread reducer to the API client and the settings storage. */
export function useWarRoom() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings(browserStorage(), fallbackApiUrl));
  const [thread, dispatchToReact] = useReducer(threadReducer, emptyThread);
  // Mirrors the reducer synchronously, so two clicks in one tick see each other's effect.
  const current = useRef<Thread>(thread);

  const client = useMemo(
    () => createApiClient({ baseUrl: settings.apiUrl, fetch: (url, init) => window.fetch(url, init) }),
    [settings.apiUrl],
  );

  /** Applies an action; returns false when the reducer ignored it (nothing to send). */
  const dispatch = useCallback((action: ThreadAction): boolean => {
    const next = threadReducer(current.current, action);
    if (next === current.current) return false;
    current.current = next;
    dispatchToReact(action);
    return true;
  }, []);

  const ask = useCallback(
    async (turnId: string, message: string) => {
      const conversationId = current.current.conversationId ?? undefined;
      const result = await client.postChat({ message, ...(conversationId ? { conversationId } : {}) });
      dispatch({ type: "replyReceived", turnId, result });
    },
    [client, dispatch],
  );

  const send = useCallback(
    (message: string): boolean => {
      const turnId = newId();
      if (!dispatch({ type: "send", turnId, message })) return false;
      void ask(turnId, message);
      return true;
    },
    [ask, dispatch],
  );

  const retry = useCallback(
    (turnId: string) => {
      const message = current.current.turns.find((turn) => turn.id === turnId)?.message;
      if (message && dispatch({ type: "retry", turnId })) void ask(turnId, message);
    },
    [ask, dispatch],
  );

  const decide = useCallback(
    async (turnId: string, actionId: string, decision: Decision) => {
      if (!dispatch({ type: "decide", turnId, decision })) return;
      const result = await client.postDecision(actionId, decision);
      dispatch({ type: "decisionReplied", turnId, nextTurnId: newId(), decision, result });
    },
    [client, dispatch],
  );

  const newConversation = useCallback(() => void dispatch({ type: "newConversation" }), [dispatch]);

  const updateApiUrl = useCallback(
    (apiUrl: string) => {
      const next = { apiUrl };
      saveSettings(browserStorage(), next);
      setSettings(next);
      // Conversations do not move between APIs (FR-022).
      dispatch({ type: "apiUrlChanged" });
    },
    [dispatch],
  );

  const checkConnection = useCallback(
    (apiUrl: string): Promise<ConnectionResult> =>
      createApiClient({ baseUrl: apiUrl, fetch: (url, init) => window.fetch(url, init) }).checkConnection(),
    [],
  );

  return { thread, settings, send, retry, decide, newConversation, updateApiUrl, checkConnection };
}
