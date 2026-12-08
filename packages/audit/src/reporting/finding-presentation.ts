import type { DetectionResult } from "../types/pattern";
import { deriveDisplayConfidence } from "../calibration/finding-calibration";
const UNPROVEN_TEXT = "UNPROVEN";

const SUPPRESSED_TEXT = "SUPPRESSED";
const CONFIRMED_TEXT = "CONFIRMED";

export type AuditFindingStatus =
  | "CONFIRMED"
  | "LIKELY"
  | "REVIEW"
  | "UNPROVEN"
  | "SUPPRESSED";

export type AuditScoreImpact = "STRONG" | "MODERATE" | "LIGHT" | "NONE";

export type AuditUserFacingGroup =
  | "confirmed_issues"
  | "likely_issues"
  | "review_items"
  | "suppressed_safe_patterns";

export type AuditFindingPresentation = {
  findingStatus: AuditFindingStatus;
  scoreImpact: AuditScoreImpact;
  userFacingGroup: AuditUserFacingGroup;
  evidenceComplete: boolean;
  safePatternsChecked: string[];
  safePatternsFound: string[];
  title: string;
  riskySource?: string;
  dangerousSink?: string;
  missingControl: string;
  whatProcliFound: string;
  whyItMatters: string;
  whyProcliBelievesThisIsReal: string;
  whyThisIsOnlyReview?: string;
  whatCouldHappen: string;
  fix: string;
  fixSteps: string[];
  whatNotToDo: string[];
  aiFixInstruction: string;
  verificationSteps: string[];
  strongEvidence?: string;
  missingEvidence?: string;
};

type PresentationInput = Pick<
  DetectionResult,
  "patternId" | "status" | "severity" | "confidence"
> &
  Partial<
    Pick<
      DetectionResult,
      | "patternName"
      | "title"
      | "file"
      | "line"
      | "whatIsWrong"
      | "whyThisHappened"
      | "whatToDo"
      | "note"
    >
  >;

const SAFE_PATTERNS_BY_PATTERN: Record<string, string[]> = {
  "P01-V2": ["runtime environment variable", "secret manager lookup", "placeholder-only example value"],
  "P02-V2": ["server-only secret name", "non-public environment variable"],
  "P03-V2": ["env file covered by gitignore", "committed env example without real secrets"],
  "P04-V2": ["server-side auth guard", "middleware coverage", "session or token verification"],
  "P05-V2": ["server action auth guard", "trusted session lookup before mutation"],
  "P06-V2": ["ownership-scoped query", "trusted owner/tenant/org predicate", "verified ownership helper"],
  "P07-V2": ["runtime schema parse before unsafe use", "validated binding used for writes"],
  "P08-V2": ["trusted server-side role check", "database/session-backed admin authorization"],
  "P09-V2": ["raw-body signature verification before processing", "verified webhook constructor"],
  "P10-V2": ["trusted server-side role/plan source", "database-backed entitlement lookup"],
  "P11-V2": ["file type allowlist", "file size limit", "pre-storage validation"],
  "P12-V2": ["rate limit or quota guard before provider call", "abuse or idempotency check"],
  "P13-V2": ["generic client error response", "server-side error logging only", "safe error response mapper"],
  "P15-V2": ["server-only boundary", "client reachability guard"],
  "P16-V2": ["Next.js headers()", "hosting-level security header config"],
  "P18-V2": ["same-origin redirect enforcement", "allowlist", "internal-path-only redirect"],
  "P19-V2": ["parameterized query", "query builder", "allowlisted dynamic SQL segment"],
  "P21-V2": [
    "signed user-bound install state",
    "same-origin or CSRF guard",
    "ownership-before-action check",
    "safe DTO mapper",
    "uploaded-file-only API scan",
    "timing-safe admin verifier",
  ],
};

type RuleExplanation = {
  title: string;
  riskySource?: string;
  dangerousSink?: string;
  missingControl: string;
  whyItMatters: string;
  whatCouldHappen: string;
  fix: string;
  fixSteps: string[];
  whatNotToDo: string[];
  verificationSteps: string[];
  strongEvidence?: string;
  missingEvidence?: string;
};

