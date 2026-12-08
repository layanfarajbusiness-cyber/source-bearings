import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPECHECK_TEXT = "typecheck";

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
  rootPath?: string;
  options?: {
    filePath?: string;
  };
};

type PackageJsonLike = {
  name?: string;
  private?: boolean;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packageManager?: string;
  workspaces?: string[] | { packages?: string[] };
  [key: string]: unknown;
};

type PackageJsonFile = {
  filePath: string;
  packageJson: PackageJsonLike;
};

type MissingScriptSignal = {
  scriptName: "dev" | "build" | "test" | "typecheck" | "lint" | "format" | "check";
  reason: string;
  expectedExamples: string[];
};

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const TEST_DEPENDENCIES = [
  "vitest",
  "jest",
  "@jest/globals",
  "mocha",
  "uvu",
  "playwright",
  "@playwright/test",
  "cypress",
];

const TYPESCRIPT_DEPENDENCIES = ["typescript", "ts-node", "tsx"];

const LINT_DEPENDENCIES = ["eslint", "@eslint/js", "typescript-eslint"];

const FORMAT_DEPENDENCIES = ["prettier"];

const BUILD_DEPENDENCIES = [
  "next",
  "vite",
  "webpack",
  "rollup",
  "tsup",
  "esbuild",
  "astro",
  "nuxt",
  "react-scripts",
];

