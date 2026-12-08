import { normalizeAuditPath } from "../shared/normalization";
const PUBLIC_ROUTE_ALLOWLIST_ID = "public_route_allowlist";
const CSRF_OR_ORIGIN_CHECK_ID = "csrf_or_origin_check";
const SECURITY_HEADER_SET_ID = "security_header_set";
const AUTH_CHECK_ID = "auth_check";
const DASHBOARD_LABEL = "dashboard";
const CRITICAL_TEXT = "critical";

export type PrivateRouteFamily =
  | "api"
  | "dashboard"
  | "admin"
  | "account"
  | "billing"
  | "settings";

export type MiddlewareFile = {
  path: string;
  content: string;
};

export type MiddlewareMatcher = {
  pattern: string;
  line: number;
  text: string;
};

export type MiddlewareSecuritySignalKind =
  | "auth_check"
  | "role_check"
  | "redirect_or_unauthorized"
  | "rate_limit_check"
  | "security_header_set"
  | "csrf_or_origin_check"
  | "public_route_allowlist";

export type MiddlewareSecuritySignal = {
  kind: MiddlewareSecuritySignalKind;
  line: number;
  text: string;
  confidence: "high" | "medium" | "low";
};

export type MiddlewareCoverageRiskKind =
  | "middleware_missing"
  | "matcher_missing"
  | "matcher_too_narrow"
  | "matcher_excludes_api"
  | "matcher_excludes_private_routes"
  | "auth_signal_missing"
  | "unsafe_public_allowlist"
  | "security_headers_missing"
  | "csrf_or_origin_missing_for_api";

export type MiddlewareCoverageRisk = {
  kind: MiddlewareCoverageRiskKind;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  line: number;
  text: string;
  reason: string;
};

export type MiddlewareCoverageModel = {
  filePath: string | null;
  exists: boolean;
  matchers: MiddlewareMatcher[];
  coveredPrivateRouteFamilies: string[];
  missingPrivateRouteFamilies: string[];
  coversApiRoutes: boolean;
  coversDashboardRoutes: boolean;
  coversAdminRoutes: boolean;
  coversAccountRoutes: boolean;
  coversBillingRoutes: boolean;
  signals: MiddlewareSecuritySignal[];
  risks: MiddlewareCoverageRisk[];
  summary: MiddlewareCoverageSummary;
};

export type MiddlewareCoverageSummary = {
  matcherCount: number;
  coveredPrivateRouteFamilyCount: number;
  missingPrivateRouteFamilyCount: number;
  signalCount: number;
  riskCount: number;
  criticalRiskCount: number;
  highRiskCount: number;
  warningRiskCount: number;
  infoRiskCount: number;
};

const PRIVATE_ROUTE_FAMILIES = [
  "api",
  DASHBOARD_LABEL,
  "admin",
  "account",
  "settings",
  "billing",
] as const;

export function analyzeMiddlewareCoverage(
  files: MiddlewareFile[],
): MiddlewareCoverageModel {
  const middlewareFile = findMiddlewareFile(files);

  if (!middlewareFile) {
    const risks: MiddlewareCoverageRisk[] = [
      {
        kind: "middleware_missing",
        severity: "warning",
        confidence: "high",
        line: 1,
        text: "middleware.ts not found",
        reason:
          "No Next.js middleware file was found. This is not always a vulnerability, but apps with private routes often need middleware-level coverage for auth, redirects, headers, or abuse controls.",
      },
    ];

    return {
      filePath: null,
      exists: false,
      matchers: [],
      coveredPrivateRouteFamilies: [],
      missingPrivateRouteFamilies: [...PRIVATE_ROUTE_FAMILIES],
      coversApiRoutes: false,
      coversDashboardRoutes: false,
      coversAdminRoutes: false,
      coversAccountRoutes: false,
      coversBillingRoutes: false,
      signals: [],
      risks,
      summary: buildMiddlewareCoverageSummary({
        matchers: [],
        coveredPrivateRouteFamilies: [],
        missingPrivateRouteFamilies: [...PRIVATE_ROUTE_FAMILIES],
        signals: [],
        risks,
      }),
    };
  }

  const content = stripComments(middlewareFile.content);
  const matchers = collectMiddlewareMatchers(content);
  const signals = collectMiddlewareSecuritySignals(content);
  const coverage = inferCoverage(matchers, content);
  const risks = inferMiddlewareCoverageRisks({
    content,
    matchers,
    signals,
    coverage,
  }).sort(sortRisks);

  return {
    filePath: normalizeAuditPath(middlewareFile.path),
    exists: true,
    matchers,
    coveredPrivateRouteFamilies: coverage.coveredPrivateRouteFamilies,
    missingPrivateRouteFamilies: coverage.missingPrivateRouteFamilies,
    coversApiRoutes: coverage.coveredPrivateRouteFamilies.includes("api"),
    coversDashboardRoutes:
      coverage.coveredPrivateRouteFamilies.includes(DASHBOARD_LABEL),
    coversAdminRoutes: coverage.coveredPrivateRouteFamilies.includes("admin"),
    coversAccountRoutes:
      coverage.coveredPrivateRouteFamilies.includes("account"),
    coversBillingRoutes:
      coverage.coveredPrivateRouteFamilies.includes("billing"),
    signals,
    risks,
    summary: buildMiddlewareCoverageSummary({
      matchers,
      coveredPrivateRouteFamilies: coverage.coveredPrivateRouteFamilies,
      missingPrivateRouteFamilies: coverage.missingPrivateRouteFamilies,
      signals,
      risks,
    }),
  };
}

