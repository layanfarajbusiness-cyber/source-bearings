import type {
  QualityRule,
  RuleCategory,
  RuleMaturity,
  Severity,
} from "../core/rule.types";
import {
  getAllQualityRules,
  getRuleById as getManifestRuleById,
} from "./rule-manifest";
import { runRules, type RuleExecutionContext } from "../core/run-rules";
import type { Finding } from "../../findings/finding.types";
const UNNAMED_RULE_TEXT = "Unnamed rule";
const PRESERVE_TEXT = "preserve";
const FUNCTION_TEXT = "function";
const RULE_SCORE_20 = 20;
const RULE_SCORE_30 = 30;
const RULE_SCORE_40 = 40;
const RULE_SCORE_50 = 50;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_999 = 999;

const CATEGORY_TEXT = "category";

type RuleRecord = Record<string, unknown>;

type RegistryRule = RuleRecord & {
  id: string;
  name: string;
  category: string;
  defaultSeverity: Severity;
  enabled?: boolean;
  maturity?: RuleMaturity | string;
  supportsSingleFile?: boolean;
  supportsCrossFile?: boolean;
  detect?: (context: unknown) => Finding[];
};

export type RuleRegistryEntry = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: Severity;
  enabled: boolean;
  source?: string;
  tags: string[];
  rule: unknown;
  registeredAt?: string;
  metadata: Record<string, unknown>;
};

export type RuleRegistrySummary = {
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  criticalRules: number;
  warningRules: number;
  infoRules: number;
  categories: string[];
};

export type RuleRegistry = {
  name: "procli-quality-rule-registry";
  version: number;
  rules: RegistryRule[];
  entries: RuleRegistryEntry[];
  byId: Map<string, RegistryRule>;
  byCategory: Map<string, RegistryRule[]>;
  byMaturity: Map<string, RegistryRule[]>;
  summary: RuleRegistrySummary;
  metadata: Record<string, unknown>;
};

export type RuleRegistryFilter = {
  category?: RuleCategory | string | "all";
  maturity?: RuleMaturity | string | "all";
  severity?: Severity | "all";
  includeExperimental?: boolean;
  includeHeuristic?: boolean;
  ruleIds?: string[];
  excludeRuleIds?: string[];
  supportsSingleFile?: boolean;
  supportsCrossFile?: boolean;
};

type BuildRegistryOptions = {
  dedupeById: boolean;
  orderMode: "category" | "preserve";
  normalizeRules: boolean;
  categories?: string[];
};

export function createRuleRegistry(
  input:
    | unknown[]
    | {
        rules?: unknown[];
        metadata?: Record<string, unknown>;
        categories?: unknown;
      } = [],
): RuleRegistry {
  const normalizedInput = Array.isArray(input)
    ? { rules: input, metadata: {}, categories: [] }
    : isRecord(input)
      ? {
          rules: Array.isArray(input.rules) ? input.rules : [],
          metadata: cloneRecord(input.metadata),
          categories: normalizeStringList(input.categories),
        }
      : { rules: [], metadata: {}, categories: [] };

  return buildRuleRegistry(normalizedInput, {
    dedupeById: true,
    orderMode: CATEGORY_TEXT,
    normalizeRules: false,
    categories: normalizedInput.categories,
  });
}

export function createRuleRegistryEntry(
  input: Partial<RuleRegistryEntry> & {
    rule?: unknown;
    source?: string;
    tags?: unknown;
  } = {},
): RuleRegistryEntry {
  return normalizeRuleRegistryEntry(input);
}

