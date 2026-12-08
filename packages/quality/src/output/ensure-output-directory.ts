export type OutputDirectoryStatus =
  | "ready"
  | "created"
  | "missing"
  | "invalid-path"
  | "blocked"
  | "not-directory"
  | "unknown";

export type OutputDirectoryKind =
  | "report"
  | "json"
  | "html"
  | "markdown"
  | "debug"
  | "cache"
  | "temporary"
  | "unknown";

export type EnsureOutputDirectoryOptions = {
  rootPath?: string;
  defaultOutputDir?: string;
  createIfMissing?: boolean;
  allowAbsolutePath?: boolean;
  allowOutsideRoot?: boolean;
  blockedPatterns?: RegExp[];
  kind?: OutputDirectoryKind;
  existingPaths?: string[];
  directoryPaths?: string[];
};

export type EnsureOutputDirectoryResult = {
  status: OutputDirectoryStatus;
  outputDirectory: string;
  absoluteLikePath: string;
  kind: OutputDirectoryKind;
  created: boolean;
  exists: boolean;
  isDirectory: boolean;
  warnings: string[];
  explanation: string;
};

const DEFAULT_OUTPUT_DIR = ".procli/quality";

const DEFAULT_BLOCKED_PATTERNS = [
  /(^|\/)\.\.(\/|$)/,
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)dist(\/|$)/i,
  /(^|\/)build(\/|$)/i,
];

export function ensureOutputDirectory(
  outputDirectory?: string,
  options: EnsureOutputDirectoryOptions = {},
): EnsureOutputDirectoryResult {
  const kind = options.kind ?? "unknown";
  const normalizedRoot = normalizePath(options.rootPath ?? "");
  const requestedOutputDirectory = normalizePath(
    outputDirectory ?? options.defaultOutputDir ?? DEFAULT_OUTPUT_DIR,
  );

  if (!requestedOutputDirectory) {
    return buildResult({
      status: "invalid-path",
      outputDirectory: "",
      absoluteLikePath: "",
      kind,
      created: false,
      exists: false,
      isDirectory: false,
      warnings: ["Output directory path is empty."],
      explanation: "Output directory could not be prepared because the path is empty.",
    });
  }

  if (!options.allowAbsolutePath && isAbsolutePath(requestedOutputDirectory)) {
    return buildResult({
      status: "blocked",
      outputDirectory: requestedOutputDirectory,
      absoluteLikePath: requestedOutputDirectory,
      kind,
      created: false,
      exists: false,
      isDirectory: false,
      warnings: ["Absolute output paths are disabled by default."],
      explanation:
        "Output directory was blocked because absolute paths are not allowed unless explicitly enabled.",
    });
  }

  const outputPath = normalizePathAgainstRoot(requestedOutputDirectory, normalizedRoot);
  const absoluteLikePath = normalizedRoot
    ? joinPaths(normalizedRoot, outputPath)
    : outputPath;

  if (!options.allowOutsideRoot && isPathOutsideRoot(requestedOutputDirectory)) {
    return buildResult({
      status: "blocked",
      outputDirectory: outputPath,
      absoluteLikePath,
      kind,
      created: false,
      exists: false,
      isDirectory: false,
      warnings: ["Output directory points outside the project root."],
      explanation:
        "Output directory was blocked because paths outside the project root are not allowed by default.",
    });
  }

  const blockedPattern = findBlockedPattern(outputPath, options.blockedPatterns);

  if (blockedPattern) {
    return buildResult({
      status: "blocked",
      outputDirectory: outputPath,
      absoluteLikePath,
      kind,
      created: false,
      exists: false,
      isDirectory: false,
      warnings: [`Output directory matched blocked pattern: ${blockedPattern.source}.`],
      explanation:
        "Output directory was blocked because it matches a protected or generated path pattern.",
    });
  }

  const existingPaths = normalizePathSet(options.existingPaths ?? []);
  const directoryPaths = normalizePathSet(options.directoryPaths ?? []);
  const exists = existingPaths.size === 0 ? true : existingPaths.has(outputPath);
  const isDirectory =
    directoryPaths.size === 0 ? exists : directoryPaths.has(outputPath);

  if (exists && !isDirectory) {
    return buildResult({
      status: "not-directory",
      outputDirectory: outputPath,
      absoluteLikePath,
      kind,
      created: false,
      exists: true,
      isDirectory: false,
      warnings: ["Output path exists but is not marked as a directory."],
      explanation:
        "Output directory could not be prepared because the path exists as a non-directory file.",
    });
  }

  if (exists && isDirectory) {
    return buildResult({
      status: "ready",
      outputDirectory: outputPath,
      absoluteLikePath,
      kind,
      created: false,
      exists: true,
      isDirectory: true,
      warnings: [],
      explanation: "Output directory already exists and is ready.",
    });
  }

  if (options.createIfMissing === false) {
    return buildResult({
      status: "missing",
      outputDirectory: outputPath,
      absoluteLikePath,
      kind,
      created: false,
      exists: false,
      isDirectory: false,
      warnings: ["Output directory does not exist and createIfMissing is disabled."],
      explanation:
        "Output directory is missing. Enable directory creation or create it before writing reports.",
    });
  }

  return buildResult({
    status: "created",
    outputDirectory: outputPath,
    absoluteLikePath,
    kind,
    created: true,
    exists: true,
    isDirectory: true,
    warnings: [],
    explanation: "Output directory is safe and should be created before writing output.",
  });
}

