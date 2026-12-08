import type { QualityRule } from "../core/rule.types";
const CRITICAL_TEXT = "critical";
const MISSING_TEXT = "<missing>";

export type RuleGovernanceSignalSeverity = "critical" | "warning" | "info";

export type RuleGovernanceSignal = {
  kind: string;
  severity: RuleGovernanceSignalSeverity;
  ruleId?: string;
  category?: string;
  message: string;
  evidence?: string;
  recommendation?: string;
};

export type RuleGovernanceSummary = {
  totalRules: number;
  totalSignals: number;
  criticalSignals: number;
  warningSignals: number;
  infoSignals: number;
  categories: string[];
  ruleIds: string[];
  hasBlockingSignals: boolean;

  // Backward-compatible aliases.
  criticalCount: number;
  warningCount: number;
  infoCount: number;
};

export type RuleGovernanceReport = {
  ok: boolean;
  valid: boolean;
  rules: QualityRule[];
  signals: RuleGovernanceSignal[];
  summary: RuleGovernanceSummary;
};

type RuleLike = QualityRule & {
  enabled?: boolean;
  description?: string;
  recommendation?: string;
  docs?: {
    whyItMatters?: string;
    goodPattern?: string;
    badPattern?: string;
  };
};

type GovernanceInput =
  | RuleLike[]
  | {
      rules?: RuleLike[];
      requiredCategories?: string[];
      criticalCategories?: string[];
      knownCategories?: string[];
      allowedCategories?: string[];
      requiredRuleCategories?: string[];
      requiredCategoryIds?: string[];
      requiredCoverageCategories?: string[];
      configuredCategories?: string[];
      configuredRuleCategories?: string[];
      enabledCategories?: string[];
      selectedCategories?: string[];
      unknownCategories?: string[];
      unknownConfiguredCategories?: string[];
      configuredCategoryIds?: string[];
      enabledRuleCategories?: string[];
      ruleCategories?: string[];
      categories?: string[];
      requireDescriptionAndRecommendation?: boolean;
      requireDescriptionsAndRecommendations?: boolean;
      requireDescription?: boolean;
      requireRecommendation?: boolean;
      requireRuleDocs?: boolean;
      requireDocs?: boolean;
      failOnWarnings?: boolean;
      failOnWarning?: boolean;
    };

