import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const GENERIC_DEFAULT_EMPTY_OBJECT_TEXT = "generic-default-empty-object";
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_42 = 42;
const RULE_SCORE_50 = 50;
const RULE_SCORE_62 = 62;
const RULE_SCORE_82 = 82;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const GENERIC_RESPONSE_ANY = "generic-response-any";
const GENERIC_DEFAULT_ANY = "generic-default-any";
const GENERIC_DEFAULT_RECORD_ANY = "generic-default-record-any";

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

type UnsafeGenericFallbackSignal = {
  line: number;
  column: number;
  kind:
    | "generic-default-any"
    | "generic-default-unknown-used-unsafely"
    | "generic-default-record-any"
    | "generic-default-empty-object"
    | "generic-default-object"
    | "generic-default-never-array"
    | "generic-wrapper-any"
    | "generic-response-any"
    | "unknown";
  genericName: string;
  fallbackType: string;
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const GENERIC_DEFAULT_RE =
  /<[\s\S]*?\b([A-Z][A-Za-z0-9_]*)\s*=\s*([^,>]+(?:<[^>]+>)?)[\s\S]*?>/;

const TYPE_OR_INTERFACE_GENERIC_RE =
  /^\s*(?:export\s+)?(?:type|interface)\s+[A-Z_a-z][A-Za-z0-9_]*\s*<[\s\S]*?\b([A-Z][A-Za-z0-9_]*)\s*=\s*([^,>]+(?:<[^>]+>)?)[\s\S]*?>/;

const FUNCTION_GENERIC_RE =
  /^\s*(?:export\s+)?(?:async\s+)?function\s+[a-zA-Z_$][\w$]*\s*<[\s\S]*?\b([A-Z][A-Za-z0-9_]*)\s*=\s*([^,>]+(?:<[^>]+>)?)[\s\S]*?>|^\s*(?:export\s+)?(?:const|let)\s+[a-zA-Z_$][\w$]*\s*=\s*<[\s\S]*?\b([A-Z][A-Za-z0-9_]*)\s*=\s*([^,>]+(?:<[^>]+>)?)[\s\S]*?>/;

const UNSAFE_FALLBACK_RE =
  /\b(any|object|Object|\{\}|Record\s*<\s*string\s*,\s*any\s*>|Record\s*<\s*string\s*,\s*unknown\s*>|unknown|never\[\]|Array\s*<\s*never\s*>)\b/;

const ANY_FALLBACK_RE =
  /\bany\b|Record\s*<\s*string\s*,\s*any\s*>/;

const UNKNOWN_FALLBACK_RE =
  /\bunknown\b|Record\s*<\s*string\s*,\s*unknown\s*>/;

const EMPTY_OBJECT_FALLBACK_RE = /^\s*\{\s*\}\s*$/;

const OBJECT_FALLBACK_RE = /^\s*(object|Object)\s*$/;

const NEVER_ARRAY_FALLBACK_RE = /^\s*(never\[\]|Array\s*<\s*never\s*>)\s*$/;

const RESPONSE_WRAPPER_RE =
  /\b(ApiResponse|ApiResult|Result|Response|FetchResult|QueryResult|MutationResult|ClientResponse|ServerResponse|Payload|Envelope)\s*</;

const WRAPPER_TYPE_RE =
  /\b(type|interface)\s+[A-Z_a-z][A-Za-z0-9_]*(Result|Response|Payload|Envelope|State|Props|Config|Options)\b/;

const UNSAFE_UNKNOWN_USAGE_RE =
  /\bdata\s*:\s*T\b|\bpayload\s*:\s*T\b|\bvalue\s*:\s*T\b|\bresponse\s*:\s*T\b|\bitems\s*:\s*T\[\]|\bRecord\s*<\s*string\s*,\s*T\s*>/;

const SAFE_GENERIC_CONSTRAINT_RE =
  /\bextends\s+(Record\s*<\s*string\s*,\s*unknown\s*>|object|unknown\[\]|readonly\s+unknown\[\]|string|number|boolean|PropertyKey)\b/;

const SAFE_FALLBACK_RE =
  /\bnever\b|void|null|undefined|Record\s*<\s*string\s*,\s*never\s*>|Readonly<Record\s*<\s*string\s*,\s*never\s*>>/;

const SAFE_COMMENT_RE =
  /generic-fallback-ok|intentional-generic-default|typed-boundary-ok/i;

const VALIDATION_BOUNDARY_RE =
  /\b(z\.object|safeParse|parse|validate|schema|Schema|assert|is[A-Z][A-Za-z0-9_]*)\b/;

export const e012Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_82,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    unsafe_generic_fallback: RULE_SCORE_28,
    any_generic_fallback: RULE_SCORE_30,
    broad_record_fallback: RULE_SCORE_22,
    api_response_generic: RULE_SCORE_20,
    generic_cast_boundary: RULE_SCORE_16,
  },
  negativeSignalWeights: {
    constrained_generic: RULE_SCORE_30,
    validation_boundary_present: RULE_SCORE_28,
    test_or_generated: RULE_SCORE_50,
    safe_generic_comment: RULE_SCORE_50,
  },
  maxVisiblePerFile: 3,
};

