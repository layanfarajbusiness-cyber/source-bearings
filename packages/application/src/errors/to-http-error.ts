/**
 * Maps a domain error to an HTTP response.
 *
 * The one rule: nothing that reaches the caller may describe the system. No SQL,
 * no stack, no repository path, no source excerpt, no token, and no tenant or
 * user identifier belonging to somebody else. `technicalMessage` carries all of
 * that to the log and is dropped here.
 */
import {
  CollaborationError,
  collaborationError,
  collaborationErrorResponse,
  type CollaborationErrorResponse,
} from "@procli/domain/collaboration";

export interface HttpErrorResponse {
  readonly status: number;
  readonly body: CollaborationErrorResponse;
  /** Log-only. Never serialized. */
  readonly logDetail: string | undefined;
}

export function toHttpError(error: unknown, correlationId: string): HttpErrorResponse {
  if (error instanceof CollaborationError) {
    return {
      status: error.statusCode,
      body: collaborationErrorResponse(error.detail),
      logDetail: error.detail.technicalMessage,
    };
  }

  // An unexpected throw is a bug, not something the caller can act on. It gets
  // a correlation id so the log line can be found, and nothing else.
  const internal = collaborationError("INTERNAL_ERROR", {
    correlationId,
    technicalMessage: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
  });

  return {
    status: internal.statusCode,
    body: collaborationErrorResponse(internal.detail),
    logDetail: internal.detail.technicalMessage,
  };
}

/**
 * Patterns that must never appear in a response body.
 *
 * Used by the error-contract test rather than at runtime — a runtime scrub
 * would hide the bug instead of failing on it.
 */
export const RESPONSE_LEAK_PATTERNS: readonly RegExp[] = [
  /\bselect\s+.*\bfrom\b/i,
  /\binsert\s+into\b/i,
  /\bupdate\s+\w+\s+set\b/i,
  /\bdelete\s+from\b/i,
  /\bat\s+\/[\w./-]+:\d+:\d+/,
  /\/(?:home|Users|var|etc)\/[\w./-]+/,
  /\b[A-Za-z]:\\[\w\\.-]+/,
  /\bprocli_[a-z_]+\b/,
  /\bpostgres(?:ql)?:\/\//i,
  /\bsk-[A-Za-z0-9]{8,}/,
];

export function findResponseLeaks(body: unknown): string[] {
  const serialized = JSON.stringify(body ?? null);

  return RESPONSE_LEAK_PATTERNS.filter((pattern) => pattern.test(serialized)).map(
    (pattern) => pattern.source,
  );
}
