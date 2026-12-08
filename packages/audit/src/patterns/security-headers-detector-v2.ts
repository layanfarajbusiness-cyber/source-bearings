import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";

const PATTERN_ID = "P16-V2";
const RULE_ID = "SEC-WEB-SECURITY-HEADERS-001";

const REQUIRED_BASELINE_HEADERS = [
  "X-Frame-Options",
  "X-Content-Type-Options",
  "Referrer-Policy",
];

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;

const STATIC_ASSET_RE =
  /\.(?:css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|map)$/i;

const LOW_RISK_ROUTE_RE =
  /(?:^|\/)(?:healthz?|ready|live|ping|robots\.txt|sitemap\.xml|manifest\.json|favicon\.ico)(?:\/|$)/i;

const SENSITIVE_ROUTE_RE =
  /(?:admin|dashboard|account|settings|billing|checkout|invoice|subscription|customer|private|internal|session|auth|login|signin|sign-in|password|token|api-key|apikey|profile|user|team|org|tenant|project|repo|repository|report|finding|artifact|export|download|support|impersonat)/i;

const HEADER_WRITE_RE =
  /\b(?:headers\s*:\s*\{|new\s+Headers\s*\(|\.headers\.set\s*\(|\.setHeader\s*\(|\.header\s*\(|res\.set\s*\(|reply\.header\s*\(|ctx\.set\s*\(|c\.header\s*\()/i;

const LATE_HEADER_MUTATION_RE =
  /\b(?:\.headers\.set\s*\(|\.setHeader\s*\(|\.header\s*\(|res\.set\s*\(|reply\.header\s*\(|ctx\.set\s*\(|c\.header\s*\()/i;

const RESPONSE_SINK_RE =
  /\b(?:NextResponse|Response)\.(?:json|redirect)\s*\(|\bnew\s+Response\s*\(|\bres(?:ponse)?(?:\s*\.\s*status\s*\([^)]*\))?\s*\.\s*(?:json|send|end|redirect|download|sendFile)\s*\(|\breply\s*\.\s*send\s*\(|\bctx\.body\s*=|\bc\.(?:json|html|text)\s*\(/i;

const SAFE_HEADER_HELPER_RE =
  /\b(?:secureHeaders|securityHeaders|withSecurityHeaders|applySecurityHeaders|buildSecurityHeaders|createSecurityHeaders|helmet|fastifyHelmet|koaHelmet|nextSafe|nextSafeMiddleware)\s*\(/i;

const UNUSED_HEADER_HELPER_RE =
  /\b(?:buildSecurityHeaders|createSecurityHeaders|getSecurityHeaders|securityHeaders)\s*\(\s*\)\s*;|\bconst\s+\w+\s*=\s*(?:buildSecurityHeaders|createSecurityHeaders|getSecurityHeaders)\s*\(\s*\)\s*;/i;

type SecurityHeaderRisk = {
  line: number;
  surface: string;
  surfaceType: string;
  header: string;
  headerIssue: string;
  missingControl: string;
  problem: string;
  evidence: string[];
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
  confidence: AuditV2DetectionResult["confidence"];
  recommendation: string;
};

function normalizePath(pathValue: string): string {
  return pathValue
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function normalizedPath(file: ClassifiedFile): string {
  return normalizePath(file.path || file.fileName);
}

function normalizedLowerPath(file: ClassifiedFile): string {
  return normalizedPath(file).toLowerCase();
}

function isSafeFile(file: ClassifiedFile): boolean {
  const path = normalizedPath(file);

  return SAFE_FILE_PATH_RE.test(path) || STATIC_ASSET_RE.test(path);
}

function isNextConfig(file: ClassifiedFile): boolean {
  return /(?:^|\/)next\.config\.[cm]?[jt]s$/i.test(normalizedPath(file));
}

function isMiddleware(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.MIDDLEWARE) ||
    /(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]s$/i.test(normalizedPath(file))
  );
}

function isHostingHeaderConfig(file: ClassifiedFile): boolean {
  const path = normalizedLowerPath(file);

  return (
    /(?:^|\/)vercel\.json$/.test(path) ||
    /(?:^|\/)netlify\.toml$/.test(path) ||
    /(?:^|\/)_headers$/.test(path) ||
    /(?:^|\/)(?:nginx|apache|cloudflare|caddy|cdn|gateway|edge|reverse-proxy)[^/]*\.(?:conf|json|toml|ya?ml)$/.test(
      path,
    ) ||
    /(?:^|\/)\.htaccess$/.test(path)
  );
}

function hasAnyRole(file: ClassifiedFile, roles: FileRole[]): boolean {
  return roles.some((role) => file.roles.includes(role));
}

function isRelevantCodeSurface(file: ClassifiedFile): boolean {
  const content = file.content;

  if (
    hasAnyRole(file, [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.PAGE,
      FileRole.MIDDLEWARE,
      FileRole.SERVICE,
      FileRole.CONFIG,
    ])
  ) {
    return true;
  }

  return (
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(/i.test(
      content,
    ) ||
    /\bnew\s+Hono\s*\(|@(?:Controller|Get|Post|Put|Patch|Delete)\s*\(/i.test(
      content,
    )
  );
}

function lineNumberForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function lineForPattern(content: string, pattern: RegExp): number {
  const match = pattern.exec(content);

  return match?.index === undefined
    ? 1
    : lineNumberForIndex(content, match.index);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function includesHeader(content: string, header: string): boolean {
  return new RegExp(escapeRegex(header), "i").test(content);
}

function hasRequiredBaselineHeaders(content: string): boolean {
  return REQUIRED_BASELINE_HEADERS.every((header) =>
    includesHeader(content, header),
  );
}

function getMissingRequiredHeaders(content: string): string[] {
  return REQUIRED_BASELINE_HEADERS.filter(
    (header) => !includesHeader(content, header),
  );
}

function hasHeadersFunction(content: string): boolean {
  return /\b(?:async\s+)?headers\s*\(\s*\)/.test(content);
}

function hasCompleteSecurityHeaderCoverage(content: string): boolean {
  return (
    hasRequiredBaselineHeaders(content) ||
    /\bhelmet\s*\(\s*(?:\)|\{(?![^}]*contentSecurityPolicy\s*:\s*false)(?![^}]*frameguard\s*:\s*false)[\s\S]*?\})/i.test(
      content,
    ) ||
    /\bfastify\.register\s*\(\s*fastifyHelmet\b/i.test(content) ||
    /\b(?:fastifyHelmet|koaHelmet|nextSafe|secureHeaders|withSecurityHeaders)\s*\(/i.test(
      content,
    )
  );
}

function hasHeaderWriteContext(file: ClassifiedFile): boolean {
  const content = file.content;

  return (
    isNextConfig(file) ||
    isHostingHeaderConfig(file) ||
    isMiddleware(file) ||
    HEADER_WRITE_RE.test(content) ||
    hasHeadersFunction(content) ||
    /\b(?:helmet|fastifyHelmet|koaHelmet|nextSafe|secureHeaders|withSecurityHeaders|Set-Cookie|Cache-Control|Content-Disposition)\b/i.test(
      content,
    )
  );
}

function hasExplicitSafeCache(content: string): boolean {
  return (
    /Cache-Control["'`]?\s*[,}:][\s\S]{0,120}\b(?:no-store|private)\b/i.test(
      content,
    ) || /\b(?:headers|res|reply|ctx|c)\s*(?:\.headers)?\s*\.?(?:set|header)\s*\([^)]*Cache-Control[^)]*(?:no-store|private)/i.test(content)
  );
}

function pathInsideAppDirectory(pathValue: string): string | null {
  const normalized = normalizePath(pathValue);
  const marker = "src/app/";
  const markerIndex = normalized.indexOf(marker);

  if (markerIndex >= 0) return normalized.slice(markerIndex + marker.length);
  if (normalized.startsWith("app/")) return normalized.slice("app/".length);

  const nestedMarker = "/app/";
  const nestedIndex = normalized.indexOf(nestedMarker);
  if (nestedIndex >= 0) return normalized.slice(nestedIndex + nestedMarker.length);

  return null;
}

function isUrlRouteSegment(segment: string): boolean {
  return Boolean(segment) && !/^\([^)]+\)$/.test(segment) && !segment.startsWith("@");
}

function routePathFromAppFile(pathValue: string): string | null {
  const appPath = pathInsideAppDirectory(pathValue);
  if (!appPath) return null;

  const parts = appPath.split("/");
  if (parts.length <= 1) return "/";

  const route = parts.slice(0, -1).filter(isUrlRouteSegment).join("/");

  return route ? `/${route}` : "/";
}

function routePathFromPagesFile(pathValue: string): string | null {
  const normalized = normalizePath(pathValue);
  const marker = "pages/";
  const markerIndex = normalized.indexOf(marker);
  if (markerIndex < 0) return null;

  const withoutMarker = normalized.slice(markerIndex + marker.length);
  const withoutExt = withoutMarker.replace(/\.[cm]?[jt]sx?$/, "");
  const route = withoutExt
    .replace(/\/index$/, "")
    .replace(/\[[^\]]+\]/g, ":param");

  return route ? `/${route}` : "/";
}

function inferSurface(file: ClassifiedFile): string {
  const path = normalizedPath(file);
  const appRoute = routePathFromAppFile(path);
  if (appRoute) return appRoute;

  const pagesRoute = routePathFromPagesFile(path);
  if (pagesRoute) return pagesRoute;

  const expressRoute = file.content.match(
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(\s*["'`]([^"'`]+)["'`]/i,
  );
  if (expressRoute?.[1]) return expressRoute[1];

  const controllerRoute = file.content.match(
    /@Controller\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/i,
  );
  if (controllerRoute?.[1]) {
    return `/${controllerRoute[1].replace(/^\/+/, "")}`;
  }

  return path;
}

function inferSurfaceType(file: ClassifiedFile): string {
  const path = normalizedLowerPath(file);
  const content = file.content;

  if (isNextConfig(file)) return "next-config";
  if (isHostingHeaderConfig(file)) return "hosting-config";
  if (isMiddleware(file)) return "middleware";
  if (file.roles.includes(FileRole.PAGE)) return "page";
  if (file.roles.includes(FileRole.SERVER_ACTION) || /["']use server["']/.test(content)) {
    return "server-action";
  }
  if (/\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(/i.test(content)) {
    return "fastify-route";
  }
  if (/\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(content)) {
    return "express-route";
  }
  if (/\bnew\s+Hono\s*\(|\bc\.(?:json|html|text)\s*\(/i.test(content)) {
    return "hono-route";
  }
  if (/\bctx\.body\s*=|\bkoaRouter\./i.test(content)) return "koa-route";
  if (path.includes("/api/") || file.roles.includes(FileRole.API_ROUTE)) {
    return "api-route";
  }

  return "web-surface";
}

function sourcePatternsFromConfig(content: string): string[] {
  const sources = Array.from(
    content.matchAll(/\bsource\s*:\s*["'`]([^"'`]+)["'`]/gi),
    (match) => match[1] ?? "",
  );
  const matcherValues = Array.from(
    content.matchAll(/\bmatcher\s*:\s*(?:\[[^\]]*["'`]([^"'`]+)["'`]|["'`]([^"'`]+)["'`])/gi),
    (match) => match[1] ?? match[2] ?? "",
  );
  const netlifyHeaders = Array.from(
    content.matchAll(/^\s*(\/[^\s#]+)\s*$/gm),
    (match) => match[1] ?? "",
  ).filter((value) => /^\/(?:\*|:|\w|-|\(|\[)/.test(value));

  return [...sources, ...matcherValues, ...netlifyHeaders].filter(Boolean);
}

function patternCoversRoute(pattern: string, route: string): boolean {
  const normalizedPattern = pattern.trim();
  const normalizedRoute = route === "/" ? "/" : route.replace(/\/+$/, "");

  if (
    /^(?:\/\(\.\*\)|\/\*|\/\*\*|\/:path\*|\/:path\(\.\*\)|\/\{0,1\}\(\.\*\))$/.test(
      normalizedPattern,
    ) ||
    normalizedPattern === "/(.*)" ||
    normalizedPattern === "/:path*" ||
    normalizedPattern === "/**"
  ) {
    return true;
  }

  const prefix = normalizedPattern
    .replace(/\/:path\*$/, "")
    .replace(/\/\(\.\*\)$/, "")
    .replace(/\/\*$/, "")
    .replace(/:\w+\*?/g, "[^/]+")
    .replace(/\[[^\]]+\]/g, "[^/]+");

  if (!prefix || prefix === normalizedPattern) {
    return normalizedPattern === normalizedRoute;
  }

  return (
    normalizedRoute === prefix ||
    normalizedRoute.startsWith(`${prefix.replace(/\/+$/, "")}/`)
  );
}

function configCoversRoute(content: string, route: string): boolean {
  const patterns = sourcePatternsFromConfig(content);

  return patterns.length === 0
    ? false
    : patterns.some((pattern) => patternCoversRoute(pattern, route));
}

function configHasGlobalCoverage(content: string): boolean {
  return (
    hasCompleteSecurityHeaderCoverage(content) &&
    (sourcePatternsFromConfig(content).length === 0 ||
      sourcePatternsFromConfig(content).some((pattern) =>
        patternCoversRoute(pattern, "/dashboard"),
      ))
  );
}

function projectHasHeaderCoverage(
  route: string,
  projectFiles: readonly ClassifiedFile[],
): boolean {
  return projectFiles.some((candidate) => {
    if (isSafeFile(candidate)) return false;
    if (!hasCompleteSecurityHeaderCoverage(candidate.content)) return false;

    if (
      isNextConfig(candidate) ||
      isHostingHeaderConfig(candidate) ||
      isMiddleware(candidate)
    ) {
      return configHasGlobalCoverage(candidate.content) ||
        configCoversRoute(candidate.content, route);
    }

    return false;
  });
}

function firstIndex(content: string, patterns: RegExp[]): number {
  const indexes = patterns
    .map((pattern) => pattern.exec(content)?.index)
    .filter((index): index is number => index !== undefined);

  return indexes.length === 0 ? -1 : Math.min(...indexes);
}

function makeRisk(
  file: ClassifiedFile,
  overrides: Omit<SecurityHeaderRisk, "surface" | "surfaceType"> &
    Partial<Pick<SecurityHeaderRisk, "surface" | "surfaceType">>,
): SecurityHeaderRisk {
  return {
    surface: overrides.surface ?? inferSurface(file),
    surfaceType: overrides.surfaceType ?? inferSurfaceType(file),
    ...overrides,
  };
}

function formatFindingEvidence(risk: SecurityHeaderRisk): string {
  return [
    `ruleId: ${RULE_ID}`,
    `surface: ${risk.surface}`,
    `surfaceType: ${risk.surfaceType}`,
    `header: ${risk.header}`,
    `headerIssue: ${risk.headerIssue}`,
    `missingControl: ${risk.missingControl}`,
    `problem: ${risk.problem}`,
    `evidence: ${risk.evidence.join(" | ")}`,
    `severity: ${risk.severity}`,
    `confidence: ${risk.confidence}`,
    `recommendation: ${risk.recommendation}`,
  ].join("; ");
}

function toFinding(risk: SecurityHeaderRisk): AuditV2DetectionResult {
  return {
    status: "found",
    patternId: PATTERN_ID,
    severity: risk.severity,
    line: risk.line,
    confidence: risk.confidence,
    evidence: formatFindingEvidence(risk),
  };
}

function weakCspRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  const content = file.content;
  if (!hasHeaderWriteContext(file)) return null;
  if (!includesHeader(content, "Content-Security-Policy")) return null;

  const weakDirectivePatterns: Array<[RegExp, string, string]> = [
    [/\bdefault-src\s+['"]?\*/i, "default-src allows every origin", "restrict default-src to trusted origins"],
    [/\bscript-src[^;\n]*(?:['"]unsafe-eval['"]|\bunsafe-eval\b)/i, "script-src allows unsafe-eval", "remove unsafe-eval and use nonces, hashes, or trusted script origins"],
    [/\bscript-src[^;\n]*(?:['"]unsafe-inline['"]|\bunsafe-inline\b)(?![^;\n]*(?:nonce-|sha256-|sha384-|sha512-))/i, "script-src allows unsafe-inline without nonce or hash", "replace unsafe-inline with nonces or hashes"],
    [/\b(?:default-src|script-src|connect-src|img-src|style-src)[^;\n]*\bhttp:/i, "policy permits insecure http sources", "allow only https or explicit trusted origins"],
    [/\b(?:nonce|sha256)-(?:static|fixed|test|abc|123|example|demo)\b/i, "CSP uses a static nonce or placeholder", "generate an unpredictable nonce per response"],
    [/\bContent-Security-Policy-Report-Only\b(?![\s\S]*\bContent-Security-Policy\b(?!-Report-Only))/i, "only a report-only CSP is visible", "enforce Content-Security-Policy on protected browser responses"],
  ];

  for (const [pattern, issue, recommendation] of weakDirectivePatterns) {
    if (!pattern.test(content)) continue;

    return makeRisk(file, {
      line: lineForPattern(content, pattern),
      header: "Content-Security-Policy",
      headerIssue: issue,
      missingControl: "enforced strict CSP before the browser response",
      problem:
        "A browser-facing response or global header configuration exposes a weak Content-Security-Policy.",
      evidence: [issue],
      severity: issue.includes("static nonce") ? "high" : "warning",
      confidence: "high",
      recommendation,
    });
  }

  if (
    /\b(?:searchParams|get\(["'`]csp["'`]|req\.query|request\.headers|get\(["'`]content-security-policy["'`])/.test(
      content,
    ) &&
    /Content-Security-Policy[\s\S]{0,240}(?:\$\{|req\.query|searchParams|headers\.get)/i.test(
      content,
    )
  ) {
    return makeRisk(file, {
      line: lineForPattern(content, /Content-Security-Policy/i),
      header: "Content-Security-Policy",
      headerIssue: "CSP value is influenced by request-controlled input",
      missingControl: "server-defined CSP policy",
      problem:
        "A request-controlled value can influence the CSP sent to the browser.",
      evidence: ["CSP header is built from request input"],
      severity: "high",
      confidence: "high",
      recommendation:
        "Build CSP from server constants and per-request nonces only, never from request parameters or headers.",
    });
  }

  if (
    !/\bobject-src\b/i.test(content) &&
    !/\bframe-ancestors\b/i.test(content) &&
    /Content-Security-Policy[\s\S]{0,240}\bscript-src\b/i.test(content)
  ) {
    return makeRisk(file, {
      line: lineForPattern(content, /Content-Security-Policy/i),
      header: "Content-Security-Policy",
      headerIssue: "CSP omits object-src and frame-ancestors protections",
      missingControl: "baseline CSP directives for plugin and framing control",
      problem:
        "The visible CSP protects scripts but omits baseline browser isolation directives.",
      evidence: ["CSP has script-src but no object-src or frame-ancestors"],
      severity: "warning",
      confidence: "medium",
      recommendation:
        "Add object-src 'none' and frame-ancestors 'none' or a strict trusted origin list.",
    });
  }

  return null;
}

function weakHeaderValueRisks(file: ClassifiedFile): SecurityHeaderRisk[] {
  const content = file.content;
  if (!hasHeaderWriteContext(file)) return [];

  const risks: SecurityHeaderRisk[] = [];
  const add = (
    pattern: RegExp,
    header: string,
    headerIssue: string,
    missingControl: string,
    recommendation: string,
    severity: NonNullable<AuditV2DetectionResult["severity"]> = "warning",
    confidence: AuditV2DetectionResult["confidence"] = "high",
  ) => {
    if (!pattern.test(content)) return;

    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, pattern),
        header,
        headerIssue,
        missingControl,
        problem: `A browser-visible response sets ${header} in an unsafe or obsolete way.`,
        evidence: [headerIssue],
        severity,
        confidence,
        recommendation,
      }),
    );
  };

  const cspRisk = weakCspRisk(file);
  if (cspRisk) risks.push(cspRisk);

  if (
    includesHeader(content, "X-Content-Type-Options") &&
    !/X-Content-Type-Options[\s\S]{0,120}\bnosniff\b/i.test(content)
  ) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, /X-Content-Type-Options/i),
        header: "X-Content-Type-Options",
        headerIssue: "header is present without nosniff",
        missingControl: "nosniff response header",
        problem:
          "A browser-visible response sets X-Content-Type-Options in an unsafe or obsolete way.",
        evidence: ["X-Content-Type-Options is present without nosniff"],
        severity: "warning",
        confidence: "high",
        recommendation:
          "Set X-Content-Type-Options to nosniff on browser and download responses.",
      }),
    );
  }

  add(
    /\bhelmet\s*\(\s*\{[\s\S]{0,320}\b(?:contentSecurityPolicy|frameguard|xContentTypeOptions|referrerPolicy|hsts)\s*:\s*false/i,
    "helmet security headers",
    "Helmet is configured with a baseline security header disabled",
    "enabled baseline Helmet security headers",
    "Do not disable Helmet baseline protections on browser-facing production routes unless equivalent headers are applied elsewhere first.",
    "warning",
    "high",
  );
  add(
    /\bNODE_ENV\b[\s\S]{0,80}\bproduction\b[\s\S]{0,220}(?:return\s+\[\s*\]|headers\s*:\s*\{\s*\})/i,
    "production security headers",
    "production branch appears to return no security headers",
    "production-safe security header policy",
    "Ensure the production branch applies the same or stricter browser security headers.",
    "warning",
    "medium",
  );
  add(
    /X-Frame-Options[\s\S]{0,80}\b(?:ALLOW-FROM|ALLOWALL|INVALID)\b/i,
    "X-Frame-Options",
    "invalid or obsolete frame option is used",
    "DENY, SAMEORIGIN, or CSP frame-ancestors",
    "Use DENY/SAMEORIGIN or a Content-Security-Policy frame-ancestors directive.",
  );
  add(
    /X-Frame-Options[\s\S]{0,80}["'`](?:\s*)["'`]/i,
    "X-Frame-Options",
    "empty frame protection header is sent",
    "valid frame protection",
    "Send DENY/SAMEORIGIN or CSP frame-ancestors on browser responses.",
  );
  add(
    /Referrer-Policy[\s\S]{0,100}\b(?:unsafe-url|no-referrer-when-downgrade)\b/i,
    "Referrer-Policy",
    "unsafe referrer policy can leak full URLs",
    "strict referrer policy",
    "Use strict-origin-when-cross-origin, same-origin, or no-referrer.",
  );
  add(
    /Strict-Transport-Security[\s\S]{0,120}\bmax-age\s*=\s*(?:0|[1-9]\d{0,4})(?:\D|$)/i,
    "Strict-Transport-Security",
    "HSTS max-age is disabled or too short",
    "production HSTS max-age",
    "Use a production HSTS max-age, and include subdomains/preload only when ready.",
  );
  add(
    /Permissions-Policy[\s\S]{0,140}(?:\*|interest-cohort=\*)/i,
    "Permissions-Policy",
    "permissions policy broadly allows browser features",
    "least-privilege permissions policy",
    "Disable unused browser features and allow only trusted origins.",
  );
  add(
    /(?:X-Powered-By[\s\S]{0,80}(?:Express|Next\.js|true)|app\.set\s*\(\s*["'`]x-powered-by["'`]\s*,\s*true\s*\))/i,
    "X-Powered-By",
    "framework version/banner header is exposed",
    "disabled framework banner headers",
    "Disable X-Powered-By and server framework banners in production.",
    "info",
    "medium",
  );
  add(
    /(?:Server|X-AspNet-Version|X-AspNetMvc-Version)[\s\S]{0,100}\b(?:Express|Next\.js|nginx\/\d|Apache\/\d|ASP\.NET|PHP\/\d)/i,
    "Server",
    "server or framework version is exposed",
    "generic server banner",
    "Remove version-specific server banners from browser responses.",
    "info",
    "medium",
  );
  add(
    /X-XSS-Protection[\s\S]{0,80}\b1\s*;\s*mode\s*=\s*block\b/i,
    "X-XSS-Protection",
    "obsolete X-XSS-Protection header is enabled",
    "modern CSP instead of obsolete XSS filter",
    "Remove X-XSS-Protection and rely on CSP and output encoding.",
    "info",
    "medium",
  );
  add(
    /(?:Public-Key-Pins|Expect-CT)\b/i,
    "deprecated security header",
    "obsolete HPKP or Expect-CT header is configured",
    "modern TLS configuration without deprecated headers",
    "Remove deprecated HPKP/Expect-CT headers and manage certificate policy at TLS/CDN level.",
    "info",
    "medium",
  );
  add(
    /Access-Control-Allow-Origin[\s\S]{0,120}["'`]\*["'`][\s\S]{0,240}Access-Control-Allow-Credentials[\s\S]{0,80}\btrue\b|Access-Control-Allow-Credentials[\s\S]{0,80}\btrue\b[\s\S]{0,240}Access-Control-Allow-Origin[\s\S]{0,120}["'`]\*["'`]/i,
    "CORS response headers",
    "wildcard origin is combined with credentials",
    "explicit trusted origin allowlist",
    "Use explicit trusted origins when credentials are allowed.",
    "high",
    "high",
  );

  return risks;
}

function cookieHeaderRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  const content = file.content;
  if (!/\bSet-Cookie\b|\.cookie\s*\(/i.test(content)) return null;
  if (!/\b(?:session|auth|token|jwt|sid|refresh|access)\b/i.test(content)) {
    return null;
  }

  const missing: string[] = [];
  if (!/\bHttpOnly\b/i.test(content)) missing.push("HttpOnly");
  if (!/\bSecure\b/i.test(content)) missing.push("Secure");
  if (!/\bSameSite=(?:Lax|Strict|None)\b/i.test(content)) missing.push("SameSite");
  if (/\bSameSite=None\b/i.test(content) && !/\bSecure\b/i.test(content)) {
    missing.push("Secure with SameSite=None");
  }

  if (missing.length === 0) return null;

  return makeRisk(file, {
    line: lineForPattern(content, /\bSet-Cookie\b|\.cookie\s*\(/i),
    header: "Set-Cookie",
    headerIssue: `session cookie is missing ${Array.from(new Set(missing)).join(", ")}`,
    missingControl: "secure cookie attributes",
    problem:
      "A session/auth cookie is sent without complete browser security attributes.",
    evidence: [`missing cookie attributes: ${Array.from(new Set(missing)).join(", ")}`],
    severity: "high",
    confidence: "high",
    recommendation:
      "Set HttpOnly, Secure, and SameSite on session/auth cookies before returning the response.",
  });
}

function cacheHeaderRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  const content = file.content;
  const path = normalizedPath(file);
  const sensitiveSurface =
    SENSITIVE_ROUTE_RE.test(path) ||
    /(?:requireAuth|getServerSession|auth\(\)|cookies\(\)|session|userId|account|billing|invoice|report|private)/i.test(
      content,
    );

  if (!sensitiveSurface) return null;

  if (
    /Cache-Control[\s\S]{0,140}\b(?:public|s-maxage|stale-while-revalidate|immutable|max-age\s*=\s*(?!0\b)\d+|no-cache)\b/i.test(
      content,
    ) &&
    !/\b(?:no-store|private)\b/i.test(content)
  ) {
    return makeRisk(file, {
      line: lineForPattern(content, /Cache-Control/i),
      header: "Cache-Control",
      headerIssue:
        "private or authenticated response uses cacheable/no-cache-only policy",
      missingControl: "no-store or private cache policy before response",
      problem:
        "A private browser-visible response can be cached without a proven no-store/private policy.",
      evidence: ["sensitive route or session context with weak Cache-Control"],
      severity: "high",
      confidence: "high",
      recommendation:
        "Send Cache-Control: no-store, private, or an equivalent private-cache policy before returning sensitive responses.",
    });
  }

  if (
    !file.roles.includes(FileRole.PAGE) &&
    isHtmlResponse(file) &&
    !hasExplicitSafeCache(content) &&
    /(?:dashboard|account|billing|private|report|profile|settings)/i.test(path)
  ) {
    return makeRisk(file, {
      line: lineForPattern(content, RESPONSE_SINK_RE),
      header: "Cache-Control",
      headerIssue: "private HTML response has no visible private cache policy",
      missingControl: "no-store or private cache policy before response",
      problem:
        "A private browser page is returned without visible cache-control protection.",
      evidence: ["sensitive browser page response without Cache-Control no-store/private"],
      severity: "warning",
      confidence: "medium",
      recommendation:
        "Add no-store/private cache-control at the route, middleware, or hosting layer.",
    });
  }

  return null;
}

function isHtmlResponse(file: ClassifiedFile): boolean {
  const content = file.content;
  const path = normalizedLowerPath(file);

  return (
    file.roles.includes(FileRole.PAGE) ||
    /\.(?:tsx|jsx)$/.test(path) ||
    /Content-Type[\s\S]{0,80}text\/html/i.test(content) ||
    /\bhtml\s*\(|<html|<!doctype html|new\s+Response\s*\(\s*["'`]\s*<|res\.send\s*\(\s*["'`]\s*</i.test(
      content,
    )
  );
}

function isDownloadSurface(file: ClassifiedFile): boolean {
  const content = file.content;
  const path = normalizedPath(file);

  return (
    /(?:download|export|attachment|signed-url|signedUrl|file|artifact|report)/i.test(
      path,
    ) ||
    /\b(?:Content-Disposition|sendFile|download\(|ReadableStream|arrayBuffer|blob|createReadStream|getObject|signedUrl|signedURL)\b/i.test(
      content,
    )
  );
}

function missingDownloadHeaderRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  if (!isDownloadSurface(file)) return null;

  const content = file.content;
  const missing: string[] = [];

  if (!includesHeader(content, "X-Content-Type-Options") && /(?:text\/html|upload|userFile|fileName|filename|attachment|inline)/i.test(content)) {
    missing.push("X-Content-Type-Options: nosniff");
  }

  if (!includesHeader(content, "Content-Disposition") && /(?:text\/html|userFile|fileName|filename|upload)/i.test(content)) {
    missing.push("safe Content-Disposition");
  }

  if (missing.length === 0) return null;

  return makeRisk(file, {
    line: lineForPattern(content, RESPONSE_SINK_RE),
    header: "download response headers",
    headerIssue: `download response missing ${missing.join(" and ")}`,
    missingControl: "nosniff and safe content disposition before download response",
    problem:
      "A user-controlled or sensitive download can be interpreted by the browser without complete protective headers.",
    evidence: [`download surface missing ${missing.join(", ")}`],
    severity: "warning",
    confidence: "medium",
    recommendation:
      "Set X-Content-Type-Options: nosniff and an attachment Content-Disposition for untrusted downloads.",
  });
}

function hasUnresolvedHeaderInfrastructure(content: string): boolean {
  return /(?:cdnHeaders|gatewayHeaders|reverseProxyHeaders|edgeHeaders|platformHeaders|securityHeaderPolicy|managedHeaderPolicy|cdn|gateway|reverseProxy)\s*\(/i.test(
    content,
  );
}

function unresolvedHeaderInfrastructureRisk(
  file: ClassifiedFile,
): SecurityHeaderRisk | null {
  if (!isHtmlResponse(file) || !hasUnresolvedHeaderInfrastructure(file.content)) {
    return null;
  }

  return makeRisk(file, {
    line: lineForPattern(
      file.content,
      /cdnHeaders|gatewayHeaders|reverseProxyHeaders|edgeHeaders|platformHeaders|securityHeaderPolicy|managedHeaderPolicy|cdn|gateway|reverseProxy/i,
    ),
    header: "browser security headers",
    headerIssue: "header protection is delegated to an unresolved helper or gateway",
    missingControl: "locally proven effective security header policy",
    problem:
      "A browser response relies on unresolved header infrastructure, so local analysis cannot prove the effective policy.",
    evidence: ["unresolved helper or gateway header coverage"],
    severity: "info",
    confidence: "low",
    recommendation:
      "Model the helper/gateway policy locally or verify deployed browser responses.",
  });
}

function sharedArrayBufferRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  const content = file.content;
  if (!/\b(?:SharedArrayBuffer|crossOriginIsolated)\b/.test(content)) return null;
  if (
    includesHeader(content, "Cross-Origin-Opener-Policy") &&
    includesHeader(content, "Cross-Origin-Embedder-Policy")
  ) {
    return null;
  }

  return makeRisk(file, {
    line: lineForPattern(content, /\b(?:SharedArrayBuffer|crossOriginIsolated)\b/),
    header: "COOP/COEP",
    headerIssue: "cross-origin isolation headers are missing",
    missingControl: "Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy",
    problem:
      "A browser feature requiring cross-origin isolation is used without visible COOP/COEP headers.",
    evidence: ["SharedArrayBuffer or crossOriginIsolated usage is visible"],
    severity: "warning",
    confidence: "medium",
    recommendation:
      "Add Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy where cross-origin isolation is required.",
  });
}

function responseOrderRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  const content = file.content;
  const responseIndex = firstIndex(content, [RESPONSE_SINK_RE, /\breturn\s+response\b/i]);
  const headerIndex = firstIndex(content, [LATE_HEADER_MUTATION_RE]);

  if (responseIndex < 0 || headerIndex < 0 || headerIndex < responseIndex) {
    return null;
  }

  return makeRisk(file, {
    line: lineNumberForIndex(content, headerIndex),
    header: "security response headers",
    headerIssue: "headers are written after response construction or send",
    missingControl: "security headers applied before the response leaves the handler",
    problem:
      "Security headers are added too late to reliably protect the client-visible response.",
    evidence: ["response sink appears before header mutation"],
    severity: "warning",
    confidence: "medium",
    recommendation:
      "Build or mutate the response headers before returning, sending, or streaming the response.",
  });
}

function helperUsageRisk(file: ClassifiedFile): SecurityHeaderRisk | null {
  const content = file.content;

  if (!UNUSED_HEADER_HELPER_RE.test(content)) return null;
  if (hasRequiredBaselineHeaders(content) && /headers\s*:|\.headers\.set|setHeader|reply\.header|res\.set/.test(content)) {
    return null;
  }

  return makeRisk(file, {
    line: lineForPattern(content, UNUSED_HEADER_HELPER_RE),
    header: "security response headers",
    headerIssue: "security header helper result is ignored",
    missingControl: "applied security header helper before response",
    problem:
      "A security header helper is called but its result is not attached to the client-visible response.",
    evidence: ["header helper call is unused or not passed to the response"],
    severity: "warning",
    confidence: "medium",
    recommendation:
      "Pass the helper result into the response headers or apply it before returning the response.",
  });
}

function missingBrowserBaselineRisk(
  file: ClassifiedFile,
  projectFiles: readonly ClassifiedFile[],
): SecurityHeaderRisk | null {
  const route = inferSurface(file);
  const content = file.content;
  const path = normalizedPath(file);

  if (!isHtmlResponse(file)) return null;
  if (
    file.roles.includes(FileRole.PAGE) &&
    !RESPONSE_SINK_RE.test(content) &&
    !HEADER_WRITE_RE.test(content)
  ) {
    return null;
  }
  if (!SENSITIVE_ROUTE_RE.test(path) && !/text\/html|<html|<!doctype/i.test(content)) {
    return null;
  }
  if (LOW_RISK_ROUTE_RE.test(path)) return null;
  if (hasCompleteSecurityHeaderCoverage(content)) return null;
  if (hasUnresolvedHeaderInfrastructure(content)) return null;
  if (projectHasHeaderCoverage(route, projectFiles)) return null;

  const missing = getMissingRequiredHeaders(content);

  return makeRisk(file, {
    line: lineForPattern(content, RESPONSE_SINK_RE),
    header: "baseline browser security headers",
    headerIssue: `browser-facing surface missing ${missing.join(", ") || "baseline headers"}`,
    missingControl: "server-side security headers on the browser response",
    problem:
      "A sensitive browser-facing surface is returned without visible baseline security headers.",
    evidence: [
      `no matching next.config, middleware, hosting, CDN, or reverse-proxy header coverage was proven for ${route}`,
    ],
    severity: "warning",
    confidence: "medium",
    recommendation:
      "Add baseline browser security headers in route, middleware, Next.js headers(), hosting, CDN, or reverse-proxy configuration.",
  });
}

function analyzeNextConfig(
  file: ClassifiedFile,
  projectFiles: readonly ClassifiedFile[],
): SecurityHeaderRisk[] {
  const content = file.content;
  const risks: SecurityHeaderRisk[] = [];
  const hasHeaders = hasHeadersFunction(content);
  const missingRequired = getMissingRequiredHeaders(content);

  if (!hasHeaders && projectHasHeaderCoverage("/dashboard", projectFiles)) {
    return [];
  }

  if (!hasHeaders) {
    risks.push(
      makeRisk(file, {
        line: 1,
        header: "baseline browser security headers",
        headerIssue: "next.config exists without headers()",
        missingControl: "Next.js headers() or matching hosting-level header configuration",
        problem:
          "next.config exists but no headers() function was found for browser security headers.",
        evidence: [
          "next.config exists but no headers() function was found for browser security headers",
          "Checked project config only; CDN, hosting, or reverse-proxy headers were not proven absent",
        ],
        severity: "warning",
        confidence: "medium",
        recommendation:
          "Add a headers() function or visible hosting/CDN/reverse-proxy header configuration with baseline browser security headers.",
      }),
    );
  } else if (missingRequired.length > 0) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, /\bheaders\s*\(/),
        header: "baseline browser security headers",
        headerIssue: `headers() exists but missing required security headers: ${missingRequired.join(", ")}`,
        missingControl: "complete baseline security header set",
        problem:
          "Next.js headers() is present but does not visibly set the baseline browser security headers.",
        evidence: [
          `headers() exists but missing required security headers: ${missingRequired.join(", ")}`,
        ],
        severity: "warning",
        confidence: "medium",
        recommendation:
          "Include X-Frame-Options or frame-ancestors, X-Content-Type-Options: nosniff, and Referrer-Policy in the global header set.",
      }),
    );
  }

  if (hasHeaders && !configHasGlobalCoverage(content) && /source\s*:\s*["'`]\/api\b/i.test(content)) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, /source\s*:/i),
        header: "baseline browser security headers",
        headerIssue: "headers() matcher appears to cover API routes but not browser pages",
        missingControl: "matcher covering browser-facing routes",
        problem:
          "Security headers are configured for a route pattern that does not cover normal browser pages.",
        evidence: ["Next.js headers source is scoped to /api"],
        severity: "warning",
        confidence: "medium",
        recommendation:
          "Use a matcher such as /(.*) or add matching browser-route header coverage.",
      }),
    );
  }

  return [...risks, ...weakHeaderValueRisks(file)];
}

function analyzeHostingConfig(file: ClassifiedFile): SecurityHeaderRisk[] {
  const content = file.content;
  const risks = weakHeaderValueRisks(file);

  if (/cloudflare|cdn|gateway|edge|reverseproxy|reverse-proxy|managed/i.test(content) && !hasRequiredBaselineHeaders(content)) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, /cloudflare|cdn|gateway|edge|reverseproxy|reverse-proxy|managed/i),
        header: "gateway security headers",
        headerIssue: "edge header coverage is ambiguous",
        missingControl: "provable deployed baseline header policy",
        problem:
          "A gateway/header policy is referenced but this file does not prove the effective security headers.",
        evidence: ["edge or CDN security header configuration needs manual review"],
        severity: "info",
        confidence: "low",
        recommendation:
          "Verify the deployed response or model the CDN/header policy with explicit baseline headers.",
      }),
    );

    return risks;
  }

  if (/\bheaders\b|X-Frame-Options|Content-Security-Policy|Referrer-Policy|_headers/i.test(content)) {
    const missing = getMissingRequiredHeaders(content);
    if (missing.length > 0 && /(?:\/\*|\/\(.\*\)|\/:path\*|\/admin|\/dashboard)/i.test(content)) {
      risks.push(
        makeRisk(file, {
          line: lineForPattern(content, /headers|\/\*|X-Frame-Options|Content-Security-Policy/i),
          header: "baseline browser security headers",
          headerIssue: `hosting header config missing ${missing.join(", ")}`,
          missingControl: "complete baseline headers in hosting/CDN config",
          problem:
            "Hosting-level browser header configuration is present but incomplete for browser-facing routes.",
          evidence: [`missing headers: ${missing.join(", ")}`],
          severity: "warning",
          confidence: "medium",
          recommendation:
            "Add the missing baseline headers to the hosting, CDN, or reverse-proxy header rule.",
        }),
      );
    }
  }

  return risks;
}

function analyzeMiddleware(file: ClassifiedFile): SecurityHeaderRisk[] {
  const content = file.content;
  const risks = weakHeaderValueRisks(file);

  if (
    hasCompleteSecurityHeaderCoverage(content) &&
    sourcePatternsFromConfig(content).length > 0 &&
    !configCoversRoute(content, "/dashboard")
  ) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, /\bmatcher\s*:/i),
        header: "baseline browser security headers",
        headerIssue: "middleware matcher misses protected browser routes",
        missingControl: "middleware matcher covering browser-facing routes",
        problem:
          "Security headers are set in middleware, but the matcher does not cover protected browser pages.",
        evidence: ["middleware matcher does not cover /dashboard-like browser routes"],
        severity: "warning",
        confidence: "medium",
        recommendation:
          "Extend the middleware matcher or move the header policy to global Next.js/hosting configuration.",
      }),
    );
  }

  if (/nextSafeMiddleware|withSecurityHeaders|secureHeaders/i.test(content) && !/matcher\s*:|NextResponse\.next\(\s*\{\s*headers/i.test(content)) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(content, /nextSafeMiddleware|withSecurityHeaders|secureHeaders/i),
        header: "middleware security headers",
        headerIssue: "middleware helper coverage is unresolved",
        missingControl: "provable matcher and applied response headers",
        problem:
          "Security header middleware is referenced, but local code does not prove route coverage or application.",
        evidence: ["unresolved middleware helper requires manual review"],
        severity: "info",
        confidence: "low",
        recommendation:
          "Verify the helper applies headers before response and that the matcher covers browser routes.",
      }),
    );
  }

  return risks;
}

function analyzeCodeSurface(
  file: ClassifiedFile,
  projectFiles: readonly ClassifiedFile[],
): SecurityHeaderRisk[] {
  if (LOW_RISK_ROUTE_RE.test(normalizedPath(file))) return [];

  const risks: SecurityHeaderRisk[] = [
    ...weakHeaderValueRisks(file),
    unresolvedHeaderInfrastructureRisk(file),
    cookieHeaderRisk(file),
    cacheHeaderRisk(file),
    missingDownloadHeaderRisk(file),
    sharedArrayBufferRisk(file),
    responseOrderRisk(file),
    helperUsageRisk(file),
    missingBrowserBaselineRisk(file, projectFiles),
  ].filter((risk): risk is SecurityHeaderRisk => Boolean(risk));

  if (
    risks.length === 0 &&
    SAFE_HEADER_HELPER_RE.test(file.content) &&
    !hasCompleteSecurityHeaderCoverage(file.content) &&
    isHtmlResponse(file)
  ) {
    risks.push(
      makeRisk(file, {
        line: lineForPattern(file.content, SAFE_HEADER_HELPER_RE),
        header: "browser security headers",
        headerIssue: "security header helper behavior is unresolved",
        missingControl: "visible baseline headers or resolved helper behavior",
        problem:
          "A security header helper is used, but local analysis cannot prove which headers are applied.",
        evidence: ["unresolved header helper requires manual review"],
        severity: "info",
        confidence: "low",
        recommendation:
          "Ensure the helper applies baseline browser security headers before the response.",
      }),
    );
  }

  return risks;
}

export const securityConfigV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,

  detect(
    file: ClassifiedFile,
    projectFiles: ClassifiedFile[] = [],
  ): AuditV2DetectionResult[] {
    if (isSafeFile(file)) return [];
    if (!isRelevantCodeSurface(file) && !isHostingHeaderConfig(file)) return [];

    const risks = (() => {
      if (isNextConfig(file)) return analyzeNextConfig(file, projectFiles);
      if (isHostingHeaderConfig(file)) return analyzeHostingConfig(file);
      if (isMiddleware(file)) return analyzeMiddleware(file);

      return analyzeCodeSurface(file, projectFiles);
    })();

    return risks.slice(0, 3).map(toFinding);
  },
};
