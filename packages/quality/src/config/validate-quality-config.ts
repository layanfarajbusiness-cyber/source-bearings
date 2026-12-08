const MAXFILESIZEBYTES_TEXT = "maxFileSizeBytes";
const FAILONSEVERITY_TEXT = "failOnSeverity";
const DISABLEDRULES_TEXT = "disabledRules";
const RULEOVERRIDES_TEXT = "ruleOverrides";
const ENABLEDRULES_TEXT = "enabledRules";
const BASELINE_TEXT = "baseline";

const BYTES_PER_KIB = 1024;
const ROOTPATH_TEXT = "rootPath";
const CONFIGPATH_TEXT = "configPath";
const IGNOREPATH_TEXT = "ignorePath";
const INCLUDEGENERATED = "includeGenerated";
const INCLUDETESTS = "includeTests";
export type QualityConfig = Record<string, unknown>;

export type QualityConfigValidationSeverity = "error" | "warning";

export type QualityConfigValidationIssue = {
  path: string;
  message: string;
  severity: QualityConfigValidationSeverity;
  received?: unknown;
};

export type QualityConfigValidationResult = {
  ok: boolean;
  errors: QualityConfigValidationIssue[];
  warnings: QualityConfigValidationIssue[];
  config?: QualityConfig;
};

export type QualityConfigValidationOptions = {
  knownRuleIds?: string[];
  allowUnknownRules?: boolean;
};

const VALID_TOP_LEVEL_KEYS = new Set([
  ROOTPATH_TEXT,
  CONFIGPATH_TEXT,
  IGNOREPATH_TEXT,
  "include",
  "exclude",
  INCLUDEGENERATED,
  INCLUDETESTS,
  MAXFILESIZEBYTES_TEXT,
  FAILONSEVERITY_TEXT,
  ENABLEDRULES_TEXT,
  DISABLEDRULES_TEXT,
  RULEOVERRIDES_TEXT,
  "output",
  BASELINE_TEXT,
]);