const RULE_EXPLANATIONS: Record<string, RuleExplanation> = {
  "P03-V2": {
    title: "Runtime environment file may be committed without gitignore protection",
    riskySource: "runtime .env file contents",
    dangerousSink: "git-tracked repository files",
    missingControl: ".gitignore coverage for real runtime env files",
    whyItMatters:
      "Runtime env files often contain live secrets. Templates such as .env.example can be committed when they contain placeholders, but real .env, .env.local, and deployment env files should normally be ignored.",
    whatCouldHappen:
      "A live credential can be committed, pushed, cached in CI, and remain recoverable from git history even after the file is removed.",
    fix: "Ignore real runtime env files while keeping safe templates.",
    fixSteps: [
      "Add `.env`, `.env.*`, and `.env.local` style runtime files to `.gitignore` unless the project has a documented safe exception.",
      "Keep `.env.example` or `.env.template` committed only with placeholder values.",
      "If a real env file was committed, rotate the exposed credentials and inspect git history.",
    ],
    whatNotToDo: [
      "Do not commit real secrets in an example file.",
      "Do not assume deleting the latest file removes secrets from git history.",
    ],
    verificationSteps: [
      "Run `git check-ignore` against runtime env files.",
      "Confirm env templates contain placeholders, not live credentials.",
    ],
  },
  "P04-V2": {
    title: "Private route appears reachable without a server-side auth guard",
    riskySource: "unauthenticated request to a private-looking route",
    dangerousSink: "private page, API route, or server-side data load",
    missingControl: "server-side auth guard, middleware coverage, layout guard, wrapper, or matcher",
    whyItMatters:
      "Routes that load private data or perform account-specific actions must reject unauthenticated requests before data access.",
    whatCouldHappen:
      "An unauthenticated visitor may read private data or trigger behavior intended only for signed-in users.",
    fix: "Add a server-side auth guard before private data access.",
    fixSteps: [
      "Add `auth()`, `getServerSession`, `currentUser`, `requireAuth`, or the project’s trusted server auth helper at the start of the route/page/action.",
      "Return 401/403 or redirect before any database or provider call.",
      "If relying on middleware, ensure the matcher covers this exact route family.",
    ],
    whatNotToDo: [
      "Do not rely only on hidden navigation or client-side redirects.",
      "Do not fetch private data before checking auth.",
    ],
    verificationSteps: [
      "Request the route without a session and confirm it is denied before data access.",
      "Request as an authenticated user and confirm the intended behavior still works.",
    ],
  },
  "P06-V2": {
    title: "Object access uses a request-controlled identifier without ownership scope",
    riskySource: "request parameter, body, form, or query object ID",
    dangerousSink: "database or service-layer object read/write",
    missingControl: "trusted user, owner, tenant, organization, account, or workspace predicate",
    whyItMatters:
      "Authentication alone proves who is calling, not whether that caller owns the requested object.",
    whatCouldHappen:
      "A user may read, update, or delete another user’s or tenant’s object by changing an ID.",
    fix: "Scope the object lookup by trusted ownership context.",
    fixSteps: [
      "Load the authenticated user or trusted tenant/workspace context on the server.",
      "Combine the request ID with `userId`, `ownerId`, `tenantId`, `organizationId`, `workspaceId`, or equivalent trusted scope in the query.",
      "Fail closed with 403 or 404 when the scoped lookup finds no object.",
    ],
    whatNotToDo: [
      "Do not trust `ownerId` or `tenantId` from the client body.",
      "Do not check only that the object exists.",
    ],
    verificationSteps: [
      "Seed two users or tenants and prove one cannot access the other’s object.",
      "Confirm the legitimate owner path still succeeds.",
    ],
  },
  "P07-V2": {
    title: "Untrusted input reaches a side effect before runtime validation",
    riskySource: "request body, params, search params, form data, or headers",
    dangerousSink: "database write, provider call, or privileged action",
    missingControl: "schema parsing before unsafe use, with parsed data used at the sink",
    whyItMatters:
      "TypeScript types do not validate runtime requests. Validation after the write or provider call is too late.",
    whatCouldHappen:
      "Malformed or unexpected fields can corrupt data, bypass assumptions, or trigger unsafe provider behavior.",
    fix: "Parse and validate input before side effects, then use only parsed values.",
    fixSteps: [
      "Define a strict schema for the accepted request shape.",
      "Call `parse` or `safeParse` before any write/provider call.",
      "Map only parsed, allowlisted fields into the side effect.",
    ],
    whatNotToDo: [
      "Do not validate after writing.",
      "Do not validate but still pass the original body to the sink.",
    ],
    verificationSteps: [
      "Send wrong types, missing fields, extra fields, and oversized values.",
      "Confirm invalid input returns 400/422 before the side effect runs.",
    ],
  },
  "P09-V2": {
    title: "Webhook processing appears to run before provider signature verification",
    riskySource: "unauthenticated provider webhook request",
    dangerousSink: "webhook business logic or database mutation",
    missingControl: "raw-body signature verification before processing",
    whyItMatters:
      "Webhooks normally do not use user login auth, but they must prove the provider sent the event.",
    whatCouldHappen:
      "An attacker may forge events such as payments, account updates, or provisioning callbacks.",
    fix: "Verify the provider signature with the raw body before processing the payload.",
    fixSteps: [
      "Use provider verification such as Stripe `constructEvent`, GitHub `x-hub-signature-256`, Clerk/Svix verification, Supabase signature checks, or Lemon Squeezy signing.",
      "Verify against the raw request body before JSON parsing side effects.",
      "Return an error immediately when verification fails.",
    ],
    whatNotToDo: [
      "Do not verify webhook signatures after processing the payload.",
      "Do not replace webhook signature verification with user session auth.",
    ],
    verificationSteps: [
      "Send a webhook with an invalid signature and confirm no side effects occur.",
      "Send a valid signed fixture and confirm processing still works.",
    ],
  },
  "P10-V2": {
    title: "Client-controlled role, plan, or entitlement affects a trusted decision",
    riskySource: "request body, form data, query string, or client-controlled entitlement field",
    dangerousSink: "authorization, checkout, subscription, role, or plan decision",
    missingControl: "trusted server-side role, plan, subscription, or entitlement lookup",
    whyItMatters:
      "Client input can be edited by the user, so it cannot be the source of truth for authorization, billing, or entitlement decisions.",
    whatCouldHappen:
      "A user may grant themselves admin/pro access, select an unintended price, or trigger behavior tied to a forged plan or role.",
    fix: "Derive role, plan, price, and entitlement from trusted server-side state.",
    fixSteps: [
      "Authenticate the user on the server.",
      "Load role, plan, price, subscription, or entitlement from the database, trusted session claims, or server configuration.",
      "Ignore or reject client-supplied privilege fields such as `role`, `plan`, `priceId`, `isAdmin`, or `subscription` for access decisions.",
    ],
    whatNotToDo: [
      "Do not validate a client-supplied role or plan and then trust it.",
      "Do not move the decision to client-side UI checks.",
    ],
    verificationSteps: [
      "Send forged role/plan/price fields as a normal user and confirm they are ignored or rejected.",
      "Confirm legitimate trusted server-side entitlements still work.",
    ],
  },
  "P11-V2": {
    title: "File upload lacks complete pre-storage safety controls",
    riskySource: "uploaded file stream, multipart body, or file metadata",
    dangerousSink: "storage write, filesystem path, or public object store",
    missingControl: "size, type, extension, path, storage, and permission checks before accepting the upload",
    whyItMatters:
      "Uploads need multiple controls because MIME type, extension, filename, and path can all be attacker-influenced.",
    whatCouldHappen:
      "Attackers may upload oversized files, executable content, path-traversal names, or public files with unsafe permissions.",
    fix: "Apply minimum safe upload controls before storage.",
    fixSteps: [
      "Enforce maximum size before or during streaming.",
      "Allowlist MIME type and extension and verify content where practical.",
      "Generate server-side filenames and storage paths; never trust client paths.",
      "Store with least-privilege permissions and scan/process before public exposure.",
    ],
    whatNotToDo: [
      "Do not trust MIME type or extension alone.",
      "Do not store files before validation and then reject afterward.",
    ],
    verificationSteps: [
      "Test oversized, wrong-extension, wrong-MIME, and path-traversal filenames.",
      "Confirm rejected uploads do not remain in storage.",
    ],
  },
  "P12-V2": {
    title: "Expensive provider action can run before rate-limit or quota checks",
    riskySource: "public or reachable request path",
    dangerousSink: "AI, payment, email, scraping, upload, or other expensive provider call",
    missingControl: "pre-call auth, rate limit, quota, idempotency, or abuse guard",
    whyItMatters:
      "Abuse controls only reduce cost and provider abuse when they run before the expensive action.",
    whatCouldHappen:
      "Attackers or buggy clients may run up provider costs, exhaust quotas, or create duplicate payment/provider side effects.",
    fix: "Move rate-limit, quota, auth, or idempotency checks before the expensive call.",
    fixSteps: [
      "Identify the expensive provider call and every route/action that can reach it.",
      "Add pre-call auth, rate limit, quota, idempotency, or abuse checks.",
      "Key limits by authenticated user when available and by IP/fingerprint for anonymous routes.",
      "Mock the provider in tests and assert blocked requests do not call it.",
    ],
    whatNotToDo: [
      "Do not add a rate limiter after the expensive AI/payment/provider call.",
      "Do not rely only on client-side throttling.",
    ],
    verificationSteps: [
      "Send repeated requests and confirm blocked requests return before the provider mock is called.",
      "Confirm legitimate requests still pass within quota.",
    ],
  },
  "P13-V2": {
    title: "Raw error details are returned to the client",
    riskySource: "caught error object, error.message, or error.stack",
    dangerousSink: "JSON or Response body returned to the client",
    missingControl: "generic client error response with detailed logging kept server-side",
    whyItMatters:
      "Raw errors often include database messages, provider responses, stack traces, file paths, and implementation details that help attackers map private internals.",
    whatCouldHappen:
      "A user may receive sensitive stack frames, SQL or provider errors, internal paths, report identifiers, or other implementation details that should stay server-side.",
    fix: "Return a generic client error and log the real exception server-side.",
    fixSteps: [
      "Keep `console.error`, `logger.error`, or the project logger on the server, but do not put the caught error object, `error.message`, or `error.stack` in the client response.",
      "Return a stable generic message such as `Internal server error` or `Something went wrong` with the right status code.",
      "If clients need an error code, return an allowlisted public code rather than raw exception text.",
    ],
    whatNotToDo: [
      "Do not return `error`, `err`, `error.message`, or `error.stack` in API JSON.",
      "Do not silence logging; move detailed error data to server logs only.",
    ],
    verificationSteps: [
      "Trigger the catch path and confirm the response contains only a generic message or public error code.",
      "Confirm the server log still receives the detailed exception for debugging.",
    ],
  },
  "P16-V2": {
    title: "Security headers need deployment/configuration review",
    dangerousSink: "browser response headers",
    missingControl: "visible Next.js, hosting, CDN, or reverse-proxy security header configuration",
    whyItMatters:
      "Headers such as X-Frame-Options, X-Content-Type-Options, Referrer-Policy, and CSP reduce browser-side attack impact.",
    whatCouldHappen:
      "If the deployed site truly lacks these headers, browser hardening may be weaker. Local files alone cannot prove deployed headers are absent.",
    fix: "Verify deployed response headers or add them in Next.js/hosting configuration.",
    fixSteps: [
      "Check deployed headers with curl, browser devtools, or hosting/CDN config.",
      "If missing, add a Next.js `headers()` config or equivalent hosting/CDN rule.",
      "Keep this as a configuration review item unless deployed absence is proven.",
    ],
    whatNotToDo: [
      "Do not treat local config absence as proof of a deployed vulnerability.",
      "Do not add a CSP that breaks assets without testing required sources.",
    ],
    verificationSteps: [
      "Inspect deployed HTTP responses for baseline security headers.",
      "Run app smoke tests after adding headers.",
    ],
    strongEvidence:
      "Local configuration does not show security headers.",
    missingEvidence:
      "Deployment, CDN, reverse-proxy, or platform-level headers may exist outside the repository.",
  },
  "P18-V2": {
    title: "User-controlled redirect target reaches redirect without a safe destination guard",
    riskySource: "query parameter, form field, request body, or route parameter used as a redirect target",
    dangerousSink: "redirect(), NextResponse.redirect(), or Response.redirect()",
    missingControl: "allowlist, internal-only path constraint, same-origin validation, or enum mapping",
    whyItMatters:
      "Redirects controlled by the request can send users to attacker-controlled sites after a trusted app URL.",
    whatCouldHappen:
      "Attackers may build phishing links that appear to start on the real application and then redirect victims elsewhere.",
    fix: "Constrain redirects to known-safe destinations.",
    fixSteps: [
      "Map user choices to an enum of internal routes, or validate against an explicit allowlist.",
      "For internal paths, require a single leading slash and reject `//` protocol-relative values.",
      "For absolute URLs, parse with `new URL` and compare exact origin/hostname against trusted values.",
    ],
    whatNotToDo: [
      "Do not use `includes(domain)` as a trust check.",
      "Do not use `startsWith(\"/\")` without also rejecting `//evil.com`.",
    ],
    verificationSteps: [
      "Test `next=https://evil.example`, `next=//evil.example`, encoded variants, and a legitimate internal route.",
      "Confirm unsafe values fall back or fail closed.",
    ],
  },
  "P19-V2": {
    title: "User-controlled input reaches raw SQL without parameterization",
    riskySource: "request-controlled value used in a SQL string or raw query",
    dangerousSink: "raw SQL execution, queryRawUnsafe, executeRawUnsafe, or string-built SQL",
    missingControl: "parameterized query, query builder, prepared statement, or allowlisted dynamic SQL segment",
    whyItMatters:
      "String-built SQL can let request input change query structure, not just query values.",
    whatCouldHappen:
      "Attackers may read or modify data, bypass filters, or damage database integrity.",
    fix: "Use parameterized SQL or a query builder and allowlist dynamic identifiers.",
    fixSteps: [
      "Replace string concatenation or interpolation with bound parameters.",
      "Use a query builder/prepared statement for values.",
      "For dynamic ORDER BY or column names, map request values to a fixed allowlist.",
    ],
    whatNotToDo: [
      "Do not rely on manual escaping.",
      "Do not concatenate sanitized-looking request strings into SQL.",
    ],
    verificationSteps: [
      "Add tests with quotes, comments, boolean conditions, and unexpected ORDER BY values.",
      "Confirm the query shape stays fixed and user input is bound as data.",
    ],
  },
  "P21-V2": {
    title: "SaaS access-control boundary trusts request state or leaks internals",
    riskySource:
      "request-controlled installation ID, project/repository ID, rootPath, cookie-authenticated request, admin secret, or raw record",
    dangerousSink:
      "GitHub installation sync, scan execution, installation token creation, API response, server filesystem scan, or admin/beta action",
    missingControl:
      "signed user-bound state, same-origin/CSRF, ownership-before-action, safe DTO mapping, uploaded-file-only scan input, or timing-safe admin-only verification",
    whyItMatters:
      "These are multi-tenant SaaS boundaries. A logged-in user, browser navigation, repository name, installation id, scan id, or API key does not prove ownership of the target resource.",
    whatCouldHappen:
      "A user may bind another installation, trigger cross-site mutations, run scans against another repository or server path, receive internal report data, or reach beta/admin operations with the wrong credential class.",
    fix: "Move the trust decision to a verified server-side boundary before the sensitive operation or response.",
    fixSteps: [
      "Verify signed GitHub install state with user binding, nonce/expiry/cookie binding, and replay clearing before reading installation_id or syncing repositories.",
      "For cookie-authenticated mutations and state-changing GET routes, enforce same-origin, Sec-Fetch-Site, referer/origin, or CSRF token checks before side effects.",
      "Load the project/repository with the authenticated user or tenant predicate before creating GitHub tokens, checking out code, running scans, saving reports, or returning results.",
      "Map database rows and engine results through safe DTO allowlists before returning JSON.",
      "For public API-key scan endpoints, accept uploaded file content or sanitized archives only; ignore or reject client-supplied server rootPath.",
      "Use a centralized admin verifier with timing-safe comparison and explicit admin-only authorization for admin/beta flows.",
    ],
    whatNotToDo: [
      "Do not trust installation_id, projectId, repositoryId, owner/repo, scanId, reportId, or rootPath just because the caller is authenticated.",
      "Do not hide admin URLs or buttons and call that authorization.",
      "Do not return raw database rows, engine internals, terminal reports, server build markers, token material, or filesystem paths to ordinary clients.",
    ],
    verificationSteps: [
      "Add regression tests where user A changes IDs or installation values and receives 404/403 before any token, scan, sync, or mutation runs.",
      "Send cross-origin cookie-authenticated mutation requests and confirm they fail before side effects.",
      "Call API-key scan endpoints with project.rootPath/rootPath and confirm server filesystem paths are rejected.",
      "Confirm admin/beta endpoints deny normal API-key or bearer callers and accept only the trusted admin verifier.",
    ],
  },
};

