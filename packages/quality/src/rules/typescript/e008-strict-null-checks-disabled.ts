import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const COMPILEROPTIONS_TEXT_2 = "compilerOptions";

const STRICT_NULL_CHECKS_FALSE_TEXT = "strict-null-checks-false";
const COMPILEROPTIONS_TEXT = COMPILEROPTIONS_TEXT_2;
const STRICT_FALSE_TEXT = "strict-false";
const CONFIRMED_TEXT = "confirmed";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const STRICTNULLCHECKS = "strictNullChecks";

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
    strictNullChecks?: boolean;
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

type StrictNullChecksSignal = {
  filePath: string;
  line: number;
  column: number;
  kind:
    | "strict-null-checks-false"
    | "strict-null-checks-missing"
    | "strict-false"
    | "compiler-options-missing"
    | "unknown";
  optionName: "strictNullChecks" | "strict" | "compilerOptions";
  actualValue: "false" | "missing";
  evidence: string;
};

const TSCONFIG_RE = /(^|\/)tsconfig(?:\.[a-z0-9_-]+)?\.json$/i;

const TYPESCRIPT_SOURCE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const NULL_SAFETY_RISK_RE =
  /\b(null|undefined)\b|\.find\s*\(|\.querySelector\s*\(|\.getElementById\s*\(|\.match\s*\(|\.exec\s*\(|localStorage\.getItem\s*\(|sessionStorage\.getItem\s*\(|URLSearchParams\b|searchParams\.get\s*\(|process\.env\.[A-Z0-9_]+/;

export const e008StrictNullChecksDisabled: QualityRule = {
  id: "E-008",
  name: "strictNullChecks disabled",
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
    const signals = findStrictNullChecksSignals(primaryTsConfig);

    if (signals.length === 0) {
      return [];
    }

    const firstSignal = signals[0];

    if (!firstSignal) {
      return [];
    }

    const riskFiles = findNullSafetyRiskFiles(parsedFiles, classifiedFiles);

    return [
      createFinding({
        ruleId: e008StrictNullChecksDisabled.id,
        ruleName: e008StrictNullChecksDisabled.name,
        category: e008StrictNullChecksDisabled.category,
        severity: e008StrictNullChecksDisabled.defaultSeverity,
        confidence: inferConfidence(primaryTsConfig, signals),
        maturity: e008StrictNullChecksDisabled.maturity,
        filePath: firstSignal.filePath,
        startLine: firstSignal.line,
        startColumn: firstSignal.column,
        title: "TypeScript strictNullChecks is disabled or not guaranteed",
        problem:
          "The primary TypeScript configuration does not clearly protect the project from null and undefined mistakes.",
        evidence: buildEvidence({
          primaryTsConfig,
          tsconfigFiles,
          signals,
          riskFiles,
        }),
        whyItMatters: e008StrictNullChecksDisabled.docs.whyItMatters,
        recommendation:
          "Enable strictNullChecks: true or strict: true in the primary tsconfig. Then fix unsafe nullable paths with explicit unions, guards, defaults, optional chaining, or early returns.",
        impactAreas: ["type-safety", "runtime", "maintainability"],
        dedupeKey: [
          e008StrictNullChecksDisabled.id,
          primaryTsConfig.filePath,
          stableHash(signals.map((signal) => `${signal.optionName}:${signal.actualValue}`).join("|")),
        ].join(":"),
        relatedFiles: uniqueSorted([
          ...tsconfigFiles.map((file) => file.filePath),
          ...riskFiles.slice(0, RULE_SCORE_12),
        ]),
        tags: [TYPESCRIPT_TEXT, STRICTNULLCHECKS, "tsconfig", "type-safety"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Null and undefined are among the most common runtime failure sources. Without strictNullChecks, TypeScript allows nullable values to flow into code that expects real objects, strings, arrays, or numbers.",
    goodPattern:
      "The primary tsconfig enables strict: true or strictNullChecks: true, and nullable values are handled through explicit guards, defaults, optional chaining, or typed unions.",
    badPattern:
      "tsconfig sets strictNullChecks: false, sets strict: false without re-enabling strictNullChecks, or omits both options in a TypeScript project.",
  },
};

export default e008StrictNullChecksDisabled;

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

function findStrictNullChecksSignals(tsConfig: TsConfigFile): StrictNullChecksSignal[] {
  const compilerOptions = tsConfig.config.compilerOptions;
  const signals: StrictNullChecksSignal[] = [];

  if (!compilerOptions || typeof compilerOptions !== "object") {
    signals.push({
      filePath: tsConfig.filePath,
      line: 1,
      column: 1,
      kind: "compiler-options-missing",
      optionName: COMPILEROPTIONS_TEXT,
      actualValue: "missing",
      evidence:
        "tsconfig has no compilerOptions block, so strictNullChecks is not explicitly enabled.",
    });

    return signals;
  }

  if (compilerOptions.strictNullChecks === false) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findOptionLine(tsConfig.source, STRICTNULLCHECKS),
      column: findOptionColumn(tsConfig.source, STRICTNULLCHECKS),
      kind: STRICT_NULL_CHECKS_FALSE_TEXT,
      optionName: STRICTNULLCHECKS,
      actualValue: "false",
      evidence: "compilerOptions.strictNullChecks is explicitly set to false.",
    });
  }

  if (compilerOptions.strict === false && compilerOptions.strictNullChecks !== true) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findOptionLine(tsConfig.source, "strict"),
      column: findOptionColumn(tsConfig.source, "strict"),
      kind: STRICT_FALSE_TEXT,
      optionName: "strict",
      actualValue: "false",
      evidence:
        "compilerOptions.strict is false and strictNullChecks is not explicitly enabled.",
    });
  }

  if (
    typeof compilerOptions.strict === "undefined" &&
    typeof compilerOptions.strictNullChecks === "undefined"
  ) {
    signals.push({
      filePath: tsConfig.filePath,
      line: findCompilerOptionsLine(tsConfig.source),
      column: 1,
      kind: "strict-null-checks-missing",
      optionName: STRICTNULLCHECKS,
      actualValue: "missing",
      evidence:
        "Neither strict nor strictNullChecks is set, so null/undefined safety is not guaranteed.",
    });
  }

  return reduceSignals(signals);
}

function findNullSafetyRiskFiles(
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

    if (source && NULL_SAFETY_RISK_RE.test(source)) {
      riskFiles.push(filePath);
    }
  }

  return uniqueSorted(riskFiles);
}

function buildEvidence(input: {
  primaryTsConfig: TsConfigFile;
  tsconfigFiles: TsConfigFile[];
  signals: StrictNullChecksSignal[];
  riskFiles: string[];
}): string[] {
  const evidence = [
    `Primary TypeScript config checked: ${input.primaryTsConfig.filePath}.`,
    `Null-safety issue(s): ${input.signals
      .map((signal) => `${signal.optionName}=${signal.actualValue}`)
      .join(", ")}.`,
  ];

  for (const signal of input.signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  if (input.riskFiles.length > 0) {
    evidence.push(
      `Files with nullable runtime sources: ${input.riskFiles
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
      `This tsconfig extends another config: ${formatExtends(input.primaryTsConfig.config.extends)}. Verify the final merged config still enables strictNullChecks.`,
    );
  }

  return evidence;
}

function inferConfidence(
  tsConfig: TsConfigFile,
  signals: StrictNullChecksSignal[],
): "confirmed" | "likely" | "possible" {
  if (
    signals.some(
      (signal) =>
        signal.kind === STRICT_NULL_CHECKS_FALSE_TEXT || signal.kind === STRICT_FALSE_TEXT,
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

function reduceSignals(signals: StrictNullChecksSignal[]): StrictNullChecksSignal[] {
  const seen = new Set<string>();
  const reduced: StrictNullChecksSignal[] = [];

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
