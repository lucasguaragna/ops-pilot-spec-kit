/** Errors the model can recover from; tools return them as text instead of failing the run. */
export class DomainError extends Error {}

export class ServiceNotFoundError extends DomainError {
  /** Lists the known services so the model can retry with an exact name. */
  constructor(
    readonly service: string,
    readonly knownServices: readonly string[] = [],
  ) {
    const known = knownServices.length > 0 ? `. Known services: ${knownServices.join(", ")}` : "";
    super(`Service not found: ${service}${known}`);
    this.name = "ServiceNotFoundError";
  }
}

export class IncidentNotFoundError extends DomainError {
  constructor(readonly incidentId: string) {
    super(`Incident not found: ${incidentId}`);
    this.name = "IncidentNotFoundError";
  }
}

export class IncidentAlreadyResolvedError extends DomainError {
  constructor(readonly incidentId: string) {
    super(`Incident already resolved: ${incidentId}`);
    this.name = "IncidentAlreadyResolvedError";
  }
}

/** The service exists but has no runbook. Lists the services that do, so the model can say so. */
export class RunbookNotFoundError extends DomainError {
  constructor(
    readonly service: string,
    readonly servicesWithRunbooks: readonly string[],
  ) {
    super(`No runbook for service: ${service}. Services with a runbook: ${servicesWithRunbooks.join(", ")}`);
    this.name = "RunbookNotFoundError";
  }
}

/** The database cannot be opened or created. Names the path and the reason, never file contents. */
export class StoreOpenError extends Error {
  constructor(
    readonly path: string,
    reason: string,
  ) {
    super(`Cannot open database ${path}: ${reason}`);
    this.name = "StoreOpenError";
  }
}

/** Names the missing or invalid settings, never their values. */
export class ConfigurationError extends Error {
  constructor(readonly settings: readonly string[]) {
    super(`Missing or invalid setting: ${settings.join(", ")}`);
    this.name = "ConfigurationError";
  }
}

/** A request named a strategy the registry does not have. Not a DomainError: the model never sees it. */
export class UnknownStrategyError extends Error {
  constructor(
    readonly strategy: string,
    readonly knownStrategies: readonly string[],
  ) {
    super(`Unknown strategy "${strategy}". Known: ${knownStrategies.join(", ")}`);
    this.name = "UnknownStrategyError";
  }
}

/** The user has no memory with this id. The model sees it as text and can tell the engineer. */
export class MemoryNotFoundError extends DomainError {
  constructor(readonly memoryId: number) {
    super(`Memory not found: ${memoryId}`);
    this.name = "MemoryNotFoundError";
  }
}

/**
 * The embedding model could not load or could not embed a text. Not a DomainError: the model never
 * sees it, and the request fails instead of answering without the user's memories.
 */
export class EmbeddingError extends Error {
  constructor(reason: string) {
    super(`Embedding failed: ${reason}`);
    this.name = "EmbeddingError";
  }
}

/** A request named a conversation the store does not have. Not a DomainError: the model never sees it. */
export class ConversationNotFoundError extends Error {
  constructor(readonly conversationId: string) {
    super(`Conversation not found: ${conversationId}`);
    this.name = "ConversationNotFoundError";
  }
}

/**
 * A model call failed on every model it may use (the primary after its retries and, when set, the
 * fallback). Not a DomainError: the model never sees it. `causeName` is the class name of the error
 * the primary model ended with; the provider's message stays in `cause` and out of replies.
 */
export const MODEL_UNAVAILABLE_ERROR_NAME = "ModelUnavailableError";

export class ModelUnavailableError extends Error {
  constructor(
    readonly causeName: string,
    cause?: unknown,
  ) {
    super("No model could answer", { cause });
    this.name = MODEL_UNAVAILABLE_ERROR_NAME;
  }
}

/** A request named a request id the store does not have. Not a DomainError: the model never sees it. */
export class RequestNotFoundError extends Error {
  constructor(readonly requestId: string) {
    super(`Request not found: ${requestId}`);
    this.name = "RequestNotFoundError";
  }
}

/**
 * The `since` of a stats request is not a whole number followed by m, h, or d. Not a DomainError:
 * the model never sees it. Translated to a 400 at the HTTP edge.
 */
export class InvalidSinceError extends Error {
  constructor(readonly since: string) {
    super("since must be a whole number followed by m, h, or d, for example 24h");
    this.name = "InvalidSinceError";
  }
}

/** A new chat message for a conversation whose write action still waits for a decision. */
export class ApprovalPendingError extends Error {
  constructor(
    readonly conversationId: string,
    readonly actionId: string,
  ) {
    super(`Conversation ${conversationId} has a pending action: ${actionId}`);
    this.name = "ApprovalPendingError";
  }
}

export class ApprovalNotFoundError extends Error {
  constructor(readonly actionId: string) {
    super(`Pending action not found: ${actionId}`);
    this.name = "ApprovalNotFoundError";
  }
}

/** The action already has a decision; a second one is refused. */
export class ApprovalDecidedError extends Error {
  constructor(
    readonly actionId: string,
    readonly state: "approved" | "denied" | "expired",
  ) {
    super(`Pending action ${actionId} is already ${state}`);
    this.name = "ApprovalDecidedError";
  }
}

/** Nobody decided in time; the action can no longer run. */
export class ApprovalExpiredError extends Error {
  constructor(readonly actionId: string) {
    super(`Pending action expired: ${actionId}`);
    this.name = "ApprovalExpiredError";
  }
}
