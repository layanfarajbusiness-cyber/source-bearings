import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const KEBAB_CASE_TEXT = "kebab-case";
const PASCALCASE_TEXT = "PascalCase";
const LOWERCASE_TEXT = "lowercase";
const RULE_SCORE_16 = 16;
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

type FileNamingProfile = {
  sourceFiles: string[];
  styleCounts: Record<FileNameStyle, number>;
  mixedDirectories: MixedDirectorySignal[];
  inconsistentFiles: FileNameSignal[];
  dominantStyle: FileNameStyle;
};

type FileNameStyle =
  | "kebab-case"
  | "camelCase"
  | "PascalCase"
  | "snake_case"
  | "lowercase"
  | "mixed"
  | "unknown";

type FileNameSignal = {
  filePath: string;
  directory: string;
  baseName: string;
  style: FileNameStyle;
  expectedStyle: FileNameStyle;
};

type MixedDirectorySignal = {
  directory: string;
  files: FileNameSignal[];
  styles: FileNameStyle[];
};

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx|js|jsx|mjs|cjs)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const LOW_SIGNAL_FILE_NAMES = new Set([
  "index",
  "main",
  "app",
  "route",
  "layout",
  "page",
  "loading",
  "error",
  "not-found",
  "middleware",
  "instrumentation",
  "vite-env",
  "env",
  "global",
  "setupTests",
  "setup-tests",
]);

const TYPE_DECLARATION_RE = /\.d\.ts$/i;

const COMPONENT_DIRECTORY_RE =
  /(^|\/)(components|ui|views|screens|layouts|widgets|pages|app)\//i;

const UTILITY_DIRECTORY_RE =
  /(^|\/)(utils|lib|helpers|services|repositories|hooks|state|stores|schemas|types|domain|models|features)\//i;

export const a011InconsistentFileNaming: QualityRule = {
  id: "A-011",
  name: "Inconsistent file naming",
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
    const profile = buildFileNamingProfile(allPaths);

    if (!shouldReportInconsistentNaming(profile)) {
      return [];
    }

    const firstSignal =
      profile.inconsistentFiles[0] ??
      profile.mixedDirectories[0]?.files[0];

    return [
      createFinding({
        ruleId: a011InconsistentFileNaming.id,
        ruleName: a011InconsistentFileNaming.name,
        category: a011InconsistentFileNaming.category,
        severity: a011InconsistentFileNaming.defaultSeverity,
        confidence: inferConfidence(profile),
        maturity: a011InconsistentFileNaming.maturity,
        filePath: firstSignal?.filePath ?? profile.sourceFiles[0] ?? "project-root",
        startLine: 1,
        startColumn: 1,
        title: "File naming style is inconsistent",
        problem:
          "The project appears to mix multiple file naming styles across source files or inside the same folder.",
        evidence: buildEvidence(profile),
        whyItMatters: a011InconsistentFileNaming.docs.whyItMatters,
        recommendation:
          "Choose a project convention and apply it consistently. A practical default is kebab-case for most files and PascalCase only for React component files when that is the team convention.",
        impactAreas: ["maintainability", "developer-experience", "consistency"],
        dedupeKey: [
          a011InconsistentFileNaming.id,
          profile.dominantStyle,
          stableHash(profile.inconsistentFiles.map((file) => file.filePath).join("|")),
        ].join(":"),
        relatedFiles: profile.inconsistentFiles
          .map((file) => file.filePath)
          .slice(0, RULE_SCORE_16),
        tags: ["structure", "naming", "files", "consistency"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Consistent file naming lowers search friction and makes folder structure predictable. Mixed naming styles make imports, navigation, and code review harder than necessary.",
    goodPattern:
      "The project uses one clear convention, such as kebab-case for files and optionally PascalCase for component files if that convention is applied consistently.",
    badPattern:
      "The same folder mixes files such as UserCard.tsx, user-card.tsx, userService.ts, user_service.ts, and userUtils.ts without a clear rule.",
  },
};

export default a011InconsistentFileNaming;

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
      .filter((filePath) => SOURCE_FILE_RE.test(filePath))
      .filter((filePath) => !TEST_FILE_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath))
      .filter((filePath) => !TYPE_DECLARATION_RE.test(filePath))
      .filter((filePath) => !isLowSignalFile(filePath)),
  );
}

function buildFileNamingProfile(allPaths: string[]): FileNamingProfile {
  const fileSignals = allPaths.map((filePath) => {
    const baseName = basenameWithoutExtension(filePath);
    const directory = dirname(filePath);
    const style = classifyFileNameStyle(baseName);
    const expectedStyle = inferExpectedStyleForFile(filePath);

    return {
      filePath,
      directory,
      baseName,
      style,
      expectedStyle,
    };
  });

  const styleCounts = createStyleCounts();

  for (const signal of fileSignals) {
    styleCounts[signal.style] += 1;
  }

  const dominantStyle = inferDominantStyle(styleCounts);

  const inconsistentFiles = fileSignals.filter((signal) => {
    if (signal.style === "unknown") {
      return false;
    }

    if (signal.expectedStyle !== "unknown") {
      return signal.style !== signal.expectedStyle;
    }

    return signal.style !== dominantStyle;
  });

  const mixedDirectories = findMixedDirectories(fileSignals);

  return {
    sourceFiles: allPaths,
    styleCounts,
    mixedDirectories,
    inconsistentFiles,
    dominantStyle,
  };
}