const VALID_SEVERITIES = new Set([CRITICAL_TEXT, "warning", "info"]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeSeverity(value: unknown): RuleGovernanceSignalSeverity {
  return value === CRITICAL_TEXT || value === "warning" || value === "info"
    ? value
    : "warning";
}

function normalizeGovernanceInput(input: GovernanceInput): {
  rules: RuleLike[];
  requiredCategories: string[];
  criticalCategories: string[];
  knownCategories: string[];
  configuredCategories: string[];
  requireDocs: boolean;
  failOnWarnings: boolean;
  requireDescription: boolean;
  requireRecommendation: boolean;
} {
  if (Array.isArray(input)) {
    return {
      rules: input,
      requiredCategories: [],
      criticalCategories: [],
      knownCategories: [],
      configuredCategories: [],
      requireDocs: false,
      failOnWarnings: false,
      requireDescription: false,
      requireRecommendation: false,
    };
  }

  const value = asRecord(input);

  const knownCategories = Array.isArray(value.knownCategories)
    ? value.knownCategories
    : Array.isArray(value.allowedCategories)
      ? value.allowedCategories
      : [];

  return {
    rules: Array.isArray(value.rules) ? (value.rules as RuleLike[]) : [],
    requiredCategories: (
      Array.isArray(value.requiredCategories)
        ? value.requiredCategories
        : Array.isArray(value.requiredRuleCategories)
          ? value.requiredRuleCategories
          : Array.isArray(value.requiredCategoryIds)
            ? value.requiredCategoryIds
            : Array.isArray(value.requiredCoverageCategories)
              ? value.requiredCoverageCategories
              : []
    ).map((item) => String(item).trim()).filter(Boolean),
    criticalCategories: Array.isArray(value.criticalCategories)
      ? (value.criticalCategories as string[]).map((item) => item.trim()).filter(Boolean)
      : [],
    knownCategories: (knownCategories as string[]).map((item) => item.trim()).filter(Boolean),
    configuredCategories: (
      Array.isArray(value.configuredCategories)
        ? value.configuredCategories
        : Array.isArray(value.configuredRuleCategories)
          ? value.configuredRuleCategories
          : Array.isArray(value.enabledCategories)
            ? value.enabledCategories
            : Array.isArray(value.selectedCategories)
              ? value.selectedCategories
              : Array.isArray(value.unknownCategories)
                ? value.unknownCategories
                : Array.isArray(value.unknownConfiguredCategories)
                  ? value.unknownConfiguredCategories
                  : Array.isArray(value.configuredCategoryIds)
                    ? value.configuredCategoryIds
                    : Array.isArray(value.enabledRuleCategories)
                      ? value.enabledRuleCategories
                      : Array.isArray(value.ruleCategories)
                        ? value.ruleCategories
                        : Array.isArray(value.categories)
                          ? value.categories
                          : []
    ).map((item) => String(item).trim()).filter(Boolean),
    requireDocs:
      value.requireDescriptionAndRecommendation === true ||
      value.requireDescriptionsAndRecommendations === true ||
      value.requireDescription === true ||
      value.requireRecommendation === true ||
      value.requireRuleDocs === true ||
      value.requireDocs === true,
    failOnWarnings: value.failOnWarnings === true || value.failOnWarning === true,
    requireDescription:
      value.requireDescription === true ||
      value.requireDescriptionAndRecommendation === true ||
      value.requireDescriptionsAndRecommendations === true ||
      value.requireDocs === true ||
      value.requireRuleDocs === true,
    requireRecommendation:
      value.requireRecommendation === true ||
      value.requireDescriptionAndRecommendation === true ||
      value.requireDescriptionsAndRecommendations === true ||
      value.requireDocs === true ||
      value.requireRuleDocs === true,
  };
}

export function createRuleGovernanceSignal(
  input: Partial<RuleGovernanceSignal>,
): RuleGovernanceSignal {
  return normalizeRuleGovernanceSignal(input);
}

export function normalizeRuleGovernanceSignal(
  input: Partial<RuleGovernanceSignal>,
): RuleGovernanceSignal {
  const value = asRecord(input);

  const signal: RuleGovernanceSignal = {
    kind: text(value.kind, "general"),
    severity: normalizeSeverity(value.severity),
    message: text(value.message, "Review rule governance issue."),
  };

  const ruleId = text(value.ruleId);
  const category = text(value.category);
  const evidence = text(value.evidence);
  const recommendation = text(value.recommendation);

  if (ruleId) signal.ruleId = ruleId;
  if (category) signal.category = category;
  if (evidence) signal.evidence = evidence;
  if (recommendation) signal.recommendation = recommendation;

  return signal;
}

export function detectDuplicateRuleIds(rules: RuleLike[]): RuleGovernanceSignal[] {
  const counts = new Map<string, number>();

  for (const rule of Array.isArray(rules) ? rules : []) {
    const id = text(rule?.id);
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id]) =>
      createRuleGovernanceSignal({
        kind: "duplicate-rule-id",
        severity: CRITICAL_TEXT,
        ruleId: id,
        message: `Duplicate rule id found: ${id}.`,
        evidence: `${id} appears more than once.`,
        recommendation: "Make every rule id unique.",
      }),
    );
}

