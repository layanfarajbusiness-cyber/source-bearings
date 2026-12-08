import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_0_45 = 0.45;
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_25 = 25;
const RULE_SCORE_33 = 33;
const RULE_SCORE_35 = 35;
const RULE_SCORE_45 = 45;
const RULE_SCORE_60 = 60;
const RULE_SCORE_2500 = 2500;
const RULE_SCORE_4500 = 4500;
const RULE_SCORE_5381 = 5381;
const RULE_SCORE_6500 = 6500;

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

type DirectoryProfile = {
  directory: string;
  sourceFiles: string[];
  directSourceFiles: string[];
  childDirectories: string[];
  totalLines: number;
  directLines: number;
  maxFileLines: number;
  averageFileLines: number;
  roleSignals: string[];
};

type OversizedDirectorySignal = {
  directory: string;
  profile: DirectoryProfile;
  kind:
    | "too-many-files"
    | "too-many-direct-files"
    | "too-many-lines"
    | "mixed-responsibilities"
    | "large-flat-directory"
    | "unknown";
  evidence: string;
  weight: number;
};

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx|js|jsx|mjs|cjs)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const LOW_SIGNAL_FILE_RE =
  /(^|\/)(index|main|app|route|layout|page|loading|error|not-found|vite-env|env|global|setupTests|setup-tests)\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const ROLE_PATTERNS: Array<{
  role: string;
  pattern: RegExp;
}> = [
  {
    role: "ui",
    pattern: /(^|\/)(components|ui|views|screens|layouts|widgets)\/|([A-Z][A-Za-z0-9]*\.(tsx|jsx)$)/,
  },
  {
    role: "api",
    pattern: /(^|\/)(api|routes|route-handlers)\/|route\.(ts|js)$/,
  },
  {
    role: "service",
    pattern: /(^|\/)(services|service|actions|use-cases|usecases)\//,
  },
  {
    role: "data",
    pattern: /(^|\/)(repositories|repository|db|database|data|persistence)\//,
  },
  {
    role: "state",
    pattern: /(^|\/)(state|stores|contexts|providers|hooks)\//,
  },
  {
    role: "domain",
    pattern: /(^|\/)(domain|models|entities|schemas|types)\//,
  },
  {
    role: "utility",
    pattern: /(^|\/)(utils|utility|helpers|lib|shared)\//,
  },
];

const SOURCE_ROOT_CANDIDATES = ["src", "app", "packages", "apps"];

export const a012OversizedSourceDirectory: QualityRule = {
  id: "A-012",
  name: "Oversized source directory",
  category: "structure",
  defaultSeverity: "warning",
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
    const sourceFiles = getProductSourceFiles(allPaths);
    const profiles = buildDirectoryProfiles(sourceFiles, parsedFiles);
    const signals = findOversizedDirectorySignals(profiles);

    if (signals.length === 0) {
      return [];
    }

    const primarySignal = signals[0];

    if (!primarySignal) {
      return [];
    }

    return [
      createFinding({
        ruleId: a012OversizedSourceDirectory.id,
        ruleName: a012OversizedSourceDirectory.name,
        category: a012OversizedSourceDirectory.category,
        severity: a012OversizedSourceDirectory.defaultSeverity,
        confidence: inferConfidence(primarySignal, signals),
        maturity: a012OversizedSourceDirectory.maturity,
        filePath: primarySignal.profile.directSourceFiles[0] ?? primarySignal.profile.sourceFiles[0] ?? primarySignal.directory,
        startLine: 1,
        startColumn: 1,
        title: "Source directory appears oversized",
        problem:
          "One source directory contains too many files, too much code, or too many mixed responsibilities. This makes ownership, navigation, and safe changes harder.",
        evidence: buildEvidence(primarySignal, signals),
        whyItMatters: a012OversizedSourceDirectory.docs.whyItMatters,
        recommendation:
          "Split the oversized directory into smaller feature, domain, or role-based folders. Move shared utilities out of feature folders, separate UI from services/data access, and keep each directory focused on one reason to change.",
        impactAreas: ["architecture", "maintainability", "developer-experience"],
        dedupeKey: [
          a012OversizedSourceDirectory.id,
          primarySignal.directory,
          primarySignal.kind,
          stableHash(primarySignal.profile.sourceFiles.join("|")),
        ].join(":"),
        relatedFiles: primarySignal.profile.sourceFiles.slice(0, RULE_SCORE_20),
        tags: ["structure", "architecture", "directory-size", "maintainability"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Oversized directories hide responsibility boundaries. As more unrelated files accumulate in one place, developers spend more time searching, reviewing broad changes, and guessing where new code belongs.",
    goodPattern:
      "Large areas are split into focused feature, domain, or role folders with clear ownership and limited reasons to change.",
    badPattern:
      "A single source directory contains many UI, state, service, data, domain, and utility files together without a clear structure.",
  },
};

export default a012OversizedSourceDirectory;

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
    ].map(normalizePath),
  );
}

