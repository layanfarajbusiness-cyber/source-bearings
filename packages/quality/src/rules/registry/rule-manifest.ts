import type { QualityRule } from "../core/rule.types";
const CRITICAL_TEXT = "critical";

export type RuleManifestSeverity = "critical" | "warning" | "info";

export type RuleManifestEntry = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: RuleManifestSeverity;
  
  enabled: boolean;
  description?: string;
  recommendation?: string;
  tags: string[];
  source?: string;
};

export type RuleManifestSummary = {
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  criticalRules: number;
  warningRules: number;
  infoRules: number;
  categories: string[];
  byCategory: Record<string, number>;
};

export type RuleManifest = {
  schemaVersion: string;
  generatedAt: string;
  entries: RuleManifestEntry[];
  summary: RuleManifestSummary;
  metadata: Record<string, unknown>;
};

export type RuleManifestValidationResult = {
  ok: boolean;
  valid: boolean;
  errors: string[];
  warnings: string[];
};

type RuleLike = QualityRule & {
  enabled?: boolean;
  description?: string;
  recommendation?: string;
  tags?: string[];
  source?: string;
  docs?: {
    whyItMatters?: string;
    goodPattern?: string;
    badPattern?: string;
  };
};

type WorkspaceInput =
  | RuleLike[]
  | {
      rules?: RuleLike[];
      generatedAt?: string;
      schemaVersion?: string;
      enabledOnly?: boolean;
      includeDisabled?: boolean;
      metadata?: Record<string, unknown>;
    };

type NormalizedManifestEntry = RuleManifestEntry & {
  __rawDefaultSeverity?: unknown;
  __rawName?: unknown;
  __rawCategory?: unknown;
  __rawDescription?: unknown;
  __rawRecommendation?: unknown;
};