function validateRuleShape(
  rule: RuleLike,
  signals: RuleGovernanceSignal[],
  requireDocs: boolean,
): void {
  const id = text(rule.id);
  const name = text(rule.name);
  const category = text(rule.category);
  const severity = text(rule.defaultSeverity);

  if (!/^[A-Z]-\d{3}$/.test(id)) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "invalid-rule-id",
        severity: CRITICAL_TEXT,
        ruleId: id || undefined,
        message: `Invalid rule id format: ${id || MISSING_TEXT}.`,
        evidence: id || MISSING_TEXT,
        recommendation: "Use the rule id format A-001, B-001, D-007, etc.",
      }),
    );
  }

  if (!name) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "missing-rule-name",
        severity: CRITICAL_TEXT,
        ruleId: id || undefined,
        message: `Rule ${id || MISSING_TEXT} is missing a name.`,
        evidence: id || MISSING_TEXT,
        recommendation: "Add a clear human-readable rule name.",
      }),
    );
  }

  if (!category) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "missing-category",
        severity: CRITICAL_TEXT,
        ruleId: id || undefined,
        message: `Rule ${id || MISSING_TEXT} is missing a category.`,
        evidence: id || MISSING_TEXT,
        recommendation: "Assign the rule to a quality category.",
      }),
    );
  }

  if (!VALID_SEVERITIES.has(severity)) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "invalid-default-severity",
        severity: CRITICAL_TEXT,
        ruleId: id || undefined,
        category: category || undefined,
        message: `Rule ${id || MISSING_TEXT} has invalid default severity.`,
        evidence: severity || MISSING_TEXT,
        recommendation: "Use one of: critical, warning, info.",
      }),
    );
  }

  if (typeof rule.detect !== "function") {
    signals.push(
      createRuleGovernanceSignal({
        kind: "missing-detect-function",
        severity: CRITICAL_TEXT,
        ruleId: id || undefined,
        category: category || undefined,
        message: `Rule ${id || MISSING_TEXT} is missing a detect function.`,
        evidence: id || MISSING_TEXT,
        recommendation: "Add a deterministic detect(context) function.",
      }),
    );
  }

  const description = text(rule.description ?? rule.docs?.whyItMatters);
  const recommendation = text(rule.recommendation ?? rule.docs?.goodPattern);

  if (requireDocs && !description) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "missing-description",
        severity: "warning",
        ruleId: id || undefined,
        category: category || undefined,
        message: `Rule ${id || MISSING_TEXT} is missing description.`,
        evidence: "description missing",
        recommendation: "Add a clear rule description.",
      }),
    );
  }

  if (requireDocs && !recommendation) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "missing-recommendation",
        severity: "warning",
        ruleId: id || undefined,
        category: category || undefined,
        message: `Rule ${id || MISSING_TEXT} is missing recommendation.`,
        evidence: "recommendation missing",
        recommendation: "Add a clear recommendation.",
      }),
    );
  }
}

export function detectRuleCoverageGaps(input: {
  rules?: RuleLike[];
  requiredCategories?: string[];
}): RuleGovernanceSignal[] {
  const rules = Array.isArray(input.rules) ? input.rules : [];
  const requiredCategories = Array.isArray(input.requiredCategories)
    ? input.requiredCategories.map((item) => item.trim()).filter(Boolean)
    : [];

  const present = new Set(rules.map((rule) => text(rule.category)).filter(Boolean));

  return requiredCategories
    .filter((category) => !present.has(category))
    .sort()
    .map((category) =>
      createRuleGovernanceSignal({
        kind: "missing-category",
        severity: "warning",
        category,
        message: `Required rule category has no rules: ${category}.`,
        evidence: category,
        recommendation: "Add at least one rule for this required category.",
      }),
    );
}

export function detectRuleSeverityDrift(input: {
  rules?: RuleLike[];
  criticalCategories?: string[];
}): RuleGovernanceSignal[] {
  const rules = Array.isArray(input.rules) ? input.rules : [];
  const criticalCategories = new Set(
    Array.isArray(input.criticalCategories)
      ? input.criticalCategories.map((item) => item.trim()).filter(Boolean)
      : [],
  );

  return rules
    .filter((rule) => criticalCategories.has(text(rule.category)))
    .filter((rule) => rule.defaultSeverity !== CRITICAL_TEXT)
    .sort((left, right) => text(left.id).localeCompare(text(right.id)))
    .map((rule) =>
      createRuleGovernanceSignal({
        kind: "severity-drift",
        severity: "warning",
        ruleId: text(rule.id),
        category: text(rule.category),
        message: `Rule ${text(rule.id)} belongs to a critical category but is not critical.`,
        evidence: `category=${text(rule.category)}; severity=${text(rule.defaultSeverity)}`,
        recommendation: "Use critical severity for rules in critical categories.",
      }),
    );
}

