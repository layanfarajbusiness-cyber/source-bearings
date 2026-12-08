import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_0_45 = 0.45;
const RULE_SCORE_0_5 = 0.5;
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_25 = 25;
const RULE_SCORE_33 = 33;
const RULE_SCORE_100 = 100;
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

type SourceStructureProfile = {
  sourceRoot: string;
  sourceFiles: string[];
  rootLevelSourceFiles: string[];
  directories: string[];
  featureDirectories: string[];
  roleDirectories: string[];
  maxDepth: number;
};

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx|js|jsx|mjs|cjs)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const SOURCE_ROOT_CANDIDATES = ["src", "app", "pages"];

const ROLE_DIRECTORY_RE =
  /(^|\/)(components|ui|pages|app|routes|api|services|service|repositories|repository|models|domain|entities|hooks|state|stores|utils|lib|helpers|features|modules|schemas|types|styles)(\/|$)/i;

const FEATURE_DIRECTORY_RE =
  /(^|\/)(features|modules|domains|apps|packages)\/[^/]+(\/|$)/i;

const LOW_SIGNAL_ROOT_FILES = new Set([
  "index.ts",
  "index.tsx",
  "main.ts",
  "main.tsx",
  "app.ts",
  "app.tsx",
  "vite-env.d.ts",
  "env.d.ts",
  "global.d.ts",
  "setupTests.ts",
]);

