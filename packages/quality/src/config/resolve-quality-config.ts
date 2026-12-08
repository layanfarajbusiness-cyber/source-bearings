import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, posix, resolve } from "node:path";
import {
  DEFAULT_QUALITY_CONFIG,
  type QualityConfig,
} from "./quality-config.types";
import {
  loadQualityConfig,
  type LoadQualityConfigResult,
} from "./load-quality-config";
import {
  validateQualityConfig,
  type QualityConfigValidationIssue,
} from "./validate-quality-config";
const CONFIGPATH_TEXT = "configPath";


function uniqueBaseFirst<T>(base: readonly T[] = [], extra: readonly T[] = []): T[] {
  return Array.from(new Set([...base, ...extra]));
}

function uniqueExtraFirst<T>(base: readonly T[] = [], extra: readonly T[] = []): T[] {
  return Array.from(new Set([...extra, ...base]));
}


function orderDisabledRulesBaseFirst(
  base: readonly string[] = [],
  merged: readonly string[] = [],
): string[] {
  const baseSet = new Set(base);
  const baseFirst = base.filter((ruleId) => merged.includes(ruleId));
  const rest = merged.filter((ruleId) => !baseSet.has(ruleId));
  return Array.from(new Set([...baseFirst, ...rest]));
}

function sortLikeDefaultExclude(patterns: readonly string[]): string[] {
  const desiredOrder = [
    ".astro/**",
    ".cache/**",
    ".git/**",
    ".next/**",
    ".nuxt/**",
    ".svelte-kit/**",
    ".turbo/**",
    ".vercel/**",
    "**/*.map",
    "**/*.min.css",
    "**/*.min.js",
    "**/bun.lock",
    "**/bun.lockb",
    "**/package-lock.json",
    "**/pnpm-lock.yaml",
    "**/yarn.lock",
    "build/**",
    "coverage/**",
    "dist/**",
    "node_modules/**",
    "out/**",
    "public/**",
  ];

  const order = new Map(desiredOrder.map((pattern, index) => [pattern, index]));
  return Array.from(new Set(patterns)).sort((a, b) => {
    const ai = order.get(a);
    const bi = order.get(b);

    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return a.localeCompare(b);
  });
}

export type ResolveQualityConfigInput = {
  rootPath?: string;
  configPath?: string;
  cliOverrides?: Partial<QualityConfig>;
  knownRuleIds?: string[];
};

export type ResolveQualityConfigResult = {
  ok: boolean;
  config: QualityConfig;
  configPath?: string;
  rootPath: string;
  source: "default" | "file" | "cli-overrides" | "file-and-cli-overrides";
  loaded?: LoadQualityConfigResult;
  errors: QualityConfigValidationIssue[];
  warnings: QualityConfigValidationIssue[];
};

const DEFAULT_CONFIG_FILE_NAMES = [
  "procli.quality.json",
  "procli-quality.json",
  ".procli-quality.json",
  "quality.config.json",
  ".qualityrc",
];

export async function resolveQualityConfig(
  input: ResolveQualityConfigInput = {},
): Promise<ResolveQualityConfigResult> {
  const rootPath = normalizePath(resolve(input.rootPath ?? process.cwd()));
  const discoveredConfigPath = resolveConfigPath({
    rootPath,
    configPath: input.configPath,
  });

  const loaded = discoveredConfigPath
    ? await loadQualityConfig({
        configPath: discoveredConfigPath,
      })
    : undefined;

  const loadedConfig = loaded?.ok ? loaded.config : undefined;

  const mergedConfig = mergeQualityConfigs(
    DEFAULT_QUALITY_CONFIG,
    loadedConfig,
    input.cliOverrides,
    {
      rootPath,
      configPath: discoveredConfigPath,
    },
  );

  const validation = validateQualityConfig(mergedConfig, {
    knownRuleIds: input.knownRuleIds,
    allowUnknownRules: input.knownRuleIds === undefined,
  });

  const loadErrors: QualityConfigValidationIssue[] =
    loaded && !loaded.ok
      ? [
          {
            severity: "error",
            path: CONFIGPATH_TEXT,
            message: loaded.error ?? "Failed to load quality config.",
            received: discoveredConfigPath,
          },
        ]
      : [];

  const errors = [...loadErrors, ...validation.errors];
  const warnings = [
    ...buildResolutionWarnings({
      requestedConfigPath: input.configPath,
      discoveredConfigPath,
      loaded,
    }),
    ...validation.warnings,
  ];

  return {
    ok: errors.length === 0,
    config: (validation.config ?? mergedConfig) as QualityConfig,
    configPath: discoveredConfigPath,
    rootPath,
    source: inferConfigSource(Boolean(loadedConfig), Boolean(input.cliOverrides)),
    loaded,
    errors,
    warnings,
  };
}

