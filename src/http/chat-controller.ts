import type { RequestHandler } from "express";
import { ConversationNotFoundError, UnknownStrategyError } from "../domain/errors.ts";
import {
  conversationNotFoundReply,
  failureOf,
  toHttpReply,
  unknownStrategyReply,
  type HttpReply,
} from "./chat-reply.ts";
import { runChat } from "./chat-service.ts";
import { requireRequestContext } from "./request-context.ts";
import { recordRequest } from "./request-service.ts";
import { ChatErrorReply, ChatReplyWithId, ChatRequest, ErrorReply, toIssues } from "./schemas.ts";
import type { ResolvedSettings } from "./server.ts";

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
      let reply: HttpReply;
      let failure: { name: string; message: string } | undefined;
      try {
        const outcome = await runChat(settings, parsed.data, { requestId });
        const runFailure = failureOf(outcome);
        reply = toHttpReply(outcome);
        if (runFailure) {
          failure = { name: runFailure.name, message: runFailure.message };
          // Logged before the record, so it precedes the trace lines (contracts/log-lines.md).
          settings.logger.log({
            event: "run_failed",
            requestId,
            errorName: runFailure.name,
            cause: runFailure.cause,
            httpStatus: reply.status,
          });
        }
      } catch (error) {
        if (error instanceof UnknownStrategyError) reply = unknownStrategyReply(error);
        else if (error instanceof ConversationNotFoundError) reply = conversationNotFoundReply(error);
        else {
          throw error;
        }
      }
      // A reply that fails its own schema is a bug: it throws and becomes a 500 (FR-010).
      const { status, body } = reply;
      const parsedBody =
        status === 200 ? ChatReplyWithId.parse({ ...body, requestId }) : ChatErrorReply.parse({ ...body, requestId });
      recordRequest(settings, context, { status, body: parsedBody }, failure);
      res.status(status).json(parsedBody);
    } catch (error) {
      next(error);
    }
  };
}
