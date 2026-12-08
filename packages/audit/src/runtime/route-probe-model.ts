import type {
  RuntimeProbeExpectedOutcome,
  RuntimeProbeMethod,
  RuntimeProbePlan,
  RuntimeProbePlanItem,
  RuntimeProbeRiskKind,
  RuntimeProbeSafetyLevel,
} from "./runtime-probe-plan";

const INCONCLUSIVE_TEXT = "inconclusive";

export type RouteProbeRequest = {
  method: RuntimeProbeMethod;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
};

export type RouteProbeResultStatus =
  | "pass"
  | "fail"
  | "inconclusive"
  | "skipped";

export type RouteProbeResponseLike = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  bodyText?: string;
  redirected?: boolean;
  url?: string;
};

export type RouteProbeResult = {
  probeId: string;
  riskKind: RuntimeProbeRiskKind;
  method: RuntimeProbeMethod;
  path: string;
  safetyLevel: RuntimeProbeSafetyLevel;
  expectedOutcome: RuntimeProbeExpectedOutcome;
  status: RouteProbeResultStatus;
  launchBlocking: boolean;
  actualStatus?: number;
  reason: string;
  evidence: string[];
};

export type RouteProbeRunReport = {
  baseUrl: string;
  results: RouteProbeResult[];
  summary: RouteProbeRunSummary;
};

export type RouteProbeRunSummary = {
  total: number;
  passed: number;
  failed: number;
  inconclusive: number;
  skipped: number;
  launchBlockingFailures: number;
};

export function buildRouteProbeRequest(
  baseUrl: string,
  item: RuntimeProbePlanItem,
): RouteProbeRequest {
  const headers: Record<string, string> = {
    ...(item.request?.headers ?? {}),
  };

  const hasBody = item.request?.body !== undefined;

  if (hasBody && !hasHeader(headers, "content-type")) {
    headers["content-type"] = "application/json";
  }

  return {
    method: item.method,
    url: joinBaseUrlAndPath(baseUrl, item.path),
    headers,
    body: item.request?.body,
  };
}

export function evaluateRouteProbeResponse(
  item: RuntimeProbePlanItem,
  response: RouteProbeResponseLike,
): RouteProbeResult {
  const evaluation = evaluateExpectedOutcome(item, response);

  return {
    probeId: item.id,
    riskKind: item.riskKind,
    method: item.method,
    path: item.path,
    safetyLevel: item.safetyLevel,
    expectedOutcome: item.expectedOutcome,
    status: evaluation.status,
    launchBlocking: item.launchBlockingIfFails && evaluation.status === "fail",
    actualStatus: response.status,
    reason: evaluation.reason,
    evidence: evaluation.evidence,
  };
}

export function evaluateExpectedOutcome(
  item: RuntimeProbePlanItem,
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  switch (item.expectedOutcome) {
    case "401_or_403":
      return evaluate401Or403(response);

    case "400_validation_error":
      return evaluate400ValidationError(response);

    case "404_or_403_for_foreign_object":
      return evaluate404Or403ForForeignObject(response);

    case "security_header_present":
      return evaluateSecurityHeadersPresent(response);

    case "cors_restricted":
      return evaluateCorsRestricted(response);

    case "rate_limited_or_auth_required":
      return evaluateRateLimitedOrAuthRequired(response);

    case "safe_redirect_only":
      return evaluateSafeRedirectOnly(response);

    case "no_external_proxy_abuse":
      return evaluateNoExternalProxyAbuse(response);
  }
}

export function createSkippedProbeResult(
  item: RuntimeProbePlanItem,
  reason: string,
): RouteProbeResult {
  return {
    probeId: item.id,
    riskKind: item.riskKind,
    method: item.method,
    path: item.path,
    safetyLevel: item.safetyLevel,
    expectedOutcome: item.expectedOutcome,
    status: "skipped",
    launchBlocking: false,
    reason,
    evidence: [],
  };
}

export function buildRouteProbeRunReport(input: {
  plan: RuntimeProbePlan;
  results: RouteProbeResult[];
}): RouteProbeRunReport {
  const results = [...input.results].sort(sortProbeResults);

  return {
    baseUrl: input.plan.baseUrl,
    results,
    summary: buildRouteProbeRunSummary(results),
  };
}

