import fs from "node:fs";
import path from "node:path";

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
  rootPath?: string;
  options?: {
    filePath?: string;
  };
};

const GITIGNORE_RE = /(^|\/)\.gitignore$/i;
const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;
const LOCKFILE_RE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;
const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const RISKY_PROJECT_OUTPUT_RE =
  /(^|\/)(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|\.env|\.env\.local|\.DS_Store)$/i;

export const a002MissingGitignore: QualityRule = {
  id: "A-002",
  name: "Missing .gitignore",
  category: "structure",
  defaultImpact: "low",
  defaultScope: "project",
  defaultSeverity: "info",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: ["unknown", "json"],
    roles: ["configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);

    const hasGitignore =
      hasRootGitignore(parsedFiles, classifiedFiles) || hasRootGitignoreOnDisk(context);

    if (hasGitignore) {
      return [];
    }

      const projectRootSignal =
        findRootPackageJsonPath(parsedFiles, classifiedFiles) ??
        findRootLockfilePath(parsedFiles, classifiedFiles) ??
        (hasExplicitScanRoot(context) ? undefined : "project-root");

      if (!projectRootSignal) {
        return [];
      }

    const riskyTrackedSignals = findRiskyOutputSignals(parsedFiles, classifiedFiles);

    return [
      createFinding({
        ruleId: a002MissingGitignore.id,
        ruleName: a002MissingGitignore.name,
        category: a002MissingGitignore.category,
        severity: a002MissingGitignore.defaultSeverity,
        impact: a002MissingGitignore.defaultImpact,
        scope: a002MissingGitignore.defaultScope,
        riskSource: "rule-default",
        riskReasons: [
          "A missing .gitignore is repository hygiene unless tracked sensitive or dangerous generated output is proven.",
        ],
        confidence: a002MissingGitignore.defaultConfidence,
        maturity: a002MissingGitignore.maturity,
        filePath: projectRootSignal,
        startLine: 1,
        startColumn: 1,
        title: "Project is missing a root .gitignore",
        problem:
          "No root .gitignore file was found. This increases the chance of committing generated folders, local caches, environment files, logs, and machine-specific files.",
        evidence: buildEvidence({
          projectRootSignal,
          riskyTrackedSignals,
        }),
        whyItMatters: a002MissingGitignore.docs.whyItMatters,
        recommendation:
          "Add a root .gitignore that excludes dependency folders, build outputs, caches, logs, local environment files, editor folders, and OS-specific files.",
        impactAreas: ["maintainability", "developer-experience", "repository-hygiene"],
        dedupeKey: [
          a002MissingGitignore.id,
          projectRootSignal,
          "missing-root-gitignore",
        ].join(":"),
        relatedFiles: riskyTrackedSignals,
        tags: ["structure", "gitignore", "repository-hygiene", "configuration"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "A missing .gitignore makes the repository noisy and risky to work with. Generated files, local caches, logs, and environment files can accidentally enter version control and make reviews, diffs, and onboarding harder.",
    goodPattern:
      "The repository root contains a .gitignore that excludes node_modules, build outputs, framework caches, logs, local env files, editor folders, and OS artifacts.",
    badPattern:
      "The project has no root .gitignore, so generated or local-only files may be committed by mistake.",
  },
};

export default a002MissingGitignore;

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

function hasRootGitignore(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): boolean {
  return [
    ...parsedFiles.map(getFilePath).filter(isString),
    ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
  ].some((filePath) => normalizePath(filePath) === ".gitignore");
}

function hasRootGitignoreOnDisk(context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const rootPath = typeof value.rootPath === "string" ? value.rootPath : undefined;

  if (!rootPath) {
    return false;
  }

  try {
    return fs.existsSync(path.join(rootPath, ".gitignore"));
  } catch {
    return false;
  }
}

function findRootPackageJsonPath(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string | undefined {
  return [
    ...parsedFiles.map(getFilePath).filter(isString),
    ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
  ].find((filePath) => PACKAGE_JSON_RE.test(normalizePath(filePath)));
}

function findRootLockfilePath(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string | undefined {
  return [
    ...parsedFiles.map(getFilePath).filter(isString),
    ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
  ].find((filePath) => LOCKFILE_RE.test(normalizePath(filePath)));
}

function findRiskyOutputSignals(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string[] {
  return uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => RISKY_PROJECT_OUTPUT_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  ).slice(0, 12);
}

function buildEvidence(input: {
  projectRootSignal: string;
  riskyTrackedSignals: string[];
}): string[] {
  const evidence = [
    "No .gitignore file was found at the repository root.",
    `Project root signal: ${input.projectRootSignal}.`,
  ];

  if (input.riskyTrackedSignals.length > 0) {
    evidence.push(
      `Potentially local/generated paths appear in scanned files: ${input.riskyTrackedSignals.join(", ")}.`,
    );
  }

  return evidence;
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

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function hasExplicitScanRoot(context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const rootPath = typeof value.rootPath === "string" ? normalizePath(value.rootPath) : "";

  return rootPath.length > 0 && rootPath !== "." && rootPath !== "repo";
}
