import {
  DEFAULT_QUALITY_CONFIG,
  DEFAULT_QUALITY_EXCLUDE_PATTERNS,
  DEFAULT_QUALITY_INCLUDE_PATTERNS,
  createQualityConfig,
  type PartialQualityConfig,
  type QualityConfig,
  type QualityConfigPreset,
  type QualityOutputFormat,
  type QualitySeverity,
} from "./quality-config.types";
import { isCiEnvironment } from "./quality-environment";
const BYTES_PER_KIB = 1024;
const CRITICAL_TEXT = "critical";
const BALANCED_TEXT = "balanced";
const TERMINAL_TEXT = "terminal";
const PROCLI_QUALITY = ".procli/quality";
const PROCLI_QUALITY_BASELINE_JSON = ".procli/quality/baseline.json";

export type DefaultQualityConfigOptions = {
  preset?: QualityConfigPreset;
  rootPath?: string;
  outputFormats?: QualityOutputFormat[];
  failOnSeverity?: QualityConfig["failOnSeverity"];
  includeTests?: boolean;
  includeGenerated?: boolean;
};

export const STRICT_QUALITY_RULES = [
  "A-001",
  "A-002",
  "A-003",
  "A-004",
  "A-005",
  "A-006",
  "A-007",
  "A-008",
  "A-009",
  "A-010",
  "A-011",
  "A-012",
  "A-013",
  "A-014",
  "A-015",

  "B-001",
  "B-002",
  "B-003",
  "B-004",
  "B-005",
  "B-006",
  "B-007",
  "B-008",
  "B-009",
  "B-010",
  "B-011",
  "B-012",
  "B-013",
  "B-014",
  "B-015",
  "B-016",
  "B-017",
  "B-018",

  "C-001",
  "C-002",
  "C-003",
  "C-004",
  "C-005",
  "C-006",
  "C-007",
  "C-008",
  "C-009",
  "C-010",
  "C-011",
  "C-012",

  "D-001",
  "D-002",
  "D-003",
  "D-004",
  "D-005",
  "D-006",
  "D-007",
  "D-008",
  "D-009",
  "D-010",
  "D-011",
  "D-012",
  "D-013",
  "D-014",
  "D-015",

  "E-001",
  "E-002",
  "E-003",
  "E-004",
  "E-005",
  "E-006",
  "E-007",
  "E-008",
  "E-009",
  "E-010",
  "E-011",
  "E-012",
  "E-013",
  "E-014",
  "E-015",
  "E-016",
  "E-017",
  "E-018",
];

export const QUICK_DISABLED_RULES = [
  "B-014",
  "B-018",
  "D-013",
  "E-005",
];

export const CI_OUTPUT_FORMATS: QualityOutputFormat[] = [
  TERMINAL_TEXT,
  "json",
  "sarif",
];

export const DEFAULT_RULE_SEVERITY_OVERRIDES: Record<
  string,
  QualitySeverity
> = {
  "A-001": "warning",
  "A-002": "warning",
  "A-003": "warning",
  "A-004": "warning",
  "A-009": CRITICAL_TEXT,

  "B-002": "warning",
  "B-007": "warning",
  "B-008": "warning",
  "B-012": CRITICAL_TEXT,
  "B-013": CRITICAL_TEXT,
  "B-015": "warning",

  "C-004": CRITICAL_TEXT,
  "C-008": "warning",

  "D-001": "warning",
  "D-002": "warning",
  "D-004": "warning",
  "D-006": "warning",
  "D-007": CRITICAL_TEXT,
  "D-008": CRITICAL_TEXT,
  "D-010": "warning",

  "E-001": "warning",
  "E-002": "warning",
  "E-003": "warning",
  "E-004": "warning",
  "E-006": CRITICAL_TEXT,
  "E-007": CRITICAL_TEXT,
  "E-008": CRITICAL_TEXT,
  "E-010": "warning",
  "E-014": CRITICAL_TEXT,
  "E-015": "warning",
};

