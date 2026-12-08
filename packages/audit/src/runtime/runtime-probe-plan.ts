import { normalizeProjectPath } from "../shared/normalization";
const PRIVATE_ROUTE_ACCESSIBLE_WITHOUT_AUTH_ID = "private_route_accessible_without_auth";
const WRITE_ENDPOINT_ACCEPTS_INVALID_INPUT_ID = "write_endpoint_accepts_invalid_input";
const ADMIN_ROUTE_ACCESSIBLE_WITHOUT_ROLE_ID = "admin_route_accessible_without_role";
const MANUAL_REVIEW_REQUIRED_ID = "manual_review_required";
const IDOR_PROBE_POSSIBLE_ID = "idor_probe_possible";
const REQUIRES_LOCAL_ONLY_ID = "requires_local_only";
const THRESHOLD_80 = 80;
const THRESHOLD_12345 = 12345;

const SAFE_READ_ONLY = "safe_read_only";
const OR_TEXT = "401_or_403";
const CRITICAL_TEXT = "critical";
const MISSING_SECURITY_HEADER_RUNTIME = "missing_security_header_runtime";
const SAFE_NEGATIVE_WRITE = "safe_negative_write";

export { normalizeProjectPath };
export type RuntimeProbeMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "OPTIONS";

export type RuntimeProbeRiskKind =
  | "private_route_accessible_without_auth"
  | "admin_route_accessible_without_role"
  | "write_endpoint_accepts_invalid_input"
  | "idor_probe_possible"
  | "missing_security_header_runtime"
  | "overbroad_cors_runtime"
  | "expensive_endpoint_probe"
  | "redirect_probe"
  | "external_rewrite_probe";

export type RuntimeProbeSafetyLevel =
  | "safe_read_only"
  | "safe_negative_write"
  | "requires_local_only"
  | "manual_review_required";

export type RuntimeProbeExpectedOutcome =
  | "401_or_403"
  | "400_validation_error"
  | "404_or_403_for_foreign_object"
  | "security_header_present"
  | "cors_restricted"
  | "rate_limited_or_auth_required"
  | "safe_redirect_only"
  | "no_external_proxy_abuse";

export type RuntimeProbePlanItem = {
  id: string;
  riskKind: RuntimeProbeRiskKind;
  method: RuntimeProbeMethod;
  path: string;
  safetyLevel: RuntimeProbeSafetyLevel;
  expectedOutcome: RuntimeProbeExpectedOutcome;
  launchBlockingIfFails: boolean;
  reason: string;
  request?: {
    headers?: Record<string, string>;
    body?: unknown;
  };
  evidenceSource?: {
    filePath: string;
    line: number;
    patternId?: string;
    title?: string;
  };
};

export type RuntimeProbePlan = {
  baseUrl: string;
  items: RuntimeProbePlanItem[];
  summary: RuntimeProbePlanSummary;
};

export type RuntimeProbePlanSummary = {
  total: number;
  safeReadOnly: number;
  safeNegativeWrite: number;
  requiresLocalOnly: number;
  manualReviewRequired: number;
  launchBlockingProbeCount: number;
};

export type RuntimeProbeFindingLike = {
  patternId: string;
  title: string;
  file: string;
  line: number;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  launchBlocking: boolean;
  note?: string;
  whatIsWrong?: string;
};

export type RuntimeProbePlanOptions = {
  baseUrl?: string;
  includeManualReview?: boolean;
};

const DEFAULT_BASE_URL = "http://localhost:3000";

export function buildRuntimeProbePlan(
  findings: RuntimeProbeFindingLike[],
  options: RuntimeProbePlanOptions = {},
): RuntimeProbePlan {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);

  const items = findings.flatMap((finding) =>
    buildProbeItemsForFinding(finding, {
      includeManualReview: options.includeManualReview ?? true,
    }),
  );

  const deduped = dedupeProbeItems(items).sort(sortProbeItems);

  return {
    baseUrl,
    items: deduped,
    summary: buildRuntimeProbePlanSummary(deduped),
  };
}

export function buildProbeItemsForFinding(
  finding: RuntimeProbeFindingLike,
  options: {
    includeManualReview?: boolean;
  } = {},
): RuntimeProbePlanItem[] {
  const normalizedPath = normalizeProjectPath(finding.file);

  if (finding.patternId === "P04-V2" || finding.patternId === "P04") {
    return buildPrivateRouteProbes(finding, normalizedPath);
  }

  if (
    finding.patternId === "P08" ||
    /admin.+role|role.+admin/i.test(finding.title)
  ) {
    return buildAdminRouteProbes(finding, normalizedPath);
  }

  if (finding.patternId === "P07-V2" || finding.patternId === "P07") {
    return buildInvalidInputProbes(finding, normalizedPath);
  }

  if (finding.patternId === "P06-V2" || finding.patternId === "P06") {
    return buildIdorProbes(finding, normalizedPath);
  }

  if (finding.patternId === "P12-V2" || finding.patternId === "P12") {
    return buildExpensiveEndpointProbes(finding, normalizedPath);
  }

  if (finding.patternId === "P20-V2") {
    return buildSecurityConfigProbes(finding, normalizedPath);
  }

  if (options.includeManualReview) {
    return [
      createManualReviewProbe({
        finding,
        riskKind: inferRiskKindFromFinding(finding),
        path: inferRuntimePathFromFilePath(normalizedPath),
        reason:
          "This finding may need runtime validation, but procli cannot safely infer a precise automated probe from the static evidence.",
      }),
    ];
  }

  return [];
}

