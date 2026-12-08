import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_12 = 12;
const RULE_SCORE_20 = 20;

const PRETTIER_TEXT = "prettier";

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

type PackageJsonLike = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  prettier?: Record<string, unknown>;
  [key: string]: unknown;
};

type FormatterConfigSignal = {
  filePath: string;
  kind:
    | "prettier-config"
    | "biome-config"
    | "dprint-config"
    | "package-prettier-config"
    | "editorconfig"
    | "unknown";
};

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const FORMATTER_CONFIG_RE =
  /(^|\/)(\.prettierrc(\.json|\.js|\.cjs|\.mjs|\.yaml|\.yml)?|prettier\.config\.(js|cjs|mjs|ts)|biome\.json|biome\.jsonc|dprint\.json|\.editorconfig)$/i;

const SOURCE_OR_TEXT_FILE_RE =
  /\.(ts|tsx|js|jsx|mjs|cjs|json|css|scss|md|mdx|html|yml|yaml)$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const PRETTIER_DEPS = [PRETTIER_TEXT];

const BIOME_DEPS = ["@biomejs/biome", "biome"];

const DPRINT_DEPS = ["dprint"];

const FORMATTER_SCRIPT_RE = /\b(prettier|biome\s+format|biome\s+check|dprint\s+fmt|dprint\s+check)\b/;

export const a007MissingFormatterConfig: QualityRule = {
  id: "A-007",
  name: "Missing formatter config",
  category: "structure",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["json", "javascript", "typescript", "markdown", "css", "unknown"],
    roles: ["configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);

    const formatRelevantFiles = findFormatRelevantFiles(parsedFiles, classifiedFiles);

    if (formatRelevantFiles.length < 5) {
      return [];
    }

    const packageJson = findRootPackageJson(parsedFiles);
    const formatterConfigs = findFormatterConfigs(
      parsedFiles,
      classifiedFiles,
      packageJson?.packageJson,
    );

    if (formatterConfigs.length > 0) {
      return [];
    }

    const hasFormatterDependency = packageJson
      ? hasAnyDependency(packageJson.packageJson, [
          ...PRETTIER_DEPS,
          ...BIOME_DEPS,
          ...DPRINT_DEPS,
        ])
      : false;

    const hasFormatterScript = packageJson
      ? Object.values(getScripts(packageJson.packageJson)).some((script) =>
          FORMATTER_SCRIPT_RE.test(script),
        )
      : false;

    return [
      createFinding({
        ruleId: a007MissingFormatterConfig.id,
        ruleName: a007MissingFormatterConfig.name,
        category: a007MissingFormatterConfig.category,
        severity: a007MissingFormatterConfig.defaultSeverity,
        confidence: inferConfidence({
          hasFormatterDependency,
          hasFormatterScript,
          formatRelevantFileCount: formatRelevantFiles.length,
        }),
        maturity: a007MissingFormatterConfig.maturity,
        filePath: packageJson?.filePath ?? formatRelevantFiles[0] ?? "project-root",
        startLine: packageJson ? findPackageJsonRelevantLine(parsedFiles, packageJson.filePath) : 1,
        startColumn: 1,
        title: "Project has no formatter configuration",
        problem:
          "The project contains format-relevant files, but no Prettier, Biome, dprint, or EditorConfig configuration was found.",
        evidence: buildEvidence({
          formatRelevantFiles,
          packageJson: packageJson?.packageJson,
          hasFormatterDependency,
          hasFormatterScript,
        }),
        whyItMatters: a007MissingFormatterConfig.docs.whyItMatters,
        recommendation:
          "Add a formatter configuration such as .prettierrc, prettier.config.js, biome.json, dprint.json, or .editorconfig. Then expose it through package scripts such as format and format:check.",
        impactAreas: ["developer-experience", "maintainability", "consistency"],
        dedupeKey: [
          a007MissingFormatterConfig.id,
          packageJson?.filePath ?? "project-root",
          "missing-formatter-config",
        ].join(":"),
        relatedFiles: formatRelevantFiles.slice(0, RULE_SCORE_12),
        tags: ["structure", "formatter", PRETTIER_TEXT, "configuration"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Formatting is a shared editing contract. Without a committed formatter config, diffs become noisy, reviews waste time on style, and contributors rely on different editor defaults.",
    goodPattern:
      "The repository has a committed .prettierrc, prettier.config.js, biome.json, dprint.json, or .editorconfig and package scripts to format/check formatting.",
    badPattern:
      "The project contains many source and text files, or even formatter dependencies, but no committed formatter configuration exists.",
  },
};

export default a007MissingFormatterConfig;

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

function findFormatRelevantFiles(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string[] {
  return uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => SOURCE_OR_TEXT_FILE_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  );
}

function findFormatterConfigs(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
  packageJson: PackageJsonLike | undefined,
): FormatterConfigSignal[] {
  const configFiles = uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => FORMATTER_CONFIG_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  ).map((filePath): FormatterConfigSignal => ({
    filePath,
    kind: classifyFormatterConfig(filePath),
  }));

  if (packageJson && isPlainObject(packageJson.prettier)) {
    configFiles.push({
      filePath: "package.json",
      kind: "package-prettier-config",
    });
  }

  return configFiles;
}

function findRootPackageJson(
  parsedFiles: MinimalParsedFile[],
): { filePath: string; packageJson: PackageJsonLike } | undefined {
  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source) {
      continue;
    }

    if (normalizePath(filePath) !== "package.json") {
      continue;
    }

    const parsed = parsePackageJson(source);

    if (parsed) {
      return {
        filePath,
        packageJson: parsed,
      };
    }
  }

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || !PACKAGE_JSON_RE.test(normalizePath(filePath))) {
      continue;
    }

    const parsed = parsePackageJson(source);

    if (parsed) {
      return {
        filePath,
        packageJson: parsed,
      };
    }
  }

  return undefined;
}