export function buildRouteProbeRunSummary(
  results: RouteProbeResult[],
): RouteProbeRunSummary {
  return {
    total: results.length,
    passed: results.filter((result) => result.status === "pass").length,
    failed: results.filter((result) => result.status === "fail").length,
    inconclusive: results.filter((result) => result.status === INCONCLUSIVE_TEXT)
      .length,
    skipped: results.filter((result) => result.status === "skipped").length,
    launchBlockingFailures: results.filter((result) => result.launchBlocking)
      .length,
  };
}

export function shouldSkipProbeInProduction(
  item: RuntimeProbePlanItem,
  baseUrl: string,
): boolean {
  const normalizedBaseUrl = baseUrl.toLowerCase();

  if (item.safetyLevel === "manual_review_required") {
    return true;
  }

  if (item.safetyLevel !== "requires_local_only") {
    return false;
  }

  return !(
    normalizedBaseUrl.includes("localhost") ||
    normalizedBaseUrl.includes("127.0.0.1") ||
    normalizedBaseUrl.includes(".local")
  );
}

function evaluate401Or403(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  if (response.status === 401 || response.status === 403) {
    return pass(
      "Route rejected unauthenticated or unauthorized access.",
      response,
    );
  }

  if (isLoginRedirect(response)) {
    return pass("Route redirected to login/auth flow.", response);
  }

  if (isSuccessStatus(response.status)) {
    return fail(
      "Route returned a successful response where 401, 403, or login redirect was expected.",
      response,
    );
  }

  return inconclusive(
    "Route did not clearly prove access control behavior.",
    response,
  );
}

function evaluate400ValidationError(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  if (response.status === 400 || response.status === 422) {
    return pass("Endpoint rejected invalid input.", response);
  }

  if (response.status === 401 || response.status === 403) {
    return pass(
      "Endpoint rejected the request before validation because auth is required.",
      response,
    );
  }

  if (isSuccessStatus(response.status)) {
    return fail(
      "Endpoint accepted invalid input with a successful response.",
      response,
    );
  }

  return inconclusive(
    "Endpoint did not clearly prove validation behavior.",
    response,
  );
}

function evaluate404Or403ForForeignObject(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  if (response.status === 404 || response.status === 403) {
    return pass("Foreign object access was denied or hidden.", response);
  }

  if (response.status === 401) {
    return pass(
      "Route requires authentication before object access.",
      response,
    );
  }

  if (isSuccessStatus(response.status)) {
    return fail(
      "Route returned success for a foreign or fake object identifier.",
      response,
    );
  }

  return inconclusive(
    "Route did not clearly prove object ownership behavior.",
    response,
  );
}

function evaluateSecurityHeadersPresent(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  const headers = normalizeHeaders(response.headers);
  const missing = [
    "content-security-policy",
    "x-frame-options",
    "x-content-type-options",
    "referrer-policy",
    "permissions-policy",
  ].filter((header) => !headers.has(header));

  if (missing.length === 0) {
    return pass("Required browser security headers are present.", response, [
      `Present headers: ${[...headers.keys()].sort().join(", ")}`,
    ]);
  }

  return fail(
    `Missing runtime security headers: ${missing.join(", ")}.`,
    response,
    [`Present headers: ${[...headers.keys()].sort().join(", ")}`],
  );
}

function evaluateCorsRestricted(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  const headers = normalizeHeaders(response.headers);
  const allowOrigin = headers.get("access-control-allow-origin");

  if (!allowOrigin || allowOrigin !== "*") {
    return pass(
      "CORS response is not broadly open to every origin.",
      response,
      [`Access-Control-Allow-Origin: ${allowOrigin ?? "not set"}`],
    );
  }

  return fail("CORS allows every origin with '*'.", response, [
    `Access-Control-Allow-Origin: ${allowOrigin}`,
  ]);
}

function evaluateRateLimitedOrAuthRequired(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.status === 429
  ) {
    return pass(
      "Expensive endpoint is protected by auth/authorization or rate limiting.",
      response,
    );
  }

  if (isSuccessStatus(response.status)) {
    return fail(
      "Expensive endpoint returned success without visible auth or rate limiting.",
      response,
    );
  }

  return inconclusive(
    "Expensive endpoint did not clearly prove rate-limit or auth behavior.",
    response,
  );
}

