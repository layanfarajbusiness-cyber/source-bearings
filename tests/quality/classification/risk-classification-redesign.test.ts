import { describe, expect, it } from "vitest";

import { createFinding, createFindingFromIssue } from "@procli/quality/findings/create-finding";
import type { Finding } from "@procli/quality/findings/finding.types";
import { normalizeFindings } from "@procli/quality/findings/normalize-findings";
import { sortFindings } from "@procli/quality/findings/sort-findings";
import {
  countFindingsByImpact,
  countFindingsByPriority,
  toLegacySeverity,
} from "@procli/quality/classification";
import {
  createClassifiedFindingFromDetection,
  evaluateDetection,
  type DetectionCalibration,
} from "@procli/quality/rules/shared/detection-pipeline";
import { applyRuleConfig } from "@procli/quality/rules/core/apply-rule-config";
import { b012ServerCodeInClientComponent } from "@procli/quality/rules/ui/b012-server-code-in-client-component";
import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";
import { calculateGroupedImpactPenalty } from "@procli/quality/scoring/grouped-impact-score";

const calibration: DetectionCalibration = {
  confirmedVisibleThreshold: 80,
  possibleVisibleThreshold: 60,
  shadowThreshold: 40,
  positiveSignalWeights: {
    direct: 35,
    contextual: 30,
    weak: 45,
  },
  negativeSignalWeights: {},
};

function baseFinding(overrides: Partial<Parameters<typeof createFinding>[0]> = {}): Finding {
  return createFinding({
    ruleId: "TEST-001",
    ruleName: "Test rule",
    category: "testing",
    severity: "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath: "src/example.ts",
    startLine: 1,
    startColumn: 1,
    title: "Test finding",
    problem: "A test finding exists.",
    evidence: ["Direct evidence."],
    whyItMatters: "It matters for test coverage.",
    recommendation: "Fix it.",
    impactAreas: ["quality"],
    relatedFiles: [],
    tags: ["test"],
    ...overrides,
  });
}

function b012Finding(source: string): Finding {
  const findings = b012ServerCodeInClientComponent.detect({
    parsedFiles: [
      {
        ok: true,
        filePath: "src/app/client.tsx",
        source,
        language: "tsx",
        roles: ["ui_component"],
      },
    ],
  });

  expect(findings.length).toBeGreaterThan(0);
  return findings[0];
}