export function createDefaultQualityConfig(
  options: DefaultQualityConfigOptions = {},
): QualityConfig {
  const preset = options.preset ?? BALANCED_TEXT;

  const config = applyDefaultQualityConfigOptions(
    createQualityConfig(getPresetQualityConfig(preset)),
    options,
  );
  config.ruleOverrides = {
    ...(config.ruleOverrides ?? {}),
    "B-001": { ...(config.ruleOverrides?.["B-001"] ?? {}), severity: "warning" },
    "E-006": { ...(config.ruleOverrides?.["E-006"] ?? {}), severity: CRITICAL_TEXT },
  };
  return config;
}

export function getPresetQualityConfig(
  preset: QualityConfigPreset = BALANCED_TEXT,
): PartialQualityConfig {
  switch (preset) {
    case BALANCED_TEXT:
      return createBalancedQualityConfig();

    case "strict":
      return createStrictQualityConfig();

    case "ci":
      return createCiQualityConfig();

    case "quick":
      return createQuickQualityConfig();

    default:
      return assertNeverPreset(preset);
  }
}

export function createBalancedQualityConfig(): PartialQualityConfig {
  return {
    ...DEFAULT_QUALITY_CONFIG,
    include: [...DEFAULT_QUALITY_INCLUDE_PATTERNS],
    exclude: [...DEFAULT_QUALITY_EXCLUDE_PATTERNS],
    includeGenerated: false,
    includeTests: true,
    maxFileSizeBytes: BYTES_PER_KIB * BYTES_PER_KIB,
    failOnSeverity: CRITICAL_TEXT,
    enabledRules: [],
    disabledRules: [],
    ruleOverrides: createDefaultRuleOverrides(),
    output: {
      formats: [TERMINAL_TEXT],
      writeToFile: false,
      outputDir: PROCLI_QUALITY,
      prettyJson: true,
    },
    baseline: {
      enabled: false,
      path: PROCLI_QUALITY_BASELINE_JSON,
      update: false,
    },
  };
}

export function createStrictQualityConfig(): PartialQualityConfig {
  return {
    ...createBalancedQualityConfig(),
    failOnSeverity: "warning",
    enabledRules: [...STRICT_QUALITY_RULES],
    disabledRules: [],
    includeTests: true,
    includeGenerated: false,
    maxFileSizeBytes: 2 * BYTES_PER_KIB * BYTES_PER_KIB,
    output: {
      formats: [TERMINAL_TEXT, "json"],
      writeToFile: false,
      outputDir: PROCLI_QUALITY,
      prettyJson: true,
    },
  };
}

export function createCiQualityConfig(): PartialQualityConfig {
  return {
    ...createBalancedQualityConfig(),
    failOnSeverity: CRITICAL_TEXT,
    includeTests: true,
    includeGenerated: false,
    output: {
      formats: [...CI_OUTPUT_FORMATS],
      writeToFile: true,
      outputDir: PROCLI_QUALITY,
      prettyJson: true,
    },
    baseline: {
      enabled: true,
      path: PROCLI_QUALITY_BASELINE_JSON,
      update: false,
    },
  };
}

export function createQuickQualityConfig(): PartialQualityConfig {
  return {
    ...createBalancedQualityConfig(),
    failOnSeverity: CRITICAL_TEXT,
    includeTests: false,
    includeGenerated: false,
    maxFileSizeBytes: 512 * BYTES_PER_KIB,
    disabledRules: [...QUICK_DISABLED_RULES],
    output: {
      formats: [TERMINAL_TEXT, "summary"],
      writeToFile: false,
      outputDir: PROCLI_QUALITY,
      prettyJson: false,
    },
    baseline: {
      enabled: false,
      path: PROCLI_QUALITY_BASELINE_JSON,
      update: false,
    },
  };
}

export function createDefaultRuleOverrides(): QualityConfig["ruleOverrides"] {
  return Object.fromEntries(
    Object.entries(DEFAULT_RULE_SEVERITY_OVERRIDES).map(
      ([ruleId, severity]) => [
        ruleId,
        {
          severity,
          enabled: true,
          options: {},
        },
      ],
    ),
  );
}



