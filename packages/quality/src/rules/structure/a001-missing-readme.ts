import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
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

type ReadmeCandidate = {
  filePath: string;
  source?: string;
  isRootReadme: boolean;
  isPackageReadme: boolean;
};

const README_FILE_RE = /(^|\/)readme(?:\.[a-z0-9_-]+)?\.md$/i;
const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;
const ROOT_README_RE = /^readme(?:\.[a-z0-9_-]+)?\.md$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

export const a001MissingReadme: QualityRule = {
  id: "A-001",
  name: "Missing README",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: ["markdown", "json", "unknown"],
    roles: ["documentation", "configuration"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): Finding[] {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);

    const candidates = findReadmeCandidates(parsedFiles, classifiedFiles);
    const hasRootReadme = candidates.some((candidate) => candidate.isRootReadme);

    if (hasRootReadme) {
      return [];
    }

    const packageJsonPath = findRootPackageJsonPath(parsedFiles, classifiedFiles);
    
      if (!packageJsonPath && hasExplicitScanRoot(context)) {
        return [];
      }

      const existingReadmes = candidates.map((candidate) => candidate.filePath);

    return [
      createFinding({
        ruleId: a001MissingReadme.id,
        ruleName: a001MissingReadme.name,
        category: a001MissingReadme.category,
        severity: a001MissingReadme.defaultSeverity,
        confidence: a001MissingReadme.defaultConfidence,
        maturity: a001MissingReadme.maturity,
        filePath: packageJsonPath ?? "README.md",
        startLine: 1,
        startColumn: 1,
        title: "Project is missing a root README",
        problem:
          "No root README.md file was found for this project. A project can still run without it, but it is harder for a maintainer or vibe coder to understand how to install, run, test, and safely change the code.",
        evidence: buildEvidence({
          packageJsonPath,
          existingReadmes,
        }),
        whyItMatters: a001MissingReadme.docs.whyItMatters,
        recommendation:
          "Add a root README.md that explains what the project does, how to install dependencies, how to run it locally, how to test/build it, which environment variables are required, and where the main source folders live.",
        impactAreas: ["maintainability", "developer-experience", "onboarding"],
        dedupeKey: buildDedupeKey({
          ruleId: a001MissingReadme.id,
          packageJsonPath,
        }),
        relatedFiles: existingReadmes,
        tags: ["structure", "documentation", "readme", "onboarding"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "A README is the first operational map of the project. Without it, future changes depend on guessing commands, setup steps, folder purpose, environment assumptions, and testing expectations.",
    goodPattern:
      "The root of the repository contains README.md with purpose, setup, commands, environment variables, architecture notes, and contribution/testing guidance.",
    badPattern:
      "The repository has no root README, or only nested/generated package READMEs that do not explain how to work with the actual project.",
  },
};

export default a001MissingReadme;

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

function findReadmeCandidates(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): ReadmeCandidate[] {
  const byPath = new Map<string, ReadmeCandidate>();

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);

    if (!filePath || !isReadmeFile(filePath)) {
      continue;
    }

    byPath.set(normalizePath(filePath), {
      filePath,
      source: getSource(file),
      isRootReadme: isRootReadme(filePath),
      isPackageReadme: isPackageReadme(filePath),
    });
  }

  for (const file of classifiedFiles) {
    const filePath = getClassifiedFilePath(file);

    if (!filePath || !isReadmeFile(filePath)) {
      continue;
    }

    const normalizedPath = normalizePath(filePath);

    if (byPath.has(normalizedPath)) {
      continue;
    }

    byPath.set(normalizedPath, {
      filePath,
      isRootReadme: isRootReadme(filePath),
      isPackageReadme: isPackageReadme(filePath),
    });
  }

  return [...byPath.values()].sort((left, right) =>
    left.filePath.localeCompare(right.filePath),
  );
}

function findRootPackageJsonPath(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string | undefined {
  const parsedPackageJson = parsedFiles
    .map(getFilePath)
    .filter((filePath): filePath is string => Boolean(filePath))
    .find((filePath) => PACKAGE_JSON_RE.test(normalizePath(filePath)));

  if (parsedPackageJson) {
    return parsedPackageJson;
  }

  return classifiedFiles
    .map(getClassifiedFilePath)
    .filter((filePath): filePath is string => Boolean(filePath))
    .find((filePath) => PACKAGE_JSON_RE.test(normalizePath(filePath)));
}

function buildEvidence(input: {
  packageJsonPath?: string;
  existingReadmes: string[];
}): string[] {
  const evidence = ["No README.md was found at the repository root."];

  if (input.packageJsonPath) {
    evidence.push(`Project root signal found through ${input.packageJsonPath}.`);
  }

  if (input.existingReadmes.length > 0) {
    evidence.push(
      `Nested README file(s) exist, but not at the root: ${input.existingReadmes
        .slice(0, 6)
        .join(", ")}.`,
    );
  } else {
    evidence.push("No README file was found in the scanned project files.");
  }

  return evidence;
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

function isReadmeFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return README_FILE_RE.test(normalizedPath) && !GENERATED_OR_VENDOR_RE.test(normalizedPath);
}

function isRootReadme(filePath: string): boolean {
  return ROOT_README_RE.test(normalizePath(filePath));
}

function isPackageReadme(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return README_FILE_RE.test(normalizedPath) && normalizedPath.split("/").length > 1;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function buildDedupeKey(input: {
  ruleId: string;
  packageJsonPath?: string;
}): string {
  return [
    input.ruleId,
    input.packageJsonPath ?? "project-root",
    "missing-root-readme",
  ].join(":");
}

function hasExplicitScanRoot(context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const rootPath = typeof value.rootPath === "string" ? normalizePath(value.rootPath) : "";

  return rootPath.length > 0 && rootPath !== "." && rootPath !== "repo";
}
