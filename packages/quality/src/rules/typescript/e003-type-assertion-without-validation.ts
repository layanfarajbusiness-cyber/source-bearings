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
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const EXTERNAL_DATA_ASSERTION = "external-data-assertion";
const TYPESCRIPT_TEXT = "typescript";
const TSTYPEASSERTION = "TSTypeAssertion";
const DOUBLE_ASSERTION = "double-assertion";
const ANGLE_ASSERTION = "angle-assertion";
const JSON_PARSE_ASSERTION = "json-parse-assertion";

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

type AssertionSignal = {
  line: number;
  column: number;
  kind:
    | "as-domain-type"
    | "as-array-type"
    | "as-record-type"
    | "double-assertion"
    | "angle-assertion"
    | "json-parse-assertion"
    | "external-data-assertion"
    | "unknown";
  targetType: string;
  expression: string;
  statement: string;
  evidence: string;
};

const AS_ASSERTION_RE =
  /\b(.+?)\s+as\s+([A-Z][A-Za-z0-9_]*(?:\[\])?|Array<[^>]+>|Record<[^>]+>|[A-Z][A-Za-z0-9_]*\s*\|\s*[A-Z_a-z][^;,)\]]+)\b/;

const DOUBLE_ASSERTION_RE =
  /\b(.+?)\s+as\s+(?:unknown|any)\s+as\s+([A-Z][A-Za-z0-9_]*(?:\[\])?|Array<[^>]+>|Record<[^>]+>|[A-Z_a-z][^;,)\]]+)/;

const ANGLE_ASSERTION_RE =
  /<([A-Z][A-Za-z0-9_]*(?:\[\])?|Array<[^>]+>|Record<[^>]+>)>\s*([a-zA-Z_$({[][^;,)]+)/;

const JSON_PARSE_RE = /\bJSON\.parse\s*\(/;
const JSON_PARSE_ASSERTION_RE =
  /\bJSON\.parse\s*\([^)]*\)\s+as\s+([A-Z][A-Za-z0-9_]*(?:\[\])?|Array<[^>]+>|Record<[^>]+>|[A-Z_a-z][^;,)\]]+)/;
const EXTERNAL_DATA_RE =
  /\b(await\s+)?(fetch|axios|request|response\.json|res\.json|req\.body|request\.body|params|searchParams|localStorage\.getItem|sessionStorage\.getItem|process\.env|import\.meta\.env)\b/;

