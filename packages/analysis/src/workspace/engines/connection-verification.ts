/**
 * Connection Verification Engine (§5) — the core differentiator.
 *
 * A frontend element does NOT get a green check for merely containing
 * `fetch()`. Procli verifies the whole relationship through a deterministic
 * checklist and produces a *status*, not a boolean.
 *
 * The cardinal rule (§5.2): only checks provable from static facts set
 * `structurally-verified`/`broken`. Anything dynamic resolves to
 * `partially-resolved`, `ambiguous`, or `unknown`, never `broken`. Checks 5-12
 * never downgrade connectivity — they attach assurance flags to the path.
 */
import type { ConnStatus } from "../substrate/edge.types";
import type { EvidenceLevel } from "../substrate/provenance.types";
import type {
  AssuranceFlag,
  CheckResult,
  ConnectionCandidate,
  ConnectionVerdict,
} from "./connection-verification.types";

function methodMatches(candidate: ConnectionCandidate): CheckResult {
  if (candidate.callerMethod === undefined || candidate.routeMethods === undefined) {
    return "unknown";
  }
  return candidate.routeMethods.includes(candidate.callerMethod)
    ? "pass"
    : "fail";
}

function shapeCheck(value: boolean | undefined): CheckResult {
  if (value === undefined) {
    return "unknown";
  }
  return value ? "pass" : "fail";
}

/**
 * Determines connectivity from checks 1-3 (+ shape checks 4/10, which are the
 * other statically-provable mismatches). Returns the connectivity status and a
 * reason when broken/unknown/ambiguous/external.
 */
