import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import { shouldDowngradeTypeTestFinding } from "./type-test-applicability";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";

const FUNCTION_PARAMETER_TEXT = "function-parameter";
const GENERIC_ARGUMENT_TEXT = "generic-argument";
const TYPE_ANNOTATION_TEXT = "type-annotation";
const FUNCTION_RETURN_TEXT = "function-return";
const BLOCK_COMMENT_TEXT = "block-comment";
const LINE_COMMENT_TEXT = "line-comment";
const SINGLE_QUOTE_TEXT = "single-quote";
const DOUBLE_QUOTE_TEXT = "double-quote";
const TSANYKEYWORD_TEXT = "TSAnyKeyword";
const TSARRAYTYPE_TEXT = "TSArrayType";
const RECORD_ANY_TEXT = "record-any";
const TYPESCRIPT_TEXT = "typescript";
const ARRAY_ANY_TEXT = "array-any";
const ASSERTION_TEXT = "assertion";
const TEMPLATE_TEXT = "template";
const RULE_SCORE_16 = 16;
const RULE_SCORE_25 = 25;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_100 = 100;
const RULE_SCORE_5381 = 5381;

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
  ast?: unknown;
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type ExplicitAnySignal = {
  line: number;
  column: number;
  kind:
    | "type-annotation"
    | "generic-argument"
    | "array-any"
    | "record-any"
    | "function-return"
    | "function-parameter"
    | "assertion"
    | "unknown";
  statement: string;
  evidence: string;
};

const EXPLICIT_ANY_PATTERNS: Array<{
  kind: ExplicitAnySignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: FUNCTION_PARAMETER_TEXT,
    pattern: /\([^\)]*\b[a-zA-Z_$][\w$]*\s*:\s*any\b[^\)]*\)/,
    evidence: "Function parameter is typed as any.",
  },
  {
    kind: FUNCTION_RETURN_TEXT,
    pattern: /\)\s*:\s*any\b/,
    evidence: "Function return type is any.",
  },
  {
    kind: TYPE_ANNOTATION_TEXT,
    pattern: /\b(?:const|let|var|type|interface)\b[\s\S]*?:\s*any\b/,
    evidence: "A variable, property, or type member is explicitly typed as any.",
  },
  {
    kind: ARRAY_ANY_TEXT,
    pattern: /\bany\s*\[\]|\bArray\s*<\s*any\s*>/,
    evidence: "Array element type is any.",
  },
  {
    kind: RECORD_ANY_TEXT,
    pattern: /\bRecord\s*<\s*[^,>]+,\s*any\s*>/,
    evidence: "Record value type is any.",
  },
  {
    kind: GENERIC_ARGUMENT_TEXT,
    pattern: /<[^>\n]*\bany\b[^>\n]*>/,
    evidence: "Generic type argument uses any.",
  },
  {
    kind: ASSERTION_TEXT,
    pattern: /\bas\s+any\b|<any>\s*[a-zA-Z_$({[]/,
    evidence: "Value is asserted as any.",
  },
];


function maskNonCodeForExplicitAny(source: string): string {
  let output = "";
  let index = 0;
  let state:
    | "code"
    | "line-comment"
    | "block-comment"
    | "single-quote"
    | "double-quote"
    | "template"
    | "regex";
  state = "code";

  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (state === "code") {
      if (char === "/" && next === "/") {
        output += "  ";
        index += 2;
        state = LINE_COMMENT_TEXT;
        continue;
      }

      if (char === "/" && next === "*") {
        output += "  ";
        index += 2;
        state = BLOCK_COMMENT_TEXT;
        continue;
      }

      if (char === "'") {
        output += " ";
        index += 1;
        state = SINGLE_QUOTE_TEXT;
        continue;
      }

      if (char === '"') {
        output += " ";
        index += 1;
        state = DOUBLE_QUOTE_TEXT;
        continue;
      }

      if (char === "`") {
        output += " ";
        index += 1;
        state = TEMPLATE_TEXT;
        continue;
      }

      if (char === "/" && looksLikeRegexStart(source, index)) {
        output += " ";
        index += 1;
        state = "regex";
        continue;
      }

      output += char;
      index += 1;
      continue;
    }

    if (state === LINE_COMMENT_TEXT) {
      if (char === "\n") {
        output += "\n";
        state = "code";
      } else {
        output += " ";
      }
      index += 1;
      continue;
    }

    if (state === BLOCK_COMMENT_TEXT) {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 2;
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
        index += 1;
      }
      continue;
    }

    if (state === SINGLE_QUOTE_TEXT || state === DOUBLE_QUOTE_TEXT || state === TEMPLATE_TEXT || state === "regex") {
      const end =
        state === SINGLE_QUOTE_TEXT ? "'" :
        state === DOUBLE_QUOTE_TEXT ? '"' :
        state === TEMPLATE_TEXT ? "`" :
        "/";

      if (char === "\\" && index + 1 < source.length) {
        output += "  ";
        index += 2;
        continue;
      }

      if (char === end) {
        output += " ";
        index += 1;
        state = "code";
        continue;
      }

      output += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }
  }

  return output;
}

