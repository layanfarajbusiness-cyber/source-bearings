import { describe, expect, test } from "vitest";

import {
  COLLABORATION_ERROR_STATUS,
  collaborationError,
  collaborationErrorResponse,
} from "@procli/domain/collaboration";

describe("error contract", () => {
  test("does not distinguish out-of-scope from non-existent", () => {
    // A 403 here would confirm the object exists, letting an outsider
    // enumerate ids by probing.
    expect(COLLABORATION_ERROR_STATUS.TENANT_MISMATCH).toBe(404);
    expect(COLLABORATION_ERROR_STATUS.RESOURCE_NOT_FOUND).toBe(404);

    // Reserved for objects the caller can already see.
    expect(COLLABORATION_ERROR_STATUS.VISIBILITY_DENIED).toBe(403);
  });

  test("maps the named codes to sensible statuses", () => {
    expect(COLLABORATION_ERROR_STATUS.SNAPSHOT_NOT_FOUND).toBe(404);
    expect(COLLABORATION_ERROR_STATUS.VALIDATION_FAILED).toBe(422);
    expect(COLLABORATION_ERROR_STATUS.RATE_LIMITED).toBe(429);
  });

  test("never serializes the technical message", () => {
    const error = collaborationError("RESOURCE_NOT_FOUND", {
      correlationId: "corr-1",
      technicalMessage:
        "select * from procli_projects where tenant_id = 'other-tenant' -- /home/builder/src/app/checkout/page.tsx",
    });

    const body = collaborationErrorResponse(error.detail);
    const serialized = JSON.stringify(body);

    expect(serialized).not.toContain("select *");
    expect(serialized).not.toContain("other-tenant");
    expect(serialized).not.toContain("checkout/page.tsx");
    expect(body.error.message).toBe(
      "The requested item does not exist or is not available to you.",
    );
    expect(body.error.correlationId).toBe("corr-1");
  });

  test("marks only transient codes retryable", () => {
    const retryable = (code: Parameters<typeof collaborationError>[0]) =>
      collaborationErrorResponse(collaborationError(code, { correlationId: "c" }).detail).error
        .retryable;

    expect(retryable("RATE_LIMITED")).toBe(true);
    expect(retryable("INTERNAL_ERROR")).toBe(true);
    expect(retryable("RESOURCE_NOT_FOUND")).toBe(false);
    expect(retryable("VALIDATION_FAILED")).toBe(false);
  });

  test("omits empty field errors rather than sending an empty array", () => {
    const body = collaborationErrorResponse(
      collaborationError("VALIDATION_FAILED", { correlationId: "c", fieldErrors: [] }).detail,
    );

    expect(body.error).not.toHaveProperty("fieldErrors");
  });

  test("carries the status on the thrown error", () => {
    expect(collaborationError("SNAPSHOT_NOT_FOUND", { correlationId: "c" }).statusCode).toBe(404);
  });
});
