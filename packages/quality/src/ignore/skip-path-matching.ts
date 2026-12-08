import type {
  IgnoreMatcher,
  IgnoreMatcherResult,
  SkipPathKind,
} from "./skip-path.types";
import {
  ALWAYS_SKIP_RULES,
  BINARY_EXTENSIONS,
  GENERATED_PATTERNS,
  LOCKFILE_NAMES,
  PUBLIC_ASSET_EXTENSIONS,
  TEST_PATTERNS,
} from "./skip-path-patterns";
const IGNORED_BY_IGNORE_MATCHER = "ignored by ignore matcher";

export function expandGlobBracePatterns(patterns: string[]): string[] {
  const expanded: string[] = [];

  for (const pattern of patterns) {
    const match = pattern.match(/^(.*)\{([^{}]+)\}(.*)$/);

    if (!match) {
      expanded.push(pattern);
      continue;
    }

    const [, prefix, body, suffix] = match;
    const parts = body
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    if (parts.length === 0) {
      expanded.push(pattern);
      continue;
    }

    for (const part of parts) {
      expanded.push(...expandGlobBracePatterns([`${prefix}${part}${suffix}`]));
    }
  }

  return Array.from(new Set(expanded));
}

function escapeRegex(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
}

function globToRegExp(pattern: string): RegExp {
  let source = "^";

  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    const next = pattern[index + 1];

    if (char === "*" && next === "*") {
      const afterNext = pattern[index + 2];

      if (afterNext === "/") {
        source += "(?:.*/)?";
        index += 2;
      } else {
        source += ".*";
        index += 1;
      }

      continue;
    }

    if (char === "*") {
      source += "[^/]*";
      continue;
    }

    if (char === "?") {
      source += "[^/]";
      continue;
    }

    source += escapeRegex(char);
  }

  source += "$";
  return new RegExp(source);
}

export function matchesGlobPattern(filePath: string, pattern: string): boolean {
  const normalizedPath = normalizePath(filePath);

  const normalizedPattern = normalizePath(pattern);

  if (!normalizedPattern) return false;

  if (normalizedPattern === normalizedPath) return true;

  if (!normalizedPattern.includes("*") && !normalizedPattern.includes("?")) {
    if (normalizedPattern.endsWith("/")) {
      return normalizedPath.startsWith(normalizedPattern);
    }

    return normalizedPath === normalizedPattern;
  }

  return globToRegExp(normalizedPattern).test(normalizedPath);
}

export function normalizePath(filePath: string, rootPath?: string): string {
  const normalizedFilePath = String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .trim();

  const normalizedRootPath =
    rootPath === undefined
      ? undefined
      : String(rootPath)
          .replace(/\\/g, "/")
          .replace(/\/+/g, "/")
          .replace(/\/$/, "")
          .trim();

  const withoutRoot =
    normalizedRootPath && normalizedFilePath.indexOf(`${normalizedRootPath}/`) === 0
      ? normalizedFilePath.slice(normalizedRootPath.length + 1)
      : normalizedFilePath;

  return stripLeadingDotSlash(withoutRoot);
}

export function isDependencyPath(filePath: string): boolean {
  return matchesAnyPattern(normalizePath(filePath), [
    "node_modules/**",
    "**/node_modules/**",
    "bower_components/**",
    "**/bower_components/**",
  ]);
}

export function isBuildOutputPath(filePath: string): boolean {
  return matchesAnyPattern(normalizePath(filePath), [
    "dist/**",
    "**/dist/**",
    "dist-server/**",
    "**/dist-server/**",
    "build/**",
    "**/build/**",
    "out/**",
    "**/out/**",
    ".next/**",
    "**/.next/**",
    ".nuxt/**",
    "**/.nuxt/**",
    ".svelte-kit/**",
    "**/.svelte-kit/**",
  ]);
}

export function isHiddenToolingPath(filePath: string): boolean {
  return matchesAnyPattern(normalizePath(filePath), [
    ".git/**",
    "**/.git/**",
    ".audit-lab/**",
    "**/.audit-lab/**",
    ".quality-lab/**",
    "**/.quality-lab/**",
    ".cache/**",
    "**/.cache/**",
    ".turbo/**",
    "**/.turbo/**",
    ".vite/**",
    "**/.vite/**",
    ".vercel/**",
    "**/.vercel/**",
    ".astro/**",
    "**/.astro/**",
  ]);
}

export function isLockfilePath(filePath: string): boolean {
  return LOCKFILE_NAMES.indexOf(getBasename(normalizePath(filePath))) >= 0;
}

export function isMinifiedPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();

  return (
    normalized.endsWith(".map") ||
    normalized.endsWith(".min.js") ||
    normalized.endsWith(".min.css")
  );
}