function looksLikeRegexStart(source: string, index: number): boolean {
  const previous = source.slice(Math.max(0, index - RULE_SCORE_40), index).trimEnd();
  const previousChar = previous.at(-1) ?? "";

  return (
    previous.length === 0 ||
    "([{=,:;!&|?return".includes(previousChar) ||
    /\b(?:return|case|throw|typeof|instanceof|new)$/.test(previous)
  );
}


const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const ALLOWED_ANY_CONTEXT_RE =
  /eslint-disable|@typescript-eslint\/no-explicit-any|TODO\(typed-boundary\)|FIXME\(typed-boundary\)|unknown\sinstead/i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const e001Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "explicit-any": RULE_SCORE_100,
  },
  negativeSignalWeights: {},
  maxVisiblePerFile: RULE_SCORE_25,
  inherentlyCertain: true,
};

export const e001ExplicitAny: QualityRule = {
  id: "E-001",
  name: "Explicit any",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "ui_component", "page", "state"],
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

      const signals = findExplicitAnySignals(file, source);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: [{ id: "explicit-any", evidence: signal.evidence }],
          calibration: e001Calibration,
          inherentlyCertain: true,
          strongContext: true,
        });

        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: e001ExplicitAny.id,
            ruleName: e001ExplicitAny.name,
            category: e001ExplicitAny.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e001ExplicitAny.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Explicit any weakens TypeScript safety",
            problem:
              "This code uses an explicit any type, which removes TypeScript's ability to check the value at this boundary.",
            evidence: buildEvidence(signal),
            whyItMatters: e001ExplicitAny.docs.whyItMatters,
            recommendation:
              "Replace any with a specific type when the shape is known. Use unknown at unsafe boundaries, then narrow it with validation, type guards, or schema parsing before use.",
            impactAreas: ["maintainability", "testability", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: e001ExplicitAny.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "type-safety", "any", "maintainability"],
          });

        if (finding) findings.push(applyExplicitAnyContextCalibration(finding, filePath, signal));
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Explicit any disables the main value of TypeScript at the exact place where correctness should be checked. It allows wrong shapes, missing fields, and invalid assumptions to move through the code without feedback.",
    goodPattern:
      "Use specific domain types for known shapes and use unknown for unsafe external input until it is validated and narrowed.",
    badPattern:
      "Use any for parameters, return values, arrays, records, generics, or assertions to silence TypeScript errors instead of modeling the real type.",
  },
};

export default e001ExplicitAny;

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