export function ensureReportOutputDirectory(
  outputDirectory?: string,
  options: EnsureOutputDirectoryOptions = {},
): EnsureOutputDirectoryResult {
  return ensureOutputDirectory(outputDirectory, {
    ...options,
    kind: "report",
    defaultOutputDir: options.defaultOutputDir ?? DEFAULT_OUTPUT_DIR,
  });
}

export function ensureDebugOutputDirectory(
  outputDirectory?: string,
  options: EnsureOutputDirectoryOptions = {},
): EnsureOutputDirectoryResult {
  return ensureOutputDirectory(outputDirectory, {
    ...options,
    kind: "debug",
    defaultOutputDir: options.defaultOutputDir ?? ".procli/quality/debug",
  });
}

export function ensureCacheOutputDirectory(
  outputDirectory?: string,
  options: EnsureOutputDirectoryOptions = {},
): EnsureOutputDirectoryResult {
  return ensureOutputDirectory(outputDirectory, {
    ...options,
    kind: "cache",
    defaultOutputDir: options.defaultOutputDir ?? ".procli/cache/quality",
  });
}

export function getOutputDirectoryOrThrow(
  outputDirectory?: string,
  options: EnsureOutputDirectoryOptions = {},
): string {
  const result = ensureOutputDirectory(outputDirectory, options);

  if (result.status === "ready" || result.status === "created") {
    return result.outputDirectory;
  }

  throw new Error(result.explanation);
}

export function buildOutputFilePath(input: {
  outputDirectory: string;
  fileName: string;
  rootPath?: string;
}): string {
  const outputDirectory = normalizePath(input.outputDirectory);
  const fileName = normalizeOutputFileName(input.fileName);

  if (!outputDirectory) {
    return fileName;
  }

  const joined = joinPaths(outputDirectory, fileName);

  if (!input.rootPath) {
    return joined;
  }

  return joinPaths(normalizePath(input.rootPath), joined);
}

export function normalizeOutputFileName(fileName: string): string {
  const normalized = normalizePath(fileName)
    .split("/")
    .filter(Boolean)
    .join("-")
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "quality-report.txt";
}

export function isOutputDirectoryReady(
  result: EnsureOutputDirectoryResult,
): boolean {
  return result.status === "ready" || result.status === "created";
}

function buildResult(input: EnsureOutputDirectoryResult): EnsureOutputDirectoryResult {
  return {
    ...input,
    outputDirectory: normalizePath(input.outputDirectory),
    absoluteLikePath: normalizePath(input.absoluteLikePath),
    warnings: uniqueSorted(input.warnings),
  };
}

function findBlockedPattern(
  filePath: string,
  extraPatterns: RegExp[] = [],
): RegExp | undefined {
  const patterns = [...DEFAULT_BLOCKED_PATTERNS, ...extraPatterns];

  return patterns.find((pattern) => pattern.test(filePath));
}

function normalizePathAgainstRoot(filePath: string, rootPath: string): string {
  const normalizedPath = normalizePath(filePath);
  const normalizedRoot = normalizePath(rootPath).replace(/\/+$/, "");

  if (!normalizedRoot) {
    return normalizedPath.replace(/^\.\//, "");
  }

  if (normalizedPath === normalizedRoot) {
    return "";
  }

  if (normalizedPath.startsWith(`${normalizedRoot}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1);
  }

  return normalizedPath.replace(/^\.\//, "");
}

function normalizePathSet(filePaths: string[]): Set<string> {
  return new Set(filePaths.map(normalizePath).filter(Boolean));
}

function isAbsolutePath(filePath: string): boolean {
  return /^([A-Za-z]:\/|\/)/.test(normalizePath(filePath));
}

function isPathOutsideRoot(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return (
    normalizedPath === ".." ||
    normalizedPath.startsWith("../") ||
    normalizedPath.includes("/../")
  );
}

function joinPaths(left: string, right: string): string {
  const parts = `${left}/${right}`.split("/");
  const stack: string[] = [];

  for (const part of parts) {
    if (!part || part === ".") {
      continue;
    }

    if (part === "..") {
      stack.pop();
      continue;
    }

    stack.push(part);
  }

  return stack.join("/");
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}