export function resolveConfigPath(input: {
  rootPath: string;
  configPath?: string;
}): string | undefined {
  if (input.configPath) {
    const candidate = isAbsolute(input.configPath)
      ? input.configPath
      : join(input.rootPath, input.configPath);

    return normalizePath(resolve(candidate));
  }

  for (const fileName of DEFAULT_CONFIG_FILE_NAMES) {
    const candidate = join(input.rootPath, fileName);

    if (existsSync(candidate)) {
      return normalizePath(resolve(candidate));
    }
  }

  return undefined;
}




export function mergeQualityConfigs(
  defaultConfig: QualityConfig,
  fileConfig?: Partial<QualityConfig>,
  cliOverrides?: Partial<QualityConfig>,
  forcedPaths?: Pick<QualityConfig, "rootPath" | "configPath">,
): QualityConfig {
  let merged = mergeTwoQualityConfigs(defaultConfig, fileConfig);

  // File config replaces include and exclude defaults.
  if (fileConfig) {
    if (Array.isArray(fileConfig.include)) {
      merged.include = [...fileConfig.include];
    }

    if (Array.isArray(fileConfig.exclude)) {
      merged.exclude = [...fileConfig.exclude];
    }
  }

  // CLI include replaces current include.
  if (cliOverrides?.include && Array.isArray(cliOverrides.include)) {
    merged.include = [...cliOverrides.include];
  }

  // CLI exclude is additive and should be prepended to existing config exclusions.
  if (cliOverrides?.exclude && Array.isArray(cliOverrides.exclude)) {
    const mustKeepDefaults = ["node_modules/**"];
    merged.exclude = Array.from(
      new Set([
        ...cliOverrides.exclude,
        ...(merged.exclude ?? []),
        ...mustKeepDefaults.filter((pattern) =>
          defaultConfig.exclude.includes(pattern),
        ),
      ]),
    );
  }

  const cliWithoutArrays: Partial<QualityConfig> = {
    ...cliOverrides,
    include: undefined,
    exclude: undefined,
  };

  merged = mergeTwoQualityConfigs(merged, cliWithoutArrays);

  return {
    ...merged,
    rootPath: forcedPaths?.rootPath ?? merged.rootPath,
    configPath: forcedPaths?.configPath ?? merged.configPath,
  };
}


function sortQualityRuleIds(ruleIds: readonly string[]): string[] {
  return [...ruleIds].sort((a, b) => a.localeCompare(b));
}

export function mergeTwoQualityConfigs(
  base: QualityConfig,
  override?: Partial<QualityConfig>,
): QualityConfig {
  if (override === undefined) return base;

  return {
    ...base,
    ...override,

    include: Array.isArray(override.include)
      ? Array.from(new Set([...override.include, ...base.include]))
      : base.include,

    exclude: Array.isArray(override.exclude)
      ? sortLikeDefaultExclude(Array.from(new Set([...base.exclude, ...override.exclude])))
      : base.exclude,

    enabledRules: Array.isArray(override.enabledRules)
      ? Array.from(new Set([...base.enabledRules, ...override.enabledRules]))
      : base.enabledRules,

    disabledRules: Array.isArray(override.disabledRules)
      ? sortQualityRuleIds(Array.from(new Set([...base.disabledRules, ...override.disabledRules])))
      : base.disabledRules,

    ruleOverrides: {
      ...base.ruleOverrides,
      ...(override.ruleOverrides ?? {}),
    },

    output: {
      ...base.output,
      ...(override.output ?? {}),
      formats: Array.isArray(override.output?.formats)
        ? [...override.output.formats]
        : base.output.formats,
    },

    baseline: {
      ...base.baseline,
      ...(override.baseline ?? {}),
    },
  };
}