export function isMinifiedOrSourceMapPath(filePath: string): boolean {
  return isMinifiedPath(filePath);
}

export function isPublicAssetPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();

  const assetLikePath =
    normalized.indexOf("public/") === 0 ||
    normalized.indexOf("assets/") === 0 ||
    normalized.indexOf("static/") === 0 ||
    normalized.indexOf("/assets/") >= 0 ||
    normalized.indexOf("/static/") >= 0;

  if (!assetLikePath) return false;

  return PUBLIC_ASSET_EXTENSIONS.some((extension) => normalized.endsWith(extension));
}

export function isGeneratedSkipPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();

  return (
    matchesAnyPattern(normalized, GENERATED_PATTERNS) ||
    normalized.indexOf("/generated/") >= 0 ||
    normalized.indexOf(".generated.") >= 0 ||
    normalized.indexOf(".gen.") >= 0
  );
}

export function isGeneratedPath(filePath: string): boolean {
  return isGeneratedSkipPath(filePath);
}

export function isTestSkipPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();

  return (
    matchesAnyPattern(normalized, TEST_PATTERNS) ||
    normalized.indexOf("/tests/") >= 0 ||
    normalized.indexOf("tests/") === 0 ||
    normalized.indexOf("/__tests__/") >= 0 ||
    normalized.indexOf("__tests__/") === 0 ||
    normalized.indexOf("/__mocks__/") >= 0 ||
    normalized.indexOf("__mocks__/") === 0 ||
    normalized.indexOf("/test/") >= 0 ||
    normalized.indexOf("test/") === 0 ||
    normalized.indexOf("/spec/") >= 0 ||
    normalized.indexOf("spec/") === 0 ||
    normalized.endsWith(".test.ts") ||
    normalized.endsWith(".test.tsx") ||
    normalized.endsWith(".test.js") ||
    normalized.endsWith(".test.jsx") ||
    normalized.endsWith(".spec.ts") ||
    normalized.endsWith(".spec.tsx") ||
    normalized.endsWith(".spec.js") ||
    normalized.endsWith(".spec.jsx")
  );
}

export function isTestPath(filePath: string): boolean {
  return isTestSkipPath(filePath);
}

export function isBinaryPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();
  return BINARY_EXTENSIONS.some((extension) => normalized.endsWith(extension));
}

export function isAlwaysSkippedPath(filePath: string): boolean {
  const normalized = normalizePath(filePath);

  return (
    isDependencyPath(normalized) ||
    isBuildOutputPath(normalized) ||
    isHiddenToolingPath(normalized) ||
    ALWAYS_SKIP_RULES.some((rule) => matchesAnyPattern(normalized, rule.patterns))
  );
}

export function isSkippedByConfig(filePath: string, patterns: string[]): boolean {
  return evaluateOrderedPatterns(normalizePath(filePath), cleanPatternList(patterns)).skipped;
}

export function isSkippedByIgnore(filePath: string, ignoreMatcher: IgnoreMatcher): boolean {
  return evaluateIgnoreMatcher(normalizePath(filePath), ignoreMatcher).skipped;
}

export function evaluateIgnoreMatcher(
  filePath: string,
  ignoreMatcher: IgnoreMatcher | undefined,
): {
  skipped: boolean;
  kind?: SkipPathKind;
  reason?: string;
  matchedPattern?: string;
} {
  if (!ignoreMatcher) {
    return { skipped: false };
  }

  let rawResult: IgnoreMatcherResult | undefined;

  if (typeof ignoreMatcher === "function") {
    rawResult = ignoreMatcher(filePath);
  } else if (typeof ignoreMatcher.shouldSkip === "function") {
    rawResult = ignoreMatcher.shouldSkip(filePath);
  } else if (typeof ignoreMatcher.shouldSkipPath === "function") {
    rawResult = ignoreMatcher.shouldSkipPath(filePath);
  } else if (typeof ignoreMatcher.matches === "function") {
    rawResult = ignoreMatcher.matches(filePath);
  } else if (typeof ignoreMatcher.test === "function") {
    rawResult = ignoreMatcher.test(filePath);
  } else if (typeof ignoreMatcher.ignores === "function") {
    rawResult = ignoreMatcher.ignores(filePath);
  } else if (typeof ignoreMatcher.match === "function") {
    rawResult = ignoreMatcher.match(filePath);
  } else if (typeof ignoreMatcher.check === "function") {
    rawResult = ignoreMatcher.check(filePath);
  }

  if (
    rawResult === undefined &&
    typeof ignoreMatcher === "object" &&
    Array.isArray((ignoreMatcher as { patterns?: string[] }).patterns)
  ) {
    const match = evaluateOrderedPatterns(
      filePath,
      cleanPatternList((ignoreMatcher as { patterns: string[] }).patterns),
    );

    if (match.matchedPattern !== undefined) {
      return {
        skipped: match.skipped,
        kind: "ignore-file",
        reason: IGNORED_BY_IGNORE_MATCHER,
        matchedPattern: normalizeMatchedPattern(match.matchedPattern) ?? match.matchedPattern,
      };
    }
  }

  if (rawResult === undefined) {
    return { skipped: false };
  }

  if (typeof rawResult === "boolean") {
    return {
      skipped: rawResult,
      kind: "custom-ignore",
      reason: IGNORED_BY_IGNORE_MATCHER,
    };
  }

  const rawMatchedPattern = rawResult.matchedPattern ?? rawResult.pattern;
  const matchedPattern = normalizeMatchedPattern(rawMatchedPattern);
  const negated = isNegatedMatcherPattern(rawMatchedPattern);

  return {
    skipped:
      !negated &&
      (rawResult.skipped === true ||
        rawResult.ignored === true ||
        Boolean(matchedPattern)),
    kind: rawResult.kind ?? ("ignore-file" as SkipPathKind),
    reason: rawResult.reason ?? IGNORED_BY_IGNORE_MATCHER,
    matchedPattern,
  };
}


