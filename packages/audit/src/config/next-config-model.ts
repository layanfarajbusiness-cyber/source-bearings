import {
  normalizeAuditHeaderKey,
  normalizeAuditPath,
} from "../shared/normalization";
const DANGEROUS_IMAGE_REMOTE_PATTERN_ID = "dangerous_image_remote_pattern";
const UNSAFE_CSP_ID = "unsafe_csp";
const CRITICAL_TEXT = "critical";
const THRESHOLD_237 = 237;
const THRESHOLD_240 = 240;
const HTTP_STATUS_500 = 500;
const THRESHOLD_1024 = 1024;

const CONTENT_SECURITY_POLICY = "content-security-policy";
const X_FRAME_OPTIONS = "x-frame-options";
const X_CONTENT_TYPE_OPTIONS = "x-content-type-options";
const REFERRER_POLICY = "referrer-policy";
const PERMISSIONS_POLICY = "permissions-policy";
export type NextConfigFile = {
  path: string;
  content: string;
};

export type NextSecurityHeader = {
  key: string;
  value: string;
};

export type NextHeadersRule = {
  source: string;
  headers: NextSecurityHeader[];
  line: number;
  text: string;
};

export type NextConfigSecurityRiskKind =
  | "missing_headers_function"
  | "missing_security_header"
  | "unsafe_csp"
  | "dangerous_powered_by_header"
  | "typescript_errors_ignored"
  | "eslint_ignored_during_build"
  | "dangerous_image_remote_pattern"
  | "server_actions_body_size_too_large"
  | "experimental_server_actions_without_controls";

export type NextConfigSecurityRisk = {
  kind: NextConfigSecurityRiskKind;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  line: number;
  text: string;
  headerKey?: string;
  reason: string;
};

export type NextConfigModel = {
  filePath: string;
  hasHeadersFunction: boolean;
  headersRules: NextHeadersRule[];
  configuredSecurityHeaders: string[];
  missingSecurityHeaders: string[];
  risks: NextConfigSecurityRisk[];
  summary: NextConfigSummary;
};

export type NextConfigSummary = {
  configuredHeaderCount: number;
  missingHeaderCount: number;
  riskCount: number;
  criticalRiskCount: number;
  highRiskCount: number;
  warningRiskCount: number;
  infoRiskCount: number;
};

export const REQUIRED_SECURITY_HEADERS = [
  CONTENT_SECURITY_POLICY,
  X_FRAME_OPTIONS,
  X_CONTENT_TYPE_OPTIONS,
  REFERRER_POLICY,
  PERMISSIONS_POLICY,
] as const;

const HEADER_ALIASES = new Map<string, string>([
  [CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY],
  ["content-security-policy-report-only", CONTENT_SECURITY_POLICY],
  [X_FRAME_OPTIONS, X_FRAME_OPTIONS],
  [X_CONTENT_TYPE_OPTIONS, X_CONTENT_TYPE_OPTIONS],
  [REFERRER_POLICY, REFERRER_POLICY],
  [PERMISSIONS_POLICY, PERMISSIONS_POLICY],
  ["strict-transport-security", "strict-transport-security"],
]);

export function analyzeNextConfig(file: NextConfigFile): NextConfigModel {
  const normalizedPath = normalizeAuditPath(file.path);
  const content = stripComments(file.content);

  const headersRules = collectNextHeadersRules(content);
  const configuredSecurityHeaders = getConfiguredSecurityHeaders(headersRules);
  const missingSecurityHeaders = getMissingSecurityHeaders(
    configuredSecurityHeaders,
  );

  const risks = [
    ...inferHeaderRisks({
      content,
      headersRules,
      configuredSecurityHeaders,
      missingSecurityHeaders,
    }),
    ...inferBuildConfigRisks(content),
    ...inferImageConfigRisks(content),
    ...inferServerActionRisks(content),
  ].sort(sortRisks);

  return {
    filePath: normalizedPath,
    hasHeadersFunction: hasHeadersFunction(content),
    headersRules,
    configuredSecurityHeaders,
    missingSecurityHeaders,
    risks,
    summary: buildNextConfigSummary({
      configuredSecurityHeaders,
      missingSecurityHeaders,
      risks,
    }),
  };
}

