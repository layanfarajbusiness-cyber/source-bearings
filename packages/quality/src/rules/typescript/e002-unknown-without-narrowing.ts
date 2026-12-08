import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const INDEX_ACCESS_TEXT = "index-access";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_140 = 140;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const PROPERTY_ACCESS = "property-access";
const FUNCTION_CALL = "function-call";
const DESTRUCTURE_TEXT = "destructure";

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

type UnknownDeclaration = {
  line: number;
  column: number;
  name: string;
  statement: string;
  scopeStartLine: number;
  scopeEndLine: number;
};

type UnsafeUnknownUseSignal = {
  line: number;
  column: number;
  variableName: string;
  kind:
    | "property-access"
    | "index-access"
    | "function-call"
    | "destructure"
    | "spread"
    | "type-assertion"
    | "unsafe-return"
    | "unknown";
  statement: string;
  evidence: string;
};

const UNKNOWN_PARAM_RE =
  /\bfunction\s+[a-zA-Z_$][\w$]*\s*\(([^)]*\b[a-zA-Z_$][\w$]*\s*:\s*unknown\b[^)]*)\)|\(([^)]*\b[a-zA-Z_$][\w$]*\s*:\s*unknown\b[^)]*)\)\s*=>/;

const UNKNOWN_VARIABLE_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*:\s*unknown\b/;

const UNKNOWN_CATCH_RE =
  /\bcatch\s*\(\s*([a-zA-Z_$][\w$]*)\s*\)/;

const PARAM_NAME_RE = /\b([a-zA-Z_$][\w$]*)\s*:\s*unknown\b/g;

const NARROWING_PATTERNS = [
  "typeof __NAME__",
  "__NAME__ instanceof",
  "Array.isArray(__NAME__)",
  "__NAME__ !== null",
  "__NAME__ != null",
  "schema.parse(__NAME__)",
  "schema.safeParse(__NAME__)",
  ".parse(__NAME__)",
  ".safeParse(__NAME__)",
  "is__PASCAL__(__NAME__)",
  "assert__PASCAL__(__NAME__)",
];

const TYPE_GUARD_RE_TEMPLATE =
  "\\b(is|assert)[A-Z][A-Za-z0-9_]*\\s*\\(\\s*__NAME__\\s*\\)";

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const SAFE_ASSERTION_RE =
  /\bas\s+(?:Record<string,\s*unknown>|Record<string,\s*never>|never|unknown)\b/;

export const e002UnknownWithoutNarrowing: QualityRule = {
  id: "E-002",
  name: "Unknown without narrowing",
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

      const unknownDeclarations = findUnknownDeclarations(source);
      const unsafeSignals = findUnsafeUnknownUseSignals(source, unknownDeclarations);

      for (const signal of unsafeSignals) {
        findings.push(
          createFinding({
            ruleId: e002UnknownWithoutNarrowing.id,
            ruleName: e002UnknownWithoutNarrowing.name,
            category: e002UnknownWithoutNarrowing.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e002UnknownWithoutNarrowing.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "unknown value is used before being narrowed",
            problem:
              "This code treats an unknown value as if its shape is already known without a visible type guard, schema parse, assertion function, or runtime check.",
            evidence: buildEvidence(signal),
            whyItMatters: e002UnknownWithoutNarrowing.docs.whyItMatters,
            recommendation:
              "Narrow unknown before use. Check typeof, instanceof, Array.isArray, object/null boundaries, a custom type guard, an assertion function, or a schema parser before accessing properties, destructuring, calling, or returning it as a specific value.",
            impactAreas: ["maintainability", "runtime", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: e002UnknownWithoutNarrowing.id,
              filePath,
              line: signal.line,
              column: signal.column,
              variableName: signal.variableName,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "unknown", "type-safety", "narrowing"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "unknown is only safe when it forces validation before use. If code accesses or returns unknown without narrowing, runtime shape mistakes can still pass through while giving a false sense of type safety.",
    goodPattern:
      "Use typeof, instanceof, Array.isArray, null checks, custom type guards, assertion functions, or schema parsing before using unknown values.",
    badPattern:
      "Declare a value as unknown and then access properties, destructure it, call it, spread it, assert it to a domain type, or return it without runtime narrowing.",
  },
};

export default e002UnknownWithoutNarrowing;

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

function findUnknownDeclarations(source: string): UnknownDeclaration[] {
  const lines = source.split(/\r?\n/);
  const declarations: UnknownDeclaration[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const variableMatch = UNKNOWN_VARIABLE_RE.exec(line);
    if (variableMatch?.[1]) {
      declarations.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(variableMatch[1]) + 1),
        name: variableMatch[1],
        statement: rawLine.trim(),
        scopeStartLine: index + 1,
        scopeEndLine: findBlockEndLine(lines, index) + 1,
      });
    }

    const paramSource = extractUnknownParamSource(line);
    if (paramSource) {
      for (const paramMatch of paramSource.matchAll(PARAM_NAME_RE)) {
        const name = paramMatch[1];

        if (!name) {
          continue;
        }

        declarations.push({
          line: index + 1,
          column: Math.max(1, rawLine.indexOf(name) + 1),
          name,
          statement: rawLine.trim(),
          scopeStartLine: index + 1,
          scopeEndLine: findBlockEndLine(lines, index) + 1,
        });
      }
    }

    const catchMatch = UNKNOWN_CATCH_RE.exec(line);
    if (catchMatch?.[1]) {
      declarations.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(catchMatch[1]) + 1),
        name: catchMatch[1],
        statement: rawLine.trim(),
        scopeStartLine: index + 1,
        scopeEndLine: findBlockEndLine(lines, index) + 1,
      });
    }
  }

  return reduceDeclarations(declarations);
}