const VALID_SEVERITIES = new Set(["info", "warning", "error", "critical"]);
const VALID_FAIL_ON_SEVERITIES = new Set([
  "none",
  "info",
  "warning",
  "error",
  "critical",
]);
const VALID_OUTPUT_FORMATS = new Set([
  "terminal",
  "json",
  "summary",
  "html",
  "sarif",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createQualityConfigValidationIssue(input: {
  path: string;
  message: string;
  severity?: QualityConfigValidationSeverity;
  received?: unknown;
}): QualityConfigValidationIssue {
  const issue: QualityConfigValidationIssue = {
    path: input.path,
    message: input.message,
    severity: input.severity ?? "error",
  };

  if ("received" in input) {
    issue.received = input.received;
  }

  return issue;
}

function error(
  path: string,
  message: string,
  received?: unknown,
): QualityConfigValidationIssue {
  return createQualityConfigValidationIssue({
    path,
    message,
    severity: "error",
    received,
  });
}

function warning(
  path: string,
  message: string,
  received?: unknown,
): QualityConfigValidationIssue {
  return createQualityConfigValidationIssue({
    path,
    message,
    severity: "warning",
    received,
  });
}

function resultOf(
  issues: QualityConfigValidationIssue[],
  config?: QualityConfig,
): QualityConfigValidationResult {
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    config,
  };
}

function validateStringArray(
  value: unknown,
  path: string,
  issues: QualityConfigValidationIssue[],
  options?: {
    rejectEmptyEntries?: boolean;
    warnWhenEmpty?: boolean;
  },
): void {
  if (!Array.isArray(value)) {
    issues.push(error(path, `${path} must be an array.`, value));
    return;
  }

  if (value.length === 0 && options?.warnWhenEmpty) {
    issues.push(warning(path, `${path} is empty.`, value));
  }

  value.forEach((entry, index) => {
    if (typeof entry !== "string") {
      issues.push(error(`${path}.${index}`, `${path} entries must be strings.`, entry));
      return;
    }

    if (options?.rejectEmptyEntries && entry.trim().length === 0) {
      issues.push(error(`${path}.${index}`, `${path} entries cannot be empty.`, entry));
    }
  });
}

function validateBoolean(
  value: unknown,
  path: string,
  issues: QualityConfigValidationIssue[],
): void {
  if (typeof value !== "boolean") {
    issues.push(error(path, `${path} must be a boolean.`, value));
  }
}

export function validateQualityRuleOverride(
  ruleId: string,
  value: unknown,
): QualityConfigValidationResult {
  const issues: QualityConfigValidationIssue[] = [];

  if (!isObject(value)) {
    return resultOf([error(`ruleOverrides.${ruleId}`, "Rule override must be an object.", value)]);
  }

  if ("enabled" in value && typeof value.enabled !== "boolean") {
    issues.push(error(`ruleOverrides.${ruleId}.enabled`, "Rule override enabled must be a boolean.", value.enabled));
  }

  if (
    "severity" in value &&
    (typeof value.severity !== "string" || !VALID_SEVERITIES.has(value.severity))
  ) {
    issues.push(error(`ruleOverrides.${ruleId}.severity`, "Rule override severity is not supported.", value.severity));
  }

  if ("options" in value && !isObject(value.options)) {
    issues.push(error(`ruleOverrides.${ruleId}.options`, "Rule override options must be an object.", value.options));
  }

  return resultOf(issues);
}

export function validateQualityRuleOverrides(
  value: unknown,
): QualityConfigValidationResult {
  const issues: QualityConfigValidationIssue[] = [];

  if (!isObject(value)) {
    return resultOf([error(RULEOVERRIDES_TEXT, "ruleOverrides must be an object.", value)]);
  }

  for (const [ruleId, override] of Object.entries(value)) {
    const result = validateQualityRuleOverride(ruleId, override);
    issues.push(...result.errors, ...result.warnings);
  }

  return resultOf(issues);
}

export function validateQualityOutputConfig(
  value: unknown,
): QualityConfigValidationResult {
  const issues: QualityConfigValidationIssue[] = [];

  if (!isObject(value)) {
    return resultOf([error("output", "output must be an object.", value)]);
  }

  if ("formats" in value) {
    if (!Array.isArray(value.formats)) {
      issues.push(error("output.formats", "output.formats must be an array.", value.formats));
    } else if (value.formats.length === 0) {
      issues.push(warning("output.formats", "output.formats is empty.", value.formats));
    } else {
      value.formats.forEach((format, index) => {
        if (typeof format !== "string" || !VALID_OUTPUT_FORMATS.has(format)) {
          issues.push(error(`output.formats.${index}`, "Unsupported output format.", format));
        }
      });
    }
  }

  if ("writeToFile" in value && typeof value.writeToFile !== "boolean") {
    issues.push(error("output.writeToFile", "output.writeToFile must be a boolean.", value.writeToFile));
  }

  if ("outputDir" in value && typeof value.outputDir !== "string") {
    issues.push(error("output.outputDir", "output.outputDir must be a string.", value.outputDir));
  }

  if (
    ("writeToFile" in value) &&
    value.writeToFile !== false &&
    typeof value.outputDir === "string" &&
    value.outputDir.trim().length === 0
  ) {
    issues.push(error("output.outputDir", "output.outputDir cannot be empty when writeToFile is true.", value.outputDir));
  }

  if ("prettyJson" in value && typeof value.prettyJson !== "boolean") {
    issues.push(error("output.prettyJson", "output.prettyJson must be a boolean.", value.prettyJson));
  }

  return resultOf(issues);
}

export function validateQualityBaselineConfig(
  value: unknown,
): QualityConfigValidationResult {
  const issues: QualityConfigValidationIssue[] = [];

  if (!isObject(value)) {
    return resultOf([error(BASELINE_TEXT, "baseline must be an object.", value)]);
  }

  if ("enabled" in value && typeof value.enabled !== "boolean") {
    issues.push(error("baseline.enabled", "baseline.enabled must be a boolean.", value.enabled));
  }

  if ("path" in value && typeof value.path !== "string") {
    issues.push(error("baseline.path", "baseline.path must be a string.", value.path));
  }

  if (
    value.enabled === true &&
    typeof value.path === "string" &&
    value.path.trim().length === 0
  ) {
    issues.push(error("baseline.path", "baseline.path cannot be empty when baseline is enabled.", value.path));
  }

  if ("update" in value && typeof value.update !== "boolean") {
    issues.push(error("baseline.update", "baseline.update must be a boolean.", value.update));
  }

  if (value.enabled === false && value.update === true) {
    issues.push(warning("baseline.update", "baseline.update is true but baseline is disabled.", value.update));
  }

  return resultOf(issues);
}

export function validateQualityConfigKey(
  key: string,
  value: unknown,
): QualityConfigValidationResult {
  if (!VALID_TOP_LEVEL_KEYS.has(key)) {
    return resultOf([error(key, `Unknown quality config key: ${key}.`, value)]);
  }

  return validateQualityConfig({ [key]: value });
}

export function validateQualityConfig(
  config: unknown,
  options: QualityConfigValidationOptions = {},
): QualityConfigValidationResult {
  const issues: QualityConfigValidationIssue[] = [];

  if (!isObject(config)) {
    return resultOf([error("$", "Quality config must be an object.", config)]);
  }

  for (const key of Object.keys(config)) {
    if (!VALID_TOP_LEVEL_KEYS.has(key)) {
      issues.push(error(key, `Unknown quality config key: ${key}.`, config[key]));
    }
  }

  if (ROOTPATH_TEXT in config && config.rootPath !== undefined && typeof config.rootPath !== "string") {
    issues.push(error(ROOTPATH_TEXT, "rootPath must be a string.", config.rootPath));
  }

  if (CONFIGPATH_TEXT in config && config.configPath !== undefined && typeof config.configPath !== "string") {
    issues.push(error(CONFIGPATH_TEXT, "configPath must be a string.", config.configPath));
  }

  if (IGNOREPATH_TEXT in config && config.ignorePath !== undefined && typeof config.ignorePath !== "string") {
    issues.push(error(IGNOREPATH_TEXT, "ignorePath must be a string.", config.ignorePath));
  }

  if ("include" in config) {
    validateStringArray(config.include, "include", issues, {
      rejectEmptyEntries: true,
      warnWhenEmpty: true,
    });
  }

  if ("exclude" in config) {
    validateStringArray(config.exclude, "exclude", issues, {
      rejectEmptyEntries: true,
      warnWhenEmpty: true,
    });
  }

  if (INCLUDEGENERATED in config) {
    validateBoolean(config.includeGenerated, INCLUDEGENERATED, issues);
  }

  if (INCLUDETESTS in config) {
    validateBoolean(config.includeTests, INCLUDETESTS, issues);
  }

  if (MAXFILESIZEBYTES_TEXT in config) {
    if (typeof config.maxFileSizeBytes !== "number" || Number.isNaN(config.maxFileSizeBytes)) {
      issues.push(error(MAXFILESIZEBYTES_TEXT, "maxFileSizeBytes must be a number.", config.maxFileSizeBytes));
    } else if (config.maxFileSizeBytes < 0) {
      issues.push(error(MAXFILESIZEBYTES_TEXT, "maxFileSizeBytes cannot be negative.", config.maxFileSizeBytes));
    } else if (config.maxFileSizeBytes > 0 && config.maxFileSizeBytes < BYTES_PER_KIB) {
      issues.push(warning(MAXFILESIZEBYTES_TEXT, "maxFileSizeBytes is very small.", config.maxFileSizeBytes));
    } else if (config.maxFileSizeBytes > 50 * BYTES_PER_KIB * BYTES_PER_KIB) {
      issues.push(warning(MAXFILESIZEBYTES_TEXT, "maxFileSizeBytes is very large.", config.maxFileSizeBytes));
    }
  }

  if (
    FAILONSEVERITY_TEXT in config &&
    (typeof config.failOnSeverity !== "string" || !VALID_FAIL_ON_SEVERITIES.has(config.failOnSeverity))
  ) {
    issues.push(error(FAILONSEVERITY_TEXT, "failOnSeverity is not supported.", config.failOnSeverity));
  }

  if (ENABLEDRULES_TEXT in config) {
    validateStringArray(config.enabledRules, ENABLEDRULES_TEXT, issues, {
      rejectEmptyEntries: true,
    });

    if (
      Array.isArray(config.enabledRules) &&
      options.knownRuleIds &&
      options.allowUnknownRules !== true
    ) {
      const known = new Set(options.knownRuleIds);
      config.enabledRules.forEach((ruleId, index) => {
        if (typeof ruleId === "string" && !known.has(ruleId)) {
          issues.push(error(`enabledRules.${index}`, `Unknown enabled rule: ${ruleId}.`, ruleId));
        }
      });
    }
  }

  if (DISABLEDRULES_TEXT in config) {
    validateStringArray(config.disabledRules, DISABLEDRULES_TEXT, issues, {
      rejectEmptyEntries: true,
    });
  }

  if (Array.isArray(config.enabledRules) && Array.isArray(config.disabledRules)) {
    const disabled = new Set(config.disabledRules.filter((rule): rule is string => typeof rule === "string"));
    const overlap = config.enabledRules.filter(
      (rule): rule is string => typeof rule === "string" && disabled.has(rule),
    );

    if (overlap.length > 0) {
      issues.push(warning(DISABLEDRULES_TEXT, `The same rule is enabled and disabled: ${overlap.join(", ")}.`, overlap));
    }
  }

  if (RULEOVERRIDES_TEXT in config) {
    const result = validateQualityRuleOverrides(config.ruleOverrides);
    issues.push(...result.errors, ...result.warnings);
  }

  if ("output" in config) {
    const result = validateQualityOutputConfig(config.output);
    issues.push(...result.errors, ...result.warnings);
  }

  if (BASELINE_TEXT in config) {
    const result = validateQualityBaselineConfig(config.baseline);
    issues.push(...result.errors, ...result.warnings);
  }

  return resultOf(issues, config);
}

export function isValidQualityConfig(config: unknown): boolean {
  return validateQualityConfig(config).ok;
}

export function hasQualityConfigErrors(
  result: QualityConfigValidationResult,
): boolean {
  return result.errors.length > 0;
}

export function hasQualityConfigWarnings(
  result: QualityConfigValidationResult,
): boolean {
  return result.warnings.length > 0;
}

export function getQualityConfigValidationSummary(
  result: QualityConfigValidationResult,
): {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  message: string;
} {
  const errorCount = result.errors.length;
  const warningCount = result.warnings.length;

  return {
    ok: result.ok,
    errorCount,
    warningCount,
    message: `quality config validation ${result.ok ? "passed" : "failed"} with ${errorCount} error(s) and ${warningCount} warning(s).`,
  };
}

export function assertValidQualityConfig(config: QualityConfig): void {
  const result = validateQualityConfig(config);

  if (!result.ok) {
    const details = result.errors
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("\\n");

    throw new Error(`Invalid quality config${details ? `\\n${details}` : "."}`);
  }
}
