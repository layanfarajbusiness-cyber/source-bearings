import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import type { DetectionCalibration, DetectionSignal } from "../shared/detection-pipeline";
import { createWave3Finding } from "../shared/wave3-detection-support";
import { findRawInputAstSignals } from "./d006-raw-input-ast-signals";
import type { RawInputSignal } from "./d006-raw-input-types";
const RULE_SCORE_20 = 20;
const RULE_SCORE_30 = 30;

export type { RawInputSignal } from "./d006-raw-input-types";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  ast?: unknown;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type ValidationSignal = {
  line: number;
  kind:
    | "schema-parse"
    | "safe-parse"
    | "validate-function"
    | "type-guard"
    | "assertion-function"
    | "known-validator"
    | "manual-required-check";
  evidence: string;
};

const REQUEST_JSON_INPUT_KIND: RawInputSignal["kind"] = "request-json";
const REQUEST_FORM_DATA_INPUT_KIND: RawInputSignal["kind"] = "request-form-data";
const VALIDATION_PRESENT_NEGATIVE_WEIGHT = 18;
const VALIDATION_LOOKAHEAD_LINES = 18;
const D006_WARNING_THRESHOLD = 82;
const D006_INFO_THRESHOLD = 62;
const D006_SHADOW_THRESHOLD = 42;
const RAW_BOUNDARY_INPUT_WEIGHT = 28;
const RAW_INPUT_USED_DIRECTLY_WEIGHT = 24;
const ROUTE_HANDLER_CONTEXT_WEIGHT = 16;
const MUTATION_BOUNDARY_WEIGHT = 12;
const SOURCE_BACKED_STATIC_ANALYSIS_WEIGHT = 10;
const SCHEMA_OR_VALIDATION_BOUNDARY_WEIGHT = 36;
const DEMO_OR_EXAMPLE_FILE_WEIGHT = 40;
const D006_MAX_VISIBLE_PER_FILE = 3;
const STABLE_HASH_SEED = 5381;
const STABLE_HASH_MULTIPLIER = 33;
const STABLE_HASH_RADIX = 16;
const STABLE_HASH_PADDING = 8;
const UNSIGNED_SHIFT = 0;