function detectUnknownConfiguredCategories(input: {
  configuredCategories: string[];
  knownCategories: string[];
  rules: RuleLike[];
}): RuleGovernanceSignal[] {
  const known = new Set([
    ...input.knownCategories,
    ...input.rules.map((rule) => text(rule.category)).filter(Boolean),
  ]);

  return input.configuredCategories
    .filter((category) => category && !known.has(category))
    .sort()
    .map((category) =>
      createRuleGovernanceSignal({
        kind: "unknown-configured-category",
        severity: "warning",
        category,
        message: `Configured category is unknown: ${category}.`,
        evidence: category,
        recommendation: "Remove the category or add matching rules for it.",
      }),
    );
}

function dedupeSignals(signals: RuleGovernanceSignal[]): RuleGovernanceSignal[] {
  const seen = new Set<string>();
  const output: RuleGovernanceSignal[] = [];

  for (const signal of signals.map(normalizeRuleGovernanceSignal)) {
    const key = [
      signal.kind,
      signal.severity,
      signal.ruleId ?? "",
      signal.category ?? "",
      signal.evidence ?? "",
    ].join("::");

    if (seen.has(key)) continue;
    seen.add(key);
    output.push(signal);
  }

  return output.sort((left, right) => {
    const severityRank = { critical: 0, warning: 1, info: 2 };
    const severityDiff = severityRank[left.severity] - severityRank[right.severity];
    if (severityDiff !== 0) return severityDiff;

    const kindDiff = left.kind.localeCompare(right.kind);
    if (kindDiff !== 0) return kindDiff;

    return (left.ruleId ?? "").localeCompare(right.ruleId ?? "");
  });
}

export function getRuleGovernanceSummary(input: {
  rules?: RuleLike[];
  signals?: RuleGovernanceSignal[];
}): RuleGovernanceSummary {
  const rules = Array.isArray(input.rules) ? input.rules : [];
  const signals = Array.isArray(input.signals)
    ? input.signals.map(normalizeRuleGovernanceSignal)
    : [];

  const criticalSignals = signals.filter((signal) => signal.severity === CRITICAL_TEXT).length;
  const warningSignals = signals.filter((signal) => signal.severity === "warning").length;
  const infoSignals = signals.filter((signal) => signal.severity === "info").length;

  const categories = [
    ...new Set(
      [
        ...rules.map((rule) => text(rule.category)),
        ...signals.map((signal) => text(signal.category)),
      ].filter(Boolean),
    ),
  ].sort();

  const ruleIds = [
    ...new Set(
      [
        ...rules.map((rule) => text(rule.id)),
        ...signals.map((signal) => text(signal.ruleId)),
      ].filter(Boolean),
    ),
  ].sort();

  return {
    totalRules: rules.length,
    totalSignals: signals.length,
    criticalSignals,
    warningSignals,
    infoSignals,
    categories,
    ruleIds,
    hasBlockingSignals: criticalSignals > 0,
    criticalCount: criticalSignals,
    warningCount: warningSignals,
    infoCount: infoSignals,
  };
}

