import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const FRAMEWORK_JSON_TEXT = "framework-json";
const UNKNOWN_OBJECT_TEXT = "unknown-object";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_140 = 140;
const RULE_SCORE_5381 = 5381;

const RAW_NULL_TEXT = "raw-null";
const RAW_RESPONSE_JSON = "raw-response-json";
const RAW_ARRAY_TEXT = "raw-array";
const NORMALIZED_OK_DATA = "normalized-ok-data";
const NORMALIZED_SUCCESS_DATA = "normalized-success-data";
const NORMALIZED_ERROR = "normalized-error";
const ERROR_ONLY_TEXT = "error-only";
const MESSAGE_ONLY = "message-only";
const RAW_DATA_TEXT = "raw-data";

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

type ReturnShape =
  | "normalized-ok-data"
  | "normalized-success-data"
  | "normalized-error"
  | "raw-data"
  | "raw-array"
  | "raw-null"
  | "raw-response-json"
  | "message-only"
  | "error-only"
  | "framework-json"
  | "unknown-object"
  | "unknown";

type ResponseShapeSignal = {
  line: number;
  column: number;
  shape: ReturnShape;
  statement: string;
  evidence: string;
};

type RouteBoundary = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

const ROUTE_HANDLER_RE =
  /^\s*export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(|^\s*export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/;

const RETURN_RE = /\breturn\b/;

const FRAMEWORK_JSON_RE =
  /\b(?:NextResponse|Response)\s*\.\s*json\s*\(|\bjson\s*\(/;

const NORMALIZED_OK_RE =
  /\{\s*(ok|success)\s*:\s*true\s*,[\s\S]*(data|result|payload|value)\s*:/i;

const NORMALIZED_ERROR_RE =
  /\{\s*(ok|success)\s*:\s*false\s*,[\s\S]*(error|message|reason|issues)\s*:/i;

const RAW_RESPONSE_JSON_RE =
  /\breturn\s+(?:await\s+)?(?:response|res|result)\s*\.\s*json\s*\(/i;

const RAW_ARRAY_RE = /\breturn\s+\[/;

const RAW_NULL_RE = /\breturn\s+(null|undefined)\b/;

const MESSAGE_ONLY_RE =
  /\breturn\s+\{[\s\S]*\bmessage\s*:[\s\S]*\}/i;

const ERROR_ONLY_RE =
  /\breturn\s+\{[\s\S]*\berror\s*:[\s\S]*\}/i;

const RAW_DATA_RE =
  /\breturn\s+(data|result|payload|items|rows|user|users|order|orders)\b/i;

const UNKNOWN_OBJECT_RE = /\breturn\s+\{[\s\S]*\}/;

export const d009InconsistentApiResponseShape: QualityRule = {
  id: "D-009",
  name: "Inconsistent API response shape",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository"],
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

      if (!isApiBoundaryFile(filePath, source)) {
        continue;
      }

      const boundaries = findRouteBoundaries(source);

      for (const boundary of boundaries) {
        const signals = findResponseShapeSignals(boundary);

        if (!hasInconsistentShapes(signals)) {
          continue;
        }

        const firstSignal = signals[0];

        const finding = createWave3Finding({
            ruleId: d009InconsistentApiResponseShape.id,
            ruleName: d009InconsistentApiResponseShape.name,
            category: d009InconsistentApiResponseShape.category,
            source,
            severity: d009InconsistentApiResponseShape.defaultSeverity,
            confidence: inferConfidence(signals),
            maturity: d009InconsistentApiResponseShape.maturity,
            filePath,
            startLine: firstSignal?.line ?? boundary.startLine,
            startColumn: firstSignal?.column ?? 1,
            endLine: boundary.endLine,
            title: "API boundary returns inconsistent response shapes",
            problem:
              "This API/data boundary appears to return multiple response shapes, which makes callers handle too many success, empty, and failure formats.",
            evidence: buildEvidence(boundary, signals),
            whyItMatters: d009InconsistentApiResponseShape.docs.whyItMatters,
            recommendation:
              "Choose one response contract for the boundary, such as { ok: true, data } and { ok: false, error }, then convert all success, empty, and failure paths into that shape.",
            impactAreas: ["data-integrity", "maintainability", "testability", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: d009InconsistentApiResponseShape.id,
              filePath,
              boundaryName: boundary.name,
              startLine: boundary.startLine,
              shapes: uniqueShapes(signals),
            }),
            relatedFiles: [],
            tags: ["api", "response-shape", "data-boundary", "inconsistent-contract"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "When one boundary returns different shapes across branches, callers must add defensive checks and duplicate response handling. This weakens testability and makes future changes more fragile.",
    goodPattern:
      "Every path in the boundary returns the same outer contract, for example { ok: true, data } for success and { ok: false, error } for failure.",
    badPattern:
      "One branch returns data, another returns null, another returns { message }, and another returns { error } without a consistent outer contract.",
  },
};

export default d009InconsistentApiResponseShape;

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

function isApiBoundaryFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.toLowerCase();

  return (
    normalizedPath.includes("/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.tsx") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.endsWith("/route.jsx") ||
    normalizedPath.includes("/services/") ||
    normalizedPath.includes("/service/") ||
    normalizedPath.includes("/repositories/") ||
    normalizedPath.includes("/repository/") ||
    normalizedPath.includes("/actions/") ||
    looksLikeRouteHandler(source)
  );
}

function looksLikeRouteHandler(source: string): boolean {
  return source.split(/\r?\n/).some((line) => ROUTE_HANDLER_RE.test(line));
}

function findRouteBoundaries(source: string): RouteBoundary[] {
  const lines = source.split(/\r?\n/);
  const boundaries: RouteBoundary[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = ROUTE_HANDLER_RE.exec(line);

    if (!match) {
      continue;
    }

    const name = match[1] ?? match[2] ?? "boundary";
    const endIndex = findBlockEndLine(lines, index);

    boundaries.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  if (boundaries.length === 0) {
    boundaries.push({
      name: "file-boundary",
      startLine: 1,
      endLine: lines.length,
      source,
    });
  }

  return boundaries;
}

function findResponseShapeSignals(boundary: RouteBoundary): ResponseShapeSignal[] {
  const lines = boundary.source.split(/\r?\n/);
  const signals: ResponseShapeSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!RETURN_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index);
    const shape = detectReturnShape(statement);

    if (shape === "unknown") {
      continue;
    }

    signals.push({
      line: boundary.startLine + index,
      column: Math.max(1, rawLine.search(RETURN_RE) + 1),
      shape,
      statement,
      evidence: evidenceForShape(shape),
    });
  }

  return reduceSignals(signals);
}

function detectReturnShape(statement: string): ReturnShape {
  if (NORMALIZED_OK_RE.test(statement)) {
    return statement.includes("success") ? NORMALIZED_SUCCESS_DATA : NORMALIZED_OK_DATA;
  }

  if (NORMALIZED_ERROR_RE.test(statement)) {
    return NORMALIZED_ERROR;
  }

  if (RAW_RESPONSE_JSON_RE.test(statement)) {
    return RAW_RESPONSE_JSON;
  }

  if (RAW_ARRAY_RE.test(statement)) {
    return RAW_ARRAY_TEXT;
  }

  if (RAW_NULL_RE.test(statement)) {
    return RAW_NULL_TEXT;
  }

  if (FRAMEWORK_JSON_RE.test(statement)) {
    const innerShape = detectFrameworkJsonInnerShape(statement);

    return innerShape === "unknown" ? FRAMEWORK_JSON_TEXT : innerShape;
  }

  if (ERROR_ONLY_RE.test(statement) && !NORMALIZED_ERROR_RE.test(statement)) {
    return ERROR_ONLY_TEXT;
  }

  if (MESSAGE_ONLY_RE.test(statement) && !NORMALIZED_OK_RE.test(statement)) {
    return MESSAGE_ONLY;
  }

  if (RAW_DATA_RE.test(statement)) {
    return RAW_DATA_TEXT;
  }

  if (UNKNOWN_OBJECT_RE.test(statement)) {
    return UNKNOWN_OBJECT_TEXT;
  }

  return "unknown";
}

function detectFrameworkJsonInnerShape(statement: string): ReturnShape {
  if (NORMALIZED_OK_RE.test(statement)) {
    return statement.includes("success") ? NORMALIZED_SUCCESS_DATA : NORMALIZED_OK_DATA;
  }

  if (NORMALIZED_ERROR_RE.test(statement)) {
    return NORMALIZED_ERROR;
  }

  if (ERROR_ONLY_RE.test(statement)) {
    return ERROR_ONLY_TEXT;
  }

  if (MESSAGE_ONLY_RE.test(statement)) {
    return MESSAGE_ONLY;
  }

  if (/\bdata\s*:/.test(statement)) {
    return RAW_DATA_TEXT;
  }

  return "unknown";
}

function hasInconsistentShapes(signals: ResponseShapeSignal[]): boolean {
  const shapes = uniqueShapes(signals);

  if (shapes.length < 2) {
    return false;
  }

  const normalizedShapes = shapes.filter((shape) =>
    shape.startsWith("normalized-"),
  );

  if (normalizedShapes.length === shapes.length) {
    const hasSuccess = shapes.some(
      (shape) => shape === NORMALIZED_OK_DATA || shape === NORMALIZED_SUCCESS_DATA,
    );
    const hasError = shapes.includes(NORMALIZED_ERROR);

    return !(hasSuccess && hasError);
  }

  if (shapes.includes(RAW_NULL_TEXT) && shapes.length >= 2) {
    return true;
  }

  if (shapes.includes(RAW_RESPONSE_JSON) && shapes.length >= 2) {
    return true;
  }

  if (shapes.includes(RAW_ARRAY_TEXT) && shapes.some((shape) => shape !== RAW_ARRAY_TEXT)) {
    return true;
  }

  if (shapes.includes(ERROR_ONLY_TEXT) && !hasNormalizedSuccessOrError(shapes)) {
    return true;
  }

  if (shapes.includes(MESSAGE_ONLY) && !hasNormalizedSuccessOrError(shapes)) {
    return true;
  }

  return shapes.length >= 3;
}

function hasNormalizedSuccessOrError(shapes: ReturnShape[]): boolean {
  return shapes.some((shape) => shape.startsWith("normalized-"));
}

function buildEvidence(
  boundary: RouteBoundary,
  signals: ResponseShapeSignal[],
): string[] {
  const shapes = uniqueShapes(signals);

  const evidence = [
    `Boundary "${boundary.name}" returns ${shapes.length} different response shape(s): ${shapes.join(", ")}.`,
  ];

  for (const signal of signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  return evidence;
}

function evidenceForShape(shape: ReturnShape): string {
  switch (shape) {
    case NORMALIZED_OK_DATA:
      return "Returns normalized ok/data success shape.";

    case NORMALIZED_SUCCESS_DATA:
      return "Returns normalized success/data shape.";

    case NORMALIZED_ERROR:
      return "Returns normalized error shape.";

    case RAW_DATA_TEXT:
      return "Returns raw data/result directly.";

    case RAW_ARRAY_TEXT:
      return "Returns a raw array directly.";

    case RAW_NULL_TEXT:
      return "Returns null/undefined directly.";

    case RAW_RESPONSE_JSON:
      return "Returns response.json() directly.";

    case MESSAGE_ONLY:
      return "Returns a message-only object.";

    case ERROR_ONLY_TEXT:
      return "Returns an error-only object.";

    case FRAMEWORK_JSON_TEXT:
      return "Returns framework JSON without a clearly normalized inner shape.";

    case UNKNOWN_OBJECT_TEXT:
      return "Returns an object without a recognizable normalized contract.";

    case "unknown":
      return "Returns an unknown shape.";

    default:
      return assertNeverShape(shape);
  }
}

function inferConfidence(signals: ResponseShapeSignal[]): Finding["confidence"] {
  const shapes = uniqueShapes(signals);

  if (
    shapes.includes(RAW_NULL_TEXT) ||
    shapes.includes(RAW_RESPONSE_JSON) ||
    (shapes.includes(ERROR_ONLY_TEXT) && shapes.includes(RAW_DATA_TEXT))
  ) {
    return "confirmed";
  }

  if (shapes.length >= 3) {
    return "likely";
  }

  return "possible";
}

function uniqueShapes(signals: ResponseShapeSignal[]): ReturnShape[] {
  return [...new Set(signals.map((signal) => signal.shape))]
    .filter((shape) => shape !== "unknown")
    .sort((left, right) => left.localeCompare(right));
}

function reduceSignals(signals: ResponseShapeSignal[]): ResponseShapeSignal[] {
  const seen = new Set<string>();
  const reduced: ResponseShapeSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.shape}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_12);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("});") ||
      line.includes("})") ||
      line.trim() === "}"
    ) {
      break;
    }
  }

  return collected.join("\n");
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

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_140);
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  boundaryName: string;
  startLine: number;
  shapes: ReturnShape[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.boundaryName,
    String(input.startLine),
    stableHash(input.shapes.join("|")),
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

function assertNeverShape(value: never): never {
  throw new Error(`Unsupported return shape: ${String(value)}`);
}
