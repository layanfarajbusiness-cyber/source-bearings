import { describe, expect, test } from "vitest";
import {
  buildRecommendations,
  buildRecommendationsFromFindings,
  createRecommendation,
  createRecommendationSummary,
  dedupeRecommendations,
  getRecommendationPriority,
  groupRecommendationsByCategory,
  normalizeRecommendation,
  sortRecommendations,
} from "@procli/quality/recommendations/build-recommendations";
import type { Finding } from "@procli/quality/findings/finding.types";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001:src/components/Hero.tsx:12:5:abc123",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    title: overrides.title ?? "Oversized component",
    message: overrides.message ?? "Component is too large.",
    evidence: overrides.evidence ?? [],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller parts.",
    fingerprint: overrides.fingerprint ?? "fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("build-recommendations", () => {
  test("builds recommendations from findings", () => {
    const recommendations = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "B-001",
        category: "ui",
        severity: "warning",
        recommendation: "Split the component into smaller focused components.",
      }),
      createFinding({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        filePath: "src/app/api/users/route.ts",
        recommendation: "Validate request bodies with a schema before use.",
      }),
    ]);

    expect(recommendations).toHaveLength(2);
    expect(recommendations[0]?.title).toBeDefined();
    expect(recommendations[0]?.message).toBeDefined();
    expect(recommendations.some((item) => item.category === "api")).toBe(true);
    expect(recommendations.some((item) => item.severity === "critical")).toBe(true);
  });

  test("buildRecommendations accepts findings input", () => {
    const result = buildRecommendations({
      findings: [
        createFinding({
          ruleId: "D-007",
          category: "api",
          severity: "critical",
          recommendation: "Add schema validation to mutating route handlers.",
        }),
      ],
    });

    expect(result.recommendations).toHaveLength(1);
    expect(result.summary.totalRecommendations).toBe(1);
    expect(result.summary.criticalRecommendations).toBe(1);
    expect(result.hasRecommendations).toBe(true);
  });

  test("uses finding recommendation text when provided", () => {
    const recommendations = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "B-001",
        recommendation: "Extract data loading into a separate service.",
      }),
    ]);

    expect(recommendations[0]?.message).toBe(
      "Extract data loading into a separate service.",
    );
  });

  test("creates fallback recommendation when finding has no recommendation", () => {
    const recommendations = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "A-001",
        ruleName: "Missing README",
        category: "structure",
        severity: "info",
        title: "README is missing",
        message: "Project has no README.",
        recommendation: undefined,
      }),
    ]);

    expect(recommendations).toHaveLength(1);
    expect(recommendations[0]?.message.length).toBeGreaterThan(0);
    expect(recommendations[0]?.ruleId).toBe("A-001");
  });

  test("creates recommendation", () => {
    const recommendation = createRecommendation({
      id: "rec-1",
      ruleId: "D-007",
      category: "api",
      severity: "critical",
      priority: 100,
      title: "Validate API input",
      message: "Validate request body with zod before using it.",
      filePaths: ["src/app/api/users/route.ts"],
      findingFingerprints: ["missing-validation"],
      effort: "medium",
      impact: "high",
    });

    expect(recommendation.id).toBe("rec-1");
    expect(recommendation.ruleId).toBe("D-007");
    expect(recommendation.category).toBe("api");
    expect(recommendation.severity).toBe("critical");
    expect(recommendation.priority).toBe(100);
    expect(recommendation.title).toBe("Validate API input");
    expect(recommendation.message).toBe("Validate request body with zod before using it.");
    expect(recommendation.filePaths).toEqual(["src/app/api/users/route.ts"]);
    expect(recommendation.findingFingerprints).toEqual(["missing-validation"]);
    expect(recommendation.effort).toBe("medium");
    expect(recommendation.impact).toBe("high");
  });

  test("normalizes recommendation", () => {
    const recommendation = normalizeRecommendation({
      id: " rec-1 ",
      ruleId: " D-007 ",
      category: " api ",
      severity: "critical",
      priority: -10,
      title: " Validate API input ",
      message: " Validate request body. ",
      filePaths: ["./src\\app\\api\\users\\route.ts", " "],
      findingFingerprints: [" missing-validation ", ""],
      effort: "medium",
      impact: "high",
    });

    expect(recommendation.id).toBe("rec-1");
    expect(recommendation.ruleId).toBe("D-007");
    expect(recommendation.category).toBe("api");
    expect(recommendation.priority).toBe(0);
    expect(recommendation.title).toBe("Validate API input");
    expect(recommendation.message).toBe("Validate request body.");
    expect(recommendation.filePaths).toEqual(["src/app/api/users/route.ts"]);
    expect(recommendation.findingFingerprints).toEqual(["missing-validation"]);
  });

  test("normalizes invalid severity, effort, and impact safely", () => {
    const recommendation = normalizeRecommendation({
      id: "",
      ruleId: "",
      category: "",
      severity: "high",
      priority: 1,
      title: "",
      message: "",
      filePaths: [],
      findingFingerprints: [],
      effort: "huge",
      impact: "massive",
    });

    expect(recommendation.id).toBeDefined();
    expect(recommendation.ruleId).toBe("unknown");
    expect(recommendation.category).toBe("general");
    expect(recommendation.severity).toBe("warning");
    expect(recommendation.title).toBe("Review quality finding");
    expect(recommendation.message).toBe("Review the related finding and improve the affected code.");
    expect(recommendation.effort).toBe("medium");
    expect(recommendation.impact).toBe("medium");
  });

  test("dedupes recommendations by rule and message", () => {
    const recommendations = dedupeRecommendations([
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        title: "Validate API input",
        message: "Add schema validation.",
        filePaths: ["src/app/api/users/route.ts"],
        findingFingerprints: ["one"],
      }),
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        title: "Validate API input",
        message: "Add schema validation.",
        filePaths: ["src/app/api/orders/route.ts"],
        findingFingerprints: ["two"],
      }),
    ]);

    expect(recommendations).toHaveLength(1);
    expect(recommendations[0]?.filePaths.sort()).toEqual([
      "src/app/api/orders/route.ts",
      "src/app/api/users/route.ts",
    ]);
    expect(recommendations[0]?.findingFingerprints.sort()).toEqual(["one", "two"]);
  });

  test("keeps different recommendation messages", () => {
    const recommendations = dedupeRecommendations([
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        title: "Validate API input",
        message: "Add schema validation.",
      }),
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        title: "Handle API errors",
        message: "Add error handling.",
      }),
    ]);

    expect(recommendations).toHaveLength(2);
  });

  test("sorts recommendations by priority and severity", () => {
    const recommendations = sortRecommendations([
      createRecommendation({
        ruleId: "A-001",
        category: "structure",
        severity: "info",
        priority: 10,
        title: "Add README",
        message: "Add documentation.",
      }),
      createRecommendation({
        ruleId: "B-001",
        category: "ui",
        severity: "warning",
        priority: 50,
        title: "Split component",
        message: "Split large component.",
      }),
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        priority: 100,
        title: "Validate API input",
        message: "Add schema validation.",
      }),
    ]);

    expect(recommendations.map((item) => item.ruleId)).toEqual([
      "D-007",
      "B-001",
      "A-001",
    ]);
  });

  test("sortRecommendations does not mutate input array", () => {
    const input = [
      createRecommendation({
        ruleId: "A-001",
        severity: "info",
        priority: 10,
        title: "A",
        message: "A",
      }),
      createRecommendation({
        ruleId: "D-007",
        severity: "critical",
        priority: 100,
        title: "D",
        message: "D",
      }),
    ];

    const sorted = sortRecommendations(input);

    expect(sorted).not.toBe(input);
    expect(input.map((item) => item.ruleId)).toEqual(["A-001", "D-007"]);
    expect(sorted.map((item) => item.ruleId)).toEqual(["D-007", "A-001"]);
  });

  test("gets recommendation priority from severity and confidence", () => {
    expect(
      getRecommendationPriority({
        severity: "critical",
        confidence: "confirmed",
      }),
    ).toBeGreaterThan(
      getRecommendationPriority({
        severity: "warning",
        confidence: "confirmed",
      }),
    );

    expect(
      getRecommendationPriority({
        severity: "warning",
        confidence: "confirmed",
      }),
    ).toBeGreaterThan(
      getRecommendationPriority({
        severity: "warning",
        confidence: "possible",
      }),
    );
  });

  test("groups recommendations by category", () => {
    const groups = groupRecommendationsByCategory([
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        title: "Validate API input",
        message: "Add schema validation.",
      }),
      createRecommendation({
        ruleId: "D-010",
        category: "api",
        severity: "warning",
        title: "Add timeout",
        message: "Add request timeout.",
      }),
      createRecommendation({
        ruleId: "B-001",
        category: "ui",
        severity: "warning",
        title: "Split component",
        message: "Split component.",
      }),
    ]);

    expect(groups.api).toHaveLength(2);
    expect(groups.ui).toHaveLength(1);
  });

  test("creates recommendation summary", () => {
    const summary = createRecommendationSummary([
      createRecommendation({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        title: "Validate API input",
        message: "Add schema validation.",
      }),
      createRecommendation({
        ruleId: "B-001",
        category: "ui",
        severity: "warning",
        title: "Split component",
        message: "Split component.",
      }),
      createRecommendation({
        ruleId: "A-001",
        category: "structure",
        severity: "info",
        title: "Add README",
        message: "Add documentation.",
      }),
    ]);

    expect(summary.totalRecommendations).toBe(3);
    expect(summary.criticalRecommendations).toBe(1);
    expect(summary.warningRecommendations).toBe(1);
    expect(summary.infoRecommendations).toBe(1);
    expect(summary.byCategory.api).toBe(1);
    expect(summary.byCategory.ui).toBe(1);
    expect(summary.byCategory.structure).toBe(1);
    expect(summary.topPriority).toBeGreaterThan(0);
  });

  test("summary handles empty recommendations", () => {
    const summary = createRecommendationSummary([]);

    expect(summary.totalRecommendations).toBe(0);
    expect(summary.criticalRecommendations).toBe(0);
    expect(summary.warningRecommendations).toBe(0);
    expect(summary.infoRecommendations).toBe(0);
    expect(summary.byCategory).toEqual({});
    expect(summary.topPriority).toBe(0);
  });

  test("buildRecommendations limits recommendation count", () => {
    const result = buildRecommendations({
      findings: [
        createFinding({
          ruleId: "D-001",
          fingerprint: "one",
          recommendation: "Fix one.",
        }),
        createFinding({
          ruleId: "D-002",
          fingerprint: "two",
          recommendation: "Fix two.",
        }),
        createFinding({
          ruleId: "D-003",
          fingerprint: "three",
          recommendation: "Fix three.",
        }),
      ],
      maxRecommendations: 2,
    });

    expect(result.recommendations).toHaveLength(2);
    expect(result.summary.totalRecommendations).toBe(2);
  });

  test("ranks strong engineering signals above basic hygiene findings", () => {
    const result = buildRecommendations({
      findings: [
        createFinding({
          id: "readme",
          ruleId: "A-001",
          ruleName: "Missing README",
          category: "structure",
          severity: "warning",
          title: "Project is missing a root README",
          message: "Add a README.",
          recommendation: "Add a README.",
          fingerprint: "readme",
        }),
        createFinding({
          id: "raw-input",
          ruleId: "D-006",
          ruleName: "Raw input without validation boundary",
          category: "api",
          severity: "warning",
          title: "Raw input is used without a validation boundary",
          message: "Validate request data before use.",
          recommendation: "Add schema validation at the request boundary.",
          filePath: "src/app/api/users/route.ts",
          fingerprint: "raw-input",
        }),
        createFinding({
          id: "missing-tests",
          ruleId: "T-001",
          ruleName: "Missing test coverage",
          category: "testing",
          severity: "warning",
          title: "Production source file is missing test coverage",
          message: "Add focused tests.",
          recommendation: "Add behavior tests for this production source file.",
          filePath: "src/services/user-service.ts",
          fingerprint: "missing-tests",
        }),
      ],
    });

    expect(result.recommendations.slice(0, 2).map((item) => item.ruleId)).toEqual([
      "D-006",
      "T-001",
    ]);
    expect(result.recommendations.at(-1)?.ruleId).toBe("A-001");
  });

  test("keeps hygiene recommendations high when they are the only meaningful issues", () => {
    const result = buildRecommendations({
      findings: [
        createFinding({
          id: "scripts",
          ruleId: "A-005",
          ruleName: "Missing package scripts",
          category: "structure",
          severity: "warning",
          title: "package.json is missing important project scripts",
          message: "Add useful project scripts.",
          recommendation: "Add build, test, and start scripts where applicable.",
          fingerprint: "scripts",
        }),
        createFinding({
          id: "readme",
          ruleId: "A-001",
          ruleName: "Missing README",
          category: "structure",
          severity: "warning",
          title: "Project is missing a root README",
          message: "Add a README.",
          recommendation: "Add setup and usage documentation.",
          fingerprint: "readme",
        }),
      ],
    });

    expect(result.recommendations.map((item) => item.ruleId)).toEqual([
      "A-005",
      "A-001",
    ]);
  });

  test("ranks grouped API boundary work above package hygiene in API-heavy reports", () => {
    const result = buildRecommendations({
      groupedFindings: [
        {
          id: "scripts",
          category: "structure",
          severity: "warning",
          title: "package.json is missing important project scripts",
          message: "Add useful scripts.",
          relatedFindingIds: ["s1", "s2", "s3"],
        },
        {
          id: "api-response",
          category: "api",
          severity: "warning",
          title: "API response is consumed without an explicit type boundary",
          message: "Add API response typing.",
          relatedFindingIds: ["a1", "a2", "a3"],
        },
        {
          id: "raw-input",
          category: "api",
          severity: "warning",
          title: "Raw input is used without a validation boundary",
          message: "Validate request input.",
          relatedFindingIds: ["r1", "r2", "r3"],
        },
      ],
    });

    expect(result.recommendations.slice(0, 2).map((item) => item.title)).toEqual([
      "API response is consumed without an explicit type boundary",
      "Raw input is used without a validation boundary",
    ]);
    expect(result.recommendations.at(-1)?.title).toBe(
      "package.json is missing important project scripts",
    );
  });

  test("ranks TypeScript strictness before package hygiene in beginner projects", () => {
    const result = buildRecommendations({
      findings: [
        createFinding({
          id: "scripts",
          ruleId: "A-005",
          ruleName: "Missing package scripts",
          category: "structure",
          severity: "warning",
          title: "package.json is missing important project scripts",
          recommendation: "Add test and build scripts.",
          fingerprint: "scripts",
        }),
        createFinding({
          id: "strict",
          ruleId: "E-006",
          ruleName: "Strict mode disabled",
          category: "typescript",
          severity: "warning",
          title: "TypeScript strict mode is disabled or incomplete",
          recommendation: "Enable strict TypeScript settings.",
          fingerprint: "strict",
        }),
        createFinding({
          id: "no-implicit-any",
          ruleId: "E-007",
          ruleName: "noImplicitAny disabled",
          category: "typescript",
          severity: "warning",
          title: "TypeScript noImplicitAny is disabled or not guaranteed",
          recommendation: "Enable noImplicitAny.",
          fingerprint: "no-implicit-any",
        }),
      ],
    });

    expect(result.recommendations[0]?.title).toBe("Enable strict TypeScript settings");
    expect(result.recommendations.at(-1)?.ruleId).toBe("A-005");
  });

  test("ranking calibration does not affect recommendation count or score inputs", () => {
    const findings = [
      createFinding({
        id: "scripts",
        ruleId: "A-005",
        category: "structure",
        severity: "warning",
        title: "package.json is missing important project scripts",
        fingerprint: "scripts",
      }),
      createFinding({
        id: "api",
        ruleId: "D-007",
        category: "api",
        severity: "warning",
        title: "Input boundary has no schema validation",
        fingerprint: "api",
      }),
    ];

    const result = buildRecommendations({ findings });

    expect(result.recommendations).toHaveLength(2);
    expect(result.summary.warningRecommendations).toBe(2);
    expect(findings.map((finding) => finding.ruleId)).toEqual(["A-005", "D-007"]);
  });

  test("buildRecommendations handles empty findings", () => {
    const result = buildRecommendations({
      findings: [],
    });

    expect(result.recommendations).toEqual([]);
    expect(result.summary.totalRecommendations).toBe(0);
    expect(result.hasRecommendations).toBe(false);
  });

  test("buildRecommendationsFromFindings handles empty list", () => {
    expect(buildRecommendationsFromFindings([])).toEqual([]);
  });

  test("creates stable recommendation ids from finding identity", () => {
    const first = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "D-007",
        filePath: "./src/app/api/users/route.ts",
        fingerprint: "same",
        recommendation: "Add schema validation.",
      }),
    ]);

    const second = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "D-007",
        filePath: "src/app/api/users/route.ts",
        fingerprint: "same",
        recommendation: "Add schema validation.",
      }),
    ]);

    expect(first[0]?.id).toBe(second[0]?.id);
  });

  test("recommendation aggregates multiple files for same repeated issue", () => {
    const recommendations = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "B-001",
        filePath: "src/components/Hero.tsx",
        fingerprint: "hero",
        recommendation: "Split large components.",
      }),
      createFinding({
        ruleId: "B-001",
        filePath: "src/components/Dashboard.tsx",
        fingerprint: "dashboard",
        recommendation: "Split large components.",
      }),
    ]);

    expect(recommendations).toHaveLength(1);
    expect(recommendations[0]?.filePaths.sort()).toEqual([
      "src/components/Dashboard.tsx",
      "src/components/Hero.tsx",
    ]);
    expect(recommendations[0]?.findingFingerprints.sort()).toEqual([
      "dashboard",
      "hero",
    ]);
  });

  test("sets effort and impact based on severity", () => {
    const recommendations = buildRecommendationsFromFindings([
      createFinding({
        ruleId: "D-007",
        severity: "critical",
        recommendation: "Add validation.",
      }),
      createFinding({
        ruleId: "A-001",
        severity: "info",
        recommendation: "Improve documentation.",
      }),
    ]);

    const critical = recommendations.find((item) => item.ruleId === "D-007");
    const info = recommendations.find((item) => item.ruleId === "A-001");

    expect(critical?.impact).toBe("high");
    expect(info?.impact).toMatch(/low|medium/);
  });

  test("handles Windows paths in recommendation file paths", () => {
    const recommendations = buildRecommendationsFromFindings([
      createFinding({
        filePath: "src\\components\\Hero.tsx",
        recommendation: "Split component.",
      }),
    ]);

    expect(recommendations[0]?.filePaths).toEqual(["src/components/Hero.tsx"]);
  });

  test("does not mutate input findings", () => {
    const finding = createFinding({
      filePath: "./src\\components\\Hero.tsx",
      recommendation: "Split component.",
    });

    const findings = [finding];

    const recommendations = buildRecommendationsFromFindings(findings);

    expect(recommendations).toHaveLength(1);
    expect(finding.filePath).toBe("./src\\components\\Hero.tsx");
    expect(findings).toHaveLength(1);
  });
});