const VALIDATION_RE =
  /\b(z\.|zod|yup|valibot|superstruct|io-ts|safeParse\s*\(|schema\.parse|schema\.safeParse|\.parse\s*\(|\.safeParse\s*\(|validate\s*\(|is[A-Z][A-Za-z0-9_]*\s*\(|assert[A-Z][A-Za-z0-9_]*\s*\(|typeof\s+|instanceof\s+|Array\.isArray\s*\(|in\s+[^;]+|Object\.hasOwn|hasOwnProperty)\b/;

const SAFE_ASSERTION_RE =
  /\bas\s+(const|never|unknown)\b|satisfies\s+|as\s+React\.(CSSProperties|RefObject|MutableRefObject)|as\s+HTMLElement|as\s+HTML[A-Za-z]+Element/;

const SAFE_NARROWING_ASSERTION_RE =
  /\.includes\s*\([^)]*\s+as\s+[A-Z][A-Za-z0-9_]*(?:\[[^\]]+\])?[^)]*\)|return\s+["'`][^"'`]+["'`]\s+as\s+[A-Z][A-Za-z0-9_]*(?:\$begin:math:display$\[\^\$end:math:display$]+\])?|return\s+[a-zA-Z_$][\w$]*\s+as\s+[A-Z][A-Za-z0-9_]*(?:\$begin:math:display$\[\^\$end:math:display$]+\])?/;

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const TYPE_ASSERTION_CANDIDATE_RE =
  /\bas\s+|\bJSON\.parse\s*\(|<\s*[A-Z][A-Za-z0-9_]*(?:\[\])?\s*>|\b(?:fetch|axios|request|response\.json|res\.json|req\.body|request\.body|params|searchParams|localStorage\.getItem|sessionStorage\.getItem|process\.env|import\.meta\.env)\b/;

const LOW_RISK_TYPE_RE =
  /^(string|number|boolean|symbol|bigint|unknown|never|void|null|undefined)$/;

export const e003TypeAssertionWithoutValidation: QualityRule = {
  id: "E-003",
  name: "Type assertion without validation",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "api_route", "ui_component", "page"],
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

      const signals = findUnsafeAssertionSignals(file, source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: e003TypeAssertionWithoutValidation.id,
            ruleName: e003TypeAssertionWithoutValidation.name,
            category: e003TypeAssertionWithoutValidation.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e003TypeAssertionWithoutValidation.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Type assertion is used without visible validation",
            problem:
              "This code asserts a value into a more specific TypeScript type without a nearby runtime validation, parser, type guard, or assertion function.",
            evidence: buildEvidence(signal),
            whyItMatters: e003TypeAssertionWithoutValidation.docs.whyItMatters,
            recommendation:
              "Replace the assertion with a real validation boundary. Use a schema parser, type guard, assertion function, or explicit runtime checks before treating external or unknown data as a domain type.",
            impactAreas: ["maintainability", "runtime", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: e003TypeAssertionWithoutValidation.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              targetType: signal.targetType,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "type-safety", "assertion", "validation"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Type assertions tell TypeScript to trust the developer without proving the runtime shape. When used on external data, parsed JSON, request bodies, storage, or unknown values, invalid data can move through the app as if it were safe.",
    goodPattern:
      "Validate external values with a schema parser, type guard, assertion function, or explicit runtime checks before assigning them to a domain type.",
    badPattern:
      "Use JSON.parse(...) as User, response.json() as Product[], req.body as CreateInput, or value as unknown as DomainType without runtime validation.",
  },
};

export default e003TypeAssertionWithoutValidation;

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


function findUnsafeAssertionSignals(
  file: MinimalParsedFile,
  source: string,
): AssertionSignal[] {
  const astSignals = findUnsafeAssertionAstSignals(file.ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findUnsafeAssertionTextSignals(source);
}

function findUnsafeAssertionAstSignals(ast: unknown, source: string): AssertionSignal[] {
  const assertionNodes = findAstNodes(ast, (node) => {
    return (
      nodeType(node) === "TSAsExpression" ||
      nodeType(node) === TSTYPEASSERTION
    );
  });

  if (assertionNodes.length === 0) {
    return [];
  }

  const signals: AssertionSignal[] = [];
  const lines = source.split(/\r?\n/);

  for (const node of assertionNodes) {
    const signal = assertionSignalFromAstNode(node, source, lines);

    if (!signal) {
      continue;
    }

    if (!shouldReportTargetType(signal.targetType)) {
      continue;
    }

    if (
      !isHighRiskAssertion(signal) &&
      (SAFE_ASSERTION_RE.test(signal.statement) ||
        isSafeNarrowingAssertion(signal))
    ) {
      continue;
    }

    const lineIndex = Math.max(0, signal.line - 1);
    if (!isHighRiskAssertion(signal) && hasNearbyValidation(lines, lineIndex)) {
      continue;
    }

    signals.push(signal);
  }

  return reduceSignals(signals);
}

function assertionSignalFromAstNode(
  node: AstLikeNode,
  source: string,
  lines: string[],
): AssertionSignal | undefined {
  const location = getNodeLocation(node);
  const statement = collectStatement(lines, Math.max(0, location.line - 1));
  const expressionNode = (node as { expression?: AstLikeNode }).expression;
  const typeNode = (node as { typeAnnotation?: AstLikeNode }).typeAnnotation;

  const expression = getSourceSlice(expressionNode, source) || cleanExpression(statement);
  const targetType = cleanTargetType(getSourceSlice(typeNode, source));

  if (!targetType) {
    return undefined;
  }

  const isDoubleAssertion =
    nodeType(expressionNode) === "TSAsExpression" ||
    nodeType(expressionNode) === TSTYPEASSERTION ||
    /\bas\s+(unknown|any)\s+as\s+/i.test(statement);

  const kind = isDoubleAssertion
    ? DOUBLE_ASSERTION
    : nodeType(node) === TSTYPEASSERTION
      ? ANGLE_ASSERTION
      : classifyAssertionKind(expression, targetType);

  return {
    line: location.line,
    column: location.column,
    kind,
    targetType,
    expression: cleanExpression(expression),
    statement,
    evidence:
      kind === DOUBLE_ASSERTION
        ? "Double assertion bypasses TypeScript's structural checks."
        : kind === ANGLE_ASSERTION
          ? "Angle-bracket type assertion is used without visible validation."
          : buildAssertionEvidence(expression, targetType),
  };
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

function findUnsafeAssertionTextSignals(source: string): AssertionSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: AssertionSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (
      !line.trim() ||
      COMMENT_ONLY_RE.test(rawLine) ||
      !TYPE_ASSERTION_CANDIDATE_RE.test(line)
    ) {
      continue;
    }

    const statement = collectStatement(lines, index);

    if (
      SAFE_ASSERTION_RE.test(statement) ||
      SAFE_NARROWING_ASSERTION_RE.test(statement)
    ) {
      continue;
    }

    const doubleMatch = DOUBLE_ASSERTION_RE.exec(statement);
    if (doubleMatch?.[2]) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("as") + 1),
        kind: DOUBLE_ASSERTION,
        targetType: cleanTargetType(doubleMatch[2]),
        expression: cleanExpression(doubleMatch[1] ?? ""),
        statement,
        evidence: "Double assertion bypasses TypeScript's structural checks.",
      });
      continue;
    }

    const jsonParseAssertionMatch = JSON_PARSE_ASSERTION_RE.exec(statement);
    if (jsonParseAssertionMatch?.[1] && shouldReportTargetType(jsonParseAssertionMatch[1])) {
      const targetType = cleanTargetType(jsonParseAssertionMatch[1]);

      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("JSON.parse") + 1),
        kind: JSON_PARSE_ASSERTION,
        targetType,
        expression: "JSON.parse(...)",
        statement,
        evidence: buildAssertionEvidence("JSON.parse(...)", targetType),
      });
      continue;
    }

    const asMatch = AS_ASSERTION_RE.exec(statement);
    if (asMatch?.[2] && shouldReportTargetType(asMatch[2])) {
      const expression = cleanExpression(asMatch[1] ?? "");
      const targetType = cleanTargetType(asMatch[2]);
      const signal: AssertionSignal = {
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(" as ") + 2),
        kind: classifyAssertionKind(expression, targetType),
        targetType,
        expression,
        statement,
        evidence: buildAssertionEvidence(expression, targetType),
      };

      if (
        !isHighRiskAssertion(signal) &&
        (hasNearbyValidation(lines, index) || isSafeNarrowingAssertion(signal))
      ) {
        continue;
      }

      signals.push(signal);
      continue;
    }

    const angleMatch = ANGLE_ASSERTION_RE.exec(statement);
    if (
      angleMatch?.[1] &&
      shouldReportTargetType(angleMatch[1]) &&
      !isLikelyGenericTypeAnnotation(statement, angleMatch[1])
    ) {
      const targetType = cleanTargetType(angleMatch[1]);
      const expression = cleanExpression(angleMatch[2] ?? "");

      const signal: AssertionSignal = {
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("<") + 1),
        kind: ANGLE_ASSERTION,
        targetType,
        expression,
        statement,
        evidence: "Angle-bracket type assertion is used without visible validation.",
      };

      if (!isHighRiskAssertion(signal) && hasNearbyValidation(lines, index)) {
        continue;
      }

      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function classifyAssertionKind(
  expression: string,
  targetType: string,
): AssertionSignal["kind"] {
  if (JSON_PARSE_RE.test(expression)) {
    return JSON_PARSE_ASSERTION;
  }

  if (EXTERNAL_DATA_RE.test(expression)) {
    return EXTERNAL_DATA_ASSERTION;
  }

  if (/\[\]$/.test(targetType) || /^Array</.test(targetType)) {
    return "as-array-type";
  }

  if (/^Record</.test(targetType)) {
    return "as-record-type";
  }

  return "as-domain-type";
}

function buildAssertionEvidence(expression: string, targetType: string): string {
  if (JSON_PARSE_RE.test(expression)) {
    return `JSON.parse result is asserted as ${targetType} without visible validation.`;
  }

  if (EXTERNAL_DATA_RE.test(expression)) {
    return `External/runtime data is asserted as ${targetType} without visible validation.`;
  }

  return `Value is asserted as ${targetType} without visible validation.`;
}

function shouldReportTargetType(targetType: string): boolean {
  const cleaned = cleanTargetType(targetType);

  if (!cleaned || LOW_RISK_TYPE_RE.test(cleaned)) {
    return false;
  }

  if (/^(const|never|unknown|any)$/.test(cleaned)) {
    return false;
  }

  return true;
}

function hasNearbyValidation(lines: string[], lineIndex: number): boolean {
  const start = Math.max(0, lineIndex - 6);
  const end = Math.min(lines.length, lineIndex + 3);
  const nearbySource = lines
    .slice(start, end)
    .join("\n")
    .replace(/\bJSON\.parse\s*\(/g, "JSON_PARSE_UNVALIDATED(");

  return VALIDATION_RE.test(nearbySource);
}

function isHighRiskAssertion(signal: AssertionSignal): boolean {
  return (
    signal.kind === JSON_PARSE_ASSERTION ||
    signal.kind === EXTERNAL_DATA_ASSERTION ||
    signal.kind === DOUBLE_ASSERTION ||
    JSON_PARSE_RE.test(signal.expression) ||
    EXTERNAL_DATA_RE.test(signal.expression)
  );
}

function isSafeNarrowingAssertion(signal: AssertionSignal): boolean {
  const statement = signal.statement;

  if (SAFE_NARROWING_ASSERTION_RE.test(statement)) {
    return true;
  }

  if (
    /\bif\s*\([^)]*(===|!==|\.includes\s*\(|Array\.isArray\s*\(|typeof\s+)\b/.test(statement) &&
    /\bas\s+[A-Z][A-Za-z0-9_]*(?:\$begin:math:display$\[\^\$end:math:display$]+\])?/.test(statement)
  ) {
    return true;
  }

  return false;
}

function isLikelyGenericTypeAnnotation(statement: string, targetType: string): boolean {
  const escapedTarget = escapeRegExp(targetType);

  return new RegExp(
    `:\\s*(?:Promise|Partial|Required|Readonly|Record|Array|Map|Set)<${escapedTarget}[>\\s,)]`,
  ).test(statement);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function inferSeverity(
  signal: AssertionSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === JSON_PARSE_ASSERTION ||
    signal.kind === EXTERNAL_DATA_ASSERTION ||
    signal.kind === DOUBLE_ASSERTION
  ) {
    return "warning";
  }

  return e003TypeAssertionWithoutValidation.defaultSeverity;
}

function inferConfidence(signal: AssertionSignal): Finding["confidence"] {
  if (
    signal.kind === JSON_PARSE_ASSERTION ||
    signal.kind === EXTERNAL_DATA_ASSERTION ||
    signal.kind === DOUBLE_ASSERTION
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: AssertionSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Target type: ${signal.targetType}.`,
    `Assertion pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 6);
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

function reduceSignals(signals: AssertionSignal[]): AssertionSignal[] {
  const seen = new Set<string>();
  const reduced: AssertionSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.column}:${signal.kind}:${signal.targetType}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function cleanTargetType(value: string): string {
  return value
    .replace(/[;,)\]]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExpression(value: string): string {
  return value
    .replace(/^\s*(?:return|const|let|var)\s+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  column: number;
  kind: string;
  targetType: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    input.targetType,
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

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