export function describeAuditFindingForUsers(
  finding: PresentationInput,
): AuditFindingPresentation {
  const findingStatus = classifyAuditFindingStatus(finding);
  const scoreImpact = scoreImpactForStatus(finding, findingStatus);
  const userFacingGroup = groupForStatus(findingStatus);
  const evidenceComplete = findingStatus === CONFIRMED_TEXT;
  const safePatternsChecked = safePatternsFor(finding);
  const safePatternsFound =
    findingStatus === SUPPRESSED_TEXT
      ? ["A safe pattern was found, so the finding is suppressed."]
      : ["None found in the local evidence Procli evaluated."];
  const explanation = explanationFor(finding);

  return {
    findingStatus,
    scoreImpact,
    userFacingGroup,
    evidenceComplete,
    safePatternsChecked,
    safePatternsFound,
    title: explanationTitle(finding, explanation),
    riskySource: explanation.riskySource,
    dangerousSink: explanation.dangerousSink,
    missingControl: explanation.missingControl,
    whatProcliFound: whatProcliFound(finding, findingStatus, explanation),
    whyItMatters: explanation.whyItMatters,
    whyProcliBelievesThisIsReal: whyBelievesReal(finding, findingStatus),
    whyThisIsOnlyReview: whyOnlyReview(finding, findingStatus),
    whatCouldHappen: explanation.whatCouldHappen,
    fix: explanation.fix,
    fixSteps: explanation.fixSteps,
    whatNotToDo: explanation.whatNotToDo,
    aiFixInstruction: aiFixInstruction(finding, explanation),
    verificationSteps: explanation.verificationSteps,
    strongEvidence: strongEvidence(finding, findingStatus, explanation),
    missingEvidence: missingEvidence(finding, findingStatus, explanation),
  };
}