export function normalizeRuleRegistryEntry(
  input: Partial<RuleRegistryEntry> & {
    rule?: unknown;
    source?: string;
    tags?: unknown;
  } = {},
): RuleRegistryEntry {
  const ruleRecord = isRecord(input.rule) ? input.rule : {};

  return {
    id: normalizeId(input.id ?? ruleRecord.id, "unknown"),
    name: normalizeText(input.name ?? ruleRecord.name, UNNAMED_RULE_TEXT),
    category: normalizeText(input.category ?? ruleRecord.category, "general"),
    defaultSeverity: normalizeSeverity(
      input.defaultSeverity ?? ruleRecord.defaultSeverity,
    ),
    enabled:
      typeof input.enabled === "boolean"
        ? input.enabled
        : ruleRecord.enabled !== false,
    source: normalizeOptionalText(input.source),
    tags: normalizeStringList(input.tags),
    rule: input.rule,
    registeredAt: normalizeOptionalText(input.registeredAt),
    metadata: cloneRecord(input.metadata),
  };
}

export function normalizeRuleRegistry(
  input: {
    rules?: unknown[];
    entries?: RuleRegistryEntry[];
    metadata?: Record<string, unknown>;
    categories?: unknown;
    summary?: {
      categories?: unknown;
    };
  } = {},
): RuleRegistry {
  const entries = Array.isArray(input.entries) ? input.entries : [];

  const sourceRules =
    Array.isArray(input.rules) && input.rules.length > 0
      ? input.rules
      : entries.map((entry) => entry.rule);

  const explicitCategories = [
    ...normalizeStringList(input.categories),
    ...normalizeStringList(input.summary?.categories),
    ...entries.map((entry) => normalizeId(entry.category)).filter(Boolean),
  ];

  return buildRuleRegistry(
    {
      rules: sourceRules,
      metadata: cloneRecord(input.metadata),
      categories: explicitCategories,
    },
    {
      dedupeById: false,
      orderMode: CATEGORY_TEXT,
      normalizeRules: true,
      categories: explicitCategories,
    },
  );
}

export function registerRule(registry: RuleRegistry, rule: unknown): RuleRegistry {
  const incomingId = normalizeId(readRuleId(rule));

  const existingRules = getAllRules(registry).filter(
    (existingRule) => normalizeId(existingRule.id) !== incomingId,
  );

  return buildRuleRegistry(
    {
      rules: [...existingRules, rule],
      metadata: cloneRecord(registry.metadata),
      categories: registry.summary.categories,
    },
    {
      dedupeById: true,
      orderMode: CATEGORY_TEXT,
      normalizeRules: false,
      categories: registry.summary.categories,
    },
  );
}

export function registerRules(
  registry: RuleRegistry,
  rules: unknown[],
): RuleRegistry {
  return buildRuleRegistry(
    {
      rules: [...getAllRules(registry), ...(Array.isArray(rules) ? rules : [])],
      metadata: cloneRecord(registry.metadata),
      categories: registry.summary.categories,
    },
    {
      dedupeById: true,
      orderMode: PRESERVE_TEXT,
      normalizeRules: false,
      categories: registry.summary.categories,
    },
  );
}

export function unregisterRule(
  registry: RuleRegistry,
  ruleId: string,
): RuleRegistry {
  const normalizedId = normalizeId(ruleId);

  return buildRuleRegistry(
    {
      rules: getAllRules(registry).filter(
        (rule) => normalizeId(rule.id) !== normalizedId,
      ),
      metadata: cloneRecord(registry.metadata),
      categories: registry.summary.categories,
    },
    {
      dedupeById: true,
      orderMode: PRESERVE_TEXT,
      normalizeRules: false,
      categories: registry.summary.categories,
    },
  );
}

export function getAllRules(registry: RuleRegistry): RegistryRule[] {
  return Array.isArray(registry?.rules) ? [...registry.rules] : [];
}

export function getEnabledRules(registry: RuleRegistry): RegistryRule[] {
  return getAllRules(registry).filter((rule) => rule.enabled !== false);
}

export function getRuleById(
  registryOrRuleId: RuleRegistry | string,
  maybeRuleId?: string,
): RegistryRule | QualityRule | undefined {
  if (typeof registryOrRuleId === "string") {
    return getManifestRuleById(registryOrRuleId);
  }

  return registryOrRuleId.byId.get(normalizeId(maybeRuleId));
}

export function hasRule(registry: RuleRegistry, ruleId: string): boolean {
  return registry.byId.has(normalizeId(ruleId));
}