function findExplicitAnySignals(
  file: MinimalParsedFile,
  source: string,
): ExplicitAnySignal[] {
  const astSignals = findExplicitAnyAstSignals(file.ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findExplicitAnyTextSignals(source);
}

function findExplicitAnyAstSignals(ast: unknown, source: string): ExplicitAnySignal[] {
  const signals: ExplicitAnySignal[] = [];

  const anyKeywordNodes = findAstNodes(ast, (node) => {
    return (
      nodeType(node) === TSANYKEYWORD_TEXT ||
      nodeType(node) === TSARRAYTYPE_TEXT ||
      nodeType(node) === "TSTypeReference" ||
      nodeType(node) === "TSAsExpression" ||
      nodeType(node) === "TSTypeAssertion"
    );
  });

  for (const node of anyKeywordNodes) {
    const signal = explicitAnySignalFromAstNode(node, source);

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function explicitAnySignalFromAstNode(
  node: AstLikeNode,
  source: string,
): ExplicitAnySignal | undefined {
  const type = nodeType(node);

  if (type === TSANYKEYWORD_TEXT) {
    return createAstSignal({
      node,
      source,
      kind: inferAnyKeywordKind(node),
      evidence: "Explicit any keyword is used.",
    });
  }

  if (type === TSARRAYTYPE_TEXT && containsAnyKeyword(node)) {
    return createAstSignal({
      node,
      source,
      kind: ARRAY_ANY_TEXT,
      evidence: "Array element type is any.",
    });
  }

  if (type === "TSTypeReference" && isAnyGenericReference(node)) {
    return createAstSignal({
      node,
      source,
      kind: inferTypeReferenceKind(node),
      evidence: "Generic type argument uses any.",
    });
  }

  if ((type === "TSAsExpression" || type === "TSTypeAssertion") && containsAnyKeyword(node)) {
    return createAstSignal({
      node,
      source,
      kind: ASSERTION_TEXT,
      evidence: "Value is asserted as any.",
    });
  }

  return undefined;
}

function createAstSignal(input: {
  node: AstLikeNode;
  source: string;
  kind: ExplicitAnySignal["kind"];
  evidence: string;
}): ExplicitAnySignal {
  const location = getNodeLocation(input.node);
  const statement = getStatementForLocation(input.source, location.line);

  return {
    line: location.line,
    column: location.column,
    kind: input.kind,
    statement,
    evidence: input.evidence,
  };
}

function containsAnyKeyword(node: unknown): boolean {
  return findAstNodes(node, (candidate) => nodeType(candidate) === TSANYKEYWORD_TEXT).length > 0;
}

function isAnyGenericReference(node: AstLikeNode): boolean {
  const typeName = getTypeReferenceName(node);

  if (typeName === "Array") {
    return containsAnyKeyword(node);
  }

  if (typeName === "Record") {
    return containsAnyKeyword(node);
  }

  return containsAnyKeyword(node);
}

function inferTypeReferenceKind(node: AstLikeNode): ExplicitAnySignal["kind"] {
  const typeName = getTypeReferenceName(node);

  if (typeName === "Array") {
    return ARRAY_ANY_TEXT;
  }

  if (typeName === "Record") {
    return RECORD_ANY_TEXT;
  }

  return GENERIC_ARGUMENT_TEXT;
}

function inferAnyKeywordKind(node: AstLikeNode): ExplicitAnySignal["kind"] {
  const parent = findNearestParentType(node);

  if (parent === TSARRAYTYPE_TEXT) {
    return ARRAY_ANY_TEXT;
  }

  if (parent === "TSTypeParameterInstantiation") {
    return GENERIC_ARGUMENT_TEXT;
  }

  if (parent === "TSTypeAnnotation") {
    return TYPE_ANNOTATION_TEXT;
  }

  return "unknown";
}

function findNearestParentType(node: AstLikeNode): string {
  const parent = (node as { parent?: AstLikeNode }).parent;
  return parent ? nodeType(parent) : "";
}

function getTypeReferenceName(node: AstLikeNode): string {
  const typeName = (node as { typeName?: AstLikeNode }).typeName;

  if (!typeName) {
    return "";
  }

  const name = (typeName as { name?: unknown }).name;
  if (typeof name === "string") {
    return name;
  }

  return "";
}

function getStatementForLocation(source: string, lineNumber: number): string {
  const lines = source.split(/\r?\n/);
  const index = Math.max(0, lineNumber - 1);
  return (lines[index] ?? "").trim();
}


function findExplicitAnyTextSignals(source: string): ExplicitAnySignal[] {
  const maskedSource = maskNonCodeForExplicitAny(source);
  const lines = maskedSource.split(/\r?\n/);
  const originalLines = source.split(/\r?\n/);
  const signals: ExplicitAnySignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripInlineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine) || ALLOWED_ANY_CONTEXT_RE.test(rawLine)) {
      continue;
    }

    for (const pattern of EXPLICIT_ANY_PATTERNS) {
      const match = pattern.pattern.exec(line);

      if (!match) {
        continue;
      }

      const anyIndex = line.search(/\bany\b/);

      signals.push({
        line: index + 1,
        column: Math.max(1, anyIndex + 1),
        kind: pattern.kind,
        statement: rawLine.trim(),
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function applyExplicitAnyContextCalibration(
  finding: Finding,
  filePath: string,
  signal: ExplicitAnySignal,
): Finding {
  if (!isLowValueTestOrFixtureTypePath(filePath)) {
    return finding;
  }

  if (isContractSensitiveAny(signal)) {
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
      "Explicit any appears in test, benchmark, evaluation, mock, or fixture support code rather than production runtime or public API surface.",
  };
}

function isContractSensitiveAny(signal: ExplicitAnySignal): boolean {
  return signal.kind === FUNCTION_PARAMETER_TEXT || signal.kind === FUNCTION_RETURN_TEXT;
}

function inferSeverity(
  signal: ExplicitAnySignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === FUNCTION_PARAMETER_TEXT ||
    signal.kind === FUNCTION_RETURN_TEXT ||
    signal.kind === ASSERTION_TEXT
  ) {
    return "warning";
  }

  return e001ExplicitAny.defaultSeverity;
}

function inferConfidence(signal: ExplicitAnySignal): Finding["confidence"] {
  if (
    signal.kind === FUNCTION_PARAMETER_TEXT ||
    signal.kind === FUNCTION_RETURN_TEXT ||
    signal.kind === ARRAY_ANY_TEXT ||
    signal.kind === RECORD_ANY_TEXT ||
    signal.kind === ASSERTION_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: ExplicitAnySignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function reduceSignals(signals: ExplicitAnySignal[]): ExplicitAnySignal[] {
  const seen = new Set<string>();
  const reduced: ExplicitAnySignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.column}:${signal.kind}`;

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

function stripInlineComment(line: string): string {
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
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