/**
 * True when a finding is worth showing to the user as a finding. Findings that
 * calibrate to the suppressed/unproven bucket (low confidence or weak evidence)
 * are excluded from user-facing surfaces while remaining in the full result for
 * scoring and regression gates.
 */
export function isUserVisibleAuditFinding(finding: PresentationInput): boolean {
  return (
    groupForStatus(classifyAuditFindingStatus(finding)) !==
    "suppressed_safe_patterns"
  );
}

// Authorization-family patterns that all point a user at the same fix on a
// given route ("enforce server-side authorization here"). When several fire on
// one file the user perceives many findings for one problem, so we surface only
// the single most-specific/actionable one. Ordered most-specific first.
// IDOR (P06, object ownership) and write-validation (P07) are intentionally NOT
// in this family — they are distinct, separately-actionable problems.
const AUTH_FAMILY_PRECEDENCE = [
  "P08-V2", // admin role check missing (most specific authorization)
  "P10-V2", // client-trusted role
  "P05-V2", // server action no auth
  "P04-V2", // private route no auth (general "no auth")
  "P21-V2", // SaaS access-control boundary (broad catch-all)
];

function authFamilyRank(patternId: string): number {
  const index = AUTH_FAMILY_PRECEDENCE.indexOf(patternId);
  return index === -1 ? Number.POSITIVE_INFINITY : index;
}

