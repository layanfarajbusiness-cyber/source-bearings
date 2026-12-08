import { describe, expect, test } from "vitest";
import {
  createRuleManifest,
  createRuleManifestEntry,
  createRuleManifestSummary,
  findRuleManifestEntry,
  getRuleManifestCategories,
  getRuleManifestEntryById,
  getRuleManifestRulesByCategory,
  hasRuleManifestEntry,
  normalizeRuleManifest,
  normalizeRuleManifestEntry,
  sortRuleManifestEntries,
  validateRuleManifest,
} from "@procli/quality/rules/registry/rule-manifest";

type TestRule = {
  id: string;
  name: string;
  category: string;
  defaultSeverity: "critical" | "warning" | "info";
  enabled?: boolean;
  description?: string;
  recommendation?: string;
  tags?: string[];
  source?: string;
};

function createRule(overrides: Partial<TestRule> = {}): TestRule {
  return {
    id: overrides.id ?? "B-001",
    name: overrides.name ?? "Oversized Component",
    category: overrides.category ?? "ui",
    defaultSeverity: overrides.defaultSeverity ?? "warning",
    enabled: overrides.enabled ?? true,
    description: overrides.description ?? "Detects components that are too large.",
    recommendation:
      overrides.recommendation ?? "Split the component into smaller focused parts.",
    tags: overrides.tags ?? ["component", "maintainability"],
    source: overrides.source ?? "code-quality-rules",
    ...overrides,
  };
}