export const e012UnsafeGenericFallback: QualityRule = {
  id: "E-012",
  name: "Unsafe generic fallback",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "api_route", "ui_component", "state"],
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

      const signals = findUnsafeGenericFallbackSignals(source);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(signal),
          negativeSignals: collectNegativeSignals(signal, source, filePath),
          calibration: e012Calibration,
          strongContext: signal.kind === GENERIC_DEFAULT_ANY ||
            signal.kind === GENERIC_RESPONSE_ANY ||
            signal.kind === GENERIC_DEFAULT_RECORD_ANY,
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: e012UnsafeGenericFallback.id,
            ruleName: e012UnsafeGenericFallback.name,
            category: e012UnsafeGenericFallback.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e012UnsafeGenericFallback.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Generic fallback type is too broad or unsafe",
            problem:
              "This generic type has a fallback that weakens type safety when callers omit the type argument.",
            evidence: buildEvidence(signal),
            whyItMatters: e012UnsafeGenericFallback.docs.whyItMatters,
            recommendation:
              "Use a safer generic default that preserves intent. Prefer unknown with validation, a constrained domain base type, Record<string, never> for empty objects, or require callers to pass the generic explicitly.",
            impactAreas: ["type-safety", "maintainability", "runtime"],
            dedupeKey: buildDedupeKey({
              ruleId: e012UnsafeGenericFallback.id,
              filePath,
              line: signal.line,
              column: signal.column,
              genericName: signal.genericName,
              fallbackType: signal.fallbackType,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "generics", "fallback-type", "type-safety"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Generic defaults become the hidden type contract when callers omit type arguments. Unsafe fallbacks such as any, object, {}, or broad records allow weak assumptions to spread through otherwise typed code.",
    goodPattern:
      "Use explicit generic arguments, safe constrained defaults, schema-validated unknown, or narrow domain base types that preserve the contract.",
    badPattern:
      "Define helpers like ApiResponse<T = any>, Result<T = object>, Options<T = {}>, or Wrapper<T = Record<string, any>> and rely on the fallback in real code.",
  },
};

export default e012UnsafeGenericFallback;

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

function findUnsafeGenericFallbackSignals(
  source: string,
): UnsafeGenericFallbackSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: UnsafeGenericFallbackSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine) || SAFE_COMMENT_RE.test(rawLine)) {
      continue;
    }

    if (!line.includes("<") || !line.includes("=")) {
      continue;
    }

    const statement = collectStatement(lines, index, 10);

    if (!UNSAFE_FALLBACK_RE.test(statement)) {
      continue;
    }

    if (SAFE_FALLBACK_RE.test(statement)) {
      continue;
    }

    const genericParts = extractGenericDefault(statement);

    if (!genericParts) {
      continue;
    }

    const fallbackType = cleanFallbackType(genericParts.fallbackType);

    if (!isUnsafeFallbackType(fallbackType, statement, genericParts.genericName)) {
      continue;
    }

    signals.push({
      line: index + 1,
      column: Math.max(1, rawLine.indexOf(genericParts.genericName) + 1),
      kind: classifyGenericFallback({
        statement,
        fallbackType,
        genericName: genericParts.genericName,
      }),
      genericName: genericParts.genericName,
      fallbackType,
      statement,
      evidence: buildSignalEvidence({
        statement,
        fallbackType,
        genericName: genericParts.genericName,
      }),
    });
  }

  return reduceSignals(signals);
}