function isAuthFamilyFinding(finding: { patternId: string }): boolean {
  return AUTH_FAMILY_PRECEDENCE.includes(finding.patternId);
}

const SEVERITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  warning: 2,
  info: 3,
};

const CONFIDENCE_ORDER: Record<string, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function normalizeFindingFile(file: string | undefined): string {
  return String(file ?? "").replace(/\\/g, "/");
}

/**
 * Collapses overlapping authorization-family findings on the same file down to
 * the single most-specific one, so one route stops surfacing four or five
 * findings for what is really a single "add server-side authorization" fix.
 * Non-authorization findings and findings on other files are left untouched,
 * and ordering is otherwise preserved.
 */
export function collapseOverlappingAuditFindings<
  T extends { patternId: string; file?: string; severity?: string; confidence?: string },
>(findings: readonly T[]): T[] {
  const winnerByFile = new Map<string, T>();

  for (const finding of findings) {
    if (!isAuthFamilyFinding(finding)) continue;

    const key = normalizeFindingFile(finding.file);
    const current = winnerByFile.get(key);

    if (!current || authFindingIsMoreSpecific(finding, current)) {
      winnerByFile.set(key, finding);
    }
  }

  return findings.filter((finding) => {
    if (!isAuthFamilyFinding(finding)) return true;
    return winnerByFile.get(normalizeFindingFile(finding.file)) === finding;
  });
}

function authFindingIsMoreSpecific(
  candidate: { patternId: string; severity?: string; confidence?: string },
  current: { patternId: string; severity?: string; confidence?: string },
): boolean {
  const rankDelta =
    authFamilyRank(candidate.patternId) - authFamilyRank(current.patternId);
  if (rankDelta !== 0) return rankDelta < 0;

  const severityDelta =
    (SEVERITY_ORDER[candidate.severity ?? ""] ?? 9) -
    (SEVERITY_ORDER[current.severity ?? ""] ?? 9);
  if (severityDelta !== 0) return severityDelta < 0;

  const confidenceDelta =
    (CONFIDENCE_ORDER[candidate.confidence ?? ""] ?? 9) -
    (CONFIDENCE_ORDER[current.confidence ?? ""] ?? 9);
  return confidenceDelta < 0;
}

/**
 * The findings to show a user: the confidence floor (drop unproven guesses)
 * plus authorization-family de-confliction. The full detection list is kept
 * elsewhere for scoring and regression gates; this is display-only.
 */
export function selectUserFacingAuditFindings<
  T extends PresentationInput & { file?: string },
