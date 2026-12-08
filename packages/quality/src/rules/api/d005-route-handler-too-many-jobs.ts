import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import type { DetectionCalibration, DetectionSignal } from "../shared/detection-pipeline";
import { createWave3Finding } from "../shared/wave3-detection-support";
const RESPONSE_FORMATTING_TEXT = "response-formatting";
const EXTERNAL_REQUEST_TEXT = "external-request";
const DATABASE_ACCESS_TEXT = "database-access";
const BUSINESS_LOGIC_TEXT = "business-logic";
const ERROR_HANDLING_MESSAGE = "error-handling";
const VALIDATION_TEXT = "validation";
const RULE_SCORE_0_5 = 0.5;
const RULE_SCORE_12 = 12;
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_26 = 26;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_34 = 34;
const RULE_SCORE_44 = 44;
const RULE_SCORE_45 = 45;
const RULE_SCORE_60 = 60;
const RULE_SCORE_66 = 66;
const RULE_SCORE_86 = 86;
const RULE_SCORE_100 = 100;
const RULE_SCORE_5381 = 5381;

const D005_ROUTE_HANDLER_18_THRESHOLD = 18;

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type HandlerBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

type HandlerJob =
  | "request-parsing"
  | "validation"
  | "authorization-boundary"
  | "database-access"
  | "external-request"
  | "business-logic"
  | "data-mapping"
  | "response-formatting"
  | "error-handling"
  | "logging"
  | "cache-control"
  | "file-processing";

type HandlerJobSignal = {
  job: HandlerJob;
  line: number;
  evidence: string;
  weight: number;
};