function resolveConnectivity(
  candidate: ConnectionCandidate,
  checks: Record<string, CheckResult>,
): { status: ConnStatus; reason: string | null } {
  // Check 1: a caller must exist for there to be a connection at all.
  if (!candidate.callerExists) {
    return { status: "unknown", reason: "No caller issues this request." };
  }

  // External provider: known to live outside the repo => not broken.
  if (candidate.routeExternal) {
    return { status: "external", reason: "Provider is outside the repository." };
  }

  // Dynamic target: computed URL/base from env/variable. Never broken.
  if (candidate.callerTargetDynamic && !candidate.routeExists) {
    return {
      status: "unknown",
      reason: "Request target is computed dynamically and cannot be resolved statically.",
    };
  }

  // Check 2: a matching route must be defined. (Dynamic targets already
  // returned `unresolved` above, so reaching here means a static target.)
  if (!candidate.routeExists) {
    return {
      status: "broken",
      reason: "Frontend call has no matching backend route.",
    };
  }

  // Check 3: method must match a method the route implements.
  if (checks.methodMatches === "fail") {
    return {
      status: "broken",
      reason: "HTTP method mismatch: the route does not implement the method the client uses.",
    };
  }

  // Check 4: request shape conflict is a definite, in-repo (TS) mismatch.
  if (checks.requestShapeMatches === "fail" && !candidate.shapeInferredOnly) {
    return {
      status: "broken",
      reason: "Request payload type conflicts with the backend input schema.",
    };
  }

  // Check 10: response shape conflict is likewise a definite mismatch.
  if (checks.responseShapeMatches === "fail" && !candidate.shapeInferredOnly) {
    return {
      status: "broken",
      reason: "Backend return type does not match what the client expects.",
    };
  }

  // Checks 1-3 pass and no definite shape conflict => statically connected.
  // If shape agreement is only inferable (dynamic / cross-language), we stay
  // partial but never claim runtime here (evidence handled separately).
  if (candidate.callerTargetDynamic) {
    return {
      status: "partially-resolved",
      reason: "Route matched, but the request target is partly dynamic.",
    };
  }

  return { status: "structurally-verified", reason: null };
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Whether a request plausibly carries untrusted input worth validating. A
 * mutating method carries a body; an unproven method is treated conservatively
 * as carrying input. Read-only GET/HEAD/OPTIONS are not.
 */
function requestCarriesInput(candidate: ConnectionCandidate): boolean {
  if (candidate.callerMethod === undefined) {
    return true;
  }
  return MUTATING_METHODS.has(candidate.callerMethod);
}

/** Assurance flags (§5.2) — connected-but-not-release-assured signals. */
function collectFlags(candidate: ConnectionCandidate): AssuranceFlag[] {
  const flags: AssuranceFlag[] = [];

  if (candidate.authRequired && candidate.authPresent === false) {
    flags.push({
      code: "no-auth",
      severity: "high",
      message: "Private path does not verify identity.",
    });
  }
  if (candidate.ownershipExpected && candidate.authorizationPresent === false) {
    flags.push({
      code: "no-authorization",
      severity: "high",
      message: "Object is accessed without an ownership/role check.",
    });
  }
  // Validation only matters where untrusted input actually reaches the backend:
  // a mutating request (or one whose method could not be proven). A read-only
  // GET/HEAD/OPTIONS with no body should not be flagged (and thus should not
  // downgrade the journey to Exception) for lacking input validation.
  if (candidate.validationPresent === false && requestCarriesInput(candidate)) {
    flags.push({
      code: "no-validation",
      severity: "medium",
      message: "Untrusted input reaches the backend without validation.",
    });
  }
  if (candidate.serviceReached === false) {
    flags.push({
      code: "stub-service",
      severity: "medium",
      message: "Route does not reach real business logic (stub/placeholder).",
    });
  }
  if (candidate.persistencePresent === false) {
    flags.push({
      code: "no-persistence",
      severity: "low",
      message: "Path performs no data read/write.",
    });
  }
  if (candidate.failureHandled === false) {
    flags.push({
      code: "no-error-state",
      severity: "medium",
      message: "UI does not handle a rejected/error response.",
    });
  }
  if (candidate.testKind === "none" || candidate.testKind === undefined) {
    flags.push({
      code: "no-test",
      severity: "low",
      message: "No test covers this path.",
    });
  } else if (candidate.testKind === "unit") {
    flags.push({
      code: "no-integration-test",
      severity: "low",
      message: "Only a unit test covers this path; no integration/E2E.",
    });
  }
  if (candidate.shapeInferredOnly) {
    flags.push({
      code: "response-shape-inferred",
      severity: "low",
      message: "Request/response shape agreement is inferred, not proven.",
    });
  }

  return flags;
}

/** Evidence level for a verdict (§6), derived from status + test evidence. */
function evidenceForVerdict(
  status: ConnStatus,
  candidate: ConnectionCandidate,
): EvidenceLevel {
  if (
    status === "broken" ||
    status === "unknown" ||
    status === "ambiguous" ||
    status === "partially-resolved" ||
    status === "suppressed"
  ) {
    return "inferred";
  }
  if (status === "external") {
    return "observed";
  }
  // structurally-verified: structural by default, runtime only if an executing
  // test proves it.
  if (candidate.testKind === "integration" || candidate.testKind === "e2e") {
    return "runtime";
  }
  return "structural";
}

/**
 * Runs the 12 checks and produces a verdict. Pure and deterministic: identical
 * candidates always yield identical verdicts.
 */
export function verifyConnection(
  candidate: ConnectionCandidate,
): ConnectionVerdict {
  const checks: Record<string, CheckResult> = {
    callerExists: candidate.callerExists ? "pass" : "fail",
    routeExists: candidate.routeExists ? "pass" : "fail",
    methodMatches: methodMatches(candidate),
    requestShapeMatches: shapeCheck(candidate.requestShapeMatches),
    authPresent: candidate.authRequired
      ? shapeCheck(candidate.authPresent)
      : "unknown",
    authorizationPresent: candidate.ownershipExpected
      ? shapeCheck(candidate.authorizationPresent)
      : "unknown",
    validationPresent: shapeCheck(candidate.validationPresent),
    serviceReached: shapeCheck(candidate.serviceReached),
    persistencePresent: shapeCheck(candidate.persistencePresent),
    responseShapeMatches: shapeCheck(candidate.responseShapeMatches),
    failureHandled: shapeCheck(candidate.failureHandled),
    testExists:
      candidate.testKind && candidate.testKind !== "none" ? "pass" : "fail",
  };

  const connectivity = resolveConnectivity(candidate, checks);
  let status = connectivity.status;

  // Runtime evidence upgrades a structurally verified path to `runtime-verified`.
  if (
    status === "structurally-verified" &&
    (candidate.testKind === "integration" || candidate.testKind === "e2e")
  ) {
    status = "runtime-verified";
  }

  return {
    status,
    evidence: evidenceForVerdict(status, candidate),
    reason: connectivity.reason,
    flags: collectFlags(candidate),
    checks,
  };
}