function getProductSourceFiles(allPaths: string[]): string[] {
  return allPaths
    .filter((filePath) => SOURCE_FILE_RE.test(filePath))
    .filter((filePath) => !TEST_FILE_RE.test(filePath))
    .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath))
    .filter((filePath) => !LOW_SIGNAL_FILE_RE.test(filePath))
    .sort((left, right) => left.localeCompare(right));
}

function buildDirectoryProfiles(
  sourceFiles: string[],
  parsedFiles: MinimalParsedFile[],
): DirectoryProfile[] {
  const directories = new Set<string>();

  for (const filePath of sourceFiles) {
    let current = dirname(filePath);

    while (current.length > 0) {
      directories.add(current);
      current = dirname(current);
    }
  }

  const profiles: DirectoryProfile[] = [];

  for (const directory of directories) {
    if (!isRelevantDirectory(directory)) {
      continue;
    }

    const prefix = `${directory}/`;
    const filesInDirectory = sourceFiles.filter((filePath) =>
      filePath.startsWith(prefix),
    );

    if (filesInDirectory.length === 0) {
      continue;
    }

    const directSourceFiles = filesInDirectory.filter((filePath) => {
      const relativePath = filePath.slice(prefix.length);

      return !relativePath.includes("/");
    });

    const childDirectories = uniqueSorted(
      filesInDirectory
        .map((filePath) => {
          const relativePath = filePath.slice(prefix.length);
          const child = relativePath.split("/")[0];

          return child ? `${directory}/${child}` : "";
        })
        .filter(Boolean)
        .filter((childDirectory) => childDirectory !== directory),
    );

    const lineCounts = filesInDirectory.map((filePath) =>
      getLineCountForFile(parsedFiles, filePath),
    );

    const directLineCounts = directSourceFiles.map((filePath) =>
      getLineCountForFile(parsedFiles, filePath),
    );

    profiles.push({
      directory,
      sourceFiles: filesInDirectory,
      directSourceFiles,
      childDirectories,
      totalLines: sum(lineCounts),
      directLines: sum(directLineCounts),
      maxFileLines: Math.max(0, ...lineCounts),
      averageFileLines: round(sum(lineCounts) / Math.max(1, lineCounts.length), 1),
      roleSignals: inferRoleSignals(filesInDirectory),
    });
  }

  return profiles.sort((left, right) => right.sourceFiles.length - left.sourceFiles.length);
}

function findOversizedDirectorySignals(
  profiles: DirectoryProfile[],
): OversizedDirectorySignal[] {
  const signals: OversizedDirectorySignal[] = [];

  for (const profile of profiles) {
    const directRatio =
      profile.directSourceFiles.length / Math.max(1, profile.sourceFiles.length);

    if (profile.sourceFiles.length >= RULE_SCORE_45 && profile.totalLines >= RULE_SCORE_2500) {
      signals.push({
        directory: profile.directory,
        profile,
        kind: "too-many-files",
        evidence: `Directory "${profile.directory}" contains ${profile.sourceFiles.length} source file(s).`,
        weight: 4,
      });
    }

    if (profile.directSourceFiles.length >= RULE_SCORE_18 && directRatio >= RULE_SCORE_0_45) {
      signals.push({
        directory: profile.directory,
        profile,
        kind: "too-many-direct-files",
        evidence: `Directory "${profile.directory}" contains ${profile.directSourceFiles.length} direct source file(s).`,
        weight: 3,
      });
    }

    if (profile.totalLines >= RULE_SCORE_4500 || profile.directLines >= RULE_SCORE_2500) {
      signals.push({
        directory: profile.directory,
        profile,
        kind: "too-many-lines",
        evidence: `Directory "${profile.directory}" contains about ${profile.totalLines} total line(s) of source code.`,
        weight: 3,
      });
    }

    if (
      profile.roleSignals.length >= 4 &&
      profile.sourceFiles.length >= RULE_SCORE_20 &&
      profile.childDirectories.length <= 5
    ) {
      signals.push({
        directory: profile.directory,
        profile,
        kind: "mixed-responsibilities",
        evidence: `Directory "${profile.directory}" mixes several responsibility types: ${profile.roleSignals.join(", ")}.`,
        weight: 3,
      });
    }

    if (
      profile.sourceFiles.length >= RULE_SCORE_25 &&
      profile.directSourceFiles.length >= RULE_SCORE_12 &&
      profile.childDirectories.length <= 3
    ) {
      signals.push({
        directory: profile.directory,
        profile,
        kind: "large-flat-directory",
        evidence: `Directory "${profile.directory}" is both large and relatively flat.`,
        weight: 3,
      });
    }
  }

  return reduceSignals(signals).sort((left, right) => {
    const weightCompare = right.weight - left.weight;

    if (weightCompare !== 0) {
      return weightCompare;
    }

    return right.profile.sourceFiles.length - left.profile.sourceFiles.length;
  });
}