const ROUTE_HANDLER_RE =
  /^\s*export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(|^\s*export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/;

const REQUEST_PARSING_RE =
  /\b(request|req)\s*\.\s*(json|formData|text|arrayBuffer|blob|headers|get|url|nextUrl|cookies)\s*\(|\bnew\s+URL\s*\(/i;

const VALIDATION_RE =
  /\b(parse|safeParse|validate|schema|zod|yup|joi|validator)\b/i;

const AUTH_BOUNDARY_RE =
  /\b(auth|session|userId|currentUser|getServerSession|requireUser|requireAuth|permission|role)\b/i;

const DATABASE_RE =
  /\b(prisma|db|database|supabase|mongoose|model|repository)\s*\.\s*[a-zA-Z_$][\w$]*\s*\(/i;

const EXTERNAL_REQUEST_RE =
  /\bfetch\s*\(|\baxios(?:\.[a-zA-Z]+)?\s*\(|\bgot\s*\(|\bky\s*\(/;

const BUSINESS_LOGIC_RE =
  /\b(calculate|process|approve|reject|activate|deactivate|assign|score|rank|sync|reconcile|charge|refund|fulfill|transition)\w*\s*\(|\b(status|role|plan|tier|subscription|order|invoice|workflow|state|type)\b[^;\n]*(===|!==|==|!=|>|<|>=|<=)/i;

const DATA_MAPPING_RE =
  /\b(map|reduce|filter|flatMap)\s*\(|\bto[A-Z][A-Za-z0-9_]*\s*\(|\bfrom[A-Z][A-Za-z0-9_]*\s*\(|\bserialize|deserialize|normalize|transform\b/i;

const RESPONSE_FORMATTING_RE =
  /\bNextResponse\.json\s*\(|\bResponse\.json\s*\(|\breturn\s+new\s+Response\b|\bstatus\s*:\s*\d{3}\b/i;

const ERROR_HANDLING_RE =
  /\btry\s*\{|\bcatch\s*\(|\.catch\s*\(|\bthrow\s+new\s+Error\b|\breturn\s+.*error\b/i;

const LOGGING_RE =
  /\bconsole\.(log|warn|error|info|debug)\s*\(|\blogger\.(info|warn|error|debug)\s*\(/i;

const CACHE_RE =
  /\bcache\b|\brevalidate\b|\bunstable_cache\b|\btags\s*:|\bCache-Control\b/i;

const FILE_PROCESSING_RE =
  /\bformData\s*\(|\bFile\b|\bBlob\b|\barrayBuffer\s*\(|\bBuffer\.from\b|\bfs\./i;

const DELEGATED_BOUNDARY_RE =
  /\b(await\s+)?(service|controller|useCase|handler|repository)\.[a-zA-Z_$][\w$]*\s*\(|\b[A-Za-z0-9_]*(Service|Controller|UseCase)\s*\(/i;

const SHARED_RESPONSE_HELPER_RE =
  /\b(successResponse|errorResponse|okResponse|failResponse|jsonOk|jsonError|toApiResponse|ApiResponse|Result|ApiError)\b/i;

export const d005Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_66,
  shadowThreshold: RULE_SCORE_44,
  positiveSignalWeights: {
    "route-handler-context": RULE_SCORE_16,
    "route-handler-many-jobs": RULE_SCORE_30,
    "route-handler-heavy-weight": D005_ROUTE_HANDLER_18_THRESHOLD,
    "route-handler-long-body": RULE_SCORE_14,
    "route-handler-business-logic": D005_ROUTE_HANDLER_18_THRESHOLD,
    "route-handler-data-access": D005_ROUTE_HANDLER_18_THRESHOLD,
    "route-handler-error-response-work": RULE_SCORE_12,
  },
  negativeSignalWeights: {
    "delegated-to-service": RULE_SCORE_26,
    "schema-validation-boundary": RULE_SCORE_16,
    "shared-response-helper": D005_ROUTE_HANDLER_18_THRESHOLD,
    "intentionally-simple-handler": RULE_SCORE_34,
  },
  maxVisiblePerFile: 2,
};

export const d005RouteHandlerTooManyJobs: QualityRule = {
  id: "D-005",
  name: "Route handler too many jobs",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (!isRouteHandlerPath(filePath) && !looksLikeRouteHandler(source)) {
        continue;
      }

      const handlers = findHandlerBlocks(source);

      for (const handler of handlers) {
        const signals = detectHandlerJobSignals(handler);
        const distinctJobs = uniqueJobs(signals);

        if (!hasTooManyJobs(handler, signals, distinctJobs)) {
          continue;
        }

        const firstSignal = signals[0];

        const finding = createWave3Finding({
            ruleId: d005RouteHandlerTooManyJobs.id,
            ruleName: d005RouteHandlerTooManyJobs.name,
            category: d005RouteHandlerTooManyJobs.category,
            source,
            severity: d005RouteHandlerTooManyJobs.defaultSeverity,
            confidence: inferConfidence(handler, signals, distinctJobs),
            maturity: d005RouteHandlerTooManyJobs.maturity,
            filePath,
            startLine: firstSignal?.line ?? handler.startLine,
            startColumn: 1,
            endLine: handler.endLine,
            title: "Route handler is doing too many jobs",
            problem:
              "This route handler appears to combine too many responsibilities, such as request parsing, validation, data access, business decisions, mapping, error handling, and response formatting.",
            evidence: buildEvidence(handler, signals, distinctJobs),
            whyItMatters: d005RouteHandlerTooManyJobs.docs.whyItMatters,
            recommendation:
              "Keep the route handler thin. Move validation schemas, business behavior, data access, mapping, and reusable error/response formatting into dedicated helpers, services, or use-case functions.",
            impactAreas: ["architecture", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: d005RouteHandlerTooManyJobs.id,
              filePath,
              handlerName: handler.name,
              startLine: handler.startLine,
              jobs: distinctJobs,
            }),
            relatedFiles: [],
            tags: ["api", "route-handler", "too-many-jobs", "mixed-responsibilities"],
            positiveSignals: collectPositiveSignals(handler, signals, distinctJobs),
            negativeSignals: collectNegativeSignals(handler, signals, distinctJobs),
            calibration: d005Calibration,
            strongContext: distinctJobs.length >= 6 || signals.reduce((total, signal) => total + signal.weight, 0) >= 8,
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "A route handler should be a thin HTTP boundary. When it performs too many jobs, it becomes harder to test, harder to reuse, harder to debug, and risky to change because many responsibilities are coupled to the request/response layer.",
    goodPattern:
      "Route handler parses input, calls a service/use-case, and returns a normalized response. Validation, mapping, data access, and business behavior live outside the handler.",
    badPattern:
      "One handler parses the request, validates input, queries the database, applies business rules, transforms data, handles errors, logs, and formats several response shapes.",
  },
};

export default d005RouteHandlerTooManyJobs;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    if (typeof file !== "object" || file === null) {
      return false;
    }

    return (file as MinimalParsedFile).ok === true;
  });
}

function getSource(file: MinimalParsedFile): string | undefined {
  if (typeof file.source === "string") {
    return file.source;
  }

  if (typeof file.content === "string") {
    return file.content;
  }

  return undefined;
}

function getFilePath(file: MinimalParsedFile): string | undefined {
  if (typeof file.filePath === "string") {
    return file.filePath;
  }

  if (typeof file.path === "string") {
    return file.path;
  }

  return undefined;
}

function shouldSkipFile(filePath: string, context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const requestedFile = value.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const lowerPath = filePath.toLowerCase();

  return (
    lowerPath.endsWith(".test.ts") ||
    lowerPath.endsWith(".test.tsx") ||
    lowerPath.endsWith(".test.js") ||
    lowerPath.endsWith(".test.jsx") ||
    lowerPath.endsWith(".spec.ts") ||
    lowerPath.endsWith(".spec.tsx") ||
    lowerPath.endsWith(".spec.js") ||
    lowerPath.endsWith(".spec.jsx") ||
    lowerPath.includes("/__tests__/") ||
    lowerPath.includes("/tests/")
  );
}

function isRouteHandlerPath(filePath: string): boolean {
  const normalizedPath = filePath.toLowerCase();

  return (
    normalizedPath.includes("/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.tsx") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.endsWith("/route.jsx")
  );
}

function looksLikeRouteHandler(source: string): boolean {
  return source.split(/\r?\n/).some((line) => ROUTE_HANDLER_RE.test(line));
}

function findHandlerBlocks(source: string): HandlerBlock[] {
  const lines = source.split(/\r?\n/);
  const handlers: HandlerBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = ROUTE_HANDLER_RE.exec(line);

    if (!match) {
      continue;
    }

    const name = match[1] ?? match[2] ?? "handler";
    const endIndex = findBlockEndLine(lines, index);

    handlers.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  return handlers;
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{") {
        depth += 1;
        started = true;
      } else if (char === "}") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_100);
}

function detectHandlerJobSignals(handler: HandlerBlock): HandlerJobSignal[] {
  const lines = handler.source.split(/\r?\n/);
  const signals: HandlerJobSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const absoluteLine = handler.startLine + index;

    addSignalIfMatches(signals, line, absoluteLine, "request-parsing", REQUEST_PARSING_RE, "Request parsing or request metadata reading is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, VALIDATION_TEXT, VALIDATION_RE, "Validation or schema parsing is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, "authorization-boundary", AUTH_BOUNDARY_RE, "Auth/session/permission boundary logic is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, DATABASE_ACCESS_TEXT, DATABASE_RE, "Database or repository access is handled here.", 2);
    addSignalIfMatches(signals, line, absoluteLine, EXTERNAL_REQUEST_TEXT, EXTERNAL_REQUEST_RE, "External/API request logic is handled here.", 2);
    addSignalIfMatches(signals, line, absoluteLine, BUSINESS_LOGIC_TEXT, BUSINESS_LOGIC_RE, "Business rule, workflow, or decision logic is handled here.", 2);
    addSignalIfMatches(signals, line, absoluteLine, "data-mapping", DATA_MAPPING_RE, "Data transformation or mapping is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, RESPONSE_FORMATTING_TEXT, RESPONSE_FORMATTING_RE, "HTTP response formatting is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, ERROR_HANDLING_MESSAGE, ERROR_HANDLING_RE, "Error handling is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, "logging", LOGGING_RE, "Logging is handled here.", RULE_SCORE_0_5);
    addSignalIfMatches(signals, line, absoluteLine, "cache-control", CACHE_RE, "Cache/revalidation behavior is handled here.", 1);
    addSignalIfMatches(signals, line, absoluteLine, "file-processing", FILE_PROCESSING_RE, "File/blob/buffer processing is handled here.", 2);
  }

  return reduceSignals(signals);
}

function addSignalIfMatches(
  signals: HandlerJobSignal[],
  line: string,
  lineNumber: number,
  job: HandlerJob,
  pattern: RegExp,
  evidence: string,
  weight: number,
): void {
  if (!pattern.test(line)) {
    return;
  }

  signals.push({
    job,
    line: lineNumber,
    evidence,
    weight,
  });
}

function uniqueJobs(signals: HandlerJobSignal[]): HandlerJob[] {
  return [...new Set(signals.map((signal) => signal.job))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function hasTooManyJobs(
  handler: HandlerBlock,
  signals: HandlerJobSignal[],
  jobs: HandlerJob[],
): boolean {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);
  const lineCount = handler.endLine - handler.startLine + 1;

  if (jobs.length >= 6) {
    return true;
  }

  if (jobs.length >= 5 && totalWeight >= 7) {
    return true;
  }

  if (jobs.length >= 4 && totalWeight >= 8 && lineCount >= RULE_SCORE_45) {
    return true;
  }

  return false;
}

function inferConfidence(
  handler: HandlerBlock,
  signals: HandlerJobSignal[],
  jobs: HandlerJob[],
): Finding["confidence"] {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);
  const lineCount = handler.endLine - handler.startLine + 1;

  if (jobs.length >= 6 && totalWeight >= 8) {
    return "confirmed";
  }

  if (jobs.length >= 5 || lineCount >= RULE_SCORE_60) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  handler: HandlerBlock,
  signals: HandlerJobSignal[],
  jobs: HandlerJob[],
): string[] {
  const evidence = [
    `Handler ${handler.name} appears to perform ${jobs.length} distinct job(s): ${jobs.join(", ")}.`,
    `Handler spans ${handler.endLine - handler.startLine + 1} line(s).`,
  ];

  const representativeSignals = signals
    .filter((signal, index, all) => all.findIndex((item) => item.job === signal.job) === index)
    .slice(0, 8);

  for (const signal of representativeSignals) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  return evidence;
}

function collectPositiveSignals(
  handler: HandlerBlock,
  signals: HandlerJobSignal[],
  jobs: HandlerJob[],
): DetectionSignal[] {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);
  const lineCount = handler.endLine - handler.startLine + 1;
  const positiveSignals: DetectionSignal[] = [
    {
      id: "route-handler-context",
      evidence: `Exported ${handler.name} route handler is the HTTP boundary.`,
    },
    {
      id: "route-handler-many-jobs",
      evidence: `Handler performs ${jobs.length} distinct job(s): ${jobs.join(", ")}.`,
    },
  ];

  if (totalWeight >= 8) {
    positiveSignals.push({
      id: "route-handler-heavy-weight",
      evidence: `Responsibilities include high-impact work with total weight ${totalWeight}.`,
    });
  }

  if (lineCount >= RULE_SCORE_45) {
    positiveSignals.push({
      id: "route-handler-long-body",
      evidence: `Handler spans ${lineCount} line(s).`,
    });
  }

  if (jobs.includes(BUSINESS_LOGIC_TEXT)) {
    positiveSignals.push({
      id: "route-handler-business-logic",
      evidence: "Business decision/workflow logic is present in the route handler.",
    });
  }

  if (jobs.includes(DATABASE_ACCESS_TEXT) || jobs.includes(EXTERNAL_REQUEST_TEXT)) {
    positiveSignals.push({
      id: "route-handler-data-access",
      evidence: "Data access or upstream request work is present in the route handler.",
    });
  }

  if (jobs.includes(ERROR_HANDLING_MESSAGE) && jobs.includes(RESPONSE_FORMATTING_TEXT)) {
    positiveSignals.push({
      id: "route-handler-error-response-work",
      evidence: "Error handling and response formatting are both implemented inside the handler.",
    });
  }

  return positiveSignals;
}

function collectNegativeSignals(
  handler: HandlerBlock,
  signals: HandlerJobSignal[],
  jobs: HandlerJob[],
): DetectionSignal[] {
  const lineCount = handler.endLine - handler.startLine + 1;
  const negativeSignals: DetectionSignal[] = [];

  if (DELEGATED_BOUNDARY_RE.test(handler.source)) {
    negativeSignals.push({
      id: "delegated-to-service",
      evidence: "Handler delegates work to a service/controller/use-case boundary.",
    });
  }

  if (jobs.includes(VALIDATION_TEXT) && VALIDATION_RE.test(handler.source)) {
    negativeSignals.push({
      id: "schema-validation-boundary",
      evidence: "Handler uses a validation/schema boundary before downstream work.",
    });
  }

  if (SHARED_RESPONSE_HELPER_RE.test(handler.source)) {
    negativeSignals.push({
      id: "shared-response-helper",
      evidence: "Handler uses a shared response/result helper or type.",
    });
  }

  if (jobs.length <= 4 && lineCount < RULE_SCORE_45 && signals.length <= 6) {
    negativeSignals.push({
      id: "intentionally-simple-handler",
      evidence: "Handler stays small and has limited repeated responsibility signals.",
    });
  }

  return negativeSignals;
}

function reduceSignals(signals: HandlerJobSignal[]): HandlerJobSignal[] {
  const seen = new Set<string>();
  const reduced: HandlerJobSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.job}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.sort((left, right) => {
    if (left.line !== right.line) {
      return left.line - right.line;
    }

    return left.job.localeCompare(right.job);
  });
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  handlerName: string;
  startLine: number;
  jobs: HandlerJob[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.handlerName,
    String(input.startLine),
    stableHash(input.jobs.join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
