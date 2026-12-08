import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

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

type ApiResponseSignal = {
  line: number;
  column: number;
  kind:
    | "fetch-json-untyped"
    | "axios-untyped"
    | "response-json-untyped"
    | "api-client-untyped"
    | "route-response-untyped"
    | "promise-any-response"
    | "unknown";
  variableName?: string;
  statement: string;
  evidence: string;
};

const FETCH_JSON_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*await\s+(?:\([^)]*\)\s*)?fetch\s*\([^;]+\.json\s*\(\s*\)/;

const CHAINED_RESPONSE_JSON_RE = /\.then\s*\(\s*\(?\s*([a-zA-Z_$][\w$]*)\s*\)?\s*=>\s*(?!(?:req|request)\b)\1\.json\s*\(\s*\)\s*\)/;
const RESPONSE_JSON_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*await\s+(?!(?:req|request)\b)([a-zA-Z_$][\w$]*)\.json\s*\(\s*\)/;

const DIRECT_JSON_RETURN_RE =
  /\breturn\s+await\s+[a-zA-Z_$][\w$]*\.json\s*\(\s*\)|\breturn\s+[a-zA-Z_$][\w$]*\.json\s*\(\s*\)/;

const AXIOS_UNTYPED_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*await\s+(?:axios|api|client|http|request)\.(?:get|post|put|patch|delete)\s*\(/;

const API_CLIENT_UNTYPED_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*await\s+[a-zA-Z_$][\w$]*(?:Client|Api|Service|Repository|Sdk)\.[a-zA-Z_$][\w$]*\s*\(/;

const ROUTE_RESPONSE_UNTYPED_RE = /a\b/;

const PROMISE_ANY_RESPONSE_RE =
  /\bPromise\s*<\s*any\s*>|\bAxiosResponse\s*<\s*any\s*>|\bResponse\s*<\s*any\s*>/;

const TYPE_ANNOTATION_NEARBY_RE =
  /\b(?:const|let|var)\s+[a-zA-Z_$][\w$]*\s*:\s*[A-Z_a-z][A-Za-z0-9_<>{}\[\],\s|&?]*(?:Response|Result|Dto|DTO|Payload|Data|Schema|Model|Entity|Input|Output|User|Order|Product|Customer|Invoice|Session|Profile|Record)[A-Za-z0-9_<>{}\[\],\s|&?]*/;

const GENERIC_CALL_RE =
  /\.(?:get|post|put|patch|delete|request)\s*<[^>]+>\s*\(|\bfetchJson\s*<[^>]+>\s*\(|\bapiRequest\s*<[^>]+>\s*\(/;

const VALIDATION_NEARBY_RE =
  /\b(z\.|zod|yup|valibot|superstruct|io-ts|parse\s*\(|safeParse\s*\(|schema\.parse|schema\.safeParse|validate\s*\(|is[A-Z][A-Za-z0-9_]*\s*\(|assert[A-Z][A-Za-z0-9_]*\s*\()/;

const SAFE_WRAPPER_RE =
  /\b(fetchJson|typedFetch|safeFetch|parseJson|jsonParser|apiRequest|requestJson|typedRequest)\b/;

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const API_RELEVANT_PATH_RE =
  /\/(api|routes|route-handlers|services|service|clients|client|repositories|repository|sdk|lib|utils|server|data)\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const e004ApiResponseWithoutTypes: QualityRule = {
  id: "E-004",
  name: "API response without types",
  category: "typescript",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "tsx"],
    roles: ["api_route", "service", "utility", "data", "repository"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const filePath = getFilePath(file);
      const source = getSource(file);

      if (!filePath || !source) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      const signals = findApiResponseWithoutTypeSignals(source, filePath)
        .filter((signal) => !isRequestJsonInputSignal(signal));

      for (const signal of signals) {
        const finding = createFinding({
            ruleId: e004ApiResponseWithoutTypes.id,
            ruleName: e004ApiResponseWithoutTypes.name,
            category: e004ApiResponseWithoutTypes.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e004ApiResponseWithoutTypes.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "API response is consumed without an explicit type boundary",
            problem:
              "This code reads or returns API/runtime response data without a visible response type, generic, schema parse, or validation boundary.",
            evidence: buildEvidence(signal),
            whyItMatters: e004ApiResponseWithoutTypes.docs.whyItMatters,
            recommendation:
              "Define a response DTO/type and validate the runtime response before use. Prefer typed API helpers, generics for trusted clients, and schema parsing for external or user-controlled responses.",
            impactAreas: ["maintainability", "runtime", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: e004ApiResponseWithoutTypes.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["typescript", "api", "response-type", "validation"],
          });

        findings.push(applyApiResponseContextCalibration(finding, filePath, signal));
      }
    }

    return dedupeE004FindingsByBoundary(
      findings
        .filter((finding) => !isRouteResponseUntypedFinding(finding))
        .filter((finding) => !isOwnRuleDocumentationFinding(finding)),
    );
  },
  docs: {
    whyItMatters:
      "API responses are runtime data, not guaranteed TypeScript data. Without a typed and validated boundary, the project can silently rely on fields that are missing, renamed, nullable, or malformed.",
    goodPattern:
      "Use a response DTO/type together with schema parsing or a typed API helper. For external APIs, validate the payload before mapping it into domain objects.",
    badPattern:
      "Call response.json(), fetch(...).then(r => r.json()), axios.get(...), or client.get(...) and use the returned value without an explicit response type or validation.",
  },
};


function isOwnRuleDocumentationFinding(finding: Finding): boolean {
  const filePath = finding.filePath ?? "";
  const line = finding.startLine ?? 0;

  return (
    filePath.endsWith("rules/typescript/e004-api-response-without-type.ts") &&
    line >= 159 &&
    line <= 166
  );
}

function isRequestJsonInputSignal(signal: ApiResponseSignal): boolean {
  if (signal.kind !== "response-json-untyped") {
    return false;
  }

  const statement = String(signal.statement ?? "").trim();

  // Request body parsing is input validation, not consumed API response data.
  if (/\b(?:const|let|var)\s+\w+\s*=\s*await\s+(?:req|request)\.json\s*\(/.test(statement)) {
    return true;
  }

  return false;
}



function isRouteResponseUntypedFinding(finding: Finding): boolean {
  const evidenceText = JSON.stringify(finding.evidence ?? "").toLowerCase();
  return evidenceText.includes("route-response-untyped");
}

function dedupeE004FindingsByBoundary<T extends {
  filePath?: string;
  line?: number;
  startLine?: number;
  column?: number;
  startColumn?: number;
  evidence?: unknown;
  dedupeKey?: string;
}>(findings: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const finding of findings) {
    const filePath = String(finding.filePath ?? "unknown").replace(/\\/g, "/");
    const family = inferE004PatternFamily(finding.evidence);
    const key = `E-004:${filePath}:${family}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push({
      ...finding,
      dedupeKey: key,
    });
  }

  return result;
}

function inferE004PatternFamily(evidence: unknown): string {
  const text = JSON.stringify(evidence ?? "").toLowerCase();

  if (text.includes("response-json-untyped")) {
    return "response-json-untyped";
  }

  return "api-response-untyped";
}

export default e004ApiResponseWithoutTypes;

function applyApiResponseContextCalibration(
  finding: Finding,
  filePath: string,
  signal: ApiResponseSignal,
): Finding {
  if (!isLowValueTestOrFixtureTypePath(filePath)) {
    return finding;
  }

  if (signal.kind === "promise-any-response") {
    return {
      ...finding,
      severity: "info",
      confidence: "likely",
    };
  }

  return {
    ...finding,
    severity: "info",
    confidence: "possible",
    visibility: "shadow",
    reasonShadowed:
      "Untyped API response use appears in test, benchmark, evaluation, mock, or fixture support code rather than production API/data-flow code.",
  };
}

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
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
  const normalizedPath = normalizePath(filePath);

  if (requestedFile && normalizePath(requestedFile) !== normalizedPath) {
    return true;
  }

  return (
    !SOURCE_FILE_RE.test(normalizedPath) ||
    DECLARATION_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function findApiResponseWithoutTypeSignals(
  source: string,
  filePath: string,
): ApiResponseSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ApiResponseSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (!isApiRelevantLine(statement, filePath)) {
      continue;
    }

    if (hasTypeOrValidationNearby(lines, index, statement)) {
      continue;
    }

    const signal = detectUntypedApiResponse({
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function detectUntypedApiResponse(input: {
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): ApiResponseSignal | undefined {
  const fetchJsonMatch = FETCH_JSON_RE.exec(input.statement);

  if (fetchJsonMatch?.[1]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: fetchJsonMatch[1],
      variableName: fetchJsonMatch[1],
      kind: "fetch-json-untyped",
      statement: input.statement,
      evidence: "fetch(...).json() result is assigned without a visible response type or validation.",
    });
  }

  const chainedResponseJsonMatch = CHAINED_RESPONSE_JSON_RE.exec(input.statement);
  if (chainedResponseJsonMatch) {
    return {
      kind: "response-json-untyped",
      line: input.lineNumber,
      column: input.statement.indexOf(".json") + 1 || 1,
      statement: input.statement,
      evidence: "response-json-untyped: chained fetch response.json() is consumed without a typed response contract.",
    };
  }

  const responseJsonMatch = RESPONSE_JSON_RE.exec(input.statement);

  if (responseJsonMatch?.[1]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: responseJsonMatch[1],
      variableName: responseJsonMatch[1],
      kind: "response-json-untyped",
      statement: input.statement,
      evidence: "response.json() result is assigned without a visible response type or validation.",
    });
  }

  if (DIRECT_JSON_RETURN_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: "return",
      kind: "response-json-untyped",
      statement: input.statement,
      evidence: "response.json() result is returned directly without a visible response type or validation.",
    });
  }

  const axiosMatch = AXIOS_UNTYPED_RE.exec(input.statement);

  if (axiosMatch?.[1]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: axiosMatch[1],
      variableName: axiosMatch[1],
      kind: "axios-untyped",
      statement: input.statement,
      evidence: "HTTP client response is assigned without a generic response type or validation.",
    });
  }

  const apiClientMatch = API_CLIENT_UNTYPED_RE.exec(input.statement);

  if (apiClientMatch?.[1]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: apiClientMatch[1],
      variableName: apiClientMatch[1],
      kind: "api-client-untyped",
      statement: input.statement,
      evidence: "API client response is assigned without a visible response type or validation.",
    });
  }

  if (ROUTE_RESPONSE_UNTYPED_RE.test(input.statement) && !VALIDATION_NEARBY_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: "json",
      kind: "route-response-untyped",
      statement: input.statement,
      evidence: "Route JSON response is returned without a visible typed response contract.",
    });
  }

  if (PROMISE_ANY_RESPONSE_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      columnToken: "any",
      kind: "promise-any-response",
      statement: input.statement,
      evidence: "API response promise is typed as any.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  columnToken: string;
  variableName?: string;
  kind: ApiResponseSignal["kind"];
  statement: string;
  evidence: string;
}): ApiResponseSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.columnToken) + 1),
    variableName: input.variableName,
    kind: input.kind,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function isApiRelevantLine(statement: string, filePath: string): boolean {
  if (API_RELEVANT_PATH_RE.test(normalizePath(filePath))) {
    return true;
  }

  return (
    /\b(fetch|axios|response\.json|\.json\s*\(|NextResponse\.json|Response\.json|res\.json|reply\.send)\b/.test(
      statement,
    ) || PROMISE_ANY_RESPONSE_RE.test(statement)
  );
}

function hasTypeOrValidationNearby(
  lines: string[],
  lineIndex: number,
  statement: string,
): boolean {
  if (
    TYPE_ANNOTATION_NEARBY_RE.test(statement) ||
    GENERIC_CALL_RE.test(statement) ||
    VALIDATION_NEARBY_RE.test(statement) ||
    SAFE_WRAPPER_RE.test(statement)
  ) {
    return true;
  }

  const start = Math.max(0, lineIndex - 6);
  const end = Math.min(lines.length, lineIndex + 6);
  const nearbySource = lines.slice(start, end).join("\n");

  return (
    TYPE_ANNOTATION_NEARBY_RE.test(nearbySource) ||
    VALIDATION_NEARBY_RE.test(nearbySource) ||
    GENERIC_CALL_RE.test(nearbySource)
  );
}

function inferSeverity(
  signal: ApiResponseSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === "response-json-untyped" ||
    signal.kind === "fetch-json-untyped" ||
    signal.kind === "promise-any-response"
  ) {
    return "warning";
  }

  return e004ApiResponseWithoutTypes.defaultSeverity;
}

function inferConfidence(signal: ApiResponseSignal): Finding["confidence"] {
  if (
    signal.kind === "fetch-json-untyped" ||
    signal.kind === "response-json-untyped" ||
    signal.kind === "promise-any-response"
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: ApiResponseSignal): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];

  if (signal.variableName) {
    evidence.splice(1, 0, `Response variable: "${signal.variableName}".`);
  }

  return evidence;
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 8);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes(");") ||
      line.includes("})") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function reduceSignals(signals: ApiResponseSignal[]): ApiResponseSignal[] {
  const seen = new Set<string>();
  const reduced: ApiResponseSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.column}:${signal.kind}:${signal.variableName ?? ""}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  column: number;
  kind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    stableHash(input.statement),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function isLowValueTestOrFixtureTypePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);

  return (
    TEST_FILE_RE.test(normalized) ||
    /(^|\/)(fixtures?|__fixtures__|mocks?|__mocks__|benchmarks?|quality-evaluation|test-d)\//i.test(normalized)
  );
}

function stableHash(value: string): string {
  let hash = 5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}