const MANIFEST_SCHEMA_VERSION = "1.0.0";
const DEFAULT_GENERATED_AT = new Date(0).toISOString();
const VALID_SEVERITIES = new Set<RuleManifestSeverity>([
  CRITICAL_TEXT,
  "warning",
  "info",
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeSeverity(value: unknown): RuleManifestSeverity {
  return value === CRITICAL_TEXT || value === "warning" || value === "info"
    ? value
    : "warning";
}

function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return [...new Set(value.map((tag) => String(tag).trim()).filter(Boolean))];
}

function readEntries(
  manifestOrEntries: RuleManifest | RuleManifestEntry[],
): RuleManifestEntry[] {
  if (Array.isArray(manifestOrEntries)) return manifestOrEntries;
  return Array.isArray(manifestOrEntries.entries) ? manifestOrEntries.entries : [];
}

function normalizeManifestInput(input: WorkspaceInput): {
  rules: RuleLike[];
  generatedAt: string;
  schemaVersion: string;
  enabledOnly: boolean;
  includeDisabled: boolean;
  metadata: Record<string, unknown>;
} {
  if (Array.isArray(input)) {
    return {
      rules: input,
      generatedAt: DEFAULT_GENERATED_AT,
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      enabledOnly: false,
      includeDisabled: true,
      metadata: {},
    };
  }

  const value = asRecord(input);

  return {
    rules: Array.isArray(value.rules) ? (value.rules as RuleLike[]) : [],
    generatedAt: text(value.generatedAt, DEFAULT_GENERATED_AT),
    schemaVersion: text(value.schemaVersion, MANIFEST_SCHEMA_VERSION),
    enabledOnly: value.enabledOnly === true,
    includeDisabled: value.includeDisabled !== false,
    metadata:
      value.metadata && typeof value.metadata === "object"
        ? { ...(value.metadata as Record<string, unknown>) }
        : {},
  };
}

function attachRawValidationValues(
  entry: RuleManifestEntry,
  rawValue: unknown,
): RuleManifestEntry {
  const raw = asRecord(rawValue);
  const normalized = entry as NormalizedManifestEntry;

  Object.defineProperty(normalized, "__rawDefaultSeverity", {
    value: raw.defaultSeverity,
    enumerable: false,
    configurable: true,
  });

  Object.defineProperty(normalized, "__rawName", {
    value: raw.name,
    enumerable: false,
    configurable: true,
  });

  Object.defineProperty(normalized, "__rawCategory", {
    value: raw.category,
    enumerable: false,
    configurable: true,
  });

  Object.defineProperty(normalized, "__rawDescription", {
    value: raw.description,
    enumerable: false,
    configurable: true,
  });

  Object.defineProperty(normalized, "__rawRecommendation", {
    value: raw.recommendation,
    enumerable: false,
    configurable: true,
  });

  return normalized;
}

export function createRuleManifestEntry(
  input: Partial<RuleManifestEntry> | Partial<RuleLike>,
): RuleManifestEntry {
  return normalizeRuleManifestEntry(input);
}

export function normalizeRuleManifestEntry(
  input: Partial<RuleManifestEntry> | Partial<RuleLike>,
): RuleManifestEntry {
  const value = asRecord(input);
  const docs = asRecord(value.docs);

  const entry: RuleManifestEntry = {
    id: text(value.id, "unknown"),
    name: text(value.name, "Unnamed rule"),
    category: text(value.category, "general"),
    defaultSeverity: normalizeSeverity(value.defaultSeverity),
    enabled: value.enabled === false ? false : true,
    tags: normalizeTags(value.tags),
  };

  const description = text(value.description ?? docs.whyItMatters);
  const recommendation = text(value.recommendation ?? docs.goodPattern);
  const source = text(value.source);

  if (description) entry.description = description;
  if (recommendation) entry.recommendation = recommendation;
  if (source) entry.source = source;

  return entry;
}

export function sortRuleManifestEntries(
  entries: RuleManifestEntry[],
): RuleManifestEntry[] {
  return [...(Array.isArray(entries) ? entries : [])]
    .map(normalizeRuleManifestEntry)
    .sort((left, right) => {
      const categoryCompare = left.category.localeCompare(right.category);
      if (categoryCompare !== 0) return categoryCompare;
      return left.id.localeCompare(right.id);
    });
}

function dedupeEntries(entries: RuleManifestEntry[]): RuleManifestEntry[] {
  const byId = new Map<string, RuleManifestEntry>();

  for (const entry of entries.map(normalizeRuleManifestEntry)) {
    byId.set(entry.id, entry);
  }

  return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function getRuleManifestCategories(
  manifestOrEntries: RuleManifest | RuleManifestEntry[],
): string[] {
  const entries = readEntries(manifestOrEntries);

  return [...new Set(entries.map((entry) => entry.category).filter(Boolean))].sort();
}

export function getRuleManifestRulesByCategory(
  manifestOrEntries: RuleManifest | RuleManifestEntry[],
  category: string,
): RuleManifestEntry[] {
  const entries = readEntries(manifestOrEntries);
  const normalizedCategory = category.trim();

  return sortRuleManifestEntries(
    entries.filter((entry) => entry.category === normalizedCategory),
  );
}

export function findRuleManifestEntry(
  manifestOrEntries: RuleManifest | RuleManifestEntry[],
  id: string,
): RuleManifestEntry | undefined {
  const entries = readEntries(manifestOrEntries);
  const normalizedId = id.trim();

  return entries.find((entry) => entry.id === normalizedId);
}

export function getRuleManifestEntryById(
  manifestOrEntries: RuleManifest | RuleManifestEntry[],
  id: string,
): RuleManifestEntry | undefined {
  return findRuleManifestEntry(manifestOrEntries, id);
}

export function hasRuleManifestEntry(
  manifestOrEntries: RuleManifest | RuleManifestEntry[],
  id: string,
): boolean {
  return Boolean(findRuleManifestEntry(manifestOrEntries, id));
}

export function createRuleManifestSummary(
  entries: RuleManifestEntry[],
): RuleManifestSummary {
  const normalizedEntries = Array.isArray(entries)
    ? entries.map(normalizeRuleManifestEntry)
    : [];

  const byCategory: Record<string, number> = {};

  for (const entry of normalizedEntries) {
    byCategory[entry.category] = (byCategory[entry.category] ?? 0) + 1;
  }

  return {
    totalRules: normalizedEntries.length,
    enabledRules: normalizedEntries.filter((entry) => entry.enabled).length,
    disabledRules: normalizedEntries.filter((entry) => !entry.enabled).length,
    criticalRules: normalizedEntries.filter(
      (entry) => entry.defaultSeverity === CRITICAL_TEXT,
    ).length,
    warningRules: normalizedEntries.filter(
      (entry) => entry.defaultSeverity === "warning",
    ).length,
    infoRules: normalizedEntries.filter(
      (entry) => entry.defaultSeverity === "info",
    ).length,
    categories: getRuleManifestCategories(normalizedEntries),
    byCategory,
  };
}

export function createRuleManifest(input: WorkspaceInput): RuleManifest {
  const options = normalizeManifestInput(input);

  const rules = options.enabledOnly
    ? options.rules.filter((rule) => rule.enabled !== false)
    : options.includeDisabled
      ? options.rules
      : options.rules.filter((rule) => rule.enabled !== false);

  const entries = dedupeEntries(rules.map(createRuleManifestEntry));

  return {
    schemaVersion: options.schemaVersion,
    generatedAt: options.generatedAt,
    entries,
    summary: createRuleManifestSummary(entries),
    metadata: { ...options.metadata },
  };
}

export function normalizeRuleManifest(input: Partial<RuleManifest>): RuleManifest {
  const rawEntries = Array.isArray(input.entries) ? input.entries : [];

  const entries = rawEntries
    .map((rawEntry) => {
      const entry = normalizeRuleManifestEntry(rawEntry);
      return attachRawValidationValues(entry, rawEntry);
    })
    .sort((left, right) => left.id.localeCompare(right.id));

  const computedSummary = createRuleManifestSummary(entries);
  const providedSummary = input.summary as Partial<RuleManifestSummary> | undefined;

  const categories = Array.isArray(providedSummary?.categories)
    ? [
        ...new Set(
          providedSummary.categories
            .map((item) => String(item).trim())
            .filter(Boolean),
        ),
      ].sort()
    : computedSummary.categories;

  const byCategory =
    providedSummary?.byCategory && typeof providedSummary.byCategory === "object"
      ? { ...providedSummary.byCategory }
      : computedSummary.byCategory;

  return {
    schemaVersion: text(input.schemaVersion, MANIFEST_SCHEMA_VERSION),
    generatedAt: text(input.generatedAt, DEFAULT_GENERATED_AT),
    entries,
    summary: {
      ...computedSummary,
      categories,
      byCategory,
    },
    metadata:
      input.metadata && typeof input.metadata === "object"
        ? { ...input.metadata }
        : {},
  };
}

export function validateRuleManifest(
  input: RuleManifest,
  options: {
    requireDescriptionAndRecommendation?: boolean;
    requireDescriptionsAndRecommendations?: boolean;
    requireDescriptions?: boolean;
    requireRecommendations?: boolean;
    requireDescription?: boolean;
    requireRecommendation?: boolean;
    requireDocs?: boolean;
    requireRuleDocs?: boolean;
  } = {},
): RuleManifestValidationResult {
  const entries = Array.isArray(input.entries) ? input.entries : [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();

  const requireDocs =
    options.requireDescriptionAndRecommendation === true ||
    options.requireDescriptionsAndRecommendations === true ||
    options.requireDescriptions === true ||
    options.requireRecommendations === true ||
    options.requireDescription === true ||
    options.requireRecommendation === true ||
    options.requireDocs === true ||
    options.requireRuleDocs === true;

  for (const entry of entries) {
    const normalizedEntry = entry as NormalizedManifestEntry;

    if (seenIds.has(entry.id)) {
      errors.push(`Duplicate rule id: ${entry.id}`);
    }
    seenIds.add(entry.id);

    if (!/^[A-Z]-\d{3}$/.test(entry.id)) {
      errors.push(`Invalid rule id format: ${entry.id}`);
    }

    const rawName =
      normalizedEntry.__rawName === undefined ? entry.name : normalizedEntry.__rawName;

    if (!text(rawName) || entry.name === "Unnamed rule") {
      errors.push(`Missing rule name: ${entry.id}`);
    }

    const rawCategory =
      normalizedEntry.__rawCategory === undefined
        ? entry.category
        : normalizedEntry.__rawCategory;

    if (!text(rawCategory) || entry.category === "general") {
      errors.push(`Missing rule category: ${entry.id}`);
    }

    const rawSeverity =
      normalizedEntry.__rawDefaultSeverity === undefined
        ? entry.defaultSeverity
        : normalizedEntry.__rawDefaultSeverity;

    if (!VALID_SEVERITIES.has(rawSeverity as RuleManifestSeverity)) {
      errors.push(`Invalid rule severity for ${entry.id}: ${String(rawSeverity)}`);
    }

    const rawDescription =
      normalizedEntry.__rawDescription === undefined
        ? entry.description
        : normalizedEntry.__rawDescription;

    const rawRecommendation =
      normalizedEntry.__rawRecommendation === undefined
        ? entry.recommendation
        : normalizedEntry.__rawRecommendation;

    if (requireDocs) {
      if (!text(rawDescription)) {
        errors.push(`Missing rule description: ${entry.id}`);
      }

      if (!text(rawRecommendation)) {
        errors.push(`Missing rule recommendation: ${entry.id}`);
      }
    } else {
      if (!text(rawDescription)) {
        warnings.push(`Missing rule description: ${entry.id}`);
      }

      if (!text(rawRecommendation)) {
        warnings.push(`Missing rule recommendation: ${entry.id}`);
      }
    }
  }

  const ok = errors.length === 0;

  return {
    ok,
    valid: ok,
    errors,
    warnings,
  };
}

/**
 * Compatibility exports used by rule-registry.ts and run-rules.ts.
 * These modules need the real catalog later. For now, this keeps the public
 * contract stable while the rule catalog is still being built.
 */
const QUALITY_RULES: QualityRule[] = [];

export function getAllQualityRules(): QualityRule[] {
  return [...QUALITY_RULES];
}

export function getRuleById(id: string): QualityRule | undefined {
  return QUALITY_RULES.find((rule) => rule.id === id);
}
