import type { RequestHandler, Response } from "express";
import {
  ApprovalDecidedError,
  ApprovalExpiredError,
  ApprovalNotFoundError,
  ApprovalPendingError,
  ConversationNotFoundError,
  UnknownStrategyError,
} from "../domain/errors.ts";
import {
  approvalDecidedReply,
  approvalExpiredReply,
  approvalNotFoundReply,
  approvalPendingReply,
  conversationNotFoundReply,
  failureOf,
  toHttpReply,
  unknownStrategyReply,
  type ChatOutcome,
  type HttpReply,
} from "./chat-reply.ts";
import { runChat } from "./chat-service.ts";
import { requireRequestContext, type RequestContext } from "./request-context.ts";
import { recordRequest } from "./request-service.ts";
import { ApprovalReplyWithId, ChatErrorReply, ChatReplyWithId, ChatRequest, ErrorReply, toIssues } from "./schemas.ts";
import type { ResolvedSettings } from "./server.ts";

/**
 * Runs the service and turns its outcome, or a known domain error, into a reply. A run failure is
 * logged before the record, so it precedes the trace lines (contracts/log-lines.md). Anything else
 * is rethrown and becomes a 500.
 */
export async function replyOf(
  settings: ResolvedSettings,
  requestId: string,
  run: () => Promise<ChatOutcome>,
): Promise<{ reply: HttpReply; failure?: { name: string; message: string } }> {
  try {
    const outcome = await run();
    const runFailure = failureOf(outcome);
    const reply = toHttpReply(outcome);
    if (!runFailure) return { reply };
    settings.logger.log({
      event: "run_failed",
      requestId,
      errorName: runFailure.name,
      cause: runFailure.cause,
      httpStatus: reply.status,
    });
    return { reply, failure: { name: runFailure.name, message: runFailure.message } };
  } catch (error) {
    if (error instanceof UnknownStrategyError) return { reply: unknownStrategyReply(error) };
    if (error instanceof ConversationNotFoundError) return { reply: conversationNotFoundReply(error) };
    if (error instanceof ApprovalPendingError) return { reply: approvalPendingReply(error) };
    if (error instanceof ApprovalNotFoundError) return { reply: approvalNotFoundReply(error) };
    if (error instanceof ApprovalDecidedError) return { reply: approvalDecidedReply(error) };
    if (error instanceof ApprovalExpiredError) return { reply: approvalExpiredReply(error) };
    throw error;
  }
}

/** Validates the reply against its schema, records it, and sends it. A reply that fails its own schema is a bug: it throws and becomes a 500 (FR-010). */
export function sendReply(
  settings: ResolvedSettings,
  context: RequestContext,
  res: Response,
  { reply, failure }: { reply: HttpReply; failure?: { name: string; message: string } },
): void {
  const { requestId } = context;
  const { status, body } = reply;
  const parsedBody =
    status === 200
      ? ChatReplyWithId.parse({ ...body, requestId })
      : status === 202
        ? ApprovalReplyWithId.parse({ ...body, requestId })
        : ChatErrorReply.parse({ ...body, requestId });
  recordRequest(settings, context, { status, body: parsedBody }, failure);
  res.status(status).json(parsedBody);
}

export function postChat(settings: ResolvedSettings): RequestHandler {
  return async (req, res, next) => {
    try {
      const context = requireRequestContext(res);
      const { requestId } = context;
      const parsed = ChatRequest.safeParse(req.body);
      if (!parsed.success) {
        const body = ErrorReply.parse({
          error: "invalid_body",
          message: "The request body is invalid",
          issues: toIssues(parsed.error),
        });
        const reply = ChatErrorReply.parse({ ...body, requestId });
        recordRequest(settings, context, { status: 400, body: reply });
        res.status(400).json(reply);
        return;
      }
      const reply = await replyOf(settings, requestId, () => runChat(settings, parsed.data, { requestId }));
      sendReply(settings, context, res, reply);
    } catch (error) {
      next(error);
    }
  };
}
