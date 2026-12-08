import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const STATUS_MODELLED_AS_STRING_TEXT = "status-modelled-as-string";
const MISSING_DISCRIMINANT_MESSAGE = "missing-discriminant";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_120 = 120;
const RULE_SCORE_240 = 240;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const UNION_WITH_ANY = "union-with-any";
const UNION_WITH_BROAD_STRING = "union-with-broad-string";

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

type WeakUnionSignal = {
  line: number;
  column: number;
  kind:
    | "string-union-with-unknown"
    | "union-with-any"
    | "union-with-broad-string"
    | "boolean-state-union"
    | "optional-discriminator"
    | "missing-discriminant"
    | "nullable-union-overload"
    | "status-modelled-as-string"
    | "unknown";
  typeName?: string;
  unionText: string;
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

const TYPE_ALIAS_UNION_RE =
  /^\s*(?:export\s+)?type\s+([A-Z_a-z][A-Za-z0-9_]*)\s*=\s*([^;]+(?:\|[^;]+)+)\s*;?/;

const PROPERTY_UNION_RE =
  /\b([a-zA-Z_$][\w$]*)\??\s*:\s*([^;,\n{}]+(?:\|[^;,\n{}]+)+)/;

const BROAD_STRING_UNION_RE =
  /(["'`][^"'`]+["'`]\s*\|\s*)+(string)\b|\bstring\s*\|\s*(["'`][^"'`]+["'`]\s*\|?)+/;

const ANY_UNION_RE = /(^|\|)\s*any\s*(\||$)/;

const UNKNOWN_UNION_RE = /(^|\|)\s*unknown\s*(\||$)/;

const BOOLEAN_STATE_RE =
  /\b(?:is[A-Z][A-Za-z0-9_]*|has[A-Z][A-Za-z0-9_]*|can[A-Z][A-Za-z0-9_]*|should[A-Z][A-Za-z0-9_]*|enabled|disabled|loading|error|success|failed|pending)\??\s*:\s*boolean\b/;

const OPTIONAL_DISCRIMINATOR_RE =
  /\b(?:type|kind|status|state|variant|mode)\??\s*:\s*(["'`][^"'`]+["'`](?:\s*\|\s*["'`][^"'`]+["'`])*)/;

const OBJECT_UNION_RE =
  /\{\s*[^}]+}\s*\|\s*\{\s*[^}]+}/;

const DISCRIMINATOR_RE =
  /\b(type|kind|status|state|variant|mode)\s*:\s*["'`][^"'`]+["'`]/g;

const NULLABLE_OVERLOAD_RE =
  /(?:\b[A-Z_a-z][A-Za-z0-9_<>$begin:math:display$$end:math:display$]+|\{[^}]+})\s*\|\s*null\s*\|\s*undefined|(?:null|undefined)\s*\|\s*(?:\b[A-Z_a-z][A-Za-z0-9_<>$begin:math:display$$end:math:display$]+|\{[^}]+})\s*\|\s*(?:null|undefined)/;

const STATUS_STRING_RE =
  /\b(status|state|kind|type|mode|variant)\??\s*:\s*string\b/;

const SAFE_UNION_CONTEXT_RE =
  /\/\/\s*weak-union-ok|\/\/\s*external-api-contract|z\.enum|z\.union|as const|satisfies|readonly\s+\[/i;

export const e018WeakUnionModelling: QualityRule = {
  id: "E-018",
  name: "Weak union modelling",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "info",
  defaultConfidence: "possible",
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

      const signals = findWeakUnionSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: e018WeakUnionModelling.id,
            ruleName: e018WeakUnionModelling.name,
            category: e018WeakUnionModelling.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e018WeakUnionModelling.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Union type is modelled too weakly",
            problem:
              "This union type does not clearly express the real allowed states or variants, making invalid combinations easier to represent.",
            evidence: buildEvidence(signal),
            whyItMatters: e018WeakUnionModelling.docs.whyItMatters,
            recommendation:
              "Model states with explicit literal unions or discriminated unions. Avoid broad string/any members, optional discriminants, and multiple booleans when the data really has one finite state.",
            impactAreas: ["type-safety", "maintainability", "runtime"],
            dedupeKey: buildDedupeKey({
              ruleId: e018WeakUnionModelling.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "union", "state-modelling", "type-safety"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Weak unions let impossible states enter the code. When a status can be any string, a discriminator is optional, or multiple booleans represent one state, TypeScript cannot protect the business rules.",
    goodPattern:
      "Use literal unions for finite values and discriminated unions for variants, with a required discriminator such as status, type, kind, state, or variant.",
    badPattern:
      "Use 'draft' | 'published' | string, status?: 'idle' | 'loading', data | null | undefined everywhere, or several booleans such as loading/error/success instead of one state union.",
  },
};

export default e018WeakUnionModelling;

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

function findWeakUnionSignals(source: string): WeakUnionSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: WeakUnionSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const statement = collectStatement(lines, index, RULE_SCORE_16);

    if (SAFE_UNION_CONTEXT_RE.test(statement)) {
      continue;
    }

    const typeAliasMatch = TYPE_ALIAS_UNION_RE.exec(statement);
    if (typeAliasMatch?.[1] && typeAliasMatch[2]) {
      const unionText = cleanUnionText(typeAliasMatch[2]);
      const detected = detectWeakUnion({
        rawLine,
        lineNumber: index + 1,
        typeName: typeAliasMatch[1],
        unionText,
        statement,
      });

      if (detected) {
        signals.push(detected);
      }

      continue;
    }

    const propertyMatch = PROPERTY_UNION_RE.exec(statement);
    if (propertyMatch?.[1] && propertyMatch[2]) {
      const unionText = cleanUnionText(propertyMatch[2]);
      const detected = detectWeakUnion({
        rawLine,
        lineNumber: index + 1,
        typeName: propertyMatch[1],
        unionText,
        statement,
      });

      if (detected) {
        signals.push(detected);
      }
    }

    if (BOOLEAN_STATE_RE.test(statement)) {
      const booleanStateCount = countMatches(statement, BOOLEAN_STATE_RE);

      if (booleanStateCount >= 2) {
        signals.push({
          line: index + 1,
          column: Math.max(1, rawLine.search(/is[A-Z]|has[A-Z]|can[A-Z]|loading|error|success|pending/) + 1),
          kind: "boolean-state-union",
          typeName: typeAliasMatch?.[1],
          unionText: "multiple boolean state flags",
          statement,
          evidence:
            "Multiple boolean flags appear to model one finite state. This can allow impossible combinations.",
        });
      }
    }

    if (STATUS_STRING_RE.test(statement)) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.search(/status|state|kind|type|mode|variant/) + 1),
        kind: STATUS_MODELLED_AS_STRING_TEXT,
        typeName: typeAliasMatch?.[1],
        unionText: getMatchedType(statement, STATUS_STRING_RE),
        statement,
        evidence:
          "A state/discriminator-like field is typed as broad string instead of a finite literal union.",
      });
    }

    if (OPTIONAL_DISCRIMINATOR_RE.test(statement)) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.search(/type|kind|status|state|variant|mode/) + 1),
        kind: "optional-discriminator",
        typeName: typeAliasMatch?.[1],
        unionText: getMatchedType(statement, OPTIONAL_DISCRIMINATOR_RE),
        statement,
        evidence:
          "A discriminator-like field is optional, which weakens variant narrowing.",
      });
    }

    if (OBJECT_UNION_RE.test(statement) && countDiscriminators(statement) === 0) {
      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("{") + 1),
        kind: MISSING_DISCRIMINANT_MESSAGE,
        typeName: typeAliasMatch?.[1],
        unionText: statement,
        statement,
        evidence:
          "Object union variants do not appear to have a required discriminator field.",
      });
    }
  }

  return reduceSignals(signals);
}

function detectWeakUnion(input: {
  rawLine: string;
  lineNumber: number;
  typeName?: string;
  unionText: string;
  statement: string;
}): WeakUnionSignal | undefined {
  if (ANY_UNION_RE.test(input.unionText)) {
    return createSignal({
      ...input,
      kind: UNION_WITH_ANY,
      evidence: "Union includes any, which makes the rest of the union ineffective.",
    });
  }

  if (UNKNOWN_UNION_RE.test(input.unionText)) {
    return createSignal({
      ...input,
      kind: "string-union-with-unknown",
      evidence: "Union includes unknown, which makes narrower members hard to rely on.",
    });
  }

  if (BROAD_STRING_UNION_RE.test(input.unionText)) {
    return createSignal({
      ...input,
      kind: UNION_WITH_BROAD_STRING,
      evidence:
        "Union combines literal values with broad string, so any string is still accepted.",
    });
  }

  if (NULLABLE_OVERLOAD_RE.test(input.unionText)) {
    return createSignal({
      ...input,
      kind: "nullable-union-overload",
      evidence:
        "Union repeatedly models missing data with null/undefined instead of a clearer state variant.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  typeName?: string;
  unionText: string;
  statement: string;
  kind: WeakUnionSignal["kind"];
  evidence: string;
}): WeakUnionSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.typeName ?? input.unionText.split("|")[0]?.trim() ?? "") + 1),
    kind: input.kind,
    typeName: input.typeName,
    unionText: input.unionText,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function inferSeverity(signal: WeakUnionSignal, filePath: string): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === UNION_WITH_ANY ||
    signal.kind === UNION_WITH_BROAD_STRING ||
    signal.kind === MISSING_DISCRIMINANT_MESSAGE
  ) {
    return "warning";
  }

  return e018WeakUnionModelling.defaultSeverity;
}

function inferConfidence(signal: WeakUnionSignal): Finding["confidence"] {
  if (
    signal.kind === UNION_WITH_ANY ||
    signal.kind === UNION_WITH_BROAD_STRING ||
    signal.kind === STATUS_MODELLED_AS_STRING_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: WeakUnionSignal): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Union/model: ${signal.unionText.slice(0, RULE_SCORE_240)}.`,
    `Statement: ${signal.statement.slice(0, HTTP_STATUS_500)}`,
  ];

  if (signal.typeName) {
    evidence.splice(1, 0, `Type or field name: ${signal.typeName}.`);
  }

  return evidence;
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
      hasBalancedBraces(joined) &&
      (line.includes(";") || line.trim().endsWith("}") || line.includes("=>"))
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function hasBalancedBraces(value: string): boolean {
  let braceDepth = 0;
  let angleDepth = 0;

  for (const char of value) {
    if (char === "{") {
      braceDepth += 1;
    } else if (char === "}") {
      braceDepth -= 1;
    } else if (char === "<") {
      angleDepth += 1;
    } else if (char === ">") {
      angleDepth -= 1;
    }
  }

  return braceDepth <= 0 && angleDepth <= 0;
}

function countDiscriminators(value: string): number {
  return [...value.matchAll(new RegExp(DISCRIMINATOR_RE, "g"))].length;
}

function countMatches(value: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);

  return [...value.matchAll(globalPattern)].length;
}

function getMatchedType(statement: string, pattern: RegExp): string {
  const match = pattern.exec(statement);

  return match?.[0]?.replace(/\s+/g, " ").trim() ?? "unknown";
}

function cleanUnionText(value: string): string {
  return value
    .replace(/[;,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function reduceSignals(signals: WeakUnionSignal[]): WeakUnionSignal[] {
  const seen = new Set<string>();
  const reduced: WeakUnionSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.unionText.slice(0, RULE_SCORE_120)}`;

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

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}