describe("quality risk classification redesign", () => {
  it("does not let detection score overwrite impact", () => {
    const evaluation = evaluateDetection({
      calibration,
      positiveSignals: [
        { id: "direct", evidence: "direct pattern" },
        { id: "contextual", evidence: "supporting context" },
      ],
      strongContext: true,
    });

    const finding = createClassifiedFindingFromDetection({
      ...baseFinding({
        severity: "critical",
        impact: "critical",
        scope: "component",
      }),
      evaluation,
    });

    expect(finding?.risk?.impact).toBe("critical");
    expect(finding?.severity).toBe("critical");
    expect(finding?.risk?.confidence).toBe("possible");
    expect(finding?.risk?.priority).toBe("P2");
  });

  it("keeps B-012 private env access critical with P0 priority", () => {
    const finding = b012Finding(`"use client";
const value = process.env.DATABASE_URL;
`);

    expect(finding.risk?.impact).toBe("critical");
    expect(finding.risk?.confidence).toBe("confirmed");
    expect(finding.risk?.priority).toBe("P0");
    expect(finding.severity).toBe("critical");
  });

  it("keeps B-012 Node core imports high rather than critical", () => {
    const finding = b012Finding(`"use client";
import fs from "fs";
export function Client() { return <div>{String(fs)}</div>; }
`);

    expect(finding.risk?.impact).toBe("high");
    expect(finding.severity).toBe("warning");
  });

  it("lets weak evidence change visibility without changing impact", () => {
    const evaluation = evaluateDetection({
      calibration,
      positiveSignals: [{ id: "weak", evidence: "single weak signal" }],
      strongContext: false,
    });

    const finding = createClassifiedFindingFromDetection({
      ...baseFinding(),
      impact: "high",
      scope: "local",
      evaluation,
    });

    expect(finding?.visibility).toBe("shadow");
    expect(finding?.risk?.impact).toBe("high");
    expect(finding?.severity).toBe("warning");
  });

  it("maps external high to high impact, not critical", () => {
    const finding = createFindingFromIssue({
      ruleId: "EXT-1",
      severity: "high",
      message: "External issue.",
      filePath: "src/external.ts",
    });

    expect(finding.risk?.impact).toBe("high");
    expect(finding.severity).toBe("warning");
  });

  it("fails fast for invalid internal impact", () => {
    expect(() =>
      baseFinding({
        impact: "severe",
      }),
    ).toThrow(/Invalid finding impact/);
  });

  it("shadows unknown external severity with a normalization reason", () => {
    const finding = createFindingFromIssue({
      ruleId: "EXT-2",
      severity: "mystery",
      message: "External issue.",
      filePath: "src/external.ts",
    });

    expect(finding.visibility).toBe("shadow");
    expect(finding.risk?.impact).toBe("medium");
    expect(finding.risk?.confidence).toBe("possible");
    expect(finding.risk?.reasons.join(" ")).toContain("Unrecognized external severity");
  });

  it("records configuration impact override provenance", () => {
    const finding = baseFinding({
      ruleId: "B-012",
      impact: "medium",
      scope: "component",
    });

    expect(() =>
      applyRuleConfig({
        findings: [finding],
        config: {
          rules: {
            "B-012": {
              impact: "critical",
            },
          },
        },
      }),
    ).toThrow(/require a reason/);

    const result = applyRuleConfig({
      findings: [finding],
      config: {
        rules: {
          "B-012": {
            impact: "critical",
            reason: "Internal policy treats this client/server boundary as a release blocker.",
          },
        },
      },
    });

    const overridden = result.findings[0] as Finding;
    expect(overridden.risk?.source).toBe("config-override");
    expect(overridden.risk?.impact).toBe("critical");
    expect(overridden.severity).toBe("critical");
    expect(overridden.risk?.reasons[0]).toContain("release blocker");
  });

  it("keeps impact, priority, and severity counts complete", () => {
    const findings = [
      baseFinding({ impact: "critical", severity: "critical" }),
      baseFinding({ ruleId: "TEST-002", impact: "high" }),
      baseFinding({ ruleId: "TEST-003", impact: "medium" }),
      baseFinding({ ruleId: "TEST-004", impact: "low", severity: "info" }),
    ];

    const normalized = normalizeFindings(findings).findings;
    const byImpact = countFindingsByImpact(normalized);
    const byPriority = countFindingsByPriority(normalized);
    const bySeverity = normalizeFindings(findings).summary.bySeverity;

    expect(Object.values(byImpact).reduce((sum, value) => sum + value, 0)).toBe(normalized.length);
    expect(Object.values(byPriority).reduce((sum, value) => sum + value, 0)).toBe(normalized.length);
    expect(Object.values(bySeverity).reduce((sum, value) => sum + value, 0)).toBe(normalized.length);
  });

  it("sorts by priority and impact before stable location", () => {
    const findings = [
      baseFinding({ ruleId: "LOW", impact: "low", severity: "info" }),
      baseFinding({ ruleId: "MED", impact: "medium" }),
      baseFinding({ ruleId: "HIGH", impact: "high" }),
      baseFinding({ ruleId: "CRIT", impact: "critical", severity: "critical" }),
    ];

    expect(sortFindings(findings).map((finding) => finding.risk?.impact)).toEqual([
      "critical",
      "high",
      "medium",
      "low",
    ]);
  });

  it("uses monotonic impact, confidence, and scope scoring weights", () => {
    expect(calculateGroupedImpactPenalty({ impact: "critical" })).toBeGreaterThan(
      calculateGroupedImpactPenalty({ impact: "high" }),
    );
    expect(calculateGroupedImpactPenalty({ impact: "high" })).toBeGreaterThan(
      calculateGroupedImpactPenalty({ impact: "medium" }),
    );
    expect(calculateGroupedImpactPenalty({ impact: "medium" })).toBeGreaterThan(
      calculateGroupedImpactPenalty({ impact: "low" }),
    );
    expect(calculateGroupedImpactPenalty({ confidence: "confirmed" })).toBeGreaterThanOrEqual(
      calculateGroupedImpactPenalty({ confidence: "likely" }),
    );
    expect(calculateGroupedImpactPenalty({ scope: "project" })).toBeGreaterThanOrEqual(
      calculateGroupedImpactPenalty({ scope: "cross-file" }),
    );
    expect(calculateGroupedImpactPenalty({ scope: "cross-file" })).toBeGreaterThanOrEqual(
      calculateGroupedImpactPenalty({ scope: "component" }),
    );
    expect(calculateGroupedImpactPenalty({ scope: "component" })).toBeGreaterThanOrEqual(
      calculateGroupedImpactPenalty({ scope: "local" }),
    );
  });

  it("keeps legacy severity projection valid", () => {
    for (const impact of ["critical", "high", "medium", "low"] as const) {
      const severity = toLegacySeverity(impact);
      expect(["critical", "warning", "info"]).toContain(severity);
      expect(["high", "medium", "low"]).not.toContain(severity);
    }
  });

  it("gives every default rule an impact, scope, matching legacy severity, and unique id", () => {
    const rules = getDefaultQualityRules();
    const seen = new Set<string>();

    for (const rule of rules) {
      expect(seen.has(rule.id)).toBe(false);
      seen.add(rule.id);
      expect(rule.defaultImpact).toMatch(/^(critical|high|medium|low)$/);
      expect(rule.defaultScope).toMatch(/^(local|component|cross-file|project)$/);
      expect(rule.defaultSeverity).toBe(toLegacySeverity(rule.defaultImpact!));
    }

    expect(rules.find((rule) => rule.id === "A-002")?.defaultImpact).toBe("low");
    expect(rules.find((rule) => rule.id === "B-001")?.defaultImpact).toBe("medium");
    expect(rules.find((rule) => rule.id === "B-002")?.defaultImpact).toBe("medium");
    expect(rules.find((rule) => rule.id === "B-012")?.defaultImpact).toBe("high");
  });
});
