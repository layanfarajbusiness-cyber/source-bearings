import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const STRICT_SUBOPTION_DISABLED_TEXT = "strict-suboption-disabled";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const STRICT_FALSE = "strict-false";
const CONFIRMED_TEXT = "confirmed";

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
    strictNullChecks?: boolean;
    strictFunctionTypes?: boolean;
    strictBindCallApply?: boolean;
    strictPropertyInitialization?: boolean;
    noImplicitThis?: boolean;
    alwaysStrict?: boolean;
    [key: string]: unknown;
  };
  extends?: string | string[];
  references?: Array<{ path?: string }>;
  [key: string]: unknown;
};

type TsConfigFile = {
  filePath: string;
  source: string;
  config: TsConfigLike;
};

type StrictModeSignal = {
  filePath: string;
  line: number;
  column: number;
  kind:
    | "strict-false"
    | "strict-missing"
    | "strict-suboption-disabled"
    | "no-compiler-options"
    | "unknown";
  optionName: string;
  actualValue: string;
  evidence: string;
};

const TSCONFIG_RE = /(^|\/)tsconfig(?:\.[a-z0-9_-]+)?\.json$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const STRICT_SUBOPTIONS = [
  "noImplicitAny",
  "strictNullChecks",
  "strictFunctionTypes",
  "strictBindCallApply",
  "strictPropertyInitialization",
  "noImplicitThis",
  "alwaysStrict",
] as const;

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const TYPESCRIPT_SOURCE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

export const e006StrictModeDisabled: QualityRule = {
  id: "E-006",
  name: "Strict mode disabled",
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
    const signals = findStrictModeSignals(primaryTsConfig);

    if (signals.length === 0) {
      return [];
    }

    const firstSignal = signals[0];

    if (!firstSignal) {
      return [];
    }

    return [
      createFinding({
        ruleId: e006StrictModeDisabled.id,
        ruleName: e006StrictModeDisabled.name,
        category: e006StrictModeDisabled.category,
        severity: "warning",
        confidence: inferConfidence(signals, primaryTsConfig),
        maturity: e006StrictModeDisabled.maturity,
        filePath: firstSignal.filePath,
        startLine: firstSignal.line,
        startColumn: firstSignal.column,
        title: "TypeScript strict mode is disabled or incomplete",
        problem:
          "The primary TypeScript configuration does not clearly enable strict type checking, or it disables one of the strict safety sub-options.",
        evidence: buildEvidence({
          signals,
          primaryTsConfig,
          tsconfigFiles,
          parsedFiles,
          classifiedFiles,
        }),
        whyItMatters: e006StrictModeDisabled.docs.whyItMatters,
        recommendation:
          "Enable strict: true in the primary tsconfig. Avoid disabling strict sub-options unless there is a documented migration reason. If migration is needed, enable strict incrementally and track remaining files deliberately.",
        impactAreas: ["type-safety", "maintainability", "runtime"],
        dedupeKey: [
          e006StrictModeDisabled.id,
          primaryTsConfig.filePath,
          stableHash(signals.map((signal) => `${signal.optionName}:${signal.actualValue}`).join("|")),
        ].join(":"),
        relatedFiles: tsconfigFiles.map((file) => file.filePath),
        tags: [TYPESCRIPT_TEXT, "strict", "tsconfig", "type-safety"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "TypeScript without strict mode leaves major correctness gaps. Missing null checks, implicit any, unsafe this usage, and weak function typing can hide bugs until runtime.",
    goodPattern:
      "The primary tsconfig enables strict: true and does not turn off strict safety sub-options without a documented migration reason.",
    badPattern:
      "tsconfig sets strict: false, omits strict in a TypeScript project, or disables noImplicitAny, strictNullChecks, noImplicitThis, alwaysStrict, or other strict sub-options.",
  },
};

export default e006StrictModeDisabled;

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

function findStrictModeSignals(tsConfig: TsConfigFile): StrictModeSignal[] {
  const compilerOptions = tsConfig.config.compilerOptions;
  const signals: StrictModeSignal[] = [];

  if (!compilerOptions || typeof compilerOptions !== "object") {
    signals.push({
      filePath: tsConfig.filePath,
      line: 1,
      column: 1,
      kind: "no-compiler-options",
      optionName: "compilerOptions",
      actualValue: "missing",
      evidence: "tsconfig has no compilerOptions block, so strict type checking is not explicitly enabled.",
    });

    return signals;
  }

  if (compilerOptions.strict === false) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findOptionLine(tsConfig.source, "strict"),
      column: findOptionColumn(tsConfig.source, "strict"),
      kind: STRICT_FALSE,
      optionName: "strict",
      actualValue: "false",
      evidence: "compilerOptions.strict is explicitly set to false.",
    });
  }

  if (typeof compilerOptions.strict === "undefined") {
    signals.push({
      filePath: tsConfig.filePath,
      line: findCompilerOptionsLine(tsConfig.source),
      column: 1,
      kind: "strict-missing",
      optionName: "strict",
      actualValue: "missing",
      evidence: "compilerOptions.strict is missing, so strict mode is not explicitly enabled.",
    });
  }

  for (const optionName of STRICT_SUBOPTIONS) {
    if (compilerOptions[optionName] !== false) {
      continue;
    }

    signals.push({
      filePath: tsConfig.filePath,
      line: findOptionLine(tsConfig.source, optionName),
      column: findOptionColumn(tsConfig.source, optionName),
      kind: STRICT_SUBOPTION_DISABLED_TEXT,
      optionName,
      actualValue: "false",
      evidence: `compilerOptions.${optionName} disables part of strict type checking.`,
    });
  }

  return reduceSignals(signals);
}