export function createMinimalQualityConfig(rootPath = "."): QualityConfig {
  const normalizedRootPath = rootPath.replace(/\\/g, "/").replace(/^\.\//, "");

  return createQualityConfig({
    rootPath: normalizedRootPath,
    configPath: undefined,
    include: DEFAULT_QUALITY_INCLUDE_PATTERNS,
    exclude: DEFAULT_QUALITY_EXCLUDE_PATTERNS,
    includeGenerated: false,
    includeTests: false,
    maxFileSizeBytes: 512 * BYTES_PER_KIB,
    failOnSeverity: CRITICAL_TEXT,
    enabledRules: [],
    disabledRules: [],
    ruleOverrides: {},
    output: {
      formats: [TERMINAL_TEXT],
      writeToFile: false,
      outputDir: PROCLI_QUALITY,
      prettyJson: false,
    },
    baseline: {
      enabled: false,
      path: PROCLI_QUALITY_BASELINE_JSON,
      update: false,
    },
  });
}

export function createDefaultQualityConfigForCi(
  rootPath = ".",
): QualityConfig {
  return createDefaultQualityConfig({
    preset: "ci",
    rootPath,
  });
}

export function createDefaultQualityConfigForLocal(
  rootPath = ".",
): QualityConfig {
  return createDefaultQualityConfig({
    preset: BALANCED_TEXT,
    rootPath,
  });
}

export function createDefaultQualityConfigForQuickScan(
  rootPath = ".",
): QualityConfig {
  return createDefaultQualityConfig({
    preset: "quick",
    rootPath,
  });
}

export function mergeWithDefaultQualityConfig(
  input: PartialQualityConfig = {},
  options: DefaultQualityConfigOptions = {},
): QualityConfig {
  const base = createDefaultQualityConfig(options);

  return createQualityConfig({
    ...base,
    ...input,
    include: input.include ?? base.include,
    exclude: input.exclude ?? base.exclude,
    enabledRules: input.enabledRules ?? base.enabledRules,
    disabledRules: input.disabledRules ?? base.disabledRules,
    ruleOverrides: {
      ...base.ruleOverrides,
      ...(input.ruleOverrides ?? {}),
    },
    output: {
      ...base.output,
      ...(input.output ?? {}),
    },
    baseline: {
      ...base.baseline,
      ...(input.baseline ?? {}),
    },
  });
}

export function applyDefaultQualityConfigOptions(
  config: QualityConfig,
  options: DefaultQualityConfigOptions,
): QualityConfig {
  return createQualityConfig({
    ...config,
    rootPath: options.rootPath ? normalizePath(options.rootPath) : config.rootPath,
    output: {
      ...config.output,
      formats: options.outputFormats ?? config.output.formats,
    },
    failOnSeverity: options.failOnSeverity ?? config.failOnSeverity,
    includeTests: options.includeTests ?? config.includeTests,
    includeGenerated: options.includeGenerated ?? config.includeGenerated,
  });
}

type QualityPresetEnvironmentInput = {
  isCi?: boolean;
  quick?: boolean;
  strict?: boolean;
  CI?: string | undefined;
  GITHUB_ACTIONS?: string | undefined;
};

function isCiEnvironmentInput(input: QualityPresetEnvironmentInput): boolean {
  return Boolean(input.CI || input.GITHUB_ACTIONS);
}

export function getDefaultQualityConfigPresetForEnvironment(
  input?: QualityPresetEnvironmentInput,
): QualityConfigPreset {
  if (input?.quick) {
    return "quick";
  }

  if (input?.strict) {
    return "strict";
  }

  const isCi = input?.isCi ?? (input === undefined ? isCiEnvironment() : isCiEnvironmentInput(input));

  if (isCi) {
    return "ci";
  }

  return BALANCED_TEXT;
}

export function getDefaultQualityConfigFileName(): string {
  return "procli.quality.json";
}

export function createDefaultQualityConfigFileContent(
  options: DefaultQualityConfigOptions = {},
): string {
  const config = createDefaultQualityConfig(options);

  return `${JSON.stringify(config, null, 2)}
`;
}

export function getDefaultQualityIgnorePatterns(): string[] {
  return [...DEFAULT_QUALITY_EXCLUDE_PATTERNS];
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

function assertNeverPreset(value: never): never {
  throw new Error(`Unsupported quality config preset: ${String(value)}`);
}
