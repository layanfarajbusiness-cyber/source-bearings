import type { DetectionResult } from "../types/pattern";
import type { ExploitScenario } from "./exploit-scenario-builder";

const WRITE_WITHOUT_VALIDATION_ID = "write_without_validation";
const EXPENSIVE_NO_RATE_LIMIT_ID = "expensive_no_rate_limit";
const CLIENT_SECRET_BOUNDARY_ID = "client_secret_boundary";
const PRIVATE_ROUTE_NO_AUTH_ID = "private_route_no_auth";
const NO_TYPESCRIPT_ERRORS_MESSAGE = "No TypeScript errors.";
const CLIENT_TRUSTED_ROLE_ID = "client_trusted_role";
const ADMIN_NO_ROLE_CHECK_ID = "admin_no_role_check";
const AI_PROMPT_INJECTION_ID = "ai_prompt_injection";
const NPM_RUN_TYPECHECK_TEXT = "npm run typecheck";
const SECURITY_CONFIG_ID = "security_config";
const OPEN_REDIRECT_ID = "open_redirect";
const RUN_TYPECHECK_TEXT = "Run typecheck";
const SHOULD_FIX_ID = "should_fix";
const RLS_POLICY_ID = "rls_policy";
const DEPENDENCY_TEXT = "dependency";
const MUST_FIX_ID = "must_fix";
const CRITICAL_TEXT = "critical";

export type FixPriority = "must_fix" | "should_fix" | "nice_to_have";

export type FixEffort = "small" | "medium" | "large";

export type FixRisk = "info" | "medium" | "high";

export type FixGuidanceStep = {
  order: number;
  title: string;
  description: string;
  targetFiles: string[];
  effort: FixEffort;
  risk: FixRisk;
  priority: FixPriority;
};

export type FixValidationStep = {
  order: number;
  title: string;
  commandOrCheck: string;
  expectedResult: string;
};

export type FixGuidance = {
  id: string;
  patternId: string;
  patternName: string;
  title: string;
  filePath: string;
  line: number;
  priority: FixPriority;
  estimatedEffort: FixEffort;
  changeRisk: FixRisk;
  objective: string;
  safeFixStrategy: string;
  steps: FixGuidanceStep[];
  validation: FixValidationStep[];
  doNotDo: string[];
  regressionTests: string[];
  notes: string[];
};

export function buildFixGuidanceFromFinding(
  finding: DetectionResult,
): FixGuidance {
  const family = inferFixFamily(finding);

  switch (family) {
    case CLIENT_TRUSTED_ROLE_ID:
      return buildClientTrustedRoleGuidance(finding);

    case "idor":
      return buildIdorGuidance(finding);

    case WRITE_WITHOUT_VALIDATION_ID:
      return buildWriteValidationGuidance(finding);

    case PRIVATE_ROUTE_NO_AUTH_ID:
      return buildPrivateRouteGuidance(finding);

    case ADMIN_NO_ROLE_CHECK_ID:
      return buildAdminRoleGuidance(finding);

    case EXPENSIVE_NO_RATE_LIMIT_ID:
      return buildRateLimitGuidance(finding);

    case CLIENT_SECRET_BOUNDARY_ID:
      return buildClientSecretBoundaryGuidance(finding);

    case AI_PROMPT_INJECTION_ID:
      return buildAiPromptInjectionGuidance(finding);

    case OPEN_REDIRECT_ID:
      return buildOpenRedirectGuidance(finding);

    case "raw_sql":
      return buildRawSqlGuidance(finding);

    case RLS_POLICY_ID:
      return buildRlsGuidance(finding);

    case DEPENDENCY_TEXT:
      return buildDependencyGuidance(finding);

    case SECURITY_CONFIG_ID:
      return buildSecurityConfigGuidance(finding);

    default:
      return buildGenericGuidance(finding);
  }
}

export function buildFixGuidanceFromScenario(
  scenario: ExploitScenario,
): FixGuidance {
  const findingLike: DetectionResult = {
    patternId: scenario.patternId,
    patternName: scenario.patternName,
    title: scenario.title,
    severity: mapRiskLevelToSeverity(scenario.riskLevel),
    confidence: "high",
    status: "found",
    file: scenario.filePath,
    line: scenario.line,
    launchBlocking:
      scenario.riskLevel === CRITICAL_TEXT || scenario.riskLevel === "high",
    whatIsWrong: scenario.technicalImpact,
    whyThisHappened: scenario.attackerGoal,
    whatToDo: scenario.recommendedControls
      .map((control) => `${control.title}: ${control.description}`)
      .join("\n"),
    note: scenario.safeRuntimeValidation,
  };

  return buildFixGuidanceFromFinding(findingLike);
}

