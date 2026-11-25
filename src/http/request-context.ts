import type { RequestHandler, Response } from "express";
import type { ResolvedSettings } from "./server.ts";

/** What every /chat request carries from its first middleware to its reply. */
export interface RequestContext {
  requestId: string;
  startedAt: Date;
}

/** Draws the id and the start time, and puts the id in the X-Request-Id header. A client-sent id is never read (FR-003). */
export function requestContext(settings: ResolvedSettings): RequestHandler {
  return (req, res, next) => {
    const context: RequestContext = { requestId: settings.newRequestId(), startedAt: settings.clock() };
    res.setHeader("X-Request-Id", context.requestId);
    res.locals.requestContext = context;
    settings.logger.log({ event: "request_started", requestId: context.requestId, method: req.method, path: req.path });
    next();
  };
}

/** The context of the request, or undefined on a route that has none. */
export function requestContextOf(res: Response): RequestContext | undefined {
  return res.locals.requestContext as RequestContext | undefined;
}

/** The context of a /chat request. Its absence means the middleware is not mounted: a bug, so it throws. */
export function requireRequestContext(res: Response): RequestContext {
  const context = requestContextOf(res);
  if (context === undefined) throw new Error("The request context middleware is not mounted on this route");
  return context;
}
