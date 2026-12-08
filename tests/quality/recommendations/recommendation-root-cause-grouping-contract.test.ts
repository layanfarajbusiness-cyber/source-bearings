import { describe, expect, test } from "vitest";

import { buildRecommendations } from "@procli/quality/recommendations/build-recommendations";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "finding-1",
    ruleId: overrides.ruleId ?? "TEST",
    ruleName: overrides.ruleName ?? "Test rule",
    category: overrides.category ?? "crossFile",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    maturity: overrides.maturity ?? "stable",
    filePath: overrides.filePath ?? "src/features/users/index.ts",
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
    impactAreas: overrides.impactAreas ?? ["architecture"],
    relatedFiles: overrides.relatedFiles ?? [],
    tags: overrides.tags ?? ["cross-file"],
    dedupeKey: overrides.dedupeKey ?? `${overrides.ruleId ?? "TEST"}:dedupe`,
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("recommendation root-cause grouping contract", () => {
  test("groups related feature-boundary symptoms into one senior-engineering recommendation", () => {
    const findings = [
      finding({
        id: "x006-users-boundary",
        ruleId: "X-006",
        title: "Client component imports server-only module through barrel",
        filePath: "src/features/users/components/UsersClient.tsx",
        recommendation:
          "Split client-safe exports from server-only exports in the users feature.",
        relatedFiles: [
          "src/features/users/index.ts",
          "src/features/users/server/index.ts",
        ],
        tags: ["cross-file", "client-server", "barrel", "architecture"],
      }),
      finding({
        id: "x012-users-type-shape",
        ruleId: "X-012",
        severity: "info",
        confidence: "likely",
        title: "Duplicate type shape across files",
        filePath: "src/app/api/users/route.ts",
        recommendation:
          "Move the shared user response DTO into one users contract module.",
        relatedFiles: [
          "src/features/users/user.types.ts",
          "src/app/api/users/route.ts",
        ],
        tags: ["cross-file", "type-shape", "api-contract"],
        impactAreas: ["data-contract", "api"],
      }),
      finding({
        id: "x011-users-direct-fetch",
        ruleId: "X-011",
        title: "Frontend fetches internal API route directly",
        filePath: "src/features/users/components/UsersClient.tsx",
        recommendation:
          "Move users data access behind a feature API client or service boundary.",
        relatedFiles: ["src/app/api/users/route.ts"],
        tags: ["cross-file", "api-caller", "architecture"],
        impactAreas: ["api", "architecture"],
      }),
    ];

    const result = buildRecommendations({
      findings,
      maxRecommendations: 5,
    });

    expect(result.recommendations.length).toBeGreaterThan(0);

    const first = result.recommendations[0];

    expect(first?.impact).toBe("high");

    expect(
      `${first?.title} ${first?.message} ${first?.actions.join(" ")}`,
    ).toMatch(/users|feature|boundary|contract|client|server|api/i);

    expect(first?.relatedFindingIds.length).toBeGreaterThanOrEqual(2);

    expect(first?.ruleIds).toEqual(
      expect.arrayContaining(["X-006", "X-011", "X-012"]),
    );
  });
});
