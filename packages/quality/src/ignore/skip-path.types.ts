export type SkipPathKind =
  | "not-skipped"
  | "invalid"
  | "dependency"
  | "build-output"
  | "tooling"
  | "lockfile"
  | "minified"
  | "asset"
  | "coverage"
  | "vendor"
  | "virtual-environment"
  | "generated"
  | "test"
  | "binary"
  | "config"
  | "not-included"
  | "custom-ignore"
  | "ignore-file";

export type SkipPathReason = string;

export type SkipPathResult = {
  filePath: string;
  normalizedPath: string;
  skipped: boolean;
  kind: SkipPathKind;
  reason: SkipPathReason;
  matchedPattern?: string;
  pattern?: string;
};

export type SkipPathDecision = SkipPathResult;

export type IgnoreMatcherResult =
  | boolean
  | {
      skipped?: boolean;
      ignored?: boolean;
      kind?: SkipPathKind;
      reason?: string;
      matchedPattern?: string;
      pattern?: string;
    };

export type IgnoreMatcher =
  | ((filePath: string) => IgnoreMatcherResult)
  | {
      shouldSkip?: (filePath: string) => IgnoreMatcherResult;
      shouldSkipPath?: (filePath: string) => IgnoreMatcherResult;
      matches?: (filePath: string) => IgnoreMatcherResult;
      test?: (filePath: string) => IgnoreMatcherResult;
      ignores?: (filePath: string) => IgnoreMatcherResult;
      match?: (filePath: string) => IgnoreMatcherResult;
      check?: (filePath: string) => IgnoreMatcherResult;
    };

export type ShouldSkipPathOptions = {
  rootPath?: string;

  include?: string[];
  includePatterns?: string[];

  exclude?: string[];
  excluded?: string[];
  excludePatterns?: string[];

  ignore?: string[];
  ignorePatterns?: string[];
  customIgnorePatterns?: string[];
  additionalIgnorePatterns?: string[];

  includeGenerated?: boolean;
  skipGenerated?: boolean;

  includeTests?: boolean;
  skipTests?: boolean;

  includeBinary?: boolean;
  skipBinary?: boolean;

  ignoreMatcher?: IgnoreMatcher;
};

export type ShouldSkipPathInput = ShouldSkipPathOptions & {
  filePath: string;
};

export type ShouldSkipPathsInput = ShouldSkipPathOptions & {
  filePaths: string[];
};

export type NormalizedSkipPathInput = ShouldSkipPathInput & {
  include: string[];
  exclude: string[];
  ignore: string[];
  includeGenerated: boolean;
  includeTests: boolean;
  includeBinary: boolean;
  skipGenerated: boolean;
  skipTests: boolean;
  skipBinary: boolean;
};

export type SkipPathSummary = {
  totalPaths: number;
  skippedPaths: number;
  includedPaths: number;
  byKind: Record<string, number>;
  byReason: Record<string, number>;
};

export type ShouldSkipPathsResult = {
  results: SkipPathResult[];
  skippedPaths: string[];
  includedPaths: string[];
  skipped: SkipPathResult[];
  included: SkipPathResult[];
  summary: SkipPathSummary;
};
