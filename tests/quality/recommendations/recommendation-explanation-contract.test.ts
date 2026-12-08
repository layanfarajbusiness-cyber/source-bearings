import { describe, expect, test } from "vitest";

import { buildRecommendations } from "@procli/quality/recommendations/build-recommendations";
import type { Finding } from "@procli/quality/findings/finding.types";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "finding-1",
    ruleId: overrides.ruleId ?? "X-006",
    ruleName: overrides.ruleName ?? "Client imports server-only module through barrel",
    category: overrides.category ?? "crossFile",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    maturity: overrides.maturity ?? "stable",
    filePath: overrides.filePath ?? "src/features/users/components/UsersClient.tsx",
    startLine: overrides.startLine ?? 1,
    startColumn: overrides.startColumn ?? 1,
    line: overrides.line ?? 1,
    column: overrides.column ?? 1,
    fingerprint: overrides.fingerprint ?? "x006-users-boundary",
    title: overrides.title ?? "Client component imports server-only module through barrel",
    message:
      overrides.message ??
      "Client file imports a feature barrel that exposes server-only code.",
    problem:
      overrides.problem ??
      "Client file imports a feature barrel that exposes server-only code.",
    evidence: overrides.evidence ?? [],
    whyItMatters: overrides.whyItMatters ?? "It can break runtime boundaries.",
    recommendation:
      overrides.recommendation ??
      "Split client-safe exports from server-only exports.",
    impactAreas: overrides.impactAreas ?? ["architecture", "runtime-safety"],
    relatedFiles:
      overrides.relatedFiles ??
      ["src/features/users/index.ts", "src/features/users/server/index.ts"],
    tags: overrides.tags ?? ["cross-file", "client-server", "barrel"],
    dedupeKey: overrides.dedupeKey ?? "x006-users-boundary",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("recommendation explanation contract", () => {
  test("top recommendation explains priority, blast radius, grouped findings, and first action", () => {
    const result = buildRecommendations({
      findings: [
        finding(),
        finding({
          id: "x011-users-direct-api-fetch",
          ruleId: "X-011",
          title: "Frontend fetches internal API route directly",
          filePath: "src/features/users/components/UsersClient.tsx",
          recommendation:
            "Move users data access behind a feature API client or service boundary.",
          relatedFiles: ["src/app/api/users/route.ts"],
          tags: ["cross-file", "api-caller", "architecture"],
          impactAreas: ["api", "architecture"],
        }),
      ],
      maxRecommendations: 3,
    });

    const first = result.recommendations[0];

    expect(first).toBeDefined();
    expect(first?.impact).toBe("high");

    const explanation = `${first?.reason} ${first?.message} ${first?.actions.join(" ")}`;

    expect(explanation).toMatch(/first|priority|fastest|shared|root|boundary|contract/i);
    expect(explanation).toMatch(/2 related finding|X-006|X-011|group/i);
    expect(explanation).toMatch(/client|server|api|runtime|architecture/i);
    expect(explanation).toMatch(/re-run|rerun|run procli quality|first/i);
  });
});
