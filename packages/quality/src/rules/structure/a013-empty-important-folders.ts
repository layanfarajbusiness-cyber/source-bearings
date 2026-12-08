import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_33 = 33;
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

type ImportantFolderSignal = {
  folderPath: string;
  folderName: string;
  kind:
    | "feature-folder"
    | "component-folder"
    | "service-folder"
    | "state-folder"
    | "test-folder"
    | "docs-folder"
    | "api-folder"
    | "domain-folder"
    | "unknown";
  markerFiles: string[];
  usefulFiles: string[];
  evidence: string;
};

const IMPORTANT_FOLDER_PATTERNS: Array<{
  kind: ImportantFolderSignal["kind"];
  pattern: RegExp;
  minimumUsefulFiles: number;
}> = [
  {
    kind: "feature-folder",
    pattern: /(^|\/)(features|modules|domains)\/[^/]+$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "component-folder",
    pattern: /(^|\/)(components|ui|widgets|layouts|screens|views)$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "service-folder",
    pattern: /(^|\/)(services|service|actions|use-cases|usecases)$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "state-folder",
    pattern: /(^|\/)(state|stores|contexts|providers)$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "test-folder",
    pattern: /(^|\/)(__tests__|tests|test|e2e|integration|spec)$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "docs-folder",
    pattern: /(^|\/)(docs|documentation)$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "api-folder",
    pattern: /(^|\/)(api|routes|route-handlers)$/i,
    minimumUsefulFiles: 1,
  },
  {
    kind: "domain-folder",
    pattern: /(^|\/)(domain|models|entities|schemas)$/i,
    minimumUsefulFiles: 1,
  },
];

const MARKER_FILE_RE =
  /(^|\/)(\.gitkeep|\.keep|\.placeholder|placeholder\.txt|readme\.md)$/i;

const USEFUL_FILE_RE =
  /\.(ts|tsx|js|jsx|mjs|cjs|json|md|mdx|css|scss|yml|yaml)$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const LOW_SIGNAL_FILES_RE =
  /(^|\/)(\.gitkeep|\.keep|\.placeholder|placeholder\.txt|readme\.md)$/i;

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

