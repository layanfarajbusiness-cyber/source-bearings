import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const TYPESCRIPT_OUTPUT_TEXT = "typescript-output";
const FRAMEWORK_OUTPUT_TEXT = "framework-output";
const TSBUILDINFO_TEXT = "*.tsbuildinfo";
const CACHE_OUTPUT_TEXT = "cache-output";
const PACKAGE_JSON_TEXT = "package.json";
const COVERAGE_TEXT = "coverage";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const DIRECTORY_OUTPUT = "directory-output";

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

type GitignoreFile = {
  filePath: string;
  source: string;
  ignoredPatterns: string[];
};

type PackageJsonLike = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
};

type BuildOutputSignal = {
  path: string;
  outputName: string;
  kind:
    | "directory-output"
    | "framework-output"
    | "coverage-output"
    | "typescript-output"
    | "bundle-output"
    | "cache-output"
    | "unknown";
  evidence: string;
};

const GITIGNORE_RE = /(^|\/)\.gitignore$/i;
const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|vendor|__generated__|generated)\//i;

const BUILD_OUTPUT_PATTERNS: Array<{
  outputName: string;
  kind: BuildOutputSignal["kind"];
  patterns: RegExp[];
  recommendedIgnore: string;
  evidence: string;
}> = [
  {
    outputName: "dist",
    kind: DIRECTORY_OUTPUT,
    patterns: [/^dist\//, /\/dist\//],
    recommendedIgnore: "dist/",
    evidence: "dist output directory appears in scanned files.",
  },
  {
    outputName: "build",
    kind: DIRECTORY_OUTPUT,
    patterns: [/^build\//, /\/build\//],
    recommendedIgnore: "build/",
    evidence: "build output directory appears in scanned files.",
  },
  {
    outputName: ".next",
    kind: FRAMEWORK_OUTPUT_TEXT,
    patterns: [/^\.next\//, /\/\.next\//],
    recommendedIgnore: ".next/",
    evidence: "Next.js .next output directory appears in scanned files.",
  },
  {
    outputName: "out",
    kind: FRAMEWORK_OUTPUT_TEXT,
    patterns: [/^out\//, /\/out\//],
    recommendedIgnore: "out/",
    evidence: "Static export output directory appears in scanned files.",
  },
  {
    outputName: ".turbo",
    kind: CACHE_OUTPUT_TEXT,
    patterns: [/^\.turbo\//, /\/\.turbo\//],
    recommendedIgnore: ".turbo/",
    evidence: "Turbo cache/output directory appears in scanned files.",
  },
  {
    outputName: ".cache",
    kind: CACHE_OUTPUT_TEXT,
    patterns: [/^\.cache\//, /\/\.cache\//],
    recommendedIgnore: ".cache/",
    evidence: "Cache directory appears in scanned files.",
  },
  {
    outputName: COVERAGE_TEXT,
    kind: "coverage-output",
    patterns: [/^coverage\//, /\/coverage\//],
    recommendedIgnore: "coverage/",
    evidence: "Coverage output directory appears in scanned files.",
  },
  {
    outputName: ".vite",
    kind: CACHE_OUTPUT_TEXT,
    patterns: [/^\.vite\//, /\/\.vite\//],
    recommendedIgnore: ".vite/",
    evidence: "Vite cache/output directory appears in scanned files.",
  },
  {
    outputName: "tsconfig.tsbuildinfo",
    kind: TYPESCRIPT_OUTPUT_TEXT,
    patterns: [/^tsconfig\.tsbuildinfo$/, /\/tsconfig\.tsbuildinfo$/],
    recommendedIgnore: TSBUILDINFO_TEXT,
    evidence: "TypeScript incremental build info appears in scanned files.",
  },
  {
    outputName: TSBUILDINFO_TEXT,
    kind: TYPESCRIPT_OUTPUT_TEXT,
    patterns: [/\.tsbuildinfo$/],
    recommendedIgnore: TSBUILDINFO_TEXT,
    evidence: "TypeScript build info file appears in scanned files.",
  },
  {
    outputName: "storybook-static",
    kind: "bundle-output",
    patterns: [/^storybook-static\//, /\/storybook-static\//],
    recommendedIgnore: "storybook-static/",
    evidence: "Storybook static build output appears in scanned files.",
  },
];

const BUILD_SCRIPT_OUTPUT_RE =
  /\b(?:next\s+build|vite\s+build|tsc\b|tsup\b|rollup\b|webpack\b|astro\s+build|nuxt\s+build|react-scripts\s+build|storybook\s+build|vitest\s+run\s+--coverage|jest\s+--coverage)\b/;

const COMMON_OUTPUT_FROM_DEPENDENCY: Array<{
  dependencies: string[];
  outputs: string[];
}> = [
  {
    dependencies: ["next"],
    outputs: [".next", "out"],
  },
  {
    dependencies: ["vite", "vitest"],
    outputs: ["dist", ".vite", COVERAGE_TEXT],
  },
  {
    dependencies: ["typescript"],
    outputs: [TSBUILDINFO_TEXT, "dist"],
  },
  {
    dependencies: ["tsup", "rollup", "webpack", "esbuild"],
    outputs: ["dist", "build"],
  },
  {
    dependencies: ["@storybook/react", "@storybook/nextjs", "storybook"],
    outputs: ["storybook-static"],
  },
  {
    dependencies: ["jest", "vitest", "@vitest/coverage-v8", "@vitest/coverage-istanbul"],
    outputs: [COVERAGE_TEXT],
  },
];

export const a008BuildOutputNotIgnored: QualityRule = {
  id: "A-008",
  name: "Build output not ignored",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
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

    const gitignore = findRootGitignore(parsedFiles);
    const packageJson = findRootPackageJson(parsedFiles);
    const allFilePaths = getAllFilePaths(parsedFiles, classifiedFiles);

    if (!gitignore) {
      return [];
    }

    const outputSignals = findBuildOutputSignals({
      allFilePaths,
      packageJson: packageJson?.packageJson,
    });

    if (outputSignals.length === 0) {
      return [];
    }

    const notIgnoredSignals = outputSignals.filter(
      (signal) => !isOutputIgnored(signal.outputName, gitignore.ignoredPatterns),
    );

    if (notIgnoredSignals.length === 0) {
      return [];
    }

    const firstSignal = notIgnoredSignals[0];

    return [
      createFinding({
        ruleId: a008BuildOutputNotIgnored.id,
        ruleName: a008BuildOutputNotIgnored.name,
        category: a008BuildOutputNotIgnored.category,
        severity: a008BuildOutputNotIgnored.defaultSeverity,
        confidence: inferConfidence(notIgnoredSignals, packageJson?.packageJson),
        maturity: a008BuildOutputNotIgnored.maturity,
        filePath: gitignore.filePath,
        startLine: 1,
        startColumn: 1,
        title: "Build output is not ignored",
        problem:
          "The project has build/cache/test output signals, but the root .gitignore does not ignore all expected output paths.",
        evidence: buildEvidence({
          signals: notIgnoredSignals,
          gitignore,
          packageJsonPath: packageJson?.filePath,
        }),
        whyItMatters: a008BuildOutputNotIgnored.docs.whyItMatters,
        recommendation:
          "Update .gitignore to exclude generated build outputs and caches such as dist/, build/, .next/, out/, coverage/, .turbo/, .cache/, .vite/, storybook-static/, and *.tsbuildinfo as applicable.",
        impactAreas: ["repository-hygiene", "maintainability", "developer-experience"],
        dedupeKey: [
          a008BuildOutputNotIgnored.id,
          gitignore.filePath,
          stableHash(notIgnoredSignals.map((signal) => signal.outputName).sort().join("|")),
        ].join(":"),
        relatedFiles: uniqueSorted([
          ...notIgnoredSignals.map((signal) => signal.path),
          packageJson?.filePath,
        ].filter(isString)),
        tags: ["structure", "gitignore", "build-output", "repository-hygiene"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Build outputs, caches, and coverage reports are generated artifacts. If they are not ignored, they create noisy diffs, slow reviews, and make the repository harder to maintain.",
    goodPattern:
      "The root .gitignore excludes generated outputs such as dist/, build/, .next/, out/, coverage/, .turbo/, .cache/, .vite/, storybook-static/, and *.tsbuildinfo.",
    badPattern:
      "The project generates or contains build output paths, but .gitignore does not exclude them.",
  },
};

export default a008BuildOutputNotIgnored;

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

function findRootGitignore(parsedFiles: MinimalParsedFile[]): GitignoreFile | undefined {
  const gitignoreFile = parsedFiles.find((file) => {
    const filePath = getFilePath(file);

    return Boolean(filePath && normalizePath(filePath) === ".gitignore");
  });

  if (!gitignoreFile) {
    return undefined;
  }

  const source = getSource(gitignoreFile) ?? "";

  return {
    filePath: getFilePath(gitignoreFile) ?? ".gitignore",
    source,
    ignoredPatterns: parseGitignorePatterns(source),
  };
}

function findRootPackageJson(
  parsedFiles: MinimalParsedFile[],
): { filePath: string; packageJson: PackageJsonLike } | undefined {
  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || normalizePath(filePath) !== PACKAGE_JSON_TEXT) {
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

function findBuildOutputSignals(input: {
  allFilePaths: string[];
  packageJson?: PackageJsonLike;
}): BuildOutputSignal[] {
  const signals: BuildOutputSignal[] = [];

  for (const filePath of input.allFilePaths) {
    for (const output of BUILD_OUTPUT_PATTERNS) {
      if (!output.patterns.some((pattern) => pattern.test(filePath))) {
        continue;
      }

      signals.push({
        path: filePath,
        outputName: output.outputName,
        kind: output.kind,
        evidence: output.evidence,
      });
    }
  }

  if (input.packageJson) {
    const scriptOutputSignals = inferOutputSignalsFromPackageJson(input.packageJson);

    signals.push(...scriptOutputSignals);
  }

  return reduceSignals(signals);
}

function inferOutputSignalsFromPackageJson(packageJson: PackageJsonLike): BuildOutputSignal[] {
  const signals: BuildOutputSignal[] = [];
  const scripts = Object.values(getScripts(packageJson));
  const dependencies = getAllDependencies(packageJson);

  if (scripts.some((script) => BUILD_SCRIPT_OUTPUT_RE.test(script))) {
    signals.push({
      path: PACKAGE_JSON_TEXT,
      outputName: "dist",
      kind: DIRECTORY_OUTPUT,
      evidence: "package.json build/test scripts suggest generated output directories.",
    });
  }

  for (const mapping of COMMON_OUTPUT_FROM_DEPENDENCY) {
    const hasDependency = mapping.dependencies.some((dependency) =>
      Object.prototype.hasOwnProperty.call(dependencies, dependency),
    );

    if (!hasDependency) {
      continue;
    }

    for (const outputName of mapping.outputs) {
      const outputPattern = BUILD_OUTPUT_PATTERNS.find(
        (pattern) => pattern.outputName === outputName,
      );

      signals.push({
        path: PACKAGE_JSON_TEXT,
        outputName,
        kind: outputPattern?.kind ?? "unknown",
        evidence: `Dependency profile suggests generated output "${outputName}".`,
      });
    }
  }

  return signals;
}

function isOutputIgnored(outputName: string, ignoredPatterns: string[]): boolean {
  const candidates = getIgnoreCandidates(outputName);

  return ignoredPatterns.some((pattern) => {
    const normalizedPattern = normalizeIgnorePattern(pattern);

    return candidates.some((candidate) => {
      const normalizedCandidate = normalizeIgnorePattern(candidate);

      return (
        normalizedPattern === normalizedCandidate ||
        normalizedPattern === `/${normalizedCandidate}` ||
        normalizedPattern === `${normalizedCandidate}/` ||
        normalizedPattern === `/${normalizedCandidate}/` ||
        isWildcardIgnoreMatch(normalizedPattern, normalizedCandidate)
      );
    });
  });
}

function getIgnoreCandidates(outputName: string): string[] {
  const output = outputName.replace(/\/$/, "");

  const configured = BUILD_OUTPUT_PATTERNS.find(
    (pattern) => pattern.outputName === outputName,
  );

  return uniqueSorted([
    output,
    `${output}/`,
    configured?.recommendedIgnore,
  ].filter(isString));
}

function isWildcardIgnoreMatch(pattern: string, candidate: string): boolean {
  if (pattern === TSBUILDINFO_TEXT && candidate.endsWith(".tsbuildinfo")) {
    return true;
  }

  if (pattern.includes("*")) {
    const regex = new RegExp(
      `^${pattern
        .split("*")
        .map(escapeRegExp)
        .join(".*")}$`,
    );

    return regex.test(candidate);
  }

  return false;
}

function parseGitignorePatterns(source: string): string[] {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !line.startsWith("#"))
    .filter((line) => !line.startsWith("!"));
}

function buildEvidence(input: {
  signals: BuildOutputSignal[];
  gitignore: GitignoreFile;
  packageJsonPath?: string;
}): string[] {
  const outputNames = uniqueSorted(input.signals.map((signal) => signal.outputName));
  const recommended = uniqueSorted(
    outputNames.map((outputName) => {
      const pattern = BUILD_OUTPUT_PATTERNS.find(
        (candidate) => candidate.outputName === outputName,
      );

      return pattern?.recommendedIgnore ?? outputName;
    }),
  );

  const evidence = [
    `.gitignore exists at ${input.gitignore.filePath}, but missing output ignore pattern(s): ${recommended.join(", ")}.`,
  ];

  if (input.packageJsonPath) {
    evidence.push(`Build/dependency signals were also checked from ${input.packageJsonPath}.`);
  }

  for (const signal of input.signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} Signal: ${signal.outputName} from ${signal.path}.`);
  }

  evidence.push(
    `Current .gitignore pattern count: ${input.gitignore.ignoredPatterns.length}.`,
  );

  return evidence;
}

function inferConfidence(
  signals: BuildOutputSignal[],
  packageJson: PackageJsonLike | undefined,
): "confirmed" | "likely" | "possible" {
  const fileBackedSignals = signals.filter((signal) => signal.path !== PACKAGE_JSON_TEXT);

  if (fileBackedSignals.length > 0) {
    return "confirmed";
  }

  if (packageJson && signals.length >= 2) {
    return "likely";
  }

  return "possible";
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

function getAllDependencies(packageJson: PackageJsonLike): Record<string, string> {
  return {
    ...safeDependencyRecord(packageJson.dependencies),
    ...safeDependencyRecord(packageJson.devDependencies),
  };
}

function safeDependencyRecord(value: unknown): Record<string, string> {
  return isStringRecord(value) ? value : {};
}

function reduceSignals(signals: BuildOutputSignal[]): BuildOutputSignal[] {
  const seen = new Set<string>();
  const reduced: BuildOutputSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.outputName}:${signal.path}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.sort((left, right) =>
    left.outputName.localeCompare(right.outputName),
  );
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

function normalizeIgnorePattern(pattern: string): string {
  return pattern
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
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

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
