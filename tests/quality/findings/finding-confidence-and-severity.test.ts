import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import {
  buildConfidenceDecision,
  confidenceToJsonValue,
  confidenceToScoreWeight,
  confidenceToTerminalIcon,
  countFindingsByConfidence,
  filterFindingsAtOrAboveConfidence,
  filterFindingsByConfidence,
  getHighestConfidence,
  hasConfirmedFindings,
  hasOnlyPossibleFindings,
  inferConfidenceFromEvidence,
  normalizeFindingConfidence,
  sortFindingsByConfidence,
} from "@procli/quality/findings/finding-confidence";
import {
  buildSeverityDecision,
  countFindingsBySeverity,
  filterFindingsAtOrAboveSeverity,
  filterFindingsBySeverity,
  getHighestSeverity,
  hasCriticalFindings,
  hasOnlyInfoFindings,
  hasWarningFindings,
  normalizeFindingSeverity,
  parseSeverityThreshold,
  severityToJsonValue,
  severityToScorePenalty,
  severityToTerminalIcon,
  shouldFailOnSeverity,
  sortFindingsBySeverity,
} from "@procli/quality/findings/finding-severity";

function finding(overrides: Partial<Finding>): Finding {
  return {
    id: "finding-1",
    ruleId: "T-001",
    ruleName: "Missing test",
    category: "testing",
    severity: "info",
    confidence: "possible",
    maturity: "stable",
    filePath: "src/quality/example.ts",
    title: "Example finding",
    problem: "Example problem.",
    evidence: [],
    whyItMatters: "Tests reduce regression risk.",
    recommendation: "Add a focused test.",
    impactAreas: ["testability"],
    relatedFiles: [],
    tags: ["testing"],
    dedupeKey: "finding-1",
    ...overrides,
  };
}

describe("finding confidence helpers", () => {
  test("normalizes legacy confidence labels and builds decisions", () => {
    expect(normalizeFindingConfidence("certain")).toBe("confirmed");
    expect(normalizeFindingConfidence("medium")).toBe("likely");
    expect(normalizeFindingConfidence("heuristic")).toBe("possible");
    expect(normalizeFindingConfidence(undefined)).toBe("likely");

    expect(buildConfidenceDecision("high")).toMatchObject({
      confidence: "confirmed",
      rank: 3,
      label: "CONFIRMED",
      scoreWeight: 1,
    });
  });

  test("infers confidence from evidence strength and maturity", () => {
    expect(
      inferConfidenceFromEvidence({
        evidence: ["AST match", "project model match"],
        hasAstSignal: true,
        ruleMaturity: "stable",
      }),
    ).toBe("confirmed");
    expect(
      inferConfidenceFromEvidence({
        evidence: ["AST match"],
        hasDirectLocation: true,
      }),
    ).toBe("likely");
    expect(
      inferConfidenceFromEvidence({
        evidence: ["weak smell"],
        ruleMaturity: "experimental",
      }),
    ).toBe("possible");
    expect(inferConfidenceFromEvidence({ evidence: [] })).toBe("possible");
  });

  test("counts, filters, and sorts findings by confidence", () => {
    const findings = [
      finding({ confidence: "possible", filePath: "b.ts" }),
      finding({ confidence: "confirmed", filePath: "c.ts" }),
      finding({ confidence: "likely", filePath: "a.ts" }),
    ];

    expect(countFindingsByConfidence(findings)).toEqual({
      confirmed: 1,
      likely: 1,
      possible: 1,
      total: 3,
    });
    expect(getHighestConfidence(findings)).toBe("confirmed");
    expect(hasConfirmedFindings(findings)).toBe(true);
    expect(hasOnlyPossibleFindings([finding({ confidence: "possible" })])).toBe(true);
    expect(filterFindingsByConfidence(findings, "likely")).toHaveLength(1);
    expect(filterFindingsAtOrAboveConfidence(findings, "likely")).toHaveLength(2);
    expect(sortFindingsByConfidence(findings).map((item) => item.filePath)).toEqual([
      "c.ts",
      "a.ts",
      "b.ts",
    ]);
  });

  test("serializes confidence for scoring and terminal output", () => {
    expect(confidenceToScoreWeight("likely")).toBe(0.75);
    expect(confidenceToJsonValue("possible")).toBe("possible");
    expect(confidenceToTerminalIcon("confirmed")).toBeTypeOf("string");

    const unsupportedConfidence = "unknown" as never;
    expect(() => confidenceToTerminalIcon(unsupportedConfidence)).toThrow(
      "Unsupported finding confidence: unknown",
    );
  });
});

describe("finding severity helpers", () => {
  test("normalizes severity labels and fail thresholds", () => {
    expect(normalizeFindingSeverity("high")).toBe("critical");
    expect(normalizeFindingSeverity("warn")).toBe("warning");
    expect(normalizeFindingSeverity("suggestion")).toBe("info");
    expect(normalizeFindingSeverity(undefined)).toBe("warning");

    expect(parseSeverityThreshold("off")).toBe("none");
    expect(shouldFailOnSeverity("critical")).toBe(true);
    expect(shouldFailOnSeverity("warning", "critical")).toBe(false);
    expect(shouldFailOnSeverity("info", "none")).toBe(false);
  });

  test("builds severity decisions with labels and CI blocking", () => {
    expect(buildSeverityDecision("high", "warning")).toMatchObject({
      severity: "critical",
      rank: 3,
      blocksCi: true,
      label: "CRITICAL",
    });
    expect(buildSeverityDecision("info", "warning")).toMatchObject({
      severity: "info",
      blocksCi: false,
    });
  });

  test("counts, filters, and sorts findings by severity", () => {
    const findings = [
      finding({ severity: "info", filePath: "b.ts" }),
      finding({ severity: "critical", filePath: "c.ts" }),
      finding({ severity: "warning", filePath: "a.ts" }),
    ];

    expect(countFindingsBySeverity(findings)).toEqual({
      critical: 1,
      warning: 1,
      info: 1,
      total: 3,
    });
    expect(getHighestSeverity(findings)).toBe("critical");
    expect(hasCriticalFindings(findings)).toBe(true);
    expect(hasWarningFindings(findings)).toBe(true);
    expect(hasOnlyInfoFindings([finding({ severity: "info" })])).toBe(true);
    expect(filterFindingsBySeverity(findings, "warning")).toHaveLength(1);
    expect(filterFindingsAtOrAboveSeverity(findings, "warning")).toHaveLength(2);
    expect(sortFindingsBySeverity(findings).map((item) => item.filePath)).toEqual([
      "c.ts",
      "a.ts",
      "b.ts",
    ]);
  });

  test("serializes severity for scoring and terminal output", () => {
    expect(severityToScorePenalty("critical")).toBe(10);
    expect(severityToScorePenalty("warning")).toBe(4);
    expect(severityToScorePenalty("info")).toBe(1);
    expect(severityToJsonValue("warning")).toBe("warning");
    expect(severityToTerminalIcon("info")).toBeTypeOf("string");

    const unsupportedSeverity = "unknown" as never;
    expect(() => severityToScorePenalty(unsupportedSeverity)).toThrow(
      "Unsupported finding severity: unknown",
    );
    expect(() => severityToTerminalIcon(unsupportedSeverity)).toThrow(
      "Unsupported finding severity: unknown",
    );
  });
});

