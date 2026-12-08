import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_140 = 140;
const RULE_SCORE_5381 = 5381;

const RAW_RETURN_TEXT = "raw-return";
const IMPLICIT_ANY_RESULT = "implicit-any-result";
const UNTYPED_PROMISE = "untyped-promise";
const FILE_BOUNDARY = "file-boundary";
const NULLABLE_RETURN = "nullable-return";
const BOOLEAN_RETURN = "boolean-return";
const STRING_RETURN = "string-return";
const AMBIGUOUS_OBJECT = "ambiguous-object";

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

type ApiResultSignal = {
  line: number;
  column: number;
  kind:
    | "raw-return"
    | "nullable-return"
    | "boolean-return"
    | "string-return"
    | "mixed-return"
    | "ambiguous-object"
    | "untyped-promise"
    | "implicit-any-result"
    | "unknown";
  statement: string;
  evidence: string;
};

type ApiBoundary = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
  hasExplicitReturnType: boolean;
  isExported: boolean;
  isAsync: boolean;
};

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated)\//i;

const API_SCOPE_PATH_RE =
  /\/(api|services|service|repositories|repository|actions|server|data|clients|client)\//i;

const API_SIGNAL_RE =
  /\b(fetch|axios|request|response|NextResponse|Response|prisma|db|supabase|repository|service)\b/i;

const INTERNAL_DOMAIN_HELPER_PATH_RE =
  /\/plan\/(engine|knowledge)\/(behavior|classifier|extractor|normalizer|planner|session|archetypes|categories|patterns|rules)\//i;

const INTERNAL_DOMAIN_HELPER_NAME_RE =
  /^(detect|infer|get|find|score|calculate|reasonFor|questionFor|has|is|build|collect|apply|format|classify|summarize|normalize|compare|create|parse|extract|reduce|scopeFrom|sourceOf|filePathOf)[A-Z_]/;