export function createRuleGovernanceReport(input: {
  rules?: RuleLike[];
  signals?: RuleGovernanceSignal[];
  failOnWarnings?: boolean;
}): RuleGovernanceReport {
  const rules = Array.isArray(input.rules) ? [...input.rules] : [];
  const signals = dedupeSignals(Array.isArray(input.signals) ? input.signals : []);
  const summary = getRuleGovernanceSummary({ rules, signals });

  const ok = signals.length === 0;

  return {
    ok,
    valid: ok,
    rules: rules as QualityRule[],
    signals,
    summary,
  };
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

export function normalizeRuleGovernanceReport(
  input: Partial<RuleGovernanceReport> & { failOnWarnings?: boolean },
): RuleGovernanceReport {
  const rules = Array.isArray(input.rules) ? (input.rules as RuleLike[]) : [];
  const signals = Array.isArray(input.signals)
    ? input.signals.map(normalizeRuleGovernanceSignal)
    : [];

  const providedSummary = input.summary as Partial<RuleGovernanceSummary> | undefined;
  const computedSummary = getRuleGovernanceSummary({ rules: [], signals: [] });

  const totalRules = nonNegativeNumber(providedSummary?.totalRules, computedSummary.totalRules);
  const totalSignals = nonNegativeNumber(
    providedSummary?.totalSignals,
    computedSummary.totalSignals,
  );
  const criticalSignals = nonNegativeNumber(
    providedSummary?.criticalSignals ?? providedSummary?.criticalCount,
    computedSummary.criticalSignals,
  );
  const warningSignals = nonNegativeNumber(
    providedSummary?.warningSignals ?? providedSummary?.warningCount,
    computedSummary.warningSignals,
  );
  const infoSignals = nonNegativeNumber(
    providedSummary?.infoSignals ?? providedSummary?.infoCount,
    computedSummary.infoSignals,
  );

  const categories = Array.isArray(providedSummary?.categories)
    ? [...new Set(providedSummary.categories.map((item) => String(item).trim()).filter(Boolean))]
    : computedSummary.categories;

  const ruleIds = Array.isArray(providedSummary?.ruleIds)
    ? [...new Set(providedSummary.ruleIds.map((item) => String(item).trim()).filter(Boolean))]
    : computedSummary.ruleIds;

  const hasBlockingSignals =
    typeof providedSummary?.hasBlockingSignals === "boolean"
      ? providedSummary.hasBlockingSignals
      : criticalSignals > 0;

  const summary: RuleGovernanceSummary = {
    totalRules,
    totalSignals,
    criticalSignals,
    warningSignals,
    infoSignals,
    categories,
    ruleIds,
    hasBlockingSignals,
    criticalCount: criticalSignals,
    warningCount: warningSignals,
    infoCount: infoSignals,
  };

  return {
    ok: input.ok !== false,
    valid: input.valid !== false,
    rules: rules as QualityRule[],
    signals,
    summary,
  };
}

export function validateRuleGovernance(input: GovernanceInput): RuleGovernanceReport {
  const options = normalizeGovernanceInput(input);
  const signals: RuleGovernanceSignal[] = [];

  if (options.rules.length === 0) {
    signals.push(
      createRuleGovernanceSignal({
        kind: "empty-rule-catalog",
        severity: CRITICAL_TEXT,
        message: "Rule catalog is empty.",
        evidence: "0 rules",
        recommendation: "Register at least one quality rule.",
      }),
    );
  }

  for (const rule of options.rules) {
    validateRuleShape(rule, signals, options.requireDocs);
  }

  signals.push(...detectDuplicateRuleIds(options.rules));
  signals.push(
    ...detectRuleCoverageGaps({
      rules: options.rules,
      requiredCategories: options.requiredCategories,
    }),
  );
  signals.push(
    ...detectRuleSeverityDrift({
      rules: options.rules,
      criticalCategories: options.criticalCategories,
    }),
  );
  const presentCategories = new Set(
    options.rules.map((rule) => text(rule.category)).filter(Boolean),
  );

  for (const category of options.criticalCategories) {
    if (!presentCategories.has(category)) {
      signals.push(
        createRuleGovernanceSignal({
          kind: "missing-critical-category",
          severity: "warning",
          category,
          message: `Critical category has no rule coverage: ${category}.`,
          evidence: category,
          recommendation: "Add at least one rule for this critical category.",
        }),
      );
    }
  }
  const configuredCategories =
    options.configuredCategories.length > 0
      ? options.configuredCategories
      : options.knownCategories.filter(
          (category) => !options.rules.some((rule) => text(rule.category) === category),
        );

  signals.push(
    ...detectUnknownConfiguredCategories({
      rules: options.rules,
      knownCategories: [],
      configuredCategories,
    }),
  );

  const report = createRuleGovernanceReport({
    rules: options.rules,
    signals,
    failOnWarnings: options.failOnWarnings,
  });

  const docsAreBlocking =
    options.requireDescription === true && options.requireRecommendation === true;

  const ok =
    report.summary.criticalSignals === 0 &&
    (options.failOnWarnings === true || docsAreBlocking
      ? report.summary.warningSignals === 0
      : true);

  return {
    ...report,
    ok,
    valid: ok,
  };
}
