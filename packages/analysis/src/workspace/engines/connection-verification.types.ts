/**
 * Inputs and outputs for the Connection Verification Engine (§5).
 *
 * The engine is a pure function over a *described* connection. It does not parse
 * code; the framework extractors resolve a frontend call against the route
 * table and hand the engine a `ConnectionCandidate`. The engine's job is to
 * turn those facts into a `ConnStatus` + assurance flags, deterministically and
 * without ever asserting a dynamic guess as fact.
 */
import type { ConnStatus } from "../substrate/edge.types";
import type { EvidenceLevel } from "../substrate/provenance.types";

export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

/** Tri-state result of a single check. `unknown` never downgrades to broken. */
export type CheckResult = "pass" | "fail" | "unknown";

/**
 * A frontend->backend connection as resolved by the extractors. Fields the
 * extractor could not determine statically are left `undefined` (=> `unknown`),
 * which keeps dynamic behaviour out of `broken`.
 */
export interface ConnectionCandidate {
  /** Whether a caller (component/handler) issues the request. Check 1. */
  callerExists: boolean;
  /** True when the request target is a computed/dynamic URL (env, variable). */
  callerTargetDynamic?: boolean;
  /** HTTP method the client uses (undefined if not statically knowable). */
  callerMethod?: HttpMethod;

  /** True when a matching route/server action is defined in-repo. Check 2. */
  routeExists: boolean;
  /** True when the provider is known to live outside the repo. */
  routeExternal?: boolean;
  /** Methods the matched route implements. */
  routeMethods?: HttpMethod[];

  /** Check 4: client payload type is a subset of backend input schema. */
  requestShapeMatches?: boolean;
  /** Check 10: client-expected type matches backend return type. */
  responseShapeMatches?: boolean;
  /** True when shape agreement can only be inferred (cross-language, dynamic). */
  shapeInferredOnly?: boolean;

  /** Check 5: backend verifies identity where required. */
  authPresent?: boolean;
  /** Whether this path is expected to require auth at all. */
  authRequired?: boolean;
  /** Check 6: object ownership / role checked. */
  authorizationPresent?: boolean;
  /** Whether this path handles user-owned objects (ownership expected). */
  ownershipExpected?: boolean;
  /** Check 7: untrusted input validated. */
  validationPresent?: boolean;
  /** Check 8: route calls real business logic (not a stub). */
  serviceReached?: boolean;
  /** Check 9: data written/read. */
  persistencePresent?: boolean;
  /** Check 11: UI handles rejected/error responses. */
  failureHandled?: boolean;
  /** Check 12: a test covers this path (see runtime evidence §8). */
  testKind?: "none" | "unit" | "integration" | "e2e";
}

export type AssuranceFlagCode =
  | "no-auth"
  | "no-authorization"
  | "no-validation"
  | "stub-service"
  | "no-persistence"
  | "no-error-state"
  | "no-test"
  | "no-integration-test"
  | "response-shape-inferred";

export interface AssuranceFlag {
  code: AssuranceFlagCode;
  severity: "critical" | "high" | "medium" | "low";
  message: string;
}

export interface ConnectionVerdict {
  status: ConnStatus;
  evidence: EvidenceLevel;
  reason: string | null;
  /**
   * "Connected but not release-assured" signals (§5.2). These do NOT downgrade
   * connectivity; they describe the quality of an otherwise-verified path.
   */
  flags: AssuranceFlag[];
  /** Per-check outcome, for provenance and explainability. */
  checks: Record<string, CheckResult>;
}