export function collectNextHeadersRules(content: string): NextHeadersRule[] {
  const normalized = stripComments(content);
  const rules: NextHeadersRule[] = [];

  const sourcePattern = /\bsource\s*:\s*["'`]([^"'`]+)["'`]/g;

  for (const match of normalized.matchAll(sourcePattern)) {
    const source = match[1] ?? "";
    const sourceIndex = match.index ?? 0;
    const afterSource = normalized.slice(sourceIndex);

    const headersArray = extractPropertyArray(afterSource, "headers");

    if (!source || !headersArray) {
      continue;
    }

    rules.push({
      source,
      headers: collectSecurityHeadersFromHeaderArray(headersArray),
      line: lineNumberForIndex(normalized, sourceIndex),
      text:
        extractNearestObjectAround(normalized, sourceIndex)?.trim() ??
        afterSource.slice(0, HTTP_STATUS_500).trim(),
    });
  }

  if (rules.length > 0) {
    return rules;
  }

  const fallbackHeaders = collectSecurityHeadersFromHeaderArray(normalized);

  if (hasHeadersFunction(normalized) && fallbackHeaders.length > 0) {
    return [
      {
        source: "/:path*",
        headers: fallbackHeaders,
        line: lineNumberForIndex(
          normalized,
          normalized.search(/\bheaders\s*(?:\(|:)/),
        ),
        text: normalized.trim(),
      },
    ];
  }

  return [];
}

export function collectSecurityHeadersFromHeaderArray(
  headersBlock: string,
): NextSecurityHeader[] {
  const headers: NextSecurityHeader[] = [];

  const objectPattern =
    /\{\s*key\s*:\s*["'`]([^"'`]+)["'`]\s*,\s*value\s*:\s*([`"'])([\s\S]*?)\2\s*,?\s*\}/g;

  for (const match of headersBlock.matchAll(objectPattern)) {
    headers.push({
      key: match[1] ?? "",
      value: match[3] ?? "",
    });
  }

  return dedupeHeaders(headers);
}

function extractPropertyArray(
  block: string,
  propertyName: string,
): string | null {
  const propertyMatch = new RegExp(`\\b${propertyName}\\s*:\\s*\\[`).exec(
    block,
  );

  if (!propertyMatch) {
    return null;
  }

  const arrayStart = block.indexOf("[", propertyMatch.index);
  return extractBalanced(block, arrayStart, "[", "]");
}

function extractNearestObjectAround(
  text: string,
  index: number,
): string | null {
  const start = text.lastIndexOf("{", index);

  if (start === -1) {
    return null;
  }

  return extractBalanced(text, start, "{", "}");
}

