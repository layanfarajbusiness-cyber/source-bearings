import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";

const RULE_SCORE_12 = 12;
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_24 = 24;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_36 = 36;
const RULE_SCORE_40 = 40;
const RULE_SCORE_50 = 50;
const RULE_SCORE_54 = 54;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_82 = 82;
const RULE_SCORE_5381 = 5381;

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

type ProjectTestProfile = {
  allPaths: string[];
  sourceFiles: string[];
  testFiles: string[];
  testConfigFiles: string[];
  packageJsonPath?: string;
  packageJson?: PackageJsonLike;
  hasTestDependency: boolean;
  hasTestScript: boolean;
  hasApplicationSurface: boolean;
  hasLibrarySurface: boolean;
  hasApiSurface: boolean;
  docsOnly: boolean;
  exampleOnly: boolean;
  generatedOnly: boolean;
  tinyScriptOnly: boolean;
  inheritedMonorepoTestSetup: boolean;
};

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx|js|jsx|mjs|cjs)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const TEST_CONFIG_RE =
  /(^|\/)(vitest\.config\.(ts|js|mjs|cjs)|jest\.config\.(ts|js|mjs|cjs)|playwright\.config\.(ts|js|mjs|cjs)|cypress\.config\.(ts|js|mjs|cjs))$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const NON_PRODUCT_SOURCE_RE =
  /(^|\/)(scripts|bin|config|configs|fixtures|mocks|examples|docs)\//i;

const TEST_DEPS = [
  "vitest",
  "jest",
  "@jest/globals",
  "ts-jest",
  "mocha",
  "uvu",
  "ava",
  "tap",
  "tape",
  "playwright",
  "@playwright/test",
  "cypress",
  "@testing-library/react",
  "@testing-library/dom",
  "@testing-library/jest-dom",
  "supertest",
];

const TEST_SCRIPT_RE =
  /\b(vitest|jest|mocha|uvu|ava|tap|tape|playwright\s+test|cypress\s+(run|open)|node\s+--test)\b/;

const APP_OR_LIBRARY_RE =
  /(^|\/)(src|app|pages|server|lib|packages)\/.+\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const API_SOURCE_RE = /(^|\/)(app\/api|api|routes|server|services|clients)\//i;
const DOCS_EXAMPLE_RE = /(^|\/)(docs|examples?|demo|prototype|sandbox)\//i;
const SCRIPT_ONLY_RE = /(^|\/)(scripts|bin)\//i;
const MONOREPO_RE = /(^|\/)(packages|apps)\//i;

export const a009Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_82,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    source_files_exist: RULE_SCORE_24,
    application_or_library_surface: RULE_SCORE_24,
    api_surface: RULE_SCORE_14,
    test_expectation_present: RULE_SCORE_20,
    no_meaningful_tests: RULE_SCORE_30,
  },
  negativeSignalWeights: {
    docs_only_project: RULE_SCORE_70,
    example_or_demo_project: RULE_SCORE_54,
    generated_only_project: RULE_SCORE_70,
    tiny_script_only_project: RULE_SCORE_50,
    inherited_monorepo_test_setup: RULE_SCORE_36,
  },
  maxVisiblePerFile: 1,
};

