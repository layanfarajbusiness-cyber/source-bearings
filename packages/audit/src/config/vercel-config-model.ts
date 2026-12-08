import {
  HEADER_ALIASES,
  REQUIRED_VERCEL_SECURITY_HEADERS,
  SENSITIVE_ENV_NAME_PATTERN,
} from "./vercel/vercel-config-constants";
const CONTENT_SECURITY_POLICY = "content-security-policy";
const CRITICAL_TEXT = "critical";
export { REQUIRED_VERCEL_SECURITY_HEADERS } from "./vercel/vercel-config-constants";

import {
  collectVercelHeaderRules,
  collectVercelRedirectRules,
  collectVercelRewriteRules,
  findLineForText,
  isRecord,
  safeJsonParse,
} from "./vercel/vercel-config-collectors";

export {
  collectVercelHeaderRules,
  collectVercelRedirectRules,
  collectVercelRewriteRules,
} from "./vercel/vercel-config-collectors";

import type {
  VercelConfigFile,
  VercelConfigModel,
  VercelConfigRisk,
  VercelConfigSummary,
  VercelHeader,
  VercelHeaderRule,
  VercelRedirectRule,
  VercelRewriteRule,
} from "./vercel/vercel-config-types";
export type {
  VercelConfigFile,
  VercelConfigModel,
  VercelConfigRisk,
  VercelConfigRiskKind,
  VercelConfigSummary,
  VercelHeader,
  VercelHeaderRule,
  VercelRedirectRule,
  VercelRewriteRule,
} from "./vercel/vercel-config-types";

export function analyzeVercelConfig(file: VercelConfigFile): VercelConfigModel {
  let jsonParseFailed = false;

  try {
    JSON.parse(file.content);
  } catch {
    jsonParseFailed = true;
  }

  const parsed = safeJsonParse(file.content);

  if (jsonParseFailed || !isRecord(parsed)) {
    const risks: VercelConfigRisk[] = [
      {
        kind: "missing_security_header",
        severity: "high",
        confidence: "low",
        line: 1,
        text: "Invalid or unreadable vercel.json",
        reason:
          "The vercel.json file could not be parsed, so procli cannot verify security headers, rewrites, redirects, functions, or environment exposure.",
      },
    ];

    return {
      filePath: normalizePath(file.path),
      headers: [],
      redirects: [],
      rewrites: [],
      configuredSecurityHeaders: [],
      missingSecurityHeaders: [...REQUIRED_VERCEL_SECURITY_HEADERS],
      risks,
      summary: buildVercelConfigSummary({
        headers: [],
        redirects: [],
        rewrites: [],
        configuredSecurityHeaders: [],
        missingSecurityHeaders: [...REQUIRED_VERCEL_SECURITY_HEADERS],
        risks,
      }),
    };
  }

  const headers = collectVercelHeaderRules(parsed, file.content);
  const redirects = collectVercelRedirectRules(parsed, file.content);
  const rewrites = collectVercelRewriteRules(parsed, file.content);
  const configuredSecurityHeaders = getConfiguredSecurityHeaders(headers);
  const missingSecurityHeaders = getMissingSecurityHeaders(
    configuredSecurityHeaders,
  );

  const risks = [
    ...inferHeaderRisks({
      headers,
      configuredSecurityHeaders,
      missingSecurityHeaders,
    }),
    ...inferRedirectRisks(redirects),
    ...inferRewriteRisks(rewrites),
    ...inferEnvRisks(parsed, file.content),
    ...inferFunctionRisks(parsed, file.content),
  ].sort(sortRisks);

  return {
    filePath: normalizePath(file.path),
    headers,
    redirects,
    rewrites,
    configuredSecurityHeaders,
    missingSecurityHeaders,
    risks,
    summary: buildVercelConfigSummary({
      headers,
      redirects,
      rewrites,
      configuredSecurityHeaders,
      missingSecurityHeaders,
      risks,
    }),
  };
}

export function getConfiguredSecurityHeaders(
  rules: VercelHeaderRule[],
): string[] {
  const configured = new Set<string>();

  for (const rule of rules) {
    for (const header of rule.headers) {
      const canonical = HEADER_ALIASES.get(normalizeHeaderKey(header.key));

      if (canonical) {
        configured.add(canonical);
      }
    }
  }

  return [...configured].sort();
}

export function getMissingSecurityHeaders(
  configuredHeaders: string[],
): string[] {
  const configured = new Set(configuredHeaders);

  return REQUIRED_VERCEL_SECURITY_HEADERS.filter(
    (header) => !configured.has(header),
  );
}

