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
const PROPERTY_ACCESS_TEXT = "property-access";
const BLOCK_COMMENT_TEXT = "block-comment";
const LINE_COMMENT_TEXT = "line-comment";
const SINGLE_QUOTE_TEXT = "single-quote";
const DOUBLE_QUOTE_TEXT = "double-quote";
const ARRAY_INDEX_TEXT = "array-index";
const REF_CURRENT_TEXT = "ref-current";
const DOM_LOOKUP_TEXT = "dom-lookup";
const TEMPLATE_TEXT = "template";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";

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

type NonNullSignal = {
  line: number;
  column: number;
  kind:
    | "property-access"
    | "function-call"
    | "array-index"
    | "dom-lookup"
    | "env-var"
    | "ref-current"
    | "assignment"
    | "generic"
    | "unknown";
  expression: string;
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

const NON_NULL_RE =
  /([a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*|\[[^\]]+\]|\([^)]*\))*|\)|\])!\s*(?:\.|\(|\[|,|;|\)|\}|\?|:|$)/g;

const DEFINITE_ASSIGNMENT_RE =
  /\b(?:public|private|protected|readonly|static|\s)*[a-zA-Z_$][\w$]*!\s*:/;

const SAFE_NON_NULL_CONTEXT_RE =
  /\/\/\s*non-null-ok|\/\/\s*validated-above|invariant\s*\(|assertExists\s*\(|assertDefined\s*\(|throwIfNullish\s*\(/i;

const DOM_LOOKUP_RE =
  /\b(document\.getElementById|document\.querySelector|document\.querySelectorAll|container\.querySelector)\s*\(/;

const ENV_VAR_RE =
  /\b(process\.env|import\.meta\.env)\.[A-Z0-9_]+!\b/;

const REF_CURRENT_RE = /\b[a-zA-Z_$][\w$]*\.current!\b/;

const ARRAY_INDEX_RE = /\b[a-zA-Z_$][\w$]*\[[^\]]+\]!\b/;

const FUNCTION_CALL_RE = /\b[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*\([^)]*\)!\b/;

const GUARD_NEARBY_RE =
  /\b(if\s*\([^)]*(?:!==?\s*(?:null|undefined)|!=\s*null|typeof\s+|Array\.isArray|instanceof)[^)]*\)|throw\s+new\s+Error|return\s+|invariant\s*\(|assert[A-Z][A-Za-z0-9_]*\s*\(|assertDefined\s*\(|assertExists\s*\()/;

export const e010NonNullAssertion: QualityRule = {
  id: "E-010",
  name: "Non-null assertion",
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

      const signals = findNonNullAssertionSignals(file, source);

      for (const signal of signals) {
        const finding = createFinding({
            ruleId: e010NonNullAssertion.id,
            ruleName: e010NonNullAssertion.name,
            category: e010NonNullAssertion.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e010NonNullAssertion.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Non-null assertion bypasses null safety",
            problem:
              "This code uses a non-null assertion, forcing TypeScript to ignore a possible null or undefined value without proving it is present.",
            evidence: buildEvidence(signal),
            whyItMatters: e010NonNullAssertion.docs.whyItMatters,
            recommendation:
              "Replace the non-null assertion with an explicit guard, early return, invariant/assertion helper, default value, or a type that guarantees the value exists before this point.",
            impactAreas: ["type-safety", "runtime", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: e010NonNullAssertion.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "null-safety", "non-null-assertion", "runtime"],
          });

        findings.push(applyNonNullContextCalibration(finding, filePath, signal));
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "The non-null assertion operator silences TypeScript exactly where a value may be missing. If the assumption is wrong, the code still fails at runtime with undefined or null access errors.",
    goodPattern:
      "Use explicit guards, early returns, invariant/assertion helpers, default values, or stronger types that make the value non-null before it is used.",
    badPattern:
      "Use user!.profile, items[index]!, ref.current!, process.env.KEY!, or document.querySelector(...)! to bypass null checks instead of handling the missing case.",
  },
};

export default e010NonNullAssertion;

function applyNonNullContextCalibration(
  finding: Finding,
  filePath: string,
  signal: NonNullSignal,
): Finding {
  if (!isLowValueTestOrFixtureTypePath(filePath)) {
    return finding;
  }

  if (signal.kind === "env-var" || signal.kind === DOM_LOOKUP_TEXT) {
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
      "Non-null assertion appears in test, benchmark, evaluation, mock, or fixture support code rather than production runtime code.",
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


function findNonNullAssertionSignals(
  file: MinimalParsedFile,
  source: string,
): NonNullSignal[] {
  const astSignals = findNonNullAssertionAstSignals(file.ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findNonNullAssertionTextSignals(source);
}

function findNonNullAssertionAstSignals(ast: unknown, source: string): NonNullSignal[] {
  const assertionNodes = findAstNodes(ast, (node) => {
    return nodeType(node) === "TSNonNullExpression";
  });

  if (assertionNodes.length === 0) {
    return [];
  }

  const lines = source.split(/\r?\n/);
  const signals: NonNullSignal[] = [];

  for (const node of assertionNodes) {
    const location = getNodeLocation(node);
    const lineIndex = Math.max(0, location.line - 1);
    const rawLine = lines[lineIndex] ?? "";
    const line = stripLineComment(rawLine);
    const expressionNode = (node as { expression?: AstLikeNode }).expression;
    const expression = cleanExpression(getSourceSlice(expressionNode, source));

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (DEFINITE_ASSIGNMENT_RE.test(line)) {
      continue;
    }

    if (SAFE_NON_NULL_CONTEXT_RE.test(rawLine)) {
      continue;
    }

    if (hasNearbyGuard(lines, lineIndex)) {
      continue;
    }

    signals.push({
      line: location.line,
      column: location.column,
      kind: classifyNonNullAssertion(line, expression),
      expression,
      statement: collectStatement(lines, lineIndex),
      evidence: buildSignalEvidence(line, expression),
    });
  }

  return reduceSignals(signals);
}

function getSourceSlice(node: AstLikeNode | undefined, source: string): string {
  if (!node) {
    return "";
  }

  const start = typeof node.start === "number" ? node.start : undefined;
  const end = typeof node.end === "number" ? node.end : undefined;

  if (start === undefined || end === undefined || start < 0 || end <= start || end > source.length) {
    return "";
  }

  return source.slice(start, end).trim();
}


function maskCommentsAndStrings(source: string): string {
  let output = "";
  let index = 0;
  let state:
    | "code"
    | "line-comment"
    | "block-comment"
    | "single-quote"
    | "double-quote"
    | "template";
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
        continue;
      }

      output += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (state === SINGLE_QUOTE_TEXT) {
      if (char === "\\") {
        output += " ";
        output += next === "\n" ? "\n" : " ";
        index += 2;
        continue;
      }

      if (char === "'") {
        output += " ";
        index += 1;
        state = "code";
        continue;
      }

      output += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (state === DOUBLE_QUOTE_TEXT) {
      if (char === "\\") {
        output += " ";
        output += next === "\n" ? "\n" : " ";
        index += 2;
        continue;
      }

      if (char === '"') {
        output += " ";
        index += 1;
        state = "code";
        continue;
      }

      output += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (state === TEMPLATE_TEXT) {
      if (char === "\\") {
        output += " ";
        output += next === "\n" ? "\n" : " ";
        index += 2;
        continue;
      }

      if (char === "`") {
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


function findNonNullAssertionTextSignals(source: string): NonNullSignal[] {
  const originalLines = source.split(/\r?\n/);
  const maskedLines = maskCommentsAndStrings(source).split(/\r?\n/);
  const signals: NonNullSignal[] = [];

  for (let index = 0; index < maskedLines.length; index += 1) {
    const rawLine = originalLines[index] ?? "";
    const line = stripLineComment(maskedLines[index] ?? "");

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (DEFINITE_ASSIGNMENT_RE.test(line)) {
      continue;
    }

    if (SAFE_NON_NULL_CONTEXT_RE.test(rawLine)) {
      continue;
    }

    if (hasNearbyGuard(originalLines, index)) {
      continue;
    }

    for (const match of line.matchAll(new RegExp(NON_NULL_RE, "g"))) {
      const expression = cleanExpression(match[1] ?? "");
      const column = Math.max(1, (match.index ?? 0) + expression.length + 1);

      signals.push({
        line: index + 1,
        column,
        kind: classifyNonNullAssertion(line, expression),
        expression,
        statement: collectStatement(originalLines, index),
        evidence: buildSignalEvidence(line, expression),
      });
    }
  }

  return reduceSignals(signals);
}

function classifyNonNullAssertion(
  line: string,
  expression: string,
): NonNullSignal["kind"] {
  if (ENV_VAR_RE.test(line)) {
    return "env-var";
  }

  if (REF_CURRENT_RE.test(line)) {
    return REF_CURRENT_TEXT;
  }

  if (DOM_LOOKUP_RE.test(line) && line.includes("!")) {
    return DOM_LOOKUP_TEXT;
  }

  if (ARRAY_INDEX_RE.test(line) || /\]$/.test(expression)) {
    return ARRAY_INDEX_TEXT;
  }

  if (FUNCTION_CALL_RE.test(line) || /\)$/.test(expression)) {
    return "function-call";
  }

  if (/\b[a-zA-Z_$][\w$]*\.[a-zA-Z_$][\w$]*$/.test(expression)) {
    return PROPERTY_ACCESS_TEXT;
  }

  if (/=/.test(line)) {
    return "assignment";
  }

  return "generic";
}

function buildSignalEvidence(line: string, expression: string): string {
  if (ENV_VAR_RE.test(line)) {
    return `Environment variable "${expression}" is forced non-null.`;
  }

  if (REF_CURRENT_RE.test(line)) {
    return `React/ref current value "${expression}" is forced non-null.`;
  }

  if (DOM_LOOKUP_RE.test(line)) {
    return `DOM lookup result "${expression}" is forced non-null.`;
  }

  if (ARRAY_INDEX_RE.test(line)) {
    return `Array/index access "${expression}" is forced non-null.`;
  }

  return `Expression "${expression}" is forced non-null.`;
}

function hasNearbyGuard(lines: string[], lineIndex: number): boolean {
  const start = Math.max(0, lineIndex - 5);
  const nearbySource = lines.slice(start, lineIndex).join("\n");

  return GUARD_NEARBY_RE.test(nearbySource);
}

function inferSeverity(
  signal: NonNullSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === "env-var" ||
    signal.kind === DOM_LOOKUP_TEXT ||
    signal.kind === REF_CURRENT_TEXT ||
    signal.kind === ARRAY_INDEX_TEXT
  ) {
    return "warning";
  }

  return e010NonNullAssertion.defaultSeverity;
}

function inferConfidence(signal: NonNullSignal): Finding["confidence"] {
  if (
    signal.kind === "env-var" ||
    signal.kind === DOM_LOOKUP_TEXT ||
    signal.kind === REF_CURRENT_TEXT ||
    signal.kind === ARRAY_INDEX_TEXT ||
    signal.kind === PROPERTY_ACCESS_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: NonNullSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 5);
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

function reduceSignals(signals: NonNullSignal[]): NonNullSignal[] {
  const seen = new Set<string>();
  const reduced: NonNullSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.column}:${signal.expression}:${signal.kind}`;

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

function cleanExpression(value: string): string {
  return value
    .replace(/^\s+|\s+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^\(+/, "")
    .replace(/\)+$/, "");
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
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
