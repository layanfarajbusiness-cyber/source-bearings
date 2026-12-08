export type IgnorePatternInput =
  | string
  | {
      pattern?: string | RegExp;
      source?: string;
      negated?: boolean;
      enabled?: boolean;
    };

export type NormalizedIgnorePattern = {
  pattern: string;
  rawPattern: string;
  source: string;
  negated: boolean;
  enabled: boolean;
};

export type IgnoreMatch = {
  ignored: boolean;
  path: string;
  filePath: string;
  matchedPattern?: NormalizedIgnorePattern;
  matchedPatterns: NormalizedIgnorePattern[];
  reason: string;
};

export type IgnoreMatcher = {
  patterns: NormalizedIgnorePattern[];
  isIgnored: (filePath: string) => boolean;
  match: (filePath: string) => IgnoreMatch;
  matchMany: (filePaths: string[]) => IgnoreMatch[];
};

export type CreateIgnoreMatcherOptions = {
  patterns?: IgnorePatternInput[];
  rootPath?: string;
  caseSensitive?: boolean;
  includeDefaultIgnores?: boolean;
  matchBasename?: boolean;
};

export const DEFAULT_IGNORE_PATTERNS = [
  "node_modules/**",
  ".git/**",
  ".next/**",
  "dist/**",
  "build/**",
  "coverage/**",
];

export function normalizeIgnorePath(filePath: unknown): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

export function normalizeIgnorePattern(
  input: IgnorePatternInput,
  source = "inline",
): NormalizedIgnorePattern {
  const raw =
    typeof input === "string"
      ? input
      : input.pattern instanceof RegExp
        ? input.pattern.source
        : String(input.pattern ?? "");

  const rawPattern = raw.trim();
  const trimmed = rawPattern.replace(/\\/g, "/").trim();
  const isComment = trimmed.startsWith("#");
  const isBlank = trimmed.length === 0;
  const negated = !isComment && trimmed.startsWith("!");
  const withoutBang = negated ? trimmed.slice(1).trim() : trimmed;

  const explicitEnabled =
    typeof input === "object" && input !== null && typeof input.enabled === "boolean"
      ? input.enabled
      : undefined;

  return {
    pattern: normalizeIgnorePath(withoutBang),
    rawPattern,
    source:
      typeof input === "object" && input !== null && typeof input.source === "string"
        ? input.source
        : source,
    negated:
      typeof input === "object" && input !== null && typeof input.negated === "boolean"
        ? input.negated
        : negated,
    enabled: explicitEnabled ?? (!isBlank && !isComment),
  };
}

export function createIgnorePattern(
  input: IgnorePatternInput,
): NormalizedIgnorePattern {
  return normalizeIgnorePattern(input);
}

export function createIgnoreResult(input: Partial<IgnoreMatch> = {}): IgnoreMatch {
  const path = normalizeIgnorePath(input.path ?? "");
  const matchedPatterns = Array.isArray(input.matchedPatterns)
    ? input.matchedPatterns
    : input.matchedPattern
      ? [input.matchedPattern]
      : [];

  const matchedPattern = input.matchedPattern ?? matchedPatterns.at(-1);

  return {
    ignored: Boolean(input.ignored ?? false),
    path,
    filePath: path,
    matchedPattern,
    matchedPatterns,
    reason:
      typeof input.reason === "string" && input.reason.length > 0
        ? input.reason
        : matchedPattern
          ? `Matched ignore pattern ${matchedPattern.rawPattern || matchedPattern.pattern}`
          : "Path is not ignored.",
  };
}

export function normalizeIgnoreMatcherInput(
  input: CreateIgnoreMatcherOptions | IgnorePatternInput[] = {},
): Omit<Required<CreateIgnoreMatcherOptions>, "patterns"> & {
  patterns: NormalizedIgnorePattern[];
} {
  const objectInput = Array.isArray(input) ? { patterns: input } : input;

  return {
    patterns: normalizeIgnorePatterns(
      Array.isArray(objectInput.patterns) ? objectInput.patterns : [],
    ),
    rootPath: normalizeIgnorePath(objectInput.rootPath ?? ""),
    caseSensitive: Boolean(objectInput.caseSensitive ?? true),
    includeDefaultIgnores: Boolean(objectInput.includeDefaultIgnores ?? false),
    matchBasename: Boolean(objectInput.matchBasename ?? true),
  };
}

export function normalizeIgnorePatterns(
  patterns: IgnorePatternInput[] = [],
  source = "inline",
): NormalizedIgnorePattern[] {
  return patterns.map((pattern) => normalizeIgnorePattern(pattern, source));
}

