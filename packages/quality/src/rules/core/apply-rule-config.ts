import {
  classifyFindingRisk,
  fromLegacySeverity,
  isFindingImpact,
  toLegacySeverity,
  type FindingImpact,
} from "../../classification";

export type RuleConfigSeverity = "critical" | "warning" | "info";
export type RuleConfigConfidence = "confirmed" | "likely" | "possible";

export type RuleConfigOverride = {
  enabled?: boolean;
  impact?: FindingImpact;
  severity?: RuleConfigSeverity;
  confidence?: RuleConfigConfidence;
  reason?: string;
};

export type RuleConfig = {
  enabledRuleIds: string[];
  disabledRuleIds: string[];
  enabledCategories: string[];
  disabledCategories: string[];
  rules: Record<string, RuleConfigOverride>;
};

export type AppliedRuleConfigSummary = {
  enabledRuleCount: number;
  disabledRuleCount: number;
  enabledCategoryCount: number;
  disabledCategoryCount: number;
  overriddenRuleCount: number;
  warningCount: number;
};

export type AppliedRuleConfig = RuleConfig & {
  config: RuleConfig;
  overriddenRuleIds: string[];
  warnings: string[];
  summary: AppliedRuleConfigSummary;
};

type RuleLike = {
  id: string;
  category: string;
  enabled?: boolean;
  defaultImpact?: FindingImpact;
  defaultScope?: "local" | "component" | "cross-file" | "project";
  defaultSeverity?: RuleConfigSeverity;
  [key: string]: unknown;
};

type FindingLike = {
  ruleId: string;
  category?: string;
  impact?: FindingImpact;
  severity?: RuleConfigSeverity;
  confidence?: RuleConfigConfidence;
  evidenceStrength?: "weak" | "medium" | "strong";
  risk?: {
    version?: number;
    impact?: FindingImpact;
    confidence?: RuleConfigConfidence;
    evidenceStrength?: "weak" | "medium" | "strong";
    scope?: "local" | "component" | "cross-file" | "project";
    source?: string;
    reasons?: string[];
  };
  filePath?: string;
  [key: string]: unknown;
};

type RuleConfigInput = Partial<RuleConfig> & {
  rules?: Record<string, Partial<RuleConfigOverride>>;
};

export type ApplyRuleConfigInput = {
  rules?: RuleLike[];
  findings?: FindingLike[];
  config?: RuleConfigInput;
  options?: RuleConfigInput & {
    category?: string;
    [key: string]: unknown;
  };
};

export type ApplyRuleConfigResult = {
  rules: RuleLike[];
  findings: FindingLike[];
  appliedConfig: AppliedRuleConfig;
  summary: AppliedRuleConfigSummary;
};


const VALID_SEVERITIES = new Set<RuleConfigSeverity>([
  "critical",
  "warning",
  "info",
]);