export const a009NoTestFiles: QualityRule = {
  id: "A-009",
  name: "No test files",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx", "unknown", "json"],
    roles: ["test", "configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const profile = buildProjectTestProfile(parsedFiles, classifiedFiles);

    if (profile.sourceFiles.length < 3) {
      return [];
    }

    if (profile.testFiles.length > 0) {
      return [];
    }

    const evaluation = evaluateDetection({
      positiveSignals: collectPositiveSignals(profile),
      negativeSignals: collectNegativeSignals(profile),
      calibration: a009Calibration,
      strongContext:
        profile.sourceFiles.length >= 4 &&
        (profile.hasApplicationSurface ||
          profile.hasLibrarySurface ||
          profile.hasApiSurface ||
          profile.hasTestDependency ||
          profile.hasTestScript),
      baseScore: 6,
    });
    const finding = createVisibleFindingOrShadowFinding({
      evaluation,
      ruleId: a009NoTestFiles.id,
      ruleName: a009NoTestFiles.name,
      category: a009NoTestFiles.category,
      severity: a009NoTestFiles.defaultSeverity,
      confidence: inferConfidence(profile),
      maturity: a009NoTestFiles.maturity,
      filePath: profile.packageJsonPath ?? profile.sourceFiles[0] ?? "project-root",
      startLine: profile.packageJsonPath
        ? findPackageJsonRelevantLine(parsedFiles, profile.packageJsonPath)
        : 1,
      startColumn: 1,
      title: "Project has source files but no test files",
      problem:
        "The project appears to contain product source code, but no test files or test directories were found.",
      evidence: buildEvidence(profile),
      whyItMatters: a009NoTestFiles.docs.whyItMatters,
      recommendation:
        "Add tests for the highest-risk behavior first. Start with unit tests for pure logic, integration tests for API/data boundaries, and one or two smoke tests for the main user flow.",
      impactAreas: ["testability", "maintainability", "release-confidence"],
      dedupeKey: [
        a009NoTestFiles.id,
        profile.packageJsonPath ?? "project-root",
        stableHash(profile.sourceFiles.slice(0, RULE_SCORE_30).join("|")),
      ].join(":"),
      relatedFiles: profile.sourceFiles.slice(0, RULE_SCORE_12),
      tags: ["structure", "testing", "test-coverage", "release-confidence"],
    });

    return finding ? [finding] : [];
  },
  docs: {
    whyItMatters:
      "Without tests, the project has no repeatable safety net. Refactors, bug fixes, and vibe-coded changes can silently break existing behavior because nothing verifies the expected outcomes.",
    goodPattern:
      "The repository contains test files near source files or in tests folders, with package scripts that run them consistently.",
    badPattern:
      "The project has application/source files but no *.test.*, *.spec.*, __tests__, tests, e2e, or integration test files.",
  },
};

export default a009NoTestFiles;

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

