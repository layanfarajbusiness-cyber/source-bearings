/**
 * The collaboration error contract.
 *
 * Modelled on `src/shared/scan-errors.ts`, which already draws the distinction
 * that matters here: `userMessage` is safe to return over HTTP, while
 * `technicalMessage` is for logs only and is dropped by the response builder.
 * Nothing that leaks source, SQL, tokens, or repository paths may reach the
 * response.
 *
 * On existence leaks: a 403 on an object the caller cannot see still confirms
 * that the object exists. Anything outside the caller's tenant or projects is
 * therefore reported as `RESOURCE_NOT_FOUND` (404).
 * `VISIBILITY_DENIED` (403) is reserved for objects that *are* in scope where a
 * specific field or action is not permitted — there, the caller already knows
 * the object exists.
 */

export type CollaborationErrorCode =
  | "RESOURCE_NOT_FOUND"
  | "VISIBILITY_DENIED"
  | "TENANT_MISMATCH"
  | "SNAPSHOT_NOT_FOUND"
  | "ANALYSIS_INCOMPLETE"
  | "SYSTEM_ACTION_NOT_PERMITTED"
  | "SYSTEM_VIEW_INVALID"
  | "VALIDATION_FAILED"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

/**
 * HTTP status per code. Kept as data so the mapping is inspectable and testable
 * rather than scattered through the routers.
 */
export const COLLABORATION_ERROR_STATUS: Record<CollaborationErrorCode, number> = {
  RESOURCE_NOT_FOUND: 404,
  VISIBILITY_DENIED: 403,
  TENANT_MISMATCH: 404,

  SNAPSHOT_NOT_FOUND: 404,
  ANALYSIS_INCOMPLETE: 409,

  SYSTEM_ACTION_NOT_PERMITTED: 403,
  SYSTEM_VIEW_INVALID: 422,

  VALIDATION_FAILED: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

/** Codes a client may usefully retry. */
export const RETRYABLE_COLLABORATION_ERRORS: ReadonlySet<CollaborationErrorCode> = new Set([
  "RATE_LIMITED",
  "INTERNAL_ERROR",
]);

export interface CollaborationFieldError {
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

export interface CollaborationErrorDetail {
  readonly code: CollaborationErrorCode;
  /** Safe to return to any caller. Must never contain source, SQL, or paths. */
  readonly message: string;
  /** Logged, never serialized to a response. */
  readonly technicalMessage?: string;
  readonly correlationId: string;
  readonly fieldErrors?: CollaborationFieldError[];
  /** Structured, already-safe context — ids and states only. */
  readonly safeDetails?: Record<string, string | number | boolean | null>;
}

export class CollaborationError extends Error {
  readonly detail: CollaborationErrorDetail;
  readonly statusCode: number;

  constructor(detail: CollaborationErrorDetail) {
    super(detail.technicalMessage ?? detail.message);
    this.name = "CollaborationError";
    this.detail = detail;
    this.statusCode = COLLABORATION_ERROR_STATUS[detail.code];
  }
}

export interface CollaborationErrorResponse {
  readonly error: {
    readonly code: CollaborationErrorCode;
    readonly message: string;
    readonly correlationId: string;
    readonly retryable: boolean;
    readonly fieldErrors?: CollaborationFieldError[];
    readonly details?: Record<string, string | number | boolean | null>;
  };
}

/**
 * Builds the wire response. `technicalMessage` is deliberately absent — it is
 * the field most likely to carry a database message or a file path.
 */
export function collaborationErrorResponse(
  detail: CollaborationErrorDetail,
): CollaborationErrorResponse {
  return {
    error: {
      code: detail.code,
      message: detail.message,
      correlationId: detail.correlationId,
      retryable: RETRYABLE_COLLABORATION_ERRORS.has(detail.code),
      ...(detail.fieldErrors && detail.fieldErrors.length > 0
        ? { fieldErrors: detail.fieldErrors }
        : {}),
      ...(detail.safeDetails ? { details: detail.safeDetails } : {}),
    },
  };
}

/** Default message per code, so every throw site does not have to invent one. */
const DEFAULT_MESSAGES: Record<CollaborationErrorCode, string> = {
  RESOURCE_NOT_FOUND: "The requested item does not exist or is not available to you.",
  VISIBILITY_DENIED: "Your access profile does not include this detail.",
  TENANT_MISMATCH: "The requested item does not exist or is not available to you.",
  SNAPSHOT_NOT_FOUND: "That snapshot is not available.",
  ANALYSIS_INCOMPLETE: "Analysis for this snapshot has not finished.",
  SYSTEM_ACTION_NOT_PERMITTED: "Your role does not allow this action on the system model.",
  SYSTEM_VIEW_INVALID: "This saved view could not be stored as written.",
  VALIDATION_FAILED: "The request could not be processed as submitted.",
  RATE_LIMITED: "Too many requests. Please try again shortly.",
  INTERNAL_ERROR: "Something went wrong on our side.",
};

export function defaultMessageFor(code: CollaborationErrorCode): string {
  return DEFAULT_MESSAGES[code];
}

export interface CollaborationFailureOptions {
  readonly correlationId: string;
  readonly message?: string;
  readonly technicalMessage?: string;
  readonly fieldErrors?: CollaborationFieldError[];
  readonly safeDetails?: Record<string, string | number | boolean | null>;
}

export function collaborationError(
  code: CollaborationErrorCode,
  options: CollaborationFailureOptions,
): CollaborationError {
  return new CollaborationError({
    code,
    message: options.message ?? defaultMessageFor(code),
    technicalMessage: options.technicalMessage,
    correlationId: options.correlationId,
    fieldErrors: options.fieldErrors,
    safeDetails: options.safeDetails,
  });
}