export const a010FlatSourceStructure: QualityRule = {
  id: "A-010",
  name: "Flat source structure",
  category: "structure",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx", "unknown"],
    roles: ["configuration", "utility"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const allPaths = getAllFilePaths(parsedFiles, classifiedFiles);
    const profile = buildSourceStructureProfile(allPaths);

    if (!shouldReportFlatStructure(profile)) {
      return [];
    }

    return [
      createFinding({
        ruleId: a010FlatSourceStructure.id,
        ruleName: a010FlatSourceStructure.name,
        category: a010FlatSourceStructure.category,
        severity: a010FlatSourceStructure.defaultSeverity,
        confidence: inferConfidence(profile),
        maturity: a010FlatSourceStructure.maturity,
        filePath: profile.rootLevelSourceFiles[0] ?? profile.sourceRoot,
        startLine: 1,
        startColumn: 1,
        title: "Source structure appears too flat",
        problem:
          "Many source files appear to live directly under one source folder with little feature, layer, or role separation.",
        evidence: buildEvidence(profile),
        whyItMatters: a010FlatSourceStructure.docs.whyItMatters,
        recommendation:
          "Introduce clear folders around features and roles. For example: features/<feature>/components, features/<feature>/services, shared/ui, shared/lib, server/api, or domain-specific modules. Do not over-folder tiny projects.",
        impactAreas: ["architecture", "maintainability", "developer-experience"],
        dedupeKey: [
          a010FlatSourceStructure.id,
          profile.sourceRoot,
          stableHash(profile.rootLevelSourceFiles.join("|")),
        ].join(":"),
        relatedFiles: profile.rootLevelSourceFiles.slice(0, RULE_SCORE_16),
        tags: ["structure", "architecture", "folders", "maintainability"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "A flat source structure works only while the project is small. As files grow, it becomes harder to find ownership boundaries, separate UI from logic, and know where new code should go.",
    goodPattern:
      "Source files are grouped by feature, domain, or clear technical role, with shared utilities separated from product-specific logic.",
    badPattern:
      "Most source files sit directly under src, app, or pages with no meaningful folders for features, UI, services, hooks, state, domain, or shared code.",
  },
};

export default a010FlatSourceStructure;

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

function getAllFilePaths(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string[] {
  return uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  );
}

function buildSourceStructureProfile(allPaths: string[]): SourceStructureProfile {
  const sourceFiles = allPaths
    .filter((filePath) => SOURCE_FILE_RE.test(filePath))
    .filter((filePath) => !TEST_FILE_RE.test(filePath))
    .filter((filePath) => !isLowSignalSourceFile(filePath));

  const sourceRoot = inferSourceRoot(sourceFiles);
  const sourceRootPrefix = `${sourceRoot}/`;

  const filesUnderRoot = sourceFiles.filter(
    (filePath) => filePath === sourceRoot || filePath.startsWith(sourceRootPrefix),
  );

  const rootLevelSourceFiles = filesUnderRoot.filter((filePath) => {
    const relativePath = filePath.startsWith(sourceRootPrefix)
      ? filePath.slice(sourceRootPrefix.length)
      : filePath;

    return !relativePath.includes("/");
  });

  const directories = uniqueSorted(
    filesUnderRoot
      .map((filePath) => dirname(filePath))
      .filter((directory) => directory !== sourceRoot)
      .filter((directory) => directory.startsWith(sourceRootPrefix)),
  );

  const featureDirectories = directories.filter((directory) =>
    FEATURE_DIRECTORY_RE.test(directory),
  );

  const roleDirectories = directories.filter((directory) =>
    ROLE_DIRECTORY_RE.test(directory),
  );

  const maxDepth = filesUnderRoot.reduce((max, filePath) => {
    const relativePath = filePath.startsWith(sourceRootPrefix)
      ? filePath.slice(sourceRootPrefix.length)
      : filePath;

    return Math.max(max, relativePath.split("/").length - 1);
  }, 0);

  return {
    sourceRoot,
    sourceFiles: filesUnderRoot,
    rootLevelSourceFiles,
    directories,
    featureDirectories,
    roleDirectories,
    maxDepth,
  };
}

function shouldReportFlatStructure(profile: SourceStructureProfile): boolean {
  if (profile.sourceFiles.length < RULE_SCORE_12) {
    return false;
  }

  const rootLevelRatio =
    profile.rootLevelSourceFiles.length / Math.max(1, profile.sourceFiles.length);

  if (profile.rootLevelSourceFiles.length >= 10 && rootLevelRatio >= RULE_SCORE_0_45) {
    return true;
  }

  if (
    profile.sourceFiles.length >= RULE_SCORE_20 &&
    profile.directories.length <= 3 &&
    profile.maxDepth <= 1
  ) {
    return true;
  }

  if (
    profile.sourceFiles.length >= RULE_SCORE_25 &&
    profile.roleDirectories.length === 0 &&
    profile.featureDirectories.length === 0
  ) {
    return true;
  }

  return false;
}

function inferConfidence(profile: SourceStructureProfile): "confirmed" | "likely" | "possible" {
  const rootLevelRatio =
    profile.rootLevelSourceFiles.length / Math.max(1, profile.sourceFiles.length);

  if (
    profile.sourceFiles.length >= RULE_SCORE_25 &&
    profile.rootLevelSourceFiles.length >= RULE_SCORE_12 &&
    rootLevelRatio >= RULE_SCORE_0_5
  ) {
    return "confirmed";
  }

  if (profile.roleDirectories.length === 0 && profile.featureDirectories.length === 0) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(profile: SourceStructureProfile): string[] {
  const rootLevelRatio = Math.round(
    (profile.rootLevelSourceFiles.length / Math.max(1, profile.sourceFiles.length)) * RULE_SCORE_100,
  );

  const evidence = [
    `Detected source root: ${profile.sourceRoot}.`,
    `Source file count under root: ${profile.sourceFiles.length}.`,
    `Root-level source files: ${profile.rootLevelSourceFiles.length} (${rootLevelRatio}%).`,
    `Directory count under source root: ${profile.directories.length}.`,
    `Maximum source depth: ${profile.maxDepth}.`,
  ];

  if (profile.roleDirectories.length === 0 && profile.featureDirectories.length === 0) {
    evidence.push("No clear role or feature directories were detected.");
  }

  evidence.push(
    `Example flat files: ${profile.rootLevelSourceFiles.slice(0, RULE_SCORE_12).join(", ")}.`,
  );

  return evidence;
}

function inferSourceRoot(sourceFiles: string[]): string {
  for (const candidate of SOURCE_ROOT_CANDIDATES) {
    const prefix = `${candidate}/`;
    const count = sourceFiles.filter((filePath) => filePath.startsWith(prefix)).length;

    if (count >= 3) {
      return candidate;
    }
  }

  const firstSegments = new Map<string, number>();

  for (const filePath of sourceFiles) {
    const firstSegment = filePath.split("/")[0];

    if (!firstSegment) {
      continue;
    }

    firstSegments.set(firstSegment, (firstSegments.get(firstSegment) ?? 0) + 1);
  }

  return (
    [...firstSegments.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ??
    "project-root"
  );
}

function isLowSignalSourceFile(filePath: string): boolean {
  const baseName = basename(filePath);

  return LOW_SIGNAL_ROOT_FILES.has(baseName);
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

function dirname(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return "";
  }

  return normalizedPath.slice(0, index);
}

function basename(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return normalizedPath;
  }

  return normalizedPath.slice(index + 1);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