export function getRulesByCategory(
  registry: RuleRegistry,
  category: string,
): RegistryRule[] {
  return [...(registry.byCategory.get(normalizeId(category)) ?? [])];
}

export function runRegisteredRules(
  registry: RuleRegistry,
  context: Partial<Omit<RuleExecutionContext, "options">> & {
    ruleIds?: string[];
    selectedRuleIds?: string[];
    includeRuleIds?: string[];
    excludeRuleIds?: string[];
    enabledRuleIds?: string[];
    disabledRuleIds?: string[];
    options?: Record<string, unknown>;
  } = {},
  executionOptions: {
    ruleIds?: string[];
    selectedRuleIds?: string[];
    includeRuleIds?: string[];
    excludeRuleIds?: string[];
    enabledRuleIds?: string[];
    disabledRuleIds?: string[];
  } = {},
): Finding[] {
  const contextOptions = isRecord(context.options) ? context.options : {};

  const selectedRuleIds = normalizeStringList(
    executionOptions.ruleIds ??
      executionOptions.selectedRuleIds ??
      executionOptions.includeRuleIds ??
      executionOptions.enabledRuleIds ??
      context.ruleIds ??
      context.selectedRuleIds ??
      context.includeRuleIds ??
      context.enabledRuleIds ??
      contextOptions.ruleIds ??
      contextOptions.selectedRuleIds ??
      contextOptions.includeRuleIds ??
      contextOptions.enabledRuleIds,
  );

  const excludedRuleIds = normalizeStringList(
    executionOptions.excludeRuleIds ??
      executionOptions.disabledRuleIds ??
      context.excludeRuleIds ??
      context.disabledRuleIds ??
      contextOptions.excludeRuleIds ??
      contextOptions.disabledRuleIds,
  );

  let rules = getEnabledRules(registry);

  if (selectedRuleIds.length > 0) {
    const selected = new Set(selectedRuleIds);
    rules = rules.filter((rule) => selected.has(normalizeId(rule.id)));
  }

  if (excludedRuleIds.length > 0) {
    const excluded = new Set(excludedRuleIds);
    rules = rules.filter((rule) => !excluded.has(normalizeId(rule.id)));
  }

  return runRules({
    rules,
    context: {
      ...context,
      enabledRuleIds: [],
      disabledRuleIds: [],
      options: {
        ...contextOptions,
        ruleIds: [],
        selectedRuleIds: [],
        includeRuleIds: [],
        excludeRuleIds: [],
        enabledRuleIds: [],
        disabledRuleIds: [],
      },
    },
  }).findings;
}