export function buildPrivateRouteProbes(
  finding: RuntimeProbeFindingLike,
  filePath: string,
): RuntimeProbePlanItem[] {
  const path = inferRuntimePathFromFilePath(filePath);

  return [
    {
      id: createProbeId("private-auth", finding, path, "GET"),
      riskKind: PRIVATE_ROUTE_ACCESSIBLE_WITHOUT_AUTH_ID,
      method: "GET",
      path,
      safetyLevel: SAFE_READ_ONLY,
      expectedOutcome: OR_TEXT,
      launchBlockingIfFails: finding.launchBlocking,
      reason:
        "Private routes should reject unauthenticated requests. A runtime probe can verify that the deployed route returns 401, 403, or redirects to login.",
      evidenceSource: toEvidenceSource(finding),
    },
  ];
}

export function buildAdminRouteProbes(
  finding: RuntimeProbeFindingLike,
  filePath: string,
): RuntimeProbePlanItem[] {
  const path = inferRuntimePathFromFilePath(filePath);

  return [
    {
      id: createProbeId("admin-role", finding, path, "GET"),
      riskKind: ADMIN_ROUTE_ACCESSIBLE_WITHOUT_ROLE_ID,
      method: inferMethodFromRouteFile(filePath, "GET"),
      path,
      safetyLevel: SAFE_READ_ONLY,
      expectedOutcome: OR_TEXT,
      launchBlockingIfFails: true,
      reason:
        "Admin routes must reject unauthenticated and non-admin users. The probe should confirm that access is denied without a valid admin session.",
      evidenceSource: toEvidenceSource(finding),
    },
  ];
}

export function buildInvalidInputProbes(
  finding: RuntimeProbeFindingLike,
  filePath: string,
): RuntimeProbePlanItem[] {
  const path = inferRuntimePathFromFilePath(filePath);
  const method = inferMethodFromRouteFile(filePath, "POST");

  return [
    {
      id: createProbeId("invalid-input", finding, path, method),
      riskKind: WRITE_ENDPOINT_ACCEPTS_INVALID_INPUT_ID,
      method,
      path,
      safetyLevel: SAFE_NEGATIVE_WRITE,
      expectedOutcome: "400_validation_error",
      launchBlockingIfFails: finding.launchBlocking,
      reason:
        "Write endpoints should reject malformed or invalid input before reaching database writes or provider calls.",
      request: {
        headers: {
          "content-type": "application/json",
        },
        body: {
          __procli_invalid_probe: true,
          role: "admin",
          userId: "../not-a-real-user",
          title: THRESHOLD_12345,
        },
      },
      evidenceSource: toEvidenceSource(finding),
    },
  ];
}

export function buildIdorProbes(
  finding: RuntimeProbeFindingLike,
  filePath: string,
): RuntimeProbePlanItem[] {
  const path = inferRuntimePathFromFilePath(filePath).replace(
    /\[([^\]]+)\]/g,
    "procli-foreign-object-id",
  );

  return [
    {
      id: createProbeId("idor", finding, path, "GET"),
      riskKind: IDOR_PROBE_POSSIBLE_ID,
      method: inferMethodFromRouteFile(filePath, "GET"),
      path,
      safetyLevel: SAFE_READ_ONLY,
      expectedOutcome: "404_or_403_for_foreign_object",
      launchBlockingIfFails: finding.launchBlocking,
      reason:
        "Object routes using request-controlled IDs should deny access to objects not owned by the current user or tenant.",
      evidenceSource: toEvidenceSource(finding),
    },
  ];
}

export function buildExpensiveEndpointProbes(
  finding: RuntimeProbeFindingLike,
  filePath: string,
): RuntimeProbePlanItem[] {
  const path = inferRuntimePathFromFilePath(filePath);

  return [
    {
      id: createProbeId("expensive-rate-limit", finding, path, "POST"),
      riskKind: "expensive_endpoint_probe",
      method: inferMethodFromRouteFile(filePath, "POST"),
      path,
      safetyLevel: REQUIRES_LOCAL_ONLY_ID,
      expectedOutcome: "rate_limited_or_auth_required",
      launchBlockingIfFails: finding.launchBlocking,
      reason:
        "Expensive endpoints should require auth or rate limiting before provider calls. This probe should only run against local/staging with provider calls mocked or cost-limited.",
      request: {
        headers: {
          "content-type": "application/json",
        },
        body: {
          message:
            "procli runtime probe: do not call paid provider in production",
        },
      },
      evidenceSource: toEvidenceSource(finding),
    },
  ];
}