>(findings: readonly T[]): T[] {
  return collapseOverlappingAuditFindings(
    findings.filter((finding) => isUserVisibleAuditFinding(finding)),
  );
}

export function summarizeAuditFindingPresentations(
  findings: readonly PresentationInput[],
): Record<AuditFindingStatus, number> {
  return findings.reduce(
    (summary, finding) => {
      summary[describeAuditFindingForUsers(finding).findingStatus] += 1;
      return summary;
    },
    {
      CONFIRMED: 0,
      LIKELY: 0,
      REVIEW: 0,
      UNPROVEN: 0,
      SUPPRESSED: 0,
    } satisfies Record<AuditFindingStatus, number>,
  );
}

function classifyAuditFindingStatus(
  finding: PresentationInput,
): AuditFindingStatus {
  if (finding.status === "not_found") return SUPPRESSED_TEXT;
  if (finding.status === "low_confidence" || finding.confidence === "low") {
    return UNPROVEN_TEXT;
  }

  if (finding.patternId === "P16-V2") {
    return "REVIEW";
  }

  // Recompute an effective confidence from evidence strength so findings that
  // rest only on weak textual signals (a name, a route path, "looks private")
  // or explicit analysis uncertainty are demoted before they reach the user.
  const effectiveConfidence = deriveDisplayConfidence({
    confidence: finding.confidence,
    status: finding.status,
    evidence: finding.note ?? "",
  });

  if (effectiveConfidence === "low") {
    return UNPROVEN_TEXT;
  }

  const highImpact =
    finding.severity === "critical" || finding.severity === "high";

  if (finding.status === "found" && effectiveConfidence === "high" && highImpact) {
    return CONFIRMED_TEXT;
  }

  if (finding.status === "found" && highImpact) {
    return "LIKELY";
  }

  if (finding.status === "found" && effectiveConfidence === "high") {
    return "LIKELY";
  }

  return "REVIEW";
}

function scoreImpactForStatus(
  finding: PresentationInput,
  status: AuditFindingStatus,
): AuditScoreImpact {
  if (status === CONFIRMED_TEXT) return "STRONG";
  if (status === "LIKELY") return "MODERATE";
  if (status === SUPPRESSED_TEXT) return "NONE";
  if (finding.severity === "info") return "NONE";
  return "LIGHT";
}

function groupForStatus(status: AuditFindingStatus): AuditUserFacingGroup {
  if (status === CONFIRMED_TEXT) return "confirmed_issues";
  if (status === "LIKELY") return "likely_issues";
  // UNPROVEN findings are the engine's unproven guesses (low confidence or
  // weak evidence). Treat them like suppressed safe patterns so they are not
  // shown to the user as findings, while remaining available in the full
  // in-process result for scoring and regression gates.
  if (status === SUPPRESSED_TEXT || status === UNPROVEN_TEXT) {
    return "suppressed_safe_patterns";
  }
  return "review_items";
}

function safePatternsFor(finding: PresentationInput): string[] {
  return (
    SAFE_PATTERNS_BY_PATTERN[finding.patternId] ?? [
      "known safe implementation pattern for this audit rule",
    ]
  );
}

function explanationFor(finding: PresentationInput): RuleExplanation {
  if (finding.patternId === "P21-V2") {
    return specializeP21Explanation(finding, RULE_EXPLANATIONS["P21-V2"]);
  }

  return (
    RULE_EXPLANATIONS[finding.patternId] ?? {
      title: finding.title ?? finding.patternName ?? "Security finding",
      riskySource: "untrusted or security-sensitive input",
      dangerousSink: "security-sensitive action",
      missingControl: "expected security control",
      whyItMatters:
        "This pattern can weaken the server-side security boundary if the surrounding controls are missing.",
      whatCouldHappen:
        "An attacker may be able to abuse the affected path depending on runtime reachability and business logic.",
      fix: finding.whatToDo ?? "Add the missing security control.",
      fixSteps: [
        finding.whatToDo ?? "Add the missing security control at the affected boundary.",
        "Add a regression test that fails before the fix and passes afterward.",
      ],
      whatNotToDo: [
        "Do not suppress the finding without fixing the root cause.",
        "Do not weaken existing security controls to make the finding disappear.",
      ],
      verificationSteps: [
        "Run the relevant tests.",
        "Confirm the risky path is no longer present.",
      ],
    }
  );
}