const VALID_CONFIDENCE = new Set<RuleConfigConfidence>([
  "confirmed",
  "likely",
  "possible",
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return [
    ...new Set(
      value
        .map((item) => String(item).trim())
        .filter(Boolean),
    ),
  ];
}

function normalizePath(value: unknown): string | undefined {
  return typeof value === "string" ? value.replace(/\\/g, "/") : undefined;
}

function isValidSeverity(value: unknown): value is RuleConfigSeverity {
  return VALID_SEVERITIES.has(value as RuleConfigSeverity);
}

function isValidConfidence(value: unknown): value is RuleConfigConfidence {
  return VALID_CONFIDENCE.has(value as RuleConfigConfidence);
}

export function createRuleConfigOverride(
  input: Partial<RuleConfigOverride> = {},
): RuleConfigOverride {
  return normalizeRuleConfigOverride(input);
}

export function normalizeRuleConfigOverride(
  input: Partial<RuleConfigOverride> = {},
): RuleConfigOverride {
  const value = asRecord(input);
  const override: RuleConfigOverride = {};

  if (typeof value.enabled === "boolean") {
    override.enabled = value.enabled;
  }

  if (isValidSeverity(value.severity)) {
    override.severity = value.severity;
  }

  if (isFindingImpact(value.impact)) {
    override.impact = value.impact;
  }

  if (isValidConfidence(value.confidence)) {
    override.confidence = value.confidence;
  }

  const reason = cleanText(value.reason);
  if (reason) {
    override.reason = reason;
  }

  if (override.impact && !override.reason) {
    throw new Error("Rule impact overrides require a reason.");
  }

  return override;
}

export function normalizeRuleConfig(input: RuleConfigInput = {}): RuleConfig {
  const value = asRecord(input);
  const rawRules = asRecord(value.rules);
  const rules: Record<string, RuleConfigOverride> = {};

  for (const [ruleId, override] of Object.entries(rawRules)) {
    const normalizedId = ruleId.trim();
    if (!normalizedId) continue;

    const normalizedOverride = normalizeRuleConfigOverride(
      override as Partial<RuleConfigOverride>,
    );

    if (Object.keys(normalizedOverride).length > 0) {
      rules[normalizedId] = normalizedOverride;
    }
  }

  return {
    enabledRuleIds: cleanList(value.enabledRuleIds),
    disabledRuleIds: cleanList(value.disabledRuleIds),
    enabledCategories: cleanList(value.enabledCategories),
    disabledCategories: cleanList(value.disabledCategories),
    rules,
  };
}

export function getRuleConfigForRule(
  ruleId: string,
  config: RuleConfigInput = {},
): RuleConfigOverride | undefined {
  const normalized = normalizeRuleConfig(config);
  return normalized.rules[ruleId.trim()];
}

export function isRuleEnabledByConfig(
  ruleId: string,
  config: RuleConfigInput = {},
  category?: string,
): boolean {
  const normalized = normalizeRuleConfig(config);
  const normalizedRuleId = ruleId.trim();
  const normalizedCategory = category?.trim();

  const override = normalized.rules[normalizedRuleId];

  if (override?.enabled === false) return false;
  if (normalized.disabledRuleIds.includes(normalizedRuleId)) return false;
  if (
    normalizedCategory &&
    normalized.disabledCategories.includes(normalizedCategory)
  ) {
    return false;
  }

  if (normalized.enabledRuleIds.length > 0) {
    if (!normalized.enabledRuleIds.includes(normalizedRuleId)) return false;
  }

  if (normalized.enabledCategories.length > 0 && normalizedCategory) {
    if (!normalized.enabledCategories.includes(normalizedCategory)) return false;
  }

  if (override?.enabled === true) return true;

  return true;
}

export function shouldIncludeFindingByRuleConfig(
  finding: FindingLike,
  config: RuleConfigInput = {},
): boolean {
  return isRuleEnabledByConfig(finding.ruleId, config, finding.category);
}

export function applyRuleConfigToRules(input: {
  rules?: RuleLike[];
  config?: RuleConfigInput;
}): RuleLike[] {
  const rules = Array.isArray(input.rules) ? input.rules : [];
  const config = normalizeRuleConfig(input.config ?? {});

  return rules
    .filter((rule) => isRuleEnabledByConfig(rule.id, config, rule.category))
    .map((rule) => {
      const override = config.rules[rule.id];
      const legacyImpact = override?.severity
        ? fromLegacySeverity(override.severity)
        : undefined;
      const overrideImpact = override?.impact ?? legacyImpact;

      return {
        ...rule,
        enabled: override?.enabled ?? rule.enabled,
        ...(overrideImpact ? { defaultImpact: overrideImpact } : {}),
        defaultSeverity: overrideImpact
          ? toLegacySeverity(overrideImpact)
          : rule.defaultSeverity,
      };
    });
}

export function applyRuleConfigToFindings(input: {
  findings?: FindingLike[];
  config?: RuleConfigInput;
}): FindingLike[] {
  const findings = Array.isArray(input.findings) ? input.findings : [];
  const config = normalizeRuleConfig(input.config ?? {});

  return findings
    .filter((finding) => shouldIncludeFindingByRuleConfig(finding, config))
    .map((finding) => {
      const override = config.rules[finding.ruleId];
      const legacyImpact = override?.severity
        ? fromLegacySeverity(override.severity)
        : undefined;
      const overrideImpact = override?.impact ?? legacyImpact;
      const confidence = override?.confidence ?? finding.confidence ?? "possible";

      if (overrideImpact) {
        const existingRisk = finding.risk?.version === 2 ? finding.risk : undefined;
        const scope = existingRisk?.scope ?? "local";
        const evidenceStrength = existingRisk?.evidenceStrength ?? finding.evidenceStrength ?? "medium";
        const risk = classifyFindingRisk({
          impact: overrideImpact,
          confidence,
          evidenceStrength,
          scope,
          source: "config-override",
          reasons: [
            override?.reason ??
              `Legacy severity override ${override?.severity} mapped to ${overrideImpact} impact.`,
          ],
          legacySeverity: finding.severity,
        });

        return {
          ...finding,
          filePath: normalizePath(finding.filePath),
          impact: risk.impact,
          severity: toLegacySeverity(risk.impact),
          confidence: risk.confidence,
          evidenceStrength: risk.evidenceStrength,
          risk,
        };
      }

      return {
        ...finding,
        filePath: normalizePath(finding.filePath),
        confidence,
      };
    });
}

export function getAppliedRuleConfigSummary(input: {
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  enabledCategories?: string[];
  disabledCategories?: string[];
  overriddenRuleIds?: string[];
  warnings?: string[];
}): AppliedRuleConfigSummary {
  return {
    enabledRuleCount: cleanList(input.enabledRuleIds).length,
    disabledRuleCount: cleanList(input.disabledRuleIds).length,
    enabledCategoryCount: cleanList(input.enabledCategories).length,
    disabledCategoryCount: cleanList(input.disabledCategories).length,
    overriddenRuleCount: cleanList(input.overriddenRuleIds).length,
    warningCount: cleanList(input.warnings).length,
  };
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function normalizeAppliedRuleConfigSummary(
  input: unknown,
): AppliedRuleConfigSummary | undefined {
  const value = asRecord(input);

  if (Object.keys(value).length === 0) return undefined;

  return {
    enabledRuleCount: nonNegativeNumber(value.enabledRuleCount),
    disabledRuleCount: nonNegativeNumber(value.disabledRuleCount),
    enabledCategoryCount: nonNegativeNumber(value.enabledCategoryCount),
    disabledCategoryCount: nonNegativeNumber(value.disabledCategoryCount),
    overriddenRuleCount: nonNegativeNumber(value.overriddenRuleCount),
    warningCount: nonNegativeNumber(value.warningCount),
  };
}

export function createAppliedRuleConfig(
  input: Partial<AppliedRuleConfig> & { config?: RuleConfigInput } = {},
): AppliedRuleConfig {
  return normalizeAppliedRuleConfig(input);
}

export function normalizeAppliedRuleConfig(
  input: Partial<AppliedRuleConfig> & { config?: RuleConfigInput } = {},
): AppliedRuleConfig {
  const config = normalizeRuleConfig(input.config ?? {});
  const overriddenRuleIds =
    input.overriddenRuleIds !== undefined
      ? cleanList(input.overriddenRuleIds)
      : Object.keys(config.rules).sort();

  const warnings = cleanList(input.warnings);

  const applied: AppliedRuleConfig = {
    config,
    enabledRuleIds: cleanList(input.enabledRuleIds ?? config.enabledRuleIds),
    disabledRuleIds: cleanList(input.disabledRuleIds ?? config.disabledRuleIds),
    enabledCategories: cleanList(input.enabledCategories ?? config.enabledCategories),
    disabledCategories: cleanList(
      input.disabledCategories ?? config.disabledCategories,
    ),
    rules: config.rules,
    overriddenRuleIds,
    warnings,
    summary:
      normalizeAppliedRuleConfigSummary(input.summary) ??
      getAppliedRuleConfigSummary({
        enabledRuleIds: cleanList(input.enabledRuleIds ?? config.enabledRuleIds),
        disabledRuleIds: cleanList(input.disabledRuleIds ?? config.disabledRuleIds),
        enabledCategories: cleanList(input.enabledCategories ?? config.enabledCategories),
        disabledCategories: cleanList(
          input.disabledCategories ?? config.disabledCategories,
        ),
        overriddenRuleIds,
        warnings,
      }),
  };

  return applied;
}

function collectConfigWarnings(
  rules: RuleLike[],
  config: RuleConfig,
): string[] {
  const warnings: string[] = [];
  const knownRuleIds = new Set(rules.map((rule) => rule.id));
  const knownCategories = new Set(rules.map((rule) => rule.category));

  for (const ruleId of [
    ...config.enabledRuleIds,
    ...config.disabledRuleIds,
    ...Object.keys(config.rules),
  ]) {
    if (!knownRuleIds.has(ruleId)) {
      warnings.push(`Configured rule id not found: ${ruleId}`);
    }
  }

  for (const category of [
    ...config.enabledCategories,
    ...config.disabledCategories,
  ]) {
    if (!knownCategories.has(category)) {
      warnings.push(`Configured category not found: ${category}`);
    }
  }

  for (const [ruleId, override] of Object.entries(config.rules)) {
    if (override.severity) {
      warnings.push(
        `Rule ${ruleId} uses deprecated severity override; use impact with reason instead.`,
      );
    }
  }

  return [...new Set(warnings)];
}

export function applyRuleConfig(input: ApplyRuleConfigInput): ApplyRuleConfigResult {
  const rules = Array.isArray(input.rules) ? input.rules : [];
  const findings = Array.isArray(input.findings) ? input.findings : [];
  const config = normalizeRuleConfig(input.config ?? input.options ?? {});
  const warnings = collectConfigWarnings(rules, config);

  const appliedConfig = normalizeAppliedRuleConfig({
    config,
    enabledRuleIds: config.enabledRuleIds,
    disabledRuleIds: config.disabledRuleIds,
    enabledCategories: config.enabledCategories,
    disabledCategories: config.disabledCategories,
    overriddenRuleIds: Object.keys(config.rules).sort(),
    warnings,
  });

  const appliedRules = applyRuleConfigToRules({ rules, config });
  const appliedFindings = applyRuleConfigToFindings({ findings, config });

  return {
    rules: appliedRules,
    findings: appliedFindings,
    appliedConfig,
    summary: appliedConfig.summary,
  };
}

/**
 * Backward-compatible internal helper retained for older call sites.
 */
export function getRuleConfigDecisions(input: ApplyRuleConfigInput): ApplyRuleConfigResult {
  return applyRuleConfig(input);
}