function extractGenericDefault(
  statement: string,
): { genericName: string; fallbackType: string } | undefined {
  const typeMatch = TYPE_OR_INTERFACE_GENERIC_RE.exec(statement);

  if (typeMatch?.[1] && typeMatch[2]) {
    return {
      genericName: typeMatch[1],
      fallbackType: typeMatch[2],
    };
  }

  const functionMatch = FUNCTION_GENERIC_RE.exec(statement);

  if (functionMatch) {
    const genericName = functionMatch[1] ?? functionMatch[3];
    const fallbackType = functionMatch[2] ?? functionMatch[4];

    if (genericName && fallbackType) {
      return {
        genericName,
        fallbackType,
      };
    }
  }

  const genericMatch = GENERIC_DEFAULT_RE.exec(statement);

  if (genericMatch?.[1] && genericMatch[2]) {
    return {
      genericName: genericMatch[1],
      fallbackType: genericMatch[2],
    };
  }

  return undefined;
}

function isUnsafeFallbackType(
  fallbackType: string,
  statement: string,
  genericName: string,
): boolean {
  if (ANY_FALLBACK_RE.test(fallbackType)) {
    return true;
  }

  if (EMPTY_OBJECT_FALLBACK_RE.test(fallbackType)) {
    return true;
  }

  if (OBJECT_FALLBACK_RE.test(fallbackType)) {
    return true;
  }

  if (NEVER_ARRAY_FALLBACK_RE.test(fallbackType)) {
    return true;
  }

  if (UNKNOWN_FALLBACK_RE.test(fallbackType)) {
    if (SAFE_GENERIC_CONSTRAINT_RE.test(statement)) {
      return false;
    }

    const genericUsageRe = new RegExp(
      UNSAFE_UNKNOWN_USAGE_RE.source.split("T").join(escapeRegExp(genericName)),
    );

    return genericUsageRe.test(statement);
  }

  return false;
}

function classifyGenericFallback(input: {
  statement: string;
  fallbackType: string;
  genericName: string;
}): UnsafeGenericFallbackSignal["kind"] {
  if (RESPONSE_WRAPPER_RE.test(input.statement)) {
    if (ANY_FALLBACK_RE.test(input.fallbackType)) {
      return GENERIC_RESPONSE_ANY;
    }

    return "generic-wrapper-any";
  }

  if (ANY_FALLBACK_RE.test(input.fallbackType)) {
    return GENERIC_DEFAULT_ANY;
  }

  if (UNKNOWN_FALLBACK_RE.test(input.fallbackType)) {
    return "generic-default-unknown-used-unsafely";
  }

  if (/Record\s*<\s*string\s*,\s*any\s*>/.test(input.fallbackType)) {
    return GENERIC_DEFAULT_RECORD_ANY;
  }

  if (EMPTY_OBJECT_FALLBACK_RE.test(input.fallbackType)) {
    return GENERIC_DEFAULT_EMPTY_OBJECT_TEXT;
  }

  if (OBJECT_FALLBACK_RE.test(input.fallbackType)) {
    return "generic-default-object";
  }

  if (NEVER_ARRAY_FALLBACK_RE.test(input.fallbackType)) {
    return "generic-default-never-array";
  }

  return "unknown";
}

function buildSignalEvidence(input: {
  statement: string;
  fallbackType: string;
  genericName: string;
}): string {
  if (ANY_FALLBACK_RE.test(input.fallbackType)) {
    return `Generic "${input.genericName}" defaults to "${input.fallbackType}", which removes type safety when omitted.`;
  }

  if (UNKNOWN_FALLBACK_RE.test(input.fallbackType)) {
    return `Generic "${input.genericName}" defaults to unknown but is used in a broad wrapper shape without visible narrowing.`;
  }

  if (EMPTY_OBJECT_FALLBACK_RE.test(input.fallbackType)) {
    return `Generic "${input.genericName}" defaults to {}, which accepts many non-nullish values and is rarely a safe object contract.`;
  }

  if (OBJECT_FALLBACK_RE.test(input.fallbackType)) {
    return `Generic "${input.genericName}" defaults to object/Object, which is broad and weak for a reusable contract.`;
  }

  if (NEVER_ARRAY_FALLBACK_RE.test(input.fallbackType)) {
    return `Generic "${input.genericName}" defaults to a never array, which may hide missing caller intent.`;
  }

  return `Generic "${input.genericName}" has an unsafe fallback type: ${input.fallbackType}.`;
}

