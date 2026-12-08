import {
  cleanPatternList,
  evaluateIgnoreMatcher,
  evaluateOrderedPatterns,
  findMatchingPattern,
  isBinaryPath,
  isGeneratedSkipPath,
  isLockfilePath,
  isMinifiedPath,
  isPublicAssetPath,
  isTestSkipPath,
  matchesAnyPattern,
  normalizePath,
} from "./skip-path-matching";
const CUSTOM_IGNORE = "custom-ignore";
export {
  expandGlobBracePatterns,
  findMatchingPattern,
  getBasename,
  isAlwaysSkippedPath,
  isBuildOutputPath,
  isDependencyPath,
  isGeneratedPath,
  isGeneratedSkipPath,
  isHiddenToolingPath,
  isLockfilePath,
  isMinifiedOrSourceMapPath,
  isMinifiedPath,
  isPublicAssetPath,
  isSkippedByConfig,
  isSkippedByIgnore,
  isTestPath,
  isTestSkipPath,
  isBinaryPath,
  matchesAnyPattern,
  matchesGlobPattern,
  matchesPattern,
  normalizePath,
} from "./skip-path-matching";
import {
  ALWAYS_SKIP_RULES,
  BINARY_EXTENSIONS,
  GENERATED_PATTERNS,
  LOCKFILE_NAMES,
  PUBLIC_ASSET_EXTENSIONS,
  TEST_PATTERNS,
} from "./skip-path-patterns";
import type {
  IgnoreMatcher,
  IgnoreMatcherResult,
  NormalizedSkipPathInput,
  ShouldSkipPathInput,
  ShouldSkipPathOptions,
  ShouldSkipPathsInput,
  ShouldSkipPathsResult,
  SkipPathKind,
  SkipPathResult,
  SkipPathSummary,
} from "./skip-path.types";

export type {
  IgnoreMatcher,
  IgnoreMatcherResult,
  NormalizedSkipPathInput,
  ShouldSkipPathInput,
  ShouldSkipPathOptions,
  ShouldSkipPathsInput,
  ShouldSkipPathsResult,
  SkipPathDecision,
  SkipPathKind,
  SkipPathReason,
  SkipPathResult,
  SkipPathSummary,
} from "./skip-path.types";

export function shouldSkipPath(
  input: string | ShouldSkipPathInput,
  options: ShouldSkipPathOptions = {},
): SkipPathResult {
  return getSkipPathDecision(input, options);
}

export function getSkipPathDecision(
  input: string | ShouldSkipPathInput,
  options: ShouldSkipPathOptions = {},
): SkipPathResult {


  const mergedInput =
    typeof input === "string"
      ? { ...options, filePath: input }
      : { ...options, ...input };

  const normalizedInput = normalizeSkipPathInput(mergedInput);
  const filePath = normalizedInput.filePath;

  if (filePath.length === 0) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "invalid",
      reason: "empty file path",
    });
  }

  if (isLockfilePath(filePath)) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "lockfile",
      reason: "lockfile path",
    });
  }

  if (isMinifiedPath(filePath)) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "minified",
      reason: "minified or sourcemap path",
    });
  }

  if (isPublicAssetPath(filePath)) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "asset",
      reason: "public asset path",
    });
  }

  if (
    filePath === ".next/cache" ||
    filePath.indexOf(".next/cache/") === 0 ||
    filePath.indexOf("/.next/cache/") >= 0
  ) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "tooling",
      reason: "hidden tooling path",
      matchedPattern: ".next/cache/**",
    });
  }

  for (const rule of ALWAYS_SKIP_RULES) {
    const matchedPattern = findMatchingPattern(filePath, rule.patterns);
    if (matchedPattern) {
      return createSkipPathResult({
        filePath,
        skipped: true,
        kind: rule.kind,
        reason: rule.reason,
        matchedPattern,
      });
    }
  }

  if (normalizedInput.skipBinary && isBinaryPath(filePath)) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "binary",
      reason: "binary file path",
    });
  }

  if (
    normalizedInput.include.length > 0 &&
    !matchesAnyPattern(filePath, normalizedInput.include)
  ) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "not-included",
      reason: "path does not match include patterns",
    });
  }

  if (normalizedInput.skipGenerated && isGeneratedSkipPath(filePath)) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "generated",
      reason: "generated file path",
      matchedPattern: findMatchingPattern(filePath, GENERATED_PATTERNS),
    });
  }

  if (normalizedInput.skipTests && isTestSkipPath(filePath)) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "test",
      reason: "test file path",
      matchedPattern: findMatchingPattern(filePath, TEST_PATTERNS),
    });
  }

  const configMatch = evaluateOrderedPatterns(filePath, normalizedInput.exclude);
  if (configMatch.skipped) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: "config",
      reason: "excluded by quality config",
      matchedPattern: configMatch.matchedPattern,
    });
  }

  const ignoreMatch = evaluateOrderedPatterns(filePath, normalizedInput.ignore);
  if (ignoreMatch.skipped) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: CUSTOM_IGNORE,
      reason: "ignored by custom ignore pattern",
      matchedPattern: ignoreMatch.matchedPattern,
    });
  }

  const matcherResult = evaluateIgnoreMatcher(filePath, normalizedInput.ignoreMatcher);
  if (matcherResult.skipped) {
    return createSkipPathResult({
      filePath,
      skipped: true,
      kind: matcherResult.kind ?? CUSTOM_IGNORE,
      reason: matcherResult.reason ?? "ignored by ignore matcher",
      matchedPattern: matcherResult.matchedPattern,
    });
  }

  return createSkipPathResult({
    filePath,
    skipped: false,
    kind: "not-skipped",
    reason: "path is included",
  });
}

