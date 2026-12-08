const CRITICAL_TEXT = "critical";
const TERMINAL_TEXT = "terminal";

export type QualitySeverity = "critical" | "warning" | "info";

export type QualityFailOnSeverity = QualitySeverity | "none";

export type QualityOutputFormat =
  | "terminal"
  | "json"
  | "html"
  | "sarif"
  | "summary";

export type QualityRuleOverride = {
  enabled?: boolean;
  severity?: QualitySeverity;
  options?: Record<string, unknown>;
};

export type QualityOutputConfig = {
  formats: QualityOutputFormat[];
  writeToFile: boolean;
  outputDir: string;
  prettyJson: boolean;
};

export type QualityBaselineConfig = {
  enabled: boolean;
  path: string;
  update: boolean;
};

export type QualityConfig = {
  version?: string;
  files?: {
    include?: string[];
    exclude?: string[];
    ignore?: string[];
    ignorePatterns?: string[];
    maxFileSizeBytes?: number;
  };
  rules?: Record<
    string,
    boolean | {
      enabled?: boolean;
      severity?: import("../rules/core/rule.types").Severity;
    }
  >;
  categories?: Partial<
    Record<
      import("../rules/core/rule.types").RuleCategory,
      boolean | {
        enabled?: boolean;
        severity?: import("../rules/core/rule.types").Severity;
      }
    >
  >;
  defaultSeverityOverrides?: Record<string, import("../rules/core/rule.types").Severity>;
  includeHeuristicRules?: boolean;
  includeExperimentalRules?: boolean;
  recommendations?: {
    maxItems?: number;
  };
  scoring?: {
    enabled?: boolean;
    severityWeights?: Partial<Record<import("../rules/core/rule.types").Severity, number>>;
    categoryWeights?: Partial<Record<import("../rules/core/rule.types").RuleCategory, number>>;
  };
  rootPath: string;
  configPath?: string;
  ignorePath?: string;

  include: string[];
  exclude: string[];

  includeGenerated: boolean;
  includeTests: boolean;
  maxFileSizeBytes: number;

  failOnSeverity: QualityFailOnSeverity;

  enabledRules: string[];
  disabledRules: string[];
  ruleOverrides: Record<string, QualityRuleOverride>;

  output: QualityOutputConfig;
  baseline: QualityBaselineConfig;
};

export type PartialQualityConfig = Partial<
  Omit<
    QualityConfig,
    "output" | "baseline" | "ruleOverrides"
  >
> & {
  output?: Partial<QualityOutputConfig>;
  baseline?: Partial<QualityBaselineConfig>;
  ruleOverrides?: Record<string, QualityRuleOverride>;
};

export type QualityConfigSource =
  | "default"
  | "file"
  | "cli"
  | "merged";

export type QualityConfigLoadMode =
  | "auto"
  | "explicit"
  | "disabled";

export type QualityConfigPreset =
  | "balanced"
  | "strict"
  | "ci"
  | "quick";

export type QualityConfigSummary = {
  rootPath: string;
  includeCount: number;
  excludeCount: number;
  enabledRuleCount: number;
  disabledRuleCount: number;
  outputFormats: QualityOutputFormat[];
  failOnSeverity: QualityFailOnSeverity;
  includeGenerated: boolean;
  includeTests: boolean;
  baselineEnabled: boolean;
};

export const QUALITY_SEVERITIES: QualitySeverity[] = [
  CRITICAL_TEXT,
  "warning",
  "info",
];

export const QUALITY_FAIL_ON_SEVERITIES: QualityFailOnSeverity[] = [
  CRITICAL_TEXT,
  "warning",
  "info",
  "none",
];

export const QUALITY_OUTPUT_FORMATS: QualityOutputFormat[] = [
  TERMINAL_TEXT,
  "json",
  "html",
  "sarif",
  "summary",
];

export const DEFAULT_QUALITY_INCLUDE_PATTERNS = [
  "**/*.{ts,tsx,js,jsx,mjs,cjs,json,md,mdx,css,scss,yml,yaml}",
];

export const DEFAULT_QUALITY_EXCLUDE_PATTERNS = [
  "node_modules/**",
  ".git/**",
  ".next/**",
  ".nuxt/**",
  ".svelte-kit/**",
  ".astro/**",
  "dist/**",
  "dist-server/**",
  "build/**",
  "out/**",
  "coverage/**",
  ".turbo/**",
  ".vercel/**",
  ".cache/**",
  "public/**",
  "**/*.map",
  "**/*.min.js",
  "**/*.min.css",
  "**/package-lock.json",
  "**/pnpm-lock.yaml",
  "**/yarn.lock",
  "**/bun.lock",
  "**/bun.lockb",
  ".audit-calibration/**",
  ".audit-lab/**",
  ".audit-review/**",
  "audit-calibration/**",
  "audit-lab/**",
  "audit-review/**",
  ".quality-calibration/**",
  "quality-calibration/**",
  ".quality-lab/**",
  "quality-lab/**",
  "quality-expert-evaluation/**",
];