function inferSeverity(
  signal: UnsafeGenericFallbackSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === GENERIC_DEFAULT_ANY ||
    signal.kind === GENERIC_RESPONSE_ANY ||
    signal.kind === GENERIC_DEFAULT_RECORD_ANY
  ) {
    return "warning";
  }

  return e012UnsafeGenericFallback.defaultSeverity;
}

function inferConfidence(signal: UnsafeGenericFallbackSignal): Finding["confidence"] {
  if (
    signal.kind === GENERIC_DEFAULT_ANY ||
    signal.kind === GENERIC_RESPONSE_ANY ||
    signal.kind === GENERIC_DEFAULT_RECORD_ANY ||
    signal.kind === GENERIC_DEFAULT_EMPTY_OBJECT_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: UnsafeGenericFallbackSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Generic parameter: ${signal.genericName}.`,
    `Fallback type: ${signal.fallbackType}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectPositiveSignals(signal: UnsafeGenericFallbackSignal): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "unsafe_generic_fallback", evidence: signal.evidence },
  ];

  if (signal.kind === GENERIC_DEFAULT_ANY || signal.kind === GENERIC_RESPONSE_ANY) {
    signals.push({ id: "any_generic_fallback", evidence: "Generic defaults to any." });
  }
  if (signal.kind === GENERIC_DEFAULT_RECORD_ANY || /Record\s*</.test(signal.fallbackType)) {
    signals.push({ id: "broad_record_fallback", evidence: `Generic fallback is ${signal.fallbackType}.` });
  }
  if (RESPONSE_WRAPPER_RE.test(signal.statement)) {
    signals.push({ id: "api_response_generic", evidence: "Generic fallback is on a response/result wrapper." });
  }
  if (/\bas\s+[A-Z][A-Za-z0-9_]*\b|<\s*[A-Z][A-Za-z0-9_]*\s*>/.test(signal.statement)) {
    signals.push({ id: "generic_cast_boundary", evidence: "Generic fallback appears near a type assertion/cast boundary." });
  }

  return signals;
}

function collectNegativeSignals(
  signal: UnsafeGenericFallbackSignal,
  source: string,
  filePath: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = normalizePath(filePath);

  if (TEST_FILE_RE.test(normalizedPath) || GENERATED_OR_VENDOR_RE.test(normalizedPath)) {
    signals.push({ id: "test_or_generated", evidence: "Test/generated files are downgraded." });
  }
  if (SAFE_COMMENT_RE.test(signal.statement)) {
    signals.push({ id: "safe_generic_comment", evidence: "Local comment marks generic fallback intentional." });
  }
  if (SAFE_GENERIC_CONSTRAINT_RE.test(signal.statement)) {
    signals.push({ id: "constrained_generic", evidence: "Generic has an explicit constraint." });
  }
  if (VALIDATION_BOUNDARY_RE.test(source)) {
    signals.push({ id: "validation_boundary_present", evidence: "Validation/narrowing boundary is present in the file." });
  }

  return signals;
}

function collectStatement(
  lines: string[],
  startIndex: number,
  maxLines: number,
): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + maxLines);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    const joined = collected.join("\n");

    if (
      hasBalancedAngles(joined) &&
      (line.includes(";") ||
        line.includes("{") ||
        line.includes("=>") ||
        line.trim().endsWith(">"))
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function hasBalancedAngles(value: string): boolean {
  let depth = 0;

  for (const char of value) {
    if (char === "<") {
      depth += 1;
    } else if (char === ">") {
      depth -= 1;
    }
  }

  return depth <= 0;
}

function cleanFallbackType(value: string): string {
  return value
    .replace(/[;,)\]{]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function reduceSignals(
  signals: UnsafeGenericFallbackSignal[],
): UnsafeGenericFallbackSignal[] {
  const seen = new Set<string>();
  const reduced: UnsafeGenericFallbackSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.genericName}:${signal.fallbackType}`;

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
  genericName: string;
  fallbackType: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.genericName,
    input.fallbackType,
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

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