function findUnsafeUnknownUseSignals(
  source: string,
  declarations: UnknownDeclaration[],
): UnsafeUnknownUseSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: UnsafeUnknownUseSignal[] = [];

  for (const declaration of declarations) {
    const scopeLines = lines.slice(
      Math.max(0, declaration.scopeStartLine - 1),
      Math.min(lines.length, declaration.scopeEndLine),
    );
    const scopeSource = scopeLines.join("\n");

    if (hasNarrowingForName(scopeSource, declaration.name)) {
      continue;
    }

    for (
      let lineIndex = declaration.scopeStartLine - 1;
      lineIndex < Math.min(lines.length, declaration.scopeEndLine);
      lineIndex += 1
    ) {
      if (lineIndex === declaration.line - 1) {
        continue;
      }

      const rawLine = lines[lineIndex] ?? "";
      const line = stripLineComment(rawLine);

      if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
        continue;
      }

      const signal = detectUnsafeUse({
        line,
        rawLine,
        lineNumber: lineIndex + 1,
        variableName: declaration.name,
      });

      if (signal) {
        signals.push(signal);
      }
    }
  }

  return reduceSignals(signals);
}

function detectUnsafeUse(input: {
  line: string;
  rawLine: string;
  lineNumber: number;
  variableName: string;
}): UnsafeUnknownUseSignal | undefined {
  const name = escapeRegExp(input.variableName);

  const propertyAccessRe = new RegExp(`\\b${name}\\s*\\.\\s*[a-zA-Z_$][\\w$]*`);
  const indexAccessRe = new RegExp(`\\b${name}\\s*\$begin:math:display$\[\^\\$end:math:display$]+\\]`);
  const functionCallRe = new RegExp(`\\b${name}\\s*\\(`);
  const destructureRe = new RegExp(
    `\\b(?:const|let|var)\\s*(?:\\{[^}]+\\}|\$begin:math:display$\[\^\\$end:math:display$]+\\])\\s*=\\s*${name}\\b`,
  );
  const spreadRe = new RegExp(`\\.\\.\\.\\s*${name}\\b`);
  const typeAssertionRe = new RegExp(
    `\\b${name}\\s+as\\s+(?!unknown\\b|never\\b)[A-Z_a-z{][^;,)]+|<[^>]+>\\s*${name}\\b`,
  );
  const unsafeReturnRe = new RegExp(`\\breturn\\s+${name}\\b`);

  if (SAFE_ASSERTION_RE.test(input.line)) {
    return undefined;
  }

  if (destructureRe.test(input.line)) {
    return createSignal(input, DESTRUCTURE_TEXT, "unknown value is destructured without visible narrowing.");
  }

  if (spreadRe.test(input.line)) {
    return createSignal(input, "spread", "unknown value is spread without visible narrowing.");
  }

  if (typeAssertionRe.test(input.line)) {
    return createSignal(input, "type-assertion", "unknown value is asserted to a more specific type without visible narrowing.");
  }

  if (propertyAccessRe.test(input.line)) {
    return createSignal(input, PROPERTY_ACCESS, "Property is accessed on unknown without visible narrowing.");
  }

  if (indexAccessRe.test(input.line)) {
    return createSignal(input, INDEX_ACCESS_TEXT, "Index access is used on unknown without visible narrowing.");
  }

  if (functionCallRe.test(input.line)) {
    return createSignal(input, FUNCTION_CALL, "unknown value is called like a function without visible narrowing.");
  }

  if (unsafeReturnRe.test(input.line)) {
    return createSignal(input, "unsafe-return", "unknown value is returned directly without visible narrowing.");
  }

  return undefined;
}

