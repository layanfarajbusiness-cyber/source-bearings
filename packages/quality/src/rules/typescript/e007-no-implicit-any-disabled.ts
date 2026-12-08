import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const COMPILEROPTIONS_TEXT_2 = "compilerOptions";

const NO_IMPLICIT_ANY_FALSE_TEXT = "no-implicit-any-false";
const COMPILEROPTIONS_TEXT = COMPILEROPTIONS_TEXT_2;
const STRICT_FALSE_TEXT = "strict-false";
const CONFIRMED_TEXT = "confirmed";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const NOIMPLICITANY = "noImplicitAny";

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
  files?: ClassifiedFile[];
  classifiedFiles?: ClassifiedFile[];
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type TsConfigLike = {
  compilerOptions?: {
    strict?: boolean;
    noImplicitAny?: boolean;
    [key: string]: unknown;
  };
  extends?: string | string[];
  [key: string]: unknown;
};

type TsConfigFile = {
  filePath: string;
  source: string;
  config: TsConfigLike;
};

type NoImplicitAnySignal = {
  filePath: string;
  line: number;
  column: number;
  kind:
    | "no-implicit-any-false"
    | "no-implicit-any-missing"
    | "strict-false"
    | "compiler-options-missing"
    | "unknown";
  optionName: "noImplicitAny" | "strict" | "compilerOptions";
  actualValue: "false" | "missing";
  evidence: string;
};

const TSCONFIG_RE = /(^|\/)tsconfig(?:\.[a-z0-9_-]+)?\.json$/i;

const TYPESCRIPT_SOURCE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const IMPLICIT_ANY_RISK_RE =
  /\bfunction\s+[a-zA-Z_$][\w$]*\s*\([^)]*[a-zA-Z_$][\w$]*(?:,|\))|\([^)]*[a-zA-Z_$][\w$]*(?:,|\))\s*=>|\bcatch\s*\([a-zA-Z_$][\w$]*\)/;

export const e007NoImplicitAnyDisabled: QualityRule = {
  id: "E-007",
  name: "noImplicitAny disabled",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "warning",
  defaultConfidence: CONFIRMED_TEXT,
  maturity: "stable",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "json"],
    roles: ["configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const tsconfigFiles = findTsConfigFiles(parsedFiles);

    if (tsconfigFiles.length === 0) {
      return [];
    }

    const primaryTsConfig = findPrimaryTsConfig(tsconfigFiles);
    const signals = findNoImplicitAnySignals(primaryTsConfig);

    if (signals.length === 0) {
      return [];
    }

    const firstSignal = signals[0];

    if (!firstSignal) {
      return [];
    }

    const riskFiles = findImplicitAnyRiskFiles(parsedFiles, classifiedFiles);

    return [
      createFinding({
        ruleId: e007NoImplicitAnyDisabled.id,
        ruleName: e007NoImplicitAnyDisabled.name,
        category: e007NoImplicitAnyDisabled.category,
        severity: e007NoImplicitAnyDisabled.defaultSeverity,
        confidence: inferConfidence(primaryTsConfig, signals),
        maturity: e007NoImplicitAnyDisabled.maturity,
        filePath: firstSignal.filePath,
        startLine: firstSignal.line,
        startColumn: firstSignal.column,
        title: "TypeScript noImplicitAny is disabled or not guaranteed",
        problem:
          "The primary TypeScript configuration does not clearly prevent implicit any types.",
        evidence: buildEvidence({
          primaryTsConfig,
          tsconfigFiles,
          signals,
          riskFiles,
        }),
        whyItMatters: e007NoImplicitAnyDisabled.docs.whyItMatters,
        recommendation:
          "Enable noImplicitAny: true or strict: true in the primary tsconfig. If migration is needed, enable it incrementally and fix untyped function parameters, callbacks, and external boundaries deliberately.",
        impactAreas: ["type-safety", "maintainability", "developer-experience"],
        dedupeKey: [
          e007NoImplicitAnyDisabled.id,
          primaryTsConfig.filePath,
          stableHash(signals.map((signal) => `${signal.optionName}:${signal.actualValue}`).join("|")),
        ].join(":"),
        relatedFiles: uniqueSorted([
          ...tsconfigFiles.map((file) => file.filePath),
          ...riskFiles.slice(0, RULE_SCORE_12),
        ]),
        tags: [TYPESCRIPT_TEXT, NOIMPLICITANY, "tsconfig", "type-safety"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Implicit any lets TypeScript silently give up on checking untyped parameters and values. This spreads weak typing through functions, callbacks, and API boundaries without an obvious signal in the code.",
    goodPattern:
      "The primary tsconfig enables strict: true or noImplicitAny: true, so untyped values must be modeled intentionally.",
    badPattern:
      "tsconfig sets noImplicitAny: false, sets strict: false, or omits both options in a TypeScript project where implicit any can slip through.",
  },
};

export default e007NoImplicitAnyDisabled;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
  });
}