function evaluateSafeRedirectOnly(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  const location = getHeader(response.headers, "location");

  if (!isRedirectStatus(response.status)) {
    return pass("Probe did not produce an external redirect.", response);
  }

  if (!location) {
    return inconclusive(
      "Redirect response did not expose a Location header.",
      response,
    );
  }

  if (isExternalUrl(location)) {
    return fail("Route redirects to an external destination.", response, [
      `Location: ${location}`,
    ]);
  }

  return pass("Redirect stayed within the application.", response, [
    `Location: ${location}`,
  ]);
}

function evaluateNoExternalProxyAbuse(
  response: RouteProbeResponseLike,
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  const via = getHeader(response.headers, "via");
  const server = getHeader(response.headers, "server");
  const body = response.bodyText ?? "";

  if (
    isSuccessStatus(response.status) &&
    /backend|upstream|proxy|external|nginx|cloudflare/i.test(
      `${via ?? ""} ${server ?? ""} ${body}`,
    )
  ) {
    return fail(
      "Probe suggests the route may proxy arbitrary or external upstream content.",
      response,
      [
        via ? `Via: ${via}` : "",
        server ? `Server: ${server}` : "",
        body ? `Body excerpt: ${compact(body)}` : "",
      ].filter(Boolean),
    );
  }

  if (
    response.status === 401 ||
    response.status === 403 ||
    response.status === 404
  ) {
    return pass("Proxy/rewrite probe was denied or not found.", response);
  }

  return inconclusive(
    "Proxy/rewrite behavior could not be confirmed from the response.",
    response,
  );
}

function pass(
  reason: string,
  response: RouteProbeResponseLike,
  extraEvidence: string[] = [],
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  return {
    status: "pass",
    reason,
    evidence: buildEvidence(response, extraEvidence),
  };
}

function fail(
  reason: string,
  response: RouteProbeResponseLike,
  extraEvidence: string[] = [],
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  return {
    status: "fail",
    reason,
    evidence: buildEvidence(response, extraEvidence),
  };
}

function inconclusive(
  reason: string,
  response: RouteProbeResponseLike,
  extraEvidence: string[] = [],
): Pick<RouteProbeResult, "status" | "reason" | "evidence"> {
  return {
    status: INCONCLUSIVE_TEXT,
    reason,
    evidence: buildEvidence(response, extraEvidence),
  };
}

function buildEvidence(
  response: RouteProbeResponseLike,
  extraEvidence: string[],
): string[] {
  return [
    `HTTP status: ${response.status}`,
    response.url ? `Final URL: ${response.url}` : "",
    response.redirected !== undefined
      ? `Redirected: ${response.redirected}`
      : "",
    ...extraEvidence,
  ].filter(Boolean);
}

function joinBaseUrlAndPath(baseUrl: string, path: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;

  return `${cleanBase}${cleanPath}`;
}

function hasHeader(headers: Record<string, string>, key: string): boolean {
  const normalized = key.toLowerCase();

  return Object.keys(headers).some(
    (header) => header.toLowerCase() === normalized,
  );
}

function normalizeHeaders(
  headers: Record<string, string | string[] | undefined>,
): Map<string, string> {
  const result = new Map<string, string>();

  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }

    result.set(
      key.toLowerCase(),
      Array.isArray(value) ? value.join(", ") : value,
    );
  }

  return result;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  return normalizeHeaders(headers).get(key.toLowerCase());
}

function isSuccessStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

function isLoginRedirect(response: RouteProbeResponseLike): boolean {
  const location =
    getHeader(response.headers, "location") ?? response.url ?? "";

  return (
    isRedirectStatus(response.status) &&
    /login|signin|sign-in|auth|clerk/i.test(location)
  );
}

function isExternalUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function sortProbeResults(a: RouteProbeResult, b: RouteProbeResult): number {
  return (
    resultStatusOrder(a.status) - resultStatusOrder(b.status) ||
    Number(b.launchBlocking) - Number(a.launchBlocking) ||
    a.path.localeCompare(b.path) ||
    a.method.localeCompare(b.method)
  );
}

function resultStatusOrder(status: RouteProbeResultStatus): number {
  switch (status) {
    case "fail":
      return 1;
    case INCONCLUSIVE_TEXT:
      return 2;
    case "skipped":
      return 3;
    case "pass":
      return 4;
  }
}

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= 180) {
    return value;
  }

  return `${value.slice(0, 177)}...`;
}