function createSignal(
  input: {
    line: string;
    rawLine: string;
    lineNumber: number;
    variableName: string;
  },
  kind: UnsafeUnknownUseSignal["kind"],
  evidence: string,
): UnsafeUnknownUseSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.variableName) + 1),
    variableName: input.variableName,
    kind,
    statement: input.rawLine.trim(),
    evidence,
  };
}

function hasNarrowingForName(scopeSource: string, name: string): boolean {
  const pascalName = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

  for (const pattern of NARROWING_PATTERNS) {
    const candidate = pattern
      .split("__NAME__").join(name)
      .split("__PASCAL__").join(pascalName);

    if (scopeSource.includes(candidate)) {
      return true;
    }
  }

  const typeGuardRe = new RegExp(
    TYPE_GUARD_RE_TEMPLATE.replace("__NAME__", escapeRegExp(name)),
  );

  return typeGuardRe.test(scopeSource);
}

function extractUnknownParamSource(line: string): string | undefined {
  const match = UNKNOWN_PARAM_RE.exec(line);

  return match?.[1] ?? match?.[2];
}

function inferSeverity(
  signal: UnsafeUnknownUseSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === PROPERTY_ACCESS ||
    signal.kind === FUNCTION_CALL ||
    signal.kind === DESTRUCTURE_TEXT
  ) {
    return "warning";
  }

  return e002UnknownWithoutNarrowing.defaultSeverity;
}

function inferConfidence(signal: UnsafeUnknownUseSignal): Finding["confidence"] {
  if (
    signal.kind === PROPERTY_ACCESS ||
    signal.kind === INDEX_ACCESS_TEXT ||
    signal.kind === DESTRUCTURE_TEXT ||
    signal.kind === FUNCTION_CALL
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: UnsafeUnknownUseSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Unknown variable: "${signal.variableName}".`,
    `Unsafe use pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;
  const startLine = stripLineComment(lines[startIndex] ?? "");
  const arrowIndex = startLine.indexOf("=>");

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (let charIndex = 0; charIndex < line.length; charIndex += 1) {
      const char = line[charIndex];

      if (!started) {
        if (char === "{") {
          depth = 1;
          started = true;
          continue;
        }

        if (index === startIndex && arrowIndex >= 0 && charIndex > arrowIndex && char === "(") {
          depth = 1;
          started = true;
          continue;
        }

        continue;
      }

      if (char === "{" || char === "(" || char === "[") {
        depth += 1;
      } else if (char === "}" || char === ")" || char === "]") {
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

function reduceDeclarations(declarations: UnknownDeclaration[]): UnknownDeclaration[] {
  const seen = new Set<string>();
  const reduced: UnknownDeclaration[] = [];

  for (const declaration of declarations) {
    const key = `${declaration.name}:${declaration.line}:${declaration.column}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(declaration);
  }

  return reduced;
}

function reduceSignals(signals: UnsafeUnknownUseSignal[]): UnsafeUnknownUseSignal[] {
  const seen = new Set<string>();
  const reduced: UnsafeUnknownUseSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.variableName}:${signal.kind}:${signal.line}:${signal.column}`;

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
  variableName: string;
  kind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.variableName,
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