function extractBalanced(
  text: string,
  startIndex: number,
  openChar: string,
  closeChar: string,
): string | null {
  if (startIndex < 0 || text[startIndex] !== openChar) {
    return null;
  }

  let depth = 0;
  let quote: string | null = null;
  let escaped = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index];

    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }

      if (char === "\\") {
        escaped = true;
        continue;
      }

      if (char === quote) {
        quote = null;
      }

      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }

    if (char === openChar) {
      depth += 1;
    } else if (char === closeChar) {
      depth -= 1;

      if (depth === 0) {
        return text.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

export function getConfiguredSecurityHeaders(
  rules: NextHeadersRule[],
): string[] {
  const configured = new Set<string>();

  for (const rule of rules) {
    for (const header of rule.headers) {
      const normalized = normalizeAuditHeaderKey(header.key);
      const canonical = HEADER_ALIASES.get(normalized);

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

  return REQUIRED_SECURITY_HEADERS.filter((header) => !configured.has(header));
}

export function hasHeadersFunction(content: string): boolean {
  return /\bheaders\s*(?:\(|:)/.test(stripComments(content));
}

export function inferHeaderRisks(input: {
  content: string;
  headersRules: NextHeadersRule[];
  configuredSecurityHeaders: string[];
  missingSecurityHeaders: string[];
}): NextConfigSecurityRisk[] {
  const risks: NextConfigSecurityRisk[] = [];

  if (!hasHeadersFunction(input.content)) {
    risks.push({
      kind: "missing_headers_function",
      severity: "high",
      confidence: "high",
      line: 1,
      text: "next.config does not define headers()",
      reason:
        "No headers() function was found. Production Next.js apps should explicitly configure baseline browser security headers.",
    });

    return risks;
  }

  for (const header of input.missingSecurityHeaders) {
    risks.push({
      kind: "missing_security_header",
      severity: header === CONTENT_SECURITY_POLICY ? "high" : "warning",
      confidence: "high",
      line: 1,
      text: `Missing security header: ${header}`,
      headerKey: header,
      reason: `The Next.js headers configuration does not visibly set ${header}.`,
    });
  }

  for (const rule of input.headersRules) {
    for (const header of rule.headers) {
      const normalizedKey = normalizeAuditHeaderKey(header.key);

      if (
        normalizedKey === CONTENT_SECURITY_POLICY ||
        normalizedKey === "content-security-policy-report-only"
      ) {
        risks.push(...inferCspRisks(header, rule.line));
      }

      if (
        normalizedKey === "x-powered-by" &&
        /next|express|true/i.test(header.value)
      ) {
        risks.push({
          kind: "dangerous_powered_by_header",
          severity: "info",
          confidence: "medium",
          line: rule.line,
          text: `${header.key}: ${header.value}`,
          headerKey: normalizedKey,
          reason:
            "The configuration appears to expose framework/runtime information through X-Powered-By.",
        });
      }
    }
  }

  return risks;
}

export function inferCspRisks(
  header: NextSecurityHeader,
  line: number,
): NextConfigSecurityRisk[] {
  const risks: NextConfigSecurityRisk[] = [];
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
      kind: UNSAFE_CSP_ID,
      severity: value.includes("'unsafe-eval'") ? "high" : "warning",
      confidence: "high",
      line,
      text: `${header.key}: ${header.value}`,
      headerKey: normalizeAuditHeaderKey(header.key),
      reason: `The Content Security Policy contains unsafe source tokens: ${presentUnsafeTokens.join(
        ", ",
      )}.`,
    });
  }

  if (!/\bdefault-src\b/.test(value)) {
    risks.push({
      kind: UNSAFE_CSP_ID,
      severity: "warning",
      confidence: "medium",
      line,
      text: `${header.key}: ${header.value}`,
      headerKey: normalizeAuditHeaderKey(header.key),
      reason:
        "The Content Security Policy does not visibly define default-src, which weakens the baseline policy.",
    });
  }

  return risks;
}

export function inferBuildConfigRisks(
  content: string,
): NextConfigSecurityRisk[] {
  const risks: NextConfigSecurityRisk[] = [];

  const typescriptIgnore =
    /typescript\s*:\s*\{[\s\S]*?ignoreBuildErrors\s*:\s*true/.exec(content);

  if (typescriptIgnore) {
    risks.push({
      kind: "typescript_errors_ignored",
      severity: "high",
      confidence: "high",
      line: lineNumberForIndex(content, typescriptIgnore.index),
      text: compact(typescriptIgnore[0]),
      reason:
        "ignoreBuildErrors allows production builds to pass even when TypeScript reports errors. This can hide security and correctness issues.",
    });
  }

  const eslintIgnore =
    /eslint\s*:\s*\{[\s\S]*?ignoreDuringBuilds\s*:\s*true/.exec(content);

  if (eslintIgnore) {
    risks.push({
      kind: "eslint_ignored_during_build",
      severity: "warning",
      confidence: "high",
      line: lineNumberForIndex(content, eslintIgnore.index),
      text: compact(eslintIgnore[0]),
      reason:
        "ignoreDuringBuilds allows production builds to pass even when lint rules fail. This may hide unsafe patterns.",
    });
  }

  return risks;
}

export function inferImageConfigRisks(
  content: string,
): NextConfigSecurityRisk[] {
  const risks: NextConfigSecurityRisk[] = [];

  const dangerouslyAllowSvg = /dangerouslyAllowSVG\s*:\s*true/.exec(content);

  if (dangerouslyAllowSvg) {
    risks.push({
      kind: DANGEROUS_IMAGE_REMOTE_PATTERN_ID,
      severity: "warning",
      confidence: "high",
      line: lineNumberForIndex(content, dangerouslyAllowSvg.index),
      text: compact(dangerouslyAllowSvg[0]),
      reason:
        "dangerouslyAllowSVG can expose SVG-based script/content risks unless strict CSP and content disposition are configured.",
    });
  }

  const wildcardHostname =
    /remotePatterns\s*:\s*\[[\s\S]*?hostname\s*:\s*["'`]\*\*?["'`]/.exec(
      content,
    ) ?? /domains\s*:\s*\[[\s\S]*?["'`]\*["'`]/.exec(content);

  if (wildcardHostname) {
    risks.push({
      kind: DANGEROUS_IMAGE_REMOTE_PATTERN_ID,
      severity: "warning",
      confidence: "high",
      line: lineNumberForIndex(content, wildcardHostname.index),
      text: compact(wildcardHostname[0]),
      reason:
        "The image configuration appears to allow wildcard remote image hosts. This expands the trusted external content surface.",
    });
  }

  return risks;
}

export function inferServerActionRisks(
  content: string,
): NextConfigSecurityRisk[] {
  const risks: NextConfigSecurityRisk[] = [];

  const serverActionsBlock = /serverActions\s*:\s*\{([\s\S]*?)\}/.exec(content);

  if (!serverActionsBlock) {
    return risks;
  }

  const block = serverActionsBlock[1] ?? "";
  const bodySizeMatch = /bodySizeLimit\s*:\s*["'`]([^"'`]+)["'`]/.exec(block);

  if (bodySizeMatch?.[1] && parseSizeToMb(bodySizeMatch[1]) > 5) {
    risks.push({
      kind: "server_actions_body_size_too_large",
      severity: "warning",
      confidence: "high",
      line: lineNumberForIndex(content, serverActionsBlock.index),
      text: compact(serverActionsBlock[0]),
      reason:
        "Server Actions bodySizeLimit appears larger than 5MB. Large body limits can increase abuse, memory pressure, and upload risk.",
    });
  }

  const allowedOriginsMatch = /allowedOrigins\s*:\s*\[([\s\S]*?)\]/.exec(block);

  if (!allowedOriginsMatch) {
    risks.push({
      kind: "experimental_server_actions_without_controls",
      severity: "warning",
      confidence: "medium",
      line: lineNumberForIndex(content, serverActionsBlock.index),
      text: compact(serverActionsBlock[0]),
      reason:
        "Server Actions are configured without a visible allowedOrigins control.",
    });
  }

  return risks;
}

export function buildNextConfigSummary(input: {
  configuredSecurityHeaders: string[];
  missingSecurityHeaders: string[];
  risks: NextConfigSecurityRisk[];
}): NextConfigSummary {
  return {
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

export function isNextConfigFile(path: string): boolean {
  const normalized = normalizeAuditPath(path);

  return (
    normalized.endsWith("next.config.js") ||
    normalized.endsWith("next.config.mjs") ||
    normalized.endsWith("next.config.ts") ||
    normalized.endsWith("next.config.cjs")
  );
}

function dedupeHeaders(headers: NextSecurityHeader[]): NextSecurityHeader[] {
  const seen = new Set<string>();
  const result: NextSecurityHeader[] = [];

  for (const header of headers) {
    const key = `${normalizeAuditHeaderKey(header.key)}:${header.value}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(header);
  }

  return result;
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

function parseSizeToMb(value: string): number {
  const normalized = value.trim().toLowerCase();
  const match = /^(\d+(?:\.\d+)?)\s*(kb|mb|gb)?$/.exec(normalized);

  if (!match?.[1]) {
    return 0;
  }

  const amount = Number(match[1]);
  const unit = match[2] ?? "mb";

  if (unit === "kb") {
    return amount / THRESHOLD_1024;
  }

  if (unit === "gb") {
    return amount * THRESHOLD_1024;
  }

  return amount;
}

function sortRisks(
  a: NextConfigSecurityRisk,
  b: NextConfigSecurityRisk,
): number {
  return (
    riskSeverityScore(b.severity) - riskSeverityScore(a.severity) ||
    a.line - b.line ||
    a.kind.localeCompare(b.kind)
  );
}

function riskSeverityScore(
  severity: NextConfigSecurityRisk["severity"],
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

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= THRESHOLD_240) {
    return value;
  }

  return `${value.slice(0, THRESHOLD_237)}...`;
}

export const normalizeHeaderKey = normalizeAuditHeaderKey;

export const normalizePath = normalizeAuditPath;