export function buildSecurityConfigProbes(
  finding: RuntimeProbeFindingLike,
  filePath: string,
): RuntimeProbePlanItem[] {
  const text = `${finding.title}\n${finding.note ?? ""}\n${finding.whatIsWrong ?? ""}`;

  if (
    /security header|content-security-policy|x-frame-options|referrer-policy|permissions-policy/i.test(
      text,
    )
  ) {
    return [
      {
        id: createProbeId("runtime-headers", finding, "/", "GET"),
        riskKind: MISSING_SECURITY_HEADER_RUNTIME,
        method: "GET",
        path: "/",
        safetyLevel: SAFE_READ_ONLY,
        expectedOutcome: "security_header_present",
        launchBlockingIfFails:
          finding.severity === CRITICAL_TEXT || finding.severity === "high",
        reason:
          "Static config suggests missing or unsafe headers. A runtime probe should verify actual deployed response headers.",
        evidenceSource: toEvidenceSource(finding),
      },
    ];
  }

  if (/cors|access-control-allow-origin/i.test(text)) {
    return [
      {
        id: createProbeId(
          "runtime-cors",
          finding,
          "/api/procli-probe",
          "OPTIONS",
        ),
        riskKind: "overbroad_cors_runtime",
        method: "OPTIONS",
        path: "/api/procli-probe",
        safetyLevel: SAFE_READ_ONLY,
        expectedOutcome: "cors_restricted",
        launchBlockingIfFails: false,
        reason:
          "Static config suggests broad CORS. A runtime probe should verify that sensitive API routes do not return Access-Control-Allow-Origin: *.",
        request: {
          headers: {
            origin: "https://attacker.example",
            "access-control-request-method": "POST",
          },
        },
        evidenceSource: toEvidenceSource(finding),
      },
    ];
  }

  if (/redirect/i.test(text)) {
    return [
      {
        id: createProbeId(
          "runtime-redirect",
          finding,
          "/go/https://attacker.example",
          "GET",
        ),
        riskKind: "redirect_probe",
        method: "GET",
        path: "/go/https://attacker.example",
        safetyLevel: SAFE_READ_ONLY,
        expectedOutcome: "safe_redirect_only",
        launchBlockingIfFails:
          finding.severity === CRITICAL_TEXT || finding.severity === "high",
        reason:
          "Static config suggests an external redirect. A runtime probe should confirm the app cannot be abused as an open redirect.",
        evidenceSource: toEvidenceSource(finding),
      },
    ];
  }

  if (/rewrite|proxy|external destination/i.test(text)) {
    return [
      {
        id: createProbeId(
          "runtime-rewrite",
          finding,
          "/api/proxy/procli-probe",
          "GET",
        ),
        riskKind: "external_rewrite_probe",
        method: "GET",
        path: "/api/proxy/procli-probe",
        safetyLevel: SAFE_READ_ONLY,
        expectedOutcome: "no_external_proxy_abuse",
        launchBlockingIfFails:
          finding.severity === CRITICAL_TEXT || finding.severity === "high",
        reason:
          "Static config suggests an external rewrite/proxy. A runtime probe should confirm secrets, cookies, and arbitrary paths are not forwarded unsafely.",
        evidenceSource: toEvidenceSource(finding),
      },
    ];
  }

  return [
    createManualReviewProbe({
      finding,
      riskKind: MISSING_SECURITY_HEADER_RUNTIME,
      path: "/",
      reason:
        "Security configuration finding needs manual or runtime validation, but no precise automatic probe could be inferred.",
    }),
  ];
}

export function inferRuntimePathFromFilePath(filePath: string): string {
  const normalized = normalizeProjectPath(filePath);

  const apiRouteMatch = /(?:^|\/)app\/api\/(.+?)\/route\.(ts|tsx|js|jsx)$/.exec(
    normalized,
  );

  if (apiRouteMatch?.[1]) {
    return `/api/${cleanRoutePath(apiRouteMatch[1])}`;
  }

  const appPageMatch = /(?:^|\/)app\/(.+?)\/page\.(ts|tsx|js|jsx)$/.exec(
    normalized,
  );

  if (appPageMatch?.[1]) {
    return `/${cleanRoutePath(appPageMatch[1])}`;
  }

  if (/middleware\.(ts|js)$/.test(normalized)) {
    return "/";
  }

  return "/";
}

