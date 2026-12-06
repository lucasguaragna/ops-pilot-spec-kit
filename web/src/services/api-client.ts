import type { z } from "zod";
import {
  ApprovalReply,
  ChatReply,
  ErrorReply,
  StatsProbe,
  type ChatRequest,
} from "../model/api-schemas.ts";
import type { CallResult, Decision } from "../model/thread.ts";

export type { CallResult, Decision } from "../model/thread.ts";

export type ConnectionResult =
  | { kind: "reachable" }
  | { kind: "not_opspilot" }
  | { kind: "http_status"; status: number }
  | { kind: "unreachable" };

export interface ApiClient {
  postChat(body: ChatRequest): Promise<CallResult>;
  postDecision(actionId: string, decision: Decision): Promise<CallResult>;
  checkConnection(): Promise<ConnectionResult>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const parseWith = <T>(schema: z.ZodType<T>, body: unknown): T | undefined => {
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : undefined;
};

/** Pure: a status and a JSON body (or undefined when it was not JSON) as a call result. */
export function toCallResult(status: number, body: unknown): CallResult {
  if (status === 200) {
    const reply = parseWith(ChatReply, body);
    return reply ? { kind: "ok", reply } : { kind: "invalid_reply", status };
  }
  if (status === 202) {
    const reply = parseWith(ApprovalReply, body);
    return reply ? { kind: "awaiting", reply } : { kind: "invalid_reply", status };
  }
  const error = parseWith(ErrorReply, body);
  return error ? { kind: "http_error", status, error } : { kind: "invalid_reply", status };
}

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
};

/** The only module that talks to the API. `fetch` is injected, so tests never open a socket. */
export function createApiClient({ baseUrl, fetch }: { baseUrl: string; fetch: Fetch }): ApiClient {
  const post = async (path: string, body: unknown): Promise<CallResult> => {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      // fetch cannot tell a CORS block from a network failure; both land here.
      return { kind: "network" };
    }
    return toCallResult(response.status, await readJson(response));
  };

  return {
    postChat: (body) => post("/chat", body),
    postDecision: (actionId, decision) => post(`/approvals/${encodeURIComponent(actionId)}`, { decision }),
    async checkConnection() {
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/stats?since=1m`);
      } catch {
        return { kind: "unreachable" };
      }
      if (response.status !== 200) return { kind: "http_status", status: response.status };
      return parseWith(StatsProbe, await readJson(response)) ? { kind: "reachable" } : { kind: "not_opspilot" };
    },
  };
}