export function createIgnoreMatcher(
  input: CreateIgnoreMatcherOptions | IgnorePatternInput[] = {},
  legacyOptions: Omit<CreateIgnoreMatcherOptions, "patterns"> = {},
): IgnoreMatcher {
  const normalizedInput = normalizeIgnoreMatcherInput(
    Array.isArray(input)
      ? { ...legacyOptions, patterns: input }
      : { ...legacyOptions, ...input },
  );

  const sourcePatterns = normalizedInput.includeDefaultIgnores
    ? [
        ...normalizeIgnorePatterns(DEFAULT_IGNORE_PATTERNS, "default"),
        ...normalizedInput.patterns,
      ]
    : normalizedInput.patterns;

  const patterns = sourcePatterns;
  const enabledPatterns = patterns.filter((pattern) => pattern.enabled);

  function match(filePath: string): IgnoreMatch {
    const path = normalizeIgnorePath(filePath);
    const comparablePath = normalizedInput.caseSensitive ? path : path.toLowerCase();

    const matchedPatterns: NormalizedIgnorePattern[] = [];
    let ignored = false;
    let matchedPattern: NormalizedIgnorePattern | undefined;

    for (const pattern of enabledPatterns) {
      const comparablePattern = normalizedInput.caseSensitive
        ? pattern.pattern
        : pattern.pattern.toLowerCase();

      if (matchesIgnorePattern(comparablePath, comparablePattern, normalizedInput.matchBasename)) {
        matchedPatterns.push(pattern);
        matchedPattern = pattern;
        ignored = !pattern.negated;
      }
    }

    return createIgnoreResult({
      ignored,
      path,
      matchedPattern,
      matchedPatterns,
      reason: matchedPattern
        ? matchedPattern.negated
          ? `Unignored by pattern ${matchedPattern.rawPattern || matchedPattern.pattern}`
          : `Ignored by pattern ${matchedPattern.rawPattern || matchedPattern.pattern}`
        : "Path is not ignored.",
    });
  }

  return {
    patterns,
    isIgnored: (filePath: string) => match(filePath).ignored,
    match,
    matchMany: (filePaths: string[]) => [...filePaths].map((filePath) => match(filePath)),
  };
}

export function createIgnoreMatcherFromPatterns(
  patterns: IgnorePatternInput[] = [],
  options: Omit<CreateIgnoreMatcherOptions, "patterns"> = {},
): IgnoreMatcher {
  return createIgnoreMatcher({ ...options, patterns });
}

export function isIgnoredPath(
  filePath: string,
  patterns: IgnorePatternInput[] = [],
  options: Omit<CreateIgnoreMatcherOptions, "patterns"> = {},
): boolean {
  return createIgnoreMatcherFromPatterns(patterns, options).isIgnored(filePath);
}

export function hasIgnoreMatch(result: unknown): boolean {
  return Boolean(
    result &&
      typeof result === "object" &&
      "ignored" in result &&
      (result as { ignored?: unknown }).ignored === true,
  );
}

export type IgnoreMatcherSummary = {
  totalPatterns: number;
  enabledPatterns: number;
  disabledPatterns: number;
  negatedPatterns: number;
  checkedPaths: number;
  ignoredPaths: number;
  notIgnoredPaths: number;
  totalResults: number;
  ignoredResults: number;
  includedResults: number;
};

export function getIgnoreMatcherSummary(
  matcher: IgnoreMatcher,
  results: IgnoreMatch[] = [],
): IgnoreMatcherSummary {
  const patterns = matcher.patterns ?? [];
  const enabled = patterns.filter((pattern) => pattern.enabled);
  const disabled = patterns.filter((pattern) => !pattern.enabled);
  const negated = patterns.filter((pattern) => pattern.negated);

  return {
    totalPatterns: patterns.length,
    enabledPatterns: enabled.length,
    disabledPatterns: disabled.length,
    negatedPatterns: negated.length,
    checkedPaths: results.length,
    ignoredPaths: results.filter((result) => result.ignored).length,
    notIgnoredPaths: results.filter((result) => !result.ignored).length,

    // Backward-compatible aliases.
    totalResults: results.length,
    ignoredResults: results.filter((result) => result.ignored).length,
    includedResults: results.filter((result) => !result.ignored).length,
  };
}

export function parseIgnoreFileContent(
  source: string,
  patternSource = "ignore-file",
): NormalizedIgnorePattern[] {
  return String(source ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => normalizeIgnorePattern(line, patternSource))
    .filter((pattern) => pattern.enabled);
}

export function mergeIgnorePatterns(
  ...patternGroups: IgnorePatternInput[][]
): NormalizedIgnorePattern[] {
  return normalizeIgnorePatterns(patternGroups.flat());
}

export function filterIgnoredPaths(
  filePaths: string[],
  matcher: IgnoreMatcher,
): string[] {
  return [...filePaths].filter((filePath) => !matcher.isIgnored(filePath));
}

export function shouldIgnorePath(
  filePath: string,
  patterns: IgnorePatternInput[] = [],
): boolean {
  return isIgnoredPath(filePath, patterns);
}


function matchesIgnorePattern(
  filePath: string,
  pattern: string,
  matchBasename: boolean,
): boolean {
  if (!pattern) return false;

  const normalizedPattern = normalizeIgnorePath(pattern);

  if (!normalizedPattern.includes("*")) {
    if (filePath === normalizedPattern) return true;

    if (
      normalizedPattern.endsWith("/") &&
      filePath.startsWith(normalizedPattern)
    ) {
      return true;
    }

    return false;
  }

  const targets =
    matchBasename && !normalizedPattern.includes("/")
      ? [filePath.split("/").at(-1) ?? filePath]
      : [filePath];

  const regex = globToRegExp(normalizedPattern);
  return targets.some((target) => regex.test(target));
}

function globToRegExp(pattern: string): RegExp {
  let regex = "^";
  let index = 0;

  while (index < pattern.length) {
    const char = pattern[index];
    const next = pattern[index + 1];

    if (char === "*" && next === "*") {
      const after = pattern[index + 2];

      if (after === "/") {
        regex += "(?:.*/)?";
        index += 3;
        continue;
      }

      regex += ".*";
      index += 2;
      continue;
    }

    if (char === "*") {
      regex += "[^/]*";
      index += 1;
      continue;
    }

    if (char == "{") {
      const close = pattern.indexOf("}", index);
      if (close !== -1) {
        const parts = pattern
          .slice(index + 1, close)
          .split(",")
          .map((part) => escapeRegExp(part.trim()))
          .join("|");
        regex += `(?:${parts})`;
        index = close + 1;
        continue;
      }
    }

    regex += escapeRegExp(char);
    index += 1;
  }

  regex += "$";
  return new RegExp(regex);
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
}
