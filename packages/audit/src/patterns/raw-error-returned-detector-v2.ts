import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import {
  isLineProductionReachable,
} from "../flow/production-reachability";

const RULE_ID = "SEC-ERROR-RAW-RETURN-001";
const RAW_ERROR_NAMES = "(?:error|err|e|exception|ex|originalError|lastError)";
const RAW_ERROR_FIELD =
  "(?:name|message|stack|cause|errors|issues|input|value|code|errno|syscall|path|digest|meta|details|response|config|request|headers|query|sql|stacktrace)";
const SAFE_PUBLIC_HELPER_RE =
  /\b(?:toPublicError|sanitizeError|safeErrorResponse|createErrorResponse|formatPublicError|redactError|publicErrorResponse|toProblemJson|safeProblemJson)\s*\(/i;
const UNKNOWN_ERROR_HELPER_RE =
  /\b(?:formatError|formatException|serializeError|buildErrorResponse|mapError|toClientError|handleErrorResponse)\s*\(\s*(?:error|err|e|exception|ex)\s*\)/i;
const LOGGING_ONLY_RE =
  /\b(?:console\.(?:error|warn|log|info|debug)|logger\.(?:error|warn|info|debug)|Sentry\.captureException|captureException|span\.recordException|recordException|otel\.recordException)\s*\(/i;
const ROUTE_METHOD_RE =
  /\bexport\s+(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/;
const CLIENT_VISIBLE_SINK_RE =
  /\b(?:NextResponse|Response)\.json\s*\(|\bnew\s+Response\s*\(|\bthrow\s+new\s+Response\s*\(|\b(?:redirect|permanentRedirect|NextResponse\.redirect|Response\.redirect)\s*\(|\bres(?:ponse)?(?:\s*\.\s*status\s*\([^)]*\))?\s*\.\s*(?:json|send|end)\s*\(|\breply\s*\.\s*send\s*\(|\bctx\s*\.\s*body\s*=|\bc\s*\.\s*(?:json|text)\s*\(|\breturn\s+\{|\bthrow\s+new\s+(?:TRPCError|DubApiError)\s*\(|\bextensions\s*:\s*\{|\bformatError\s*[:=]|\berrorFormatter\s*[:=]|<\s*(?:pre|code|div|section|p|span)\b/i;

type RawErrorRisk = {
  line: number;
  surface: string;
  surfaceType: string;
  errorSource: string;
  sink: string;
  exposedDetail: string;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  evidence: string[];
  manualReview?: boolean;
};

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

// Blanks the contents of single- and double-quoted string literals so that
// prose words inside a constant message (e.g. the word "config" in
// "Couldn't write the Procli config") are not mistaken for a raw error
// expression. Template literals are left intact so an interpolated `${error…}`
// remains analyzable — a raw error reference is always code, never the literal
// text inside a quoted constant.
function stripQuotedStrings(text: string): string {
  return text
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''");
}

function isSafeFilePath(path: string): boolean {
  const normalized = normalizePath(path)
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();

  return (
    /^(?:docs?|tests?|__tests__|fixtures?|examples?|mocks?)(?:\/|$)/.test(
      normalized,
    ) ||
    /(?:^|\/)(?:generated|migrations?|seeds?|__generated__)(?:\/|$)/.test(
      normalized,
    ) ||
    /\.(?:test|spec|stories)\.[jt]sx?$/.test(normalized)
  );
}

function pathInsideAppDirectory(path: string): string | null {
  const normalized = normalizePath(path);
  const marker = "src/app/";
  const markerIndex = normalized.indexOf(marker);

  if (markerIndex >= 0) {
    return normalized.slice(markerIndex + marker.length);
  }

  if (normalized.startsWith("app/")) {
    return normalized.slice("app/".length);
  }

  const nestedMarker = "/app/";
  const nestedIndex = normalized.indexOf(nestedMarker);
  if (nestedIndex >= 0) {
    return normalized.slice(nestedIndex + nestedMarker.length);
  }

  return null;
}

function isUrlRouteSegment(segment: string): boolean {
  return Boolean(segment) && !/^\([^)]+\)$/.test(segment) && !segment.startsWith("@");
}

function routePathFromAppFile(path: string): string | null {
  const appPath = pathInsideAppDirectory(path);
  if (!appPath) return null;

  const parts = appPath.split("/");
  if (parts.length <= 1) return "/";

  return `/${parts.slice(0, -1).filter(isUrlRouteSegment).join("/")}`;
}

function inferSurface(file: ClassifiedFile): string {
  const appRoute = routePathFromAppFile(file.path);
  if (appRoute) return appRoute;

  const normalized = normalizePath(file.path);
  const apiIndex = normalized.indexOf("/api/");
  if (apiIndex >= 0) return normalized.slice(apiIndex);

  const routeMatch = file.content.match(
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(\s*["'`]([^"'`]+)["'`]/i,
  );
  if (routeMatch?.[1]) return routeMatch[1];

  const controller = file.content.match(/@Controller\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/);
  if (controller?.[1]) return `/${controller[1].replace(/^\/+/, "")}`;

  return normalized;
}

function inferSurfaceType(file: ClassifiedFile): string {
  const content = file.content;
  const path = normalizePath(file.path).toLowerCase();

  if (file.roles.includes(FileRole.SERVER_ACTION) || /["']use server["']/.test(content)) {
    return "server-action";
  }
  if (/\b(?:publicProcedure|protectedProcedure|router)\s*\.(?:query|mutation)\s*\(/.test(content) || /\berrorFormatter\s*:/.test(content)) {
    return "trpc-procedure";
  }
  if (/\b(?:formatError|ApolloServer|GraphQL|originalError|stacktrace|extensions\.exception)\b/i.test(content)) {
    return "graphql-resolver";
  }
  if (/@(?:Catch|Controller|Get|Post|Put|Patch|Delete)\s*\(/.test(content)) {
    return "nest-handler";
  }
  if (/\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(/i.test(content)) {
    return "fastify-route";
  }
  if (/\bnew\s+Hono\s*\(|\bc\s*\.\s*(?:json|text)\s*\(/.test(content)) {
    return "hono-route";
  }
  if (/\bctx\s*\.\s*body\s*=|\bkoaRouter\s*\./i.test(content)) {
    return "koa-route";
  }
  if (/\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(content)) {
    return "express-route";
  }
  if (path.endsWith("/error.tsx") || path.endsWith("/error.jsx")) {
    return "error-page";
  }
  if (file.roles.includes(FileRole.PAGE)) return "page";

  return file.roles.includes(FileRole.API_ROUTE) ? "api-route" : "handler";
}

function isRelevantSurface(file: ClassifiedFile): boolean {
  if (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION)
  ) {
    return true;
  }

  if (file.roles.includes(FileRole.PAGE)) {
    return /(?:^|\/)error\.[jt]sx?$/.test(normalizePath(file.path).toLowerCase());
  }

  if (!file.roles.includes(FileRole.SERVICE)) {
    return false;
  }

  return (
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(/i.test(
      file.content,
    ) ||
    /\bnew\s+Hono\s*\(|\bctx\s*\.\s*body\s*=|@(?:Catch|Controller|Get|Post|Put|Patch|Delete)\s*\(/.test(
      file.content,
    ) ||
    /\b(?:formatError|errorFormatter|ApolloServer|GraphQLError|TRPCError)\b/i.test(
      file.content,
    )
  );
}

function lineNumberForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function statementAtLine(lines: string[], index: number, size = 14): string {
  const selected: string[] = [];
  let parenDepth = 0;
  let braceDepth = 0;

  for (let offset = 0; offset < size && index + offset < lines.length; offset += 1) {
    const line = lines[index + offset] ?? "";
    selected.push(line);

    for (const character of line) {
      if (character === "(") parenDepth += 1;
      if (character === ")") parenDepth -= 1;
      if (character === "{") braceDepth += 1;
      if (character === "}") braceDepth -= 1;
    }

    if (/;\s*$/.test(line) && parenDepth <= 0 && braceDepth <= 0) {
      break;
    }
  }

  return selected.join("\n");
}

function rawDetailLineOffset(text: string): number {
  const lines = text.split(/\r?\n/);

  for (const [index, line] of lines.entries()) {
    if (rawDetailExpression(line)) return index;
  }

  return 0;
}

function hasSafePublicMapping(text: string): boolean {
  if (SAFE_PUBLIC_HELPER_RE.test(text)) return true;

  return (
    /\b(?:publicMessage|safeMessage|publicCode|safeCode)\b/.test(text) ||
    /\b(?:fieldErrors|flatten\s*\(\s*\)\.fieldErrors|format\s*\(\s*\))\b/.test(text) &&
      !/\b(?:input|received|value|stack|cause|meta|details|response|config|request|headers)\b/i.test(text)
  );
}

function isGenericPublicErrorOnly(text: string): boolean {
  const rawField = rawDetailExpression(text);
  if (rawField) return false;

  return (
    /\b(?:NextResponse|Response)\.json\s*\(\s*\{\s*(?:error|message)\s*:\s*["'`](?:Something went wrong|Internal server error|Invalid request|Not found|Unauthorized|Forbidden|Invalid email|Provider unavailable|Conflict|Request failed)["'`]/i.test(
      text,
    ) ||
    /\b(?:NextResponse|Response)\.json\s*\(\s*\{\s*code\s*:\s*["'`][A-Z0-9_:-]+["'`]\s*\}/.test(
      text,
    ) ||
    /\b(?:notFound|unauthorized|forbidden)\s*\(/.test(text) ||
    /\bResponse\.json\s*\(\s*\{\s*ok\s*:\s*false\s*\}/.test(text) ||
    /\b(?:correlationId|requestId|errorId)\b/.test(text) &&
      !new RegExp(RAW_ERROR_NAMES).test(text)
  );
}

function rawDetailExpression(rawText: string): string | null {
  // Scan with quoted-string contents blanked so prose keywords inside a constant
  // response message never register as a raw error expression.
  const text = stripQuotedStrings(rawText);
  const rawField = new RegExp(
    `\\b${RAW_ERROR_NAMES}\\s*\\.\\s*${RAW_ERROR_FIELD}\\b`,
    "i",
  );

  if (/\bprocess\s*\.\s*env\b/.test(text)) return "process.env";
  if (
    /\b(?:Authorization|authorization|cookie|cookies|set-cookie|api[_-]?key|token|secret|DATABASE_URL|PRIVATE_KEY)\b/.test(
      text,
    ) &&
    /\b(?:error|err|exception|debug|details|stack|lastError|headers|cookies|session|config|request|process\.env)\b/i.test(
      text,
    )
  ) {
    return "headers/cookies/secrets";
  }
  if (/\b(?:req|request)\s*\.\s*(?:headers|cookies|session)\b/.test(text)) {
    return "request headers/cookies/session";
  }
  if (/\b(?:headers|cookies)\s*\(\s*\)/.test(text)) return "headers/cookies";
  if (/\b(?:fullConfig|runtimeConfig|serverConfig|config)\b/.test(text) && /(?:Response|json|send|body|debug|details)/i.test(text)) {
    return "config/debug object";
  }
  if (/\b(?:originalError|stacktrace|extensions\s*\.\s*exception)\b/i.test(text)) {
    return "GraphQL originalError/stacktrace";
  }
  if (/\bcause\s*:\s*(?:error|err|e|exception|ex)\b/i.test(text)) return "error.cause";
  if (/\b(?:String|JSON\.stringify)\s*\(\s*(?:error|err|e|exception|ex)\s*\)/i.test(text)) {
    return "stringified raw error";
  }
  if (/\b(?:error|err|e|exception|ex)\s*\.toString\s*\(/i.test(text)) {
    return "error.toString()";
  }
  if (/(?:\{|,)\s*\.\.\.\s*(?:error|err|e|exception|ex)\b/i.test(text)) {
    return "spread raw Error object";
  }
  if (rawField.test(text)) {
    const field = rawField.exec(text)?.[0] ?? "raw error field";
    return field.replace(/\s+/g, "");
  }
  if (
    /\b(?:NextResponse|Response)\.json\s*\(\s*(?:error|err|e|exception|ex)\s*[,)]/i.test(
      text,
    ) ||
    /\b(?:json|send|end)\s*\(\s*(?:error|err|e|exception|ex)\s*\)/i.test(text) ||
    /\breply\s*\.\s*send\s*\(\s*(?:error|err|e|exception|ex)\s*\)/i.test(text) ||
    /\bctx\s*\.\s*body\s*=\s*(?:error|err|e|exception|ex)\b/i.test(text) ||
    /\bc\s*\.\s*(?:json|text)\s*\(\s*(?:error|err|e|exception|ex)\s*\)/i.test(text)
  ) {
    return "raw Error object";
  }
  if (
    /\{\s*(?:error|err|details|debug)\s*(?:,|\})/i.test(text) ||
    /(?:^|[\{,])\s*(?:error|err|e|exception|ex)\s*(?:,|\})/im.test(text) ||
    new RegExp(`\\b(?:error|err|details|debug|exception)\\s*:\\s*${RAW_ERROR_NAMES}\\b`, "i").test(
      text,
    )
  ) {
    return "raw Error object";
  }
  if (
    new RegExp(
      `\\b(?:message|error|detail|details|stack|cause|meta|response|config|request|headers|code|path|query)\\s*:\\s*${RAW_ERROR_NAMES}(?:\\s*\\.\\s*${RAW_ERROR_FIELD})?\\b`,
      "i",
    ).test(text)
  ) {
    return "raw error field";
  }
  if (/\blastError\b/i.test(text) && /(?:debug|diagnostics|status|error)/i.test(text)) {
    return "lastError debug object";
  }

  return null;
}

function inferSink(text: string): string {
  if (/\bNextResponse\.json\s*\(/.test(text)) return "NextResponse.json()";
  if (/\bResponse\.json\s*\(/.test(text)) return "Response.json()";
  if (/\bnew\s+Response\s*\(/.test(text)) return "new Response()";
  if (/\bthrow\s+new\s+Response\s*\(/.test(text)) return "throw new Response()";
  if (/\b(?:redirect|permanentRedirect|NextResponse\.redirect|Response\.redirect)\s*\(/.test(text)) return "redirect/error response";
  if (/\bres(?:ponse)?(?:\s*\.\s*status\s*\([^)]*\))?\s*\.\s*json\s*\(/i.test(text)) return "res.json()";
  if (/\bres(?:ponse)?(?:\s*\.\s*status\s*\([^)]*\))?\s*\.\s*send\s*\(/i.test(text)) return "res.send()";
  if (/\breply\s*\.\s*send\s*\(/.test(text)) return "reply.send()";
  if (/\bctx\s*\.\s*body\s*=/.test(text)) return "ctx.body";
  if (/\bc\s*\.\s*json\s*\(/.test(text)) return "c.json()";
  if (/\bc\s*\.\s*text\s*\(/.test(text)) return "c.text()";
  if (/\bTRPCError\b/.test(text)) return "TRPCError";
  if (/\b(?:formatError|errorFormatter|extensions|originalError)\b/i.test(text)) return "GraphQL/tRPC formatter";
  if (/\breturn\s+\{/.test(text)) return "server action return";
  if (/<\s*(?:pre|code|div|section|p|span)\b/i.test(text)) return "error page render";
  return "client-visible response";
}

function inferErrorSource(text: string): string {
  const catchMatch = /\bcatch\s*\(\s*(error|err|e|exception|ex)\s*\)/i.exec(text);
  if (catchMatch?.[1]) return `catch variable: ${catchMatch[1]}`;
  if (/\bZodError|zod|issues\b/i.test(text)) return "validation error";
  if (/\b(?:Prisma|P20\d{2}|sql|postgres|mysql|mongoose|mongo|sequelize|typeorm)\b/i.test(text)) return "database/ORM error";
  if (/\b(?:Stripe|GitHub|OpenAI|Anthropic|AWS|Azure|GCP|Supabase|Clerk|Auth0|axios|fetch)\b/i.test(text)) return "provider/framework error";
  if (/\b(?:req|request|headers|cookies|session|process\.env|config)\b/i.test(text)) return "request/runtime debug object";
  if (/\boriginalError|GraphQLError|TRPCError\b/i.test(text)) return "GraphQL/tRPC error";
  return "raw error object";
}

function inferSeverity(text: string, exposedDetail: string): RawErrorRisk["severity"] {
  if (
    /\b(?:process\.env|Authorization|authorization|cookie|cookies|session|api[_-]?key|token|secret|DATABASE_URL|PRIVATE_KEY|connection string|customer|tenant|private report)\b/i.test(
      text,
    ) ||
    /\b(?:response|config|request|headers)\s*:/i.test(text) ||
    /\b(?:Stripe|GitHub|OpenAI|Anthropic|AWS|Azure|GCP|Supabase|Clerk|Auth0|axios)\b/i.test(
      text,
    ) && /\b(?:config|headers|response|request|error|err)\b/i.test(text)
  ) {
    return "critical";
  }

  if (
    /\b(?:stack|stacktrace|cause|meta|details|sql|query|errno|syscall|path|originalError|extensions\.exception)\b/i.test(
      text,
    ) ||
    /raw Error object|GraphQL/.test(exposedDetail) ||
    /\b(?:Prisma|P20\d{2}|postgres|mysql|mongoose|mongo|sequelize|typeorm|database|provider)\b/i.test(
      text,
    )
  ) {
    return "high";
  }

  return "warning";
}

function inferConfidence(text: string, manualReview: boolean): RawErrorRisk["confidence"] {
  if (manualReview) return "low";
  if (/\b(?:message|toString|String)\b/i.test(text) && !/\b(?:stack|cause|details|meta|response|config|request|headers|originalError)\b/i.test(text)) {
    return "medium";
  }
  return "high";
}

function responseLikeWindow(text: string): boolean {
  return CLIENT_VISIBLE_SINK_RE.test(text);
}

function isSafeResponseWindow(text: string): boolean {
  return hasSafePublicMapping(text) || isGenericPublicErrorOnly(text);
}

function candidateFromWindow(
  file: ClassifiedFile,
  content: string,
  window: string,
  line: number,
): RawErrorRisk | null {
  if (!responseLikeWindow(window)) return null;
  if (LOGGING_ONLY_RE.test(window) && !CLIENT_VISIBLE_SINK_RE.test(window)) return null;
  if (isSafeResponseWindow(window)) return null;

  const manualReview =
    UNKNOWN_ERROR_HELPER_RE.test(window) && !SAFE_PUBLIC_HELPER_RE.test(window);
  const exposedDetail = manualReview
    ? "unresolved error formatter/helper"
    : rawDetailExpression(window);

  if (!exposedDetail) return null;

  const severity = inferSeverity(window, exposedDetail);
  const confidence = inferConfidence(window, manualReview);
  const sink = inferSink(window);
  const riskLine = line + rawDetailLineOffset(window);
  const surface = inferSurface(file);
  const surfaceType = inferSurfaceType(file);
  const errorSource = inferErrorSource(window);

  return {
    line: riskLine,
    surface,
    surfaceType,
    errorSource,
    sink,
    exposedDetail,
    severity: manualReview ? "info" : severity,
    confidence,
    manualReview,
    evidence: [
      `${errorSource} reaches ${sink}`,
      `response includes ${exposedDetail}`,
      manualReview
        ? "error formatting helper could not be proven safe before the response"
        : "no safe public error mapping, sanitizer, generic response, or production-safe handler was proven before the response",
    ],
  };
}

function hasSafeProductionFallbackAfter(content: string, index: number): boolean {
  const after = content.slice(index, index + 700);

  return (
    SAFE_PUBLIC_HELPER_RE.test(after) ||
    /\b(?:NextResponse|Response)\.json\s*\(\s*\{\s*(?:error|message)\s*:\s*["'`](?:Something went wrong|Internal server error|Request failed)["'`]/i.test(
      after,
    )
  );
}

function collectAmbiguousDevelopmentGateRisk(
  file: ClassifiedFile,
  content: string,
): RawErrorRisk | null {
  const gateRe =
    /\bif\s*\(\s*process\.env\.NODE_ENV\s*!={1,2}\s*["'`]production["'`]\s*\)\s*\{([\s\S]{0,700}?)\}/gi;
  let match: RegExpExecArray | null;

  while ((match = gateRe.exec(content)) !== null) {
    const block = match[1] ?? "";
    if (!responseLikeWindow(block)) continue;

    const exposedDetail = rawDetailExpression(block);
    if (!exposedDetail) continue;
    if (hasSafeProductionFallbackAfter(content, gateRe.lastIndex)) continue;

    const line = lineNumberForIndex(content, match.index);
    const sink = inferSink(block);

    return {
      line,
      surface: inferSurface(file),
      surfaceType: inferSurfaceType(file),
      errorSource: inferErrorSource(block),
      sink,
      exposedDetail,
      severity: "warning",
      confidence: "medium",
      evidence: [
        "development-only raw error branch was found without a visible production-safe fallback",
        `response includes ${exposedDetail}`,
        "no safe public production response was proven after the development branch",
      ],
    };
  }

  return null;
}

function collectRisks(file: ClassifiedFile): RawErrorRisk[] {
  const content = file.content;
  const lines = content.split(/\r?\n/);
  const risks: RawErrorRisk[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!CLIENT_VISIBLE_SINK_RE.test(line) && !/(?:originalError|stacktrace|TRPCError|ctx\.body|formatError|errorFormatter|return\s+\{)/i.test(line)) {
      continue;
    }

    const window = statementAtLine(lines, index);
    const risk = candidateFromWindow(file, content, window, index + 1);
    if (!risk) continue;
    if (!isLineProductionReachable(content, risk.line)) continue;

    risks.push(risk);
  }

  const ambiguousDevelopmentGate = collectAmbiguousDevelopmentGateRisk(file, content);
  if (ambiguousDevelopmentGate) {
    risks.push(ambiguousDevelopmentGate);
  }

  if (risks.length === 0 && /(?:\/api\/(?:debug|status|diagnostics|error|health)|debug|diagnostics)/i.test(file.path)) {
    const debugMatch = /\b(?:Response|NextResponse)\.json\s*\([\s\S]{0,400}\b(?:lastError|process\.env|headers|cookies|session|config|stack)\b/i.exec(
      content,
    );
    if (debugMatch?.index !== undefined) {
      const line = lineNumberForIndex(content, debugMatch.index);
      if (isLineProductionReachable(content, line)) {
        const text = content.slice(debugMatch.index, debugMatch.index + 500);
        const exposedDetail = rawDetailExpression(text) ?? "debug/internal error details";
        risks.push({
          line,
          surface: inferSurface(file),
          surfaceType: inferSurfaceType(file),
          errorSource: "public debug endpoint",
          sink: inferSink(text),
          exposedDetail,
          severity: inferSeverity(text, exposedDetail),
          confidence: "high",
          evidence: [
            "public debug/status endpoint returns internal details",
            `response includes ${exposedDetail}`,
            "no safe public debug allowlist or generic health response was proven",
          ],
        });
      }
    }
  }

  return risks;
}

function buildEvidence(risk: RawErrorRisk): string {
  const problem =
    "The route returns raw error details to the client instead of logging the error server-side and returning a generic public message.";
  const recommendation =
    "Log detailed errors server-side, return a generic public message or safe error code, and use a sanitizing error response helper for unknown/internal errors.";

  return [
    `ruleId: ${RULE_ID}`,
    `surface: ${risk.surface}`,
    `surfaceType: ${risk.surfaceType}`,
    `errorSource: ${risk.errorSource}`,
    `sink: ${risk.sink}`,
    `exposedDetail: ${risk.exposedDetail}`,
    "missingControl: safe public error mapping or sanitization",
    `problem: ${problem}`,
    "evidence:",
    ...risk.evidence.map((line) => `- ${line}`),
    `severity: ${risk.severity}`,
    `confidence: ${risk.confidence}`,
    `recommendation: ${recommendation}`,
  ].join("\n");
}

function sortRisk(a: RawErrorRisk, b: RawErrorRisk): number {
  const severityRank = { critical: 4, high: 3, warning: 2, info: 1 };
  const confidenceRank = { high: 3, medium: 2, low: 1 };

  return (
    severityRank[b.severity] - severityRank[a.severity] ||
    confidenceRank[b.confidence] - confidenceRank[a.confidence] ||
    a.line - b.line
  );
}

export const rawErrorReturnedV2Detector: AuditV2PatternDetector = {
  patternId: "P13-V2",

  detect(file: ClassifiedFile): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (isSafeFilePath(file.path)) return [];
    if (!isRelevantSurface(file)) return [];

    const risks = collectRisks(file).sort(sortRisk);
    const risk = risks[0];
    if (!risk) return [];

    return [
      {
        status: risk.confidence === "low" ? "low_confidence" : "found",
        patternId: "P13-V2",
        severity: risk.severity,
        line: risk.line,
        confidence: risk.confidence,
        evidence: buildEvidence(risk),
      },
    ];
  },
};