function getClassifiedFiles(context: unknown): ClassifiedFile[] {
  const value = context as MinimalRuleContext;

  if (Array.isArray(value.classifiedFiles)) {
    return value.classifiedFiles;
  }

  if (Array.isArray(value.files)) {
    return value.files;
  }

  return [];
}

function findTsConfigFiles(parsedFiles: MinimalParsedFile[]): TsConfigFile[] {
  const files: TsConfigFile[] = [];

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source) {
      continue;
    }

    if (!isTsConfigFile(filePath)) {
      continue;
    }

    const config = parseTsConfig(source);

    if (!config) {
      continue;
    }

    files.push({
      filePath: normalizePath(filePath),
      source,
      config,
    });
  }

  return files.sort((left, right) => left.filePath.localeCompare(right.filePath));
}

function findPrimaryTsConfig(files: TsConfigFile[]): TsConfigFile {
  return (
    files.find((file) => file.filePath === "tsconfig.json") ??
    files.find((file) => /(^|\/)tsconfig\.app\.json$/i.test(file.filePath)) ??
    files.find((file) => /(^|\/)tsconfig\.base\.json$/i.test(file.filePath)) ??
    files[0]!
  );
}

function findNoImplicitAnySignals(tsConfig: TsConfigFile): NoImplicitAnySignal[] {
  const compilerOptions = tsConfig.config.compilerOptions;
  const signals: NoImplicitAnySignal[] = [];

  if (!compilerOptions || typeof compilerOptions !== "object") {
    signals.push({
      filePath: tsConfig.filePath,
      line: 1,
      column: 1,
      kind: "compiler-options-missing",
      optionName: COMPILEROPTIONS_TEXT,
      actualValue: "missing",
      evidence:
        "tsconfig has no compilerOptions block, so noImplicitAny is not explicitly enabled.",
    });

    return signals;
  }

  if (compilerOptions.noImplicitAny === false) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findOptionLine(tsConfig.source, NOIMPLICITANY),
      column: findOptionColumn(tsConfig.source, NOIMPLICITANY),
      kind: NO_IMPLICIT_ANY_FALSE_TEXT,
      optionName: NOIMPLICITANY,
      actualValue: "false",
      evidence: "compilerOptions.noImplicitAny is explicitly set to false.",
    });
  }

  if (compilerOptions.strict === false && compilerOptions.noImplicitAny !== true) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findOptionLine(tsConfig.source, "strict"),
      column: findOptionColumn(tsConfig.source, "strict"),
      kind: STRICT_FALSE_TEXT,
      optionName: "strict",
      actualValue: "false",
      evidence:
        "compilerOptions.strict is false and noImplicitAny is not explicitly enabled.",
    });
  }

  if (
    typeof compilerOptions.strict === "undefined" &&
    typeof compilerOptions.noImplicitAny === "undefined"
  ) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findCompilerOptionsLine(tsConfig.source),
      column: 1,
      kind: "no-implicit-any-missing",
      optionName: NOIMPLICITANY,
      actualValue: "missing",
      evidence:
        "Neither strict nor noImplicitAny is set, so implicit any prevention is not guaranteed.",
    });
  }

  return reduceSignals(signals);
}

function findImplicitAnyRiskFiles(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string[] {
  const paths = uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => TYPESCRIPT_SOURCE_RE.test(filePath))
      .filter((filePath) => !DECLARATION_FILE_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  );

  const riskFiles: string[] = [];

  for (const filePath of paths) {
    const parsedFile = parsedFiles.find(
      (file) => normalizePath(getFilePath(file) ?? "") === filePath,
    );
    const source = parsedFile ? getSource(parsedFile) : undefined;

    if (source && IMPLICIT_ANY_RISK_RE.test(source)) {
      riskFiles.push(filePath);
    }
  }

  return uniqueSorted(riskFiles);
}