export function inferHeaderRisks(input: {
  headers: VercelHeaderRule[];
  configuredSecurityHeaders: string[];
  missingSecurityHeaders: string[];
}): VercelConfigRisk[] {
  const risks: VercelConfigRisk[] = [];

  for (const header of input.missingSecurityHeaders) {
    risks.push({
      kind: "missing_security_header",
      severity: header === CONTENT_SECURITY_POLICY ? "high" : "warning",
      confidence: "high",
      line: 1,
      text: `Missing security header: ${header}`,
      headerKey: header,
      reason: `vercel.json does not visibly configure ${header}.`,
    });
  }

  for (const rule of input.headers) {
    if (
      isApiHeaderRule(rule.source) &&
      getMissingSecurityHeaders(getConfiguredSecurityHeaders([rule])).length > 0
    ) {
      risks.push({
        kind: "public_api_without_headers",
        severity: "high",
        confidence: "medium",
        line: rule.line,
        text: rule.text,
        reason:
          "A Vercel header rule targets public API routes but does not visibly apply the full baseline security header set to that API surface.",
      });
    }
  }

  for (const rule of input.headers) {
    for (const header of rule.headers) {
      const normalizedKey = normalizeHeaderKey(header.key);

      if (
        normalizedKey === CONTENT_SECURITY_POLICY ||
        normalizedKey === "content-security-policy-report-only"
      ) {
        risks.push(...inferCspRisks(header, rule.line));
      }

      if (
        normalizedKey === "access-control-allow-origin" &&
        header.value.trim() === "*"
      ) {
        risks.push({
          kind: "overbroad_cors",
          severity: "warning",
          confidence: "high",
          line: rule.line,
          text: `${header.key}: ${header.value}`,
          headerKey: normalizedKey,
          reason:
            "Access-Control-Allow-Origin is set to '*'. This can be acceptable for intentionally public read-only APIs, but it is risky for authenticated or sensitive endpoints.",
        });
      }

      if (
        normalizedKey === "x-powered-by" &&
        /next|vercel|express|true/i.test(header.value)
      ) {
        risks.push({
          kind: "dangerous_powered_by_header",
          severity: "info",
          confidence: "medium",
          line: rule.line,
          text: `${header.key}: ${header.value}`,
          headerKey: normalizedKey,
          reason:
            "The configuration appears to expose framework or hosting information through X-Powered-By.",
        });
      }
    }

    if (
      rule.source.includes("/api/") &&
      !rule.headers.some(
        (header) =>
          normalizeHeaderKey(header.key) === CONTENT_SECURITY_POLICY,
      )
    ) {
      risks.push({
        kind: "public_api_without_headers",
        severity: "warning",
        confidence: "medium",
        line: rule.line,
        text: rule.text,
        reason:
          "An API route header rule exists but does not include a Content Security Policy. This may be fine for JSON APIs, but the baseline browser header posture is incomplete.",
      });
    }
  }

  return risks;
}

export function inferCspRisks(
  header: VercelHeader,
  line: number,
): VercelConfigRisk[] {
  const risks: VercelConfigRisk[] = [];
  const value = header.value.toLowerCase();

  const unsafeTokens = [
    "'unsafe-inline'",
    "'unsafe-eval'",
    "*",
    "data:",
    "http:",
  ];

  const presentUnsafeTokens = unsafeTokens.filter((token) =>
    token === "*" ? /(^|\s)\*(\s|;|$)/.test(value) : value.includes(token),
  );

  if (presentUnsafeTokens.length > 0) {
    risks.push({
      kind: "unsafe_csp",
      severity: value.includes("'unsafe-eval'") ? "high" : "warning",
      confidence: "high",
      line,
      text: `${header.key}: ${header.value}`,
      headerKey: normalizeHeaderKey(header.key),
      reason: `The Content Security Policy contains unsafe source tokens: ${presentUnsafeTokens.join(
        ", ",
      )}.`,
    });
  }

  if (!/\bdefault-src\b/.test(value)) {
    risks.push({
      kind: "unsafe_csp",
      severity: "warning",
      confidence: "medium",
      line,
      text: `${header.key}: ${header.value}`,
      headerKey: normalizeHeaderKey(header.key),
      reason:
        "The Content Security Policy does not visibly define default-src, which weakens the baseline policy.",
    });
  }

  return risks;
}

export function inferRedirectRisks(
  redirects: VercelRedirectRule[],
): VercelConfigRisk[] {
  const risks: VercelConfigRisk[] = [];

  for (const redirect of redirects) {
    if (isExternalUrl(redirect.destination)) {
      risks.push({
        kind: "unsafe_redirect",
        severity: "warning",
        confidence: "medium",
        line: redirect.line,
        text: redirect.text,
        reason:
          "This redirect points to an external URL. External redirects can become phishing or open-redirect risks if user-controlled values are involved.",
      });
    }

    if (
      redirect.destination.includes(":path") &&
      isExternalUrl(redirect.destination)
    ) {
      risks.push({
        kind: "unsafe_redirect",
        severity: "high",
        confidence: "medium",
        line: redirect.line,
        text: redirect.text,
        reason:
          "This redirect forwards path parameters to an external destination. Review carefully for open-redirect behavior.",
      });
    }
  }

  return risks;
}

