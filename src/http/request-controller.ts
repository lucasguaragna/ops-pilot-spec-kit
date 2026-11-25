import type { RequestHandler } from "express";
import { z } from "zod";
import { RequestNotFoundError } from "../domain/errors.ts";
import { findRequest } from "./request-service.ts";
import { LookupErrorReply, RequestReply, toIssues } from "./schemas.ts";
import type { ResolvedSettings } from "./server.ts";

const Params = z.object({ id: z.uuid() });

/** The lookup body: the stored record with its error cut down to the class name. */
export function toRequestReply(found: ReturnType<typeof findRequest>): RequestReply {
  return RequestReply.parse({ ...found, error: found.error && { name: found.error.name } });
}

/** GET /requests/:id. It has no request context, so it records nothing and logs nothing. */
export function getRequest(settings: ResolvedSettings): RequestHandler {
  return (req, res, next) => {
    try {
      const params = Params.safeParse(req.params);
      if (!params.success) {
        res.status(400).json(
          LookupErrorReply.parse({
            error: "invalid_params",
            message: "The request id is invalid",
            issues: toIssues(params.error),
          }),
        );
        return;
      }
      try {
        res.status(200).json(toRequestReply(findRequest(settings, params.data.id)));
      } catch (error) {
        if (!(error instanceof RequestNotFoundError)) throw error;
        res.status(404).json(
          LookupErrorReply.parse({ error: "request_not_found", message: error.message, requestId: error.requestId }),
        );
      }
    } catch (error) {
      next(error);
    }
  };
}