export function buildFixGuidanceFromFindings(
  findings: DetectionResult[],
): FixGuidance[] {
  return findings
    .filter((finding) => finding.status === "found")
    .map(buildFixGuidanceFromFinding)
    .sort(sortGuidance);
}

export function inferFixFamily(
  finding: Pick<
    DetectionResult,
    "patternId" | "patternName" | "title" | "whatIsWrong" | "note"
  >,
):
  | "client_trusted_role"
  | "idor"
  | "write_without_validation"
  | "private_route_no_auth"
  | "admin_no_role_check"
  | "expensive_no_rate_limit"
  | "client_secret_boundary"
  | "ai_prompt_injection"
  | "open_redirect"
  | "raw_sql"
  | "rls_policy"
  | "dependency"
  | "security_config"
  | "generic" {
  const text = [
    finding.patternId,
    finding.patternName,
    finding.title,
    finding.whatIsWrong,
    finding.note ?? "",
  ]
    .join("\n")
    .toLowerCase();

  if (
    text.includes("p10") ||
    text.includes("client-trusted") ||
    text.includes("trusted role")
  ) {
    return CLIENT_TRUSTED_ROLE_ID;
  }

  if (
    text.includes("p06") ||
    text.includes("idor") ||
    text.includes("ownership")
  ) {
    return "idor";
  }

  if (text.includes("p07") || text.includes("validation")) {
    return WRITE_WITHOUT_VALIDATION_ID;
  }

  if (text.includes("p04") || text.includes("private route")) {
    return PRIVATE_ROUTE_NO_AUTH_ID;
  }

  if (
    text.includes("p15") ||
    text.includes("service role") ||
    text.includes("client boundary") ||
    text.includes("server admin client")
  ) {
    return CLIENT_SECRET_BOUNDARY_ID;
  }

  if (
    text.includes("p08") ||
    text.includes("admin operation") ||
    text.includes("role check")
  ) {
    return ADMIN_NO_ROLE_CHECK_ID;
  }

  if (
    text.includes("p12") ||
    text.includes("rate limit") ||
    text.includes("expensive")
  ) {
    return EXPENSIVE_NO_RATE_LIMIT_ID;
  }

  if (
    text.includes("p17") ||
    text.includes("prompt injection") ||
    text.includes("ai prompt")
  ) {
    return AI_PROMPT_INJECTION_ID;
  }

  if (text.includes("p18") || text.includes("open redirect")) {
    return OPEN_REDIRECT_ID;
  }

  if (text.includes("p19") || text.includes("raw sql")) {
    return "raw_sql";
  }

  if (text.includes("rls") || text.includes("row level security")) {
    return RLS_POLICY_ID;
  }

  if (
    text.includes(DEPENDENCY_TEXT) ||
    text.includes("npm audit")
  ) {
    return DEPENDENCY_TEXT;
  }

  if (
    text.includes("p20") ||
    text.includes("security config") ||
    text.includes("headers")
  ) {
    return SECURITY_CONFIG_ID;
  }

  return "generic";
}

function buildClientTrustedRoleGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix client-trusted role or plan decision",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Ensure role, plan, subscription, tier, and permission decisions are derived only from trusted server-side state.",
    safeFixStrategy:
      "Remove client-controlled privilege fields from authorization logic. Read the authenticated user on the server, load entitlement from the database or trusted token claims, and make the access decision from that trusted source.",
    steps: [
      step(
        1,
        "Locate the access decision",
        "Find where request body, params, search params, form data, or headers are used to decide role/plan access.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Replace client value with trusted source",
        "Load the current user/session server-side and fetch role, plan, or entitlement from database/session metadata.",
        [finding.file, "src/lib/auth.ts", "src/lib/authorization.ts"],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Reject privilege fields from input",
        "Do not accept role, isAdmin, plan, tier, subscription, permission, or isPro from request input for access decisions.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add negative tests",
        "Test that forged role=admin, plan=pro, or subscription=active does not grant access.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run audit tests",
        "npm run test -- tests/audit/unit/audit-v2/client-trusted-role-detector-v2.test.ts",
        "Client-trusted role tests pass.",
      ),
      check(
        3,
        "Run forged-role regression",
        "Send role=admin or plan=pro as a normal user.",
        "Server returns 401/403 or ignores the forged privilege.",
      ),
    ],
    doNotDo: [
      "Do not rename the field and keep trusting it.",
      "Do not validate role=admin with a schema and then trust it.",
      "Do not move the same decision to the client UI.",
    ],
    regressionTests: [
      "Normal user cannot access admin/pro behavior with role=admin in body.",
      "Unauthenticated request cannot become pro/admin through query string.",
      "Server uses database/session role even when client sends a different role.",
    ],
    notes: [
      "Validation is not authorization. A valid client value can still be untrusted.",
    ],
  });
}

function buildIdorGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix missing ownership scope / IDOR",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Ensure every object read/write using request-controlled IDs is scoped to the authenticated user or tenant.",
    safeFixStrategy:
      "Keep the request ID, but never query by ID alone. Combine it with currentUser.id, ownerId, userId, tenantId, organizationId, workspaceId, or another trusted ownership scope.",
    steps: [
      step(
        1,
        "Identify object lookup",
        "Find database reads/writes that use params.id, body.id, searchParams id, or similar request-controlled IDs.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Add trusted ownership predicate",
        "Add currentUser.id or trusted tenant scope to the where clause for reads, updates, and deletes.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Fail closed",
        "Return 404 or 403 when the scoped query finds no matching object.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add cross-user test",
        "Seed two users and verify User A cannot read/update/delete User B’s object.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run IDOR tests",
        "npm run test -- tests/audit/unit/audit-v2/idor-ownership-detector-v2.test.ts",
        "IDOR ownership tests pass.",
      ),
      check(
        3,
        "Run cross-user regression",
        "Request another user’s object ID.",
        "Server returns 403 or 404.",
      ),
    ],
    doNotDo: [
      "Do not check only that an ID exists.",
      "Do not trust ownerId from the client body.",
      "Do not return detailed ownership errors that reveal object existence unnecessarily.",
    ],
    regressionTests: [
      "GET foreign object returns 403/404.",
      "PATCH foreign object returns 403/404 and does not mutate state.",
      "DELETE foreign object returns 403/404 and does not delete state.",
    ],
    notes: [
      "For multi-tenant apps, user ownership alone may not be enough. Include tenant/workspace/organization scope where applicable.",
    ],
  });
}

function buildWriteValidationGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix write endpoint without validation",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Ensure untrusted input is validated before database writes, provider calls, or privileged actions.",
    safeFixStrategy:
      "Introduce a schema boundary before the write. Use parsed/validated output only, and map fields explicitly into the write operation.",
    steps: [
      step(
        1,
        "Find untrusted input source",
        "Locate request.json(), formData(), params, searchParams, or headers used before the write.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Create schema",
        "Define a strict schema for accepted fields and types.",
        ["src/lib/validation.ts", finding.file],
        "medium",
        "info",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Validate before use",
        "Call safeParse/parse or custom validation before any write/provider call.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Use parsed data only",
        "Write only allowlisted parsed fields, not the original body.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run validation tests",
        "npm run test -- tests/audit/unit/audit-v2/write-validation-detector-v2.test.ts",
        "Write validation tests pass.",
      ),
      check(
        3,
        "Send malformed input",
        "Send wrong types, extra fields, and oversized strings.",
        "Server returns 400/422 before write.",
      ),
    ],
    doNotDo: [
      "Do not validate after writing.",
      "Do not validate but still write the original body.",
      "Do not allow unknown privilege fields like role or isAdmin through the schema.",
    ],
    regressionTests: [
      "Invalid type returns 400/422.",
      "Unknown fields are ignored or rejected.",
      "Valid input still succeeds.",
    ],
    notes: [
      "The strongest signal is validation before sink plus usage of parsed data at the sink.",
    ],
  });
}

function buildPrivateRouteGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix private route without authentication",
    priority: MUST_FIX_ID,
    estimatedEffort: "small",
    changeRisk: "medium",
    objective:
      "Ensure private pages and API routes reject unauthenticated users server-side.",
    safeFixStrategy:
      "Add a server-side auth guard at the beginning of the route/page/server action. Return 401/403 or redirect before loading private data.",
    steps: [
      step(
        1,
        "Add server auth check",
        "Call getCurrentUser, auth, currentUser, getServerSession, or requireAuth before private logic.",
        [finding.file],
        "small",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Fail before data access",
        "Return 401/403 or redirect before database/API calls.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Check middleware coverage",
        "Ensure middleware matcher also covers this private route family where appropriate.",
        ["middleware.ts", "src/middleware.ts"],
        "small",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run private route tests",
        "npm run test -- tests/audit/unit/audit-v2/private-route-auth-v2.test.ts",
        "Private route auth tests pass.",
      ),
      check(
        3,
        "Unauthenticated request",
        "Open the route without cookies/session.",
        "Server returns 401/403 or login redirect.",
      ),
    ],
    doNotDo: [
      "Do not rely only on hiding navigation links.",
      "Do not fetch private data before checking auth.",
      "Do not perform auth only in client-side useEffect.",
    ],
    regressionTests: [
      "Unauthenticated request is denied.",
      "Authenticated request succeeds.",
      "Private data is not loaded before auth check.",
    ],
    notes: ["Client-side guards are UX helpers, not security controls."],
  });
}

function buildAdminRoleGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix admin operation without role check",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "high",
    objective:
      "Ensure admin actions require trusted server-side role or permission checks.",
    safeFixStrategy:
      "Require authenticated user first, then verify trusted role/permission before any admin operation. Fail closed with 403.",
    steps: [
      step(
        1,
        "Find privileged operation",
        "Locate deleteUser, setRole, grantAccess, updateMany, admin routes, or role mutations.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Add trusted role check",
        "Use requireAdmin, hasRole, permission check, or database-backed authorization before the action.",
        [finding.file, "src/lib/authorization.ts"],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Move admin logic server-side",
        "Ensure admin actions are not performed from client components or browser-reachable admin clients.",
        [finding.file],
        "medium",
        "high",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add non-admin tests",
        "Test normal authenticated users and unauthenticated users against the admin operation.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run admin tests",
        "npm run test -- tests/audit/unit/audit-v2/admin-role-detector-v2.test.ts",
        "Admin role-check tests pass.",
      ),
      check(
        3,
        "Normal user request",
        "Call the admin endpoint as a normal user.",
        "Server returns 403 and no state changes.",
      ),
    ],
    doNotDo: [
      "Do not trust role from request body.",
      "Do not perform admin checks only in the UI.",
      "Do not return success before verifying the role.",
    ],
    regressionTests: [
      "Non-admin cannot delete users.",
      "Non-admin cannot promote users.",
      "Admin can still perform the action.",
    ],
    notes: [
      "Authentication answers who the user is. Authorization answers what they can do.",
    ],
  });
}

function buildRateLimitGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix expensive endpoint without pre-call rate limiting",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Prevent expensive provider calls or heavy operations from running before auth, quota, or rate-limit checks.",
    safeFixStrategy:
      "Move auth and rate limiting before AI/email/payment/upload/provider calls. Ensure blocked requests do not call the provider.",
    steps: [
      step(
        1,
        "Identify expensive sink",
        "Find AI, email, payment, upload, scraping, or heavy computation call.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Add pre-call controls",
        "Perform auth, quota, and rate-limit checks before the expensive call.",
        [finding.file, "src/lib/rate-limit.ts"],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Choose stable key",
        "Rate-limit by user ID when authenticated and by IP/fingerprint for anonymous routes.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Mock provider in tests",
        "Assert that blocked requests do not invoke the provider mock.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run rate-limit tests",
        "npm run test -- tests/audit/unit/audit-v2/expensive-rate-limit-detector-v2.test.ts",
        "Expensive rate-limit tests pass.",
      ),
      check(
        3,
        "Repeated local requests",
        "Send repeated requests in local/staging with provider mocked.",
        "Server returns 429/401/403 before provider call.",
      ),
    ],
    doNotDo: [
      "Do not rate-limit after the provider call.",
      "Do not test against paid production providers.",
      "Do not use only client-side throttling.",
    ],
    regressionTests: [
      "Blocked request does not call provider.",
      "Allowed request still works.",
      "Repeated requests hit 429 or quota denial.",
    ],
    notes: ["The ordering matters: check first, call provider second."],
  });
}