export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  rootPath: ".",
  configPath: undefined,
  ignorePath: undefined,

  include: DEFAULT_QUALITY_INCLUDE_PATTERNS,
  exclude: DEFAULT_QUALITY_EXCLUDE_PATTERNS,

  includeGenerated: false,
  includeTests: true,
  maxFileSizeBytes: 1024 * 1024,

  failOnSeverity: CRITICAL_TEXT,

  enabledRules: [],
  disabledRules: [],
  ruleOverrides: {},

  output: {
    formats: [TERMINAL_TEXT],
    writeToFile: false,
    outputDir: ".procli/quality",
    prettyJson: true,
  },

  baseline: {
    enabled: false,
    path: ".procli/quality/baseline.json",
    update: false,
  },
};

export function createQualityConfig(
  input: PartialQualityConfig = {},
): QualityConfig {
  return {
    ...DEFAULT_QUALITY_CONFIG,
    ...input,

    include: input.include ?? DEFAULT_QUALITY_CONFIG.include,
    exclude: input.exclude ?? DEFAULT_QUALITY_CONFIG.exclude,

    enabledRules: input.enabledRules ?? DEFAULT_QUALITY_CONFIG.enabledRules,
    disabledRules: input.disabledRules ?? DEFAULT_QUALITY_CONFIG.disabledRules,
    ruleOverrides: input.ruleOverrides ?? DEFAULT_QUALITY_CONFIG.ruleOverrides,

    output: {
      ...DEFAULT_QUALITY_CONFIG.output,
      ...(input.output ?? {}),
    },

    baseline: {
      ...DEFAULT_QUALITY_CONFIG.baseline,
      ...(input.baseline ?? {}),
    },
  };
}

export function summarizeQualityConfig(
  config: QualityConfig,
): QualityConfigSummary {
  return {
    rootPath: config.rootPath,
    includeCount: config.include.length,
    excludeCount: config.exclude.length,
    enabledRuleCount: config.enabledRules.length,
    disabledRuleCount: config.disabledRules.length,
    outputFormats: config.output.formats,
    failOnSeverity: config.failOnSeverity,
    includeGenerated: config.includeGenerated,
    includeTests: config.includeTests,
    baselineEnabled: config.baseline.enabled,
  };
}

export function isQualitySeverity(value: unknown): value is QualitySeverity {
  return (
    typeof value === "string" &&
    QUALITY_SEVERITIES.includes(value as QualitySeverity)
  );
}

export function isQualityFailOnSeverity(
  value: unknown,
): value is QualityFailOnSeverity {
  return (
    typeof value === "string" &&
    QUALITY_FAIL_ON_SEVERITIES.includes(value as QualityFailOnSeverity)
  );
}

export function isQualityOutputFormat(
  value: unknown,
): value is QualityOutputFormat {
  return (
    typeof value === "string" &&
    QUALITY_OUTPUT_FORMATS.includes(value as QualityOutputFormat)
  );
}

export function normalizeQualitySeverity(
  value: unknown,
  fallback: QualitySeverity = "warning",
): QualitySeverity {
  if (!isQualitySeverity(value)) {
    return fallback;
  }

  return value;
}

export function normalizeQualityFailOnSeverity(
  value: unknown,
  fallback: QualityFailOnSeverity = CRITICAL_TEXT,
): QualityFailOnSeverity {
  if (!isQualityFailOnSeverity(value)) {
    return fallback;
  }

  return value;
}

export function normalizeQualityOutputFormat(
  value: unknown,
  fallback: QualityOutputFormat = TERMINAL_TEXT,
): QualityOutputFormat {
  if (!isQualityOutputFormat(value)) {
    return fallback;
  }

  return value;
}

export function normalizeQualityOutputFormats(
  values: unknown,
  fallback: QualityOutputFormat[] = [TERMINAL_TEXT],
): QualityOutputFormat[] {
  if (!Array.isArray(values)) {
    return fallback;
  }

  const formats = values.filter(isQualityOutputFormat);

  return formats.length > 0
    ? [...new Set(formats)].sort((left, right) => left.localeCompare(right))
    : fallback;
}

export function isRuleEnabledByConfig(
  config: Pick<QualityConfig, "enabledRules" | "disabledRules" | "ruleOverrides">,
  ruleId: string,
): boolean {
  const normalizedRuleId = ruleId.trim();

  if (!normalizedRuleId) {
    return false;
  }

  const override = config.ruleOverrides[normalizedRuleId];

  if (override?.enabled !== undefined) {
    return override.enabled;
  }

  if (config.disabledRules.includes(normalizedRuleId)) {
    return false;
  }

  if (config.enabledRules.length === 0) {
    return true;
  }

  return config.enabledRules.includes(normalizedRuleId);
}

export function getRuleSeverityFromConfig(
  config: Pick<QualityConfig, "ruleOverrides">,
  ruleId: string,
  fallback: QualitySeverity,
): QualitySeverity {
  return config.ruleOverrides[ruleId]?.severity ?? fallback;
}

export function getRuleOptionsFromConfig(
  config: Pick<QualityConfig, "ruleOverrides">,
  ruleId: string,
): Record<string, unknown> {
  return config.ruleOverrides[ruleId]?.options ?? {};
}