function buildEvidence(input: {
  signals: StrictModeSignal[];
  primaryTsConfig: TsConfigFile;
  tsconfigFiles: TsConfigFile[];
  parsedFiles: MinimalParsedFile[];
  classifiedFiles: ClassifiedFile[];
}): string[] {
  const evidence = [
    `Primary TypeScript config checked: ${input.primaryTsConfig.filePath}.`,
    `Strict-mode issue(s): ${input.signals
      .map((signal) => `${signal.optionName}=${signal.actualValue}`)
      .join(", ")}.`,
  ];

  for (const signal of input.signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  if (input.tsconfigFiles.length > 1) {
    evidence.push(
      `Other tsconfig files found: ${input.tsconfigFiles
        .map((file) => file.filePath)
        .filter((filePath) => filePath !== input.primaryTsConfig.filePath)
        .join(", ")}.`,
    );
  }

  const sourceCount = countTypeScriptSourceFiles(input.parsedFiles, input.classifiedFiles);

  if (sourceCount > 0) {
    evidence.push(`TypeScript source file count: ${sourceCount}.`);
  }

  if (input.primaryTsConfig.config.extends) {
    evidence.push(
      `This tsconfig extends another config: ${formatExtends(input.primaryTsConfig.config.extends)}. Ensure the final merged config still enables strict mode.`,
    );
  }

  return evidence;
}

function inferSeverity(signals: StrictModeSignal[]): "warning" | "info" {
  if (
    signals.some((signal) => signal.kind === STRICT_FALSE || signal.optionName === "strictNullChecks")
  ) {
    return "warning";
  }

  return "warning";
}

function inferConfidence(
  signals: StrictModeSignal[],
  tsConfig: TsConfigFile,
): "confirmed" | "likely" | "possible" {
  if (signals.some((signal) => signal.kind === STRICT_FALSE)) {
    return CONFIRMED_TEXT;
  }

  if (signals.some((signal) => signal.kind === STRICT_SUBOPTION_DISABLED_TEXT)) {
    return CONFIRMED_TEXT;
  }

  if (tsConfig.config.extends) {
    return "possible";
  }

  return "likely";
}

function countTypeScriptSourceFiles(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): number {
  const paths = uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ].map(normalizePath),
  );

  return paths
    .filter((filePath) => TYPESCRIPT_SOURCE_RE.test(filePath))
    .filter((filePath) => !DECLARATION_FILE_RE.test(filePath))
    .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)).length;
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

function reduceSignals(signals: StrictModeSignal[]): StrictModeSignal[] {
  const seen = new Set<string>();
  const reduced: StrictModeSignal[] = [];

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