describe("rule-manifest", () => {
  test("creates manifest entries from rules", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
          defaultSeverity: "warning",
        }),
        createRule({
          id: "D-007",
          name: "Missing API Validation",
          category: "api",
          defaultSeverity: "critical",
        }),
      ],
    });

    expect(manifest.entries).toHaveLength(2);
    expect(manifest.entries.map((entry) => entry.id)).toEqual(["B-001", "D-007"]);
    expect(manifest.summary.totalRules).toBe(2);
    expect(manifest.summary.criticalRules).toBe(1);
    expect(manifest.summary.warningRules).toBe(1);
    expect(manifest.summary.categories).toEqual(expect.arrayContaining(["ui", "api"]));
  });

  test("creates rule manifest entry", () => {
    const entry = createRuleManifestEntry({
      id: "D-007",
      name: "Missing API Validation",
      category: "api",
      defaultSeverity: "critical",
      enabled: true,
      description: "Detects API routes that read request bodies without validation.",
      recommendation: "Validate request bodies with a schema before use.",
      tags: ["api", "validation"],
      source: "api-rules",
    });

    expect(entry.id).toBe("D-007");
    expect(entry.name).toBe("Missing API Validation");
    expect(entry.category).toBe("api");
    expect(entry.defaultSeverity).toBe("critical");
    expect(entry.enabled).toBe(true);
    expect(entry.description).toContain("API routes");
    expect(entry.recommendation).toContain("Validate request bodies");
    expect(entry.tags).toEqual(["api", "validation"]);
    expect(entry.source).toBe("api-rules");
  });

  test("normalizes manifest entry", () => {
    const entry = normalizeRuleManifestEntry({
      id: " D-007 ",
      name: " Missing API Validation ",
      category: " api ",
      defaultSeverity: "high",
      enabled: true,
      description: " Detects missing validation. ",
      recommendation: " Add schema validation. ",
      tags: [" api ", "", "validation", "api"],
      source: " api-rules ",
    });

    expect(entry.id).toBe("D-007");
    expect(entry.name).toBe("Missing API Validation");
    expect(entry.category).toBe("api");
    expect(entry.defaultSeverity).toBe("warning");
    expect(entry.enabled).toBe(true);
    expect(entry.description).toBe("Detects missing validation.");
    expect(entry.recommendation).toBe("Add schema validation.");
    expect(entry.tags).toEqual(["api", "validation"]);
    expect(entry.source).toBe("api-rules");
  });

  test("normalizes blank manifest entry safely", () => {
    const entry = normalizeRuleManifestEntry({
      id: "",
      name: "",
      category: "",
      defaultSeverity: "bad-value",
      enabled: undefined,
      description: "",
      recommendation: "",
      tags: [],
      source: "",
    });

    expect(entry.id).toBe("unknown");
    expect(entry.name).toBe("Unnamed rule");
    expect(entry.category).toBe("general");
    expect(entry.defaultSeverity).toBe("warning");
    expect(entry.enabled).toBe(true);
    expect(entry.description).toBeUndefined();
    expect(entry.recommendation).toBeUndefined();
    expect(entry.tags).toEqual([]);
    expect(entry.source).toBeUndefined();
  });

  test("sorts manifest entries by category then rule id", () => {
    const entries = sortRuleManifestEntries([
      createRuleManifestEntry({
        id: "M-001",
        name: "Large File",
        category: "maintainability",
        defaultSeverity: "warning",
      }),
      createRuleManifestEntry({
        id: "D-007",
        name: "Missing API Validation",
        category: "api",
        defaultSeverity: "critical",
      }),
      createRuleManifestEntry({
        id: "B-001",
        name: "Oversized Component",
        category: "ui",
        defaultSeverity: "warning",
      }),
    ]);

    expect(entries.map((entry) => entry.id)).toEqual(["D-007", "M-001", "B-001"]);
  });

  test("sortRuleManifestEntries does not mutate input", () => {
    const input = [
      createRuleManifestEntry({
        id: "M-001",
        name: "Large File",
        category: "maintainability",
        defaultSeverity: "warning",
      }),
      createRuleManifestEntry({
        id: "D-007",
        name: "Missing API Validation",
        category: "api",
        defaultSeverity: "critical",
      }),
    ];

    const sorted = sortRuleManifestEntries(input);

    expect(sorted).not.toBe(input);
    expect(sorted.map((entry) => entry.id)).toEqual(["D-007", "M-001"]);
    expect(input.map((entry) => entry.id)).toEqual(["M-001", "D-007"]);
  });

  test("gets manifest categories", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
        createRule({
          id: "D-008",
          category: "api",
        }),
      ],
    });

    expect(getRuleManifestCategories(manifest)).toEqual(["api", "ui"]);
  });

  test("gets rules by category", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
        createRule({
          id: "D-008",
          category: "api",
        }),
      ],
    });

    const apiRules = getRuleManifestRulesByCategory(manifest, "api");

    expect(apiRules.map((entry) => entry.id)).toEqual(["D-007", "D-008"]);
    expect(getRuleManifestRulesByCategory(manifest, "missing")).toEqual([]);
  });

  test("finds manifest entry by id", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
        }),
        createRule({
          id: "D-007",
          category: "api",
        }),
      ],
    });

    expect(findRuleManifestEntry(manifest, "D-007")?.id).toBe("D-007");
    expect(findRuleManifestEntry(manifest, "missing")).toBeUndefined();
  });

  test("gets manifest entry by id alias", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "D-007",
          category: "api",
        }),
      ],
    });

    expect(getRuleManifestEntryById(manifest, "D-007")?.id).toBe("D-007");
    expect(getRuleManifestEntryById(manifest, "MISSING")).toBeUndefined();
  });

  test("checks manifest entry existence", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "D-007",
          category: "api",
        }),
      ],
    });

    expect(hasRuleManifestEntry(manifest, "D-007")).toBe(true);
    expect(hasRuleManifestEntry(manifest, "missing")).toBe(false);
  });

  test("creates manifest summary", () => {
    const summary = createRuleManifestSummary([
      createRuleManifestEntry({
        id: "D-007",
        name: "Missing API Validation",
        category: "api",
        defaultSeverity: "critical",
        enabled: true,
      }),
      createRuleManifestEntry({
        id: "B-001",
        name: "Oversized Component",
        category: "ui",
        defaultSeverity: "warning",
        enabled: true,
      }),
      createRuleManifestEntry({
        id: "A-001",
        name: "Missing README",
        category: "structure",
        defaultSeverity: "info",
        enabled: false,
      }),
    ]);

    expect(summary.totalRules).toBe(3);
    expect(summary.enabledRules).toBe(2);
    expect(summary.disabledRules).toBe(1);
    expect(summary.criticalRules).toBe(1);
    expect(summary.warningRules).toBe(1);
    expect(summary.infoRules).toBe(1);
    expect(summary.categories).toEqual(expect.arrayContaining(["api", "ui", "structure"]));
    expect(summary.byCategory.api).toBe(1);
    expect(summary.byCategory.ui).toBe(1);
    expect(summary.byCategory.structure).toBe(1);
  });

  test("summary handles empty entries", () => {
    const summary = createRuleManifestSummary([]);

    expect(summary.totalRules).toBe(0);
    expect(summary.enabledRules).toBe(0);
    expect(summary.disabledRules).toBe(0);
    expect(summary.criticalRules).toBe(0);
    expect(summary.warningRules).toBe(0);
    expect(summary.infoRules).toBe(0);
    expect(summary.categories).toEqual([]);
    expect(summary.byCategory).toEqual({});
  });

  test("normalizes manifest", () => {
    const manifest = normalizeRuleManifest({
      schemaVersion: " ",
      generatedAt: " ",
      entries: [
        createRuleManifestEntry({
          id: " B-001 ",
          name: " Oversized Component ",
          category: " ui ",
          defaultSeverity: "warning",
        }),
      ],
      summary: {
        totalRules: -1,
        enabledRules: -1,
        disabledRules: -1,
        criticalRules: -1,
        warningRules: -1,
        infoRules: -1,
        categories: [" ui ", "api", "ui"],
        byCategory: {
          ui: -1,
        },
      },
      metadata: {
        source: "test",
      },
    });

    expect(manifest.schemaVersion).toBe("1.0.0");
    expect(manifest.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0]?.id).toBe("B-001");
    expect(manifest.summary.totalRules).toBe(1);
    expect(manifest.summary.categories).toEqual(["api", "ui"]);
    expect(manifest.metadata).toEqual({
      source: "test",
    });
  });

  test("validates healthy manifest", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          category: "ui",
        }),
        createRule({
          id: "D-007",
          category: "api",
          defaultSeverity: "critical",
        }),
      ],
    });

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);
  });

  test("validation rejects duplicate rule ids", () => {
    const manifest = normalizeRuleManifest({
      schemaVersion: "1.0.0",
      generatedAt: "2026-01-01T00:00:00.000Z",
      entries: [
        createRuleManifestEntry({
          id: "B-001",
          name: "First",
          category: "ui",
          defaultSeverity: "warning",
        }),
        createRuleManifestEntry({
          id: "B-001",
          name: "Second",
          category: "ui",
          defaultSeverity: "warning",
        }),
      ],
      summary: createRuleManifestSummary([]),
    });

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /duplicate|B-001/i.test(error))).toBe(
      true,
    );
  });

  test("validation rejects invalid rule id", () => {
    const manifest = normalizeRuleManifest({
      entries: [
        createRuleManifestEntry({
          id: "bad-id",
          name: "Bad Rule",
          category: "ui",
          defaultSeverity: "warning",
        }),
      ],
    });

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /id|format|bad-id/i.test(error))).toBe(
      true,
    );
  });

  test("validation rejects missing name", () => {
    const manifest = normalizeRuleManifest({
      entries: [
        {
          id: "B-001",
          name: "",
          category: "ui",
          defaultSeverity: "warning",
          enabled: true,
          tags: [],
        },
      ],
    });

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /name|required|missing/i.test(error))).toBe(
      true,
    );
  });

  test("validation rejects missing category", () => {
    const manifest = normalizeRuleManifest({
      entries: [
        {
          id: "B-001",
          name: "Oversized Component",
          category: "",
          defaultSeverity: "warning",
          enabled: true,
          tags: [],
        },
      ],
    });

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /category|required|missing/i.test(error))).toBe(
      true,
    );
  });

  test("validation rejects invalid severity", () => {
    const manifest = normalizeRuleManifest({
      entries: [
        {
          id: "B-001",
          name: "Oversized Component",
          category: "ui",
          defaultSeverity: "high",
          enabled: true,
          tags: [],
        },
      ],
    });

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /severity|critical|warning|info/i.test(error))).toBe(
      true,
    );
  });

  test("validation can require descriptions and recommendations", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          description: "",
          recommendation: "",
        }),
      ],
    });

    const validation = validateRuleManifest(manifest, {
      requireDescription: true,
      requireRecommendation: true,
    });

    expect(validation.ok).toBe(false);
    expect(validation.errors.some((error) => /description/i.test(error))).toBe(true);
    expect(validation.errors.some((error) => /recommendation/i.test(error))).toBe(
      true,
    );
  });

  test("manifest creation dedupes duplicate rules by id", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          name: "First",
        }),
        createRule({
          id: "B-001",
          name: "Second",
        }),
      ],
    });

    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0]?.id).toBe("B-001");
  });

  test("manifest includes disabled rules", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          enabled: false,
        }),
      ],
    });

    expect(manifest.entries).toHaveLength(1);
    expect(manifest.entries[0]?.enabled).toBe(false);
    expect(manifest.summary.disabledRules).toBe(1);
  });

  test("manifest can be filtered to enabled rules only", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
          enabled: false,
        }),
        createRule({
          id: "D-007",
          enabled: true,
          category: "api",
        }),
      ],
      enabledOnly: true,
    });

    expect(manifest.entries.map((entry) => entry.id)).toEqual(["D-007"]);
    expect(manifest.summary.totalRules).toBe(1);
    expect(manifest.summary.enabledRules).toBe(1);
    expect(manifest.summary.disabledRules).toBe(0);
  });

  test("manifest can include metadata", () => {
    const manifest = createRuleManifest({
      rules: [
        createRule({
          id: "B-001",
        }),
      ],
      metadata: {
        command: "procli quality",
        source: "test",
      },
    });

    expect(manifest.metadata).toEqual({
      command: "procli quality",
      source: "test",
    });
  });

  test("manifest is deterministic except generatedAt when supplied", () => {
    const rules = [
      createRule({
        id: "B-001",
      }),
      createRule({
        id: "D-007",
        category: "api",
        defaultSeverity: "critical",
      }),
    ];

    const first = createRuleManifest({
      rules,
      generatedAt: "2026-01-01T00:00:00.000Z",
    });

    const second = createRuleManifest({
      rules,
      generatedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(second).toEqual(first);
  });

  test("handles empty rule list safely", () => {
    const manifest = createRuleManifest({
      rules: [],
    });

    expect(manifest.entries).toEqual([]);
    expect(manifest.summary.totalRules).toBe(0);

    const validation = validateRuleManifest(manifest);

    expect(validation.ok).toBe(true);
  });

  test("does not mutate input rules", () => {
    const rule = createRule({
      id: " B-001 ",
      category: " ui ",
      tags: [" component "],
    });

    const rules = [rule];

    const manifest = createRuleManifest({
      rules,
    });

    expect(manifest.entries[0]?.id).toBe("B-001");
    expect(rule.id).toBe(" B-001 ");
    expect(rule.category).toBe(" ui ");
    expect(rule.tags).toEqual([" component "]);
    expect(rules).toEqual([rule]);
  });
});