const FUNCTION_BOUNDARY_RE =
  /^\s*(export\s+)?(async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*([^{=]+))?\s*\{|^\s*(export\s+)?const\s+([a-zA-Z_$][\w$]*)\s*=\s*(async\s*)?\([^)]*\)\s*(?::\s*([^=]+))?\s*=>/;

const ROUTE_HANDLER_NAME_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;

const ROUTE_HANDLER_SOURCE_RE =
  /^\s*export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/m;


const GOOD_RESULT_CONTRACT_RE =
  /\b(ApiResult|ServiceResult|ActionResult|Result|Either|Promise<\s*(ApiResult|ServiceResult|ActionResult|Result))\b|\b(ok|success)\s*:\s*(true|false)\b/i;

const UNTYPED_PROMISE_RE =
  /:\s*Promise\s*(?:[={]|$)|:\s*Promise\s*<\s*(any|unknown|object|Record<string,\s*any>)\s*>/i;

const RETURN_PATTERNS: Array<{
  kind: ApiResultSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: RAW_RETURN_TEXT,
    pattern: /\breturn\s+(data|result|response|payload|rows|items|user|users|order|orders)\b/i,
    evidence: "Returns raw data/result directly.",
  },
  {
    kind: NULLABLE_RETURN,
    pattern: /\breturn\s+(null|undefined)\b/,
    evidence: "Returns null/undefined as an API/data result.",
  },
  {
    kind: BOOLEAN_RETURN,
    pattern: /\breturn\s+(true|false)\b/,
    evidence: "Returns a bare boolean result.",
  },
  {
    kind: STRING_RETURN,
    pattern: /\breturn\s+["'`][^"'`]*["'`]/,
    evidence: "Returns a bare string result.",
  },
  {
    kind: "mixed-return",
    pattern: /\breturn\s+\{[\s\S]*(data|result|payload|error|message|success|ok)\s*:[\s\S]*\}/i,
    evidence: "Returns an object with result/error fields but no clearly stable API result contract.",
  },
  {
    kind: AMBIGUOUS_OBJECT,
    pattern: /\breturn\s+\{[\s\S]*\}/,
    evidence: "Returns an object whose API result contract is unclear.",
  },
];

export const d015UnclearApiResult: QualityRule = {
  id: "D-015",
  name: "Unclear API result",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository", "utility"],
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

      if (isInternalQualityImplementationPath(filePath)) {
        continue;
      }

      const boundaries = findApiBoundaries(source);

      for (const boundary of boundaries) {
        if (hasClearResultContract(boundary)) {
          continue;
        }

        if (shouldSkipBoundary(boundary, filePath)) {
          continue;
        }

        const signals = findApiResultSignals(boundary);

        if (shouldSkipInternalHelperBoundary(boundary, signals)) {
          continue;
        }

        if (!hasUnclearResult(boundary, signals)) {
          continue;
        }

        if (isInternalDomainHelperBoundary(filePath, boundary, signals)) {
          continue;
        }

        const firstSignal = signals[0];

        const finding = createWave3Finding({
            ruleId: d015UnclearApiResult.id,
            ruleName: d015UnclearApiResult.name,
            category: d015UnclearApiResult.category,
            source,
            severity: d015UnclearApiResult.defaultSeverity,
            confidence: inferConfidence(boundary, signals),
            maturity: d015UnclearApiResult.maturity,
            filePath,
            startLine: firstSignal?.line ?? boundary.startLine,
            startColumn: firstSignal?.column ?? 1,
            endLine: boundary.endLine,
            title: "API/data boundary has an unclear result contract",
            problem:
              "This API or data boundary returns values without a clearly named and stable result contract. Callers may need to guess whether the result is data, error, empty, boolean, string, or nullable.",
            evidence: buildEvidence(boundary, signals),
            whyItMatters: d015UnclearApiResult.docs.whyItMatters,
            recommendation:
              "Make the result contract explicit. Use a named return type such as ApiResult/ServiceResult, or consistently return { ok: true, data } and { ok: false, error } from this boundary.",
            impactAreas: ["data-integrity", "maintainability", "testability", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: d015UnclearApiResult.id,
              boundaryName: boundary.name,
              startLine: boundary.startLine,
              signals: signals.map((signal) => signal.kind),
            }),
            relatedFiles: [],
            tags: ["api", "result-contract", "data-boundary", "unclear-contract"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "A boundary result is a contract. If it is unclear, every caller must inspect implementation details or add defensive checks. That makes API/data behavior harder to test, harder to reuse, and easier to break during later changes.",
    goodPattern:
      "Use an explicit ApiResult/ServiceResult return type or one consistent outer shape for success, empty, and failure paths.",
    badPattern:
      "A boundary returns raw data, null, booleans, strings, or different object shapes without an explicit result type.",
  },
};

export default d015UnclearApiResult;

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

  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    TEST_PATH_RE.test(normalizedPath) ||
    GENERATED_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

function isApiRelevantFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (API_SCOPE_PATH_RE.test(normalizedPath)) {
    return true;
  }

  if (ROUTE_HANDLER_SOURCE_RE.test(source)) {
    return true;
  }

  return API_SIGNAL_RE.test(source);
}

function findApiBoundaries(source: string): ApiBoundary[] {
  const lines = source.split(/\r?\n/);
  const boundaries: ApiBoundary[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = FUNCTION_BOUNDARY_RE.exec(line);

    if (!match) {
      continue;
    }

    const name = match[3] ?? match[6] ?? "boundary";
    const returnType = match[4] ?? match[8] ?? "";
    const isExported = Boolean(match[1] ?? match[5]);
    const isAsync = Boolean(match[2] ?? match[7]);
    const endIndex = findBlockEndLine(lines, index);
    const blockSource = lines.slice(index, endIndex + 1).join("\n");

    if (!looksLikeApiBoundary(name, blockSource)) {
      continue;
    }

    boundaries.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: blockSource,
      hasExplicitReturnType: returnType.trim().length > 0,
      isExported,
      isAsync,
    });

    index = endIndex;
  }

  if (boundaries.length === 0 && API_SIGNAL_RE.test(source)) {
    boundaries.push({
      name: FILE_BOUNDARY,
      startLine: 1,
      endLine: lines.length,
      source,
      hasExplicitReturnType: false,
      isExported: true,
      isAsync: false,
    });
  }

  return boundaries;
}

function looksLikeApiBoundary(name: string, source: string): boolean {
  return (
    ROUTE_HANDLER_NAME_RE.test(name) ||
    /api|request|fetch|client|service|repository|action|handler|get|create|update|delete|save|load|submit/i.test(
      name,
    ) ||
    API_SIGNAL_RE.test(source)
  );
}

function isInternalQualityImplementationPath(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    /(^|\/)(src\/quality\/)?(rules|detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath) ||
    /^(rules|detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath) ||
    /(^|\/)(src\/audit\/)?(patterns|reporting|findings|flow|graph|security-context|security-model|quality)\//i.test(normalizedPath) ||
    /^(patterns|reporting|findings|flow|graph|security-context|security-model|quality)\//i.test(normalizedPath)
  );
}

function isInternalQualityHelperBoundary(boundary: ApiBoundary, filePath: string): boolean {
  if (boundary.name === FILE_BOUNDARY) {
    return false;
  }

  if (ROUTE_HANDLER_NAME_RE.test(boundary.name)) {
    return false;
  }

  if (!isInternalQualityImplementationPath(filePath)) {
    return false;
  }

  return INTERNAL_DOMAIN_HELPER_NAME_RE.test(boundary.name);
}

function shouldSkipBoundary(boundary: ApiBoundary, filePath: string): boolean {
  if (/\.d\.ts$/i.test(filePath)) {
    return true;
  }

  if (ROUTE_HANDLER_NAME_RE.test(boundary.name)) {
    return false;
  }

  if (isInternalQualityHelperBoundary(boundary, filePath)) {
    return true;
  }

  if (!boundary.hasExplicitReturnType) {
    return false;
  }

  const openingLine = getBoundaryOpeningLine(boundary.source);

  if (GOOD_RESULT_CONTRACT_RE.test(openingLine)) {
    return false;
  }

  return true;
}

function isInternalDomainHelperBoundary(
  filePath: string,
  boundary: ApiBoundary,
  signals: ApiResultSignal[],
): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (!INTERNAL_DOMAIN_HELPER_PATH_RE.test(normalizedPath)) {
    return false;
  }

  const kinds = new Set(signals.map((signal) => signal.kind));

  const helperLike =
    boundary.name === FILE_BOUNDARY ||
    INTERNAL_DOMAIN_HELPER_NAME_RE.test(boundary.name);

  if (!helperLike) {
    return false;
  }

  const hasOnlyInternalHelperSignals = [...kinds].every((kind) =>
    [NULLABLE_RETURN, BOOLEAN_RETURN, STRING_RETURN, AMBIGUOUS_OBJECT].includes(kind),
  );

  if (!hasOnlyInternalHelperSignals) {
    return false;
  }

  return (
    boundary.hasExplicitReturnType ||
    /:\s*[A-Z][A-Za-z0-9_]*(\s*\|\s*null)?\s*\{/.test(getBoundaryOpeningLine(boundary.source)) ||
    /export\s+function\s+[A-Za-z0-9_$]+\s*\([^)]*\)\s*:\s*[A-Z][A-Za-z0-9_]*(\s*\|\s*null)?/.test(boundary.source)
  );
}

function hasClearResultContract(boundary: ApiBoundary): boolean {
  if (GOOD_RESULT_CONTRACT_RE.test(boundary.source)) {
    return true;
  }

  if (
    boundary.hasExplicitReturnType &&
    /\b(Promise<\s*)?[A-Z][A-Za-z0-9_]*(Result|Response|Dto|DTO|ViewModel|Payload)\b/.test(
      getBoundaryOpeningLine(boundary.source),
    )
  ) {
    return true;
  }

  return false;
}

function findApiResultSignals(boundary: ApiBoundary): ApiResultSignal[] {
  const lines = boundary.source.split(/\r?\n/);
  const signals: ApiResultSignal[] = [];

  if (UNTYPED_PROMISE_RE.test(getBoundaryOpeningLine(boundary.source))) {
    signals.push({
      line: boundary.startLine,
      column: 1,
      kind: UNTYPED_PROMISE,
      statement: getBoundaryOpeningLine(boundary.source),
      evidence: "Boundary has an untyped or weak Promise return type.",
    });
  }

  if (
    !boundary.hasExplicitReturnType &&
    /async\s+function|async\s*\(/.test(getBoundaryOpeningLine(boundary.source))
  ) {
    signals.push({
      line: boundary.startLine,
      column: 1,
      kind: IMPLICIT_ANY_RESULT,
      statement: getBoundaryOpeningLine(boundary.source),
      evidence: "Async API/data boundary has no explicit return type.",
    });
  }

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!/\breturn\b/.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index);

    for (const pattern of RETURN_PATTERNS) {
      const matchIndex = statement.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      if (GOOD_RESULT_CONTRACT_RE.test(statement)) {
        continue;
      }

      signals.push({
        line: boundary.startLine + index,
        column: Math.max(1, rawLine.search(/\breturn\b/) + 1),
        kind: pattern.kind,
        statement,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function shouldSkipInternalHelperBoundary(
  boundary: ApiBoundary,
  signals: ApiResultSignal[],
): boolean {
  if (boundary.name === FILE_BOUNDARY) {
    return false;
  }

  if (boundary.isExported || boundary.isAsync) {
    return false;
  }

  const helperNamePattern =
    /^(get|has|is|infer|detect|reasonFor|questionFor|format|pick|score|unique|calculate|find|build|map|normalize|clean|strip|push|collect|extract)/;

  if (!helperNamePattern.test(boundary.name)) {
    return false;
  }

  const hasRealBoundarySignal =
    /\b(fetch|axios|request|response|NextResponse|Response\.json|JSON\.parse|readFile|writeFile|prisma|db\.|database|supabase|process\.env|client\.|repository\.|service\.)\b/i.test(
      boundary.source,
    );

  if (hasRealBoundarySignal) {
    return false;
  }

  const kinds = new Set(signals.map((signal) => signal.kind));

  const onlyHelperReturnShapeSignals = [...kinds].every((kind) =>
    [
      NULLABLE_RETURN,
      BOOLEAN_RETURN,
      STRING_RETURN,
      AMBIGUOUS_OBJECT,
      RAW_RETURN_TEXT,
    ].includes(kind),
  );

  return onlyHelperReturnShapeSignals;
}

function hasUnclearResult(
  boundary: ApiBoundary,
  signals: ApiResultSignal[],
): boolean {
  if (signals.length === 0) {
    return false;
  }

  const kinds = new Set(signals.map((signal) => signal.kind));

  if (kinds.has(IMPLICIT_ANY_RESULT) && signals.length >= 2) {
    return true;
  }

  if (kinds.has(UNTYPED_PROMISE)) {
    return true;
  }

  if (kinds.has(NULLABLE_RETURN) || kinds.has(BOOLEAN_RETURN) || kinds.has(STRING_RETURN)) {
    return true;
  }

  if (kinds.size >= 2) {
    return true;
  }

  if (!boundary.hasExplicitReturnType && signals.some((signal) => signal.kind === RAW_RETURN_TEXT)) {
    return true;
  }

  return signals.length >= 2;
}

function inferConfidence(
  boundary: ApiBoundary,
  signals: ApiResultSignal[],
): Finding["confidence"] {
  const kinds = new Set(signals.map((signal) => signal.kind));

  if (kinds.has(UNTYPED_PROMISE) || kinds.has(NULLABLE_RETURN)) {
    return "confirmed";
  }

  if (!boundary.hasExplicitReturnType && kinds.size >= 2) {
    return "likely";
  }

  if (kinds.has(IMPLICIT_ANY_RESULT)) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  boundary: ApiBoundary,
  signals: ApiResultSignal[],
): string[] {
  const kinds = [...new Set(signals.map((signal) => signal.kind))].sort();

  const evidence = [
    `Boundary "${boundary.name}" has unclear result signal(s): ${kinds.join(", ")}.`,
  ];

  if (!boundary.hasExplicitReturnType) {
    evidence.push("The boundary does not show an explicit return type.");
  }

  for (const signal of signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  return evidence;
}

function getBoundaryOpeningLine(source: string): string {
  return source.split(/\r?\n/)[0] ?? "";
}

function reduceSignals(signals: ApiResultSignal[]): ApiResultSignal[] {
  const seen = new Set<string>();
  const reduced: ApiResultSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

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
  boundaryName: string;
  startLine: number;
  signals: ApiResultSignal["kind"][];
}): string {
  return [
    input.ruleId,
    input.boundaryName,
    String(input.startLine),
    stableHash(input.signals.sort().join("|")),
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
