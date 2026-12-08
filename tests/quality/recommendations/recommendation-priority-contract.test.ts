import { describe, expect, test } from "vitest";

import { buildRecommendations } from "@procli/quality/recommendations/build-recommendations";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "finding-1",
    ruleId: overrides.ruleId ?? "TEST",
    ruleName: overrides.ruleName ?? "Test rule",
    category: overrides.category ?? "maintainability",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "likely",
    maturity: overrides.maturity ?? "stable",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    startLine: overrides.startLine ?? 1,
    startColumn: overrides.startColumn ?? 1,
    line: overrides.line ?? 1,
    column: overrides.column ?? 1,
    fingerprint: overrides.fingerprint ?? `${overrides.ruleId ?? "TEST"}:fingerprint`,
    title: overrides.title ?? "Test finding",
    message: overrides.message ?? "Test finding",
    problem: overrides.problem ?? overrides.message ?? "Test finding",
    evidence: overrides.evidence ?? [],
    whyItMatters: overrides.whyItMatters ?? "It matters.",
    recommendation: overrides.recommendation ?? "Fix it.",
    impactAreas: overrides.impactAreas ?? ["maintainability"],
    relatedFiles: overrides.relatedFiles ?? [],
    tags: overrides.tags ?? [],
    dedupeKey: overrides.dedupeKey ?? `${overrides.ruleId ?? "TEST"}:dedupe`,
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("recommendation priority contract", () => {
  test("prioritizes senior-engineering root causes over noisy cosmetic findings", () => {
    const noisyUiFindings = Array.from({ length: 20 }, (_, index) =>
      finding({
        id: `ui-noise-${index}`,
        ruleId: "M-001",
        ruleName: "Oversized source file",
        category: "ui",
        severity: "warning",
        confidence: "confirmed",
        filePath: `src/components/MarketingBlock${index}.tsx`,
        title: "Component is too large",
        message: "This component is larger than preferred.",
        problem: "This component is larger than preferred.",
        recommendation: "Split this component into smaller focused components.",
        fingerprint: `ui-noise-${index}`,
        dedupeKey: `ui-noise-${index}`,
        tags: ["ui", "maintainability"],
        impactAreas: ["maintainability"],
      }),
    );

    const architectureFinding = finding({
      id: "client-server-boundary-root-cause",
      ruleId: "X-006",
      ruleName: "Client imports server-only module through barrel",
      category: "crossFile",
      severity: "warning",
      confidence: "confirmed",
      filePath: "src/features/users/components/UsersClient.tsx",
      title: "Client component imports server-only module through barrel",
      message:
        "Client file imports a feature barrel that exposes server-only code.",
      problem:
        "Client file imports a feature barrel that exposes server-only code.",
      recommendation:
        "Split client-safe exports from server-only exports and fix the feature boundary.",
      fingerprint: "x006-users-boundary",
      dedupeKey: "x006-users-boundary",
      relatedFiles: [
        "src/features/users/index.ts",
        "src/features/users/server/index.ts",
        "src/features/users/server/load-users.ts",
      ],
      tags: ["cross-file", "client-server", "barrel", "architecture"],
      impactAreas: ["architecture", "runtime-safety", "maintainability"],
    });

    const dataContractFinding = finding({
      id: "duplicated-user-response-contract",
      ruleId: "X-012",
      ruleName: "Duplicate type shape across files",
      category: "crossFile",
      severity: "info",
      confidence: "likely",
      filePath: "src/app/api/users/route.ts",
      title: "Duplicate type shape across files",
      message:
        "The same exported user response shape appears in API and feature files.",
      problem:
        "The same exported user response shape appears in API and feature files.",
      recommendation:
        "Move the shared user response DTO into one module and import it from API and UI code.",
      fingerprint: "x012-user-response",
      dedupeKey: "x012-user-response",
      relatedFiles: [
        "src/features/users/user.types.ts",
        "src/app/api/users/route.ts",
      ],
      tags: ["cross-file", "type-shape", "api-contract"],
      impactAreas: ["data-contract", "api", "maintainability"],
    });

    const result = buildRecommendations({
      findings: [
        ...noisyUiFindings,
        architectureFinding,
        dataContractFinding,
      ],
      maxRecommendations: 5,
    });

    expect(result.recommendations.length).toBeGreaterThan(0);

    const first = result.recommendations[0];

    expect(first).toBeDefined();

    expect(
      `${first?.ruleId} ${first?.title} ${first?.message} ${first?.category}`,
    ).toMatch(/X-006|client|server|boundary|architecture|barrel/i);

    expect(first?.ruleId).not.toBe("M-001");

    expect(
      result.recommendations
        .slice(0, 2)
        .some(
          (recommendation) =>
            recommendation.ruleId === "X-012" ||
            recommendation.ruleIds.includes("X-012"),
        ),
    ).toBe(true);
  });
});