function inferConfidence(
  primarySignal: OversizedDirectorySignal,
  allSignals: OversizedDirectorySignal[],
): "confirmed" | "likely" | "possible" {
  const sameDirectorySignals = allSignals.filter(
    (signal) => signal.directory === primarySignal.directory,
  );

  if (
    sameDirectorySignals.length >= 3 ||
    primarySignal.profile.sourceFiles.length >= RULE_SCORE_60 ||
    primarySignal.profile.totalLines >= RULE_SCORE_6500
  ) {
    return "confirmed";
  }

  if (
    sameDirectorySignals.length >= 2 ||
    primarySignal.profile.sourceFiles.length >= RULE_SCORE_35
  ) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  primarySignal: OversizedDirectorySignal,
  allSignals: OversizedDirectorySignal[],
): string[] {
  const profile = primarySignal.profile;
  const sameDirectorySignals = allSignals.filter(
    (signal) => signal.directory === primarySignal.directory,
  );

  const evidence = [
    primarySignal.evidence,
    `Total source files under directory: ${profile.sourceFiles.length}.`,
    `Direct source files in directory: ${profile.directSourceFiles.length}.`,
    `Child directory count: ${profile.childDirectories.length}.`,
    `Approximate total lines: ${profile.totalLines}.`,
    `Average file size: ${profile.averageFileLines} line(s).`,
  ];

  if (profile.roleSignals.length > 0) {
    evidence.push(`Responsibility signals: ${profile.roleSignals.join(", ")}.`);
  }

  for (const signal of sameDirectorySignals.slice(1, 5)) {
    evidence.push(signal.evidence);
  }

  evidence.push(
    `Example files: ${profile.sourceFiles.slice(0, RULE_SCORE_12).join(", ")}.`,
  );

  return evidence;
}

function isRelevantDirectory(directory: string): boolean {
  if (!directory || directory === ".") {
    return false;
  }

  if (SOURCE_ROOT_CANDIDATES.includes(directory)) {
    return true;
  }

  return SOURCE_ROOT_CANDIDATES.some((root) => directory.startsWith(`${root}/`));
}

function inferRoleSignals(files: string[]): string[] {
  const roles = new Set<string>();

  for (const filePath of files) {
    for (const role of ROLE_PATTERNS) {
      if (role.pattern.test(filePath)) {
        roles.add(role.role);
      }
    }
  }

  return [...roles].sort((left, right) => left.localeCompare(right));
}

function getLineCountForFile(
  parsedFiles: MinimalParsedFile[],
  filePath: string,
): number {
  const file = parsedFiles.find((candidate) => normalizePath(getFilePath(candidate) ?? "") === filePath);
  const source = file ? getSource(file) : undefined;

  if (!source) {
    return 0;
  }

  return source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").length;
}

function reduceSignals(signals: OversizedDirectorySignal[]): OversizedDirectorySignal[] {
  const seen = new Set<string>();
  const reduced: OversizedDirectorySignal[] = [];

  for (const signal of signals) {
    const key = `${signal.directory}:${signal.kind}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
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

function dirname(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return "";
  }

  return normalizedPath.slice(0, index);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;

  return Math.round(value * factor) / factor;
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