function specializeP21Explanation(
  finding: PresentationInput,
  base: RuleExplanation,
): RuleExplanation {
  const evidence = [
    finding.title,
    finding.note,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (evidence.includes("installation callback reads installation_id")) {
    return {
      ...base,
      title: "GitHub installation callback trusts installation_id before signed state",
      riskySource: "GitHub callback query/body `installation_id`",
      dangerousSink: "repository listing, installation binding, or repository sync",
      missingControl: "signed user-bound GitHub install state verified before trusting installation_id",
      fix: "Verify signed, user-bound GitHub install state before using installation_id.",
      fixSteps: [
        "Verify HMAC-signed GitHub install state with the authenticated user id before reading or using `installation_id`.",
        "Reject missing, tampered, expired, or user-mismatched state before listing repositories or binding the installation.",
        "Bind state to a cookie nonce or equivalent one-time value and clear it after a successful or denied callback.",
      ],
      verificationSteps: [
        "Call the callback with a forged installation_id and missing/tampered state and confirm no repository sync or binding occurs.",
        "Call the callback with valid signed user-bound state and confirm the legitimate install flow still works.",
      ],
    };
  }

  if (evidence.includes("replay")) {
    return {
      ...base,
      title: "GitHub install state lacks visible replay protection",
      riskySource: "GitHub callback `state` value",
      dangerousSink: "installation binding or repository sync after state verification",
      missingControl: "state expiry, nonce, cookie binding, and state clearing after use",
      fix: "Make GitHub install state one-time and time-limited.",
      fixSteps: [
        "Bind the signed state to a nonce or state cookie, include an expiry, and reject expired or mismatched state.",
        "Consume or clear the state cookie after success and after denial so the same callback state cannot be replayed.",
        "Add a regression test that reuses a previously accepted state value and confirms the second request is denied.",
      ],
    };
  }

  if (evidence.includes("get github installation route")) {
    return {
      ...base,
      title: "State-changing GitHub GET route lacks same-origin/CSRF guard",
      riskySource: "browser-triggerable GET request with user cookies",
      dangerousSink: "repository sync or installation binding side effect",
      missingControl: "same-origin or CSRF verification before the GET side effect",
      fix: "Enforce same-origin/CSRF before a browser GET can sync or bind installation data.",
      fixSteps: [
        "Add the project same-origin, Sec-Fetch-Site, origin/referer, or CSRF helper at the top of the GET handler before repository sync or binding.",
        "Return a safe 403 response before side effects when the request is cross-site.",
        "Keep signed GitHub install-state verification before trusting `installation_id`.",
      ],
    };
  }

  if (evidence.includes("cookie/session-authenticated mutation")) {
    return {
      ...base,
      title: "Cookie-authenticated mutation lacks same-origin/CSRF guard",
      riskySource: "cookie/session-authenticated POST, PUT, PATCH, or DELETE request",
      dangerousSink: "project mutation, scan execution, API key change, or GitHub sync",
      missingControl: "same-origin or CSRF verification before mutation",
      fix: "Verify same-origin or CSRF before cookie-authenticated mutations run.",
      fixSteps: [
        "Run the project same-origin, Sec-Fetch-Site, origin/referer, or CSRF helper before reading mutation input or performing side effects.",
        "Return 403 before database writes, provider calls, scans, API-key changes, or GitHub sync when the request is cross-site.",
        "Do not apply this browser-cookie guard to API-key-only endpoints unless those endpoints also accept browser cookies.",
      ],
    };
  }

  if (evidence.includes("raw database row") || evidence.includes("internal database")) {
    return {
      ...base,
      title: "API response returns raw tenant or engine internals",
      riskySource: "raw database row, selected tenant/install fields, or raw engine result",
      dangerousSink: "API JSON returned to the client",
      missingControl: "explicit safe DTO or allowlist mapper before response",
      fix: "Map raw records and engine results to a safe public DTO before returning JSON.",
      fixSteps: [
        "Replace raw row or raw engine-result responses with an explicit safe DTO mapper such as `toSafeProject`, `toSafeScan`, or `toPublicReport`.",
        "Allowlist only client-needed fields and omit `user_id`, `installation_id`, tokens, `serverBuild`, `terminalReport`, internal paths, and raw report internals.",
        "Add a regression test that asserts the response does not contain tenant ids, installation internals, token material, build markers, or terminal reports.",
      ],
    };
  }

  if (evidence.includes("before a visible ownership")) {
    return {
      ...base,
      title: "Sensitive action runs before ownership is proven",
      riskySource: "request-controlled project, repository, installation, scan, or report identifier",
      dangerousSink: "GitHub token creation, repository sync, checkout, scan execution, mutation, or result return",
      missingControl: "ownership or tenant-scoped lookup before the sensitive action",
      fix: "Move the ownership check before token creation, sync, scan execution, mutation, or response return.",
      fixSteps: [
        "Load the project, repository, scan, report, or installation with the authenticated user/tenant predicate before any token creation, checkout, sync, scan, mutation, or response return.",
        "Use a private-resource 404 or 403 when the scoped lookup does not find a resource.",
        "Add a regression test where user A changes the ID to user B's resource and the sensitive action mock is not called.",
      ],
    };
  }

  if (evidence.includes("rootpath")) {
    return {
      ...base,
      title: "API-key scan accepts client server filesystem path",
      riskySource: "request body `rootPath` or `project.rootPath`",
      dangerousSink: "server-side scan execution",
      missingControl: "uploaded-file-only scan materialization or explicit rootPath rejection",
      fix: "Reject client-supplied server filesystem paths in public API-key scans.",
      fixSteps: [
        "Reject or ignore `rootPath` and `project.rootPath` in public/API-key scan requests before invoking server-side scan execution.",
        "Require uploaded file content, sanitized archives, or sanitized file lists and materialize them into a server-controlled temporary directory.",
        "Add a regression test that sends an absolute `rootPath` and confirms no scan is started.",
      ],
    };
  }

  if (evidence.includes("admin") || evidence.includes("beta")) {
    return {
      ...base,
      title: "Admin or beta flow lacks explicit timing-safe admin authorization",
      riskySource: "admin/beta secret header or generic bearer/API-key credential",
      dangerousSink: "admin-only or onboarding/beta account action",
      missingControl: "centralized timing-safe admin verifier or explicit admin role helper",
      fix: "Use centralized timing-safe admin verification before admin or beta actions.",
      fixSteps: [
        "Replace inline `===` secret checks with `verifyAdminSecret`, `verifyOnboardingAdminSecret`, `timingSafeEqual`, or digest comparison inside a centralized helper.",
        "Require `requireAdmin`, `assertAdmin`, or an equivalent trusted admin role check before admin-only actions.",
        "Ensure normal bearer/API-key credentials cannot call beta/admin creation, deletion, grant, or role-changing flows.",
      ],
    };
  }

  return base;
}

function explanationTitle(
  finding: PresentationInput,
  explanation: RuleExplanation,
): string {
  return explanation.title || finding.title || finding.patternName || finding.patternId;
}

function whatProcliFound(
  finding: PresentationInput,
  status: AuditFindingStatus,
  explanation: RuleExplanation,
): string {
  const location =
    finding.file && finding.line
      ? `${finding.file}:${finding.line}`
      : finding.file ?? "the reported location";
  const base = finding.whatIsWrong || explanation.title;

  if (status === "REVIEW" || status === UNPROVEN_TEXT) {
    return `${base} Procli found this in ${location}, but this status means the local evidence is not a confirmed vulnerability.`;
  }

  return `${base} Procli found this in ${location}.`;
}

function aiFixInstruction(
  finding: PresentationInput,
  explanation: RuleExplanation,
): string {
  const location =
    finding.file && finding.line
      ? `${finding.file}:${finding.line}`
      : finding.file ?? "the reported file";

  if (finding.patternId === "P12-V2") {
    return [
      `Update ${location}.`,
      "Move auth, rate-limit, quota, idempotency, or abuse checks before the expensive provider call.",
      "Key limits by authenticated user when available and by IP/fingerprint for anonymous routes.",
      "Add a provider mock or regression test proving blocked requests return before the provider is called.",
      "Preserve or strengthen existing auth, validation, authorization, rate-limit, and logging controls; do not hide real findings by weakening checks.",
    ].join(" ");
  }

  if (finding.patternId === "P13-V2") {
    return [
      `In ${location}, return a generic client error from the catch block and keep the full error only in server-side logs.`,
      "Do not include the caught error object, `error.message`, or `error.stack` in API JSON or Response bodies.",
      "Add a regression test proving the response contains only a generic message or public error code.",
    ].join(" ");
  }

  if (finding.patternId === "P21-V2") {
    return [
      `In ${location}, ${explanation.fixSteps[0] ?? explanation.fix}`,
      explanation.fixSteps[1],
      "Add a regression test for the denied cross-user, cross-origin, replay, raw-response, rootPath, or non-admin path that triggered this finding.",
    ]
      .filter(Boolean)
      .join(" ");
  }

  return [
    `Update ${location}.`,
    explanation.fixSteps[0] ?? explanation.fix,
    "Preserve or strengthen existing auth, validation, authorization, rate-limit, and logging controls; do not hide real findings by weakening checks.",
  ].join(" ");
}

function strongEvidence(
  finding: PresentationInput,
  status: AuditFindingStatus,
  explanation: RuleExplanation,
): string | undefined {
  if (explanation.strongEvidence) return explanation.strongEvidence;
  if (status === "LIKELY") {
    return finding.whatIsWrong || "Procli found a strong local static signal.";
  }
  return undefined;
}

function missingEvidence(
  finding: PresentationInput,
  status: AuditFindingStatus,
  explanation: RuleExplanation,
): string | undefined {
  if (explanation.missingEvidence) return explanation.missingEvidence;
  if (status === "LIKELY") {
    return "One part of the complete evidence contract is missing, such as full reachability, deployment context, or all surrounding controls.";
  }
  if (status === "REVIEW" || status === UNPROVEN_TEXT) {
    return "Deployment, runtime reachability, business context, or surrounding controls could not be proven from local files alone.";
  }
  return undefined;
}

function whyBelievesReal(
  finding: PresentationInput,
  status: AuditFindingStatus,
): string {
  if (status === CONFIRMED_TEXT) {
    return [
      finding.whatIsWrong,
      finding.whyThisHappened,
      `Procli found complete local evidence and did not find the expected safe controls: ${safePatternsFor(finding).join(", ")}.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  if (status === "LIKELY") {
    return [
      finding.whatIsWrong ?? "Procli found a security-sensitive local signal.",
      "The local evidence is strong enough to prioritize, but one part of the full evidence contract is incomplete. Verify reachability and surrounding controls before treating it as confirmed.",
    ].join(" ");
  }

  if (status === SUPPRESSED_TEXT) {
    return "Procli found a safe pattern, so the issue is not shown as an active finding.";
  }

  return "Procli found a local signal worth reviewing, but static files alone do not prove an exploitable deployed vulnerability.";
}

function whyOnlyReview(
  finding: PresentationInput,
  status: AuditFindingStatus,
): string | undefined {
  if (status !== "REVIEW" && status !== UNPROVEN_TEXT) {
    return undefined;
  }

  if (finding.patternId === "P16-V2") {
    return "This is a configuration review item, not a confirmed vulnerability. Security headers can be added by Next.js, hosting, CDN, or reverse-proxy configuration. Local files did not prove the deployed response is missing them, so the score impact is light.";
  }

  if (status === UNPROVEN_TEXT) {
    return "The detector reported low-confidence or incomplete evidence. Verify the route, runtime context, and surrounding controls before treating it as a vulnerability.";
  }

  return "The evidence is useful for review, but Procli cannot prove from local files alone that this is reachable, exploitable, or missing all runtime controls.";
}