function buildEvidence(input: {
  primaryTsConfig: TsConfigFile;
  tsconfigFiles: TsConfigFile[];
  signals: NoImplicitAnySignal[];
  riskFiles: string[];
}): string[] {
  const evidence = [
    `Primary TypeScript config checked: ${input.primaryTsConfig.filePath}.`,
    `Implicit-any issue(s): ${input.signals
      .map((signal) => `${signal.optionName}=${signal.actualValue}`)
      .join(", ")}.`,
  ];

  for (const signal of input.signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  if (input.riskFiles.length > 0) {
    evidence.push(
      `Files with possible untyped function/callback boundaries: ${input.riskFiles
        .slice(0, 10)
        .join(", ")}.`,
    );
  }

  if (input.tsconfigFiles.length > 1) {
    evidence.push(
      `Other tsconfig files found: ${input.tsconfigFiles
        .map((file) => file.filePath)
        .filter((filePath) => filePath !== input.primaryTsConfig.filePath)
        .join(", ")}.`,
    );
  }

  if (input.primaryTsConfig.config.extends) {
    evidence.push(
      `This tsconfig extends another config: ${formatExtends(input.primaryTsConfig.config.extends)}. Verify the final merged config still prevents implicit any.`,
    );
  }

  return evidence;
}

function inferConfidence(
  tsConfig: TsConfigFile,
  signals: NoImplicitAnySignal[],
): "confirmed" | "likely" | "possible" {
  if (
    signals.some(
      (signal) =>
        signal.kind === NO_IMPLICIT_ANY_FALSE_TEXT || signal.kind === STRICT_FALSE_TEXT,
    )
  ) {
    return CONFIRMED_TEXT;
  }

  if (tsConfig.config.extends) {
    return "possible";
  }

  return "likely";
}

function parseTsConfig(source: string): TsConfigLike | undefined {
  try {
    const withoutComments = stripJsonComments(source);
    const parsed = JSON.parse(withoutComments) as unknown;

    if (!isPlainObject(parsed)) {
      return undefined;
    }

    return parsed as TsConfigLike;
  } catch {
    return undefined;
  }
}

function stripJsonComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

function findCompilerOptionsLine(source: string): number {
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (/"compilerOptions"\s*:/.test(lines[index] ?? "")) {
      return index + 1;
    }
  }

  return 1;
}

function findOptionLine(source: string, optionName: string): number {
  const lines = source.split(/\r?\n/);
  const optionRe = new RegExp(`"${escapeRegExp(optionName)}"\\s*:`);

  for (let index = 0; index < lines.length; index += 1) {
    if (optionRe.test(lines[index] ?? "")) {
      return index + 1;
    }
  }

  return findCompilerOptionsLine(source);
}

function findOptionColumn(source: string, optionName: string): number {
  const lines = source.split(/\r?\n/);
  const optionRe = new RegExp(`"${escapeRegExp(optionName)}"\\s*:`);

  for (const line of lines) {
    const index = line.search(optionRe);

    if (index !== -1) {
      return index + 1;
    }
  }

  return 1;
}

function reduceSignals(signals: NoImplicitAnySignal[]): NoImplicitAnySignal[] {
  const seen = new Set<string>();
  const reduced: NoImplicitAnySignal[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath}:${signal.optionName}:${signal.actualValue}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function isTsConfigFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return TSCONFIG_RE.test(normalizedPath) && !GENERATED_OR_VENDOR_RE.test(normalizedPath);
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

function getClassifiedFilePath(file: ClassifiedFile): string | undefined {
  const candidate = file as ClassifiedFile & {
    filePath?: string;
    path?: string;
  };

  if (typeof candidate.filePath === "string") {
    return candidate.filePath;
  }

  if (typeof candidate.path === "string") {
    return candidate.path;
  }

  return undefined;
}

function formatExtends(value: string | string[]): string {
  if (Array.isArray(value)) {
    return value.join(", ");
  }

  return value;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
