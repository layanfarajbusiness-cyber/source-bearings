import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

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
  [key: string]: unknown;
};

type LinterConfigSignal = {
  filePath: string;
  kind:
    | "eslint-config"
    | "biome-config"
    | "oxlint-config"
    | "package-eslint-config"
    | "unknown";
};

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const LINTER_CONFIG_RE =
  /(^|\/)(eslint\.config\.(js|mjs|cjs|ts)|\.eslintrc(\.json|\.js|\.cjs|\.yaml|\.yml)?|biome\.json|biome\.jsonc|\.oxlintrc\.json)$/i;

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const ESLINT_DEPS = [
  "eslint",
  "@eslint/js",
  "typescript-eslint",
  "@typescript-eslint/eslint-plugin",
  "@typescript-eslint/parser",
];

const BIOME_DEPS = ["@biomejs/biome", "biome"];

const OXLINT_DEPS = ["oxlint"];

const LINTER_SCRIPT_RE = /\b(eslint|biome\s+check|biome\s+lint|oxlint)\b/;

export const a006MissingLinterConfig: QualityRule = {
  id: "A-006",
  name: "Missing linter config",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["json", "javascript", "typescript", "unknown"],
    roles: ["configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);

    const sourceFiles = findSourceFiles(parsedFiles, classifiedFiles);
    if (sourceFiles.length < 3) {
      return [];
    }

    const packageJson = findRootPackageJson(parsedFiles);
    const linterConfigs = findLinterConfigs(parsedFiles, classifiedFiles, packageJson?.packageJson);

    if (linterConfigs.length > 0) {
      return [];
    }

    const hasLinterDependency = packageJson
      ? hasAnyDependency(packageJson.packageJson, [
          ...ESLINT_DEPS,
          ...BIOME_DEPS,
          ...OXLINT_DEPS,
        ])
      : false;

    const hasLinterScript = packageJson
      ? Object.values(getScripts(packageJson.packageJson)).some((script) =>
          LINTER_SCRIPT_RE.test(script),
        )
      : false;

    return [
      createFinding({
        ruleId: a006MissingLinterConfig.id,
        ruleName: a006MissingLinterConfig.name,
        category: a006MissingLinterConfig.category,
        severity: a006MissingLinterConfig.defaultSeverity,
        confidence: inferConfidence({
          hasLinterDependency,
          hasLinterScript,
          sourceFileCount: sourceFiles.length,
        }),
        maturity: a006MissingLinterConfig.maturity,
        filePath: packageJson?.filePath ?? sourceFiles[0] ?? "project-root",
        startLine: packageJson ? findPackageJsonRelevantLine(parsedFiles, packageJson.filePath) : 1,
        startColumn: 1,
        title: "Project has source files but no linter configuration",
        problem:
          "The project appears to contain JavaScript/TypeScript source files, but no ESLint, Biome, or Oxlint configuration was found.",
        evidence: buildEvidence({
          sourceFiles,
          packageJson: packageJson?.packageJson,
          hasLinterDependency,
          hasLinterScript,
        }),
        whyItMatters: a006MissingLinterConfig.docs.whyItMatters,
        recommendation:
          "Add a linter configuration such as eslint.config.js, biome.json, or .oxlintrc.json, then expose it through a package script such as lint or check.",
        impactAreas: ["maintainability", "developer-experience", "consistency"],
        dedupeKey: [
          a006MissingLinterConfig.id,
          packageJson?.filePath ?? "project-root",
          "missing-linter-config",
        ].join(":"),
        relatedFiles: sourceFiles.slice(0, 12),
        tags: ["structure", "lint", "configuration", "code-quality"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "A linter config makes project rules explicit. Without it, style, unused code, import patterns, and common mistakes depend on each developer's editor instead of one shared contract.",
    goodPattern:
      "The project has a committed eslint.config.js, biome.json, or equivalent linter config and a package script that runs it consistently.",
    badPattern:
      "The repository contains source files or even linter dependencies, but no committed linter configuration exists.",
  },
};

export default a006MissingLinterConfig;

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

function findSourceFiles(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string[] {
  return uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => SOURCE_FILE_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  );
}

function findLinterConfigs(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
  packageJson: PackageJsonLike | undefined,
): LinterConfigSignal[] {
  const configFiles = uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => LINTER_CONFIG_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  ).map((filePath): LinterConfigSignal => ({
    filePath,
    kind: classifyLinterConfig(filePath),
  }));

  if (packageJson && isPlainObject(packageJson.eslintConfig)) {
    configFiles.push({
      filePath: "package.json",
      kind: "package-eslint-config",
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

    if (!PACKAGE_JSON_RE.test(normalizePath(filePath))) {
      continue;
    }

    const parsed = parsePackageJson(source);

    if (!parsed) {
      continue;
    }

    if (normalizePath(filePath) === "package.json") {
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
  sourceFiles: string[];
  packageJson?: PackageJsonLike;
  hasLinterDependency: boolean;
  hasLinterScript: boolean;
}): string[] {
  const evidence = [
    `Source file count: ${input.sourceFiles.length}.`,
    "No ESLint, Biome, or Oxlint configuration file was found.",
  ];

  if (input.hasLinterDependency) {
    evidence.push("A linter dependency appears to be installed, but configuration is missing.");
  }

  if (input.hasLinterScript) {
    evidence.push("A linter script appears to exist, but configuration is missing.");
  }

  if (input.packageJson) {
    const scripts = Object.keys(getScripts(input.packageJson)).sort();

    evidence.push(`package.json script(s): ${scripts.join(", ") || "none"}.`);
  }

  evidence.push(`Example source files: ${input.sourceFiles.slice(0, 8).join(", ")}.`);

  return evidence;
}

function inferConfidence(input: {
  hasLinterDependency: boolean;
  hasLinterScript: boolean;
  sourceFileCount: number;
}): "confirmed" | "likely" | "possible" {
  if (input.hasLinterDependency || input.hasLinterScript) {
    return "confirmed";
  }

  if (input.sourceFileCount >= 10) {
    return "likely";
  }

  return "possible";
}

function classifyLinterConfig(filePath: string): LinterConfigSignal["kind"] {
  const normalizedPath = normalizePath(filePath).toLowerCase();

  if (normalizedPath.includes("biome")) {
    return "biome-config";
  }

  if (normalizedPath.includes("oxlint")) {
    return "oxlint-config";
  }

  if (normalizedPath.includes("eslint") || normalizedPath.includes(".eslintrc")) {
    return "eslint-config";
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
    if (/"(scripts|devDependencies|dependencies)"\s*:/.test(lines[index] ?? "")) {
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