export function validateRuleRegistry(
  registry: RuleRegistry | undefined,
): { ok: boolean; errors: string[]; warnings: string[] } {
  if (!registry || !Array.isArray(registry.rules)) {
    return {
      ok: false,
      errors: ["Rule registry is missing or invalid."],
      warnings: [],
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();

  for (const rule of registry.rules) {
    const id = normalizeId(rule.id);

    if (!id) {
      errors.push("Rule id is required.");
      continue;
    }

    if (!/^[A-Z]-[0-9]{3}$/.test(id)) {
      errors.push(`Rule id has invalid format: ${id}`);
    }

    if (seenIds.has(id)) {
      errors.push(`Duplicate rule id detected: ${id}`);
    }

    seenIds.add(id);

    if (typeof rule.detect !== FUNCTION_TEXT) {
      errors.push(`Rule ${id} must provide a detect function.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

export function getQualityRuleRegistry(): RuleRegistry {
  return cloneRegistry(qualityRuleRegistry);
}

export function getRegisteredRules(filter: RuleRegistryFilter = {}): QualityRule[] {
  return filterRules(qualityRuleRegistry.rules as unknown as QualityRule[], filter);
}

export function getRegisteredRuleById(ruleId: string): QualityRule | undefined {
  return (
    (qualityRuleRegistry.byId.get(normalizeId(ruleId)) as
      | QualityRule
      | undefined) ?? getManifestRuleById(ruleId)
  );
}

export function requireRegisteredRule(ruleId: string): QualityRule {
  const rule = getRegisteredRuleById(ruleId);

  if (!rule) {
    throw new Error(`Unknown quality rule id: ${ruleId}`);
  }

  return rule;
}

export function hasRegisteredRule(ruleId: string): boolean {
  return qualityRuleRegistry.byId.has(normalizeId(ruleId));
}

export function getRegisteredRuleIds(): string[] {
  return qualityRuleRegistry.rules.map((rule) => rule.id);
}

export function getRegisteredRulesByCategory(category: RuleCategory): QualityRule[] {
  return getRulesByCategory(
    qualityRuleRegistry,
    category,
  ) as unknown as QualityRule[];
}

export function getRegisteredRulesByMaturity(maturity: RuleMaturity): QualityRule[] {
  return [
    ...(qualityRuleRegistry.byMaturity.get(normalizeId(maturity)) ?? []),
  ] as unknown as QualityRule[];
}

export function getStableRegisteredRules(): QualityRule[] {
  return getRegisteredRulesByMaturity("stable");
}

export function getHeuristicRegisteredRules(): QualityRule[] {
  return getRegisteredRulesByMaturity("heuristic");
}

export function getExperimentalRegisteredRules(): QualityRule[] {
  return getRegisteredRulesByMaturity("experimental");
}

export function getSingleFileRules(): QualityRule[] {
  return qualityRuleRegistry.rules.filter(
    (rule) => rule.supportsSingleFile,
  ) as unknown as QualityRule[];
}

export function getCrossFileRules(): QualityRule[] {
  return qualityRuleRegistry.rules.filter(
    (rule) => rule.supportsCrossFile,
  ) as unknown as QualityRule[];
}

export function filterRules(
  rules: QualityRule[],
  filter: RuleRegistryFilter = {},
): QualityRule[] {
  return [...rules].filter((rule) => {
    const record = rule as unknown as RegistryRule;

    if (
      filter.category &&
      filter.category !== "all" &&
      normalizeId(record.category) !== normalizeId(filter.category)
    ) {
      return false;
    }

    if (
      filter.maturity &&
      filter.maturity !== "all" &&
      normalizeId(record.maturity) !== normalizeId(filter.maturity)
    ) {
      return false;
    }

    if (
      filter.severity &&
      filter.severity !== "all" &&
      record.defaultSeverity !== filter.severity
    ) {
      return false;
    }

    if (filter.includeExperimental === false && record.maturity === "experimental") {
      return false;
    }

    if (filter.includeHeuristic === false && record.maturity === "heuristic") {
      return false;
    }

    if (
      filter.ruleIds &&
      filter.ruleIds.length > 0 &&
      !normalizeStringList(filter.ruleIds).includes(normalizeId(record.id))
    ) {
      return false;
    }

    if (
      filter.excludeRuleIds &&
      normalizeStringList(filter.excludeRuleIds).includes(normalizeId(record.id))
    ) {
      return false;
    }

    if (
      typeof filter.supportsSingleFile === "boolean" &&
      Boolean(record.supportsSingleFile) !== filter.supportsSingleFile
    ) {
      return false;
    }

    if (
      typeof filter.supportsCrossFile === "boolean" &&
      Boolean(record.supportsCrossFile) !== filter.supportsCrossFile
    ) {
      return false;
    }

    return true;
  });
}

export function summarizeRuleRegistry(
  rules: QualityRule[] = qualityRuleRegistry.rules as unknown as QualityRule[],
): RuleRegistrySummary {
  return createRegistrySummary(rules as unknown as RegistryRule[]);
}

export function assertRuleRegistryIsValid(
  registry: RuleRegistry = qualityRuleRegistry,
): void {
  const validation = validateRuleRegistry(registry);

  if (!validation.ok) {
    throw new Error(`Invalid rule registry: ${validation.errors.join("; ")}`);
  }
}

export function formatRuleRegistrySummary(
  summary: RuleRegistrySummary = qualityRuleRegistry.summary,
): string {
  return [
    `Total rules: ${summary.totalRules}`,
    `Enabled rules: ${summary.enabledRules}`,
    `Disabled rules: ${summary.disabledRules}`,
    `Critical rules: ${summary.criticalRules}`,
    `Warning rules: ${summary.warningRules}`,
    `Info rules: ${summary.infoRules}`,
    `Categories: ${summary.categories.join(", ") || "none"}`,
  ].join("\n");
}

export const qualityRuleRegistry: RuleRegistry = createRuleRegistry(
  getAllQualityRules(),
);

function buildRuleRegistry(
  input: {
    rules?: unknown[];
    metadata?: Record<string, unknown>;
    categories?: unknown;
  } = {},
  options: BuildRegistryOptions,
): RuleRegistry {
  const rules = normalizeRules(input.rules ?? [], options);
  const byId = new Map<string, RegistryRule>();
  const byCategory = new Map<string, RegistryRule[]>();
  const byMaturity = new Map<string, RegistryRule[]>();
  const entries: RuleRegistryEntry[] = [];

  for (const rule of rules) {
    byId.set(rule.id, rule);
    appendToMap(byCategory, rule.category, rule);
    appendToMap(byMaturity, normalizeText(rule.maturity, "stable"), rule);

    entries.push(
      normalizeRuleRegistryEntry({
        rule,
        id: rule.id,
        name: rule.name,
        category: rule.category,
        defaultSeverity: rule.defaultSeverity,
        enabled: rule.enabled !== false,
        tags: normalizeStringList(rule.tags),
        metadata: isRecord(rule.metadata) ? cloneRecord(rule.metadata) : {},
      }),
    );
  }

  return {
    name: "procli-quality-rule-registry",
    version: 1,
    rules,
    entries,
    byId,
    byCategory,
    byMaturity,
    summary: createRegistrySummary(rules, options.categories),
    metadata: cloneRecord(input.metadata),
  };
}

function normalizeRules(
  values: unknown,
  options: BuildRegistryOptions,
): RegistryRule[] {
  const sourceValues = Array.isArray(values) ? values : [];
  const rules: RegistryRule[] = [];

  for (const value of sourceValues) {
    if (!isRecord(value)) continue;

    const rule = options.normalizeRules
      ? normalizeRule(value)
      : coerceCleanRule(value);

    if (options.dedupeById) {
      const existingIndex = rules.findIndex(
        (existingRule) => normalizeId(existingRule.id) === normalizeId(rule.id),
      );

      if (existingIndex >= 0) {
        rules[existingIndex] = rule;
        continue;
      }
    }

    rules.push(rule);
  }

  if (options.orderMode === CATEGORY_TEXT) {
    return [...rules].sort(compareRules);
  }

  return rules;
}

function normalizeRule(value: unknown): RegistryRule {
  const record = isRecord(value) ? value : {};

  return {
    ...record,
    id: normalizeId(record.id, "unknown"),
    name: normalizeText(record.name, UNNAMED_RULE_TEXT),
    category: normalizeText(record.category, "general"),
    defaultSeverity: normalizeSeverity(record.defaultSeverity),
    enabled: record.enabled !== false,
    maturity: normalizeText(record.maturity, "stable") as RuleMaturity,
    supportsSingleFile: Boolean(record.supportsSingleFile),
    supportsCrossFile: Boolean(record.supportsCrossFile),
    detect:
      typeof record.detect === FUNCTION_TEXT
        ? (record.detect as (context: unknown) => Finding[])
        : undefined,
  };
}

function coerceCleanRule(value: RuleRecord): RegistryRule {
  const id = normalizeId(value.id, "unknown");
  const name = normalizeText(value.name, UNNAMED_RULE_TEXT);
  const category = normalizeText(value.category, "general");
  const defaultSeverity = normalizeSeverity(value.defaultSeverity);
  const maturity = normalizeText(value.maturity, "stable") as RuleMaturity;

  const alreadyClean =
    value.id === id &&
    value.name === name &&
    value.category === category &&
    value.defaultSeverity === defaultSeverity &&
    (value.enabled === undefined || typeof value.enabled === "boolean") &&
    (value.maturity === undefined || value.maturity === maturity);

  if (alreadyClean) {
    return value as RegistryRule;
  }

  return {
    ...value,
    id,
    name,
    category,
    defaultSeverity,
    enabled: value.enabled !== false,
    maturity,
    supportsSingleFile: Boolean(value.supportsSingleFile),
    supportsCrossFile: Boolean(value.supportsCrossFile),
    detect:
      typeof value.detect === FUNCTION_TEXT
        ? (value.detect as (context: unknown) => Finding[])
        : undefined,
  };
}

function createRegistrySummary(
  rules: RegistryRule[],
  explicitCategories: unknown = [],
): RuleRegistrySummary {
  const categories = [
    ...new Set([
      ...normalizeStringList(explicitCategories),
      ...rules.map((rule) => normalizeId(rule.category, "general")),
    ]),
  ].sort();

  return {
    totalRules: rules.length,
    enabledRules: rules.filter((rule) => rule.enabled !== false).length,
    disabledRules: rules.filter((rule) => rule.enabled === false).length,
    criticalRules: rules.filter((rule) => rule.defaultSeverity === "critical").length,
    warningRules: rules.filter((rule) => rule.defaultSeverity === "warning").length,
    infoRules: rules.filter((rule) => rule.defaultSeverity === "info").length,
    categories,
  };
}

function cloneRegistry(registry: RuleRegistry): RuleRegistry {
  return {
    name: registry.name,
    version: registry.version,
    rules: [...registry.rules],
    entries: [...registry.entries],
    byId: new Map(registry.byId),
    byCategory: cloneMapOfArrays(registry.byCategory),
    byMaturity: cloneMapOfArrays(registry.byMaturity),
    summary: {
      ...registry.summary,
      categories: [...registry.summary.categories],
    },
    metadata: cloneRecord(registry.metadata),
  };
}

function appendToMap<T>(map: Map<string, T[]>, key: string, value: T): void {
  if (!map.has(key)) {
    map.set(key, []);
  }

  map.get(key)?.push(value);
}

function cloneMapOfArrays<T>(map: Map<string, T[]>): Map<string, T[]> {
  return new Map([...map.entries()].map(([key, value]) => [key, [...value]]));
}

function compareRules(left: RegistryRule, right: RegistryRule): number {
  const leftCategoryRank = categoryRank(left.category);
  const rightCategoryRank = categoryRank(right.category);

  if (leftCategoryRank !== rightCategoryRank) {
    return leftCategoryRank - rightCategoryRank;
  }

  return normalizeId(left.id).localeCompare(normalizeId(right.id));
}

function categoryRank(category: unknown): number {
  const value = normalizeId(category).toLowerCase();

  const ranks: Record<string, number> = {
    api: 10,
    maintainability: RULE_SCORE_20,
    ui: RULE_SCORE_30,
    architecture: RULE_SCORE_40,
    performance: RULE_SCORE_50,
    testing: RULE_SCORE_60,
    structure: RULE_SCORE_70,
    general: RULE_SCORE_999,
  };

  return ranks[value] ?? HTTP_STATUS_500;
}

function readRuleId(rule: unknown): unknown {
  return isRecord(rule) ? rule.id : undefined;
}

function normalizeId(value: unknown, fallback = ""): string {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : fallback;
}

function normalizeText(value: unknown, fallback: string): string {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : fallback;
}

function normalizeOptionalText(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : undefined;
}

function normalizeSeverity(value: unknown): Severity {
  if (value === "critical" || value === "warning" || value === "info") {
    return value;
  }

  return "warning";
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const output: string[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    const normalized = normalizeId(item);

    if (!normalized || seen.has(normalized)) continue;

    seen.add(normalized);
    output.push(normalized);
  }

  return output;
}

function cloneRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? { ...value } : {};
}

function isRecord(value: unknown): value is RuleRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