export function inferRewriteRisks(
  rewrites: VercelRewriteRule[],
): VercelConfigRisk[] {
  const risks: VercelConfigRisk[] = [];

  for (const rewrite of rewrites) {
    if (isExternalUrl(rewrite.destination)) {
      risks.push({
        kind: "external_rewrite",
        severity: "warning",
        confidence: "medium",
        line: rewrite.line,
        text: rewrite.text,
        reason:
          "This rewrite proxies traffic to an external destination. Review authentication, method forwarding, headers, and whether secrets/cookies could be forwarded unintentionally.",
      });
    }

    if (
      isExternalUrl(rewrite.destination) &&
      (rewrite.source.includes(":path") ||
        rewrite.destination.includes(":path"))
    ) {
      risks.push({
        kind: "external_rewrite",
        severity: "high",
        confidence: "medium",
        line: rewrite.line,
        text: rewrite.text,
        reason:
          "This rewrite forwards dynamic path data to an external destination. Review for proxy abuse and unintended data forwarding.",
      });
    }
  }

  return risks;
}

export function inferEnvRisks(
  parsed: Record<string, unknown>,
  rawContent: string,
): VercelConfigRisk[] {
  const env = isRecord(parsed.env) ? parsed.env : {};
  const buildConfig = isRecord(parsed.build) ? parsed.build : {};
  const buildEnv = isRecord(buildConfig.env) ? buildConfig.env : {};
  const combined = {
    ...env,
    ...buildEnv,
  };

  const risks: VercelConfigRisk[] = [];

  for (const [name, value] of Object.entries(combined)) {
    if (!SENSITIVE_ENV_NAME_PATTERN.test(name)) {
      continue;
    }

    risks.push({
      kind: "sensitive_env_exposed",
      severity: name.startsWith("NEXT_PUBLIC_") ? CRITICAL_TEXT : "high",
      confidence: "high",
      line: findLineForText(rawContent, name),
      text: `${name}: ${String(value)}`,
      reason: name.startsWith("NEXT_PUBLIC_")
        ? "A sensitive-looking environment variable is prefixed with NEXT_PUBLIC_, which makes it client-exposed in Next.js."
        : "A sensitive-looking environment variable appears directly in vercel.json. Secrets should normally be managed through Vercel project environment settings, not committed config files.",
    });
  }

  return risks;
}

export function inferFunctionRisks(
  parsed: Record<string, unknown>,
  rawContent: string,
): VercelConfigRisk[] {
  const functions = isRecord(parsed.functions) ? parsed.functions : {};
  const risks: VercelConfigRisk[] = [];

  for (const [pattern, config] of Object.entries(functions)) {
    if (!isRecord(config)) {
      continue;
    }

    const maxDuration =
      typeof config.maxDuration === "number" ? config.maxDuration : null;

    if (maxDuration !== null && maxDuration > 60) {
      risks.push({
        kind: "function_timeout_too_high",
        severity: "warning",
        confidence: "high",
        line: findLineForText(rawContent, pattern),
        text: `${pattern}: maxDuration ${maxDuration}`,
        reason:
          "A serverless function has a high maxDuration. Long-running functions can increase cost and abuse impact if rate limiting or authentication is weak.",
      });
    }
  }

  return risks;
}

export function buildVercelConfigSummary(input: {
  headers: VercelHeaderRule[];
  redirects: VercelRedirectRule[];
  rewrites: VercelRewriteRule[];
  configuredSecurityHeaders: string[];
  missingSecurityHeaders: string[];
  risks: VercelConfigRisk[];
}): VercelConfigSummary {
  return {
    headerRuleCount: input.headers.length,
    redirectRuleCount: input.redirects.length,
    rewriteRuleCount: input.rewrites.length,
    configuredHeaderCount: input.configuredSecurityHeaders.length,
    missingHeaderCount: input.missingSecurityHeaders.length,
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

export function isVercelConfigFile(path: string): boolean {
  return normalizePath(path).endsWith("vercel.json");
}

export function isApiHeaderRule(source: string): boolean {
  const normalized = source.trim().toLowerCase();

  return (
    normalized === "/api" ||
    normalized === "api" ||
    normalized.startsWith("/api/") ||
    normalized.startsWith("api/") ||
    normalized.includes("/api/:path") ||
    normalized.includes("api/:path") ||
    normalized.includes("/api/(.*)") ||
    normalized.includes("api/(.*)")
  );
}

export function normalizeHeaderKey(input: string): string {
  return input.trim().toLowerCase();
}

export function normalizePath(input: string): string {
  return input
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function isExternalUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function sortRisks(a: VercelConfigRisk, b: VercelConfigRisk): number {
  return (
    riskSeverityScore(b.severity) - riskSeverityScore(a.severity) ||
    a.line - b.line ||
    a.kind.localeCompare(b.kind)
  );
}

function riskSeverityScore(severity: VercelConfigRisk["severity"]): number {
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