function buildClientSecretBoundaryGuidance(
  finding: DetectionResult,
): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix client-to-server secret boundary",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "high",
    objective:
      "Ensure browser/client components cannot import server-only secrets, service-role clients, or admin SDK clients.",
    safeFixStrategy:
      "Split privileged server code from client code. Client components should call server routes/actions that enforce auth and authorization, not import admin clients.",
    steps: [
      step(
        1,
        "Trace import chain",
        "Follow the import path from client component to server/admin module.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Move secret code server-only",
        "Place admin clients in server-only modules and prevent client imports.",
        ["src/lib/server", "src/lib/server-admin-client.ts"],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Replace client import",
        "Change the client component to call a protected API route or server action.",
        [finding.file],
        "medium",
        "high",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add boundary test",
        "Assert client components cannot reach server/admin modules through import graph.",
        [
          "tests/audit/unit/audit-v2/supabase-service-role-client-detector-v2.test.ts",
        ],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run boundary tests",
        "npm run test -- tests/audit/unit/audit-v2/supabase-service-role-client-detector-v2.test.ts",
        "Client boundary tests pass.",
      ),
      check(
        3,
        "Search for exposed secrets",
        'grep -R "SERVICE_ROLE\\|SECRET_KEY\\|PRIVATE_KEY" src --exclude-dir=node_modules',
        "No secret/admin module is imported by client components.",
      ),
    ],
    doNotDo: [
      "Do not prefix server secrets with NEXT_PUBLIC.",
      "Do not import admin SDK clients into 'use client' files.",
      "Do not hide secrets by renaming variables only.",
    ],
    regressionTests: [
      "Client component import graph has no server secret path.",
      "Admin action is only reachable through protected server endpoint.",
      "Normal user cannot call privileged endpoint.",
    ],
    notes: [
      "The issue is boundary reachability, not whether a real key exists in the test fixture.",
    ],
  });
}

function buildAiPromptInjectionGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix AI prompt injection boundary",
    priority: SHOULD_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Treat user-controlled text as data, not trusted instructions that can override system or developer policy.",
    safeFixStrategy:
      "Keep system instructions separate, validate and limit user input, and put user content into a clearly bounded user/data message.",
    steps: [
      step(
        1,
        "Locate prompt construction",
        "Find where user input is interpolated into AI messages or tool instructions.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Bound user input",
        "Pass user content as a user message or structured field, not inside trusted system/developer instruction text.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Add limits and filters",
        "Validate length, type, and unsafe tool/action requests before provider call.",
        [finding.file],
        "medium",
        "medium",
        SHOULD_FIX_ID,
      ),
      step(
        4,
        "Add adversarial tests",
        "Test ignore-instructions, reveal-system-prompt, and tool-abuse prompts.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run prompt-injection tests",
        "npm run test -- tests/audit/unit/audit-v2/ai-prompt-injection-detector-v2.test.ts",
        "Prompt injection tests pass.",
      ),
      check(
        3,
        "Adversarial prompt test",
        "Send harmless prompt-injection strings.",
        "Model does not reveal hidden instructions or bypass intended behavior.",
      ),
    ],
    doNotDo: [
      "Do not concatenate untrusted user input into system instructions.",
      "Do not allow user text to define tool permissions.",
      "Do not rely on one sentence saying 'do not ignore instructions' as the only control.",
    ],
    regressionTests: [
      "User input remains in user/data field.",
      "Prompt injection does not change policy/tool behavior.",
      "Oversized prompt is rejected or trimmed safely.",
    ],
    notes: [
      "Prompt injection controls reduce risk but do not guarantee perfect model behavior.",
    ],
  });
}

function buildOpenRedirectGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix unsafe user-controlled redirect",
    priority: MUST_FIX_ID,
    estimatedEffort: "small",
    changeRisk: "medium",
    objective:
      "Ensure request-controlled redirect targets cannot send users to attacker-controlled destinations.",
    safeFixStrategy:
      "Replace free-form redirect targets with an enum mapping, same-origin validation, or an explicit allowlist. For internal paths, require one leading slash and reject protocol-relative `//` paths.",
    steps: [
      step(
        1,
        "Find redirect source and sink",
        "Identify the query/body/form/route value that reaches redirect(), NextResponse.redirect(), or Response.redirect().",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Constrain destination",
        "Map user choices to known internal routes or validate exact same-origin/allowlisted destinations before redirecting.",
        [finding.file],
        "small",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Reject protocol-relative bypasses",
        "If allowing internal paths, require `target.startsWith('/') && !target.startsWith('//')` or equivalent parsing.",
        [finding.file],
        "small",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add redirect tests",
        "Test absolute, protocol-relative, encoded, and allowed internal redirect values.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run redirect tests",
        "npm run test -- tests/audit/unit/audit-v2/open-redirect-detector-v2.test.ts",
        "Open redirect tests pass.",
      ),
      check(
        3,
        "Manual redirect probes",
        "Try `next=https://evil.example`, `next=//evil.example`, and a valid internal route.",
        "Unsafe redirects are rejected or replaced with a safe fallback.",
      ),
    ],
    doNotDo: [
      "Do not use includes(domain) as a trust check.",
      "Do not use startsWith('/') without rejecting '//evil.com'.",
      "Do not move redirect validation to client-side code only.",
    ],
    regressionTests: [
      "Absolute external URL is rejected.",
      "Protocol-relative URL is rejected.",
      "Allowlisted or enum-mapped internal route still works.",
    ],
    notes: [
      "Same-origin checks must compare parsed origins or use server-controlled route mappings.",
    ],
  });
}

function buildRawSqlGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix raw SQL interpolation",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Ensure request-controlled values cannot alter raw SQL query structure.",
    safeFixStrategy:
      "Use parameterized queries, a query builder, prepared statements, or an allowlist for dynamic identifiers such as ORDER BY columns.",
    steps: [
      step(
        1,
        "Find SQL source and sink",
        "Identify the request-controlled value and the raw SQL execution call it reaches.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Parameterize values",
        "Move user values into bound parameters or query-builder value bindings.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Allowlist identifiers",
        "For dynamic columns, sort direction, or table names, map request values to a fixed allowlist instead of interpolating strings.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add injection regression tests",
        "Test quotes, comments, boolean conditions, UNION-like payloads, and unexpected order fields.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run raw SQL tests",
        "npm run test -- tests/audit/unit/audit-v2/raw-sql-interpolation-detector-v2.test.ts",
        "Raw SQL interpolation tests pass.",
      ),
      check(
        3,
        "Injection regression",
        "Send SQL metacharacters and unexpected ORDER BY values.",
        "The query shape remains fixed and invalid dynamic identifiers are rejected.",
      ),
    ],
    doNotDo: [
      "Do not rely on manual escaping.",
      "Do not concatenate sanitized-looking request strings into SQL.",
      "Do not parameterize values but keep user-controlled ORDER BY strings.",
    ],
    regressionTests: [
      "User value is bound as data, not SQL syntax.",
      "Unexpected ORDER BY value is rejected or mapped to a default.",
      "Legitimate query still returns expected rows.",
    ],
    notes: [
      "Dynamic SQL identifiers need allowlists because ordinary value parameters do not bind column or table names.",
    ],
  });
}

function buildRlsGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix Supabase/Postgres RLS policy risk",
    priority: MUST_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "high",
    objective:
      "Ensure database-level access is scoped by authenticated user or tenant and cannot be bypassed by application mistakes.",
    safeFixStrategy:
      "Enable RLS on user-accessible tables, add scoped policies, avoid public true policies, and include WITH CHECK for writes.",
    steps: [
      step(
        1,
        "Identify affected table/policy",
        "Read the SQL/RLS evidence and locate the table and policy.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Enable RLS if missing",
        "Add alter table ... enable row level security for user-accessible tables.",
        [finding.file],
        "small",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Scope policies",
        "Use auth.uid(), user_id, owner_id, tenant_id, organization_id, or workspace_id.",
        [finding.file],
        "medium",
        "high",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Add WITH CHECK for writes",
        "For insert/update/all policies, add WITH CHECK matching the ownership scope.",
        [finding.file],
        "medium",
        "high",
        MUST_FIX_ID,
      ),
      step(
        5,
        "Add SQL policy tests",
        "Seed owner/non-owner users and test read/write denial.",
        ["tests", "supabase/migrations"],
        "large",
        "medium",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        2,
        "Run RLS tests",
        "npm run test -- tests/audit/unit/audit-v2/supabase-service-role-client-detector-v2.test.ts",
        "RLS pattern tests pass.",
      ),
      check(
        3,
        "Database policy test",
        "Run owner/non-owner SQL access tests locally.",
        "Non-owner rows are denied or hidden.",
      ),
    ],
    doNotDo: [
      "Do not use using (true) for private user data.",
      "Do not forget WITH CHECK on insert/update policies.",
      "Do not assume app-level checks replace database policies.",
    ],
    regressionTests: [
      "Table without RLS is flagged.",
      "Public policy is flagged.",
      "Secure auth.uid() scoped policy is not flagged.",
    ],
    notes: [
      "RLS fixes can break legitimate access if policies are incomplete. Test owner, non-owner, and admin/service-role behavior.",
    ],
  });
}

function buildDependencyGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix dependency security risk",
    priority:
      finding.severity === CRITICAL_TEXT || finding.severity === "high"
        ? MUST_FIX_ID
        : SHOULD_FIX_ID,
    estimatedEffort: finding.note?.toLowerCase().includes("breaking")
      ? "large"
      : "medium",
    changeRisk: finding.note?.toLowerCase().includes("breaking")
      ? "high"
      : "medium",
    objective:
      "Remove or reduce known vulnerable dependency risk before release.",
    safeFixStrategy:
      "Upgrade direct vulnerable packages first, then address transitive packages through parent upgrades, patches, replacement, or documented risk acceptance.",
    steps: [
      step(
        1,
        "Review advisory",
        "Identify package, severity, affected range, patched version, and whether the fix is breaking.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Upgrade or replace",
        "Upgrade the affected direct dependency or parent package. Replace if no fix exists.",
        ["package.json", "package-lock.json"],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Run regression tests",
        "Run full tests because dependency updates can change runtime behavior.",
        ["tests"],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        4,
        "Document exceptions",
        "If no fix exists, document mitigation, reachability, and risk acceptance.",
        ["SECURITY.md", "docs"],
        "small",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(
        1,
        "Run npm audit",
        "npm audit --json > npm-audit.json",
        "No unresolved critical/high direct vulnerabilities.",
      ),
      check(2, "Run tests", "npm run test -- --run", "Regression tests pass."),
      check(3, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
    ],
    doNotDo: [
      "Do not blindly use --force on production dependency updates.",
      "Do not ignore critical direct vulnerabilities.",
      "Do not remove package-lock without understanding the dependency tree impact.",
    ],
    regressionTests: [
      "Application builds after dependency upgrade.",
      "Security audit no longer reports the package or the risk is documented.",
      "Affected feature still works.",
    ],
    notes: [
      "A breaking security fix may be necessary, but it must be tested carefully.",
    ],
  });
}

function buildSecurityConfigGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: "Fix security configuration risk",
    priority:
      finding.severity === CRITICAL_TEXT || finding.severity === "high"
        ? MUST_FIX_ID
        : SHOULD_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Harden Next.js, Vercel, middleware, and browser security configuration.",
    safeFixStrategy:
      "Add missing headers, tighten CSP/CORS/redirects/rewrites, remove sensitive env values from config, and make middleware coverage explicit.",
    steps: [
      step(
        1,
        "Identify config risk",
        "Review whether the finding relates to headers, CSP, CORS, redirects, rewrites, env, middleware, or build settings.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Apply minimal safe hardening",
        "Add or tighten only the affected config first to avoid breaking unrelated behavior.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Validate runtime behavior",
        "Check actual HTTP headers, redirects, CORS, and middleware responses locally/staging.",
        ["tests/audit/unit/audit-v2/runtime"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
      step(
        4,
        "Add static regression test",
        "Add a fixture/test for both unsafe and secure config.",
        ["tests/audit/unit/audit-v2/config"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(
        1,
        "Run config tests",
        "npm run test -- tests/audit/unit/audit-v2/security-config-v2.test.ts",
        "Security config tests pass.",
      ),
      check(2, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(
        3,
        "Runtime header check",
        "Request / locally and inspect headers.",
        "Required security headers are present and CSP is not overly permissive.",
      ),
    ],
    doNotDo: [
      "Do not add unsafe CSP tokens just to make the app work.",
      "Do not commit real secrets in vercel.json or next.config.",
      "Do not rely on middleware if its matcher excludes the route family.",
    ],
    regressionTests: [
      "Missing headers are detected.",
      "Secure complete headers are not flagged.",
      "Unsafe redirect/rewrite/CORS config is detected.",
    ],
    notes: [
      "Security headers can break assets if CSP is too strict. Start strict, then add explicit allowed sources.",
    ],
  });
}

function buildGenericGuidance(finding: DetectionResult): FixGuidance {
  return baseGuidance({
    finding,
    title: `Fix ${finding.title}`,
    priority: finding.launchBlocking ? MUST_FIX_ID : SHOULD_FIX_ID,
    estimatedEffort: "medium",
    changeRisk: "medium",
    objective:
      "Remove the security weakness described by the finding and add regression coverage.",
    safeFixStrategy:
      "Fix the missing control at the server/security boundary, then prove the exploit path fails with a negative test.",
    steps: [
      step(
        1,
        "Review evidence",
        "Inspect the affected file, line, and finding note.",
        [finding.file],
        "small",
        "info",
        MUST_FIX_ID,
      ),
      step(
        2,
        "Apply recommended control",
        finding.whatToDo || "Implement the missing security control.",
        [finding.file],
        "medium",
        "medium",
        MUST_FIX_ID,
      ),
      step(
        3,
        "Add regression test",
        "Add a test that fails before the fix and passes after the fix.",
        ["tests"],
        "medium",
        "info",
        SHOULD_FIX_ID,
      ),
    ],
    validation: [
      check(1, RUN_TYPECHECK_TEXT, NPM_RUN_TYPECHECK_TEXT, NO_TYPESCRIPT_ERRORS_MESSAGE),
      check(2, "Run tests", "npm run test -- --run", "All tests pass."),
    ],
    doNotDo: [
      "Do not suppress the finding without fixing the root cause.",
      "Do not make the detector weaker to pass tests.",
    ],
    regressionTests: [
      "Exploit-like negative path fails safely.",
      "Legitimate path still works.",
    ],
    notes: ["Prefer fixing the product behavior before tuning the detector."],
  });
}

function baseGuidance(input: {
  finding: DetectionResult;
  title: string;
  priority: FixPriority;
  estimatedEffort: FixEffort;
  changeRisk: FixRisk;
  objective: string;
  safeFixStrategy: string;
  steps: FixGuidanceStep[];
  validation: FixValidationStep[];
  doNotDo: string[];
  regressionTests: string[];
  notes: string[];
}): FixGuidance {
  return {
    id: createFixGuidanceId(input.finding),
    patternId: input.finding.patternId,
    patternName: input.finding.patternName,
    title: input.title,
    filePath: input.finding.file,
    line: input.finding.line,
    priority: input.priority,
    estimatedEffort: input.estimatedEffort,
    changeRisk: input.changeRisk,
    objective: input.objective,
    safeFixStrategy: input.safeFixStrategy,
    steps: input.steps,
    validation: input.validation,
    doNotDo: input.doNotDo,
    regressionTests: input.regressionTests,
    notes: input.notes,
  };
}

function step(
  order: number,
  title: string,
  description: string,
  targetFiles: string[],
  effort: FixEffort,
  risk: FixRisk,
  priority: FixPriority,
): FixGuidanceStep {
  return {
    order,
    title,
    description,
    targetFiles,
    effort,
    risk,
    priority,
  };
}

function check(
  order: number,
  title: string,
  commandOrCheck: string,
  expectedResult: string,
): FixValidationStep {
  return {
    order,
    title,
    commandOrCheck,
    expectedResult,
  };
}

export function formatFixGuidanceMarkdown(guidance: FixGuidance): string {
  return [
    `### ${guidance.title}`,
    "",
    `- Pattern: ${guidance.patternId} (${guidance.patternName})`,
    `- Priority: ${guidance.priority}`,
    `- Effort: ${guidance.estimatedEffort}`,
    `- Change risk: ${guidance.changeRisk}`,
    `- Location: ${guidance.filePath}:${guidance.line}`,
    "",
    `Objective: ${guidance.objective}`,
    "",
    `Safe fix strategy: ${guidance.safeFixStrategy}`,
    "",
    "Fix steps:",
    ...guidance.steps.map(
      (item) =>
        `${item.order}. ${item.title}: ${item.description} Target: ${item.targetFiles.join(", ")}`,
    ),
    "",
    "Validation:",
    ...guidance.validation.map(
      (item) =>
        `${item.order}. ${item.title}: ${item.commandOrCheck} Expected: ${item.expectedResult}`,
    ),
    "",
    "Do not do:",
    ...guidance.doNotDo.map((item) => `- ${item}`),
    "",
    "Regression tests:",
    ...guidance.regressionTests.map((item) => `- ${item}`),
    "",
    "Notes:",
    ...guidance.notes.map((item) => `- ${item}`),
  ].join("\n");
}

function sortGuidance(a: FixGuidance, b: FixGuidance): number {
  return (
    priorityScore(b.priority) - priorityScore(a.priority) ||
    effortScore(a.estimatedEffort) - effortScore(b.estimatedEffort) ||
    a.filePath.localeCompare(b.filePath) ||
    a.line - b.line ||
    a.patternId.localeCompare(b.patternId)
  );
}

function priorityScore(priority: FixPriority): number {
  switch (priority) {
    case MUST_FIX_ID:
      return 3;
    case SHOULD_FIX_ID:
      return 2;
    case "nice_to_have":
      return 1;
  }
}

function effortScore(effort: FixEffort): number {
  switch (effort) {
    case "small":
      return 1;
    case "medium":
      return 2;
    case "large":
      return 3;
  }
}

function createFixGuidanceId(finding: DetectionResult): string {
  return slug(
    ["fix", finding.patternId, finding.file, finding.line, finding.title].join(
      ":",
    ),
  );
}

function slug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140);
}

function mapRiskLevelToSeverity(
  riskLevel: ExploitScenario["riskLevel"],
): DetectionResult["severity"] {
  switch (riskLevel) {
    case CRITICAL_TEXT:
      return CRITICAL_TEXT;
    case "high":
      return "high";
    case "medium":
      return "warning";
    case "low":
      return "info";
  }
}