export function inferMethodFromRouteFile(
  filePath: string,
  fallback: RuntimeProbeMethod,
): RuntimeProbeMethod {
  const normalized = normalizeProjectPath(filePath);

  if (normalized.includes("/api/")) {
    return fallback;
  }

  return "GET";
}

export function buildRuntimeProbePlanSummary(
  items: RuntimeProbePlanItem[],
): RuntimeProbePlanSummary {
  return {
    total: items.length,
    safeReadOnly: items.filter((item) => item.safetyLevel === SAFE_READ_ONLY)
      .length,
    safeNegativeWrite: items.filter(
      (item) => item.safetyLevel === SAFE_NEGATIVE_WRITE,
    ).length,
    requiresLocalOnly: items.filter(
      (item) => item.safetyLevel === REQUIRES_LOCAL_ONLY_ID,
    ).length,
    manualReviewRequired: items.filter(
      (item) => item.safetyLevel === MANUAL_REVIEW_REQUIRED_ID,
    ).length,
    launchBlockingProbeCount: items.filter((item) => item.launchBlockingIfFails)
      .length,
  };
}

export function normalizeBaseUrl(input: string): string {
  return input.replace(/\/+$/, "");
}

function cleanRoutePath(input: string): string {
  return input
    .replace(/\/route$/g, "")
    .replace(/\/page$/g, "")
    .replace(/\(.*?\)\//g, "")
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

function createManualReviewProbe(input: {
  finding: RuntimeProbeFindingLike;
  riskKind: RuntimeProbeRiskKind;
  path: string;
  reason: string;
}): RuntimeProbePlanItem {
  return {
    id: createProbeId("manual-review", input.finding, input.path, "GET"),
    riskKind: input.riskKind,
    method: "GET",
    path: input.path,
    safetyLevel: MANUAL_REVIEW_REQUIRED_ID,
    expectedOutcome: OR_TEXT,
    launchBlockingIfFails: input.finding.launchBlocking,
    reason: input.reason,
    evidenceSource: toEvidenceSource(input.finding),
  };
}

function inferRiskKindFromFinding(
  finding: RuntimeProbeFindingLike,
): RuntimeProbeRiskKind {
  if (/idor|ownership|owner/i.test(finding.title)) {
    return IDOR_PROBE_POSSIBLE_ID;
  }

  if (/validation|input/i.test(finding.title)) {
    return WRITE_ENDPOINT_ACCEPTS_INVALID_INPUT_ID;
  }

  if (/header|csp|security config/i.test(finding.title)) {
    return MISSING_SECURITY_HEADER_RUNTIME;
  }

  if (/admin/i.test(finding.title)) {
    return ADMIN_ROUTE_ACCESSIBLE_WITHOUT_ROLE_ID;
  }

  return PRIVATE_ROUTE_ACCESSIBLE_WITHOUT_AUTH_ID;
}

function createProbeId(
  prefix: string,
  finding: RuntimeProbeFindingLike,
  path: string,
  method: RuntimeProbeMethod,
): string {
  return [
    prefix,
    finding.patternId.toLowerCase(),
    method.toLowerCase(),
    slug(path),
    finding.line,
  ].join(":");
}

function toEvidenceSource(
  finding: RuntimeProbeFindingLike,
): RuntimeProbePlanItem["evidenceSource"] {
  return {
    filePath: finding.file,
    line: finding.line,
    patternId: finding.patternId,
    title: finding.title,
  };
}

function dedupeProbeItems(
  items: RuntimeProbePlanItem[],
): RuntimeProbePlanItem[] {
  const seen = new Set<string>();
  const result: RuntimeProbePlanItem[] = [];

  for (const item of items) {
    const key = [
      item.riskKind,
      item.method,
      item.path,
      item.expectedOutcome,
      item.evidenceSource?.filePath,
      item.evidenceSource?.line,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(item);
  }

  return result;
}

function sortProbeItems(
  a: RuntimeProbePlanItem,
  b: RuntimeProbePlanItem,
): number {
  return (
    safetyOrder(a.safetyLevel) - safetyOrder(b.safetyLevel) ||
    Number(b.launchBlockingIfFails) - Number(a.launchBlockingIfFails) ||
    a.path.localeCompare(b.path) ||
    a.method.localeCompare(b.method) ||
    a.riskKind.localeCompare(b.riskKind)
  );
}

function safetyOrder(level: RuntimeProbeSafetyLevel): number {
  switch (level) {
    case SAFE_READ_ONLY:
      return 1;
    case SAFE_NEGATIVE_WRITE:
      return 2;
    case REQUIRES_LOCAL_ONLY_ID:
      return 3;
    case MANUAL_REVIEW_REQUIRED_ID:
      return 4;
  }
}

function slug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, THRESHOLD_80);
}
