import type { RequestHandler } from "express";
import { decideAction } from "./approval-service.ts";
import { replyOf, sendReply } from "./chat-controller.ts";
import { requireRequestContext } from "./request-context.ts";
import { recordRequest } from "./request-service.ts";
import { ChatErrorReply, DecisionParams, DecisionRequest, ErrorReply, toIssues } from "./schemas.ts";
import type { ResolvedSettings } from "./server.ts";

/** POST /approvals/:id: approve or deny a pending action, then reply like POST /chat (200, 202, or an error). */
export function postApproval(settings: ResolvedSettings): RequestHandler {
  return async (req, res, next) => {
    try {
      const context = requireRequestContext(res);
      const { requestId } = context;
      const params = DecisionParams.safeParse(req.params);
      const body = DecisionRequest.safeParse(req.body);
      if (!params.success || !body.success) {
        const issues = [
          ...(params.success ? [] : toIssues(params.error)),
          ...(body.success ? [] : toIssues(body.error)),
        ];
        const reply = ChatErrorReply.parse({
          ...ErrorReply.parse({ error: "invalid_body", message: "The request is invalid", issues }),
          requestId,
        });
        recordRequest(settings, context, { status: 400, body: reply });
        res.status(400).json(reply);
        return;
      }
      const reply = await replyOf(settings, requestId, () =>
        decideAction(settings, params.data.id, body.data.decision, { requestId }),
      );
      sendReply(settings, context, res, reply);
    } catch (error) {
      next(error);
    }
  };
}