function shouldReportInconsistentNaming(profile: FileNamingProfile): boolean {
  if (profile.sourceFiles.length < 8) {
    return false;
  }

  const usedStyles = Object.entries(profile.styleCounts)
    .filter(([style, count]) => style !== "unknown" && count >= 2)
    .map(([style]) => style as FileNameStyle);

  if (usedStyles.length >= 3 && profile.inconsistentFiles.length >= 4) {
    return true;
  }

  if (profile.mixedDirectories.length >= 2) {
    return true;
  }

  if (profile.inconsistentFiles.length >= 8) {
    return true;
  }

  return false;
}

function inferConfidence(profile: FileNamingProfile): "confirmed" | "likely" | "possible" {
  const usedStyles = Object.entries(profile.styleCounts)
    .filter(([style, count]) => style !== "unknown" && count >= 2)
    .length;

  if (profile.mixedDirectories.length >= 3 || usedStyles >= 4) {
    return "confirmed";
  }

  if (profile.inconsistentFiles.length >= 6 || profile.mixedDirectories.length >= 1) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(profile: FileNamingProfile): string[] {
  const evidence = [
    `Source file count checked: ${profile.sourceFiles.length}.`,
    `Dominant naming style: ${profile.dominantStyle}.`,
    `Style counts: ${formatStyleCounts(profile.styleCounts)}.`,
  ];

  if (profile.mixedDirectories.length > 0) {
    evidence.push(
      `Mixed naming styles were found in ${profile.mixedDirectories.length} directorie(s).`,
    );

    for (const directory of profile.mixedDirectories.slice(0, 4)) {
      evidence.push(
        `${directory.directory || "project-root"} mixes ${directory.styles.join(", ")}: ${directory.files
          .map((file) => file.baseName)
          .slice(0, 6)
          .join(", ")}.`,
      );
    }
  }

  if (profile.inconsistentFiles.length > 0) {
    evidence.push(
      `Example inconsistent file(s): ${profile.inconsistentFiles
        .map((file) => `${file.filePath} (${file.style})`)
        .slice(0, 10)
        .join(", ")}.`,
    );
  }

  return evidence;
}

function findMixedDirectories(signals: FileNameSignal[]): MixedDirectorySignal[] {
  const byDirectory = new Map<string, FileNameSignal[]>();

  for (const signal of signals) {
    const existing = byDirectory.get(signal.directory) ?? [];
    existing.push(signal);
    byDirectory.set(signal.directory, existing);
  }

  return [...byDirectory.entries()]
    .map(([directory, files]) => {
      const meaningfulFiles = files.filter((file) => file.style !== "unknown");
      const styles = uniqueSorted(meaningfulFiles.map((file) => file.style));

      return {
        directory,
        files: meaningfulFiles,
        styles,
      };
    })
    .filter((directory) => {
      if (directory.files.length < 4) {
        return false;
      }

      if (directory.styles.length < 2) {
        return false;
      }

      const styleCounts = createStyleCounts();

      for (const file of directory.files) {
        styleCounts[file.style] += 1;
      }

      return Object.values(styleCounts).filter((count) => count >= 2).length >= 2;
    })
    .sort((left, right) => right.files.length - left.files.length);
}

function inferExpectedStyleForFile(filePath: string): FileNameStyle {
  const normalizedPath = normalizePath(filePath);
  const baseName = basenameWithoutExtension(normalizedPath);

  if (COMPONENT_DIRECTORY_RE.test(normalizedPath) && /^[A-Z]/.test(baseName)) {
    return PASCALCASE_TEXT;
  }

  if (UTILITY_DIRECTORY_RE.test(normalizedPath)) {
    return KEBAB_CASE_TEXT;
  }

  return "unknown";
}

function classifyFileNameStyle(baseName: string): FileNameStyle {
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(baseName)) {
    return baseName.includes("-") ? KEBAB_CASE_TEXT : LOWERCASE_TEXT;
  }

  if (/^[a-z][a-zA-Z0-9]*$/.test(baseName)) {
    return /[A-Z]/.test(baseName) ? "camelCase" : LOWERCASE_TEXT;
  }

  if (/^[A-Z][a-zA-Z0-9]*$/.test(baseName)) {
    return PASCALCASE_TEXT;
  }

  if (/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(baseName)) {
    return "snake_case";
  }

  if (/[A-Z]/.test(baseName) && /[-_]/.test(baseName)) {
    return "mixed";
  }

  return "unknown";
}

function inferDominantStyle(styleCounts: Record<FileNameStyle, number>): FileNameStyle {
  return (
    (Object.entries(styleCounts) as Array<[FileNameStyle, number]>)
      .filter(([style]) => style !== "unknown")
      .sort((left, right) => right[1] - left[1])[0]?.[0] ?? "unknown"
  );
}

function formatStyleCounts(styleCounts: Record<FileNameStyle, number>): string {
  return (Object.entries(styleCounts) as Array<[FileNameStyle, number]>)
    .filter(([, count]) => count > 0)
    .map(([style, count]) => `${style}: ${count}`)
    .join(", ");
}

function createStyleCounts(): Record<FileNameStyle, number> {
  return {
    [KEBAB_CASE_TEXT]: 0,
    camelCase: 0,
    PascalCase: 0,
    snake_case: 0,
    lowercase: 0,
    mixed: 0,
    unknown: 0,
  };
}

function isLowSignalFile(filePath: string): boolean {
  return LOW_SIGNAL_FILE_NAMES.has(basenameWithoutExtension(filePath));
}

function basenameWithoutExtension(filePath: string): string {
  const base = basename(filePath);

  return base
    .replace(/\.(test|spec|e2e|integration)\.(ts|tsx|js|jsx|mjs|cjs)$/i, "")
    .replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, "");
}

function basename(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return normalizedPath;
  }

  return normalizedPath.slice(index + 1);
}

function dirname(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return "";
  }

  return normalizedPath.slice(0, index);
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

function uniqueSorted<T extends string>(values: T[]): T[] {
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
