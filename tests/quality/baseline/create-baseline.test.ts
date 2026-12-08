import { describe, expect, test } from "vitest";
import {
  compareBaselineFindings,
  createBaseline,
  createBaselineFinding,
  createBaselineFindingDedupeKey,
  createBaselineFindingFingerprint,
  createBaselineFromFindings,
  createBaselineMetadata,
  createEmptyBaseline,
  dedupeBaselineFindings,
  normalizeBaselineFindings,
  summarizeBaseline,
} from "@procli/quality/baseline/create-baseline";
import type { Finding } from "@procli/quality/findings/finding.types";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    message: overrides.message ?? "Component is too large.",
    title: overrides.title ?? "Oversized component",
    evidence: overrides.evidence ?? [
      {
        kind: "source",
        message: "The component has too many lines.",
        filePath: "src/components/Hero.tsx",
        line: 12,
        column: 5,
        snippet: "export function Hero() {}",
      },
    ],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller sections.",
    fingerprint: overrides.fingerprint ?? "finding-fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("create-baseline", () => {
  test("creates a baseline from findings", () => {
    const findings = [
      createFinding({
        ruleId: "B-001",
        severity: "warning",
      }),
      createFinding({
        ruleId: "E-006",
        severity: "critical",
        filePath: "tsconfig.json",
        line: 1,
        column: 1,
        fingerprint: "finding-fingerprint-2",
      }),
      createFinding({
        ruleId: "A-001",
        severity: "info",
        filePath: "README.md",
        line: 1,
        column: 1,
        fingerprint: "finding-fingerprint-3",
      }),
    ];

    const result = createBaseline({
      rootPath: "/repo/procli",
      findings,
      packageManager: "npm",
      command: "procli quality",
      configPath: "procli.quality.json",
      baselinePath: ".procli/quality/baseline.json",
    });

    expect(result.findingCount).toBe(3);
    expect(result.criticalFindings).toBe(1);
    expect(result.warningFindings).toBe(1);
    expect(result.infoFindings).toBe(1);

    expect(result.baseline.version).toBe("1");
    expect(result.baseline.fingerprint).toBe(result.fingerprint.fingerprint);
    expect(result.baseline.findings).toHaveLength(3);

    expect(result.baseline.metadata.rootPath).toBe("/repo/procli");
    expect(result.baseline.metadata.packageManager).toBe("npm");
    expect(result.baseline.metadata.command).toBe("procli quality");
    expect(result.baseline.metadata.findingCount).toBe(3);

    expect(result.summary).toContain("Created baseline.");
    expect(result.summary).toContain("Findings: 3.");
  });

  test("creates a normalized baseline finding", () => {
    const finding = createFinding({
      ruleId: "D-007",
      ruleName: "Missing schema validation",
      severity: "critical",
      confidence: "likely",
      filePath: "./src/app/api/users/route.ts",
      line: 22,
      column: 9,
      message: "Route input is not validated.",
      fingerprint: "",
      evidence: ["raw input reaches route handler"],
      recommendation: "Validate input at the route boundary.",
    });

    const baselineFinding = createBaselineFinding(finding);

    expect(baselineFinding.ruleId).toBe("D-007");
    expect(baselineFinding.ruleName).toBe("Missing schema validation");
    expect(baselineFinding.severity).toBe("critical");
    expect(baselineFinding.confidence).toBe("likely");
    expect(baselineFinding.filePath).toBe("src/app/api/users/route.ts");
    expect(baselineFinding.line).toBe(22);
    expect(baselineFinding.column).toBe(9);
    expect(baselineFinding.message).toBe("Route input is not validated.");
    expect(baselineFinding.fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(baselineFinding.evidence).toEqual(["raw input reaches route handler"]);
    expect(baselineFinding.recommendation).toBe(
      "Validate input at the route boundary.",
    );
  });

  test("excludes evidence and recommendations when requested", () => {
    const finding = createFinding();

    const baselineFinding = createBaselineFinding(finding, {
      includeEvidence: false,
      includeRecommendations: false,
    });

    expect(baselineFinding.evidence).toBeUndefined();
    expect(baselineFinding.recommendation).toBeUndefined();
  });

  test("creates an empty baseline", () => {
    const baseline = createEmptyBaseline({
      rootPath: "/repo/procli",
      packageManager: "pnpm",
      command: "procli quality --baseline",
      configPath: "procli.quality.json",
      baselinePath: ".procli/quality/baseline.json",
    });

    expect(baseline.version).toBe("1");
    expect(baseline.findings).toEqual([]);
    expect(baseline.metadata.rootPath).toBe("/repo/procli");
    expect(baseline.metadata.packageManager).toBe("pnpm");
    expect(baseline.metadata.findingCount).toBe(0);
    expect(baseline.fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });

  test("creates baseline directly from findings", () => {
    const findings = [
      createFinding({
        ruleId: "A-009",
        severity: "critical",
      }),
    ];

    const baseline = createBaselineFromFindings(findings, {
      rootPath: "/repo/procli",
    });

    expect(baseline.findings).toHaveLength(1);
    expect(baseline.findings[0]?.ruleId).toBe("A-009");
    expect(baseline.metadata.rootPath).toBe("/repo/procli");
    expect(baseline.metadata.findingCount).toBe(1);
  });

  test("normalizes, dedupes, and sorts baseline findings", () => {
    const first = createFinding({
      ruleId: "B-001",
      severity: "warning",
      filePath: "src/components/Hero.tsx",
      line: 20,
      column: 1,
      fingerprint: "same-fingerprint",
    });

    const duplicate = createFinding({
      ruleId: "B-001",
      severity: "warning",
      filePath: "./src/components/Hero.tsx",
      line: 20,
      column: 1,
      fingerprint: "same-fingerprint",
    });

    const critical = createFinding({
      ruleId: "E-006",
      severity: "critical",
      filePath: "tsconfig.json",
      line: 1,
      column: 1,
      fingerprint: "critical-fingerprint",
    });

    const normalized = normalizeBaselineFindings([first, duplicate, critical]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0]?.ruleId).toBe("E-006");
    expect(normalized[0]?.severity).toBe("critical");
    expect(normalized[1]?.ruleId).toBe("B-001");
  });

  test("dedupes baseline findings by stable dedupe key", () => {
    const finding = createBaselineFinding(
      createFinding({
        ruleId: "C-001",
        filePath: "src/state/use-user.ts",
        line: 7,
        column: 3,
        fingerprint: "state-fingerprint",
      }),
    );

    const duplicate = {
      ...finding,
      message: "Different message but same identity.",
    };

    const deduped = dedupeBaselineFindings([finding, duplicate]);

    expect(deduped).toHaveLength(1);
    expect(createBaselineFindingDedupeKey(finding)).toBe(
      "C-001:src/state/use-user.ts:7:3:state-fingerprint",
    );
  });

  test("creates fallback fingerprint from finding identity", () => {
    const fingerprint = createBaselineFindingFingerprint({
      ruleId: "D-010",
      filePath: "./src/lib/api.ts",
      line: 30,
      column: 2,
      message: "External request has no timeout.",
    });

    const sameFingerprint = createBaselineFindingFingerprint({
      ruleId: "D-010",
      filePath: "src/lib/api.ts",
      line: 30,
      column: 2,
      message: "External request has no timeout.",
    });

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(sameFingerprint).toBe(fingerprint);
  });

  test("creates baseline metadata", () => {
    const metadata = createBaselineMetadata({
      rootPath: "./repo",
      packageManager: "npm",
      command: "procli quality",
      configPath: "./procli.quality.json",
      baselinePath: "./.procli/quality/baseline.json",
      findingCount: 5,
      metadata: {
        custom: "value",
      },
    });

    expect(metadata.rootPath).toBe("repo");
    expect(metadata.packageManager).toBe("npm");
    expect(metadata.command).toBe("procli quality");
    expect(metadata.configPath).toBe("procli.quality.json");
    expect(metadata.baselinePath).toBe(".procli/quality/baseline.json");
    expect(metadata.findingCount).toBe(5);
    expect(metadata.custom).toBe("value");
    expect(metadata.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("summarizes baseline", () => {
    const baseline = createBaselineFromFindings([
      createFinding({
        severity: "critical",
        fingerprint: "critical-1",
      }),
      createFinding({
        severity: "warning",
        fingerprint: "warning-1",
      }),
      createFinding({
        severity: "info",
        fingerprint: "info-1",
      }),
    ]);

    const summary = summarizeBaseline(baseline);

    expect(summary.version).toBe("1");
    expect(summary.findingCount).toBe(3);
    expect(summary.criticalFindings).toBe(1);
    expect(summary.warningFindings).toBe(1);
    expect(summary.infoFindings).toBe(1);
    expect(summary.fingerprint).toBe(baseline.fingerprint);
  });

  test("supports comparing baseline findings", () => {
    const previous = normalizeBaselineFindings([
      createFinding({
        ruleId: "B-001",
        severity: "warning",
        fingerprint: "same",
      }),
      createFinding({
        ruleId: "A-001",
        severity: "info",
        filePath: "README.md",
        fingerprint: "resolved",
      }),
    ]);

    const current = normalizeBaselineFindings([
      createFinding({
        ruleId: "B-001",
        severity: "warning",
        fingerprint: "same",
      }),
      createFinding({
        ruleId: "E-006",
        severity: "critical",
        filePath: "tsconfig.json",
        fingerprint: "new",
      }),
    ]);

    const comparison = compareBaselineFindings(previous, current);

    expect(comparison.summary.previousFindingCount).toBe(2);
    expect(comparison.summary.currentFindingCount).toBe(2);
    expect(comparison.summary.unchangedFindings).toBe(1);
    expect(comparison.summary.newFindings).toBe(1);
    expect(comparison.summary.resolvedFindings).toBe(1);
    expect(comparison.summary.hasRegression).toBe(true);
  });
});