function buildEvidence(input: {
  formatRelevantFiles: string[];
  packageJson?: PackageJsonLike;
  hasFormatterDependency: boolean;
  hasFormatterScript: boolean;
}): string[] {
  const evidence = [
    `Format-relevant file count: ${input.formatRelevantFiles.length}.`,
    "No Prettier, Biome, dprint, or EditorConfig configuration file was found.",
  ];

  if (input.hasFormatterDependency) {
    evidence.push("A formatter dependency appears to be installed, but configuration is missing.");
  }

  if (input.hasFormatterScript) {
    evidence.push("A formatter script appears to exist, but configuration is missing.");
  }

  if (input.packageJson) {
    const scripts = Object.keys(getScripts(input.packageJson)).sort();

    evidence.push(`package.json script(s): ${scripts.join(", ") || "none"}.`);
  }

  evidence.push(
    `Example format-relevant files: ${input.formatRelevantFiles.slice(0, 8).join(", ")}.`,
  );

  return evidence;
}

function inferConfidence(input: {
  hasFormatterDependency: boolean;
  hasFormatterScript: boolean;
  formatRelevantFileCount: number;
}): "confirmed" | "likely" | "possible" {
  if (input.hasFormatterDependency || input.hasFormatterScript) {
    return "confirmed";
  }

  if (input.formatRelevantFileCount >= RULE_SCORE_20) {
    return "likely";
  }

  return "possible";
}

function classifyFormatterConfig(filePath: string): FormatterConfigSignal["kind"] {
  const normalizedPath = normalizePath(filePath).toLowerCase();

  if (normalizedPath.includes("biome")) {
    return "biome-config";
  }

  if (normalizedPath.includes("dprint")) {
    return "dprint-config";
  }

  if (normalizedPath.includes(PRETTIER_TEXT) || normalizedPath.includes(".prettierrc")) {
    return "prettier-config";
  }

  if (normalizedPath.endsWith(".editorconfig")) {
    return "editorconfig";
  }

  return "unknown";
}

function findPackageJsonRelevantLine(
  parsedFiles: MinimalParsedFile[],
  packageJsonPath: string,
): number {
  const file = parsedFiles.find((candidate) => getFilePath(candidate) === packageJsonPath);
  const source = file ? getSource(file) : undefined;

  if (!source) {
    return 1;
  }

  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (/"(scripts|devDependencies|dependencies|prettier)"\s*:/.test(lines[index] ?? "")) {
      return index + 1;
    }
  }

  return 1;
}

function parsePackageJson(source: string): PackageJsonLike | undefined {
  try {
    const parsed = JSON.parse(source) as unknown;

    if (!isPlainObject(parsed)) {
      return undefined;
    }

    return parsed as PackageJsonLike;
  } catch {
    return undefined;
  }
}

function getScripts(packageJson: PackageJsonLike): Record<string, string> {
  return isStringRecord(packageJson.scripts) ? packageJson.scripts : {};
}

function hasAnyDependency(packageJson: PackageJsonLike, names: string[]): boolean {
  const dependencies = {
    ...safeDependencyRecord(packageJson.dependencies),
    ...safeDependencyRecord(packageJson.devDependencies),
  };

  return names.some((name) => Object.prototype.hasOwnProperty.call(dependencies, name));
}

function safeDependencyRecord(value: unknown): Record<string, string> {
  return isStringRecord(value) ? value : {};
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

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isPlainObject(value)) {
    return false;
  }

  return Object.values(value).every((entry) => typeof entry === "string");
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