function normalizeMatchedPattern(value: unknown): string | undefined {
  if (typeof value === "string") return value;

  if (value && typeof value === "object") {
    const candidate = value as {
      pattern?: unknown;
      rawPattern?: unknown;
      glob?: unknown;
    };

    if (typeof candidate.pattern === "string") return candidate.pattern;
    if (typeof candidate.rawPattern === "string") return candidate.rawPattern;
    if (typeof candidate.glob === "string") return candidate.glob;
  }

  return undefined;
}

function isNegatedMatcherPattern(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;

  return (value as { negated?: unknown }).negated === true;
}

export function evaluateOrderedPatterns(
  filePath: string,
  patterns: string[],
): { skipped: boolean; matchedPattern?: string } {
  let skipped = false;
  let matchedPattern: string | undefined;

  for (const rawPattern of patterns) {
    const negated = rawPattern.indexOf("!") === 0;
    const pattern = negated ? rawPattern.slice(1) : rawPattern;

    if (matchesPattern(filePath, pattern)) {
      skipped = !negated;
      matchedPattern = rawPattern;
    }
  }

  return {
    skipped,
    matchedPattern,
  };
}

export function cleanPatternList(patterns: string[]): string[] {
  return patterns
    .map((pattern) => normalizePattern(pattern))
    .filter((pattern) => pattern.length > 0);
}

export function normalizePattern(pattern: string): string {
  return String(pattern ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .trim();
}

export function stripLeadingDotSlash(value: string): string {
  return value.replace(/^\.\/+/, "").replace(/^\/+/, "");
}

export function getBasename(filePath: string): string {
  const parts = filePath.split("/");
  return parts[parts.length - 1] ?? filePath;
}

export function matchesAnyPattern(filePath: string, patterns: string[]): boolean {
  return findMatchingPattern(filePath, patterns) !== undefined;
}


export function findMatchingPattern(
  filePath: string,
  patterns: string[],
): string | undefined {
  const normalizedPath = normalizePath(filePath);

  for (const pattern of expandGlobBracePatterns(patterns)) {
    const normalizedPattern = normalizePath(pattern);

    if (!normalizedPattern) continue;

    if (matchesGlobPattern(normalizedPath, normalizedPattern)) {
      return pattern;
    }
  }

  return undefined;
}


export function matchesPattern(filePath: string, pattern: string): boolean {
  const normalizedPath = normalizePath(filePath);
  const normalizedPattern = stripLeadingDotSlash(normalizePattern(pattern));

  if (!normalizedPattern) return false;

  if (normalizedPattern.indexOf("**/") === 0 && normalizedPattern.endsWith("/**")) {
    const middle = normalizedPattern.slice(3, -3);
    return (
      normalizedPath === middle ||
      normalizedPath.indexOf(`${middle}/`) === 0 ||
      normalizedPath.indexOf(`/${middle}/`) >= 0
    );
  }

  if (normalizedPattern.endsWith("/**")) {
    const base = normalizedPattern.slice(0, -3);
    return normalizedPath === base || normalizedPath.indexOf(`${base}/`) === 0;
  }

  if (normalizedPattern.indexOf("**/") === 0) {
    const suffix = normalizedPattern.slice(3);
    return normalizedPath === suffix || normalizedPath.endsWith(`/${suffix}`);
  }

  if (normalizedPattern.indexOf("*") >= 0) {
    return globToRegExp(normalizedPattern).test(normalizedPath);
  }

  return (
    normalizedPath === normalizedPattern ||
    normalizedPath.indexOf(`${normalizedPattern}/`) === 0
  );
}