export const a013EmptyImportantFolders: QualityRule = {
  id: "A-013",
  name: "Empty important folders",
  category: "structure",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["unknown", "markdown", "typescript", "javascript"],
    roles: ["configuration", "documentation"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const allPaths = getAllFilePaths(parsedFiles, classifiedFiles);
    const signals = findEmptyImportantFolderSignals(allPaths);

    if (signals.length === 0) {
      return [];
    }

    const primarySignal = signals[0];

    if (!primarySignal) {
      return [];
    }

    const packageJsonPath = findPackageJsonPath(allPaths);

    return [
      createFinding({
        ruleId: a013EmptyImportantFolders.id,
        ruleName: a013EmptyImportantFolders.name,
        category: a013EmptyImportantFolders.category,
        severity: a013EmptyImportantFolders.defaultSeverity,
        confidence: inferConfidence(signals),
        maturity: a013EmptyImportantFolders.maturity,
        filePath: primarySignal.markerFiles[0] ?? packageJsonPath ?? primarySignal.folderPath,
        startLine: 1,
        startColumn: 1,
        title: "Important folder appears empty or placeholder-only",
        problem:
          "One or more important project folders appear to exist without useful implementation, documentation, or test files.",
        evidence: buildEvidence(signals),
        whyItMatters: a013EmptyImportantFolders.docs.whyItMatters,
        recommendation:
          "Either add the intended files to the folder or remove the folder until it is needed. Keep only folders that communicate real project structure, ownership, or active work.",
        impactAreas: ["maintainability", "developer-experience", "architecture"],
        dedupeKey: [
          a013EmptyImportantFolders.id,
          stableHash(signals.map((signal) => signal.folderPath).join("|")),
        ].join(":"),
        relatedFiles: uniqueSorted(signals.flatMap((signal) => signal.markerFiles)).slice(0, RULE_SCORE_20),
        tags: ["structure", "empty-folder", "architecture", "repository-hygiene"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Placeholder-only folders make the project look more complete than it is. They create false architecture signals and make future contributors guess whether a feature, test area, or service boundary is real or planned.",
    goodPattern:
      "Important folders contain useful source, test, documentation, or configuration files that explain or implement their purpose.",
    badPattern:
      "Folders such as features, services, components, tests, state, api, or docs exist only with .gitkeep, placeholder files, or no useful content.",
  },
};

export default a013EmptyImportantFolders;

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

function findEmptyImportantFolderSignals(allPaths: string[]): ImportantFolderSignal[] {
  const directories = collectDirectories(allPaths);
  const signals: ImportantFolderSignal[] = [];

  for (const folderPath of directories) {
    const folderPattern = IMPORTANT_FOLDER_PATTERNS.find((candidate) =>
      candidate.pattern.test(folderPath),
    );

    if (!folderPattern) {
      continue;
    }

    const directFiles = getDirectFilesInFolder(allPaths, folderPath);
    const nestedFiles = getNestedFilesInFolder(allPaths, folderPath);

    const markerFiles = directFiles.filter((filePath) => MARKER_FILE_RE.test(filePath));
    const usefulFiles = nestedFiles
      .filter((filePath) => USEFUL_FILE_RE.test(filePath))
      .filter((filePath) => !LOW_SIGNAL_FILES_RE.test(filePath));

    if (usefulFiles.length >= folderPattern.minimumUsefulFiles) {
      continue;
    }

    if (directFiles.length === 0 && nestedFiles.length === 0) {
      signals.push({
        folderPath,
        folderName: basename(folderPath),
        kind: folderPattern.kind,
        markerFiles: [],
        usefulFiles: [],
        evidence: `Folder "${folderPath}" appears to have no useful files.`,
      });
      continue;
    }

    if (markerFiles.length > 0 && usefulFiles.length === 0) {
      signals.push({
        folderPath,
        folderName: basename(folderPath),
        kind: folderPattern.kind,
        markerFiles,
        usefulFiles,
        evidence: `Folder "${folderPath}" appears to contain only marker/placeholder file(s).`,
      });
    }
  }

  return reduceSignals(signals).sort((left, right) =>
    left.folderPath.localeCompare(right.folderPath),
  );
}

function collectDirectories(allPaths: string[]): string[] {
  const directories = new Set<string>();

  for (const filePath of allPaths) {
    let current = dirname(filePath);

    while (current.length > 0) {
      directories.add(current);
      current = dirname(current);
    }
  }

  return [...directories].sort((left, right) => left.localeCompare(right));
}

function getDirectFilesInFolder(allPaths: string[], folderPath: string): string[] {
  const prefix = `${folderPath}/`;

  return allPaths.filter((filePath) => {
    if (!filePath.startsWith(prefix)) {
      return false;
    }

    const relativePath = filePath.slice(prefix.length);

    return relativePath.length > 0 && !relativePath.includes("/");
  });
}

function getNestedFilesInFolder(allPaths: string[], folderPath: string): string[] {
  const prefix = `${folderPath}/`;

  return allPaths.filter((filePath) => filePath.startsWith(prefix));
}

function buildEvidence(signals: ImportantFolderSignal[]): string[] {
  const evidence = [
    `${signals.length} important folder(s) appear empty or placeholder-only.`,
  ];

  for (const signal of signals.slice(0, 10)) {
    evidence.push(`${signal.evidence} Type: ${signal.kind}.`);

    if (signal.markerFiles.length > 0) {
      evidence.push(`Marker file(s): ${signal.markerFiles.join(", ")}.`);
    }
  }

  return evidence;
}

function inferConfidence(
  signals: ImportantFolderSignal[],
): "confirmed" | "likely" | "possible" {
  if (signals.some((signal) => signal.markerFiles.length > 0)) {
    return "confirmed";
  }

  if (signals.length >= 2) {
    return "likely";
  }

  return "possible";
}

function findPackageJsonPath(allPaths: string[]): string | undefined {
  return allPaths.find((filePath) => PACKAGE_JSON_RE.test(filePath));
}

function reduceSignals(signals: ImportantFolderSignal[]): ImportantFolderSignal[] {
  const seen = new Set<string>();
  const reduced: ImportantFolderSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.folderPath}:${signal.kind}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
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