function buildProjectTestProfile(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): ProjectTestProfile {
  const allPaths = uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ].map(normalizePath),
  );

  const sourceFiles = allPaths
    .filter((filePath) => SOURCE_FILE_RE.test(filePath))
    .filter((filePath) => !TEST_FILE_RE.test(filePath))
    .filter((filePath) => !TEST_CONFIG_RE.test(filePath))
    .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath))
    .filter((filePath) => !NON_PRODUCT_SOURCE_RE.test(filePath));

  const testFiles = allPaths
    .filter((filePath) => TEST_FILE_RE.test(filePath))
    .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath));

  const testConfigFiles = allPaths
    .filter((filePath) => TEST_CONFIG_RE.test(filePath))
    .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath));

  const packageJson = findRootPackageJson(parsedFiles);
  const packageJsonValue = packageJson?.packageJson;

  return {
    allPaths,
    sourceFiles,
    testFiles,
    testConfigFiles,
    packageJsonPath: packageJson?.filePath,
    packageJson: packageJsonValue,
    hasTestDependency: packageJsonValue
      ? hasAnyDependency(packageJsonValue, TEST_DEPS)
      : false,
    hasTestScript: packageJsonValue
      ? Object.values(getScripts(packageJsonValue)).some((script) =>
          TEST_SCRIPT_RE.test(script),
        )
      : false,
    hasApplicationSurface: sourceFiles.some((filePath) => /(^|\/)(app|pages|server)\//i.test(filePath)),
    hasLibrarySurface: sourceFiles.some((filePath) => /(^|\/)(src|lib|packages)\//i.test(filePath)),
    hasApiSurface: sourceFiles.some((filePath) => API_SOURCE_RE.test(filePath)),
    docsOnly: allPaths.length > 0 && allPaths.every((filePath) => /(^|\/)(docs|README\.md)|\.(md|mdx)$/i.test(filePath)),
    exampleOnly: allPaths.length > 0 && allPaths.every((filePath) => DOCS_EXAMPLE_RE.test(filePath) || PACKAGE_JSON_RE.test(filePath)),
    generatedOnly: allPaths.length > 0 && sourceFiles.length === 0 && allPaths.every((filePath) => GENERATED_OR_VENDOR_RE.test(filePath) || PACKAGE_JSON_RE.test(filePath)),
    tinyScriptOnly: sourceFiles.length <= 3 && sourceFiles.every((filePath) => SCRIPT_ONLY_RE.test(filePath)),
    inheritedMonorepoTestSetup:
      sourceFiles.some((filePath) => MONOREPO_RE.test(filePath)) &&
      testConfigFiles.length === 0 &&
      Boolean(packageJsonValue && (Array.isArray(packageJsonValue.workspaces) || isPlainObject(packageJsonValue.workspaces))),
  };
}

function collectPositiveSignals(profile: ProjectTestProfile): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "source_files_exist", evidence: `Project has ${profile.sourceFiles.length} product source file(s).` },
    { id: "no_meaningful_tests", evidence: "No meaningful test files were detected." },
  ];

  if (profile.hasApplicationSurface || profile.hasLibrarySurface) {
    signals.push({ id: "application_or_library_surface", evidence: "Application or library source surface was detected." });
  }
  if (profile.hasApiSurface) {
    signals.push({ id: "api_surface", evidence: "API/server/data source surface was detected." });
  }
  if (profile.hasTestDependency || profile.hasTestScript || profile.testConfigFiles.length > 0) {
    signals.push({ id: "test_expectation_present", evidence: "Package scripts, dependencies, or config suggest tests are expected." });
  }

  return signals;
}

function collectNegativeSignals(profile: ProjectTestProfile): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (profile.docsOnly) {
    signals.push({ id: "docs_only_project", evidence: "Project appears docs-only." });
  }
  if (profile.exampleOnly) {
    signals.push({ id: "example_or_demo_project", evidence: "Project appears example/demo/prototype oriented." });
  }
  if (profile.generatedOnly) {
    signals.push({ id: "generated_only_project", evidence: "Project appears generated-only." });
  }
  if (profile.tinyScriptOnly) {
    signals.push({ id: "tiny_script_only_project", evidence: "Only a tiny script/bin surface was detected." });
  }
  if (profile.inheritedMonorepoTestSetup) {
    signals.push({ id: "inherited_monorepo_test_setup", evidence: "Package may inherit test setup from a monorepo root." });
  }

  return signals;
}

function findRootPackageJson(
  parsedFiles: MinimalParsedFile[],
): { filePath: string; packageJson: PackageJsonLike } | undefined {
  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || normalizePath(filePath) !== "package.json") {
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

function buildEvidence(profile: ProjectTestProfile): string[] {
  const evidence = [
    `Product source file count: ${profile.sourceFiles.length}.`,
    "No test files were found.",
  ];

  if (profile.hasTestDependency) {
    evidence.push("A test dependency appears to be installed, but no test files were found.");
  }

  if (profile.hasTestScript) {
    evidence.push("A test script appears to exist, but no test files were found.");
  }

  if (profile.testConfigFiles.length > 0) {
    evidence.push(
      `Test configuration exists without matching test files: ${profile.testConfigFiles.join(", ")}.`,
    );
  }

  evidence.push(`Example source files: ${profile.sourceFiles.slice(0, 10).join(", ")}.`);

  return evidence;
}

function inferConfidence(profile: ProjectTestProfile): "confirmed" | "likely" | "possible" {
  if (profile.hasTestDependency || profile.hasTestScript || profile.testConfigFiles.length > 0) {
    return "confirmed";
  }

  if (profile.sourceFiles.length >= 10) {
    return "likely";
  }

  return "possible";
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

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