export function findMiddlewareFile(
  files: MiddlewareFile[],
): MiddlewareFile | null {
  return (
    files.find((file) => {
      const normalized = normalizeAuditPath(file.path);

      return (
        normalized === "middleware.ts" ||
        normalized === "middleware.js" ||
        normalized === "src/middleware.ts" ||
        normalized === "src/middleware.js" ||
        normalized === "proxy.ts" ||
        normalized === "proxy.js" ||
        normalized === "src/proxy.ts" ||
        normalized === "src/proxy.js"
      );
    }) ?? null
  );
}

export function collectMiddlewareMatchers(
  content: string,
): MiddlewareMatcher[] {
  const matchers: MiddlewareMatcher[] = [];

  const matcherArrayMatch = /matcher\s*:\s*\[([\s\S]*?)\]/m.exec(content);

  if (matcherArrayMatch?.[1]) {
    const block = matcherArrayMatch[1];

    for (const match of block.matchAll(/["'`]([^"'`]+)["'`]/g)) {
      const pattern = match[1] ?? "";

      matchers.push({
        pattern,
        line: lineNumberForIndex(
          content,
          matcherArrayMatch.index + match.index,
        ),
        text: pattern,
      });
    }
  }

  const matcherStringMatch = /matcher\s*:\s*["'`]([^"'`]+)["'`]/m.exec(content);

  if (matcherStringMatch?.[1]) {
    matchers.push({
      pattern: matcherStringMatch[1],
      line: lineNumberForIndex(content, matcherStringMatch.index),
      text: matcherStringMatch[0],
    });
  }

  return dedupeMatchers(matchers);
}

export function collectMiddlewareSecuritySignals(
  content: string,
): MiddlewareSecuritySignal[] {
  const signals: MiddlewareSecuritySignal[] = [];

  const signalPatterns: Array<{
    kind: MiddlewareSecuritySignalKind;
    pattern: RegExp;
    confidence: "high" | "medium" | "low";
  }> = [
    {
      kind: AUTH_CHECK_ID,
      pattern:
        /\b(auth|currentUser|getToken|getServerSession|verifyToken|verifyJwt|requireAuth|withAuth|clerkMiddleware|authMiddleware)\b/i,
      confidence: "high",
    },
    {
      kind: "role_check",
      pattern:
        /\b(role|isAdmin|requireAdmin|hasRole|permission|permissions)\b/i,
      confidence: "medium",
    },
    {
      kind: "redirect_or_unauthorized",
      pattern:
        /\bNextResponse\.(redirect|json)\b|status\s*:\s*(401|403)|Unauthorized|Forbidden/i,
      confidence: "high",
    },
    {
      kind: "rate_limit_check",
      pattern:
        /\b(rateLimit|rateLimiter|limitRequest|too many requests|429)\b/i,
      confidence: "medium",
    },
    {
      kind: SECURITY_HEADER_SET_ID,
      pattern:
        /\bheaders\.set\s*\(\s*["'`](content-security-policy|x-frame-options|x-content-type-options|referrer-policy|permissions-policy|strict-transport-security)/i,
      confidence: "high",
    },
    {
      kind: CSRF_OR_ORIGIN_CHECK_ID,
      pattern:
        /\b(origin|referer|csrf|sameSite|allowedOrigins|verifyOrigin|checkOrigin)\b/i,
      confidence: "medium",
    },
    {
      kind: PUBLIC_ROUTE_ALLOWLIST_ID,
      pattern:
        /\b(publicRoutes|isPublicRoute|publicPath|pathname\.startsWith)\b/i,
      confidence: "medium",
    },
  ];

  for (const signalPattern of signalPatterns) {
    const match = signalPattern.pattern.exec(content);

    if (!match) {
      continue;
    }

    signals.push({
      kind: signalPattern.kind,
      line: lineNumberForIndex(content, match.index),
      text: compact(match[0]),
      confidence: signalPattern.confidence,
    });
  }

  return signals.sort(
    (a, b) =>
      a.line - b.line ||
      a.kind.localeCompare(b.kind) ||
      confidenceScore(b.confidence) - confidenceScore(a.confidence),
  );
}

export function inferMiddlewareCoverageRisks(input: {
  content: string;
  matchers: MiddlewareMatcher[];
  signals: MiddlewareSecuritySignal[];
  coverage: {
    coveredPrivateRouteFamilies: string[];
    missingPrivateRouteFamilies: string[];
  };
}): MiddlewareCoverageRisk[] {
  const risks: MiddlewareCoverageRisk[] = [];

  if (input.matchers.length === 0) {
    risks.push({
      kind: "matcher_missing",
      severity: "warning",
      confidence: "high",
      line: 1,
      text: "export const config.matcher not found",
      reason:
        "Middleware exists but no matcher was found. Next.js may run middleware broadly by default, but the intended security coverage is unclear.",
    });
  }

  if (
    input.matchers.length > 0 &&
    input.coverage.coveredPrivateRouteFamilies.length <= 1
  ) {
    risks.push({
      kind: "matcher_too_narrow",
      severity: "warning",
      confidence: "medium",
      line: input.matchers[0]?.line ?? 1,
      text: input.matchers.map((matcher) => matcher.pattern).join(", "),
      reason:
        "The middleware matcher appears narrow and may not cover all private route families.",
    });
  }

  if (input.coverage.missingPrivateRouteFamilies.includes("api")) {
    risks.push({
      kind: "matcher_excludes_api",
      severity: "high",
      confidence: "medium",
      line: input.matchers[0]?.line ?? 1,
      text:
        input.matchers.map((matcher) => matcher.pattern).join(", ") ||
        "no matcher",
      reason:
        "The middleware matcher does not visibly cover /api routes. If private APIs rely on middleware auth or rate limiting, they may be exposed.",
    });
  }

  const missingPrivatePages = input.coverage.missingPrivateRouteFamilies.filter(
    (family) => family !== "api",
  );

  if (missingPrivatePages.length > 0) {
    risks.push({
      kind: "matcher_excludes_private_routes",
      severity: "warning",
      confidence: "medium",
      line: input.matchers[0]?.line ?? 1,
      text: missingPrivatePages.join(", "),
      reason:
        "The middleware matcher does not visibly cover some common private route families.",
    });
  }

  if (!hasSignal(input.signals, AUTH_CHECK_ID)) {
    risks.push({
      kind: "auth_signal_missing",
      severity: "high",
      confidence: "medium",
      line: 1,
      text: "No visible auth signal in middleware",
      reason:
        "Middleware exists but does not visibly perform authentication or token/session verification.",
    });
  }

  if (
    hasSignal(input.signals, PUBLIC_ROUTE_ALLOWLIST_ID) &&
    /pathname\.startsWith\s*\(\s*["'`]\/["'`]\s*\)/.test(input.content)
  ) {
    risks.push({
      kind: "unsafe_public_allowlist",
      severity: "high",
      confidence: "medium",
      line: lineNumberForIndex(
        input.content,
        input.content.indexOf("startsWith"),
      ),
      text: "pathname.startsWith('/')",
      reason:
        "The public route allowlist appears to allow every path because every pathname starts with '/'.",
    });
  }

  if (!hasSignal(input.signals, SECURITY_HEADER_SET_ID)) {
    risks.push({
      kind: "security_headers_missing",
      severity: "info",
      confidence: "medium",
      line: 1,
      text: "No security header set in middleware",
      reason:
        "Middleware does not visibly set baseline security headers. This may be handled in next.config or vercel.json, but middleware itself does not show it.",
    });
  }

  if (
    input.coverage.coveredPrivateRouteFamilies.includes("api") &&
    !hasSignal(input.signals, CSRF_OR_ORIGIN_CHECK_ID)
  ) {
    risks.push({
      kind: "csrf_or_origin_missing_for_api",
      severity: "warning",
      confidence: "medium",
      line: 1,
      text: "API routes covered without visible origin/CSRF check",
      reason:
        "Middleware appears to cover API routes, but no visible Origin/Referer/CSRF check was found. This may matter for cookie-authenticated write APIs.",
    });
  }

  return risks;
}

export function inferCoverage(
  matchers: MiddlewareMatcher[],
  content: string,
): {
  coveredPrivateRouteFamilies: string[];
  missingPrivateRouteFamilies: string[];
} {
  const patterns =
    matchers.length > 0
      ? matchers.map((matcher) => matcher.pattern)
      : inferCoveragePatternsFromContent(content);

  const covered = PRIVATE_ROUTE_FAMILIES.filter((family) =>
    patterns.some((pattern) => matcherCoversFamily(pattern, family)),
  );

  const coveredSet = new Set<string>(covered);

  return {
    coveredPrivateRouteFamilies: [...coveredSet].sort(),
    missingPrivateRouteFamilies: PRIVATE_ROUTE_FAMILIES.filter(
      (family) => !coveredSet.has(family),
    ),
  };
}

export function matcherCoversFamily(
  matcher: string,
  family: PrivateRouteFamily,
): boolean {
  const normalized = normalizeMatcherPath(matcher);

  if (isBroadMiddlewareMatcher(normalized)) {
    return true;
  }

  const familyPrefixes: Record<PrivateRouteFamily, string[]> = {
    api: ["/api"],
    dashboard: ["/dashboard"],
    account: ["/account", "/accounts", "/profile", "/profiles"],
    admin: ["/admin", "/manage", "/staff"],
    billing: ["/billing", "/subscription", "/subscriptions", "/invoices"],
    settings: ["/settings"],
  };

  return familyPrefixes[family].some((prefix) => {
    return (
      normalized === prefix ||
      normalized.startsWith(`${prefix}/`) ||
      normalized.startsWith(`${prefix}:`) ||
      normalized.startsWith(`${prefix}(`)
    );
  });
}

function normalizeMatcherPath(matcher: string): string {
  return matcher
    .trim()
    .replace(/^['"`]/, "")
    .replace(/['"`]$/, "")
    .replace(/\\/g, "/");
}

function isBroadMiddlewareMatcher(matcher: string): boolean {
  if (
    matcher === "/:path*" ||
    matcher === "/(.*)" ||
    matcher === "/:path*" ||
    matcher === "/((.*))"
  ) {
    return true;
  }

  // Next.js common broad matcher:
  // /((?!api|_next/static|_next/image|favicon.ico).*)
  // Treat it as broad only when it is not a family-specific path like /dashboard/:path*.
  if (matcher.startsWith("/((?!") || matcher.startsWith("/((?=")) {
    return true;
  }

  return false;
}

export function buildMiddlewareCoverageSummary(input: {
  matchers: MiddlewareMatcher[];
  coveredPrivateRouteFamilies: string[];
  missingPrivateRouteFamilies: string[];
  signals: MiddlewareSecuritySignal[];
  risks: MiddlewareCoverageRisk[];
}): MiddlewareCoverageSummary {
  return {
    matcherCount: input.matchers.length,
    coveredPrivateRouteFamilyCount: input.coveredPrivateRouteFamilies.length,
    missingPrivateRouteFamilyCount: input.missingPrivateRouteFamilies.length,
    signalCount: input.signals.length,
    riskCount: input.risks.length,
    criticalRiskCount: input.risks.filter(
      (risk) => risk.severity === CRITICAL_TEXT,
    ).length,
    highRiskCount: input.risks.filter((risk) => risk.severity === "high")
      .length,
    warningRiskCount: input.risks.filter((risk) => risk.severity === "warning")
      .length,
    infoRiskCount: input.risks.filter((risk) => risk.severity === "info")
      .length,
  };
}

function inferCoveragePatternsFromContent(content: string): string[] {
  const patterns: string[] = [];

  for (const family of PRIVATE_ROUTE_FAMILIES) {
    if (
      new RegExp(`["'\`]/${family}(?:/|\\(|["'\`])`, "i").test(content)
    ) {
      patterns.push(`/${family}/:path*`);
    }
  }

  return patterns;
}

function hasSignal(
  signals: MiddlewareSecuritySignal[],
  kind: MiddlewareSecuritySignalKind,
): boolean {
  return signals.some((signal) => signal.kind === kind);
}

function dedupeMatchers(matchers: MiddlewareMatcher[]): MiddlewareMatcher[] {
  const seen = new Set<string>();
  const result: MiddlewareMatcher[] = [];

  for (const matcher of matchers) {
    const key = matcher.pattern;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(matcher);
  }

  return result.sort(
    (a, b) => a.line - b.line || a.pattern.localeCompare(b.pattern),
  );
}

function stripComments(content: string): string {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/g, ""))
    .join("\n");
}

function lineNumberForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function sortRisks(
  a: MiddlewareCoverageRisk,
  b: MiddlewareCoverageRisk,
): number {
  return (
    riskSeverityScore(b.severity) - riskSeverityScore(a.severity) ||
    a.line - b.line ||
    a.kind.localeCompare(b.kind)
  );
}

function riskSeverityScore(
  severity: MiddlewareCoverageRisk["severity"],
): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function confidenceScore(
  confidence: MiddlewareSecuritySignal["confidence"],
): number {
  switch (confidence) {
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
  }
}

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= 220) {
    return value;
  }

  return `${value.slice(0, 217)}...`;
}

export const normalizePath = normalizeAuditPath;