const RAW_INPUT_PATTERNS: Array<{
  kind: RawInputSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: REQUEST_JSON_INPUT_KIND,
    pattern: /\b(?:request|req)\s*\.\s*json\s*\(/i,
    evidence: "Request JSON body is read directly.",
  },
  {
    kind: REQUEST_FORM_DATA_INPUT_KIND,
    pattern: /\b(?:request|req)\s*\.\s*formData\s*\(/i,
    evidence: "Request form data is read directly.",
  },
  {
    kind: "search-params",
    pattern: /\b(?:searchParams|nextUrl\.searchParams|url\.searchParams)\b/i,
    evidence: "URL search parameters are read directly.",
  },
  {
    kind: "route-params",
    pattern: /\bparams\s*\.\s*[a-zA-Z_$][\w$]*|\bparams\s*[:=]/i,
    evidence: "Route parameters are read directly.",
  },
  {
    kind: "headers",
    pattern: /\b(?:headers|request\.headers|req\.headers)\s*\.\s*(get|has)|\bheaders\s*\(\s*\)/i,
    evidence: "Request headers are read directly.",
  },
  {
    kind: "cookies",
    pattern: /\b(?:cookies|request\.cookies|req\.cookies)\s*\.\s*(get|has)|\bcookies\s*\(\s*\)/i,
    evidence: "Request cookies are read directly.",
  },
  {
    kind: "body",
    pattern: /\b(?:request|req)\s*\.\s*(body|text|arrayBuffer|blob)\s*\(?/i,
    evidence: "Raw request body is read directly.",
  },
];

const VARIABLE_ASSIGNMENT_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:await\s+)?(.+)/;

const VALIDATION_PATTERNS: Array<{
  kind: ValidationSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "schema-parse",
    pattern: /\b[a-zA-Z_$][\w$]*(Schema|Validator|Contract)\s*\.\s*parse\s*\(/,
    evidence: "Schema parse call detected.",
  },
  {
    kind: "safe-parse",
    pattern: /\b[a-zA-Z_$][\w$]*(Schema|Validator|Contract)\s*\.\s*safeParse\s*\(/,
    evidence: "Schema safeParse call detected.",
  },
  {
    kind: "known-validator",
    pattern: /\b(z|zod|yup|joi|valibot|arktype|superstruct)\b|\bvalidate\s*\(|\bvalidator\s*\./i,
    evidence: "Known validation library or validator call detected.",
  },
  {
    kind: "validate-function",
    pattern: /\b(validate|parse|sanitize|normalize|validateInput|parseInput|assertValid)\w*\s*\(/i,
    evidence: "Validation/parsing helper call detected.",
  },
  {
    kind: "type-guard",
    pattern: /\bis[A-Z][A-Za-z0-9_]*\s*\(|\bhas[A-Z][A-Za-z0-9_]*\s*\(/,
    evidence: "Type guard style check detected.",
  },
  {
    kind: "assertion-function",
    pattern: /\b(assert|invariant|ensure|require)[A-Z_a-z0-9]*\s*\(/,
    evidence: "Assertion/invariant helper call detected.",
  },
  {
    kind: "manual-required-check",
    pattern: /\bif\s*\([^)]*(!|===\s*undefined|===\s*null|typeof|Array\.isArray|Number\.isFinite)[^)]*\)/,
    evidence: "Manual required-field/type check detected.",
  },
];

const ROUTE_HANDLER_RE =
  /^\s*export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(|^\s*export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/;

const SECURITY_WORD_BLOCKLIST = [
  "vulnerability",
  "exploit",
  "attack",
  "injection",
  "unsafe for production",
  "security risk",
];

export const d006Calibration: DetectionCalibration = {
  warningThreshold: D006_WARNING_THRESHOLD,
  infoThreshold: D006_INFO_THRESHOLD,
  shadowThreshold: D006_SHADOW_THRESHOLD,
  positiveSignalWeights: {
    "raw-boundary-input": RAW_BOUNDARY_INPUT_WEIGHT,
    "raw-input-used-directly": RAW_INPUT_USED_DIRECTLY_WEIGHT,
    "route-handler-context": ROUTE_HANDLER_CONTEXT_WEIGHT,
    "mutation-boundary": MUTATION_BOUNDARY_WEIGHT,
    "source-backed-static-analysis": SOURCE_BACKED_STATIC_ANALYSIS_WEIGHT,
  },
  negativeSignalWeights: {
    "schema-or-validation-boundary": SCHEMA_OR_VALIDATION_BOUNDARY_WEIGHT,
    "file-level-validation-present": VALIDATION_PRESENT_NEGATIVE_WEIGHT,
    "read-only-request-metadata": VALIDATION_PRESENT_NEGATIVE_WEIGHT,
    "demo-or-example-file": DEMO_OR_EXAMPLE_FILE_WEIGHT,
  },
  maxVisiblePerFile: D006_MAX_VISIBLE_PER_FILE,
};

export const d006RawInputWithoutValidationBoundary: QualityRule = {
  id: "D-006",
  name: "Raw input without validation boundary",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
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

      if (!isInputBoundaryFile(filePath, source)) {
        continue;
      }

      const rawInputSignals = findRawInputSignals(file, source);

      if (rawInputSignals.length === 0) {
        continue;
      }

      const validationSignals = findValidationSignals(source);

      for (const rawInputSignal of rawInputSignals) {
        if (hasNearbyValidation(rawInputSignal, validationSignals, source)) {
          continue;
        }

        const problem =
          "This API/data boundary reads raw input without a nearby validation or parsing boundary that proves the expected shape before the value is used.";

        const recommendation =
          "Parse and validate raw input at the boundary using a schema, typed parser, type guard, or explicit required-field checks before passing the value into business or data logic.";

        assertNoSecurityWording(problem);
        assertNoSecurityWording(recommendation);

        const finding = createWave3Finding({
            ruleId: d006RawInputWithoutValidationBoundary.id,
            ruleName: d006RawInputWithoutValidationBoundary.name,
            category: d006RawInputWithoutValidationBoundary.category,
            source,
            severity: d006RawInputWithoutValidationBoundary.defaultSeverity,
            confidence: inferConfidence(rawInputSignal, validationSignals),
            maturity: d006RawInputWithoutValidationBoundary.maturity,
            filePath,
            startLine: rawInputSignal.line,
            startColumn: rawInputSignal.column,
            title: "Raw input is used without a validation boundary",
            problem,
            evidence: buildEvidence(rawInputSignal, validationSignals),
            whyItMatters: d006RawInputWithoutValidationBoundary.docs.whyItMatters,
            recommendation,
            impactAreas: ["data-integrity", "testability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: d006RawInputWithoutValidationBoundary.id,
              filePath,
              line: rawInputSignal.line,
              statement: rawInputSignal.statement,
            }),
            relatedFiles: [],
            tags: ["api", "data-boundary", "validation-boundary"],
            positiveSignals: collectPositiveSignals(rawInputSignal, filePath, source),
            negativeSignals: collectNegativeSignals(rawInputSignal, validationSignals, filePath),
            calibration: d006Calibration,
            strongContext: rawInputSignal.kind === REQUEST_JSON_INPUT_KIND ||
              rawInputSignal.kind === REQUEST_FORM_DATA_INPUT_KIND ||
              rawInputSignal.kind === "body",
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Raw request data has an unknown shape until the boundary proves it. Without validation or parsing, downstream code must guess whether fields exist, which makes behavior harder to test and easier to break during future changes.",
    goodPattern:
      "Read raw input, immediately parse it through a schema or typed boundary, then pass only validated data into services or repositories.",
    badPattern:
      "Read request.json(), params, searchParams, headers, or cookies and use the values directly in business/data logic without validating the expected shape.",
  },
};

export default d006RawInputWithoutValidationBoundary;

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


function isInternalQualityImplementationPath(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    /(^|\/)(src\/quality\/)?(rules|detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath) ||
    /^(rules|detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath)
  );
}

function shouldSkipFile(filePath: string, context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const requestedFile = value.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  if (isInternalQualityImplementationPath(filePath)) {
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
    lowerPath.includes("/tests/") ||
    lowerPath.includes("/__generated__/") ||
    lowerPath.includes("/generated/") ||
    lowerPath.includes("/fixtures/") ||
    lowerPath.includes("/demo/")
  );
}

function isInputBoundaryFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.toLowerCase();

  return (
    normalizedPath.includes("/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.tsx") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.endsWith("/route.jsx") ||
    normalizedPath.includes("/actions/") ||
    normalizedPath.includes("/server/") ||
    normalizedPath.includes("/services/") ||
    looksLikeRouteHandler(source)
  );
}

function looksLikeRouteHandler(source: string): boolean {
  return source.split(/\r?\n/).some((line) => ROUTE_HANDLER_RE.test(line));
}

function findRawInputSignals(file: MinimalParsedFile, source: string): RawInputSignal[] {
  const astSignals = findRawInputAstSignals(file.ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findRawInputTextSignals(source);
}

function findRawInputTextSignals(source: string): RawInputSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: RawInputSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const pattern of RAW_INPUT_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      const statement = collectStatement(lines, index);

      signals.push({
        line: index + 1,
        column: Math.max(1, matchIndex + 1),
        kind: pattern.kind,
        variableName: findAssignedVariable(line),
        statement,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceRawInputAstSignals(signals);
}

function findValidationSignals(source: string): ValidationSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ValidationSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const pattern of VALIDATION_PATTERNS) {
      if (!pattern.pattern.test(line)) {
        continue;
      }

      signals.push({
        line: index + 1,
        kind: pattern.kind,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceValidationSignals(signals);
}

function hasNearbyValidation(
  rawInputSignal: RawInputSignal,
  validationSignals: ValidationSignal[],
  source: string,
): boolean {
  const nearbySignals = validationSignals.filter(
    (signal) =>
      signal.line >= Math.max(1, rawInputSignal.line - 5) &&
      signal.line <= rawInputSignal.line + VALIDATION_LOOKAHEAD_LINES,
  );

  if (nearbySignals.length > 0) {
    return true;
  }

  if (!rawInputSignal.variableName) {
    return false;
  }

  const lines = source.split(/\r?\n/);
  const localWindow = lines
    .slice(rawInputSignal.line - 1, Math.min(lines.length, rawInputSignal.line + RULE_SCORE_20))
    .join("\n");

  const variable = escapeRegExp(rawInputSignal.variableName);

  const variableValidationRe = new RegExp(
    [
      `${variable}\\s*=\\s*[^;]*(parse|safeParse|validate|sanitize|normalize)`,
      `(parse|safeParse|validate|sanitize|normalize)[A-Za-z0-9_]*\\s*\\(\\s*${variable}`,
      `if\\s*\\([^)]*${variable}[^)]*(typeof|Array\\.isArray|Number\\.isFinite|===\\s*undefined|===\\s*null|!)`,
    ].join("|"),
    "i",
  );

  return variableValidationRe.test(localWindow);
}

function inferConfidence(
  rawInputSignal: RawInputSignal,
  validationSignals: ValidationSignal[],
): Finding["confidence"] {
  const hasAnyValidationInFile = validationSignals.length > 0;

  if (!hasAnyValidationInFile) {
    return "confirmed";
  }

  if (
    rawInputSignal.kind === REQUEST_JSON_INPUT_KIND ||
    rawInputSignal.kind === REQUEST_FORM_DATA_INPUT_KIND ||
    rawInputSignal.kind === "body"
  ) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  rawInputSignal: RawInputSignal,
  validationSignals: ValidationSignal[],
): string[] {
  const evidence = [
    `${rawInputSignal.evidence} Line ${rawInputSignal.line}.`,
    "No nearby schema parse, safeParse, validation helper, type guard, assertion, or required-field check was detected.",
  ];

  if (rawInputSignal.variableName) {
    evidence.push(
      `Raw input appears assigned to "${rawInputSignal.variableName}" before a validation boundary is visible.`,
    );
  }

  if (validationSignals.length > 0) {
    evidence.push(
      "Validation exists elsewhere in the file, but not close enough to this raw input boundary to prove this value's shape.",
    );
  }

  return evidence;
}

function collectPositiveSignals(
  rawInputSignal: RawInputSignal,
  filePath: string,
  source: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    {
      id: "raw-boundary-input",
      evidence: rawInputSignal.evidence,
    },
    {
      id: "source-backed-static-analysis",
      evidence: `Raw input signal was found in ${filePath}.`,
    },
  ];

  if (rawInputSignal.variableName) {
    signals.push({
      id: "raw-input-used-directly",
      evidence: `Raw input is assigned to "${rawInputSignal.variableName}" without a nearby validation boundary.`,
    });
  }

  if (looksLikeRouteHandler(source)) {
    signals.push({
      id: "route-handler-context",
      evidence: "File contains an exported route handler boundary.",
    });
  }

  if (/\b(POST|PUT|PATCH|DELETE)\b/.test(source)) {
    signals.push({
      id: "mutation-boundary",
      evidence: "Raw input is read in a mutating request boundary.",
    });
  }

  return signals;
}

function collectNegativeSignals(
  rawInputSignal: RawInputSignal,
  validationSignals: ValidationSignal[],
  filePath: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/").toLowerCase();

  if (validationSignals.length > 0) {
    signals.push({
      id: "file-level-validation-present",
      evidence: "Validation exists elsewhere in the file, but not close enough to prove this raw input.",
    });
  }

  if (["headers", "cookies", "search-params", "route-params"].includes(rawInputSignal.kind)) {
    signals.push({
      id: "read-only-request-metadata",
      evidence: "Signal comes from request metadata rather than a raw request payload.",
    });
  }

  if (/(^|\/)(examples?|demo|fixtures?)\//i.test(normalizedPath)) {
    signals.push({
      id: "demo-or-example-file",
      evidence: "File path suggests demo, example, or fixture code.",
    });
  }

  return signals;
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
      line.includes("})") ||
      line.includes("});") ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function findAssignedVariable(line: string): string | undefined {
  const match = VARIABLE_ASSIGNMENT_RE.exec(line);

  return match?.[1];
}

function reduceRawInputAstSignals(signals: RawInputSignal[]): RawInputSignal[] {
  const seen = new Set<string>();
  const reduced: RawInputSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.column}:${signal.statement}`;
    if (seen.has(key)) continue;

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function reduceRawInputSignals(signals: RawInputSignal[]): RawInputSignal[] {
  const seen = new Set<string>();
  const reduced: RawInputSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.variableName ?? ""}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.slice(0, RULE_SCORE_30);
}

function reduceValidationSignals(signals: ValidationSignal[]): ValidationSignal[] {
  const seen = new Set<string>();
  const reduced: ValidationSignal[] = [];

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

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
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
  let hash = STABLE_HASH_SEED;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * STABLE_HASH_MULTIPLIER) ^ value.charCodeAt(index);
  }

  return (hash >>> UNSIGNED_SHIFT)
    .toString(STABLE_HASH_RADIX)
    .padStart(STABLE_HASH_PADDING, "0");
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function assertNoSecurityWording(value: string): void {
  const normalized = value.toLowerCase();

  for (const blocked of SECURITY_WORD_BLOCKLIST) {
    if (normalized.includes(blocked)) {
      throw new Error(
        `D-006 must remain quality-only and cannot use security wording: ${blocked}`,
      );
    }
  }
}