export const a005MissingPackageScripts: QualityRule = {
  id: "A-005",
  name: "Missing package scripts",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["json"],
    roles: ["configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const packageJsonFiles = findPackageJsonFiles(parsedFiles);

    if (packageJsonFiles.length === 0) {
      return [];
    }

    const rootPackageJson = findRootPackageJson(packageJsonFiles);

    if (!rootPackageJson) {
      return [];
    }

    const missingScripts = findMissingScripts(rootPackageJson.packageJson);

    if (missingScripts.length === 0) {
      return [];
    }

    return [
      createFinding({
        ruleId: a005MissingPackageScripts.id,
        ruleName: a005MissingPackageScripts.name,
        category: a005MissingPackageScripts.category,
        severity: a005MissingPackageScripts.defaultSeverity,
        confidence: inferConfidence(rootPackageJson.packageJson, missingScripts),
        maturity: a005MissingPackageScripts.maturity,
        filePath: rootPackageJson.filePath,
        startLine: findScriptsLine(parsedFiles, rootPackageJson.filePath) ?? 1,
        startColumn: 1,
        title: "package.json is missing important project scripts",
        problem:
          "The root package.json does not expose a complete, predictable command set for local development, validation, and release confidence.",
        evidence: buildEvidence({
          packageJson: rootPackageJson.packageJson,
          missingScripts,
          packageJsonFiles,
          classifiedFiles,
        }),
        whyItMatters: a005MissingPackageScripts.docs.whyItMatters,
        recommendation:
          "Add standard scripts for the project lifecycle. At minimum, expose dev, build, test, typecheck, lint, and a combined check script when the matching tools exist in dependencies.",
        impactAreas: ["developer-experience", "maintainability", "testability"],
        dedupeKey: [
          a005MissingPackageScripts.id,
          rootPackageJson.filePath,
          stableHash(missingScripts.map((signal) => signal.scriptName).join("|")),
        ].join(":"),
        relatedFiles: packageJsonFiles
          .map((file) => file.filePath)
          .filter((filePath) => filePath !== rootPackageJson.filePath),
        tags: ["structure", "package-json", "scripts", "developer-experience"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Package scripts are the operational contract of a JavaScript or TypeScript project. If common commands are missing, contributors must guess how to run, validate, test, and build the project.",
    goodPattern:
      "The root package.json exposes clear scripts such as dev, build, test, typecheck, lint, format, and check, matching the tools installed in the project.",
    badPattern:
      "The project has dependencies for building, testing, TypeScript, linting, or formatting, but package.json does not expose scripts to run them consistently.",
  },
};

export default a005MissingPackageScripts;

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

function findPackageJsonFiles(parsedFiles: MinimalParsedFile[]): PackageJsonFile[] {
  const files: PackageJsonFile[] = [];

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source) {
      continue;
    }

    if (!isPackageJsonFile(filePath)) {
      continue;
    }

    const parsed = parsePackageJson(source);

    if (!parsed) {
      continue;
    }

    files.push({
      filePath,
      packageJson: parsed,
    });
  }

  return files.sort((left, right) => left.filePath.localeCompare(right.filePath));
}

function findRootPackageJson(files: PackageJsonFile[]): PackageJsonFile | undefined {
  return (
    files.find((file) => normalizePath(file.filePath) === "package.json") ??
    files.find((file) => normalizePath(file.filePath).split("/").length === 1) ??
    files[0]
  );
}

function findMissingScripts(packageJson: PackageJsonLike): MissingScriptSignal[] {
  const scripts = getScripts(packageJson);
  const missing: MissingScriptSignal[] = [];

  if (!hasScript(scripts, "dev") && hasAnyDependency(packageJson, BUILD_DEPENDENCIES)) {
    missing.push({
      scriptName: "dev",
      reason: "A dev server/framework dependency exists, but no dev script is exposed.",
      expectedExamples: ["next dev", "vite", "astro dev"],
    });
  }

  if (!hasScript(scripts, "build") && hasAnyDependency(packageJson, BUILD_DEPENDENCIES)) {
    missing.push({
      scriptName: "build",
      reason: "A build-capable dependency exists, but no build script is exposed.",
      expectedExamples: ["next build", "vite build", "tsup", "tsc -p tsconfig.json"],
    });
  }

  if (!hasScript(scripts, "test") && hasAnyDependency(packageJson, TEST_DEPENDENCIES)) {
    missing.push({
      scriptName: "test",
      reason: "A test dependency exists, but no test script is exposed.",
      expectedExamples: ["vitest run", "jest", "playwright test"],
    });
  }

  if (!hasScript(scripts, TYPECHECK_TEXT) && hasAnyDependency(packageJson, TYPESCRIPT_DEPENDENCIES)) {
    missing.push({
      scriptName: TYPECHECK_TEXT,
      reason: "TypeScript is installed, but no typecheck script is exposed.",
      expectedExamples: ["tsc --noEmit"],
    });
  }

  if (!hasScript(scripts, "lint") && hasAnyDependency(packageJson, LINT_DEPENDENCIES)) {
    missing.push({
      scriptName: "lint",
      reason: "A lint dependency exists, but no lint script is exposed.",
      expectedExamples: ["eslint ."],
    });
  }

  if (!hasScript(scripts, "format") && hasAnyDependency(packageJson, FORMAT_DEPENDENCIES)) {
    missing.push({
      scriptName: "format",
      reason: "Prettier is installed, but no format script is exposed.",
      expectedExamples: ["prettier --write ."],
    });
  }

  if (!hasScript(scripts, "check") && hasEnoughValidationScripts(scripts)) {
    missing.push({
      scriptName: "check",
      reason: "Multiple validation scripts exist, but no combined check script is exposed.",
      expectedExamples: [
        "npm run typecheck && npm run lint && npm run test",
        "pnpm typecheck && pnpm lint && pnpm test",
      ],
    });
  }

  return missing;
}

function hasEnoughValidationScripts(scripts: Record<string, string>): boolean {
  const validationScripts = [TYPECHECK_TEXT, "lint", "test", "build"].filter((scriptName) =>
    hasScript(scripts, scriptName),
  );

  return validationScripts.length >= 2;
}

function buildEvidence(input: {
  packageJson: PackageJsonLike;
  missingScripts: MissingScriptSignal[];
  packageJsonFiles: PackageJsonFile[];
  classifiedFiles: ClassifiedFile[];
}): string[] {
  const scripts = getScripts(input.packageJson);
  const evidence = [
    `Existing script(s): ${Object.keys(scripts).sort().join(", ") || "none"}.`,
    `Missing script(s): ${input.missingScripts.map((signal) => signal.scriptName).join(", ")}.`,
  ];

  for (const signal of input.missingScripts) {
    evidence.push(`${signal.scriptName}: ${signal.reason}`);
    evidence.push(`Example command(s): ${signal.expectedExamples.join(" OR ")}.`);
  }

  if (input.packageJsonFiles.length > 1) {
    evidence.push(
      `Multiple package.json files were found; root script consistency matters: ${input.packageJsonFiles
        .map((file) => file.filePath)
        .slice(0, 8)
        .join(", ")}.`,
    );
  }

  const classifiedCount = input.classifiedFiles.length;

  if (classifiedCount > 0) {
    evidence.push(`Scanned ${classifiedCount} classified file(s) while evaluating project structure.`);
  }

  return evidence;
}

function inferConfidence(
  packageJson: PackageJsonLike,
  missingScripts: MissingScriptSignal[],
): "confirmed" | "likely" | "possible" {
  const scripts = getScripts(packageJson);

  if (Object.keys(scripts).length === 0 && missingScripts.length >= 2) {
    return "confirmed";
  }

  if (
    missingScripts.some((signal) =>
      ["build", "test", TYPECHECK_TEXT].includes(signal.scriptName),
    )
  ) {
    return "likely";
  }

  return "possible";
}

function findScriptsLine(
  parsedFiles: MinimalParsedFile[],
  packageJsonPath: string,
): number | undefined {
  const file = parsedFiles.find((candidate) => getFilePath(candidate) === packageJsonPath);
  const source = file ? getSource(file) : undefined;

  if (!source) {
    return undefined;
  }

  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (/"scripts"\s*:/.test(lines[index] ?? "")) {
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

function hasScript(scripts: Record<string, string>, scriptName: string): boolean {
  return typeof scripts[scriptName] === "string" && scripts[scriptName].trim().length > 0;
}

function hasAnyDependency(packageJson: PackageJsonLike, dependencyNames: string[]): boolean {
  const dependencies = getAllDependencies(packageJson);

  return dependencyNames.some((dependencyName) =>
    Object.prototype.hasOwnProperty.call(dependencies, dependencyName),
  );
}

function getAllDependencies(packageJson: PackageJsonLike): Record<string, string> {
  return {
    ...safeDependencyRecord(packageJson.dependencies),
    ...safeDependencyRecord(packageJson.devDependencies),
  };
}

function safeDependencyRecord(value: unknown): Record<string, string> {
  return isStringRecord(value) ? value : {};
}

function isPackageJsonFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return PACKAGE_JSON_RE.test(normalizedPath) && !GENERATED_OR_VENDOR_RE.test(normalizedPath);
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

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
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

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