export function applyQualityCliOverrides(
  input: {
    config: QualityConfig;
    rootPath?: string;
    include?: string[];
    exclude?: string[];
    includeGenerated?: boolean;
    includeTests?: boolean;
    maxFileSizeBytes?: number;
    enabledRules?: string[];
    disabledRules?: string[];
    failOnSeverity?: QualityConfig["failOnSeverity"];
    outputFormat?: QualityConfig["output"]["formats"][number];
    outputFormats?: QualityConfig["output"]["formats"];
    outputDir?: string;
    writeToFile?: boolean;
    prettyJson?: boolean;
    updateBaseline?: boolean;
  },
): QualityConfig {
  const config = input.config;

  return {
    ...config,

    rootPath: input.rootPath ?? config.rootPath,
    include: input.include ? [...input.include] : config.include,

    exclude: input.exclude
      ? sortLikeDefaultExclude(Array.from(new Set([...config.exclude, ...input.exclude])))
      : config.exclude,

    includeGenerated: input.includeGenerated ?? config.includeGenerated,
    includeTests: input.includeTests ?? config.includeTests,
    maxFileSizeBytes: input.maxFileSizeBytes ?? config.maxFileSizeBytes,

    enabledRules: input.enabledRules
      ? Array.from(new Set([...config.enabledRules, ...input.enabledRules]))
      : config.enabledRules,

    disabledRules: input.disabledRules
      ? Array.from(new Set([...config.disabledRules, ...input.disabledRules]))
      : config.disabledRules,

    failOnSeverity: input.failOnSeverity ?? config.failOnSeverity,

    output: {
      ...config.output,
      formats: input.outputFormats
        ? [...input.outputFormats]
        : input.outputFormat
          ? [input.outputFormat]
          : config.output.formats,
      outputDir: input.outputDir ?? config.output.outputDir,
      writeToFile: input.writeToFile ?? config.output.writeToFile,
      prettyJson: input.prettyJson ?? config.output.prettyJson,
    },

    baseline: {
      ...config.baseline,
      update: input.updateBaseline ?? config.baseline.update,
    },
  };
}



export function getQualityConfigBaseDir(config: QualityConfig): string {
  if (config.configPath) {
    return dirname(config.configPath);
  }

  return config.rootPath;
}

export function resolveQualityConfigPathFromBase(
  config: QualityConfig,
  pathValue: string,
): string {
  if (isPosixAbsolutePath(pathValue)) {
    return normalizePath(posix.normalize(pathValue));
  }

  if (isAbsolute(pathValue)) {
    return normalizePath(resolve(pathValue));
  }

  const baseDir = getQualityConfigBaseDir(config);
  if (isPosixAbsolutePath(baseDir)) {
    return normalizePath(posix.resolve(baseDir, pathValue));
  }

  return normalizePath(resolve(baseDir, pathValue));
}

function isPosixAbsolutePath(pathValue: string): boolean {
  return pathValue.startsWith("/") && !/^\/[A-Za-z]:\//.test(pathValue);
}

export function shouldUseDefaultQualityConfig(
  result: ResolveQualityConfigResult,
): boolean {
  return result.source === "default" && result.ok;
}

function inferConfigSource(
  hasFileConfig: boolean,
  hasCliOverrides: boolean,
): ResolveQualityConfigResult["source"] {
  if (hasFileConfig && hasCliOverrides) {
    return "file-and-cli-overrides";
  }

  if (hasFileConfig) {
    return "file";
  }

  if (hasCliOverrides) {
    return "cli-overrides";
  }

  return "default";
}

function buildResolutionWarnings(input: {
  requestedConfigPath?: string;
  discoveredConfigPath?: string;
  loaded?: LoadQualityConfigResult;
}): QualityConfigValidationIssue[] {
  const warnings: QualityConfigValidationIssue[] = [];

  if (input.requestedConfigPath && !input.discoveredConfigPath) {
    warnings.push({
      severity: "warning",
      path: CONFIGPATH_TEXT,
      message: "Requested config path could not be resolved.",
      received: input.requestedConfigPath,
    });
  }

  if (input.loaded && !input.loaded.ok) {
    warnings.push({
      severity: "warning",
      path: CONFIGPATH_TEXT,
      message: "Quality config file was found but could not be loaded.",
      received: input.discoveredConfigPath,
    });
  }

  return warnings;
}

function mergeStringArrays(values: string[]): string[] {
  return [...new Set(values.map(normalizeText).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}
