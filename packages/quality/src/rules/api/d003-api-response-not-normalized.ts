import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const MIXED_SUCCESS_ERROR_MESSAGE = "mixed-success-error";
const PLAIN_OBJECT_TEXT = "plain-object";
const PLAIN_ARRAY_TEXT = "plain-array";
const NULLABLE_TEXT = "nullable";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const RAW_JSON_TEXT = "raw-json";
const RAW_RESPONSE = "raw-response";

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

type ResponseReturnSignal = {
  line: number;
  column: number;
  statement: string;
  shape: ResponseShape;
  reason: string;
};

type ResponseShape =
  | "raw-json"
  | "raw-response"
  | "plain-array"
  | "plain-object"
  | "nullable"
  | "mixed-success-error"
  | "unknown";

const RETURN_JSON_RE = /\breturn\s+(?:await\s+)?(?:response|res|result)\s*\.\s*json\s*\(/;
const RETURN_RESPONSE_RE = /\breturn\s+(?:response|res|result)\b/;
const RETURN_ARRAY_RE = /\breturn\s+\[/;
const RETURN_OBJECT_RE = /\breturn\s+\{/;
const RETURN_NULL_RE = /\breturn\s+(null|undefined)\b/;
const RETURN_MIXED_ERROR_RE =
  /\breturn\s+\{[^}]*\b(error|message|success|ok|data)\b[^}]*\}/i;

const NORMALIZED_RESULT_RE =
  /\b(ok|success)\s*:\s*(true|false)\b|Result<|ApiResult|ServiceResult|ActionResult|createSuccess|createError|successResponse|errorResponse|jsonResponse|normalizeResponse|toApiResult/i;

const ROUTE_RESPONSE_RE =
  /\bNextResponse\.json\s*\(|\bResponse\.json\s*\(|\bjson\s*\(/;

const API_CALL_RE = /\bfetch\s*\(|\baxios(?:\.[a-zA-Z]+)?\s*\(/;

export const d003ApiResponseNotNormalized: QualityRule = {
  id: "D-003",
  name: "API response not normalized",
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

      if (!isApiRelevantFile(filePath, source)) {
        continue;
      }

      if (hasNormalizationSignal(source)) {
        continue;
      }

      const signals = findUnnormalizedResponseSignals(source);

      for (const signal of signals) {
        const finding = createWave3Finding({
            ruleId: d003ApiResponseNotNormalized.id,
            ruleName: d003ApiResponseNotNormalized.name,
            category: d003ApiResponseNotNormalized.category,
            source,
            severity: d003ApiResponseNotNormalized.defaultSeverity,
            confidence: inferConfidence(signal, source),
            maturity: d003ApiResponseNotNormalized.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "API/data response shape is not normalized",
            problem:
              "This API or data-layer path appears to return raw or inconsistent response data instead of a predictable normalized result shape.",
            evidence: [
              signal.reason,
              `Response return detected at line ${signal.line}.`,
              "No nearby normalized response contract such as { ok, data, error }, ApiResult, or shared response helper was detected.",
            ],
            whyItMatters: d003ApiResponseNotNormalized.docs.whyItMatters,
            recommendation:
              "Return one predictable shape from API/data boundaries, for example { ok: true, data } and { ok: false, error }, or use a shared ApiResult/ServiceResult helper.",
            impactAreas: ["data-integrity", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: d003ApiResponseNotNormalized.id,
              filePath,
              line: signal.line,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["api", "response-shape", "data-boundary"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "When API and data-layer responses use different shapes, every caller must guess how to handle success, empty data, and failure. This creates defensive UI code, duplicated transformations, and inconsistent error handling.",
    goodPattern:
      "Use a shared response contract such as { ok: true, data } or { ok: false, error }, and keep route/service return shapes consistent.",
    badPattern:
      "Some paths return raw JSON, others return null, arrays, thrown errors, or custom objects without one project-wide convention.",
  },
};

export default d003ApiResponseNotNormalized;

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

function isApiRelevantFile(filePath: string, source: string): boolean {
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
    normalizedPath.includes("/data/") ||
    API_CALL_RE.test(source) ||
    ROUTE_RESPONSE_RE.test(source)
  );
}

function hasNormalizationSignal(source: string): boolean {
  return NORMALIZED_RESULT_RE.test(source);
}

function findUnnormalizedResponseSignals(source: string): ResponseReturnSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ResponseReturnSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const statement = collectStatement(lines, index);
    const shape = detectResponseShape(line, statement);

    if (shape === "unknown") {
      continue;
    }

    if (isClearlyFrameworkRouteResponse(statement)) {
      continue;
    }

    signals.push({
      line: index + 1,
      column: Math.max(1, line.search(/\breturn\b/) + 1),
      statement,
      shape,
      reason: reasonForShape(shape),
    });
  }

  return reduceSignals(signals);
}

function detectResponseShape(line: string, statement: string): ResponseShape {
  if (RETURN_JSON_RE.test(statement)) {
    return RAW_JSON_TEXT;
  }

  if (RETURN_RESPONSE_RE.test(line) && !NORMALIZED_RESULT_RE.test(statement)) {
    return RAW_RESPONSE;
  }

  if (RETURN_ARRAY_RE.test(line)) {
    return PLAIN_ARRAY_TEXT;
  }

  if (RETURN_NULL_RE.test(line)) {
    return NULLABLE_TEXT;
  }

  if (RETURN_MIXED_ERROR_RE.test(statement) && !NORMALIZED_RESULT_RE.test(statement)) {
    return MIXED_SUCCESS_ERROR_MESSAGE;
  }

  if (
    RETURN_OBJECT_RE.test(line) &&
    !NORMALIZED_RESULT_RE.test(statement) &&
    looksLikeBoundaryReturn(statement)
  ) {
    return PLAIN_OBJECT_TEXT;
  }

  return "unknown";
}

function isClearlyFrameworkRouteResponse(statement: string): boolean {
  return (
    /\bNextResponse\.json\s*\(/.test(statement) ||
    /\bResponse\.json\s*\(/.test(statement)
  ) && NORMALIZED_RESULT_RE.test(statement);
}

function looksLikeBoundaryReturn(statement: string): boolean {
  return (
    /\breturn\s+\{/.test(statement) &&
    /\b(id|data|items|user|users|result|results|message|error|payload|value|status)\b/i.test(
      statement,
    )
  );
}

function reasonForShape(shape: ResponseShape): string {
  switch (shape) {
    case RAW_JSON_TEXT:
      return "The boundary returns raw response.json() data directly.";

    case RAW_RESPONSE:
      return "The boundary returns the raw response/result object directly.";

    case PLAIN_ARRAY_TEXT:
      return "The boundary returns a plain array without a success/error wrapper.";

    case PLAIN_OBJECT_TEXT:
      return "The boundary returns a plain object without a clear normalized response contract.";

    case NULLABLE_TEXT:
      return "The boundary returns null/undefined as a possible result shape.";

    case MIXED_SUCCESS_ERROR_MESSAGE:
      return "The boundary appears to mix data/error fields without a clear normalized contract.";

    case "unknown":
      return "The response shape is unclear.";

    default:
      return assertNeverShape(shape);
  }
}

function reduceSignals(signals: ResponseReturnSignal[]): ResponseReturnSignal[] {
  const byLine = new Map<number, ResponseReturnSignal>();

  for (const signal of signals) {
    if (!byLine.has(signal.line)) {
      byLine.set(signal.line, signal);
    }
  }

  return [...byLine.values()].slice(0, RULE_SCORE_20);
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
      line.trim() === "}" ||
      line.includes("});") ||
      line.includes("})")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function inferConfidence(
  signal: ResponseReturnSignal,
  source: string,
): Finding["confidence"] {
  if (signal.shape === RAW_JSON_TEXT || signal.shape === RAW_RESPONSE) {
    return "confirmed";
  }

  const hasManyDifferentReturns = countReturnShapes(source) >= 3;

  if (hasManyDifferentReturns) {
    return "likely";
  }

  return "possible";
}

function countReturnShapes(source: string): number {
  const shapes = new Set<ResponseShape>();

  for (const line of source.split(/\r?\n/)) {
    const shape = detectResponseShape(line, line);

    if (shape !== "unknown") {
      shapes.add(shape);
    }
  }

  return shapes.size;
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    stableHash(normalizeForHash(input.statement)),
  ].join(":");
}

function normalizeForHash(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\d+/g, "<number>")
    .trim()
    .toLowerCase();
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}

function assertNeverShape(value: never): never {
  throw new Error(`Unsupported response shape: ${String(value)}`);
}