export function createSkipPathResult(input: {
  filePath: string;
  skipped: boolean;
  kind?: SkipPathKind;
  reason?: string;
  matchedPattern?: string;
  pattern?: string;
}): SkipPathResult {
  const filePath = normalizePath(input.filePath);
  const kind = input.kind ?? (input.skipped ? CUSTOM_IGNORE : "not-skipped");
  const matchedPattern = input.matchedPattern ?? input.pattern;

  return {
    filePath,
    normalizedPath: filePath,
    skipped: input.skipped,
    kind,
    reason: input.reason ?? kind,
    matchedPattern,
    pattern: matchedPattern,
  };
}

export function normalizeSkipPathInput(
  input: ShouldSkipPathInput,
): NormalizedSkipPathInput {
  const include = cleanPatternList([
    ...(input.include ?? []),
    ...(input.includePatterns ?? []),
  ]);

  const exclude = cleanPatternList([
    ...(input.exclude ?? []),
    ...(input.excluded ?? []),
    ...(input.excludePatterns ?? []),
  ]);

  const ignore = cleanPatternList([
    ...(input.ignore ?? []),
    ...(input.ignorePatterns ?? []),
    ...(input.customIgnorePatterns ?? []),
    ...(input.additionalIgnorePatterns ?? []),
  ]);

  const includeGenerated = input.includeGenerated ?? (input.skipGenerated === false);
  const includeTests = input.includeTests ?? input.skipTests !== true;
  const includeBinary = input.includeBinary ?? (input.skipBinary === false);

  return {
    ...input,
    filePath: normalizePath(input.filePath, input.rootPath),
    include,
    exclude,
    ignore,
    includeGenerated,
    includeTests,
    includeBinary,
    skipGenerated: input.skipGenerated ?? !includeGenerated,
    skipTests: input.skipTests ?? !includeTests,
    skipBinary: input.skipBinary ?? !includeBinary,
  };
}

export function shouldSkipPaths(input: ShouldSkipPathsInput): ShouldSkipPathsResult {
  const results = input.filePaths.map((filePath) => {
    const nextInput: ShouldSkipPathInput = {
      rootPath: input.rootPath,
      include: input.include,
      includePatterns: input.includePatterns,
      exclude: input.exclude,
      excluded: input.excluded,
      excludePatterns: input.excludePatterns,
      ignore: input.ignore,
      ignorePatterns: input.ignorePatterns,
      customIgnorePatterns: input.customIgnorePatterns,
      additionalIgnorePatterns: input.additionalIgnorePatterns,
      includeGenerated: input.includeGenerated,
      skipGenerated: input.skipGenerated,
      includeTests: input.includeTests,
      skipTests: input.skipTests,
      includeBinary: input.includeBinary,
      skipBinary: input.skipBinary,
      ignoreMatcher: input.ignoreMatcher,
      filePath,
    };

    return shouldSkipPath(nextInput);
  });

  const skipped = results.filter((result) => result.skipped);
  const included = results.filter((result) => !result.skipped);

  return {
    results,
    skippedPaths: skipped.map((result) => result.filePath),
    includedPaths: included.map((result) => result.filePath),
    skipped,
    included,
    summary: getSkipPathSummary(results),
  };
}

export function getSkipPathSummary(results: SkipPathResult[]): SkipPathSummary {
  const byKind: Record<string, number> = {};
  const byReason: Record<string, number> = {};

  for (const result of results) {
    byKind[result.kind] = (byKind[result.kind] ?? 0) + 1;
    byReason[result.reason] = (byReason[result.reason] ?? 0) + 1;
  }

  const skippedPaths = results.filter((result) => result.skipped).length;
  const includedPaths = results.length - skippedPaths;

  return {
    totalPaths: results.length,
    skippedPaths,
    includedPaths,
    byKind,
    byReason,
  };
}

export function summarizeSkipPathResults(results: SkipPathResult[]): SkipPathSummary {
  return getSkipPathSummary(results);
}




